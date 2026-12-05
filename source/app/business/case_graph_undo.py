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

"""Undo on the case Graph tab (iris-ng 2026-12-05): bringing back what the page deleted.

The history lives in the page (50 steps, gone on reload). A change is undone by the opposite request; a deleted
relation or free node comes back from a snapshot the delete answered: the server signs it (the app's secret, a
purpose of its own, RESTORE_MAX_AGE), so the page cannot make up what it brings back - an AI suggestion stays one, a
rejected relation stays rejected. What comes back is NEW rows (new ids) with the same type, ends, note, status,
origin, confidence, review and events; a free node with its relations. An end, a type or an event that is gone since
is not brought back (the answer says which and why).
"""

from datetime import datetime

from itsdangerous import BadSignature
from itsdangerous import SignatureExpired
from itsdangerous import URLSafeTimedSerializer

from app import app
from app import db
from app.business.case_graph import node_id
from app.business.graph_relation_types import GraphError
from app.datamgmt.case import case_graph_relations_db as gdb
from app.models import graph_relation_vocab as gv
from app.models.models import CaseGraphNode
from app.models.models import CaseGraphRelation
from app.models.models import GraphRelationType

_SALT = 'iris-ng.case-graph.restore.v1'


def _serializer():
    return URLSafeTimedSerializer(app.config['SECRET_KEY'], salt=_SALT)


def _when(value):
    return value.isoformat() if value is not None else None


def relation_snapshot(rel):
    source, target = gdb.relation_ends(rel)
    return {'id': rel.id, 'type_id': rel.type_id, 'source': list(source), 'target': list(target),
            'origin': rel.origin, 'status': rel.status, 'note': rel.note, 'confidence': rel.confidence,
            'created_by_id': rel.created_by_id, 'reviewed_at': _when(rel.reviewed_at),
            'reviewed_by_id': rel.reviewed_by_id, 'events': gdb.relation_event_ids(rel.id)}


def sign_relations(case_id, rels, node=None):
    """A signed snapshot of relations (and of the free node they hang from) the page sends back to undo a delete."""
    data = {'case': case_id, 'relations': [relation_snapshot(r) for r in rels], 'node': None}
    if node is not None:
        data['node'] = {'id': node.id, 'kind': node.kind, 'label': node.label, 'note': node.note,
                        'created_by_id': node.created_by_id}
    return _serializer().dumps(data)


def _load(case_id, token):
    if not isinstance(token, str) or not token:
        raise GraphError('restore must be the snapshot a delete answered.', data={'code': 'bad_restore'})
    try:
        data = _serializer().loads(token, max_age=gv.RESTORE_MAX_AGE)
    except SignatureExpired:
        raise GraphError('That undo is too old.', status=409, data={'code': 'restore_expired'})
    except BadSignature:
        raise GraphError('restore must be the snapshot a delete answered.', data={'code': 'bad_restore'})
    if not isinstance(data, dict) or data.get('case') != case_id:
        raise GraphError('That snapshot is of another case.', data={'code': 'bad_restore'})
    return data


def _parse_when(value):
    try:
        return datetime.fromisoformat(value) if isinstance(value, str) else None
    except ValueError:
        return None


def restore(case_id, token, user_id):
    """Brings back what a signed snapshot holds. Returns {node: new node id or None, relations: [{old, new}],
    skipped: [{old, reason}], events_dropped}. Session only."""
    data = _load(case_id, token)
    ends = gdb.case_end_ids(case_id)
    out = {'node': None, 'relations': [], 'skipped': [], 'events_dropped': 0}
    node_map = {}
    snap = data.get('node')
    if snap:
        dup = gdb.find_node(case_id, snap['kind'], snap['label'])
        if dup is not None:
            raise GraphError('This case has a %s "%s" again: it cannot come back.' % (
                gv.NODE_KIND_LABELS.get(snap['kind'], 'node').lower(), dup.label), status=409,
                data={'code': 'duplicate_node', 'node': node_id('node', dup.id)})
        if gdb.count_case_nodes(case_id) >= gv.NODES_PER_CASE_MAX:
            raise GraphError('This case holds %d free nodes already.' % gv.NODES_PER_CASE_MAX, status=409)
        node = CaseGraphNode(case_id=case_id, kind=snap['kind'], label=snap['label'], note=snap.get('note'),
                             created_by_id=snap.get('created_by_id') or user_id)
        db.session.add(node)
        db.session.flush()
        node_map[snap['id']] = node.id
        ends['node'].add(node.id)
        out['node'] = node.id
    case_events = None
    for r in data.get('relations') or []:
        source = (r['source'][0], node_map.get(r['source'][1], r['source'][1]) if r['source'][0] == 'node'
                  else r['source'][1])
        target = (r['target'][0], node_map.get(r['target'][1], r['target'][1]) if r['target'][0] == 'node'
                  else r['target'][1])
        reason = None
        t = db.session.get(GraphRelationType, r['type_id'])
        if t is None:
            reason = 'type_gone'
        elif source[1] not in ends.get(source[0], ()) or target[1] not in ends.get(target[0], ()):
            reason = 'end_gone'
        elif gdb.count_case_relations(case_id) >= gv.RELATIONS_PER_CASE_MAX:
            reason = 'limit'
        else:
            source, target = gdb.normalise_ends(bool(t.directed), source, target)
            if gdb.find_relation(case_id, t.id, source, target) is not None:
                reason = 'duplicate'
        if reason:
            out['skipped'].append({'old': r['id'], 'reason': reason})
            continue
        rel = CaseGraphRelation(case_id=case_id, type_id=t.id, origin=r['origin'], status=r['status'],
                                note=r.get('note'), confidence=r.get('confidence'),
                                created_by_id=r.get('created_by_id') or user_id,
                                reviewed_at=_parse_when(r.get('reviewed_at')),
                                reviewed_by_id=r.get('reviewed_by_id'))
        gdb.set_relation_ends(rel, source, target)
        rel.relation_type = t
        db.session.add(rel)
        db.session.flush()
        events = r.get('events') or []
        if events:
            if case_events is None:
                case_events = gdb.case_event_ids(case_id, [e for x in data['relations'] for e in x.get('events') or []])
            kept = [e for e in events if e in case_events][:gv.RELATION_EVENTS_MAX]
            out['events_dropped'] += len(events) - len(kept)
            if kept:
                gdb.set_relation_events(rel.id, kept)
        out['relations'].append({'old': r['id'], 'new': rel.id})
    return out
