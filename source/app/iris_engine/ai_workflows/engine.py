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

"""The runner of AI workflow runs (iris-ng 2026-12-16).

A run is its row: what is ready to run (`queue`), which edges fired (`state`), what the nodes gave (`context`). A
worker CLAIMS a queued run with one UPDATE, then takes its nodes one by one: each is taken off the queue and its step
row written before it runs, and its result is written before the next one starts. So a stopped worker leaves a run in
`running` with one step in `running`; the one-minute task puts that node back at the head of the queue (every node of
this release changes nothing outside the run, so running it again is safe).

An AI step does not run here: the run goes to `waiting`, the AI worker (`ai_queue`, at the lowest priority - analysts'
own AI requests go first) asks the model and writes the step, and the run is queued again.

A Suggest node's suggestion is written in the same commit as the node's end; an Ask node's question in the same commit
as the run's `waiting`. The run waits for the answer (`settle_question`, in the analyst's request) or for the question's
time to run out (the one-minute task), and leaves the node by `answered` or `timed_out`.

A Delay node makes the run wait until its time (`wait_until`); the one-minute task queues it again (`_delays_due`). A
test run does not wait. An HTTP request or a Notify node reaches outside the run, so a worker that stops while one runs
does not run it again: the run fails (REPEATABLE_NODES). A node left by its failure port (FAIL_PORTS: an AI step's
`error`, an HTTP request's `failed`) with nothing connected to that port fails the run. A Run workflow node starts the
other workflow's run on its own connection (`triggers.start_run`) and finds it again if a stopped worker makes the node
run twice.

The one-minute task also fires the schedules that are due (`schedule.py`).

Caps, checked before every node: RUN_NODES_MAX nodes, RUN_AI_STEPS_MAX AI steps, the workflow's tokens per run, the
day's token budget of all workflows, RUN_WORK_SECONDS_MAX of work. The switch on Server settings and the workflow's own
switch cancel a run at its next node (a test run ignores the workflow's switch).
"""

import datetime
import json
import time

from sqlalchemy import delete
from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy import text as sa_text
from sqlalchemy.orm.attributes import flag_modified

from app import app
from app import db
from app.iris_engine.ai_workflows import graph as gr
from app.iris_engine.ai_workflows import http_node as hn
from app.iris_engine.ai_workflows import notify as nt
from app.iris_engine.ai_workflows import related as rl
from app.iris_engine.ai_workflows import schedule as sc
from app.iris_engine.ai_workflows import steps as st
from app.iris_engine.ai_workflows import suggest as sg
from app.models import ai_workflow_vocab as aw
from app.models.models import AiSuggestion
from app.models.models import AiWorkflow
from app.models.models import AiWorkflowRun
from app.models.models import AiWorkflowRunStep
from app.models.models import AiWorkflowVersion

log = app.logger

_LOCK_SPACE = 871_231_147                 # pg advisory locks: (this, 0) = the one-minute task
_BROKER_PAUSE = 30.0
_broker_down_until = 0.0
AI_PRIORITY = 1                           # the lowest the AI queue uses: analysts' AI requests go first
PRUNE_BATCH = 2000

def run_call(node, run, context):
    """Run workflow: the other workflow's run on the same case or alert (a test run's is a test run, with its
    options). The parent goes on whether it started or not: `started`, and `reason` when it did not."""
    from app.iris_engine.ai_workflows import triggers as tg
    config = node['config']
    callee = config.get('workflow')
    found = db.session.execute(select(AiWorkflowRun.id).where(
        AiWorkflowRun.parent_run_id == run.id,
        AiWorkflowRun.trigger_payload['node'].as_string() == node['id'])).scalar()
    if found is not None:                       # a stopped worker ran this node before: the same run
        return 'next', {'started': True, 'run_id': found, 'workflow': callee, 'reason': None}
    if callee is None or callee == run.workflow_id:
        raise st.StepError('This node names no other workflow.')
    if (run.chain_depth or 0) + 1 > aw.CHAIN_DEPTH_MAX:
        return 'next', {'started': False, 'run_id': None, 'workflow': callee, 'reason': 'too_deep'}
    caller = db.session.get(AiWorkflow, run.workflow_id)
    name = caller.name if caller is not None else None
    payload = {'event': 'workflow', 'title': 'Run by the workflow "%s"' % (name or run.workflow_id),
               'from_workflow': {'id': run.workflow_id, 'name': name}, 'from_run': run.id, 'node': node['id'],
               'vars': dict(context.get('vars') or {}) if config.get('pass_vars', True) else {}}
    options = context.get('run') or {}
    started = tg.start_run(callee, 'workflow', run.entity_type, run.entity_id, payload=payload,
                           user_id=run.started_by_id, test=run.is_test, parent_run_id=run.id,
                           depth=(run.chain_depth or 0) + 1, options={k: options.get(k) for k in aw.TEST_OPTIONS})
    return 'next', {'started': bool(started), 'run_id': started.run_id, 'workflow': callee, 'reason': started.reason}


RUNNERS = dict(st.RUNNERS, suggest=sg.run_suggest, http=hn.run_http, notify=nt.run_notify,
               find_related=rl.run_find_related, run_workflow=run_call)
NO_LONGER_WAITING = 'gone'               # settle_question(): the question was open, but no run waited for it

CANCELLED_SWITCH = 'AI workflows were switched off on Server settings.'
CANCELLED_DISABLED = 'The workflow was switched off.'
STOPPED_WORKER = 'The worker stopped while this step ran; it ran again.'


def utcnow():
    return datetime.datetime.utcnow()


# ------------------------------------------------------------------------------ settings and budgets

def is_on(value):
    """`server_settings.ai_workflows_enabled` read as the switch: NULL = on."""
    return value is not False


def limit_of(value):
    """`server_settings.ai_workflows_daily_tokens` read as the day's budget: NULL = the default."""
    return aw.DAILY_TOKENS_DEFAULT if value is None else int(value)


def switched_on(conn=None):
    """The switch on Server settings (NULL = on)."""
    q = sa_text('SELECT ai_workflows_enabled FROM server_settings ORDER BY id LIMIT 1')
    return is_on((conn.execute(q) if conn is not None else db.session.execute(q)).scalar())


def daily_limit(conn=None):
    q = sa_text('SELECT ai_workflows_daily_tokens FROM server_settings ORDER BY id LIMIT 1')
    return limit_of((conn.execute(q) if conn is not None else db.session.execute(q)).scalar())


def day_start(now=None):
    now = now or utcnow()
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def tokens_today(conn=None):
    q = sa_text('SELECT COALESCE(SUM(tokens), 0) FROM ai_workflow_run WHERE created_at >= :since')
    params = {'since': day_start()}
    return int((conn.execute(q, params) if conn is not None else db.session.execute(q, params)).scalar())


# ------------------------------------------------------------------------------ waking workers

def wake(run_ids):
    """Ask a worker to take these runs now. Never raises: the one-minute task takes up what a lost message left."""
    global _broker_down_until
    if not run_ids or time.monotonic() < _broker_down_until:
        return
    from app.iris_engine.ai_workflows.tasks import task_run_workflow
    for run_id in run_ids:
        try:
            task_run_workflow.apply_async(args=[run_id], retry=False)
        except Exception as e:  # noqa: BLE001
            _broker_down_until = time.monotonic() + _BROKER_PAUSE
            log.warning(f'ai workflows: no worker could be reached ({e.__class__.__name__}); runs wait')
            return


def _send_ai(run_id, step_id):
    """Hand an AI step to the AI worker. False when the broker cannot be reached (the one-minute task retries)."""
    from app.iris_engine.ai_workflows.tasks import task_workflow_ai_step
    try:
        task_workflow_ai_step.apply_async(args=[run_id, step_id], retry=False, priority=AI_PRIORITY)
        return True
    except Exception as e:  # noqa: BLE001
        log.warning(f'ai workflows: the AI step of run {run_id} waits for a worker ({e.__class__.__name__})')
        return False


# ------------------------------------------------------------------------------ the run's graph

def version_graph(workflow_id, version):
    graph = db.session.scalar(select(AiWorkflowVersion.graph).where(
        AiWorkflowVersion.workflow_id == workflow_id, AiWorkflowVersion.version == version))
    if graph is None:
        graph = db.session.scalar(select(AiWorkflow.graph).where(AiWorkflow.id == workflow_id,
                                                                 AiWorkflow.version == version))
    return graph


def _end(run, status, error=None, node=None):
    run.status = status
    run.error = error
    run.error_node = node
    run.finished_at = utcnow()
    run.claimed_at = None
    run.waiting_on = None
    run.queue = []


def _context_size(context):
    return len(json.dumps(context, ensure_ascii=False, default=str).encode('utf-8'))


def _record(run, p, node_id, port, output, queued):
    """A node ended: its output into the context, the edges settled, what became ready queued."""
    node = p.nodes[node_id]
    context = dict(run.context or {})
    nodes = dict(context.get('nodes') or {})
    nodes[node_id] = {'type': node['type'], 'output': output}
    context['nodes'] = nodes
    if node['type'] == 'set' and isinstance(output, dict):
        context['vars'] = dict(context.get('vars') or {}, **output)
    state = dict(run.state or {})
    ready = gr.settle(p, state, node_id, port, queued=queued)
    run.state = state
    run.context = context
    run.queue = list(queued) + ready
    flag_modified(run, 'state')
    flag_modified(run, 'context')
    flag_modified(run, 'queue')
    if _context_size(context) > aw.CONTEXT_MAX:
        _end(run, 'failed', 'What the nodes gave is larger than %d MB.' % (aw.CONTEXT_MAX // 1048576), node_id)


def _port_used(p, node_id, port='error'):
    return any(p.edges[i]['port'] == port for i in p.out_edges.get(node_id, ()))


def _failure_text(node, output):
    if node['type'] == 'http':
        return hn.failure_text(output)
    return (output or {}).get('error') if isinstance(output, dict) else None


def _next_step_seq(run_id):
    return (db.session.scalar(select(func.max(AiWorkflowRunStep.seq)).where(AiWorkflowRunStep.run_id == run_id))
            or 0) + 1


def _before_node(run, workflow):
    """Why the run must stop before its next node, or None."""
    if not switched_on():
        return 'cancelled', CANCELLED_SWITCH
    if workflow is None or (not workflow.is_enabled and not run.is_test):
        return 'cancelled', CANCELLED_DISABLED
    if run.nodes_run >= aw.RUN_NODES_MAX:
        return 'failed', 'The run reached %d nodes.' % aw.RUN_NODES_MAX
    if run.work_seconds >= aw.RUN_WORK_SECONDS_MAX:
        return 'failed', 'The run worked for more than %d minutes.' % (aw.RUN_WORK_SECONDS_MAX // 60)
    return None


def _ai_refusal(run, workflow):
    """Why an AI step may not start, or None."""
    if run.ai_steps >= aw.RUN_AI_STEPS_MAX:
        return 'The run reached %d AI steps.' % aw.RUN_AI_STEPS_MAX
    if workflow is not None and run.tokens >= workflow.tokens_per_run:
        return 'The run used its %d tokens.' % workflow.tokens_per_run
    limit = daily_limit()
    if tokens_today() >= limit:
        return "The day's AI token budget of all workflows (%d) is used up." % limit
    return None


# ------------------------------------------------------------------------------ running

def claim(run_id):
    """The run, marked `running` by this worker; None when it is not queued (taken, waiting, ended, gone)."""
    now = utcnow()
    claimed = db.session.execute(
        sa_text("UPDATE ai_workflow_run SET status = 'running', claimed_at = :now, "
                "started_at = COALESCE(started_at, :now) WHERE id = :id AND status = 'queued' RETURNING id"),
        {'id': run_id, 'now': now}).scalar()
    db.session.commit()
    return db.session.get(AiWorkflowRun, run_id) if claimed else None


def _still_running(run):
    """The run's row read again, locked until the next commit: False when somebody cancelled it meanwhile."""
    db.session.refresh(run, with_for_update=True)
    return run.status == 'running'


def _interrupt(step, why):
    step.status, step.error, step.finished_at = 'interrupted', why, utcnow()


def drive(run_id):
    """Run a queued run until it ends or waits. Returns its status."""
    run = claim(run_id)
    if run is None:
        return None
    workflow = db.session.get(AiWorkflow, run.workflow_id)
    graph = version_graph(run.workflow_id, run.version)
    if graph is None:
        _end(run, 'failed', 'The version %d of the workflow is gone.' % run.version)
        db.session.commit()
        return run.status
    p = gr.plan(graph)
    while _still_running(run):
        stop = _before_node(run, workflow)
        if stop is not None:
            _end(run, *stop)
            db.session.commit()
            break
        queue = list(run.queue or [])
        if not queue:
            _end(run, 'succeeded')
            db.session.commit()
            break
        node_id = queue.pop(0)
        node = p.nodes.get(node_id)
        if node is None:
            _end(run, 'failed', 'The node %s is not in the workflow.' % node_id, node_id)
            db.session.commit()
            break
        step = AiWorkflowRunStep(run_id=run.id, seq=_next_step_seq(run.id), node_id=node_id, node_type=node['type'],
                                 status='running', started_at=utcnow())
        db.session.add(step)
        run.queue = queue
        run.nodes_run += 1
        run.claimed_at = utcnow()
        flag_modified(run, 'queue')
        db.session.commit()
        if node['type'] == 'ai':
            _start_ai(run, workflow, p, node, step, queue)      # `waiting`, unless refused and left by its error port
            continue
        if node['type'] == 'ask':
            _start_ask(run, node, step)                         # `waiting` for the answer, or failed
            continue
        if node['type'] == 'delay':
            _start_delay(run, p, node, step, queue)             # `waiting` until its time (a test run goes on)
            continue
        _run_node(run, p, node, step, queue)
    return run.status


def _run_node(run, p, node, step, queue):
    from app.iris_engine import keystore as ks
    started = time.monotonic()
    error = None
    keys = ks.Keys.for_workflow(run.workflow_id)            # what key('NAME') gives this node (its owner's keystore)
    try:
        with ks.bound(keys):
            port, output = RUNNERS[node['type']](node, run, run.context or {})
    except st.StepError as e:
        port, output, error = None, None, str(e)
    except Exception as e:  # noqa: BLE001 - a node's own failure ends the run, never the worker
        db.session.rollback()
        log.exception(f'ai workflows: node {node["id"]} of run {run.id} failed')
        port, output, error = None, None, 'The node failed (%s).' % e.__class__.__name__
    keys.touch()
    elapsed = time.monotonic() - started
    if not _still_running(run):
        _interrupt(step, 'The run was cancelled while this step ran.')
        db.session.commit()
        return
    made = None
    if not error and node['type'] == 'suggest':
        fresh = isinstance(output, dict) and output.get('suggestion') is not None
        output = sg.store_suggestion(run, node['id'], output)   # with the node's end: one commit
        made = output.get('suggestion_id') if fresh else None
    fail_port = aw.FAIL_PORTS.get(node['type'])
    left_failing = not error and fail_port is not None and port == fail_port
    step.status = 'failed' if error or left_failing else 'succeeded'
    step.port, step.output = port, output
    step.error = error or (_failure_text(node, output) if left_failing else None)
    step.finished_at = utcnow()
    step.duration_ms = int(elapsed * 1000)
    run.work_seconds = (run.work_seconds or 0) + elapsed
    if error:
        _end(run, 'failed', error, node['id'])
    elif left_failing and not _port_used(p, node['id'], fail_port):
        _end(run, 'failed', step.error or 'The node failed.', node['id'])
    elif node['type'] == 'stop':
        _record(run, p, node['id'], None, output, queue)
        if run.status == 'running':
            _end(run, output['outcome'], output.get('reason') if output['outcome'] == 'failed' else None,
                 node['id'] if output['outcome'] == 'failed' else None)
    else:
        _record(run, p, node['id'], port, output, queue)
    db.session.commit()
    if made is not None and not run.is_test:
        _tell(made, node)
    if node['type'] == 'run_workflow' and isinstance(output, dict) and output.get('run_id'):
        wake([output['run_id']])


def _tell(suggestion_id, node):
    """After the commit that made it: the people the node names hear of a new suggestion or question."""
    nt.suggestion_made(suggestion_id, (node.get('config') or {}).get('notify', aw.NOTIFY_DEFAULT))


def _start_ai(run, workflow, p, node, step, queue):
    if not _still_running(run):
        _interrupt(step, 'The run was cancelled.')
        db.session.commit()
        return
    refusal = _ai_refusal(run, workflow)
    if refusal is not None:
        _ai_failed(run, p, node, step, refusal, queue, tokens=0)
        db.session.commit()
        return
    run.ai_steps += 1
    run.status = 'waiting'
    run.claimed_at = None
    run.waiting_on = {'kind': 'ai', 'step_id': step.id, 'node': node['id']}
    db.session.commit()
    _send_ai(run.id, step.id)


def _start_ask(run, node, step):
    """Write the question and make the run wait for it, in one commit. A question that cannot be asked fails the
    run."""
    if not _still_running(run):
        _interrupt(step, 'The run was cancelled.')
        db.session.commit()
        return
    started = time.monotonic()
    try:
        fresh = sg.mine(run.id, node['id']) is None             # not asked before a worker stopped
        question = sg.ask(node, run, run.context or {})
    except st.StepError as e:
        db.session.rollback()
        _ask_failed(run, node, step, str(e))
        return
    except Exception as e:  # noqa: BLE001
        db.session.rollback()
        log.exception(f'ai workflows: the question of node {node["id"]} of run {run.id} failed')
        _ask_failed(run, node, step, 'The node failed (%s).' % e.__class__.__name__)
        return
    run.work_seconds = (run.work_seconds or 0) + (time.monotonic() - started)
    step.input = {'suggestion_id': question.id, 'expires_at': question.expires_at.replace(microsecond=0).isoformat()
                  + 'Z'}
    run.status = 'waiting'
    run.claimed_at = None
    run.waiting_on = {'kind': 'question', 'step_id': step.id, 'node': node['id'], 'suggestion_id': question.id}
    run.wait_until = question.expires_at
    db.session.commit()
    if fresh and not run.is_test:
        _tell(question.id, node)


def delay_minutes(config):
    return (config.get('amount') or 1) * aw.DELAY_UNIT_MINUTES.get(config.get('unit'), 60)


def _start_delay(run, p, node, step, queue):
    """Make the run wait until the node's time. A test run does not wait: the node is left at once."""
    if not _still_running(run):
        _interrupt(step, 'The run was cancelled.')
        db.session.commit()
        return
    minutes = delay_minutes(node['config'])
    now = utcnow()
    if run.is_test:
        output = {'waited': False, 'test': True, 'minutes': minutes}
        step.status, step.port, step.output, step.finished_at, step.duration_ms = 'succeeded', 'next', output, now, 0
        _record(run, p, node['id'], 'next', output, queue)
        db.session.commit()
        return
    until = now + datetime.timedelta(minutes=minutes)
    step.input = {'minutes': minutes, 'until': until.replace(microsecond=0).isoformat() + 'Z'}
    run.status = 'waiting'
    run.claimed_at = None
    run.waiting_on = {'kind': 'delay', 'step_id': step.id, 'node': node['id']}
    run.wait_until = until
    db.session.commit()


def _delays_due(now):
    """Runs whose Delay is over: the node left by `next`, the run queued (the caller commits and wakes them)."""
    runs = db.session.execute(select(AiWorkflowRun).where(
        AiWorkflowRun.status == 'waiting', AiWorkflowRun.waiting_on['kind'].as_string() == 'delay',
        AiWorkflowRun.wait_until <= now).order_by(AiWorkflowRun.wait_until, AiWorkflowRun.id).limit(500)
        .with_for_update(skip_locked=True)).scalars().all()
    woken = []
    for run in runs:
        waiting = run.waiting_on or {}
        p = gr.plan(version_graph(run.workflow_id, run.version) or {})
        node_id = waiting.get('node')
        step = db.session.get(AiWorkflowRunStep, waiting.get('step_id'))
        if node_id not in p.nodes:
            _end(run, 'failed', 'The node %s is not in the workflow.' % node_id, node_id)
            continue
        output = {'waited': True, 'minutes': delay_minutes(p.nodes[node_id]['config'])}
        if step is not None and step.status == 'running':
            step.status, step.port, step.output, step.finished_at = 'succeeded', 'next', output, now
        _record(run, p, node_id, 'next', output, list(run.queue or []))
        if run.status == 'waiting':
            run.status, run.waiting_on, run.wait_until = 'queued', None, None
            woken.append(run.id)
    return woken


def _ask_failed(run, node, step, error):
    if not _still_running(run):
        _interrupt(step, 'The run was cancelled.')
    else:
        step.status, step.error, step.finished_at = 'failed', error, utcnow()
        _end(run, 'failed', error, node['id'])
    db.session.commit()


def _settle_locked(run, question, answer, user, now):
    """The run (locked) leaves its Ask node: by `answered` with the answer, or by `timed_out`. Returns True when the
    run was queued again."""
    waiting = run.waiting_on or {}
    step = db.session.get(AiWorkflowRunStep, waiting.get('step_id'))
    port = 'answered' if user is not None else 'timed_out'
    output = {'suggestion_id': question.id, 'answer': answer,
              'answered_by': {'id': user.id, 'name': user.name} if user is not None else None}
    if step is not None and step.status == 'running':
        step.status, step.port, step.output, step.finished_at = 'succeeded', port, output, now
        if step.started_at is not None:
            step.duration_ms = int((now - step.started_at).total_seconds() * 1000)
    p = gr.plan(version_graph(run.workflow_id, run.version) or {})
    if waiting.get('node') not in p.nodes:
        _end(run, 'failed', 'The node %s is not in the workflow.' % waiting.get('node'), waiting.get('node'))
        return False
    _record(run, p, waiting['node'], port, output, list(run.queue or []))
    if run.status == 'waiting':
        run.status, run.waiting_on, run.wait_until = 'queued', None, None
    return run.status == 'queued'


def settle_question(suggestion_id, answer=None, user=None, now=None):
    """A question's answer (`user` answered; `answer` already checked against the form), or its time ran out (`user`
    None). Commits, and wakes the run waiting for it. Returns the question's status afterwards, None when it was not
    waiting for an answer any more (answered, expired), NO_LONGER_WAITING when it was open but no run waited for it
    (it is expired then). A test run's question keeps the status `test`."""
    now = now or utcnow()
    run_id = db.session.scalar(select(AiSuggestion.run_id).where(AiSuggestion.id == suggestion_id))
    run = None
    if run_id is not None:                       # the run first, then the question: the engine's order
        run = db.session.execute(select(AiWorkflowRun).where(AiWorkflowRun.id == run_id)
                                 .with_for_update()).scalar()
    question = db.session.execute(select(AiSuggestion).where(AiSuggestion.id == suggestion_id)
                                  .with_for_update()).scalar()
    if question is None or question.kind != 'question' or question.decided_at is not None \
            or question.status not in ('open', 'test'):
        db.session.rollback()
        return None
    waiting = run is not None and run.status == 'waiting' and (run.waiting_on or {}).get('kind') == 'question' \
        and (run.waiting_on or {}).get('suggestion_id') == question.id
    question.decided_at = now
    if not waiting:
        if question.status == 'open':
            question.status = 'expired'
        db.session.commit()
        return NO_LONGER_WAITING
    question.answer = answer
    if user is not None:
        question.decided_by_id = user.id
    if question.status == 'open':
        question.status = 'accepted' if user is not None else 'expired'
    queued = _settle_locked(run, question, answer, user, now)
    db.session.commit()
    if queued:
        wake([run.id])
    return question.status


def _ai_failed(run, p, node, step, error, queue, tokens):
    """An AI step that gave no usable reply: by its error port when one is connected, else the run fails."""
    step.status, step.error, step.port = 'failed', error, 'error'
    step.finished_at = utcnow()
    step.tokens = tokens
    if _port_used(p, node['id'], 'error'):
        _record(run, p, node['id'], 'error', {'error': error}, queue)
        if run.status in ('running', 'waiting'):
            run.status = 'running' if run.claimed_at is not None else 'queued'
            run.waiting_on = None
    else:
        _end(run, 'failed', error, node['id'])


class _Metered:
    """The client, counting what every call costs (ask_json may call twice)."""

    def __init__(self, client):
        self._client = client
        self.used = 0
        self.model = client.model

    def chat(self, messages, **kwargs):
        from app.iris_engine.ai.openai_client import OpenAIClient
        response = self._client.chat(messages, **kwargs)
        raw = ''
        try:
            raw = OpenAIClient.extract_content(response) or ''      # the envelope is the same for every client
        except Exception:  # noqa: BLE001
            pass
        self.used += st.tokens_of(response) or st.estimate_tokens(messages, raw)
        return response


def _system_prompt():
    from app.iris_engine.ai.prompt_store import load_prompt
    return load_prompt(aw.PROMPT_KEY)


def run_ai_step(run_id, step_id):
    """The AI worker's half: ask the model, check the reply, write the step, queue the run again."""
    from app.iris_engine.ai.json_reply import ask_json
    from app.iris_engine.ai.json_reply import truncation_hint
    from app.iris_engine.ai.openai_client import AIClientError
    from app.iris_engine.ai.openai_client import build_default_client
    from app.iris_engine.ai.prompt_store import prompt_stamp

    run = db.session.get(AiWorkflowRun, run_id)
    step = db.session.get(AiWorkflowRunStep, step_id)
    if run is None or step is None or step.status != 'running' or run.status != 'waiting' \
            or (run.waiting_on or {}).get('step_id') != step_id:
        return None
    if not switched_on():
        return _cancel_waiting(run_id, step_id, CANCELLED_SWITCH)
    workflow = db.session.get(AiWorkflow, run.workflow_id)
    if workflow is None or (not workflow.is_enabled and not run.is_test):
        return _cancel_waiting(run_id, step_id, CANCELLED_DISABLED)
    graph = version_graph(run.workflow_id, run.version)
    p = gr.plan(graph or {})
    node = p.nodes.get(step.node_id)
    if node is None:
        return _finish_ai(run_id, step_id, error='The node %s is not in the workflow.' % step.node_id)
    started = time.monotonic()
    if tokens_today() >= daily_limit():
        return _finish_ai(run_id, step_id, error="The day's AI token budget of all workflows is used up.")
    max_tokens = node['config'].get('max_tokens') or aw.AI_TOKENS_DEFAULT
    client = build_default_client(timeout=600.0, default_max_tokens=max_tokens, feature=aw.FEATURE)
    if client is None:
        return _finish_ai(run_id, step_id, error='No AI backend is configured (Server settings -> AI backends).')
    system_prompt = _system_prompt()
    from app.iris_engine import keystore as ks
    keys = ks.Keys.for_workflow(run.workflow_id)
    try:
        with ks.bound(keys):
            messages, _size = st.ai_messages(node, run.context or {}, system_prompt)
    except st.StepError as e:
        return _finish_ai(run_id, step_id, error=str(e))
    keys.touch()
    step.ai_request = st.snapshot(messages)
    step.model = client.model
    step.prompt_id = prompt_stamp(aw.PROMPT_ID, system_prompt, aw.PROMPT_KEY)
    step.input = {'data_from': node['config'].get('data_from'), 'fields': [f['name'] for f in
                                                                            node['config'].get('fields') or []]}
    db.session.commit()

    metered = _Metered(client)
    try:
        reply = ask_json(metered, messages, max_tokens=max_tokens, compact_suffix=st.COMPACT_SUFFIX,
                         parse=st.parse_json, log=log, label=f'ai workflows: run {run_id} node {node["id"]}')
    except AIClientError as e:
        return _finish_ai(run_id, step_id, error='The AI backend call failed: %s' % str(e)[:500],
                          tokens=metered.used, elapsed=time.monotonic() - started)
    except Exception as e:  # noqa: BLE001
        log.exception(f'ai workflows: the AI step of run {run_id} failed')
        return _finish_ai(run_id, step_id, error='The AI step failed (%s).' % e.__class__.__name__,
                          tokens=metered.used, elapsed=time.monotonic() - started)
    reply_view = dict(st.snapshot(reply.raw), finish=reply.finish, retried=reply.retried)
    if not reply.raw:
        return _finish_ai(run_id, step_id, error='The AI backend returned an empty reply (finish_reason=%s).'
                          % reply.finish, tokens=metered.used, reply=reply_view, elapsed=time.monotonic() - started)
    if reply.parsed is None:
        return _finish_ai(run_id, step_id, error='The AI backend did not return JSON%s.'
                          % truncation_hint('AI workflows', reply), tokens=metered.used, reply=reply_view,
                          elapsed=time.monotonic() - started)
    try:
        values = st.check_reply(reply.parsed, node['config'].get('fields') or [])
    except st.StepError as e:
        return _finish_ai(run_id, step_id, error=str(e), tokens=metered.used, reply=reply_view,
                          elapsed=time.monotonic() - started)
    return _finish_ai(run_id, step_id, output=values, tokens=metered.used, reply=reply_view,
                      elapsed=time.monotonic() - started)


def _cancel_waiting(run_id, step_id, reason):
    """A switch went off while the run waited for this AI step: the step is not asked, the run is cancelled."""
    db.session.rollback()
    run = db.session.execute(select(AiWorkflowRun).where(AiWorkflowRun.id == run_id).with_for_update()).scalar()
    step = db.session.get(AiWorkflowRunStep, step_id)
    if run is None or step is None:
        db.session.rollback()
        return None
    if step.status == 'running':
        step.status, step.error, step.finished_at = 'interrupted', reason, utcnow()
    if run.status == 'waiting' and (run.waiting_on or {}).get('step_id') == step_id:
        _end(run, 'cancelled', reason)
    db.session.commit()
    return run.status


def _finish_ai(run_id, step_id, output=None, error=None, tokens=0, reply=None, elapsed=0.0):
    """Write an AI step's end and queue its run again. A run no longer waiting for this step (cancelled, recovered)
    keeps the step's record only."""
    db.session.rollback()
    run = db.session.execute(select(AiWorkflowRun).where(AiWorkflowRun.id == run_id).with_for_update()).scalar()
    step = db.session.get(AiWorkflowRunStep, step_id)
    if run is None or step is None:
        db.session.rollback()
        return None
    step.tokens = (step.tokens or 0) + tokens               # a step sent twice costs both sends
    run.tokens = (run.tokens or 0) + tokens
    if run.status != 'waiting' or (run.waiting_on or {}).get('step_id') != step_id or step.status != 'running':
        if step.status == 'running':
            step.status, step.error, step.finished_at = 'interrupted', error or 'The run did not wait any more.', \
                utcnow()
            step.ai_reply = reply
        db.session.commit()
        return run.status
    if reply is not None:
        step.ai_reply = reply
    step.duration_ms = int(elapsed * 1000)
    run.work_seconds = (run.work_seconds or 0) + elapsed
    graph = version_graph(run.workflow_id, run.version)
    p = gr.plan(graph or {})
    node = p.nodes.get(step.node_id) or {'id': step.node_id, 'type': 'ai'}
    queue = list(run.queue or [])
    if error is not None:
        _ai_failed(run, p, node, step, error, queue, tokens)
    else:
        step.status, step.port, step.output = 'succeeded', 'ok', output
        step.finished_at = utcnow()
        _record(run, p, node['id'], 'ok', output, queue)
    if run.status == 'waiting':
        run.status = 'queued'
        run.waiting_on = None
    db.session.commit()
    if run.status == 'queued':
        wake([run.id])
    return run.status


# ------------------------------------------------------------------------------ once a minute

def _interrupted(run_id, node_id):
    return db.session.scalar(select(func.count()).select_from(AiWorkflowRunStep).where(
        AiWorkflowRunStep.run_id == run_id, AiWorkflowRunStep.node_id == node_id,
        AiWorkflowRunStep.status == 'interrupted'))


def _recover_running(now):
    """Runs a stopped worker left in `running`: the step it was on goes back to the head of the queue."""
    stale = db.session.execute(select(AiWorkflowRun).where(
        AiWorkflowRun.status == 'running',
        AiWorkflowRun.claimed_at < now - datetime.timedelta(seconds=aw.STALE_RUNNING_SECONDS)
    ).with_for_update(skip_locked=True)).scalars().all()
    requeued = []
    for run in stale:
        steps = db.session.execute(select(AiWorkflowRunStep).where(
            AiWorkflowRunStep.run_id == run.id, AiWorkflowRunStep.status == 'running')).scalars().all()
        queue = list(run.queue or [])
        lost = None
        for step in sorted(steps, key=lambda s: -s.seq):
            step.status, step.error, step.finished_at = 'interrupted', STOPPED_WORKER, now
            if step.node_type not in aw.REPEATABLE_NODES or _interrupted(run.id, step.node_id) >= aw.NODE_ATTEMPTS:
                step.error = 'The worker stopped while this step ran; it was not run again.'
                lost = step.node_id
            elif step.node_id not in queue:
                queue.insert(0, step.node_id)
                run.nodes_run = max(0, run.nodes_run - 1)
        if lost is not None:
            _end(run, 'failed', 'The worker stopped while the node %s ran.' % lost, lost)
            continue
        run.queue = queue
        flag_modified(run, 'queue')
        run.status, run.claimed_at = 'queued', None
        requeued.append(run.id)
    return requeued


def _recover_waiting(now):
    """AI steps a stopped AI worker (or a lost message) left: sent again once, then given up."""
    waiting = db.session.execute(select(AiWorkflowRun, AiWorkflowRunStep).join(
        AiWorkflowRunStep, AiWorkflowRunStep.id == AiWorkflowRun.waiting_on['step_id'].as_integer()
    ).where(AiWorkflowRun.status == 'waiting', AiWorkflowRun.waiting_on['kind'].as_string() == 'ai',
            AiWorkflowRunStep.status == 'running',
            AiWorkflowRunStep.started_at < now - datetime.timedelta(seconds=aw.STALE_AI_SECONDS))).all()
    again, given_up = [], []
    for run, step in waiting:
        if step.attempts < aw.AI_STEP_ATTEMPTS:
            step.attempts += 1
            step.started_at = now
            again.append((run.id, step.id))
        else:
            given_up.append((run.id, step.id))
    return again, given_up


def _questions_due(now):
    """Questions whose time ran out: those a run waits for (settled one by one: the run goes on by `timed_out`)."""
    return db.session.execute(select(AiWorkflowRun.waiting_on['suggestion_id'].as_integer()).where(
        AiWorkflowRun.status == 'waiting', AiWorkflowRun.waiting_on['kind'].as_string() == 'question',
        AiWorkflowRun.wait_until < now).order_by(AiWorkflowRun.id).limit(500)).scalars().all()


def _expire_orphans(now):
    """Questions past their time that no run waits for (its run ended or is gone): expired; a test run's keeps
    `test`."""
    return db.session.execute(sa_text(
        "UPDATE ai_suggestion SET status = CASE WHEN status = 'open' THEN 'expired' ELSE status END, decided_at = :now "
        "WHERE kind = 'question' AND decided_at IS NULL AND status IN ('open', 'test') AND expires_at < :now "
        "AND NOT EXISTS (SELECT 1 FROM ai_workflow_run r WHERE r.id = ai_suggestion.run_id AND r.status = 'waiting' "
        "AND r.waiting_on->>'kind' = 'question' AND (r.waiting_on->>'suggestion_id')::bigint = ai_suggestion.id)"),
        {'now': now}).rowcount


def _prune(now):
    old = select(AiWorkflowRun.id).where(
        AiWorkflowRun.status.in_(aw.DONE_RUN_STATUSES),
        AiWorkflowRun.finished_at < now - datetime.timedelta(days=aw.KEEP_RUN_DAYS)).limit(PRUNE_BATCH)
    pruned = db.session.execute(delete(AiWorkflowRun).where(AiWorkflowRun.id.in_(old))).rowcount
    decided = select(AiSuggestion.id).where(
        ((AiSuggestion.status.in_(aw.DECIDED_STATUSES))
         & (AiSuggestion.decided_at < now - datetime.timedelta(days=aw.KEEP_DECIDED_SUGGESTION_DAYS)))
        | ((AiSuggestion.status == 'test')
           & (AiSuggestion.created_at < now - datetime.timedelta(days=aw.KEEP_RUN_DAYS)))).limit(PRUNE_BATCH)
    db.session.execute(delete(AiSuggestion).where(AiSuggestion.id.in_(decided)))
    return pruned


def tick():
    """What no event asks for: schedules that are due, Delays that are over, runs and AI steps a stopped worker left,
    runs whose wake-up message was lost, old runs. Returns the run ids woken."""
    now = utcnow()
    if not db.session.execute(sa_text('SELECT pg_try_advisory_xact_lock(CAST(:space AS integer), 0)'),
                              {'space': _LOCK_SPACE}).scalar():
        db.session.rollback()
        return []
    schedules = sc.claim_due(now) if switched_on() else []
    recovered = _recover_running(now)
    again, given_up = _recover_waiting(now)
    due = _questions_due(now)
    delayed = _delays_due(now)
    _prune(now)
    queued = db.session.execute(select(AiWorkflowRun.id).where(
        AiWorkflowRun.status == 'queued', AiWorkflowRun.claimed_at.is_(None)).order_by(AiWorkflowRun.id)
        .limit(500)).scalars().all()
    db.session.commit()
    for suggestion_id in due:
        settle_question(suggestion_id, None, None, now=now)
    _expire_orphans(now)
    db.session.commit()
    for run_id, step_id in given_up:
        _finish_ai(run_id, step_id, error='The AI step was sent %d times and no worker finished it.'
                   % aw.AI_STEP_ATTEMPTS)
    for run_id, step_id in again:
        _send_ai(run_id, step_id)
    fired = []
    for workflow_id, schedule in schedules:
        fired += sc.fire(workflow_id, schedule, now)
    woken = sorted(set(queued) | set(recovered) | set(delayed) | set(fired))
    wake(woken)
    return woken
