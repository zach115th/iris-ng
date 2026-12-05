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

"""Saved views of the case Graph tab (iris-ng 2026-12-05), shared with the case.

A view keeps what the page shows: the data layers, the layout, the grouping, the overlays, the relation and object
switches, the fold threshold, the search, the time window, the Canvas / Table mode, the objects added or hidden by
hand and the pinned positions. Its JSON is re-derived here before it is stored (closed sets, numbers, node ids): an
unknown key or value is dropped, never stored.

Every reader of the case lists and opens the views and may save a new one; the author, or anyone with full access to
the case, renames, changes or deletes one. Only someone with full access makes a view the case's default (at most
one: saving another as the default takes the mark from the first). Session only: the routes commit.
"""

import math
from datetime import datetime

from sqlalchemy.exc import IntegrityError

from app import db
from app.business.graph_relation_types import GraphError
from app.datamgmt.case import case_graph_relations_db as gdb
from app.models import graph_relation_vocab as gv
from app.models.models import CaseGraphView

POSITION_MAX = 1e7              # |x|, |y| of a pinned position


def _iso(value):
    return value.isoformat() + 'Z' if value is not None else None


def _node_ids(value):
    out, seen = [], set()
    for v in value if isinstance(value, list) else []:
        if isinstance(v, str) and gv.VIEW_NODE_RE.fullmatch(v) and v not in seen:
            seen.add(v)
            out.append(v)
        if len(out) >= gv.VIEW_NODES_MAX:
            break
    return out


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = float(value)
    return round(value, 2) if math.isfinite(value) and abs(value) <= POSITION_MAX else None


def _time(value):
    return value if isinstance(value, str) and gv.VIEW_TIME_RE.fullmatch(value) else None


def clean_view(raw):
    """The view as stored: every value re-derived from `raw` (a JSON object), what is not understood dropped."""
    if not isinstance(raw, dict):
        raise GraphError('view must be a JSON object.')
    v = {}
    layers = raw.get('layers') if isinstance(raw.get('layers'), dict) else {}
    v['layers'] = {name: True for name in gv.LAYERS if layers.get(name) is True}
    v['layout'] = raw.get('layout') if raw.get('layout') in gv.VIEW_LAYOUTS else gv.VIEW_LAYOUTS[0]
    v['groupBy'] = raw.get('groupBy') if raw.get('groupBy') in gv.VIEW_GROUPS else None
    overlays = raw.get('overlays') if isinstance(raw.get('overlays'), dict) else {}
    v['overlays'] = {name: overlays[name] for name in gv.VIEW_OVERLAYS if isinstance(overlays.get(name), bool)}
    for key in gv.VIEW_FLAGS:
        if isinstance(raw.get(key), bool):
            v[key] = raw[key]
    fold = raw.get('foldAbove')
    if isinstance(fold, int) and not isinstance(fold, bool) and 0 <= fold <= gv.VIEW_FOLD_MAX:
        v['foldAbove'] = fold
    search = raw.get('search')
    v['search'] = ' '.join(search.split())[:gv.VIEW_SEARCH_MAX] if isinstance(search, str) else ''
    v['mode'] = raw.get('mode') if raw.get('mode') in gv.VIEW_MODES else gv.VIEW_MODES[0]
    t = raw.get('time') if isinstance(raw.get('time'), dict) else {}
    v['time'] = {'from': _time(t.get('from')), 'to': _time(t.get('to')), 'hideUndated': t.get('hideUndated') is True}
    if v['time']['from'] and v['time']['to'] and v['time']['from'] > v['time']['to']:
        v['time']['from'], v['time']['to'] = v['time']['to'], v['time']['from']
    v['added'] = _node_ids(raw.get('added'))
    v['removed'] = _node_ids(raw.get('removed'))
    pinned = raw.get('pinned') if isinstance(raw.get('pinned'), dict) else {}
    v['pinned'] = {}
    for key in list(pinned)[:gv.VIEW_NODES_MAX]:
        p = pinned[key]
        if not (isinstance(key, str) and gv.VIEW_NODE_RE.fullmatch(key) and isinstance(p, dict)):
            continue
        x, y = _number(p.get('x')), _number(p.get('y'))
        if x is not None and y is not None:
            v['pinned'][key] = {'x': x, 'y': y}
    return v


def _name(value):
    if not isinstance(value, str) or not value.strip():
        raise GraphError('Give the view a name.', data={'code': 'no_name'})
    value = ' '.join(value.split())
    if len(value) > gv.VIEW_NAME_MAX:
        raise GraphError('A view name is at most %d characters.' % gv.VIEW_NAME_MAX)
    return value


def _unique(case_id, name, exclude_id=None):
    dup = gdb.find_view(case_id, name, exclude_id=exclude_id)
    if dup is not None:
        raise GraphError('This case has a view named "%s" already.' % dup.name, status=409,
                         data={'code': 'duplicate_view', 'view_id': dup.id})


def _flush():
    try:
        with db.session.begin_nested():
            db.session.flush()
    except IntegrityError:
        raise GraphError('This case has a view of that name already.', status=409, data={'code': 'duplicate_view'})


def may_change(view, user_id, full_access):
    """The author, or anyone with full access to the case."""
    return bool(full_access) or (user_id is not None and view.created_by_id == user_id)


def _default(p, full_access, current=False):
    """The body's is_default (None when absent). Changing which view is the case's default needs full access; a value
    that changes nothing - false on a new view, a view's own state on an update - is accepted from any reader."""
    if 'is_default' not in p:
        return None
    if not isinstance(p.get('is_default'), bool):
        raise GraphError('is_default must be true or false.')
    if p['is_default'] != bool(current) and not full_access:
        raise GraphError("Choosing the case's default view needs full access to the case.", status=403,
                         data={'code': 'default_needs_full_access'})
    return p['is_default']


def create_view(case_id, p, user_id, full_access):
    """A view from a JSON body {name, view, is_default?}."""
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    name = _name(p.get('name'))
    view = clean_view(p.get('view'))
    is_default = _default(p, full_access)
    if gdb.count_case_views(case_id) >= gv.VIEWS_PER_CASE_MAX:
        raise GraphError('This case holds %d views already.' % gv.VIEWS_PER_CASE_MAX, status=409)
    _unique(case_id, name)
    if is_default:
        gdb.clear_default_view(case_id)
    row = CaseGraphView(case_id=case_id, name=name, view=view, is_default=bool(is_default), created_by_id=user_id)
    db.session.add(row)
    _flush()
    return row


def update_view(row, p, user_id, full_access):
    """Changes a view from a JSON body with any of {name, view, is_default} (the author or full access)."""
    if not may_change(row, user_id, full_access):
        raise GraphError('Only its author, or someone with full access to the case, changes a view.', status=403,
                         data={'code': 'not_yours'})
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    if 'name' in p:
        name = _name(p.get('name'))
        if name.lower() != row.name.lower():
            _unique(row.case_id, name, exclude_id=row.id)
        row.name = name
    if 'view' in p:
        row.view = clean_view(p.get('view'))
    is_default = _default(p, full_access, current=row.is_default)
    if is_default is not None:
        if is_default:
            gdb.clear_default_view(row.case_id, exclude_id=row.id)
        row.is_default = is_default
    row.updated_at = datetime.utcnow()
    row.updated_by_id = user_id
    _flush()
    return row


def delete_view(row, user_id, full_access):
    if not may_change(row, user_id, full_access):
        raise GraphError('Only its author, or someone with full access to the case, deletes a view.', status=403,
                         data={'code': 'not_yours'})
    db.session.delete(row)
    db.session.flush()


def view_row(row, users=None, user_id=None, full_access=False, with_view=True):
    users = users or {}
    out = {'id': row.id, 'name': row.name, 'is_default': bool(row.is_default),
           'created_at': _iso(row.created_at), 'created_by': users.get(row.created_by_id),
           'updated_at': _iso(row.updated_at), 'updated_by': users.get(row.updated_by_id),
           'can_edit': may_change(row, user_id, full_access)}
    if with_view:
        out['view'] = clean_view(row.view if isinstance(row.view, dict) else {})
    return out


def view_by_id(case_id, view_id):
    row = db.session.get(CaseGraphView, view_id)
    return row if row is not None and row.case_id == case_id else None


def list_views(case_id, user_id, full_access, with_view=False):
    from app.business.case_graph import user_names
    rows = gdb.graph_views(case_id)
    users = user_names([r.created_by_id for r in rows] + [r.updated_by_id for r in rows])
    return [view_row(r, users, user_id, full_access, with_view=with_view) for r in rows]


def views_payload(case_id, user_id, full_access):
    """(the views listed without their JSON, the default view with it or None) for the graph payload."""
    views = list_views(case_id, user_id, full_access)
    default = None
    for r in gdb.graph_views(case_id):
        if r.is_default:
            default = {'id': r.id, 'name': r.name, 'view': clean_view(r.view if isinstance(r.view, dict) else {})}
            break
    return views, default
