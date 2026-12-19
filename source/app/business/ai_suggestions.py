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

"""AI suggestions as analysts see them (iris-ng 2026-12-16): who sees which, accepting, dismissing, answering.

**Who sees one.** Somebody who can open its case (read or full access) or its alert (*Alerts read* and the alert's
customer) and every object it cites (`refs`: a case, an asset or an IOC through its case, a war room by its members
and readers); a server administrator sees every one. A ref that is gone, or that the viewer cannot open, hides the
suggestion. A test run's suggestions (a dry run's) are seen only by somebody who builds workflows, may open the
workflow (`ai_workflow_access`: its owner, shared with every builder or with one of their groups; a server
administrator every one - since 2026-12-19) and can open what they are about: with the run (`ai_workflows.run_detail`)
and in the list's dry runs (`status` `test` / `review`); they are never accepted, and their questions are answered by
them. The same rule names the workflows of the Suggestions page's filter and says whether a row's "Why?" link (its run,
`run_open`) leads anywhere; an open suggestion's workflow name stays on its row for whoever sees the row.

**Accepting.** In the analyst's own request: the edits checked as the node's values were (`suggest.clean_args`), an id
only one the suggestion cites, the row claimed with one UPDATE (`open` -> `accepted`), then each action in order as the
analyst (`ai_suggestion_actions`). The first that fails stops the rest: the suggestion is `failed`, and each action's
result says done / failed / not run. The analyst may leave actions of a bundle out (`skip`, at least one runs): each is
`skipped`.
"""

from flask_login import current_user
from sqlalchemy import or_
from sqlalchemy import select
from sqlalchemy import text as sa_text

from app import app
from app import db
from app.business import ai_suggestion_actions as sa
from app.iris_engine.ai_workflows import engine
from app.iris_engine.ai_workflows import suggest as sg
from app.iris_engine.webhooks import listener
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.access_control.utils import ac_flag_match_mask
from app.models import ai_workflow_vocab as aw
from app.models.authorization import Permissions
from app.models.models import AiSuggestion
from app.models.models import AiWorkflow

log = app.logger

PAGE_MAX = 100
SCAN_MAX = 2000                     # rows read for one page of a list filtered by who sees them
# A list's `status`: one of these names, or several separated by commas (the rows of any). `test` = a dry run's, for
# somebody who builds workflows; `review` = what is left to look at: the open ones and, for them, the dry runs'.
_STATUS_GROUPS = dict({'open': ('open',), 'decided': aw.DECIDED_STATUSES,
                       'all': tuple(s for s in aw.SUGGESTION_STATUSES if s != 'test'), 'review': ('open', 'test')},
                      **{s: (s,) for s in aw.SUGGESTION_STATUSES if s != 'open'})


_UNREAD = object()                  # a Viewer's workflow ids before they are read


class SuggestionError(Exception):
    def __init__(self, message, status=400, field=None):
        super().__init__(message)
        self.message, self.status, self.field = message, status, field


def _iso(value):
    return value.replace(microsecond=0).isoformat() + 'Z' if value is not None else None


# ------------------------------------------------------------------------------ who sees what

class Viewer:
    """The person asking, in their own request (the session's permissions), with what they can open cached.

    `permissions` = another user's permission mask (`of_user()`): who is told of a suggestion is asked the same
    questions without a session of their own."""

    def __init__(self, user_id, permissions=None):
        self.user_id = user_id

        def has(p):
            if permissions is None:
                return ac_current_user_has_permission(p)
            return ac_flag_match_mask(permissions, p.value)
        self.admin = has(Permissions.server_administrator)
        self.alerts_read = has(Permissions.alerts_read)
        self.read_all_rooms = has(Permissions.war_rooms_read_all)
        self.manager = self.admin or has(Permissions.ai_workflows_manage)
        self._cache = {}
        self._workflows = _UNREAD

    def workflow_ids(self):
        """The ids of the workflows the viewer may open (the workflows page's rule); None = every one (a server
        administrator); an empty set for somebody who does not build workflows. Read once per viewer."""
        if not self.manager:
            return set()
        if self._workflows is _UNREAD:
            from app.business import ai_workflow_access
            self._workflows = ai_workflow_access.visible_ids(self.user_id, self.admin)
        return self._workflows

    def sees_workflow(self, workflow_id):
        """The viewer may open this workflow (and so its runs); a deleted one (None) only a server administrator."""
        ids = self.workflow_ids()
        return ids is None or (workflow_id is not None and workflow_id in ids)

    @classmethod
    def of_user(cls, user_id):
        """Another user's viewer, from their groups' permissions; None for a user who is gone or switched off."""
        from app.iris_engine.access_control.utils import ac_get_effective_permissions_of_user
        from app.models.authorization import User
        user = db.session.get(User, user_id) if isinstance(user_id, int) else None
        if user is None or not user.active:
            return None
        return cls(user.id, ac_get_effective_permissions_of_user(user))

    def can_open(self, ref_type, ref_id):
        key = (ref_type, ref_id)
        if key not in self._cache:
            self._cache[key] = self._opens(ref_type, ref_id)
        return self._cache[key]

    def _opens(self, ref_type, ref_id):
        from app.iris_engine.access_control.utils import ac_fast_check_user_has_case_access
        from app.models.authorization import CaseAccessLevel
        from app.models.authorization import UserClient
        row = sg.ref_row(ref_type, ref_id) if isinstance(ref_id, int) else None
        if row is None:
            return False
        if self.admin:
            return True
        if ref_type == 'case':
            return ac_fast_check_user_has_case_access(
                self.user_id, ref_id, [CaseAccessLevel.read_only, CaseAccessLevel.full_access]) is not None
        if ref_type == 'alert':
            return self.alerts_read and db.session.query(UserClient.id).filter(
                UserClient.user_id == self.user_id, UserClient.client_id == row.alert_customer_id).first() is not None
        if ref_type in ('asset', 'ioc'):
            return row.case_id is not None and self.can_open('case', row.case_id)
        if ref_type == 'war_room':
            from app.business.war_rooms import effective_user_role
            return self.read_all_rooms or effective_user_role(ref_id, self.user_id) is not None
        return False

    def sees(self, s):
        if s.status == 'test':
            return False
        return self._sees_objects(s)

    def sees_test(self, s):
        """A dry run's suggestion: somebody who builds workflows, may open its workflow, and can open what it is about
        and cites."""
        return s.status == 'test' and self.manager and self.sees_workflow(s.workflow_id) and self._sees_objects(s)

    def _sees_objects(self, s):
        entity_type, entity_id = entity_of(s)
        if not self.can_open(entity_type, entity_id):
            return False
        return all(isinstance(r, dict) and self.can_open(r.get('type'), r.get('id')) for r in (s.refs or []))


def entity_of(s):
    return ('case', s.case_id) if s.case_id is not None else ('alert', s.alert_id)


# ------------------------------------------------------------------------------ rows

def _names(rows):
    """The names a page of rows shows: workflows, who decided, and the cases and alerts (each row is one the viewer
    sees, so its case's or alert's name is theirs to read)."""
    from app.models.alerts import Alert
    from app.models.authorization import User
    from app.models.cases import Cases
    workflows = {w_id for w_id in (r.workflow_id for r in rows) if w_id is not None}
    users = {u for u in (r.decided_by_id for r in rows) if u is not None}
    cases = {r.case_id for r in rows if r.case_id is not None}
    alerts = {r.alert_id for r in rows if r.alert_id is not None}
    wf = dict(db.session.execute(select(AiWorkflow.id, AiWorkflow.name).where(AiWorkflow.id.in_(workflows))).all()) \
        if workflows else {}
    us = dict(db.session.execute(select(User.id, User.name).where(User.id.in_(users))).all()) if users else {}
    entities = {}
    if cases:
        entities.update((('case', i), n) for i, n in db.session.execute(
            select(Cases.case_id, Cases.name).where(Cases.case_id.in_(cases))).all())
    if alerts:
        entities.update((('alert', i), n) for i, n in db.session.execute(
            select(Alert.alert_id, Alert.alert_title).where(Alert.alert_id.in_(alerts))).all())
    return wf, us, entities


def row(s, names=None, viewer=None):
    """A suggestion as the API answers it. `run_open`: the viewer may open the run that made it (they build workflows
    and may open its workflow) - the "Why?" link; false when no viewer is given."""
    wf, us, entities = names if names is not None else _names([s])
    entity_type, entity_id = entity_of(s)
    actions = []
    for a in s.actions or []:
        spec = aw.ACTION_BY_NAME.get(a.get('type'))
        actions.append({'type': a.get('type'), 'label': spec.label if spec else a.get('type'),
                        'args': a.get('args') or {},
                        'fields': [{'name': f.name, 'label': f.label, 'kind': f.kind, 'required': f.required}
                                   for f in spec.args] if spec else []})
    return {
        'id': s.id, 'kind': s.kind, 'status': s.status, 'entity_type': entity_type, 'entity_id': entity_id,
        'entity_name': entities.get((entity_type, entity_id)),
        'workflow_id': s.workflow_id, 'workflow_name': wf.get(s.workflow_id), 'run_id': s.run_id,
        'run_open': bool(viewer is not None and s.run_id is not None and viewer.sees_workflow(s.workflow_id)),
        'node_id': s.node_id, 'title': s.title, 'rationale': s.rationale, 'confidence': s.confidence,
        'severity': s.severity, 'actions': actions, 'refs': s.refs or [], 'form': s.form, 'answer': s.answer,
        'results': s.results, 'dismiss_reason': s.dismiss_reason, 'decided_by_id': s.decided_by_id,
        'decided_by_name': us.get(s.decided_by_id), 'decided_at': _iso(s.decided_at),
        'expires_at': _iso(s.expires_at), 'created_at': _iso(s.created_at),
    }


def _entity_args(entity_type, entity_id):
    if entity_type is None and entity_id is None:
        return None, None
    if entity_type not in aw.ENTITY_TYPES:
        raise SuggestionError('entity_type is case or alert.', field='entity_type')
    if not isinstance(entity_id, int) or isinstance(entity_id, bool) or not 0 < entity_id < 2 ** 62:
        raise SuggestionError('entity_id is a case or alert number.', field='entity_id')
    return entity_type, entity_id


def _statuses(viewer, status):
    """The statuses a list's `status` names, as the viewer may read them (a dry run's only for a manager)."""
    if not isinstance(status, str) or not status or len(status) > 200:
        raise SuggestionError('Unknown status.', field='status')
    out = set()
    for name in status.split(','):
        group = _STATUS_GROUPS.get(name.strip())
        if group is None:
            raise SuggestionError('Unknown status.', field='status')
        if name.strip() == 'test' and not viewer.manager:
            raise SuggestionError('Dry runs are for those who build AI workflows.', 403, field='status')
        out.update(group)
    if not viewer.manager:
        out.discard('test')
    return out


def _mine(user_id):
    """The viewer's own cases and alerts: a case they own or are on the team of, an alert they own."""
    from app.models.alerts import Alert
    from app.models.authorization import CaseAnalystLink
    from app.models.cases import Cases
    return or_(AiSuggestion.case_id.in_(select(Cases.case_id).where(Cases.owner_id == user_id)),
               AiSuggestion.case_id.in_(select(CaseAnalystLink.case_id).where(CaseAnalystLink.user_id == user_id)),
               AiSuggestion.alert_id.in_(select(Alert.alert_id).where(Alert.alert_owner_id == user_id)))


def list_rows(viewer, entity_type=None, entity_id=None, status='open', kind=None, before=None, limit=50,
              about=None, workflow_id=None, severity=None, mine=False):
    """The suggestions the viewer sees, newest first: on one case or alert, or everywhere (`entity_type` None) -
    narrowed to cases or alerts (`about`), one workflow, one severity, or the viewer's own cases and alerts (`mine`)."""
    entity_type, entity_id = _entity_args(entity_type, entity_id)
    statuses = _statuses(viewer, status)
    if kind is not None and kind not in aw.SUGGESTION_KINDS:
        raise SuggestionError('kind is action or question.', field='kind')
    if about is not None and about not in aw.ENTITY_TYPES:
        raise SuggestionError('about is case or alert.', field='about')
    if severity is not None and severity not in aw.SUGGESTION_SEVERITIES:
        raise SuggestionError('Unknown severity.', field='severity')
    if workflow_id is not None and (not isinstance(workflow_id, int) or isinstance(workflow_id, bool)):
        raise SuggestionError('workflow_id is a workflow number.', field='workflow_id')
    q = select(AiSuggestion).where(AiSuggestion.status.in_(sorted(statuses)))
    if entity_type is not None:
        if not viewer.can_open(entity_type, entity_id):
            raise SuggestionError('No such %s.' % entity_type, 404)
        q = q.where((AiSuggestion.case_id if entity_type == 'case' else AiSuggestion.alert_id) == entity_id)
    if about is not None:
        q = q.where((AiSuggestion.case_id if about == 'case' else AiSuggestion.alert_id).isnot(None))
    if kind is not None:
        q = q.where(AiSuggestion.kind == kind)
    if workflow_id is not None:
        q = q.where(AiSuggestion.workflow_id == workflow_id)
    if severity is not None:
        q = q.where(AiSuggestion.severity == severity)
    if mine:
        q = q.where(_mine(viewer.user_id))
    limit = max(1, min(limit or 50, PAGE_MAX))
    # Read on past a full page until one more visible row shows there is a next page (it starts after the page's
    # last row), the rows run out (no next page), or SCAN_MAX rows were read (the next page starts after the last
    # row read: those before it were looked at, whoever sees them).
    out, scanned, cursor, more, exhausted = [], 0, before, False, False
    while not more and scanned < SCAN_MAX:
        page = q if cursor is None else q.where(AiSuggestion.id < cursor)
        rows = db.session.scalars(page.order_by(AiSuggestion.id.desc()).limit(200)).all()
        read = 0
        for s in rows:
            if scanned >= SCAN_MAX:
                break
            scanned += 1
            read += 1
            cursor = s.id
            if (viewer.sees_test(s) if s.status == 'test' else viewer.sees(s)):
                if len(out) == limit:
                    more = True
                    break
                out.append(s)
        if not more and read == len(rows) and len(rows) < 200:
            exhausted = True
            break
    if more:
        next_before = out[-1].id
    elif not exhausted and scanned >= SCAN_MAX:
        next_before = cursor
    else:
        next_before = None
    names = _names(out)
    return {'suggestions': [row(s, names, viewer) for s in out], 'next_before': next_before, 'manager': viewer.manager}


def workflow_names(viewer):
    """The Suggestions page's workflow filter, for somebody who builds workflows: the workflows they may open, by
    name (everybody also reads the names off the suggestions they see)."""
    ids = viewer.workflow_ids()
    if ids is not None and not ids:
        return []
    q = select(AiWorkflow.id, AiWorkflow.name)
    if ids is not None:
        q = q.where(AiWorkflow.id.in_(sorted(ids)))
    return [{'id': i, 'name': n} for i, n in db.session.execute(q.order_by(AiWorkflow.name, AiWorkflow.id)).all()]


def count_open(viewer, entity_type, entity_id):
    """Open suggestions and questions on this case or alert that the viewer sees."""
    entity_type, entity_id = _entity_args(entity_type, entity_id)
    if entity_type is None:
        raise SuggestionError('entity_type and entity_id are needed.', field='entity_type')
    if not viewer.can_open(entity_type, entity_id):
        raise SuggestionError('No such %s.' % entity_type, 404)
    column = AiSuggestion.case_id if entity_type == 'case' else AiSuggestion.alert_id
    rows = db.session.scalars(select(AiSuggestion).where(column == entity_id, AiSuggestion.status == 'open')
                              .order_by(AiSuggestion.id.desc()).limit(500)).all()
    seen = [s for s in rows if viewer.sees(s)]
    return {'open': len(seen), 'actions': sum(1 for s in seen if s.kind == 'action'),
            'questions': sum(1 for s in seen if s.kind == 'question'), 'workflows_active': workflows_active()}


def workflows_active():
    """AI workflows are in use: switched on, with at least one workflow on (a panel then offers Run workflow and its
    history even while nothing is open)."""
    if not engine.switched_on():
        return False
    return db.session.execute(select(AiWorkflow.id).where(AiWorkflow.is_enabled.is_(True)).limit(1)).first() \
        is not None


def _get(viewer, suggestion_id, test_ok=False):
    s = db.session.get(AiSuggestion, suggestion_id)
    if s is None:
        raise SuggestionError('No such suggestion.', 404)
    if s.status == 'test':
        if test_ok and viewer.sees_test(s):
            return s
        raise SuggestionError('No such suggestion.', 404)
    if not viewer.sees(s):
        raise SuggestionError('No such suggestion.', 404)
    return s


def detail(viewer, suggestion_id):
    """One suggestion; a dry run's too, for somebody who builds workflows (the Suggestions page's Dry runs)."""
    return row(_get(viewer, suggestion_id, test_ok=True), viewer=viewer)


# ------------------------------------------------------------------------------ deciding

def _workflow_name(s):
    name = db.session.scalar(select(AiWorkflow.name).where(AiWorkflow.id == s.workflow_id)) \
        if s.workflow_id is not None else None
    return name or 'a deleted workflow'


def _record(s, text, tail=''):
    """The activity line and the history entry of the case or alert: what was decided, from which workflow (`tail`:
    how much of it was done)."""
    from app.iris_engine.utils.tracker import track_activity
    from app.models.alerts import Alert
    from app.models.cases import Cases
    from app.util import add_obj_history_entry
    message = '%s "%s" from workflow "%s"' % (text, s.title, _workflow_name(s))
    try:
        if s.case_id is not None:
            track_activity(message + tail, caseid=s.case_id)
            target = db.session.get(Cases, s.case_id)
        else:
            track_activity(message + ' on alert #%d' % s.alert_id + tail, ctx_less=True)
            target = db.session.get(Alert, s.alert_id)
        message += tail
        if target is not None:
            add_obj_history_entry(target, message)
        db.session.commit()
    except Exception:  # noqa: BLE001 - the decision is made; a lost record line must not undo it
        db.session.rollback()
        log.exception(f'ai suggestions: could not record the decision on suggestion {s.id}')


def planned_actions(s, edits, skip=frozenset()):
    """The actions to run: the suggestion's, with an analyst's edits (a list as long as the actions, each None or an
    object of the arguments to change) checked again - an action left out (`skip`) is not. Raises SuggestionError
    naming the action."""
    actions = [{'type': a['type'], 'args': dict(a.get('args') or {})} for a in s.actions or []]
    if edits is None:
        return actions
    if not isinstance(edits, list) or len(edits) != len(actions):
        raise SuggestionError('edits is a list with one entry (null or the arguments) per action.', field='edits')
    entity_type, entity_id = entity_of(s)
    cited = {(r.get('type'), r.get('id')) for r in s.refs or [] if isinstance(r, dict)}
    for i, (action, edit) in enumerate(zip(actions, edits)):
        if edit is None or i in skip:
            continue
        spec = aw.ACTION_BY_NAME.get(action['type'])
        if spec is None:
            raise SuggestionError('Action %d is not one IRIS knows.' % (i + 1), field='edits')
        if not isinstance(edit, dict):
            raise SuggestionError('Action %d: the edit is an object of arguments.' % (i + 1), field='edits')
        try:
            args = sg.clean_args(spec, dict(action['args'], **edit), edit=True)
            sg.check_known(spec, args, entity_type, entity_id)
        except sg.ArgError as e:
            raise SuggestionError('Action %d: %s' % (i + 1, e), field='edits') from e
        for arg in spec.args:
            value = args.get(arg.name)
            if arg.kind in aw.REF_ARG_KINDS and value is not None and (arg.kind, value) not in cited:
                raise SuggestionError('Action %d: %s #%d is not one this suggestion cites.'
                                      % (i + 1, arg.kind.replace('_', ' '), value), field='edits')
        action['args'] = args
    return actions


def _skipped(body, count):
    """The actions an analyst left out: `skip`, a list of their places (0 = the first); at least one is left to run."""
    skip = body.get('skip')
    if skip is None:
        return frozenset()
    if not isinstance(skip, list) or not all(isinstance(i, int) and not isinstance(i, bool) for i in skip):
        raise SuggestionError('skip is a list of action places (0 = the first).', field='skip')
    if any(not 0 <= i < count for i in skip) or len(set(skip)) != len(skip):
        raise SuggestionError('skip names each action once, by its place (0 to %d).' % (count - 1), field='skip')
    if len(skip) >= count:
        raise SuggestionError('Leave at least one action to run; to run none, dismiss the suggestion.', field='skip')
    return frozenset(skip)


def _claim(suggestion_id, new_status, user_id, reason=None):
    claimed = db.session.execute(sa_text(
        "UPDATE ai_suggestion SET status = :status, decided_by_id = :uid, decided_at = :now, dismiss_reason = :reason "
        "WHERE id = :id AND status = 'open' RETURNING id"),
        {'status': new_status, 'uid': user_id, 'now': engine.utcnow(), 'reason': reason, 'id': suggestion_id}).scalar()
    db.session.commit()
    return claimed is not None


def accept(viewer, suggestion_id, body):
    s = _get(viewer, suggestion_id)
    if s.kind != 'action':
        raise SuggestionError('A question is answered, not accepted.')
    if s.status != 'open':
        raise SuggestionError('This suggestion was decided already (%s).' % s.status, 409)
    body = body or {}
    skip = _skipped(body, len(s.actions or []))
    actions = planned_actions(s, body.get('edits'), skip)
    entity_type, entity_id = entity_of(s)
    if not _claim(s.id, 'accepted', current_user.id):
        raise SuggestionError('This suggestion was decided already.', 409)
    results, failed = [], False
    for i, action in enumerate(actions):
        result = {'type': action['type'], 'args': action['args'], 'status': 'not_run', 'message': None,
                  'object': None}
        if i in skip:
            result['status'] = 'skipped'
        elif not failed:
            try:
                obj, message = sa.run_action(action['type'], action['args'], entity_type, entity_id)
                db.session.commit()
                result.update(status='done', message=message, object=obj)
            except Exception as e:  # noqa: BLE001 - one action's failure stops the bundle, never the request
                db.session.rollback()
                if not isinstance(e, sa.ActionRefused):
                    log.warning(f'ai suggestions: action {action["type"]} of suggestion {suggestion_id} failed: '
                                f'{e.__class__.__name__}')
                result.update(status='failed', message=sa.failure_text(e))
                failed = True
        results.append(result)
    s = db.session.get(AiSuggestion, suggestion_id)
    s.status = 'failed' if failed else 'accepted'
    s.results = results
    listener.suggestion_decided(s, accepted=True)
    db.session.commit()
    done = sum(1 for r in results if r['status'] == 'done')
    tail = ' (%d of %d actions done%s)' % (done, len(results), ', %d skipped' % len(skip) if skip else '') \
        if failed or skip else ''
    _record(s, 'accepted AI suggestion', tail)
    return row(s, viewer=viewer)


def dismiss(viewer, suggestion_id, body):
    s = _get(viewer, suggestion_id)
    if s.kind != 'action':
        raise SuggestionError('A question is answered, not dismissed: it expires when nobody answers it.')
    reason = (body or {}).get('reason')
    if reason is not None and not isinstance(reason, str):
        raise SuggestionError('reason is text.', field='reason')
    reason = ' '.join((reason or '').split()) or None
    if reason is not None and len(reason) > aw.DISMISS_REASON_MAX:
        raise SuggestionError('reason is %d characters at most.' % aw.DISMISS_REASON_MAX, field='reason')
    if s.status != 'open' or not _claim(s.id, 'dismissed', current_user.id, reason):
        raise SuggestionError('This suggestion was decided already.', 409)
    s = db.session.get(AiSuggestion, suggestion_id)
    db.session.refresh(s)
    listener.suggestion_decided(s, accepted=False)
    db.session.commit()
    _record(s, 'dismissed AI suggestion')
    return row(s, viewer=viewer)


def answer(viewer, suggestion_id, body):
    s = _get(viewer, suggestion_id, test_ok=True)
    if s.kind != 'question':
        raise SuggestionError('Only a question is answered.')
    if s.decided_at is not None or s.status not in ('open', 'test'):
        raise SuggestionError('This question was answered or expired already.', 409)
    try:
        values = sg.check_answer(s.form, (body or {}).get('answer'))
    except sg.ArgError as e:
        raise SuggestionError(str(e), field='answer') from e
    test = s.status == 'test'
    status = engine.settle_question(s.id, values, current_user)
    if status is None:
        raise SuggestionError('This question was answered or expired already.', 409)
    if status == engine.NO_LONGER_WAITING:
        raise SuggestionError('The run no longer waits for this answer.', 409)
    s = db.session.get(AiSuggestion, suggestion_id)
    db.session.refresh(s)
    if not test:
        _record(s, 'answered AI question')
    return row(s, viewer=viewer)
