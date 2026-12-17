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

"""Who is told of what an AI workflow leaves for analysts (iris-ng 2026-12-16).

A Suggest or Ask node names who is told (`notify`: the owner, the owner and the assigned analysts, or nobody). The
engine calls `suggestion_made()` after the commit that wrote the suggestion or question, never for a test run. The
people are found by the server, then kept only when they may see it: a suggestion is shown to a person who can open
its case or alert and everything it cites (`ai_suggestions.Viewer`), and a notification about one they could not see
would tell them it exists. Nothing here raises: a suggestion stays made whoever is told.

The Notify node (`run_notify`) sends a message of its own about the run's case or alert, to the people it names who
can open it. It runs inside the node: a worker that stops while it runs does not send it again (the engine fails the
run instead).
"""

from sqlalchemy import select

from app import app
from app import db
from app.models import ai_workflow_vocab as aw
from app.models.models import AiSuggestion

log = app.logger

_TEXT_MAX = 300


def _clip(text, limit=_TEXT_MAX):
    text = ' '.join(str(text or '').split())
    return text if len(text) <= limit else text[:limit - 1] + '…'


def people(s, who):
    """The user ids `who` names for this suggestion, before anyone's access is asked."""
    if s.case_id is not None:
        return people_of('case', s.case_id, who)
    return people_of('alert', s.alert_id, who)


def people_of(entity_type, entity_id, who):
    """The user ids `who` names for a case or an alert, before anyone's access is asked."""
    from app.models.alerts import Alert
    from app.models.authorization import CaseAnalystLink
    from app.models.cases import Cases
    if who not in ('owner', 'assignees'):
        return []
    if entity_type == 'case':
        owner = db.session.scalar(select(Cases.owner_id).where(Cases.case_id == entity_id))
        out = [owner] if owner is not None else []
        if who == 'assignees':
            out += db.session.scalars(select(CaseAnalystLink.user_id).where(CaseAnalystLink.case_id == entity_id)
                                      .order_by(CaseAnalystLink.user_id)).all()
    else:
        owner = db.session.scalar(select(Alert.alert_owner_id).where(Alert.alert_id == entity_id))
        out = [owner] if owner is not None else []
    seen = []
    for uid in out:
        if uid not in seen:
            seen.append(uid)
    return seen


def recipients(s, who):
    """The people of `people()` who would see the suggestion themselves."""
    from app.business.ai_suggestions import Viewer
    out = []
    for uid in people(s, who):
        viewer = Viewer.of_user(uid)
        if viewer is not None and viewer.sees(s):
            out.append(uid)
    return out


def message(s, workflow_name):
    """(title, body) of the notification."""
    what = 'AI question' if s.kind == 'question' else 'AI suggestion'
    where = 'case #%s' % s.case_id if s.case_id is not None else 'alert #%s' % s.alert_id
    title = _clip('%s on %s: %s' % (what, where, s.title), 400)
    body = _clip(s.rationale) if s.rationale else None
    origin = 'From the workflow "%s".' % _clip(workflow_name, 128) if workflow_name else None
    body = ' '.join(t for t in (body, origin) if t) or None
    return title, body


def suggestion_made(suggestion_id, who):
    """Tell the people `who` names of a suggestion or question that is open now. Returns how many were told."""
    try:
        if who not in aw.NOTIFY_NAMES or who == 'nobody':
            return 0
        s = db.session.get(AiSuggestion, suggestion_id)
        if s is None or s.status != 'open':
            return 0
        user_ids = recipients(s, who)
        if not user_ids:
            return 0
        from app.business.notifications import notify
        from app.iris_engine.webhooks.objects import suggestion_path
        from app.models.models import AiWorkflow
        workflow = db.session.get(AiWorkflow, s.workflow_id) if s.workflow_id is not None else None
        title, body = message(s, workflow.name if workflow is not None else None)
        return notify('ai_suggestion', user_ids, title, body=body, object_type='ai_suggestion', object_id=s.id,
                      case_id=s.case_id, url=suggestion_path(s))
    except Exception:  # noqa: BLE001 - the suggestion is made; who hears of it is extra
        db.session.rollback()
        log.exception(f'ai workflows: nobody could be told of suggestion {suggestion_id}')
        return 0


# ------------------------------------------------------------------------------ the Notify node

def told_of(entity_type, entity_id, who, user_ids):
    """(the people a Notify node tells, how many it named who could not open the case or alert)."""
    from app.business.ai_suggestions import Viewer
    named = people_of(entity_type, entity_id, who)
    for uid in user_ids or []:
        if uid not in named:
            named.append(uid)
    told, left_out = [], 0
    for uid in named:
        viewer = Viewer.of_user(uid)
        if viewer is not None and viewer.can_open(entity_type, entity_id):
            told.append(uid)
        else:
            left_out += 1
    return told, left_out


def run_notify(node, run, context):
    """A message about the run's case or alert to the people the node names who can open it. It changes no record. A
    test run tells nobody unless its dialog allowed it."""
    from app.iris_engine.ai_workflows import steps as st
    config = node['config']
    title = ' '.join(st.render(config.get('title'), context, 'title', limit=aw.VALUE_MAX).split())
    if not title:
        raise st.StepError('The title is empty once filled in.')
    title = _clip(title, aw.TITLE_MAX)
    body = st.render(config.get('body'), context, 'message', limit=aw.VALUE_MAX).strip()
    if len(body) > aw.MESSAGE_BODY_MAX:
        body = body[:aw.MESSAGE_BODY_MAX - 1] + '…'
    told, left_out = told_of(run.entity_type, run.entity_id, config.get('to'), config.get('users'))
    out = {'title': title, 'body': body or None, 'told': told, 'left_out': left_out}
    if run.is_test and (context.get('run') or {}).get('allow_notify') is not True:
        return 'next', dict(out, sent=False, test=True)
    if not told:
        return 'next', dict(out, sent=False)
    from app.business.notifications import notify
    from app.models.models import AiWorkflow
    workflow = db.session.get(AiWorkflow, run.workflow_id)
    origin = 'From the AI workflow "%s".' % _clip(workflow.name, 128) if workflow is not None else None
    entity = context.get('entity') or {}
    written = notify(aw.NOTIFY_EVENT, told, title, body='\n\n'.join(t for t in (body, origin) if t) or None,
                     object_type=run.entity_type, object_id=run.entity_id,
                     case_id=run.entity_id if run.entity_type == 'case' else None, url=entity.get('path'),
                     keep_actor=True)
    return 'next', dict(out, sent=True, written=written)
