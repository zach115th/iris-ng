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

"""Scheduled AI workflows (iris-ng 2026-12-16).

A trigger's schedule is copied to `ai_workflow.schedule` when the workflow is saved, with the time it fires next
(`schedule_next_at`, UTC). The one-minute task claims the workflows that are due under its lock (`claim_due`), moves
their next time on in the same commit, then fires each (`fire`): it reads the open cases (the ones idle longest first)
or open alerts (the ones waiting longest first), up to SCHEDULE_SCAN_MAX, keeps those the schedule's condition matches
and starts one run each, at most `max_targets`. A firing missed while no worker ran is not made up: the next time is
the next one after now.

What the condition reads about each case or alert is `record()` (SCHEDULE_FIELDS); the run keeps it as
`trigger.record`.
"""

import datetime

from sqlalchemy import select
from sqlalchemy import text as sa_text

from app import app
from app import db
from app.business.condition_eval import evaluate_tree
from app.iris_engine.ai_workflows import graph as gr
from app.models import ai_workflow_vocab as aw
from app.models.models import AiWorkflow

log = app.logger

_STOP_REASONS = ('off', 'hourly_cap', 'daily_budget')      # no other case or alert would start either

_OPEN_CASES = sa_text("""
    SELECT c.case_id, c.name, c.soc_id, cl.name AS customer, s.state_name, c.status_id, sv.severity_name,
           cc.name AS classification, u.name AS owner, c.open_date, c.initial_date,
           (SELECT max(ua.activity_date) FROM user_activity ua WHERE ua.case_id = c.case_id) AS last_activity,
           (SELECT string_agg(t.tag_title, ',' ORDER BY t.tag_title) FROM case_tags ct JOIN tags t ON t.id = ct.tag_id
             WHERE ct.case_id = c.case_id) AS tags
      FROM cases c
      LEFT JOIN client cl ON cl.client_id = c.client_id
      LEFT JOIN case_state s ON s.state_id = c.state_id
      LEFT JOIN severities sv ON sv.severity_id = c.severity_id
      LEFT JOIN case_classification cc ON cc.id = c.classification_id
      LEFT JOIN "user" u ON u.id = c.owner_id
     WHERE c.close_date IS NULL
     ORDER BY last_activity ASC NULLS FIRST, c.case_id ASC
     LIMIT :scan""")

_OPEN_ALERTS = sa_text("""
    SELECT a.alert_id, a.alert_title, cl.name AS customer, st.status_name, sv.severity_name,
           cc.name AS classification, u.name AS owner, a.alert_source, a.alert_tags, a.alert_creation_time
      FROM alerts a
      LEFT JOIN client cl ON cl.client_id = a.alert_customer_id
      LEFT JOIN alert_status st ON st.status_id = a.alert_status_id
      LEFT JOIN severities sv ON sv.severity_id = a.alert_severity_id
      LEFT JOIN case_classification cc ON cc.id = a.alert_classification_id
      LEFT JOIN "user" u ON u.id = a.alert_owner_id
     WHERE st.status_name IS NULL OR NOT (st.status_name = ANY(:finished))
     ORDER BY a.alert_creation_time ASC, a.alert_id ASC
     LIMIT :scan""")


# ------------------------------------------------------------------------------ when

def next_at(schedule, after):
    """The first time after `after` (naive UTC) the schedule fires: every N minutes on the marks counted from
    midnight UTC, or daily at HH:MM UTC."""
    midnight = after.replace(hour=0, minute=0, second=0, microsecond=0)
    if (schedule or {}).get('every') == 'daily':
        minutes = gr.clock(schedule.get('at'))
        at = midnight + datetime.timedelta(minutes=minutes if minutes is not None else gr.clock(aw.SCHEDULE_AT_DEFAULT))
        return at if at > after else at + datetime.timedelta(days=1)
    step = (schedule or {}).get('minutes')
    if step not in aw.SCHEDULE_MINUTES:
        step = aw.SCHEDULE_MINUTES_DEFAULT
    passed = int((after - midnight).total_seconds() // 60)
    return midnight + datetime.timedelta(minutes=(passed // step + 1) * step)


def describe(schedule):
    """The schedule in words, for the list: the editor's own words (IrisWorkflowCore.scheduleWords), so the list and
    the canvas say the same, e.g. "daily at 08:00 UTC on open cases" - lower case, as the list writes it after the events
    ("...; daily at 08:00 UTC on open cases; by hand")."""
    if not schedule:
        return None
    what = dict(aw.SCHEDULE_TARGETS).get(schedule.get('targets'), 'open cases').lower()
    if schedule.get('every') == 'daily':
        return 'daily at %s UTC on %s' % (schedule.get('at') or aw.SCHEDULE_AT_DEFAULT, what)
    step = schedule.get('minutes') or aw.SCHEDULE_MINUTES_DEFAULT
    every = ('every %d minutes' % step) if step < 60 else ('every hour' if step == 60 else 'every %d hours' % (step // 60))
    return '%s on %s' % (every, what)


# ------------------------------------------------------------------------------ what

def _days(since, now):
    if since is None:
        return None
    if not isinstance(since, datetime.datetime):
        since = datetime.datetime.combine(since, datetime.time())
    return max(0, (now - since).days)


def _tags(text):
    return [t.strip() for t in (text or '').split(',') if t.strip()]


def case_record(row, now):
    from app.business.case_header import outcome_label
    opened = row.open_date or row.initial_date
    return {
        'id': row.case_id, 'name': row.name, 'soc_id': row.soc_id or None, 'customer': row.customer,
        'state': row.state_name, 'outcome': outcome_label(row.status_id), 'severity': row.severity_name,
        'classification': row.classification, 'owner': row.owner, 'tags': _tags(row.tags),
        'open_days': _days(opened, now), 'idle_days': _days(row.last_activity or opened, now),
    }


def alert_record(row, now):
    created = row.alert_creation_time
    return {
        'id': row.alert_id, 'title': row.alert_title, 'customer': row.customer, 'status': row.status_name,
        'severity': row.severity_name, 'classification': row.classification, 'owner': row.owner,
        'source': row.alert_source, 'tags': _tags(row.alert_tags),
        'age_hours': None if created is None else max(0, int((now - created).total_seconds() // 3600)),
        'age_days': _days(created, now),
    }


def records(targets, now):
    """[(entity type, id, record)] of the open cases or alerts, in the order a schedule takes them."""
    if targets == 'alerts':
        from app.models.alert_queue_vocab import FINISHED_STATUSES
        rows = db.session.execute(_OPEN_ALERTS, {'finished': list(FINISHED_STATUSES),
                                                 'scan': aw.SCHEDULE_SCAN_MAX}).all()
        return [('alert', r.alert_id, alert_record(r, now)) for r in rows]
    rows = db.session.execute(_OPEN_CASES, {'scan': aw.SCHEDULE_SCAN_MAX}).all()
    return [('case', r.case_id, case_record(r, now)) for r in rows]


def matching(schedule, now):
    """The records the schedule's condition keeps, at most `max_targets`."""
    condition = schedule.get('condition')
    limit = schedule.get('max_targets') or aw.SCHEDULE_TARGETS_DEFAULT
    out = []
    for entity_type, entity_id, record in records(schedule.get('targets') or 'cases', now):
        if condition and not evaluate_tree(condition, record):
            continue
        out.append((entity_type, entity_id, record))
    return out[:limit] if limit else out


# ------------------------------------------------------------------------------ firing

def claim_due(now):
    """The workflows whose schedule is due, their next time moved on (the caller commits): [(id, schedule)]. Called
    under the one-minute task's lock, and only while AI workflows are switched on."""
    rows = db.session.execute(select(AiWorkflow).where(
        AiWorkflow.is_enabled.is_(True), AiWorkflow.schedule_next_at.isnot(None), AiWorkflow.schedule_next_at <= now
    ).order_by(AiWorkflow.schedule_next_at, AiWorkflow.id).limit(aw.SCHEDULES_PER_TICK)
        .with_for_update(skip_locked=True)).scalars().all()
    due = []
    for wf in rows:
        if not wf.schedule:
            wf.schedule_next_at = None
            continue
        wf.schedule_last_at = now
        wf.schedule_next_at = next_at(wf.schedule, now)
        due.append((wf.id, dict(wf.schedule)))
    return due


def fire(workflow_id, schedule, now):
    """Start the runs of one firing. Never raises; returns the run ids (the caller wakes them)."""
    from app.iris_engine.ai_workflows import triggers as tg
    started = []
    try:
        fired = now.replace(microsecond=0).isoformat() + 'Z'
        for entity_type, entity_id, record in matching(schedule, now):
            title = 'Scheduled run on %s #%s' % (entity_type, entity_id)
            result = tg.start_run(workflow_id, 'schedule', entity_type, entity_id, payload={
                'event': 'schedule', 'title': title, 'fired_at': fired, 'schedule': describe(schedule),
                'record': record})
            if result:
                started.append(result.run_id)
            elif result.reason in _STOP_REASONS:
                break
    except Exception:  # noqa: BLE001 - one workflow's schedule never stops the others
        db.session.rollback()
        log.exception(f'ai workflows: the schedule of workflow {workflow_id} did not fire')
    return started
