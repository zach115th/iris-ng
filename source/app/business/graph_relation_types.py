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

"""Graph relation types (iris-ng 2026-12-03; Settings -> Graph relations, the case Graph tab).

A relation type is what an analyst picks when drawing a relation between two of a case's objects: a label, an
identifier (`name`, used by the API and the exports), a direction or none, a colour and a line style, and the STIX 2.1
relationship_type it exports as.

Rules:
  * every signed-in user reads the list (the Graph tab draws with it); changing it needs `graph_relations_manage` or
    `server_administrator` (the routes check);
  * labels are unique ignoring case, names are unique; a new type goes to the end of the list;
  * the fifteen built-ins (models/graph_relation_vocab.py) can be edited and reordered but keep their name and are
    never deleted; a missing one is seeded again at start (post_init);
  * a type a relation uses cannot be deleted (the reply counts them); `co_occurs` (Seen together) is drawn from the
    timeline and never offered for drawing.
"""

import re
from datetime import datetime

from sqlalchemy import func

from app import db
from app.models import graph_relation_vocab as gv
from app.models.models import CaseGraphRelation
from app.models.models import GraphRelationType


class GraphError(Exception):
    def __init__(self, message, status=400, data=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.data = data


def _text(value, field, limit, required=False):
    if value is not None and not isinstance(value, str):
        raise GraphError('%s must be text.' % field)
    value = (value or '').strip()
    if required and not value:
        raise GraphError('%s is required.' % field)
    if len(value) > limit:
        raise GraphError('%s is longer than %d characters.' % (field, limit))
    return value or None


def _bool(value, field):
    if isinstance(value, bool):
        return value
    raise GraphError('%s must be true or false.' % field)


def name_from_label(label):
    """The identifier a label suggests: lower case, every run of other characters one underscore."""
    s = re.sub(r'[^a-z0-9]+', '_', (label or '').lower()).strip('_')
    if not s or not s[0].isalpha():
        s = 'r_' + s
    return s[:gv.NAME_MAX].rstrip('_')


# ---------------------------------------------------------------- reading

def type_row(t, in_use=None):
    d = {'id': t.id, 'name': t.name, 'label': t.label, 'description': t.description, 'directed': bool(t.directed),
         'color': t.color, 'line_style': t.line_style, 'stix_relationship': t.stix_relationship,
         'sort_order': t.sort_order, 'builtin': t.builtin_key is not None,
         'derived': t.name in gv.DERIVED_TYPES}
    if in_use is not None:
        d['in_use_count'] = in_use
    return d


def in_use_counts():
    return dict(db.session.query(CaseGraphRelation.type_id, func.count()).group_by(CaseGraphRelation.type_id).all())


def list_types(with_counts=False):
    types = GraphRelationType.query.order_by(GraphRelationType.sort_order, GraphRelationType.id).all()
    counts = in_use_counts() if with_counts and types else {}
    return [type_row(t, counts.get(t.id, 0) if with_counts else None) for t in types]


def vocab():
    return {
        'colors': [{'name': n, 'hex': h} for n, h in gv.COLORS],
        'line_styles': [{'value': v, 'label': gv.LINE_STYLE_LABELS[v]} for v in gv.LINE_STYLES],
        'object_kinds': [{'value': v, 'label': gv.OBJECT_KIND_LABELS[v]} for v in gv.OBJECT_KINDS],
        'node_kinds': [{'value': v, 'label': label} for v, label in gv.NODE_KINDS],
        'node_label_max': gv.NODE_LABEL_MAX,
        'origins': [{'value': v, 'label': gv.ORIGIN_LABELS[v]} for v in gv.ORIGINS],
        'statuses': [{'value': v, 'label': gv.STATUS_LABELS[v]} for v in gv.STATUSES],
        'layers': [{'value': v, 'label': gv.LAYER_LABELS[v]} for v in gv.LAYERS],
        'derived_types': list(gv.DERIVED_TYPES), 'link_type': gv.LINK_TYPE,
        'label_max': gv.LABEL_MAX, 'name_max': gv.NAME_MAX, 'description_max': gv.DESCRIPTION_MAX,
        'stix_max': gv.STIX_MAX, 'note_max': gv.NOTE_MAX,
    }


def type_by_ref(ref):
    """A type by id (int) or name (str); None when there is none."""
    if isinstance(ref, bool):
        return None
    if isinstance(ref, int):
        return db.session.get(GraphRelationType, ref)
    if isinstance(ref, str) and gv.NAME_RE.fullmatch(ref.strip()):
        return GraphRelationType.query.filter(GraphRelationType.name == ref.strip()).first()
    return None


# ---------------------------------------------------------------- writing

def _label_taken(label, exclude_id=None):
    q = GraphRelationType.query.filter(func.lower(GraphRelationType.label) == label.lower())
    if exclude_id is not None:
        q = q.filter(GraphRelationType.id != exclude_id)
    return q.first() is not None


def _name_taken(name, exclude_id=None):
    q = GraphRelationType.query.filter(GraphRelationType.name == name)
    if exclude_id is not None:
        q = q.filter(GraphRelationType.id != exclude_id)
    return q.first() is not None


def _apply(t, p, creating):
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    if creating or 'label' in p:
        label = _text(p.get('label'), 'Label', gv.LABEL_MAX, required=True)
        if _label_taken(label, None if creating else t.id):
            raise GraphError('A relation type is already labelled "%s".' % label, status=409,
                             data={'code': 'label_taken'})
        t.label = label
    if creating or 'name' in p:
        raw = p.get('name')
        if creating and (raw is None or (isinstance(raw, str) and not raw.strip())):
            raw = name_from_label(t.label)
        name = _text(raw, 'Name', gv.NAME_MAX, required=True)
        if not gv.NAME_RE.fullmatch(name):
            raise GraphError('Name: lower case letters, digits and underscores, starting with a letter.',
                             data={'code': 'bad_name'})
        if not creating and t.builtin_key is not None and name != t.name:
            raise GraphError('A built-in relation type keeps its name.', data={'code': 'builtin_name'})
        if _name_taken(name, None if creating else t.id):
            raise GraphError('The name "%s" is taken.' % name, status=409, data={'code': 'name_taken'})
        t.name = name
    if creating or 'description' in p:
        t.description = _text(p.get('description'), 'Description', gv.DESCRIPTION_MAX)
    if creating or 'directed' in p:
        t.directed = _bool(p.get('directed', False), 'Directed')
    if creating or 'color' in p:
        color = p.get('color', 'slate')
        if color not in gv.COLOR_NAMES:
            raise GraphError('Unknown colour %r.' % (color,))
        t.color = color
    if creating or 'line_style' in p:
        line = p.get('line_style', 'solid')
        if line not in gv.LINE_STYLES:
            raise GraphError('Line style: one of %s.' % ', '.join(gv.LINE_STYLES))
        t.line_style = line
    if creating or 'stix_relationship' in p:
        stix = _text(p.get('stix_relationship', 'related-to'), 'STIX relationship', gv.STIX_MAX) or 'related-to'
        if not gv.STIX_RE.fullmatch(stix):
            raise GraphError('STIX relationship: lower case words joined by hyphens (related-to, communicates-with).',
                             data={'code': 'bad_stix'})
        t.stix_relationship = stix


def create_type(p, user_id):
    if GraphRelationType.query.count() >= gv.TYPES_MAX:
        raise GraphError('There are already %d relation types.' % gv.TYPES_MAX, status=409)
    t = GraphRelationType()
    _apply(t, p, creating=True)
    top = db.session.query(func.max(GraphRelationType.sort_order)).scalar()
    t.sort_order = (top if top is not None else -1) + 1
    t.created_by_id = user_id
    db.session.add(t)
    db.session.flush()
    return t


def update_type(t, p, user_id):
    _apply(t, p, creating=False)
    t.updated_at = datetime.utcnow()
    t.updated_by_id = user_id
    db.session.flush()
    return t


def delete_type(t):
    if t.builtin_key is not None:
        raise GraphError('Built-in relation types cannot be deleted.', status=409, data={'code': 'builtin'})
    used = CaseGraphRelation.query.filter(CaseGraphRelation.type_id == t.id).count()
    if used:
        raise GraphError('%d relation%s use%s this type: change or delete %s first.' % (
            used, '' if used == 1 else 's', 's' if used == 1 else '', 'it' if used == 1 else 'them'),
            status=409, data={'code': 'in_use', 'in_use_count': used})
    db.session.delete(t)
    db.session.flush()


def reorder(ids):
    if not isinstance(ids, list) or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids):
        raise GraphError('ids must be a list of relation type ids.')
    types = {t.id: t for t in GraphRelationType.query.all()}
    if sorted(ids) != sorted(types) or len(set(ids)) != len(ids):
        raise GraphError('ids must name every relation type exactly once.')
    for n, i in enumerate(ids):
        types[i].sort_order = n
    db.session.flush()


def seed_builtins(session):
    """Adds every built-in type that is missing (by its builtin key) at the end of the list; never changes one.
    Returns the names added. A custom type that took a built-in's name becomes that built-in."""
    added = []
    have = {t.builtin_key for t in session.query(GraphRelationType).filter(GraphRelationType.builtin_key.isnot(None))}
    top = session.query(func.max(GraphRelationType.sort_order)).scalar()
    order = (top if top is not None else -1) + 1
    for name, label, directed, color, line, stix, description in gv.BUILTINS:
        if name in have:
            continue
        same = session.query(GraphRelationType).filter(GraphRelationType.name == name).first()
        if same is not None:
            same.builtin_key = name
            continue
        if session.query(GraphRelationType).filter(func.lower(GraphRelationType.label) == label.lower()).first():
            label = '%s (built-in)' % label
        session.add(GraphRelationType(name=name, label=label, directed=directed, color=color, line_style=line,
                                      stix_relationship=stix, description=description, sort_order=order,
                                      builtin_key=name))
        order += 1
        added.append(name)
    session.flush()
    return added
