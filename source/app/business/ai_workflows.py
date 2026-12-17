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

"""AI workflows: what a workflow builder saves and what anybody may start (iris-ng 2026-12-16).

The running side is `iris_engine/ai_workflows/`. Here: the rules a saved workflow obeys (its graph checked by
`graph.check`, errors refuse a save, an incomplete graph cannot be switched on), its versions, its runs as the API
shows them, and starting one by hand or as a test.

Access: building workflows and reading runs needs *AI workflows manage* (or server administrator; the routes check).
A run reads its case or alert with the server's access, so the steps of a run on a case or an alert the viewer cannot
open are not shown: the run's row, without what its nodes read and said. Starting a run by hand needs read access to
the case (or, for an alert, *Alerts read* and its customer) - checked here, in the person's own request.
"""

import datetime

from sqlalchemy import delete
from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy import text as sa_text
from sqlalchemy.exc import IntegrityError

from app import db
from app.iris_engine.ai_workflows import engine
from app.iris_engine.ai_workflows import graph as gr
from app.iris_engine.ai_workflows import triggers
from app.models import ai_workflow_vocab as aw
from app.models import webhook_vocab as wv
from app.models.alerts import Alert
from app.models.cases import Cases
from app.models.models import AiSuggestion
from app.models.models import AiWorkflow
from app.models.models import AiWorkflowRun
from app.models.models import AiWorkflowRunStep
from app.models.models import AiWorkflowVersion

PAGE_MAX = 100
TARGETS_MAX = 20                          # a test run's picker
TARGETS_SCANNED = 600


class WorkflowError(Exception):
    """Told to the workflow's builder. `field` names the part of the editor it is about; `problems` = the graph's."""

    def __init__(self, message, status=400, field=None, problems=None):
        super().__init__(message)
        self.message, self.status, self.field, self.problems = message, status, field, problems


def _iso(value):
    """Stored datetimes are naive UTC: say so."""
    return value.replace(microsecond=0).isoformat() + 'Z' if value is not None else None


def _presets():
    from app.iris_engine.webhooks import presets
    return presets


def vocab():
    """What the editor offers and the limits it enforces."""
    return {
        'format': aw.FORMAT,
        'node_types': [{'name': n.name, 'label': n.label, 'ports': list(n.ports), 'executed': n.executed}
                       for n in aw.NODE_TYPES],
        'trigger_kinds': [{'key': k, 'label': label} for k, label in aw.TRIGGER_KINDS],
        'event_groups': [g for g in ({'key': key, 'label': label, 'events': [
            {'name': e.name, 'label': e.label} for e in wv.EVENTS
            if e.group == key and e.name not in wv.NOT_WORKFLOW_TRIGGERS]} for key, label in wv.GROUPS)
            if g['events']],
        'entity_types': list(aw.ENTITY_TYPES),
        'notify_choices': [{'key': k, 'label': label} for k, label in aw.NOTIFY_CHOICES],
        'notify_default': aw.NOTIFY_DEFAULT,
        'domains': {'case': [{'key': k, 'label': label} for k, label in aw.CASE_DOMAINS],
                    'alert': [{'key': k, 'label': label} for k, label in aw.ALERT_DOMAINS]},
        'field_types': [{'key': k, 'label': label} for k, label in aw.FIELD_TYPES],
        'var_types': [{'key': k, 'label': label} for k, label in aw.VAR_TYPES],
        'stop_outcomes': list(aw.STOP_OUTCOMES),
        'action_types': [{'name': a.name, 'label': a.label, 'entity': a.entity, 'args': [
            {'name': s.name, 'label': s.label, 'kind': s.kind, 'required': s.required} for s in a.args]}
            for a in aw.ACTION_TYPES],
        'arg_kinds': list(aw.ARG_KINDS), 'user_keywords': list(aw.USER_KEYWORDS),
        'one_arg_needed': list(aw.ONE_ARG_NEEDED),
        'form_field_types': [{'key': k, 'label': label} for k, label in aw.FORM_FIELD_TYPES],
        'suggestion_severities': list(aw.SUGGESTION_SEVERITIES),
        'suggestion_statuses': list(aw.SUGGESTION_STATUSES),
        'run_statuses': list(aw.RUN_STATUSES),
        'skip_reasons': [{'key': k, 'label': label} for k, label in aw.SKIP_REASONS],
        # what a condition names: the trigger's condition reads the event (as a webhook's does), a Condition node
        # or an "only when" the run (`nodes.<id>.output.<field>` and `vars.<name>` are added by the editor)
        'trigger_condition_fields': list(_presets().CONDITION_FIELDS),
        'context_fields': ['entity.type', 'entity.id', 'entity.name', 'trigger.event', 'trigger.object_type',
                           'trigger.case.name', 'trigger.customer.name', 'run.trigger', 'run.test', 'vars.', 'nodes.'],
        'limits': {
            'name': aw.NAME_MAX, 'description': aw.DESCRIPTION_MAX, 'label': aw.LABEL_MAX, 'node_id': aw.NODE_ID_MAX,
            'note': aw.NOTE_TEXT_MAX, 'workflows': aw.WORKFLOWS_MAX, 'nodes': aw.GRAPH_NODES_MAX,
            'edges': aw.GRAPH_EDGES_MAX, 'graph_bytes': aw.GRAPH_BYTES_MAX, 'versions_kept': aw.VERSIONS_KEPT,
            'fields': aw.FIELDS_MAX, 'field_description': aw.FIELD_DESCRIPTION_MAX, 'choices': aw.CHOICES_MAX,
            'choice': aw.CHOICE_MAX, 'instructions': aw.INSTRUCTIONS_MAX, 'vars': aw.VARS_MAX,
            'value_template': aw.VALUE_TEMPLATE_MAX,
            'ai_tokens': [aw.AI_TOKENS_MIN, aw.AI_TOKENS_DEFAULT, aw.AI_TOKENS_MAX],
            'runs_per_hour': [aw.RUNS_PER_HOUR_MIN, aw.RUNS_PER_HOUR_DEFAULT, aw.RUNS_PER_HOUR_MAX],
            'tokens_per_run': [aw.TOKENS_PER_RUN_MIN, aw.TOKENS_PER_RUN_DEFAULT, aw.TOKENS_PER_RUN_MAX],
            'dedup_minutes': [0, aw.DEDUP_MINUTES_DEFAULT, aw.DEDUP_MINUTES_MAX],
            'daily_tokens': [0, aw.DAILY_TOKENS_DEFAULT, aw.DAILY_TOKENS_MAX],
            'run_nodes': aw.RUN_NODES_MAX, 'run_ai_steps': aw.RUN_AI_STEPS_MAX,
            'run_work_seconds': aw.RUN_WORK_SECONDS_MAX, 'keep_run_days': aw.KEEP_RUN_DAYS,
            'title': aw.TITLE_MAX, 'rationale': aw.RATIONALE_MAX, 'actions': aw.ACTIONS_MAX,
            'run_suggestions': aw.RUN_SUGGESTIONS_MAX, 'dismiss_reason': aw.DISMISS_REASON_MAX,
            'dismissed_days': aw.DISMISSED_DAYS, 'arg_title': aw.ARG_TITLE_MAX, 'arg_text': aw.ARG_TEXT_MAX,
            'arg_long_text': aw.ARG_LONG_TEXT_MAX, 'arg_texts': aw.ARG_TEXTS_MAX, 'arg_text_item': aw.ARG_TEXT_ITEM_MAX,
            'form_fields': aw.FORM_FIELDS_MAX, 'form_label': aw.FORM_LABEL_MAX, 'answer_text': aw.ANSWER_TEXT_MAX,
            'question_hours': [aw.QUESTION_HOURS_MIN, aw.QUESTION_HOURS_DEFAULT, aw.QUESTION_HOURS_MAX],
        },
    }


# ------------------------------------------------------------------------------ settings (Server settings' part)

def settings():
    on = engine.switched_on()
    limit = engine.daily_limit()
    used = engine.tokens_today()
    return {'enabled': on, 'daily_tokens': limit, 'tokens_today': used}


def save_settings(body, user_id):
    from app.models.models import ServerSettings
    row = db.session.scalar(select(ServerSettings).order_by(ServerSettings.id).limit(1))
    if row is None:
        raise WorkflowError('The server settings are missing.', 500)
    if 'enabled' in body:
        if not isinstance(body['enabled'], bool):
            raise WorkflowError('"enabled" must be true or false.', field='enabled')
        row.ai_workflows_enabled = body['enabled']
    if 'daily_tokens' in body:
        value = body['daily_tokens']
        if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= aw.DAILY_TOKENS_MAX:
            raise WorkflowError('The daily token budget is a whole number from 0 to %d.' % aw.DAILY_TOKENS_MAX,
                                field='daily_tokens')
        row.ai_workflows_daily_tokens = value
    db.session.commit()
    return settings()


# ------------------------------------------------------------------------------ reading

def _stats(ids):
    """{workflow id: {runs_24h, failed_24h, last_run, suggestions_open}} in three queries."""
    if not ids:
        return {}
    since = engine.utcnow() - datetime.timedelta(hours=24)
    out = {i: {'runs_24h': 0, 'failed_24h': 0, 'last_run': None, 'suggestions_open': 0} for i in ids}
    for wf_id, n in db.session.execute(
            select(AiSuggestion.workflow_id, func.count()).where(AiSuggestion.workflow_id.in_(ids),
                                                                AiSuggestion.status == 'open')
            .group_by(AiSuggestion.workflow_id)):
        out[wf_id]['suggestions_open'] = n
    for wf_id, status, n in db.session.execute(
            select(AiWorkflowRun.workflow_id, AiWorkflowRun.status, func.count())
            .where(AiWorkflowRun.workflow_id.in_(ids), AiWorkflowRun.created_at >= since, AiWorkflowRun.is_test.is_(False))
            .group_by(AiWorkflowRun.workflow_id, AiWorkflowRun.status)):
        out[wf_id]['runs_24h'] += n
        if status == 'failed':
            out[wf_id]['failed_24h'] += n
    last = select(AiWorkflowRun.workflow_id, func.max(AiWorkflowRun.id).label('run_id')).where(
        AiWorkflowRun.workflow_id.in_(ids)).group_by(AiWorkflowRun.workflow_id).subquery()
    for run in db.session.scalars(select(AiWorkflowRun).join(last, AiWorkflowRun.id == last.c.run_id)):
        out[run.workflow_id]['last_run'] = {'id': run.id, 'status': run.status, 'trigger': run.trigger,
                                            'created_at': _iso(run.created_at), 'is_test': run.is_test}
    return out


def row(w, stats=None):
    stats = stats if stats is not None else _stats([w.id]).get(w.id, {})
    return {
        'id': w.id, 'name': w.name, 'description': w.description, 'is_enabled': w.is_enabled, 'version': w.version,
        'trigger_events': list(w.trigger_events or []), 'manual_enabled': w.manual_enabled,
        'runs_per_hour': w.runs_per_hour, 'tokens_per_run': w.tokens_per_run, 'dedup_minutes': w.dedup_minutes,
        'skip_while_active': w.skip_while_active, 'skip_counts': dict(w.skip_counts or {}),
        'last_skip_reason': w.last_skip_reason, 'last_skipped_at': _iso(w.last_skipped_at),
        'created_at': _iso(w.created_at), 'updated_at': _iso(w.updated_at),
        'runs_24h': stats.get('runs_24h', 0), 'failed_24h': stats.get('failed_24h', 0),
        'last_run': stats.get('last_run'), 'suggestions_open': stats.get('suggestions_open', 0),
    }


def list_rows():
    workflows = db.session.scalars(select(AiWorkflow).order_by(func.lower(AiWorkflow.name), AiWorkflow.id)).all()
    stats = _stats([w.id for w in workflows])
    return [row(w, stats.get(w.id)) for w in workflows]


def detail(w):
    out = row(w)
    graph, problems = gr.check(w.graph or {})
    out['graph'] = w.graph
    out['problems'] = problems
    return out


def get(workflow_id):
    w = db.session.get(AiWorkflow, workflow_id)
    if w is None:
        raise WorkflowError('No such workflow.', 404)
    return w


# ------------------------------------------------------------------------------ saving

def _text(body, key, limit, label, required=False):
    value = body.get(key)
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise WorkflowError('%s is required.' % label, field=key)
        return None
    if not isinstance(value, str):
        raise WorkflowError('%s must be text.' % label, field=key)
    value = value.strip()
    if len(value) > limit:
        raise WorkflowError('%s is longer than %d characters.' % (label, limit), field=key)
    return value


def _whole(body, key, low, high, default, label):
    value = body.get(key, default)
    if not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high:
        raise WorkflowError('%s is a whole number from %d to %d.' % (label, low, high), field=key)
    return value


def _flag(body, key, default, label):
    value = body.get(key, default)
    if not isinstance(value, bool):
        raise WorkflowError('%s must be true or false.' % label, field=key)
    return value


def clean(body, stored=None):
    """The workflow's settings and checked graph from a request body; raises WorkflowError. Returns (values,
    problems): a graph with errors is refused here, an incomplete one is kept."""
    if not isinstance(body, dict):
        raise WorkflowError('The body must be a JSON object.')
    keep = stored is not None

    def current(key):
        return getattr(stored, key) if keep else None

    values = {
        'name': _text(body, 'name', aw.NAME_MAX, 'The name', required=True) if 'name' in body or not keep
        else stored.name,
        'description': _text(body, 'description', aw.DESCRIPTION_MAX, 'The description') if 'description' in body
        else current('description'),
        'runs_per_hour': _whole(body, 'runs_per_hour', aw.RUNS_PER_HOUR_MIN, aw.RUNS_PER_HOUR_MAX,
                                current('runs_per_hour') or aw.RUNS_PER_HOUR_DEFAULT, 'Runs per hour'),
        'tokens_per_run': _whole(body, 'tokens_per_run', aw.TOKENS_PER_RUN_MIN, aw.TOKENS_PER_RUN_MAX,
                                 current('tokens_per_run') or aw.TOKENS_PER_RUN_DEFAULT, 'Tokens per run'),
        'dedup_minutes': _whole(body, 'dedup_minutes', 0, aw.DEDUP_MINUTES_MAX,
                                current('dedup_minutes') if keep else aw.DEDUP_MINUTES_DEFAULT, 'The dedup window'),
        'skip_while_active': _flag(body, 'skip_while_active', current('skip_while_active') if keep else True,
                                   '"Skip while a run is active"'),
    }
    if 'graph' in body or not keep:
        graph, problems = gr.check(body.get('graph') if 'graph' in body else {'nodes': [], 'edges': []})
        errors = gr.blocking(problems, 'error')
        if errors:
            raise WorkflowError('The workflow has %d error%s.' % (len(errors), '' if len(errors) == 1 else 's'),
                                field='graph', problems=problems)
        values['graph'] = graph
    else:
        values['graph'], problems = gr.check(stored.graph or {})
    events, condition, manual, _label = gr.trigger_of(values['graph'])
    values.update(trigger_events=events, trigger_condition=condition, manual_enabled=manual)
    return values, problems


def _can_run(problems):
    stop = gr.blocking(problems, 'incomplete')
    if stop:
        raise WorkflowError('Finish the workflow before switching it on: %s' % stop[0]['message'], field='graph',
                            problems=problems)


def _save():
    try:
        db.session.commit()
    except IntegrityError as e:
        db.session.rollback()
        if 'uq_ai_workflow_name' in str(e.orig):
            raise WorkflowError('Another workflow has this name.', 409, 'name') from e
        raise


def _name_taken(name, workflow_id=None):
    q = select(AiWorkflow.id).where(func.lower(AiWorkflow.name) == name.lower())
    if workflow_id is not None:
        q = q.where(AiWorkflow.id != workflow_id)
    return db.session.scalar(q.limit(1)) is not None


def _add_version(w, user_id):
    db.session.add(AiWorkflowVersion(workflow_id=w.id, version=w.version, name=w.name, description=w.description,
                                     graph=w.graph, saved_by_id=user_id))


def _prune_versions(w):
    """The newest VERSIONS_KEPT stay, and every version a run that has not ended still walks."""
    keep_from = db.session.scalar(select(AiWorkflowVersion.version).where(
        AiWorkflowVersion.workflow_id == w.id).order_by(AiWorkflowVersion.version.desc())
        .offset(aw.VERSIONS_KEPT - 1).limit(1))
    if keep_from is None:
        return 0
    in_use = select(AiWorkflowRun.version).where(AiWorkflowRun.workflow_id == w.id,
                                                 AiWorkflowRun.status.in_(aw.ACTIVE_RUN_STATUSES))
    return db.session.execute(delete(AiWorkflowVersion).where(
        AiWorkflowVersion.workflow_id == w.id, AiWorkflowVersion.version < keep_from,
        AiWorkflowVersion.version.not_in(in_use))).rowcount


def create(body, user_id):
    if db.session.scalar(select(func.count()).select_from(AiWorkflow)) >= aw.WORKFLOWS_MAX:
        raise WorkflowError('There are %d workflows already; delete one first.' % aw.WORKFLOWS_MAX, 409)
    values, problems = clean(body)
    if _name_taken(values['name']):
        raise WorkflowError('Another workflow has this name.', 409, 'name')
    on = _flag(body, 'is_enabled', False, '"On"')
    if on:
        _can_run(problems)
    w = AiWorkflow(**values, is_enabled=on, version=1, created_by_id=user_id)
    db.session.add(w)
    db.session.flush()
    _add_version(w, user_id)
    _save()
    return w, problems


def change(w, body, user_id):
    """A save from the editor. The graph, name or description changed = a new version."""
    before = (w.graph, w.name, w.description)
    values, problems = clean(body, stored=w)
    if values['name'].lower() != w.name.lower() and _name_taken(values['name'], w.id):
        raise WorkflowError('Another workflow has this name.', 409, 'name')
    on = _flag(body, 'is_enabled', w.is_enabled, '"On"')
    if on:
        _can_run(problems)
    for key, value in values.items():
        setattr(w, key, value)
    w.is_enabled = on
    if (w.graph, w.name, w.description) != before:
        w.version += 1
        _add_version(w, user_id)
        db.session.flush()
        _prune_versions(w)
    w.updated_at, w.updated_by_id = engine.utcnow(), user_id
    _save()
    return w, problems


def switch(w, on, user_id):
    if on:
        _graph, problems = gr.check(w.graph or {})
        _can_run(problems)
    w.is_enabled, w.updated_at, w.updated_by_id = on, engine.utcnow(), user_id
    _save()
    return w


def remove(w):
    """Its versions and runs go with it (ON DELETE CASCADE); a worker on one of its runs finds it gone. Its open
    suggestions stay (they no longer name it); its open questions expire; what its test runs left goes."""
    _expire_questions(engine.utcnow(), workflow_id=w.id)
    db.session.execute(delete(AiSuggestion).where(AiSuggestion.workflow_id == w.id, AiSuggestion.status == 'test'))
    db.session.delete(w)
    db.session.commit()


def _user_names(ids):
    """{user id: display name} of the ids given (None and unknown ids left out)."""
    from app.models.authorization import User
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    return dict(db.session.execute(select(User.id, User.name).where(User.id.in_(ids))).all())


def versions(w):
    rows = db.session.scalars(select(AiWorkflowVersion).where(AiWorkflowVersion.workflow_id == w.id)
                              .order_by(AiWorkflowVersion.version.desc())).all()
    names = _user_names(v.saved_by_id for v in rows)
    return [{'version': v.version, 'name': v.name, 'saved_at': _iso(v.saved_at), 'saved_by_id': v.saved_by_id,
             'saved_by': names.get(v.saved_by_id), 'current': v.version == w.version} for v in rows]


def version(w, number):
    v = db.session.scalar(select(AiWorkflowVersion).where(AiWorkflowVersion.workflow_id == w.id,
                                                          AiWorkflowVersion.version == number))
    if v is None:
        raise WorkflowError('No such version.', 404)
    return v


def version_detail(w, number):
    v = version(w, number)
    return {'version': v.version, 'name': v.name, 'description': v.description, 'graph': v.graph,
            'saved_at': _iso(v.saved_at), 'saved_by_id': v.saved_by_id,
            'saved_by': _user_names([v.saved_by_id]).get(v.saved_by_id), 'current': v.version == w.version}


def restore(w, number, user_id):
    """An older version's graph, name and description become a new version. The workflow keeps its switch unless the
    restored graph cannot run."""
    v = version(w, number)
    body = {'name': v.name, 'description': v.description, 'graph': v.graph,
            'is_enabled': w.is_enabled and not gr.blocking(gr.check(v.graph or {})[1], 'incomplete')}
    return change(w, body, user_id)


# ------------------------------------------------------------------------------ who may see a case or an alert

def can_open(entity_type, entity_id, user_id):
    """In a request: may this user read the case (read or full access), or the alert (Alerts read and its
    customer)? Uses the session's permissions, so only for the session's own user."""
    from app.datamgmt.manage.manage_access_control_db import user_has_client_access
    from app.iris_engine.access_control.utils import ac_current_user_has_permission
    from app.iris_engine.access_control.utils import ac_fast_check_user_has_case_access
    from app.models.authorization import CaseAccessLevel
    from app.models.authorization import Permissions

    if entity_type == 'case':
        if db.session.get(Cases, entity_id) is None:
            return False
        return ac_fast_check_user_has_case_access(
            user_id, entity_id, [CaseAccessLevel.read_only, CaseAccessLevel.full_access]) is not None
    if entity_type == 'alert':
        alert = db.session.get(Alert, entity_id)
        if alert is None or not ac_current_user_has_permission(Permissions.alerts_read):
            return False
        return user_has_client_access(user_id, alert.alert_customer_id)
    return False


def _entity(body):
    entity_type = body.get('entity_type')
    entity_id = body.get('entity_id')
    if entity_type not in aw.ENTITY_TYPES:
        raise WorkflowError('entity_type is case or alert.', field='entity_type')
    if not isinstance(entity_id, int) or isinstance(entity_id, bool) or not 0 < entity_id < 2 ** 62:
        raise WorkflowError('entity_id is a case or alert number.', field='entity_id')
    return entity_type, entity_id


_SKIPPED = {
    'dedup': 'It ran on this %s a moment ago (its dedup window).',
    'active_run': 'A run of it on this %s has not ended yet.',
    'hourly_cap': 'It reached its runs-per-hour limit.',
    'daily_budget': "The day's AI token budget of all workflows is used up.",
}


def _started(result, entity_type):
    if result:
        engine.wake([result.run_id])
        return result.run_id
    if result.reason == 'gone':
        raise WorkflowError('No such %s.' % entity_type, 404)
    if result.reason == 'off':
        raise WorkflowError('This workflow cannot be run now (it, or AI workflows, are switched off).', 409)
    raise WorkflowError((_SKIPPED.get(result.reason) or 'It cannot run now (%s).' % result.reason).replace(
        '%s', entity_type), 429 if result.reason in ('hourly_cap', 'daily_budget') else 409)


def manual_workflows(entity_type, entity_id, user_id):
    """What "Run workflow" offers on this case or alert: switched-on workflows that can be run by hand."""
    if not can_open(entity_type, entity_id, user_id):
        raise WorkflowError('No such %s.' % entity_type, 404)
    if not engine.switched_on():
        return []
    rows = db.session.scalars(select(AiWorkflow).where(AiWorkflow.is_enabled.is_(True),
                                                       AiWorkflow.manual_enabled.is_(True))
                              .order_by(func.lower(AiWorkflow.name))).all()
    out = []
    for w in rows:
        _events, _condition, _manual, label = gr.trigger_of(w.graph or {})
        out.append({'id': w.id, 'name': w.name, 'label': label or w.name, 'description': w.description})
    return out


def start_manual(workflow_id, body, user_id):
    """Somebody runs a workflow on a case or an alert they can open. Returns the run id."""
    entity_type, entity_id = _entity(body)
    if not can_open(entity_type, entity_id, user_id):
        raise WorkflowError('No such %s.' % entity_type, 404)
    w = db.session.get(AiWorkflow, workflow_id)
    if w is None or not w.is_enabled or not w.manual_enabled:
        raise WorkflowError('No such workflow.', 404)
    name = w.name
    run_id = _started(triggers.start_run(w.id, 'manual', entity_type, entity_id, user_id=user_id), entity_type)
    _record_manual(name, entity_type, entity_id)
    return run_id


def _record_manual(name, entity_type, entity_id):
    """The activity line of a run started by hand (on the case, or IRIS-wide for an alert)."""
    from app.iris_engine.utils.tracker import track_activity
    try:
        if entity_type == 'case':
            track_activity('ran AI workflow "%s" by hand' % name, caseid=entity_id)
        else:
            track_activity('ran AI workflow "%s" by hand on alert #%d' % (name, entity_id), ctx_less=True)
    except Exception:  # noqa: BLE001 - the run started; a lost line must not hide that
        db.session.rollback()


def menu_entries(menu, taken=()):
    """The switched-on workflows that run by hand, as entries of the item menus of cases and alerts, in the shape
    the menus know from the modules. `taken` = the entries already there: a menu finds an entry by its text."""
    out, texts = [], set(taken)
    if menu not in aw.ENTITY_TYPES:
        return out
    try:
        if not engine.switched_on():
            return out
        rows = db.session.scalars(select(AiWorkflow).where(AiWorkflow.is_enabled.is_(True),
                                                           AiWorkflow.manual_enabled.is_(True))
                                  .order_by(func.lower(AiWorkflow.name))).all()
    except Exception:  # noqa: BLE001 - the menu still opens with the modules' entries
        db.session.rollback()
        return out
    for w in rows:
        _events, _condition, _manual, label = gr.trigger_of(w.graph or {})
        text = label or w.name
        if text in texts:
            text = '%s (%s)' % (text, w.name)
        texts.add(text)
        out.append({'manual_hook_ui_name': text, 'hook_name': 'on_manual_trigger_%s' % menu,
                    'module_name': '%s%d' % (aw.MENU_MODULE_PREFIX, w.id)})
    return out


def run_from_menu(module_name, menu, objects, user_id):
    """An entry of `menu_entries()` was clicked on these cases or alerts: one run each, every one checked as Run
    workflow checks it. Returns (the workflow's name, the runs started, what was refused)."""
    number = module_name[len(aw.MENU_MODULE_PREFIX):]
    w = db.session.get(AiWorkflow, int(number)) if number.isdecimal() and len(number) < 19 else None
    if w is None or not w.is_enabled or not w.manual_enabled or menu not in aw.ENTITY_TYPES:
        raise WorkflowError('This workflow is not in this menu any more. Reload the page.', 404)
    if len(objects) > aw.MENU_RUNS_MAX:
        raise WorkflowError('At most %d at once.' % aw.MENU_RUNS_MAX)
    name, workflow_id, started, refused = w.name, w.id, [], []
    for obj in objects:
        entity_id = obj.case_id if menu == 'case' else obj.alert_id
        try:
            started.append(start_manual(workflow_id, {'entity_type': menu, 'entity_id': entity_id}, user_id))
        except WorkflowError as e:
            refused.append('%s #%s: %s' % (menu.capitalize(), entity_id, e.message))
    return name, started, refused


def _like(text):
    return '%' + text.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'


def targets(entity_type, q, user_id):
    """What a test run can be pointed at: up to TARGETS_MAX cases or alerts the user can open (as start_test
    decides), newest first, whose name holds `q` (any case) or whose number is `q`. At most TARGETS_SCANNED rows are
    looked at, so a user who can open few of many gets what is found among the newest."""
    if entity_type not in aw.ENTITY_TYPES:
        raise WorkflowError('entity_type is case or alert.', field='entity_type')
    q = (q or '').strip()[:100] if isinstance(q, str) else ''
    if entity_type == 'case':
        key, name, extra = Cases.case_id, Cases.name, Cases.client_id
    else:
        key, name, extra = Alert.alert_id, Alert.alert_title, Alert.alert_customer_id
    stmt = select(key, name, extra)
    if q:
        cond = name.ilike(_like(q), escape='\\')
        if q.isdecimal() and len(q) <= 18:
            cond = cond | (key == int(q))
        stmt = stmt.where(cond)
    out, cache = [], {}
    for row_id, row_name, owner in db.session.execute(stmt.order_by(key.desc()).limit(TARGETS_SCANNED)):
        # an alert is opened through its customer: one check per customer, not per alert
        ck = ('alert', owner) if entity_type == 'alert' else ('case', row_id)
        if ck not in cache:
            cache[ck] = can_open(entity_type, row_id, user_id)
        if cache[ck]:
            out.append({'id': row_id, 'name': row_name})
            if len(out) >= TARGETS_MAX:
                break
    return out


def start_test(w, body, user_id):
    """A test run by the workflow's builder, on a case or an alert they can open: switched off or not, unfinished or
    not (a node left unfinished fails the run there); the limits of the hour do not count it, the day's budget does."""
    entity_type, entity_id = _entity(body)
    if not can_open(entity_type, entity_id, user_id):
        raise WorkflowError('No such %s.' % entity_type, 404)
    if gr.plan(w.graph or {}).trigger is None:
        raise WorkflowError('A workflow needs a trigger.', field='graph')
    return _started(triggers.start_run(w.id, 'test', entity_type, entity_id, user_id=user_id, test=True),
                    entity_type)


# ------------------------------------------------------------------------------ runs

def _run_row(run, names=None, visible=True):
    entity = (run.context or {}).get('entity') or {}
    return {
        'id': run.id, 'workflow_id': run.workflow_id, 'version': run.version, 'trigger': run.trigger,
        'trigger_event': run.trigger_event, 'entity_type': run.entity_type, 'entity_id': run.entity_id,
        'entity_name': entity.get('name') if visible else None, 'status': run.status, 'is_test': run.is_test,
        'tokens': run.tokens, 'ai_steps': run.ai_steps, 'nodes_run': run.nodes_run,
        'work_seconds': round(run.work_seconds or 0.0, 3), 'error': run.error if visible else (
            None if run.error is None else 'The run failed.'), 'error_node': run.error_node,
        'started_by_id': run.started_by_id, 'started_by': (names or {}).get(run.started_by_id),
        'created_at': _iso(run.created_at), 'started_at': _iso(run.started_at),
        'finished_at': _iso(run.finished_at), 'visible': visible,
    }


def _visible(run, user_id, cache):
    key = (run.entity_type, run.entity_id)
    if key not in cache:
        cache[key] = can_open(run.entity_type, run.entity_id, user_id)
    return cache[key]


def runs(w, user_id, status=None, before=None, limit=50):
    q = select(AiWorkflowRun).where(AiWorkflowRun.workflow_id == w.id)
    if status is not None:
        if status not in aw.RUN_STATUSES:
            raise WorkflowError('Unknown status.', field='status')
        q = q.where(AiWorkflowRun.status == status)
    if before is not None:
        q = q.where(AiWorkflowRun.id < before)
    rows = db.session.scalars(q.order_by(AiWorkflowRun.id.desc()).limit(max(1, min(limit, PAGE_MAX)))).all()
    cache = {}
    names = _user_names(r.started_by_id for r in rows)
    return [_run_row(r, names, visible=_visible(r, user_id, cache)) for r in rows]


def get_run(run_id):
    run = db.session.get(AiWorkflowRun, run_id)
    if run is None:
        raise WorkflowError('No such run.', 404)
    return run


def run_detail(run, user_id):
    """The run and its steps. Where the viewer cannot open the run's case or alert, what the nodes read, sent and
    said is left out (`visible` false)."""
    visible = can_open(run.entity_type, run.entity_id, user_id)
    out = _run_row(run, _user_names([run.started_by_id]), visible=visible)
    out['queue'] = list(run.queue or [])
    out['waiting_on'] = run.waiting_on
    if visible:
        out['trigger_payload'] = run.trigger_payload
        out['vars'] = (run.context or {}).get('vars') or {}
    steps = db.session.scalars(select(AiWorkflowRunStep).where(AiWorkflowRunStep.run_id == run.id)
                               .order_by(AiWorkflowRunStep.seq)).all()
    out['steps'] = [{
        'id': s.id, 'seq': s.seq, 'node_id': s.node_id, 'node_type': s.node_type, 'status': s.status, 'port': s.port,
        'tokens': s.tokens, 'attempts': s.attempts, 'model': s.model, 'prompt_id': s.prompt_id,
        'started_at': _iso(s.started_at), 'finished_at': _iso(s.finished_at), 'duration_ms': s.duration_ms,
        'error': s.error if visible else (None if s.error is None else 'The step failed.'),
        'input': s.input if visible else None, 'output': s.output if visible else None,
        'ai_request': s.ai_request if visible else None, 'ai_reply': s.ai_reply if visible else None,
    } for s in steps]
    from app.business import ai_suggestions
    left = db.session.scalars(select(AiSuggestion).where(AiSuggestion.run_id == run.id)
                              .order_by(AiSuggestion.id)).all()
    out['suggestions'] = [ai_suggestions.row(s) for s in left] if visible else []
    out['suggestions_hidden'] = 0 if visible else len(left)
    return out


def cancel(run, user_id):
    """Stop a run that has not ended. A node running at the time finishes; nothing after it runs."""
    if run.status not in aw.ACTIVE_RUN_STATUSES:
        raise WorkflowError('The run has ended already.', 409)
    locked = db.session.execute(select(AiWorkflowRun).where(AiWorkflowRun.id == run.id).with_for_update()).scalar()
    if locked.status not in aw.ACTIVE_RUN_STATUSES:
        db.session.rollback()
        raise WorkflowError('The run has ended already.', 409)
    now = engine.utcnow()
    db.session.execute(sa_text("UPDATE ai_workflow_run_step SET status = 'interrupted', error = :why, "
                               "finished_at = :now WHERE run_id = :id AND status = 'running' "
                               "AND node_type IN ('ai', 'ask')"),
                       {'why': 'The run was cancelled.', 'now': now, 'id': run.id})
    _expire_questions(run_id=run.id, now=now)
    engine._end(locked, 'cancelled', 'Cancelled by user #%s.' % user_id)
    db.session.commit()
    return locked


def _expire_questions(now, run_id=None, workflow_id=None):
    """The questions nobody will wait for any more (their run was cancelled, their workflow deleted): expired; a test
    run's keep `test`."""
    where = 'run_id = :id' if run_id is not None else 'workflow_id = :id'
    db.session.execute(sa_text(
        "UPDATE ai_suggestion SET status = CASE WHEN status = 'open' THEN 'expired' ELSE status END, decided_at = :now "
        "WHERE kind = 'question' AND decided_at IS NULL AND status IN ('open', 'test') AND " + where),
        {'now': now, 'id': run_id if run_id is not None else workflow_id})
