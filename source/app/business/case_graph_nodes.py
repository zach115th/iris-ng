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

"""Free nodes of the case Graph tab (iris-ng 2026-12-05): what the analyst knows about that the case does not record
as an asset or an IOC - a threat actor, attacker infrastructure, an account, a person, an organisation, a location,
malware or a tool, something else. A kind, a label (a kind and a label, ignoring case, are not repeated in a case) and
an optional note. Relations to and from one are stored like any other (business/case_graph.py); deleting it deletes
them (the database's own cascade).

Reading needs case read access, changing full access (the routes check). Session only: the routes commit.
"""

from datetime import datetime

from sqlalchemy.exc import IntegrityError

from app import db
from app.business.case_graph import check_expect
from app.business.case_graph import node_id
from app.business.case_graph import stamp
from app.business.graph_relation_types import GraphError
from app.datamgmt.case import case_graph_relations_db as gdb
from app.models import graph_relation_vocab as gv
from app.models.models import CaseGraphNode


def _iso(value):
    return value.isoformat() + 'Z' if value is not None else None


def _kind(value):
    if value not in gv.NODE_KIND_NAMES:
        raise GraphError('Kind: %s.' % ', '.join(gv.NODE_KIND_NAMES), data={'code': 'bad_kind'})
    return value


def _label(value):
    if not isinstance(value, str) or not value.strip():
        raise GraphError('Give the node a label.', data={'code': 'no_label'})
    value = ' '.join(value.split())
    if len(value) > gv.NODE_LABEL_MAX:
        raise GraphError('A label is at most %d characters.' % gv.NODE_LABEL_MAX)
    return value


def _note(value):
    if value is None:
        return None
    if not isinstance(value, str):
        raise GraphError('Note must be text.')
    value = value.strip()
    if len(value) > gv.NOTE_MAX:
        raise GraphError('Note is longer than %d characters.' % gv.NOTE_MAX)
    return value or None


def _unique(case_id, kind, label, exclude_id=None):
    dup = gdb.find_node(case_id, kind, label, exclude_id=exclude_id)
    if dup is not None:
        raise GraphError('This case has a %s "%s" already.' % (gv.NODE_KIND_LABELS[kind].lower(), dup.label),
                         status=409, data={'code': 'duplicate_node', 'node': node_id('node', dup.id)})


def _flush():
    try:
        with db.session.begin_nested():
            db.session.flush()
    except IntegrityError:
        raise GraphError('This case has a node of that kind and label already.', status=409,
                         data={'code': 'duplicate_node'})


def create_node(case_id, p, user_id):
    """A free node from a JSON body {kind, label, note?}."""
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    kind = _kind(p.get('kind', 'other'))
    label = _label(p.get('label'))
    note = _note(p.get('note'))
    if gdb.count_case_nodes(case_id) >= gv.NODES_PER_CASE_MAX:
        raise GraphError('This case holds %d free nodes already.' % gv.NODES_PER_CASE_MAX, status=409)
    _unique(case_id, kind, label)
    node = CaseGraphNode(case_id=case_id, kind=kind, label=label, note=note, created_by_id=user_id)
    db.session.add(node)
    _flush()
    return node


def update_node(node, p, user_id):
    """Changes a free node from a JSON body with any of {kind, label, note, expect}."""
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    check_expect(node, p.get('expect'))
    kind = _kind(p['kind']) if 'kind' in p else node.kind
    label = _label(p['label']) if 'label' in p else node.label
    if (kind, label.lower()) != (node.kind, node.label.lower()):
        _unique(node.case_id, kind, label, exclude_id=node.id)
    node.kind, node.label = kind, label
    if 'note' in p:
        node.note = _note(p.get('note'))
    node.updated_at = datetime.utcnow()
    node.updated_by_id = user_id
    _flush()
    return node


def delete_node(node, expect=None):
    """Deletes a free node and, with it, every relation it is an end of. Returns how many relations went."""
    check_expect(node, expect)
    count = len(gdb.node_relations(node.id))
    db.session.delete(node)
    db.session.flush()
    return count


def node_object(node, users=None):
    """A free node as the graph payload lists its objects."""
    users = users or {}
    return {'id': node_id('node', node.id), 'kind': 'node', 'ref_id': node.id, 'node_kind': node.kind,
            'label': node.label, 'type': gv.NODE_KIND_LABELS.get(node.kind, node.kind), 'description': node.note,
            'note': node.note, 'tags': [], 'cross_case': 0, 'created_at': _iso(node.created_at),
            'created_by': users.get(node.created_by_id), 'updated_at': _iso(node.updated_at), 'stamp': stamp(node),
            'first_seen': None, 'last_seen': None, 'on_timeline': False, 'events': 0, 'event_ids': []}


def node_by_id(case_id, ref_id):
    node = db.session.get(CaseGraphNode, ref_id)
    return node if node is not None and node.case_id == case_id else None
