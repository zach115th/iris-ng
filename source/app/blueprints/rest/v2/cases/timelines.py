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

"""Named timelines and the timeline's Search view (iris-ng 2026-12-28).

    GET    /api/v2/cases/<cid>/timelines                    the side bar's list (read access)
    POST   /api/v2/cases/<cid>/timelines                    {name, color?} -> 201 (full access)
    PUT    /api/v2/cases/<cid>/timelines/<tid>              {name?, color?, position?} (full access)
    DELETE /api/v2/cases/<cid>/timelines/<tid>              the events stay in the case (full access)
    POST   /api/v2/cases/<cid>/timelines/assign             {event_ids, timeline_id (null = MAIN), mode, from_timeline_ids?}
    GET    /api/v2/cases/<cid>/timeline/search              ?q, start, end, timelines, order, limit, cursor, histogram,
                                                            buckets, fields, full (read access)

A case that does not exist answers 404 before any access check (the administrator's shortcut answers True for one).
"""

from flask import Blueprint
from flask import request
from flask_login import current_user

from app.blueprints.access_controls import ac_api_requires
from app.blueprints.access_controls import ac_api_return_access_denied
from app.blueprints.rest.endpoints import response_api_created
from app.blueprints.rest.endpoints import response_api_deleted
from app.blueprints.rest.endpoints import response_api_success
from app.blueprints.responses import response
from app.business import case_timelines as ct
from app.business import timeline_search as ts
from app.business.alert_query import QueryError
from app.iris_engine.access_control.utils import ac_fast_check_current_user_has_case_access
from app.models import case_timeline_vocab as ctv
from app.models.authorization import CaseAccessLevel
from app.models.cases import Cases

case_timelines_blueprint = Blueprint('case_timelines', __name__)

_WRITE = [CaseAccessLevel.full_access]
_READ = [CaseAccessLevel.full_access, CaseAccessLevel.read_only]


def _error(message, status=400, extra=None):
    data = {'message': message}
    if extra:
        data.update(extra)
    return response(status, data=data)


def _denied(case_id, levels):
    if Cases.query.filter(Cases.case_id == case_id).first() is None:
        return _error('No such case.', 404)
    if not ac_fast_check_current_user_has_case_access(case_id, levels):
        return ac_api_return_access_denied(caseid=case_id)
    return None


def _body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


def _uid():
    return getattr(current_user, 'id', None)


@case_timelines_blueprint.route('/<int:case_id>/timelines', methods=['GET'])
@ac_api_requires()
def timelines_list(case_id):
    denied = _denied(case_id, _READ)
    if denied:
        return denied
    payload = ct.timelines_payload(case_id)
    payload['can_edit'] = bool(ac_fast_check_current_user_has_case_access(case_id, _WRITE))
    return response_api_success(payload)


@case_timelines_blueprint.route('/<int:case_id>/timelines', methods=['POST'])
@ac_api_requires()
def timelines_create(case_id):
    denied = _denied(case_id, _WRITE)
    if denied:
        return denied
    data = _body()
    if data is None:
        return _error('The body is a JSON object.')
    try:
        return response_api_created(ct.create_timeline(case_id, data, _uid()))
    except ct.TimelineError as e:
        return _error(e.message, e.status)


@case_timelines_blueprint.route('/<int:case_id>/timelines/<int:timeline_id>', methods=['PUT'])
@ac_api_requires()
def timelines_update(case_id, timeline_id):
    denied = _denied(case_id, _WRITE)
    if denied:
        return denied
    data = _body()
    if data is None:
        return _error('The body is a JSON object.')
    try:
        return response_api_success(ct.update_timeline(case_id, timeline_id, data, _uid()))
    except ct.TimelineError as e:
        return _error(e.message, e.status)


@case_timelines_blueprint.route('/<int:case_id>/timelines/<int:timeline_id>', methods=['DELETE'])
@ac_api_requires()
def timelines_delete(case_id, timeline_id):
    denied = _denied(case_id, _WRITE)
    if denied:
        return denied
    try:
        ct.delete_timeline(case_id, timeline_id)
    except ct.TimelineError as e:
        return _error(e.message, e.status)
    return response_api_deleted()


@case_timelines_blueprint.route('/<int:case_id>/timelines/assign', methods=['POST'])
@ac_api_requires()
def timelines_assign(case_id):
    denied = _denied(case_id, _WRITE)
    if denied:
        return denied
    data = _body()
    if data is None:
        return _error('The body is a JSON object.')
    try:
        return response_api_success(ct.assign(case_id, data, _uid()))
    except ct.TimelineError as e:
        return _error(e.message, e.status)


def _int_arg(name, default, low, high):
    raw = request.args.get(name)
    if raw is None or raw == '':
        return default
    if not raw.isdigit() or not low <= int(raw) <= high:
        raise ValueError('%s is a whole number from %d to %d.' % (name, low, high))
    return int(raw)


def _flag(name):
    return (request.args.get(name) or '').lower() in ('1', 'true', 'yes')


def _timeline_ids(raw):
    """`timelines=3,7` -> [3, 7]; `main` among them (or alone) means every event: no filter."""
    if not raw:
        return []
    ids = []
    for part in raw.split(','):
        part = part.strip().lower()
        if not part:
            continue
        if part == ctv.MAIN:
            return []
        if not part.isdigit() or len(part) > 18:
            raise ValueError('timelines is a list of timeline numbers.')
        ids.append(int(part))
    return ids


@case_timelines_blueprint.route('/<int:case_id>/timeline/search', methods=['GET'])
@ac_api_requires()
def timeline_search(case_id):
    denied = _denied(case_id, _READ)
    if denied:
        return denied
    args = request.args
    order = (args.get('order') or 'asc').lower()
    if order not in ('asc', 'desc'):
        return _error('order is asc or desc.')
    try:
        limit = _int_arg('limit', ctv.PAGE_SIZE, 1, ctv.MAX_PAGE)
        buckets = _int_arg('buckets', ctv.HISTOGRAM_BUCKETS, 10, ctv.HISTOGRAM_MAX_BUCKETS)
        start = ts.parse_instant(args.get('start'), 'start')
        end = ts.parse_instant(args.get('end'), 'end')
        timeline_ids = _timeline_ids(args.get('timelines'))
    except ValueError as e:
        return _error(str(e))
    if start is not None and end is not None and start >= end:
        return _error('start comes before end.')
    text = args.get('q') or ''
    try:
        sc = ts.scope(case_id, _uid(), text, start, end, timeline_ids)
        result = ts.events_page(sc, order, args.get('cursor') or None, limit, _flag('full'))
        if _flag('histogram'):
            result['histogram'] = ts.histogram(sc, buckets)
        if _flag('fields'):
            result['fields'] = ts.fields(sc)
    except QueryError as e:
        return _error(e.message, 400, {'query_error': e.as_dict()})
    except ValueError as e:
        return _error(str(e))
    result['clauses'] = sc.clauses
    result['order'] = order
    return response_api_success(result)
