"""The top bar's Search box (iris-ng 2026-12-15): a few matches of every kind at once, for a typed text.

It covers what the Search page covers - `search_scope.search_condition()`: every case on the server (the maintainer's
2026-10-30 decision), narrowed to one case when the box is set to "In current case". Unlike the page, every kind matches
the text anywhere, case-insensitively, with `%` and `_` taken literally; a whole number (`30` or `#30`) also finds that
case. Each kind answers at most QUICK_PER_KIND rows, newest first, and says whether there are more; a kind the
database does not answer within QUICK_TIMEOUT_MS is reported as failed while the others still answer.
"""
import logging
import re

from sqlalchemy import desc
from sqlalchemy import or_
from sqlalchemy import text as sa_text
from sqlalchemy.exc import DBAPIError

from app import db
from app.business.search_scope import _like
from app.business.search_scope import parse_case_ids
from app.business.search_scope import search_condition
from app.models.cases import Cases
from app.models.cases import CasesEvent
from app.models.models import AssetComments
from app.models.models import AssetsType
from app.models.models import CaseAssets
from app.models.models import CaseReceivedFile
from app.models.models import CaseTasks
from app.models.models import Client
from app.models.models import Comments
from app.models.models import EventComments
from app.models.models import EvidencesComments
from app.models.models import Ioc
from app.models.models import IocComments
from app.models.models import IocType
from app.models.models import Notes
from app.models.models import NotesComments
from app.models.models import TaskComments
from app.models.models import TaskStatus

log = logging.getLogger(__name__)

QUICK_MIN = 2
QUICK_MAX = 200
QUICK_PER_KIND = 5
QUICK_TIMEOUT_MS = 3000
TITLE_MAX = 160

# Display order; the values are the Search page's kinds (its `search_type`).
KINDS = ('cases', 'ioc', 'assets', 'events', 'tasks', 'notes', 'evidence', 'comments')
LABELS = {'cases': 'Cases', 'ioc': 'IOCs', 'assets': 'Assets', 'events': 'Timeline events', 'tasks': 'Tasks',
          'notes': 'Notes', 'evidence': 'Evidence', 'comments': 'Comments'}

_CASE_NUMBER = re.compile(r'#?([0-9]{1,10})')
_CASE_ID_ARG = re.compile(r'[0-9]{1,10}')


def parse_quick(q, case_id):
    """(text, case_ids) from the query string: the text stripped, QUICK_MIN to QUICK_MAX characters; `case_id` absent
    or empty = every case, else one whole case number. Raises ValueError with what is wrong."""
    if not isinstance(q, str) or len(q.strip()) < QUICK_MIN:
        raise ValueError('Type at least %d characters.' % QUICK_MIN)
    term = q.strip()
    if len(term) > QUICK_MAX:
        raise ValueError('The search text is at most %d characters.' % QUICK_MAX)
    if case_id is None or case_id == '':
        return term, None
    if not isinstance(case_id, str) or not _CASE_ID_ARG.fullmatch(case_id):
        raise ValueError('case_id must be a case number.')
    return term, parse_case_ids([int(case_id)])


def _clip(value, n=TITLE_MAX):
    value = ' '.join((value or '').split())
    return value if len(value) <= n else value[:n - 1] + '…'


def _excerpt(value, term, n=TITLE_MAX):
    """`n` characters of `value` around the first occurrence of `term` (any case)."""
    flat = ' '.join((value or '').split())
    at = flat.lower().find(term.lower())
    if at <= 40 or len(flat) <= n:
        return _clip(flat, n)
    start = at - 40
    return '…' + _clip(flat[start:], n - 1)


def _row(rid, title, sub, case_id, case_name, href):
    return {'id': rid, 'title': title, 'sub': sub or '', 'case_id': case_id, 'case_name': case_name or '',
            'href': href}


def _case_link(page, case_id, object_id):
    return '/case/%s?cid=%d&shared=%d' % (page, int(case_id), int(object_id))


def _cases(like, term, cond, n):
    conds = [Cases.name.ilike(like, escape='\\'), Cases.soc_id.ilike(like, escape='\\'),
             Cases.description.ilike(like, escape='\\'), Cases.closing_note.ilike(like, escape='\\')]
    m = _CASE_NUMBER.fullmatch(term)
    if m and int(m.group(1)) <= 2147483647:
        conds.append(Cases.case_id == int(m.group(1)))
    res = db.session.query(Cases.case_id, Cases.name, Client.name.label('customer')).join(
        Client, Client.client_id == Cases.client_id
    ).filter(or_(*conds), cond).order_by(desc(Cases.case_id)).limit(n).all()
    return [_row(r.case_id, _clip(r.name), r.customer, r.case_id, r.name, '/case?cid=%d' % r.case_id) for r in res]


def _iocs(like, term, cond, n):
    res = db.session.query(Ioc.ioc_id, Ioc.ioc_value, IocType.type_name, Cases.case_id, Cases.name).join(
        Cases, Cases.case_id == Ioc.case_id
    ).outerjoin(IocType, IocType.type_id == Ioc.ioc_type_id).filter(
        or_(Ioc.ioc_value.ilike(like, escape='\\'), Ioc.ioc_description.ilike(like, escape='\\')), cond
    ).order_by(desc(Ioc.ioc_id)).limit(n).all()
    return [_row(r.ioc_id, _clip(r.ioc_value), r.type_name, r.case_id, r.name,
                 _case_link('ioc', r.case_id, r.ioc_id)) for r in res]


def _assets(like, term, cond, n):
    res = db.session.query(CaseAssets.asset_id, CaseAssets.asset_name, AssetsType.asset_name.label('type_name'),
                           Cases.case_id, Cases.name).join(
        Cases, Cases.case_id == CaseAssets.case_id
    ).outerjoin(AssetsType, AssetsType.asset_id == CaseAssets.asset_type_id).filter(
        or_(CaseAssets.asset_name.ilike(like, escape='\\'), CaseAssets.asset_description.ilike(like, escape='\\'),
            CaseAssets.asset_ip.ilike(like, escape='\\'), CaseAssets.asset_domain.ilike(like, escape='\\')), cond
    ).order_by(desc(CaseAssets.asset_id)).limit(n).all()
    return [_row(r.asset_id, _clip(r.asset_name), r.type_name, r.case_id, r.name,
                 _case_link('assets', r.case_id, r.asset_id)) for r in res]


def _events(like, term, cond, n):
    res = db.session.query(CasesEvent.event_id, CasesEvent.event_title, CasesEvent.event_source, Cases.case_id,
                           Cases.name).join(
        Cases, Cases.case_id == CasesEvent.case_id
    ).filter(
        or_(CasesEvent.event_title.ilike(like, escape='\\'), CasesEvent.event_content.ilike(like, escape='\\'),
            CasesEvent.event_source.ilike(like, escape='\\')), cond
    ).order_by(desc(CasesEvent.event_id)).limit(n).all()
    return [_row(r.event_id, _clip(r.event_title), r.event_source, r.case_id, r.name,
                 _case_link('timeline', r.case_id, r.event_id)) for r in res]


def _tasks(like, term, cond, n):
    res = db.session.query(CaseTasks.id, CaseTasks.task_title, TaskStatus.status_name, Cases.case_id,
                           Cases.name).join(
        Cases, Cases.case_id == CaseTasks.task_case_id
    ).outerjoin(TaskStatus, TaskStatus.id == CaseTasks.task_status_id).filter(
        or_(CaseTasks.task_title.ilike(like, escape='\\'), CaseTasks.task_description.ilike(like, escape='\\')), cond
    ).order_by(desc(CaseTasks.id)).limit(n).all()
    return [_row(r.id, _clip(r.task_title), r.status_name, r.case_id, r.name,
                 _case_link('tasks', r.case_id, r.id)) for r in res]


def _notes(like, term, cond, n):
    res = db.session.query(Notes.note_id, Notes.note_title, Cases.case_id, Cases.name).join(
        Cases, Cases.case_id == Notes.note_case_id
    ).filter(
        or_(Notes.note_title.ilike(like, escape='\\'), Notes.note_content.ilike(like, escape='\\')), cond
    ).order_by(desc(Notes.note_id)).limit(n).all()
    return [_row(r.note_id, _clip(r.note_title) or 'Untitled note', '', r.case_id, r.name,
                 _case_link('notes', r.case_id, r.note_id)) for r in res]


def _evidence(like, term, cond, n):
    res = db.session.query(CaseReceivedFile.id, CaseReceivedFile.filename, Cases.case_id, Cases.name).join(
        Cases, Cases.case_id == CaseReceivedFile.case_id
    ).filter(
        or_(CaseReceivedFile.filename.ilike(like, escape='\\'),
            CaseReceivedFile.file_description.ilike(like, escape='\\'),
            CaseReceivedFile.file_hash.ilike(like, escape='\\')), cond
    ).order_by(desc(CaseReceivedFile.id)).limit(n).all()
    return [_row(r.id, _clip(r.filename), '', r.case_id, r.name,
                 _case_link('evidences', r.case_id, r.id)) for r in res]


# A comment opens the object it is on: the first of these link tables that names it.
_COMMENT_PARENTS = (
    (IocComments, IocComments.comment_ioc_id, 'ioc', 'on an IOC'),
    (AssetComments, AssetComments.comment_asset_id, 'assets', 'on an asset'),
    (TaskComments, TaskComments.comment_task_id, 'tasks', 'on a task'),
    (NotesComments, NotesComments.comment_note_id, 'notes', 'on a note'),
    (EventComments, EventComments.comment_event_id, 'timeline', 'on an event'),
    (EvidencesComments, EvidencesComments.comment_evidence_id, 'evidences', 'on an evidence item'),
)


def _comments(like, term, cond, n):
    q = db.session.query(Comments.comment_id, Comments.comment_text, Cases.case_id, Cases.name,
                         *[col.label('p%d' % i) for i, (_, col, _, _) in enumerate(_COMMENT_PARENTS)]).join(
        Cases, Cases.case_id == Comments.comment_case_id)
    for model, _, _, _ in _COMMENT_PARENTS:
        q = q.outerjoin(model, model.comment_id == Comments.comment_id)
    res = q.filter(Comments.comment_text.ilike(like, escape='\\'), cond).order_by(
        desc(Comments.comment_id)).limit(n).all()
    out = []
    for r in res:
        href, sub = '/case?cid=%d' % r.case_id, ''
        for i, (_, _, page, label) in enumerate(_COMMENT_PARENTS):
            parent = getattr(r, 'p%d' % i)
            if parent is not None:
                href, sub = _case_link(page, r.case_id, parent), label
                break
        out.append(_row(r.comment_id, _excerpt(r.comment_text, term), sub, r.case_id, r.name, href))
    return out


QUERIES = {'cases': _cases, 'ioc': _iocs, 'assets': _assets, 'events': _events, 'tasks': _tasks, 'notes': _notes,
           'evidence': _evidence, 'comments': _comments}


def quick_search(term, user_id, case_ids, per_kind=QUICK_PER_KIND):
    """[{kind, label, rows, more, failed}] for every kind, in KINDS order. Reads only; the request's transaction is
    rolled back at the end (it carries the statement timeout)."""
    like = '%' + _like(term) + '%'
    cond = search_condition(user_id, case_ids)
    out = []
    try:
        db.session.execute(sa_text('SET LOCAL statement_timeout = %d' % QUICK_TIMEOUT_MS))
        for kind in KINDS:
            entry = {'kind': kind, 'label': LABELS[kind], 'rows': [], 'more': False, 'failed': False}
            try:
                with db.session.begin_nested():
                    found = QUERIES[kind](like, term, cond, per_kind + 1)
                entry['rows'], entry['more'] = found[:per_kind], len(found) > per_kind
            except DBAPIError as e:
                # a kind over its time (or refused) is named; the other kinds still answer
                log.warning('Quick search: the %s kind failed (%s)', kind, type(getattr(e, 'orig', e)).__name__)
                entry['failed'] = True
            out.append(entry)
    finally:
        db.session.rollback()
    return out
