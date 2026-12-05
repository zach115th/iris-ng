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

"""The case Graph tab (iris-ng 2026-12-03): typed relations between a case's assets and IOCs, the graph the page
draws, and its STIX 2.1 export.

What the graph holds:
  * objects - every asset and IOC of the case, with what the canvas draws on them (compromise, flags, the registry's
    criticality, analysis status, TLP, tags, how many other cases the viewer may open hold the same one);
  * relations of three kinds - `stored` (case_graph_relation: drawn by an analyst, or sent by a module, an import or,
    later, an AI suggestion; accepted / pending / rejected), `link` (the IOC <-> asset links the IOC and Assets pages
    make, shown as "Related to", changed there) and `derived` (two objects on the same timeline event shown on the
    graph, "Seen together"; two IOCs only when the event names nothing else, as the graph always drew them);
  * data layers asked for by name - timeline events, evidence, notes, alerts (needs `alerts_read`), other cases,
    vulnerabilities (open findings).

Rules: reading needs case read access, changing a relation full access (the routes check). Both ends of a relation
are objects of the case, never the same one; a relation of an undirected type is stored once with its ends in a fixed
order; a type is not repeated between the same two ends. `co_occurs` is never drawn by hand: it is stored only when an
analyst materialises a derived pair (the pair's events copied with it; the derived pair is then no longer sent).
Pending and rejected relations are never exported. The STIX export carries the IOCs whose TLP allows sharing (GREEN,
CLEAR) and the accepted relations between two of them; assets carry no TLP and stay out, with every relation that
touches one.

Supporting events (iris-ng 2026-12-04): a stored relation keeps the timeline events that support it
(case_graph_relation_event; picked in the relation dialog, copied when materialising); an object's are the events shown
on the graph that name it; a derived pair's are the events naming both. First / last seen come from them.

Free nodes (iris-ng 2026-12-05): a node of the case's own that is not an asset or an IOC (business/case_graph_nodes.py)
is an object of the graph like them - an end of a stored relation, listed, searched, exported with the case. The
STIX export leaves them out with every relation that touches one, as it does assets.

Undo (iris-ng 2026-12-05): every stored relation carries a `stamp` (when it last changed); a change or a delete sent
with `expect` = the stamp the page knows is refused (409 `changed`) when someone changed the relation since. A delete
asked with `restore` answers a signed snapshot the page's undo sends back (business/case_graph_undo.py).
"""

import json
import re
from datetime import datetime
from datetime import timezone

from sqlalchemy.exc import IntegrityError

from app import db
from app.business.graph_relation_types import GraphError
from app.business.graph_relation_types import list_types
from app.business.graph_relation_types import type_by_ref
from app.datamgmt.case import case_graph_relations_db as gdb
from app.models import graph_relation_vocab as gv
from app.models.models import CaseGraphRelation
from app.models.models import CompromiseStatus

DESCRIPTION_MAX = 500           # characters of an object's description the payload carries
SHAREABLE_TLP_IDS = (3, 4)      # GREEN, CLEAR (business/ioc_correlation.py's _SHAREABLE_TLP_IDS)


def _iso(value):
    """Stored datetimes are naive UTC: say so."""
    return value.isoformat() + 'Z' if value is not None else None


def node_id(kind, ref_id):
    return '%s:%d' % (kind, int(ref_id))


def _tags(raw):
    return [t.strip() for t in (raw or '').split(',') if t.strip()]


def _short(text):
    text = (text or '').strip()
    return text if len(text) <= DESCRIPTION_MAX else text[:DESCRIPTION_MAX - 1] + '…'


def _compromise(status_id):
    try:
        return CompromiseStatus(status_id).name
    except (ValueError, TypeError):
        return 'to_be_determined'


# ---------------------------------------------------------------- relations

def _int(value):
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _end(p, field, ends, kinds=gv.OBJECT_KINDS):
    """(kind, id) of a relation end from {"kind": "asset" | "ioc" | "node", "id": <id>}, checked to be an object of the
    case. `ends` = gdb.case_end_ids(case_id)."""
    shape = '%s must be {"kind": %s, "id": <id>}.' % (field, ' | '.join('"%s"' % k for k in kinds))
    if not isinstance(p, dict):
        raise GraphError(shape)
    kind, ref = p.get('kind'), _int(p.get('id'))
    if kind not in kinds or ref is None:
        raise GraphError(shape)
    if ref not in ends.get(kind, ()):
        raise GraphError('%s: no %s #%d in this case.' % (field, gv.OBJECT_KIND_LABELS[kind], ref), status=404,
                         data={'code': 'not_in_case'})
    return kind, ref


def _drawable_type(ref):
    t = type_by_ref(ref)
    if t is None:
        raise GraphError('Unknown relation type %r.' % (ref,), status=404, data={'code': 'unknown_type'})
    if t.name in gv.DERIVED_TYPES:
        raise GraphError('"%s" is drawn from the timeline and cannot be drawn by hand.' % t.label,
                         data={'code': 'derived_type'})
    return t


def _note(value):
    if value is None:
        return None
    if not isinstance(value, str):
        raise GraphError('Note must be text.')
    value = value.strip()
    if len(value) > gv.NOTE_MAX:
        raise GraphError('Note is longer than %d characters.' % gv.NOTE_MAX)
    return value or None


def _confidence(value):
    if value is None:
        return None
    v = _int(value)
    if v is None or not gv.CONFIDENCE_MIN <= v <= gv.CONFIDENCE_MAX:
        raise GraphError('Confidence must be a whole number from 0 to 100.')
    return v


def _events(case_id, value):
    """The supporting events of a relation from a JSON list of timeline event ids of the case (None when absent)."""
    if value is None:
        return None
    if not isinstance(value, list):
        raise GraphError('events must be a list of timeline event ids.')
    ids = []
    for v in value:
        i = _int(v)
        if i is None:
            raise GraphError('events must be a list of timeline event ids.')
        if i not in ids:
            ids.append(i)
    if len(ids) > gv.RELATION_EVENTS_MAX:
        raise GraphError('A relation keeps at most %d events.' % gv.RELATION_EVENTS_MAX)
    known = gdb.case_event_ids(case_id, ids)
    for i in ids:
        if i not in known:
            raise GraphError('No timeline event #%d in this case.' % i, status=404,
                             data={'code': 'event_not_in_case'})
    return ids


def _check_unique(case_id, type_id, source, target, exclude_id=None):
    dup = gdb.find_relation(case_id, type_id, source, target, exclude_id=exclude_id)
    if dup is not None:
        raise GraphError('This relation exists already.', status=409, data={'code': 'duplicate', 'relation_id': dup.id})


def stamp(obj):
    """When a stored relation (or a free node) last changed, as the page's undo compares it: opaque text."""
    when = obj.updated_at or obj.created_at
    return when.isoformat() if when is not None else None


def check_expect(obj, expect):
    """`expect` = the stamp the caller knows (None: no check). 409 `changed` when the row changed since."""
    if expect is None:
        return
    if not isinstance(expect, str) or expect != stamp(obj):
        raise GraphError('Someone changed it since: reload the graph.', status=409,
                         data={'code': 'changed', 'stamp': stamp(obj)})


def _flush_unique():
    """Flush inside a savepoint: a relation another request stored meanwhile answers 409, not 500."""
    try:
        with db.session.begin_nested():
            db.session.flush()
    except IntegrityError:
        raise GraphError('This relation exists already.', status=409, data={'code': 'duplicate'})


def create_relation(case_id, p, user_id):
    """Stores a relation from a JSON body {type, source, target, note?, status?, origin?, confidence?, events?}. An API
    client may say it is a module or an import; only the server marks a relation as an AI suggestion. `events` = the
    ids of the timeline events that support it."""
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    t = _drawable_type(p.get('type', p.get('type_id')))
    ends = gdb.case_end_ids(case_id)
    source = _end(p.get('source'), 'Source', ends)
    target = _end(p.get('target'), 'Target', ends)
    if source == target:
        raise GraphError('A relation joins two different objects.', data={'code': 'same_object'})
    events = _events(case_id, p.get('events'))
    origin = p.get('origin', 'analyst')
    if origin not in ('analyst', 'module', 'import'):
        raise GraphError('Origin: analyst, module or import.')
    status = p.get('status', 'accepted')
    if status not in ('accepted', 'pending'):
        raise GraphError('A new relation is accepted or pending.')
    if gdb.count_case_relations(case_id) >= gv.RELATIONS_PER_CASE_MAX:
        raise GraphError('This case holds %d relations already.' % gv.RELATIONS_PER_CASE_MAX, status=409)
    source, target = gdb.normalise_ends(bool(t.directed), source, target)
    _check_unique(case_id, t.id, source, target)
    rel = CaseGraphRelation(case_id=case_id, type_id=t.id, origin=origin, status=status,
                            note=_note(p.get('note')), confidence=_confidence(p.get('confidence')),
                            created_by_id=user_id)
    gdb.set_relation_ends(rel, source, target)
    rel.relation_type = t
    db.session.add(rel)
    _flush_unique()
    if events:
        gdb.set_relation_events(rel.id, events)
    return rel


def update_relation(rel, p, user_id):
    """Changes a relation from a JSON body with any of {type, note, status, confidence, swap, events}. `swap` turns a
    directed relation around; a type change keeps the ends (ordered again when the new type has no direction);
    `events` replaces the supporting events (`[]` or null: none). A materialised "Seen together" keeps its type."""
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    check_expect(rel, p.get('expect'))
    events = _events(rel.case_id, p.get('events')) if 'events' in p else None
    source, target = gdb.relation_ends(rel)
    t = rel.relation_type
    if 'type' in p or 'type_id' in p:
        ref = p.get('type', p.get('type_id'))
        same = type_by_ref(ref)
        t = same if same is not None and same.id == rel.type_id else _drawable_type(ref)
    if p.get('swap') is True:
        if not t.directed:
            raise GraphError('"%s" has no direction to turn around.' % t.label, data={'code': 'undirected'})
        source, target = target, source
    elif 'swap' in p and p.get('swap') is not False:
        raise GraphError('swap must be true or false.')
    source, target = gdb.normalise_ends(bool(t.directed), source, target)
    if (t.id, source, target) != (rel.type_id, ) + gdb.relation_ends(rel):
        _check_unique(rel.case_id, t.id, source, target, exclude_id=rel.id)
        rel.type_id = t.id
        rel.relation_type = t
        gdb.set_relation_ends(rel, source, target)
    if 'note' in p:
        rel.note = _note(p.get('note'))
    if 'confidence' in p:
        rel.confidence = _confidence(p.get('confidence'))
    if 'status' in p:
        status = p.get('status')
        if status not in gv.STATUSES:
            raise GraphError('Status: %s.' % ', '.join(gv.STATUSES))
        if status != rel.status:
            rel.status = status
            if status in ('accepted', 'rejected'):
                rel.reviewed_at = datetime.utcnow()
                rel.reviewed_by_id = user_id
            else:
                # back to review (an undo of an accept / reject): nobody has reviewed it
                rel.reviewed_at = None
                rel.reviewed_by_id = None
    rel.updated_at = datetime.utcnow()
    rel.updated_by_id = user_id
    _flush_unique()
    if 'events' in p:
        gdb.set_relation_events(rel.id, events or [])
    return rel


def materialise_relation(case_id, p, user_id):
    """Stores a derived "Seen together" pair from a JSON body {source, target, note?}: a `co_occurs` relation, drawn
    by an analyst and accepted, keeping the events the pair is seen on (the first RELATION_EVENTS_MAX in time order)
    whatever the timeline does afterwards. 404 `not_derived` when the timeline does not draw that pair."""
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    ends = gdb.case_end_ids(case_id)
    source = _end(p.get('source'), 'Source', ends, ('asset', 'ioc'))
    target = _end(p.get('target'), 'Target', ends, ('asset', 'ioc'))
    if source == target:
        raise GraphError('A relation joins two different objects.', data={'code': 'same_object'})
    rows = gdb.event_objects(case_id)
    pair = gdb.normalise_ends(False, source, target)
    event_ids = _derived(case_id, rows).get(pair)
    if not event_ids:
        raise GraphError('These two objects are not seen together on a timeline event shown on the graph.',
                         status=404, data={'code': 'not_derived'})
    t = type_by_ref(gv.DERIVED_TYPES[0])
    if t is None:
        raise GraphError('The "Seen together" type is missing.', status=404, data={'code': 'unknown_type'})
    note = _note(p.get('note'))
    if gdb.count_case_relations(case_id) >= gv.RELATIONS_PER_CASE_MAX:
        raise GraphError('This case holds %d relations already.' % gv.RELATIONS_PER_CASE_MAX, status=409)
    _check_unique(case_id, t.id, *pair)
    rel = CaseGraphRelation(case_id=case_id, type_id=t.id, origin='analyst', status='accepted', note=note,
                            created_by_id=user_id)
    gdb.set_relation_ends(rel, *pair)
    rel.relation_type = t
    db.session.add(rel)
    _flush_unique()
    dates = {r[0]: r[2] for r in rows}
    ordered = sorted(set(event_ids), key=lambda e: gdb.event_order((e, dates.get(e))))
    gdb.set_relation_events(rel.id, ordered[:gv.RELATION_EVENTS_MAX])
    return rel


def delete_relation(rel, expect=None):
    check_expect(rel, expect)
    db.session.delete(rel)
    db.session.flush()


# ---------------------------------------------------------------- bulk actions on selected objects

_OBJECT_REF_RE = re.compile(r'(asset|ioc):([1-9][0-9]{0,17})')


def object_refs(case_id, value):
    """[(kind, id)] from a JSON list of node ids ("asset:<id>", "ioc:<id>") of the case, each once."""
    if not isinstance(value, list) or not value:
        raise GraphError('objects must be a list of object ids ("asset:<id>" or "ioc:<id>").')
    if len(value) > gv.BULK_OBJECTS_MAX:
        raise GraphError('At most %d objects at once.' % gv.BULK_OBJECTS_MAX)
    assets, iocs = gdb.case_object_ids(case_id)
    out = []
    for v in value:
        m = _OBJECT_REF_RE.fullmatch(v) if isinstance(v, str) else None
        if m is None:
            raise GraphError('objects must be a list of object ids ("asset:<id>" or "ioc:<id>").')
        kind, ref = m.group(1), int(m.group(2))
        if ref not in (assets if kind == 'asset' else iocs):
            raise GraphError('No %s #%d in this case.' % (gv.OBJECT_KIND_LABELS[kind], ref), status=404,
                             data={'code': 'not_in_case'})
        if (kind, ref) not in out:
            out.append((kind, ref))
    return out


def clean_tag(value):
    if not isinstance(value, str):
        raise GraphError('Tag must be text.')
    tag = value.strip()
    if not tag:
        raise GraphError('Tag is empty.')
    if len(tag) > gv.TAG_MAX:
        raise GraphError('A tag is at most %d characters.' % gv.TAG_MAX)
    if ',' in tag:
        raise GraphError('A tag holds no comma.')
    return tag


def add_tag(case_id, p):
    """Adds one tag to every selected asset and IOC that lacks it (ignoring case), from a JSON body {objects, tag}.
    As an edit on the Assets or IOC page: a history line on each object changed, then the update hooks. Commits.
    Returns {'tag', 'changed': [node ids], 'unchanged': count}."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.datamgmt.manage.manage_tags_db import add_db_tag
    from app.datamgmt.states import update_assets_state
    from app.datamgmt.states import update_ioc_state
    from app.iris_engine.module_handler.module_handler import call_modules_hook
    from app.models.models import CaseAssets
    from app.models.models import Ioc
    from app.util import add_obj_history_entry
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    tag = clean_tag(p.get('tag'))
    refs = object_refs(case_id, p.get('objects'))
    changed, unchanged = [], 0
    for kind, ref in refs:
        obj = db.session.get(CaseAssets, ref) if kind == 'asset' else db.session.get(Ioc, ref)
        field = 'asset_tags' if kind == 'asset' else 'ioc_tags'
        tags = _tags(getattr(obj, field))
        if tag.lower() in {t.lower() for t in tags}:
            unchanged += 1
            continue
        setattr(obj, field, ','.join(tags + [tag]))
        add_obj_history_entry(obj, 'tag "%s" added from the graph' % tag)
        flag_modified(obj, 'modification_history')
        changed.append((kind, obj))
    if any(k == 'asset' for k, _o in changed):
        update_assets_state(caseid=case_id)
    if any(k == 'ioc' for k, _o in changed):
        update_ioc_state(case_id)
    db.session.commit()
    if changed:
        add_db_tag(tag)
    for kind, obj in changed:
        hook = 'on_postload_asset_update' if kind == 'asset' else 'on_postload_ioc_update'
        call_modules_hook(hook, data=obj, caseid=case_id)
    return {'tag': tag, 'unchanged': unchanged,
            'changed': [node_id(k, o.asset_id if k == 'asset' else o.ioc_id) for k, o in changed]}


def _seen(items):
    """(first seen, last seen) of (event id, date) pairs in time order."""
    dated = [d for _e, d in items if d is not None]
    return (_iso(dated[0]), _iso(dated[-1])) if dated else (None, None)


_EVENT_REF_RE = re.compile(r'#([1-9][0-9]{0,17})')


def search_events(case_id, q):
    """The relation dialogs' event picker: {events: [{id, title, date, tz, category}], truncated}, newest first, at
    most EVENT_SEARCH_MAX. `q` = words the event title must all hold (ignoring case), or "#<id>" for one event."""
    text = q.strip() if isinstance(q, str) else ''
    if len(text) > gv.EVENT_SEARCH_TEXT_MAX:
        raise GraphError('At most %d characters.' % gv.EVENT_SEARCH_TEXT_MAX)
    m = _EVENT_REF_RE.fullmatch(text)
    event_id, words = (int(m.group(1)), []) if m else (None, text.split())
    rows = gdb.search_events(case_id, event_id, words, gv.EVENT_SEARCH_MAX + 1)
    return {'events': [{'id': r.event_id, 'title': r.event_title or 'Event #%d' % r.event_id,
                        'date': _iso(r.event_date), 'tz': r.event_tz, 'category': r.category}
                       for r in rows[:gv.EVENT_SEARCH_MAX]],
            'truncated': len(rows) > gv.EVENT_SEARCH_MAX}


def relation_row(rel, users=None, events=None):
    """A stored relation as the payload sends it. `events` = its (event id, date) pairs in time order (read when
    None)."""
    source, target = gdb.relation_ends(rel)
    users = users or {}
    if events is None:
        events = gdb.relation_events(rel.case_id, [rel.id]).get(rel.id, [])
    first, last = _seen(events)
    return {'id': 'rel:%d' % rel.id, 'rel_id': rel.id, 'kind': 'stored',
            'type': rel.relation_type.name if rel.relation_type else None, 'type_id': rel.type_id,
            'source': node_id(*source), 'target': node_id(*target), 'origin': rel.origin, 'status': rel.status,
            'note': rel.note, 'confidence': rel.confidence,
            'created_at': _iso(rel.created_at), 'created_by': users.get(rel.created_by_id),
            'updated_at': _iso(rel.updated_at), 'reviewed_at': _iso(rel.reviewed_at),
            'reviewed_by': users.get(rel.reviewed_by_id),
            'events': len(events), 'event_ids': [e for e, _d in events], 'first_seen': first, 'last_seen': last,
            'stamp': stamp(rel)}


def describe(rel, labels):
    """'pc1337 -[Executed on]-> 10.15.20.11' for the activity log, from {node id: label}."""
    source, target = gdb.relation_ends(rel)
    t = rel.relation_type
    arrow = '->' if t is not None and t.directed else '--'
    return '%s -[%s]%s %s' % (labels.get(node_id(*source), node_id(*source)), t.label if t else '?', arrow,
                              labels.get(node_id(*target), node_id(*target)))


def object_labels(case_id):
    out = {node_id('asset', a.asset_id): a.asset_name for a in gdb.graph_assets(case_id)}
    out.update({node_id('ioc', i.ioc_id): i.ioc_value for i in gdb.graph_iocs(case_id)})
    out.update({node_id('node', n.id): n.label for n in gdb.graph_nodes(case_id)})
    return out


def user_names(ids):
    from app.models.authorization import User
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    return {u.id: {'id': u.id, 'name': u.name} for u in User.query.filter(User.id.in_(sorted(ids))).all()}


# ---------------------------------------------------------------- the graph

def _derived(case_id, rows=None):
    """{(source, target): [event ids]} - pairs of objects on the same timeline event shown on the graph. `rows` =
    gdb.event_objects(case_id) when the caller has read them already."""
    per_event = {}
    for event_id, _title, _date, _tz, kind, ref in (gdb.event_objects(case_id) if rows is None else rows):
        per_event.setdefault(event_id, [])
        if (kind, ref) not in per_event[event_id]:
            per_event[event_id].append((kind, ref))
    pairs = {}
    for event_id, objs in per_event.items():
        for i in range(len(objs)):
            for j in range(i + 1, len(objs)):
                a, b = objs[i], objs[j]
                if a[0] == 'ioc' and b[0] == 'ioc' and len(objs) != 2:
                    continue
                pairs.setdefault(gdb.normalise_ends(False, a, b), []).append(event_id)
    return pairs


def graph_payload(case_id, viewer_case_ids, layers=(), alerts_allowed=False, can_edit=False,
                  customer_allowed=None, viewer_id=None):
    """The Graph tab's data. `viewer_case_ids` = the cases the viewer may open (for "seen in other cases" and the
    Other cases layer), `layers` = the data layers asked for (unknown names are ignored), `alerts_allowed` = the
    viewer may read alerts, `customer_allowed(customer_id)` = the viewer may see that customer's alerts, `viewer_id`
    = who reads it (which saved views they may change)."""
    from app.business.asset_flags import flags_for_case
    from app.business.case_graph_nodes import node_object
    from app.business.case_graph_views import views_payload
    assets = gdb.graph_assets(case_id)
    iocs = gdb.graph_iocs(case_id)
    flags = flags_for_case(case_id)
    criticality = gdb.registry_criticality(case_id)
    other_iocs = gdb.other_case_iocs(case_id, [i.ioc_id for i in iocs], viewer_case_ids)
    other_assets = gdb.other_case_assets(case_id, viewer_case_ids)
    cross = {}
    for ref, cid, _n, _c in other_assets:
        cross.setdefault(node_id('asset', ref), set()).add(cid)
    for ref, cid, _n, _c in other_iocs:
        cross.setdefault(node_id('ioc', ref), set()).add(cid)
    events = gdb.event_objects(case_id)
    dates = {}
    per_object = {}
    for eid, _title, date, _tz, kind, ref in events:
        dates[eid] = date
        per_object.setdefault(node_id(kind, ref), {})[eid] = date
    obj_events = {k: sorted(v.items(), key=gdb.event_order) for k, v in per_object.items()}
    wanted_events = set()

    def seen_fields(nid):
        items = obj_events.get(nid, [])
        first, last = _seen(items)
        ids = [e for e, _d in items[:gv.OBJECT_EVENTS_MAX]]
        wanted_events.update(ids)
        return {'first_seen': first, 'last_seen': last, 'on_timeline': bool(items), 'events': len(items),
                'event_ids': ids}

    objects = []
    for a in assets:
        nid = node_id('asset', a.asset_id)
        comp = _compromise(a.asset_compromise_status_id)
        icon = a.icon_compromised if comp == 'compromised' else a.icon_not_compromised
        row = {
            'id': nid, 'kind': 'asset', 'ref_id': a.asset_id, 'label': a.asset_name or '', 'type': a.type_name,
            'type_id': a.asset_type_id, 'icon': icon or None, 'compromise': comp,
            'analysis_status': a.analysis_status, 'ip': a.asset_ip, 'domain': a.asset_domain,
            'description': _short(a.asset_description), 'tags': _tags(a.asset_tags),
            'flags': [{'name': f['name'], 'color': f['color'], 'icon': f['icon'], 'kind': f['kind']}
                      for f in flags.get(a.asset_id, [])],
            'criticality': criticality.get(a.asset_id), 'cross_case': len(cross.get(nid, ())),
        }
        row.update(seen_fields(nid))
        objects.append(row)
    for i in iocs:
        nid = node_id('ioc', i.ioc_id)
        row = {
            'id': nid, 'kind': 'ioc', 'ref_id': i.ioc_id, 'label': i.ioc_value or '', 'type': i.type_name,
            'type_id': i.ioc_type_id, 'tlp': i.tlp_name, 'tlp_id': i.ioc_tlp_id,
            'description': _short(i.ioc_description), 'tags': _tags(i.ioc_tags),
            'cross_case': len(cross.get(nid, ())),
        }
        row.update(seen_fields(nid))
        objects.append(row)
    nodes = gdb.graph_nodes(case_id)

    stored = gdb.stored_relations(case_id)
    users = user_names([r.created_by_id for r in stored] + [r.reviewed_by_id for r in stored] +
                       [n.created_by_id for n in nodes])
    for n in nodes:
        objects.append(node_object(n, users))
    rel_events = gdb.relation_events(case_id)
    relations = []
    materialised = set()
    for r in stored:
        row = relation_row(r, users, rel_events.get(r.id, []))
        wanted_events.update(row['event_ids'])
        relations.append(row)
        if row['type'] in gv.DERIVED_TYPES:
            materialised.add((row['source'], row['target']))
    for ioc_id, asset_id in gdb.ioc_asset_links(case_id):
        source, target = gdb.normalise_ends(False, ('ioc', ioc_id), ('asset', asset_id))
        relations.append({'id': 'link:ioc_asset:%d:%d' % (ioc_id, asset_id), 'kind': 'link', 'link': 'ioc_asset',
                          'type': gv.LINK_TYPE, 'source': node_id(*source), 'target': node_id(*target),
                          'origin': 'link', 'status': 'accepted'})
    for (source, target), event_ids in sorted(_derived(case_id, events).items()):
        if (node_id(*source), node_id(*target)) in materialised:
            continue
        items = sorted(((e, dates.get(e)) for e in set(event_ids)), key=gdb.event_order)
        first, last = _seen(items)
        ids = [e for e, _d in items[:gv.EVENTS_PER_PAIR_MAX]]
        wanted_events.update(ids)
        relations.append({'id': 'derived:%s|%s' % (node_id(*source), node_id(*target)), 'kind': 'derived',
                          'type': gv.DERIVED_TYPES[0], 'source': node_id(*source), 'target': node_id(*target),
                          'origin': 'timeline', 'status': 'accepted', 'events': len(items),
                          'event_ids': ids, 'first_seen': first, 'last_seen': last})
    event_map = {}
    for eid, (title, date, tz, category) in gdb.event_details(case_id, wanted_events).items():
        event_map[str(eid)] = {'id': eid, 'title': title or 'Event #%d' % eid, 'date': _iso(date), 'tz': tz,
                               'category': category}

    wanted = [l for l in gv.LAYERS if l in set(layers or ())]
    out_layers = {}
    for layer in wanted:
        if layer == 'alerts' and not alerts_allowed:
            out_layers[layer] = {'unavailable': 'Seeing alerts needs the alerts_read permission.', 'nodes': [],
                                 'edges': [], 'truncated': False}
            continue
        out_layers[layer] = _layer(layer, case_id, events, other_assets, other_iocs, customer_allowed)

    views, default_view = views_payload(case_id, viewer_id, bool(can_edit))
    return {'case_id': case_id, 'generated_at': _iso(datetime.utcnow()), 'objects': objects,
            'relations': relations, 'events': event_map, 'layers': out_layers, 'types': list_types(),
            'can_edit': bool(can_edit),
            'node_kinds': [{'value': v, 'label': label} for v, label in gv.NODE_KINDS],
            'views': views, 'default_view': default_view,
            'limits': {'relations_per_case': gv.RELATIONS_PER_CASE_MAX, 'layer_nodes': gv.LAYER_NODES_MAX,
                       'events_per_pair': gv.EVENTS_PER_PAIR_MAX, 'note_max': gv.NOTE_MAX,
                       'relation_events': gv.RELATION_EVENTS_MAX, 'object_events': gv.OBJECT_EVENTS_MAX,
                       'bulk_objects': gv.BULK_OBJECTS_MAX, 'tag_max': gv.TAG_MAX,
                       'paste_text': gv.PASTE_TEXT_MAX, 'paste_items': gv.PASTE_ITEMS_MAX,
                       'node_label': gv.NODE_LABEL_MAX, 'nodes_per_case': gv.NODES_PER_CASE_MAX,
                       'view_name': gv.VIEW_NAME_MAX, 'views_per_case': gv.VIEWS_PER_CASE_MAX,
                       'view_search': gv.VIEW_SEARCH_MAX, 'view_nodes': gv.VIEW_NODES_MAX,
                       'suggestions_per_run': gv.SUGGESTIONS_PER_RUN_MAX}}


def _layer(layer, case_id, events, other_assets, other_iocs, customer_allowed=None):
    nodes, edges, seen = [], [], {}

    def add(nid, node):
        if nid in seen:
            return True
        if len(nodes) >= gv.LAYER_NODES_MAX:
            return False
        seen[nid] = True
        node['id'] = nid
        node['kind'] = layer_kind[layer]
        nodes.append(node)
        return True

    layer_kind = {'events': 'event', 'evidence': 'evidence', 'notes': 'note', 'alerts': 'alert', 'cases': 'case',
                  'vulnerabilities': 'vulnerability'}
    truncated = False
    if layer == 'events':
        for event_id, title, date, tz, kind, ref in events:
            nid = 'event:%d' % event_id
            if not add(nid, {'ref_id': event_id, 'label': title or 'Event #%d' % event_id, 'date': _iso(date),
                             'tz': tz}):
                truncated = True
                continue
            edges.append({'source': nid, 'target': node_id(kind, ref)})
    elif layer == 'evidence':
        for evidence_id, filename, asset_id in gdb.evidence_links(case_id):
            nid = 'evidence:%d' % evidence_id
            if not add(nid, {'ref_id': evidence_id, 'label': filename or 'Evidence #%d' % evidence_id}):
                truncated = True
                continue
            edges.append({'source': nid, 'target': node_id('asset', asset_id)})
    elif layer == 'notes':
        for note_id, title, ioc_id in gdb.note_links(case_id):
            nid = 'note:%d' % note_id
            if not add(nid, {'ref_id': note_id, 'label': title or 'Note #%d' % note_id}):
                truncated = True
                continue
            edges.append({'source': nid, 'target': node_id('ioc', ioc_id)})
    elif layer == 'alerts':
        for alert_id, title, severity, when, customer_id, kind, ref in gdb.alert_objects(case_id):
            if customer_allowed is None or not customer_allowed(customer_id):
                continue
            nid = 'alert:%d' % alert_id
            if not add(nid, {'ref_id': alert_id, 'label': title or 'Alert #%d' % alert_id, 'severity': severity,
                             'date': _iso(when)}):
                truncated = True
                continue
            edges.append({'source': nid, 'target': node_id(kind, ref)})
    elif layer == 'cases':
        for kind, rows in (('asset', other_assets), ('ioc', other_iocs)):
            for ref, cid, name, client in rows:
                nid = 'case:%d' % cid
                if not add(nid, {'ref_id': cid, 'label': name or 'Case #%d' % cid, 'client': client}):
                    truncated = True
                    continue
                edges.append({'source': node_id(kind, ref), 'target': nid})
    elif layer == 'vulnerabilities':
        from app.datamgmt.case.case_graph_db import get_case_open_vulnerability_findings
        for row in get_case_open_vulnerability_findings(case_id):
            nid = 'vulnerability:%d' % row.vulnerability_id
            if not add(nid, {'ref_id': row.vulnerability_id, 'label': row.identifier, 'title': row.title,
                             'severity': row.severity,
                             'cvss': float(row.cvss_score) if row.cvss_score is not None else None}):
                truncated = True
                continue
            edge = {'source': nid, 'target': node_id('asset', row.asset_id), 'status': row.remediation_status}
            if edge not in edges:
                edges.append(edge)
    return {'nodes': nodes, 'edges': edges, 'truncated': truncated}


# ---------------------------------------------------------------- STIX 2.1

def stix_bundle(case_id, now_utc=None):
    """(bundle dict, IOCs withheld by TLP, relations withheld) - see the module docstring for what is exported. A
    relation with an asset or a free node at an end is withheld (counted): neither is exported."""
    from app.iris_engine import stix_export as sx
    from app.models.cases import Cases
    now = now_utc or datetime.now(timezone.utc)
    now_str = sx._ts(now)
    case = db.session.get(Cases, case_id)
    valid_from = now_str
    if case is not None and case.open_date is not None:
        valid_from = sx._ts(datetime(case.open_date.year, case.open_date.month, case.open_date.day,
                                     tzinfo=timezone.utc))
    iocs = gdb.graph_iocs(case_id)
    exported = {}
    withheld_iocs = 0
    objects = []
    for i in iocs:
        if i.ioc_tlp_id not in SHAREABLE_TLP_IDS:
            withheld_iocs += 1
            continue
        type_name = i.type_name or 'unknown'
        sid = sx._sid('indicator', 'iris-ng:ioc:%s:%s' % (type_name, i.ioc_value))
        if node_id('ioc', i.ioc_id) in exported:
            continue
        pattern, note = sx._ioc_pattern(type_name, i.ioc_value or '')
        exported[node_id('ioc', i.ioc_id)] = sid
        if any(o['id'] == sid for o in objects):
            continue
        obj = {'type': 'indicator', 'spec_version': '2.1', 'id': sid, 'created': now_str, 'modified': now_str,
               'created_by_ref': sx._IRIS_NG_IDENTITY_ID, 'name': i.ioc_value,
               'description': 'Indicator of IRIS-NG case #%d.' % case_id + (' Note: %s' % note if note else ''),
               'indicator_types': ['malicious-activity'], 'pattern': pattern, 'pattern_type': 'stix',
               'valid_from': valid_from, 'labels': [type_name], 'object_marking_refs': [sx._TLP_GREEN_ID]}
        objects.append(obj)

    types = {t['name']: t for t in list_types()}
    payload_relations = []
    for rel in gdb.stored_relations(case_id):
        if rel.status != 'accepted':
            continue
        payload_relations.append(relation_row(rel, events=[]))
    for ioc_id, asset_id in gdb.ioc_asset_links(case_id):
        payload_relations.append({'type': gv.LINK_TYPE, 'source': node_id('ioc', ioc_id),
                                  'target': node_id('asset', asset_id), 'kind': 'link'})
    for (source, target), _ids in sorted(_derived(case_id).items()):
        payload_relations.append({'type': gv.DERIVED_TYPES[0], 'source': node_id(*source),
                                  'target': node_id(*target), 'kind': 'derived'})
    relationships, withheld_rel, seen = [], 0, set()
    for r in payload_relations:
        a, b = exported.get(r['source']), exported.get(r['target'])
        t = types.get(r['type'])
        if a is None or b is None or t is None or a == b:
            withheld_rel += 1
            continue
        key = (t['stix_relationship'], a, b) if t['directed'] else (t['stix_relationship'],) + tuple(sorted((a, b)))
        if key in seen:
            continue
        seen.add(key)
        relationships.append({
            'type': 'relationship', 'spec_version': '2.1',
            'id': sx._sid('relationship', 'iris-ng:case:%d:%s:%s:%s:%s' % (case_id, r['type'], key[0], key[1],
                                                                             key[2])),
            'created': now_str, 'modified': now_str, 'created_by_ref': sx._IRIS_NG_IDENTITY_ID,
            'relationship_type': t['stix_relationship'], 'source_ref': a, 'target_ref': b,
            'description': t['label'], 'object_marking_refs': [sx._TLP_GREEN_ID],
            'x_iris_relation_type': t['name'], 'x_iris_relation_kind': r['kind'],
        })
    bundle = {'type': 'bundle', 'id': sx._sid('bundle', 'iris-ng:case-graph:%d:%s' % (case_id, now_str)),
              'spec_version': '2.1',
              'objects': [sx._IDENTITY_OBJECT, sx._TLP_GREEN_OBJECT] + objects + relationships}
    return bundle, withheld_iocs, withheld_rel


def stix_json(case_id):
    bundle, withheld_iocs, withheld_rel = stix_bundle(case_id)
    return json.dumps(bundle, indent=2, ensure_ascii=False), withheld_iocs, withheld_rel
