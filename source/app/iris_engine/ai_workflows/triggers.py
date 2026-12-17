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

"""What starts an AI workflow run (iris-ng 2026-12-16).

Events come from the webhooks' bus (`iris_engine/webhooks/emit.py` and `listener.py`): the same 156 events, after
the outer commit only, with the payload a webhook would get. A click (Run workflow) comes from
`business/ai_workflows.py`, which checks the person's access first.

`start_run()` writes the run on a connection of its own, as the webhooks write their deliveries: a run never commits
the caller's change, and a caller's rollback never loses a run for something that was saved. Before it writes, it asks
the limits; a refusal is counted on the workflow (`skip_counts`), never written as a row, so a flood of events costs
one counter.

The request that saved the event waits for this, so the workflow, the switch and the limits are read in two statements,
and the run is committed without waiting for the disk, as alert clustering is: a crash of the database can lose the
runs of its last moment, never the event's own change.
"""

import datetime
import json

from sqlalchemy import text as sa_text

from app import app
from app import db
from app.business.condition_eval import evaluate_tree
from app.iris_engine.ai_workflows import engine
from app.iris_engine.ai_workflows import graph as gr
from app.models import ai_workflow_vocab as aw
from app.models import webhook_vocab as wv
from app.models.models import AiWorkflowRun

log = app.logger

_RUN_LOCKS = 871_231_148                  # pg advisory locks: (this, a workflow) = its runs starting

# `server_settings.ai_workflows_enabled` NULL = on
_SWITCHED_ON = "COALESCE((SELECT ai_workflows_enabled FROM server_settings ORDER BY id LIMIT 1), true)"

_LISTENING = sa_text("""
    SELECT w.id, w.trigger_condition FROM ai_workflow w
     WHERE w.is_enabled AND w.trigger_events @> CAST(:event AS jsonb) AND """ + _SWITCHED_ON + """
     ORDER BY w.id""")

_WANTED = sa_text("""
    SELECT DISTINCT jsonb_array_elements_text(trigger_events) FROM ai_workflow
     WHERE is_enabled AND """ + _SWITCHED_ON)

# one start at a time per workflow (its limits count what the others wrote); this transaction does not wait for the disk
_BEGIN = sa_text("""
    SELECT set_config('synchronous_commit', 'off', true),
           pg_advisory_xact_lock(CAST(:space AS integer), CAST(:key AS integer))""")

# the workflow with Server settings' switch and day's budget (no settings row = on, the default budget)
_WORKFLOW = sa_text("""
    SELECT w.id, w.is_enabled, w.version, w.graph, w.manual_enabled, w.schedule, w.called_enabled, w.runs_per_hour,
           w.dedup_minutes, w.skip_while_active, s.ai_workflows_enabled AS switch, s.ai_workflows_daily_tokens AS daily
      FROM ai_workflow w
      LEFT JOIN LATERAL (SELECT ai_workflows_enabled, ai_workflows_daily_tokens FROM server_settings
                          ORDER BY id LIMIT 1) s ON true
     WHERE w.id = :id""")

# the case or alert (no row = gone) with what the limits count; a count not asked for is not read (NULL)
_CHECKS = """
    SELECT e.{id} AS id, e.{name} AS name,
           CASE WHEN :dedup THEN EXISTS (
               SELECT 1 FROM ai_workflow_run
                WHERE workflow_id = :wf AND entity_type = :et AND entity_id = :eid AND trigger = 'event'
                  AND NOT is_test AND created_at >= :since) END AS recent,
           CASE WHEN :active THEN EXISTS (
               SELECT 1 FROM ai_workflow_run
                WHERE workflow_id = :wf AND entity_type = :et AND entity_id = :eid
                  AND status IN ('queued', 'running', 'waiting')) END AS active,
           CASE WHEN :counted THEN (
               SELECT count(*) FROM ai_workflow_run
                WHERE workflow_id = :wf AND NOT is_test AND created_at >= :hour) END AS this_hour,
           (SELECT COALESCE(SUM(tokens), 0) FROM ai_workflow_run WHERE created_at >= :day) AS tokens_today
      FROM {table} e WHERE e.{id} = :eid"""

_CHECKS_OF = {
    'case': sa_text(_CHECKS.format(table='cases', id='case_id', name='name')),
    'alert': sa_text(_CHECKS.format(table='alerts', id='alert_id', name='alert_title')),
}

_PATHS = {'case': '/case?cid=%d', 'alert': '/alerts?alert_ids=%d'}

_SKIPPED = sa_text("""
    UPDATE ai_workflow
       SET skip_counts = jsonb_set(skip_counts, ARRAY[CAST(:reason AS text)],
                                   to_jsonb(COALESCE((skip_counts ->> CAST(:reason AS text))::bigint, 0) + 1)),
           last_skip_reason = :reason, last_skipped_at = :now
     WHERE id = :wf""")

_NEXT_ID = sa_text("SELECT nextval(pg_get_serial_sequence('ai_workflow_run', 'id'))")


# ------------------------------------------------------------------------------ who listens

def listening(conn, event):
    """The switched-on workflows whose trigger listens to `event` (none while Server settings switch them off, none
    for what the workflows do themselves - a workflow saved before the check refused such an event)."""
    if event in wv.NOT_WORKFLOW_TRIGGERS:
        return []
    return conn.execute(_LISTENING, {'event': json.dumps([event])}).all()


def wanted_events(conn):
    """Every event a switched-on workflow listens to."""
    return {row[0] for row in conn.execute(_WANTED)} - set(wv.NOT_WORKFLOW_TRIGGERS)


def entity_of(payload):
    """(entity type, id) of an event: an alert's event runs on the alert, a case's on the case, anything else on a
    case on the case it belongs to; None when it belongs to neither."""
    def number(value):
        return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else None

    object_type = payload.get('object_type')
    if object_type in aw.ENTITY_TYPES and number(payload.get('object_id')) is not None:
        return object_type, payload['object_id']
    case = payload.get('case')
    if isinstance(case, dict) and number(case.get('id')) is not None:
        return 'case', case['id']
    return None


def trigger_context(payload):
    """The event as a run keeps it: whole up to TRIGGER_PAYLOAD_MAX; a larger one loses `data`, then whatever is
    largest."""
    if payload is None:
        return None
    plain = json.loads(json.dumps(payload, default=str))

    def size(value):
        return len(json.dumps(value, ensure_ascii=False).encode('utf-8'))

    if size(plain) <= aw.TRIGGER_PAYLOAD_MAX:
        return plain
    left_out = []
    if 'data' in plain:
        plain['data'] = None
        left_out.append('data')
    for key in sorted(plain, key=lambda k: -size(plain[k])):
        if size(plain) <= aw.TRIGGER_PAYLOAD_MAX:
            break
        if key in ('event', 'object_type', 'object_id') or plain[key] is None:
            continue
        plain[key] = None
        left_out.append(key)
    plain['left_out'] = left_out
    return plain


# ------------------------------------------------------------------------------ starting a run

class Started:
    """What start_run() did: `run_id` when a run was written, else `reason` - a skip reason (counted), `gone` (the
    case or alert does not exist), `off` (the workflow or Server settings' switch is off, or it cannot run so)."""

    def __init__(self, run_id=None, reason=None):
        self.run_id = run_id
        self.reason = reason

    def __bool__(self):
        return self.run_id is not None

    def __repr__(self):
        return 'Started(run_id=%r, reason=%r)' % (self.run_id, self.reason)


def _checks(conn, wf, trigger, entity_type, entity_id, test, now):
    """The case or alert with what the limits count (None when it does not exist): one statement."""
    dedup = not test and trigger == 'event' and bool(wf.dedup_minutes)
    return conn.execute(_CHECKS_OF[entity_type], {
        'wf': wf.id, 'et': entity_type, 'eid': entity_id,
        'dedup': dedup, 'since': now - datetime.timedelta(minutes=wf.dedup_minutes if dedup else 0),
        'active': not test and bool(wf.skip_while_active),
        'counted': not test, 'hour': now - datetime.timedelta(hours=1),
        'day': engine.day_start(now)}).first()


def _refusal(wf, trigger, test, found):
    """The skip reason that keeps this run from starting, or None. A test run is refused by the day's budget only."""
    if not test:
        if trigger == 'event' and wf.dedup_minutes and found.recent:
            return 'dedup'
        if wf.skip_while_active and found.active:
            return 'active_run'
        if found.this_hour >= wf.runs_per_hour:
            return 'hourly_cap'
    if found.tokens_today >= engine.limit_of(wf.daily):
        return 'daily_budget'
    return None


def _not_allowed(wf, trigger, test):
    """True when the workflow cannot run so: switched off (a test run excepted), or its trigger does not take this
    kind of start."""
    return (not (wf.is_enabled or test) or (trigger == 'manual' and not wf.manual_enabled)
            or (trigger == 'schedule' and not wf.schedule) or (trigger == 'workflow' and not wf.called_enabled))


def start_run(workflow_id, trigger, entity_type, entity_id, payload=None, user_id=None, test=False,
              parent_run_id=None, depth=0, options=None):
    """Start a run of the workflow's current version on a case or an alert, if the limits allow it. Returns a
    `Started`; the caller wakes a worker (`engine.wake`) once it has its runs. Raises only what the database raises.
    `options`: what a test run may do (TEST_OPTIONS, each False unless given True)."""
    if trigger not in aw.RUN_TRIGGERS or entity_type not in aw.ENTITY_TYPES:
        raise ValueError('unknown trigger or entity type')
    now = engine.utcnow()
    with db.engine.begin() as conn:
        conn.execute(_BEGIN, {'space': _RUN_LOCKS, 'key': int(workflow_id) % 2147483647})
        wf = conn.execute(_WORKFLOW, {'id': workflow_id}).first()
        if wf is None or not engine.is_on(wf.switch) or _not_allowed(wf, trigger, test) \
                or depth > aw.CHAIN_DEPTH_MAX:
            return Started(reason='off')
        p = gr.plan(wf.graph or {})
        if p.trigger is None:
            return Started(reason='off')
        found = _checks(conn, wf, trigger, entity_type, entity_id, test, now)
        if found is None:
            return Started(reason='gone')
        entity = {'type': entity_type, 'id': found.id, 'name': found.name, 'path': _PATHS[entity_type] % found.id}
        reason = _refusal(wf, trigger, test, found)
        if reason is not None:
            conn.execute(_SKIPPED, {'reason': reason, 'now': now, 'wf': wf.id})
            return Started(reason=reason)
        run_id = conn.execute(_NEXT_ID).scalar()
        event = trigger_context(payload)
        run = {'id': run_id, 'trigger': trigger, 'test': bool(test), 'depth': depth, 'started_by_id': user_id,
               'started_at': now.replace(microsecond=0).isoformat() + 'Z'}
        if test:
            run.update({k: (options or {}).get(k) is True for k in aw.TEST_OPTIONS})
        context = {
            'trigger': event or {},
            'entity': entity,
            'run': run,
            'nodes': {},
            'vars': {},
        }
        conn.execute(AiWorkflowRun.__table__.insert().values(
            id=run_id, workflow_id=wf.id, version=wf.version, trigger=trigger,
            trigger_event=(payload or {}).get('event') if trigger == 'event' else None,
            trigger_payload=event, entity_type=entity_type, entity_id=entity_id, status='queued',
            queue=[p.trigger], state=gr.start_state(p), context=context, tokens=0, ai_steps=0, nodes_run=0,
            suggestions=0, chain_depth=depth, is_test=bool(test), parent_run_id=parent_run_id,
            started_by_id=user_id, work_seconds=0.0, created_at=now))
    return Started(run_id=run_id)


def on_events(batches):
    """Events that were saved, `[(workflows, payloads)]` (`listening()` rows, plain-JSON payloads): one run for each
    workflow whose condition holds, on the event's case or alert. Never raises; returns the runs started."""
    started = []
    for workflows, payloads in batches:
        for payload in payloads:
            entity = entity_of(payload)
            if entity is None:
                continue
            for wf in workflows:
                try:
                    if wf.trigger_condition and not evaluate_tree(wf.trigger_condition, payload):
                        continue
                    result = start_run(wf.id, 'event', entity[0], entity[1], payload=payload)
                    if result:
                        started.append(result.run_id)
                except Exception:  # noqa: BLE001 - a workflow never stops what reported the event
                    log.exception(f'ai workflows: {payload.get("event")} did not start workflow {wf.id}')
    engine.wake(started)
    return started
