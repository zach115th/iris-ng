#  IRIS Source Code
#  Copyright (C) 2026 - iris-ng
#
#  This program is free software; you can redistribute it and/or
#  modify it under the terms of the GNU Lesser General Public
#  License as published by the Free Software Foundation; either
#  version 3 of the License, or (at your option) any later version.
#
#  This program is distributed in the hope that it will be useful,
#  but WITHOUT ANY WARRANTY; without even the implied warranty of
#  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
#  Lesser General Public License for more details.
#
#  You should have received a copy of the GNU Lesser General Public License
#  along with this program; if not, write to the Free Software Foundation,
#  Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.

"""Insights of the case Graph tab (iris-ng 2026-12-05): the gaps of a case's graph, found by code, never by a model.

  * compromised_unrelated - assets marked compromised with no stored relation (accepted or pending) at either end;
  * ioc_orphans - IOCs named by no timeline event, linked to no asset and with no stored relation;
  * untyped_pairs - two objects seen together on at least GAP_PAIR_EVENTS_MIN timeline events shown on the graph
    with no stored relation (accepted or pending) between them other than "Seen together" itself;
  * relations_without_events - stored relations (accepted or pending) that keep no supporting event;
  * to_review - relations waiting for review (pending), the most confident first.

A rejected relation relates nothing: it never closes a gap. Each list sends at most GAP_ITEMS_MAX rows; its count is
complete. Read-only.
"""

from datetime import datetime

from app.business.case_graph import _compromise
from app.business.case_graph import _derived
from app.business.case_graph import _iso
from app.business.case_graph import node_id
from app.datamgmt.case import case_graph_relations_db as gdb
from app.models import graph_relation_vocab as gv

GAP_KINDS = (
    ('compromised_unrelated', 'Compromised assets with no relation'),
    ('ioc_orphans', 'IOCs on no event and linked to no asset'),
    ('untyped_pairs', 'Seen together often, with no typed relation'),
    ('relations_without_events', 'Relations with no supporting event'),
    ('to_review', 'Suggestions to review'),
)


def _list(key, label, items):
    return {'key': key, 'label': label, 'count': len(items), 'items': items[:gv.GAP_ITEMS_MAX],
            'truncated': len(items) > gv.GAP_ITEMS_MAX}


def gaps(case_id):
    """{'generated_at', 'gaps': [{key, label, count, items, truncated}]} in GAP_KINDS order."""
    assets = gdb.graph_assets(case_id)
    iocs = gdb.graph_iocs(case_id)
    labels = {node_id('asset', a.asset_id): a.asset_name or '' for a in assets}
    labels.update({node_id('ioc', i.ioc_id): i.ioc_value or '' for i in iocs})
    labels.update({node_id('node', n.id): n.label for n in gdb.graph_nodes(case_id)})
    stored = gdb.stored_relations(case_id)
    live = [r for r in stored if r.status != 'rejected']
    related = set()
    typed_pairs = set()
    for r in live:
        source, target = gdb.relation_ends(r)
        related.add(source)
        related.add(target)
        if r.relation_type is None or r.relation_type.name not in gv.DERIVED_TYPES:
            typed_pairs.add(gdb.normalise_ends(False, source, target))
    links = gdb.ioc_asset_links(case_id)
    linked_iocs = {ioc_id for ioc_id, _a in links}
    on_events = gdb.ioc_ids_on_events(case_id)

    out = []
    items = [{'id': node_id('asset', a.asset_id), 'label': a.asset_name or '', 'type': a.type_name}
             for a in assets if _compromise(a.asset_compromise_status_id) == 'compromised'
             and ('asset', a.asset_id) not in related]
    out.append(_list(*GAP_KINDS[0], items))

    items = [{'id': node_id('ioc', i.ioc_id), 'label': i.ioc_value or '', 'type': i.type_name}
             for i in iocs if i.ioc_id not in on_events and i.ioc_id not in linked_iocs
             and ('ioc', i.ioc_id) not in related]
    out.append(_list(*GAP_KINDS[1], items))

    rows = gdb.event_objects(case_id)
    pairs = []
    for (source, target), event_ids in _derived(case_id, rows).items():
        ids = sorted(set(event_ids))
        if len(ids) < gv.GAP_PAIR_EVENTS_MIN or (source, target) in typed_pairs:
            continue
        s, t = node_id(*source), node_id(*target)
        pairs.append({'source': s, 'target': t, 'source_label': labels.get(s, s), 'target_label': labels.get(t, t),
                      'events': len(ids), 'event_ids': ids[:gv.EVENTS_PER_PAIR_MAX]})
    pairs.sort(key=lambda p: (-p['events'], p['source'], p['target']))
    out.append(_list(*GAP_KINDS[2], pairs))

    rel_events = gdb.relation_events(case_id)
    rels = [_relation_item(r, labels) for r in live if not rel_events.get(r.id)]
    out.append(_list(*GAP_KINDS[3], rels))

    pending = [r for r in live if r.status == 'pending']
    pending.sort(key=lambda r: (r.confidence is None, -(r.confidence or 0), r.id))
    out.append(_list(*GAP_KINDS[4], [_relation_item(r, labels) for r in pending]))
    return {'generated_at': _iso(datetime.utcnow()), 'gaps': out}


def _relation_item(rel, labels):
    source, target = gdb.relation_ends(rel)
    s, t = node_id(*source), node_id(*target)
    rt = rel.relation_type
    return {'id': 'rel:%d' % rel.id, 'rel_id': rel.id, 'type': rt.name if rt else None,
            'type_label': rt.label if rt else None, 'directed': bool(rt.directed) if rt else True,
            'source': s, 'target': t, 'source_label': labels.get(s, s), 'target_label': labels.get(t, t),
            'origin': rel.origin, 'status': rel.status, 'confidence': rel.confidence, 'note': rel.note}
