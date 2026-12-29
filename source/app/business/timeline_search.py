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

"""The timeline's Search view (iris-ng 2026-12-28): its search language, the events, the histogram, the Fields list.

The language is the Alerts page's (business/alert_query.parse: field:value, quotes, AND / OR / NOT, -, parentheses,
ranges, comparisons) with the events' own fields (models/case_timeline_vocab.QUERY_FIELDS). The browser never parses:
it sends the text and draws what comes back; a fault is a QueryError with its position.

  scope(case_id, user_id, text, start, end, timeline_ids)   -> Scope (the SQL condition, the parsed search's chips)
  events_page(scope, order, cursor, limit, full)            -> one page, keyset over (date, id)
  histogram(scope, buckets)                                 -> bars over the scope's dates
  fields(scope)                                             -> each field's values with their counts
"""

import base64
import calendar
import datetime
import json
import re

from sqlalchemy import and_
from sqlalchemy import false
from sqlalchemy import func
from sqlalchemy import literal
from sqlalchemy import literal_column
from sqlalchemy import not_
from sqlalchemy import or_
from sqlalchemy import select
from sqlalchemy import tuple_
from sqlalchemy.orm import aliased

from app import db
from app.business import alert_query as aq
from app.business.alert_query import QueryError
from app.models import case_timeline_vocab as ctv
from app.models.authorization import User
from app.models.cases import CasesEvent
from app.models.models import CaseAssets
from app.models.models import CaseEventCategory
from app.models.models import CaseEventsAssets
from app.models.models import CaseEventsIoc
from app.models.models import CaseTimeline
from app.models.models import CaseTimelineEvent
from app.models.models import EventCategory
from app.models.models import Ioc

EPOCH = datetime.datetime(1970, 1, 1)
_SORT = func.coalesce(CasesEvent.event_date, literal(EPOCH))


class Scope:
    __slots__ = ('case_id', 'condition', 'clauses', 'start', 'end')

    def __init__(self, case_id, condition, clauses, start, end):
        self.case_id, self.condition, self.clauses, self.start, self.end = case_id, condition, clauses, start, end


# ------------------------------------------------------------------ compile

class _Lookups:
    def __init__(self, case_id, user_id):
        self.case_id = case_id
        self.user_id = user_id
        self._categories = None
        self._timelines = None

    def category_ids(self, low):
        if self._categories is None:
            self._categories = {}
            for cid, name in db.session.query(EventCategory.id, EventCategory.name):
                self._categories.setdefault((name or '').strip().lower(), []).append(cid)
        return self._categories.get(low, [])

    def timeline_id(self, low):
        if self._timelines is None:
            self._timelines = {(name or '').strip().lower(): tid for tid, name in
                               db.session.query(CaseTimeline.id, CaseTimeline.name)
                               .filter(CaseTimeline.case_id == self.case_id)}
        return self._timelines.get(low)


def _value(node, what):
    value = node['value']
    if value['type'] != 'term':
        raise QueryError('%s takes a single value.' % what, value['start'], value['end'])
    if len(value['text']) > ctv.MAX_VALUE_LEN:
        raise QueryError('A value is at most %d characters.' % ctv.MAX_VALUE_LEN, value['start'], value['end'])
    return value


def _is_none(value):
    return not value['quoted'] and value['text'].strip().lower() == ctv.NONE


def _whole(column, value):
    """Whole value (trimmed), any case; an unquoted * or ? makes it a wildcard."""
    if aq._has_wildcard(value):
        pattern = aq._like(value['text']).replace('*', '%').replace('?', '_')
    else:
        pattern = aq._like(value['text'].strip())
    return func.btrim(func.coalesce(column, '')).ilike(pattern, escape='\\')


def _contains(column, value):
    return func.coalesce(column, '').ilike(aq._pattern(value), escape='\\')


def _tag_norm():
    return literal(',') + func.regexp_replace(func.lower(func.btrim(func.coalesce(CasesEvent.event_tags, ''))),
                                              r'\s*,\s*', ',', 'g') + literal(',')


def _tag_clause(value):
    if _is_none(value):
        return func.btrim(func.coalesce(CasesEvent.event_tags, '')) == ''
    text = value['text'].strip().lower()
    if ',' in text:
        return false()      # tags are separated by commas: no tag holds one
    if aq._has_wildcard(value):
        # a wildcard stays inside one tag: LIKE's % would run across the commas
        pattern = ',' + ''.join('[^,]*' if ch == '*' else '[^,]' if ch == '?' else re.escape(ch) for ch in text) + ','
        return _tag_norm().op('~')(pattern)
    return _tag_norm().like('%,' + aq._like(text) + ',%', escape='\\')


def _date_clause(column, node):
    value = node['value']
    start, end = value['start'], value['end']
    if value['type'] == 'term':
        moment, whole_day = aq._moment(value['text'], start, end)
        if whole_day:
            return and_(column >= moment, column < moment + datetime.timedelta(days=1))
        return column == moment
    if value['type'] == 'compare':
        moment, whole_day = aq._moment(value['text'], start, end)
        next_day = moment + datetime.timedelta(days=1)
        return {'>=': column >= moment, '<': column < moment,
                '>': column >= next_day if whole_day else column > moment,
                '<=': column < next_day if whole_day else column <= moment}[value['op']]
    parts = []
    if value['lower'] is not None:
        moment, whole_day = aq._moment(value['lower'], start, end)
        if value['include_lower']:
            parts.append(column >= moment)
        else:
            parts.append(column >= moment + datetime.timedelta(days=1) if whole_day else column > moment)
    if value['upper'] is not None:
        moment, whole_day = aq._moment(value['upper'], start, end)
        if value['include_upper']:
            parts.append(column < moment + datetime.timedelta(days=1) if whole_day else column <= moment)
        else:
            parts.append(column < moment)
    return and_(*parts)


def _number(node, what):
    value = _value(node, what)
    if not re.fullmatch(r'\d{1,18}', value['text']):
        raise QueryError('%s takes a number.' % what, value['start'], value['end'])
    return int(value['text'])


def _exists(entity, *conditions):
    """EXISTS over `entity` (an alias of its own) for the outer event. Correlated by hand: the events page joins the
    category and the user tables itself, and SQLAlchemy's auto-correlation would leave such a subquery no FROM."""
    return select(literal(1)).select_from(entity).where(*conditions).correlate(CasesEvent).exists()


def _linked_asset(value=None, asset_id=None):
    link, asset = aliased(CaseEventsAssets), aliased(CaseAssets)
    if asset_id is not None:
        return _exists(link, link.event_id == CasesEvent.event_id, link.asset_id == asset_id)
    if value is None:
        return _exists(link, link.event_id == CasesEvent.event_id)
    return _exists(link, link.event_id == CasesEvent.event_id,
                   link.asset_id.in_(select(asset.asset_id).where(_whole(asset.asset_name, value))))


def _linked_ioc(value=None, ioc_id=None):
    link, ioc = aliased(CaseEventsIoc), aliased(Ioc)
    if ioc_id is not None:
        return _exists(link, link.event_id == CasesEvent.event_id, link.ioc_id == ioc_id)
    if value is None:
        return _exists(link, link.event_id == CasesEvent.event_id)
    return _exists(link, link.event_id == CasesEvent.event_id,
                   link.ioc_id.in_(select(ioc.ioc_id).where(_whole(ioc.ioc_value, value))))


def _clause(node, lk):
    field = ctv.canonical_field(node['field'])
    if field is None:
        raise QueryError('Unknown field "%s".' % node['field'], node['start'], node['name_end'])
    kind = ctv.QUERY_FIELDS[field][0]
    if kind == 'date':
        return _date_clause(CasesEvent.event_date, node)
    if kind == 'added':
        return _date_clause(CasesEvent.event_added, node)
    if kind in ('startdate', 'enddate'):
        value = _value(node, node['field'] + ':')
        moment, whole_day = aq._moment(value['text'], value['start'], value['end'])
        if kind == 'startdate':
            return CasesEvent.event_date >= moment
        return CasesEvent.event_date < moment + datetime.timedelta(days=1) if whole_day \
            else CasesEvent.event_date <= moment
    if kind == 'id':
        return CasesEvent.event_id == _number(node, 'id:')
    if kind == 'asset_id':
        return _linked_asset(asset_id=_number(node, 'asset_id:'))
    if kind == 'ioc_id':
        return _linked_ioc(ioc_id=_number(node, 'ioc_id:'))
    if kind in ('is', 'flag'):
        value = _value(node, node['field'] + ':')
        low = value['text'].strip().lower()
        if kind == 'flag':
            if low not in ('true', 'false'):
                raise QueryError('flag: takes true or false.', value['start'], value['end'])
            low = 'flagged' if low == 'true' else 'unflagged'
        if low not in ctv.IS_VALUES:
            raise QueryError('is: takes %s.' % ', '.join(ctv.IS_VALUES), value['start'], value['end'])
        if low == 'flagged':
            return CasesEvent.event_is_flagged.is_(True)
        if low == 'unflagged':
            return CasesEvent.event_is_flagged.isnot(True)
        if low == 'child':
            return CasesEvent.parent_event_id.isnot(None)
        if low == 'parent':
            child = aliased(CasesEvent, name='tl_child')
            return _exists(child, child.parent_event_id == CasesEvent.event_id)
        if low == 'summary':
            return CasesEvent.event_in_summary.isnot(False)
        return CasesEvent.event_in_graph.isnot(False)
    if kind == 'verdict':
        value = _value(node, 'verdict:')
        verdict = ctv.VERDICT_SYNONYMS.get(value['text'].strip().lower())
        if verdict is None:
            raise QueryError('verdict: takes tp, fp or tbd.', value['start'], value['end'])
        return func.coalesce(CasesEvent.event_verdict, 'to_be_determined') == verdict
    if kind == 'timeline':
        value = _value(node, 'timeline:')
        low = value['text'].strip().lower()
        members = select(CaseTimelineEvent.event_id).join(CaseTimeline, CaseTimeline.id == CaseTimelineEvent.timeline_id) \
            .where(CaseTimeline.case_id == lk.case_id)
        if not value['quoted'] and low == ctv.MAIN:
            return literal(True)
        if _is_none(value):
            return CasesEvent.event_id.notin_(members)
        tid = lk.timeline_id(low)
        if tid is None:
            raise QueryError('No timeline named "%s" in this case.' % value['text'], value['start'], value['end'])
        return CasesEvent.event_id.in_(select(CaseTimelineEvent.event_id).where(CaseTimelineEvent.timeline_id == tid))
    if kind == 'category':
        value = _value(node, 'category:')
        link, cat = aliased(CaseEventCategory), aliased(EventCategory)
        if _is_none(value):
            return not_(_exists(link, link.event_id == CasesEvent.event_id))
        if aq._has_wildcard(value):
            return _exists(link, link.event_id == CasesEvent.event_id,
                           link.category_id.in_(select(cat.id).where(_whole(cat.name, value))))
        ids = lk.category_ids(value['text'].strip().lower())
        if not ids:
            raise QueryError('No category named "%s".' % value['text'], value['start'], value['end'])
        return _exists(link, link.event_id == CasesEvent.event_id, link.category_id.in_(ids))
    if kind == 'user':
        value = _value(node, 'user:')
        if not value['quoted'] and value['text'].strip().lower() == ctv.ME:
            return CasesEvent.user_id == lk.user_id
        who = aliased(User)
        return _exists(who, who.id == CasesEvent.user_id, or_(_whole(who.user, value), _whole(who.name, value)))
    value = _value(node, field + ':')
    if kind == 'tag':
        return _tag_clause(value)
    if kind == 'asset':
        if _is_none(value):
            return not_(_linked_asset())
        return _linked_asset(value)
    if kind == 'ioc':
        if _is_none(value):
            return not_(_linked_ioc())
        return _linked_ioc(value)
    if field == 'source':
        if _is_none(value):
            return func.btrim(func.coalesce(CasesEvent.event_source, '')) == ''
        return _whole(CasesEvent.event_source, value)
    column = {'title': CasesEvent.event_title, 'content': CasesEvent.event_content,
              'raw': CasesEvent.event_raw}[field]
    return _contains(column, value)


def _bare(node):
    if len(node['text']) > ctv.MAX_VALUE_LEN:
        raise QueryError('A value is at most %d characters.' % ctv.MAX_VALUE_LEN, node['start'], node['end'])
    if not node['quoted'] and ('*' in node['text'] or '?' in node['text']):
        pattern = '%' + aq._like(node['text']).replace('*', '%').replace('?', '_') + '%'
    else:
        pattern = '%' + aq._like(node['text']) + '%'
    return or_(*[func.coalesce(c, '').ilike(pattern, escape='\\')
                 for c in (CasesEvent.event_title, CasesEvent.event_content, CasesEvent.event_raw,
                           CasesEvent.event_source, CasesEvent.event_tags)])


def compile_query(node, lk):
    """The SQL clause of a parsed search (None for an empty one). NOT treats "no value" as "does not match"."""
    if node is None:
        return None
    t = node['type']
    if t == 'and':
        return and_(*[compile_query(n, lk) for n in node['items']])
    if t == 'or':
        return or_(*[compile_query(n, lk) for n in node['items']])
    if t == 'not':
        return not_(func.coalesce(compile_query(node['item'], lk), False))
    if t == 'bare':
        return _bare(node)
    return _clause(node, lk)


def parse_instant(text, what):
    """An ISO instant from the page (UTC, `Z` or naive) -> naive UTC, None for empty; ValueError names `what`."""
    if text is None or str(text).strip() == '':
        return None
    s = str(text).strip()
    try:
        dt = datetime.datetime.fromisoformat(s.replace('Z', '+00:00'))
    except ValueError:
        raise ValueError('%s is an ISO date and time.' % what)
    if dt.tzinfo is not None:
        dt = dt.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    return dt


def scope(case_id, user_id, text, start=None, end=None, timeline_ids=None):
    """The condition of a search: the case, the parsed text, [start, end) on the event's date, the named timelines
    picked (an event in any of them; none picked = every event)."""
    text = text or ''
    # the length cap is the parser's own (alert_query.parse refuses past alert_queue_vocab.MAX_QUERY, which
    # case_timeline_vocab.MAX_QUERY - the page's maxlength - equals)
    node = aq.parse(text)
    cond = CasesEvent.case_id == case_id
    compiled = compile_query(node, _Lookups(case_id, user_id))
    if compiled is not None:
        cond = and_(cond, compiled)
    if start is not None:
        cond = and_(cond, CasesEvent.event_date >= start)
    if end is not None:
        cond = and_(cond, CasesEvent.event_date < end)
    if timeline_ids:
        cond = and_(cond, CasesEvent.event_id.in_(
            select(CaseTimelineEvent.event_id).join(CaseTimeline, CaseTimeline.id == CaseTimelineEvent.timeline_id)
            .where(CaseTimeline.case_id == case_id, CaseTimelineEvent.timeline_id.in_(list(timeline_ids)))))
    return Scope(case_id, cond, aq.clauses(text, node), start, end)


# ------------------------------------------------------------------ events

def encode_cursor(sort_value, event_id):
    raw = json.dumps([sort_value.isoformat(), int(event_id)]).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip('=')


def decode_cursor(cursor):
    try:
        raw = base64.urlsafe_b64decode(cursor + '=' * (-len(cursor) % 4))
        when, eid = json.loads(raw)
        return datetime.datetime.fromisoformat(when), int(eid)
    except Exception:
        raise ValueError('The page cursor is not one this search gave.')


def _cap(text, full):
    text = text or ''
    if full or len(text) <= ctv.TEXT_CAP:
        return text, False
    return text[:ctv.TEXT_CAP], True


def _iso(dt):
    return dt.isoformat() if dt else None


def _tags(text):
    return [t.strip() for t in (text or '').split(',') if t.strip()]


def events_page(sc, order='asc', cursor=None, limit=ctv.PAGE_SIZE, full=False):
    desc = order == 'desc'
    q = select(CasesEvent.event_id, CasesEvent.event_date, CasesEvent.event_tz, CasesEvent.event_date_wtz,
               CasesEvent.event_title, CasesEvent.event_color, CasesEvent.event_tags, CasesEvent.event_content,
               CasesEvent.event_source, CasesEvent.event_raw, CasesEvent.event_in_summary, CasesEvent.event_in_graph,
               CasesEvent.event_is_flagged, CasesEvent.event_verdict, CasesEvent.parent_event_id,
               CasesEvent.event_added, User.user.label('login'), User.name.label('user_name'),
               EventCategory.name.label('category'), _SORT.label('sort_key')) \
        .select_from(CasesEvent) \
        .outerjoin(User, User.id == CasesEvent.user_id) \
        .outerjoin(CaseEventCategory, CaseEventCategory.event_id == CasesEvent.event_id) \
        .outerjoin(EventCategory, EventCategory.id == CaseEventCategory.category_id) \
        .where(sc.condition)
    if cursor:
        when, eid = decode_cursor(cursor)
        key = tuple_(_SORT, CasesEvent.event_id)
        q = q.where(key < tuple_(literal(when), literal(eid)) if desc else key > tuple_(literal(when), literal(eid)))
    q = q.order_by(_SORT.desc() if desc else _SORT.asc(),
                   CasesEvent.event_id.desc() if desc else CasesEvent.event_id.asc()).limit(limit + 1)
    rows = db.session.execute(q).all()
    more = len(rows) > limit
    rows = rows[:limit]
    ids = [r.event_id for r in rows]

    assets, iocs, children, timelines = {}, {}, {}, {}
    if ids:
        for eid, aid, name in db.session.execute(
                select(CaseEventsAssets.event_id, CaseAssets.asset_id, CaseAssets.asset_name)
                .join(CaseAssets, CaseAssets.asset_id == CaseEventsAssets.asset_id)
                .where(CaseEventsAssets.event_id.in_(ids)).order_by(CaseAssets.asset_name)):
            assets.setdefault(eid, []).append({'id': aid, 'name': name})
        for eid, iid, value in db.session.execute(
                select(CaseEventsIoc.event_id, Ioc.ioc_id, Ioc.ioc_value)
                .join(Ioc, Ioc.ioc_id == CaseEventsIoc.ioc_id)
                .where(CaseEventsIoc.event_id.in_(ids)).order_by(Ioc.ioc_value)):
            iocs.setdefault(eid, []).append({'id': iid, 'value': value})
        children = dict(db.session.execute(
            select(CasesEvent.parent_event_id, func.count()).where(CasesEvent.parent_event_id.in_(ids))
            .group_by(CasesEvent.parent_event_id)).all())
        for tid, eid in db.session.execute(select(CaseTimelineEvent.timeline_id, CaseTimelineEvent.event_id)
                                           .where(CaseTimelineEvent.event_id.in_(ids))
                                           .order_by(CaseTimelineEvent.timeline_id)):
            timelines.setdefault(eid, []).append(tid)

    out = []
    for r in rows:
        content, content_cut = _cap(r.event_content, full)
        raw, raw_cut = _cap(r.event_raw, full)
        out.append({
            'event_id': r.event_id, 'date': _iso(r.event_date), 'tz': r.event_tz, 'date_wtz': _iso(r.event_date_wtz),
            'title': r.event_title or '', 'color': r.event_color, 'tags': _tags(r.event_tags),
            'content': content, 'content_truncated': content_cut, 'raw': raw, 'raw_truncated': raw_cut,
            'source': r.event_source or '', 'category': r.category, 'verdict': r.event_verdict or 'to_be_determined',
            'flagged': bool(r.event_is_flagged), 'in_summary': r.event_in_summary is not False,
            'in_graph': r.event_in_graph is not False, 'parent_id': r.parent_event_id,
            'children': int(children.get(r.event_id, 0)), 'added': _iso(r.event_added),
            'user': r.user_name or r.login, 'login': r.login,
            'assets': assets.get(r.event_id, []), 'iocs': iocs.get(r.event_id, []),
            'timelines': timelines.get(r.event_id, []),
        })
    result = {'events': out, 'next_cursor': encode_cursor(rows[-1].sort_key, rows[-1].event_id) if more else None}
    if not cursor:
        result['total'] = db.session.execute(select(func.count()).select_from(CasesEvent)
                                             .where(sc.condition)).scalar() or 0
    return result


# ------------------------------------------------------------------ histogram

def _epoch(dt):
    return calendar.timegm(dt.timetuple()) + dt.microsecond / 1e6


def _from_epoch(sec):
    return EPOCH + datetime.timedelta(seconds=sec)


def pick_step(span_seconds, buckets):
    """The narrowest bar width that keeps the bars within `buckets`."""
    for step in ctv.HISTOGRAM_STEPS:
        if span_seconds / step < buckets:
            return step
    return ctv.HISTOGRAM_STEPS[-1]


def histogram(sc, buckets=ctv.HISTOGRAM_BUCKETS):
    buckets = max(10, min(int(buckets), ctv.HISTOGRAM_MAX_BUCKETS))
    dated = and_(sc.condition, CasesEvent.event_date.isnot(None))
    lo, hi = sc.start, sc.end
    if lo is None or hi is None:
        first, last = db.session.execute(select(func.min(CasesEvent.event_date), func.max(CasesEvent.event_date))
                                         .where(dated)).one()
        if first is None:
            return {'start': _iso(lo), 'end': _iso(hi), 'interval': None, 'buckets': [], 'total': 0}
        lo = lo if lo is not None else first
        hi = hi if hi is not None else last + datetime.timedelta(seconds=1)
    if hi <= lo:
        hi = lo + datetime.timedelta(seconds=1)
    step = pick_step(_epoch(hi) - _epoch(lo), buckets)
    origin = (int(_epoch(lo)) // step) * step
    n = int((_epoch(hi) - origin - 1e-6) // step) + 1
    n = max(1, min(n, ctv.HISTOGRAM_MAX_BUCKETS + 1))
    index = func.floor((func.extract('epoch', CasesEvent.event_date) - origin) / step)
    counts = {int(b): int(c) for b, c in db.session.execute(
        select(index.label('b'), func.count()).where(dated).group_by(literal_column('b'))).all() if b is not None}
    bars = [{'start': _iso(_from_epoch(origin + i * step)), 'count': counts.get(i, 0)} for i in range(n)]
    return {'start': _iso(_from_epoch(origin)), 'end': _iso(_from_epoch(origin + n * step)), 'interval': step,
            'buckets': bars, 'total': sum(b['count'] for b in bars)}


# ------------------------------------------------------------------ the Fields list

_PLAIN = re.compile(r'^[^\s"():\[\]{}*?\\-][^\s"():\[\]{}*?\\]*$')


def quote(value):
    """A value as the search box reads it whole: bare when it can be, else in double quotes."""
    value = str(value)
    # fullmatch: $ alone also matches before a trailing newline, which would leave "x\n" bare
    if _PLAIN.fullmatch(value) and value not in ('AND', 'OR', 'NOT', 'TO') and value.lower() != ctv.NONE:
        return value
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'


def _top(q, value_col, count_col):
    rows = db.session.execute(q.order_by(count_col.desc(), value_col.asc().nullsfirst())
                              .limit(ctv.FIELD_VALUES)).all()
    return rows


def _distinct(q):
    return db.session.execute(select(func.count()).select_from(q.subquery())).scalar() or 0


def _spelled(column):
    """(the grouping key, the shown spelling) of a text value: trimmed, any case - as its clause reads it."""
    trimmed = func.nullif(func.btrim(column), '')
    return func.lower(trimmed).label('v'), func.min(trimmed).label('shown')


def fields(sc):
    ids = select(CasesEvent.event_id).where(sc.condition)
    in_scope = CasesEvent.event_id.in_(ids)
    out = {}

    def put(field, rows_q, value_col, count_col, make):
        rows = _top(rows_q, value_col, count_col)
        out[field] = {'distinct': _distinct(rows_q), 'values': [make(r) for r in rows]}

    count = func.count().label('n')
    key, shown = _spelled(EventCategory.name)
    q = select(key, shown, count).select_from(CasesEvent) \
        .outerjoin(CaseEventCategory, CaseEventCategory.event_id == CasesEvent.event_id) \
        .outerjoin(EventCategory, EventCategory.id == CaseEventCategory.category_id) \
        .where(in_scope).group_by(key)
    put('category', q, key, count, lambda r: {
        'value': r.shown, 'count': r.n, 'clause': 'category:' + (quote(r.shown) if r.v is not None else ctv.NONE)})

    key, shown = _spelled(CasesEvent.event_source)
    q = select(key, shown, count).where(in_scope).group_by(key)
    put('source', q, key, count, lambda r: {
        'value': r.shown, 'count': r.n, 'clause': 'source:' + (quote(r.shown) if r.v is not None else ctv.NONE)})

    tag = func.btrim(func.unnest(func.string_to_array(CasesEvent.event_tags, ','))).label('t')
    tags = select(CasesEvent.event_id, tag).where(in_scope).subquery()
    key = func.lower(tags.c.t).label('v')
    q = select(key, func.min(tags.c.t).label('shown'), func.count(func.distinct(tags.c.event_id)).label('n')) \
        .where(tags.c.t != '').group_by(key)
    rows = db.session.execute(q.order_by(literal_column('n').desc(), key.asc()).limit(ctv.FIELD_VALUES)).all()
    out['tag'] = {'distinct': _distinct(q), 'values': [{'value': r.shown, 'count': r.n, 'clause': 'tag:' + quote(r.shown)}
                                                     for r in rows]}

    key, shown = _spelled(CaseAssets.asset_name)
    q = select(key, shown, func.count(func.distinct(CaseEventsAssets.event_id)).label('n')) \
        .select_from(CaseEventsAssets).join(CaseAssets, CaseAssets.asset_id == CaseEventsAssets.asset_id) \
        .where(CaseEventsAssets.event_id.in_(ids), key.isnot(None)).group_by(key)
    rows = db.session.execute(q.order_by(literal_column('n').desc(), key.asc()).limit(ctv.FIELD_VALUES)).all()
    out['asset'] = {'distinct': _distinct(q), 'values': [{'value': r.shown, 'count': r.n,
                                                        'clause': 'asset:' + quote(r.shown)} for r in rows]}

    key, shown = _spelled(Ioc.ioc_value)
    q = select(key, shown, func.count(func.distinct(CaseEventsIoc.event_id)).label('n')) \
        .select_from(CaseEventsIoc).join(Ioc, Ioc.ioc_id == CaseEventsIoc.ioc_id) \
        .where(CaseEventsIoc.event_id.in_(ids), key.isnot(None)).group_by(key)
    rows = db.session.execute(q.order_by(literal_column('n').desc(), key.asc()).limit(ctv.FIELD_VALUES)).all()
    out['ioc'] = {'distinct': _distinct(q), 'values': [{'value': r.shown, 'count': r.n,
                                                      'clause': 'ioc:' + quote(r.shown)} for r in rows]}

    verdict = func.coalesce(CasesEvent.event_verdict, 'to_be_determined').label('v')
    q = select(verdict, count).where(in_scope).group_by(verdict)
    short = {v: k for k, v in ctv.VERDICT_SYNONYMS.items() if len(k) <= 3}
    put('verdict', q, verdict, count, lambda r: {
        'value': ctv.VERDICT_LABELS.get(r.v, r.v), 'count': r.n, 'clause': 'verdict:' + short.get(r.v, r.v)})

    login = User.user.label('v')
    q = select(login, func.max(User.name).label('shown'), count).select_from(CasesEvent) \
        .join(User, User.id == CasesEvent.user_id).where(in_scope).group_by(login)
    put('user', q, login, count, lambda r: {
        'value': r.shown or r.v, 'count': r.n, 'clause': 'user:' + quote(r.v or '')})

    flagged = func.coalesce(CasesEvent.event_is_flagged, False).label('v')
    q = select(flagged, count).where(in_scope).group_by(flagged)
    put('flagged', q, flagged, count, lambda r: {
        'value': 'Flagged' if r.v else 'Not flagged', 'count': r.n,
        'clause': 'is:flagged' if r.v else 'is:unflagged'})
    return out
