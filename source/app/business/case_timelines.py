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

"""A case's named timelines (iris-ng 2026-12-28; models/case_timeline_vocab.py).

  timelines_payload(case_id)                     the side bar's list: MAIN's count, each timeline with its count
  create_timeline / update_timeline / delete_timeline
  assign(case_id, event_ids, timeline_id, mode, from_ids, user_id)   move / add / remove events
  memberships(event_ids)                         {event id: [timeline ids]}
  copy_memberships(src, dst) / transfer_memberships(src, dst)   a duplicated event, a merged duplicate

Every change commits here and leaves an activity line. A refusal raises TimelineError(message, status).
"""

import datetime
import re

from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError

from app import db
from app.iris_engine.utils.tracker import track_activity
from app.models import case_timeline_vocab as ctv
from app.models.cases import CasesEvent
from app.models.models import CaseTimeline
from app.models.models import CaseTimelineEvent


class TimelineError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def _row(t, count):
    return {'id': t.id, 'name': t.name, 'color': t.color, 'position': t.position, 'count': int(count or 0)}


def timelines_payload(case_id):
    counts = dict(db.session.execute(
        select(CaseTimelineEvent.timeline_id, func.count())
        .join(CaseTimeline, CaseTimeline.id == CaseTimelineEvent.timeline_id)
        .where(CaseTimeline.case_id == case_id)
        .group_by(CaseTimelineEvent.timeline_id)).all())
    rows = CaseTimeline.query.filter(CaseTimeline.case_id == case_id) \
        .order_by(CaseTimeline.position, CaseTimeline.id).all()
    main = db.session.execute(select(func.count()).select_from(CasesEvent)
                              .where(CasesEvent.case_id == case_id)).scalar() or 0
    return {'main': {'count': int(main)}, 'timelines': [_row(t, counts.get(t.id)) for t in rows]}


def _clean_name(value):
    if not isinstance(value, str):
        raise TimelineError('A timeline needs a name.')
    name = re.sub(r'\s+', ' ', value).strip()
    if not name:
        raise TimelineError('A timeline needs a name.')
    if len(name) > ctv.NAME_MAX:
        raise TimelineError('A timeline name is at most %d characters.' % ctv.NAME_MAX)
    if any(ord(c) < 32 for c in name):
        raise TimelineError('A timeline name holds no control character.')
    if name.lower() in ctv.RESERVED_NAMES:
        raise TimelineError('"%s" names a timeline every case has: choose another name.' % name)
    return name


def _clean_color(value, case_id=None):
    if value is None or value == '':
        if case_id is None:
            return None
        used = {c.lower() for (c,) in db.session.query(CaseTimeline.color).filter(CaseTimeline.case_id == case_id)}
        return next((c for c in ctv.PALETTE if c.lower() not in used), ctv.COLOR_DEFAULT)
    if not isinstance(value, str) or not re.fullmatch(ctv.COLOR_PATTERN, value):
        raise TimelineError('A colour is #rrggbb.')
    return value.lower()


def _name_taken(case_id, name, but=None):
    q = CaseTimeline.query.filter(CaseTimeline.case_id == case_id,
                                  func.lower(func.btrim(CaseTimeline.name)) == name.lower())
    if but is not None:
        q = q.filter(CaseTimeline.id != but)
    return db.session.query(q.exists()).scalar()


def get_timeline(case_id, timeline_id):
    t = CaseTimeline.query.filter(CaseTimeline.id == timeline_id, CaseTimeline.case_id == case_id).first()
    if t is None:
        raise TimelineError('No such timeline in this case.', 404)
    return t


def create_timeline(case_id, data, user_id):
    data = data if isinstance(data, dict) else {}
    name = _clean_name(data.get('name'))
    color = _clean_color(data.get('color'), case_id)
    n = CaseTimeline.query.filter(CaseTimeline.case_id == case_id).count()
    if n >= ctv.MAX_TIMELINES:
        raise TimelineError('A case holds at most %d named timelines.' % ctv.MAX_TIMELINES)
    if _name_taken(case_id, name):
        raise TimelineError('This case already has a timeline named "%s".' % name, 409)
    position = (db.session.query(func.max(CaseTimeline.position))
                .filter(CaseTimeline.case_id == case_id).scalar() or 0) + 1
    t = CaseTimeline(case_id=case_id, name=name, color=color, position=position, created_by_id=user_id)
    db.session.add(t)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise TimelineError('This case already has a timeline named "%s".' % name, 409)
    track_activity("added timeline '%s'" % name, caseid=case_id)
    return _row(t, 0)


def update_timeline(case_id, timeline_id, data, user_id):
    t = get_timeline(case_id, timeline_id)
    data = data if isinstance(data, dict) else {}
    unknown = set(data) - {'name', 'color', 'position', 'csrf_token'}
    if unknown:
        raise TimelineError('Unknown field: %s.' % ', '.join(sorted(unknown)))
    old_name = t.name
    changed = []
    if 'name' in data:
        name = _clean_name(data['name'])
        if name != t.name:
            if _name_taken(case_id, name, but=t.id):
                raise TimelineError('This case already has a timeline named "%s".' % name, 409)
            t.name = name
            changed.append('name')
    if 'color' in data:
        color = _clean_color(data['color'])
        if color is None:
            raise TimelineError('A colour is #rrggbb.')
        if color != t.color:
            t.color = color
            changed.append('colour')
    if 'position' in data:
        pos = data['position']
        if isinstance(pos, bool) or not isinstance(pos, int) or not 0 <= pos <= 100000:
            raise TimelineError('A position is a whole number from 0.')
        if pos != t.position:
            t.position = pos
            changed.append('position')
    if changed:
        t.updated_at = datetime.datetime.utcnow()
        t.updated_by_id = user_id
        try:
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            raise TimelineError('This case already has a timeline named "%s".' % data.get('name'), 409)
        if 'name' in changed:
            track_activity("renamed timeline '%s' to '%s'" % (old_name, t.name), caseid=case_id)
        elif 'colour' in changed:
            track_activity("changed the colour of timeline '%s'" % t.name, caseid=case_id)
    count = db.session.query(func.count()).select_from(CaseTimelineEvent) \
        .filter(CaseTimelineEvent.timeline_id == t.id).scalar()
    return _row(t, count)


def delete_timeline(case_id, timeline_id):
    t = get_timeline(case_id, timeline_id)
    name = t.name
    # the memberships go with it in the database (CASCADE); the events stay in the case
    CaseTimeline.query.filter(CaseTimeline.id == t.id).delete(synchronize_session=False)
    db.session.commit()
    track_activity("deleted timeline '%s'" % name, caseid=case_id)


def _ids(values, what):
    if not isinstance(values, list):
        raise TimelineError('%s is a list of numbers.' % what)
    out = []
    for v in values:
        if isinstance(v, bool) or not isinstance(v, int) or v <= 0 or v > 2 ** 62:
            raise TimelineError('%s is a list of numbers.' % what)
        if v not in out:
            out.append(v)
    return out


def assign(case_id, data, user_id):
    """Move, add or remove events. `timeline_id` null = MAIN (the master timeline): a move there takes the events
    off the named timelines (those of `from_timeline_ids`, every one when it is empty), an add there changes nothing,
    a remove is refused."""
    data = data if isinstance(data, dict) else {}
    mode = data.get('mode')
    if mode not in ctv.MODES:
        raise TimelineError('mode is move, add or remove.')
    event_ids = _ids(data.get('event_ids'), 'event_ids')
    if not event_ids:
        raise TimelineError('Pick at least one event.')
    if len(event_ids) > ctv.MAX_ASSIGN:
        raise TimelineError('At most %d events at a time.' % ctv.MAX_ASSIGN)
    target_id = data.get('timeline_id')
    target = None
    if target_id is not None:
        if isinstance(target_id, bool) or not isinstance(target_id, int):
            raise TimelineError('timeline_id is a number, or null for the master timeline.')
        target = get_timeline(case_id, target_id)
    elif mode == 'remove':
        raise TimelineError('Every event stays in the master timeline: name the timeline to remove them from.')
    from_ids = _ids(data.get('from_timeline_ids') or [], 'from_timeline_ids')
    if from_ids:
        known = {i for (i,) in db.session.query(CaseTimeline.id).filter(CaseTimeline.case_id == case_id,
                                                                         CaseTimeline.id.in_(from_ids))}
        if len(known) != len(from_ids):
            raise TimelineError('No such timeline in this case.', 404)

    found = {i for (i,) in db.session.query(CasesEvent.event_id).filter(CasesEvent.case_id == case_id,
                                                                         CasesEvent.event_id.in_(event_ids))}
    if len(found) != len(event_ids):
        missing = len(event_ids) - len(found)
        raise TimelineError('%d of these events %s not in this case.' % (missing, 'is' if missing == 1 else 'are'))

    added = removed = 0
    if mode == 'remove':
        removed = CaseTimelineEvent.query.filter(CaseTimelineEvent.timeline_id == target.id,
                                                 CaseTimelineEvent.event_id.in_(event_ids)) \
            .delete(synchronize_session=False)
    else:
        if mode == 'move':
            q = CaseTimelineEvent.query.filter(CaseTimelineEvent.event_id.in_(event_ids))
            case_timelines = select(CaseTimeline.id).where(CaseTimeline.case_id == case_id)
            q = q.filter(CaseTimelineEvent.timeline_id.in_(from_ids if from_ids else case_timelines))
            if target is not None:
                q = q.filter(CaseTimelineEvent.timeline_id != target.id)
            removed = q.delete(synchronize_session=False)
        if target is not None:
            now = datetime.datetime.utcnow()
            res = db.session.execute(pg_insert(CaseTimelineEvent).values(
                [{'timeline_id': target.id, 'event_id': e, 'added_at': now, 'added_by_id': user_id}
                 for e in event_ids]).on_conflict_do_nothing().returning(CaseTimelineEvent.event_id))
            added = len(res.fetchall())
    db.session.commit()

    n = len(event_ids)
    what = '%d event%s' % (n, '' if n == 1 else 's')
    where = "timeline '%s'" % target.name if target is not None else 'the master timeline only'
    if mode == 'remove':
        track_activity("removed %s from %s" % (what, where), caseid=case_id)
    elif mode == 'move':
        track_activity("moved %s to %s" % (what, where), caseid=case_id)
    elif target is not None:
        track_activity("added %s to %s" % (what, where), caseid=case_id)
    return {'mode': mode, 'timeline_id': target.id if target is not None else None, 'events': n,
            'added': added, 'removed': removed}


def memberships(event_ids):
    out = {}
    if not event_ids:
        return out
    for tid, eid in db.session.execute(select(CaseTimelineEvent.timeline_id, CaseTimelineEvent.event_id)
                                       .where(CaseTimelineEvent.event_id.in_(list(event_ids)))
                                       .order_by(CaseTimelineEvent.timeline_id)):
        out.setdefault(eid, []).append(tid)
    return out


def copy_memberships(src_event_id, dst_event_id, user_id=None):
    """A duplicated event joins the named timelines of its original. No commit (the caller's)."""
    tids = [tid for (tid,) in db.session.query(CaseTimelineEvent.timeline_id)
            .filter(CaseTimelineEvent.event_id == src_event_id)]
    if tids:
        now = datetime.datetime.utcnow()
        db.session.execute(pg_insert(CaseTimelineEvent).values(
            [{'timeline_id': t, 'event_id': dst_event_id, 'added_at': now, 'added_by_id': user_id} for t in tids])
            .on_conflict_do_nothing())
    return len(tids)


def transfer_memberships(src_event_id, dst_event_id, user_id=None):
    """A duplicate deleted for the event it repeats: the kept event takes its named timelines. No commit."""
    return copy_memberships(src_event_id, dst_event_id, user_id)
