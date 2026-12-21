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

"""An event happened: store one delivery for every webhook that listens, then wake a worker (iris-ng 2026-12-14).

Two rules, the ones `business/notifications.py::notify()` follows and for the same reasons:

- **The delivery rows go in on a connection of their own**, never through the caller's session: a webhook must not
  commit a half-done change, and a caller's rollback must not lose an event that already happened.
- **Nothing here raises.** A save never fails because of a webhook.

The stored row is what counts. Waking a worker is a courtesy: when the broker is down the row waits, and the one-minute
task (`tasks.py`) finds it. Without a subscriber, a module hook's event costs two small queries.

The same events start AI workflows (`iris_engine/ai_workflows/triggers.py`): an event goes to the workflows that listen
to it as well as to the webhooks, with the same payload.
"""

import datetime
import json
import re
import time
import uuid

from sqlalchemy import text as sa_text
from sqlalchemy.exc import DBAPIError

from app import app
from app import db
from app.business.condition_eval import evaluate_tree
from app.iris_engine.webhooks import payload as pl
from app.models import webhook_vocab as wv

log = app.logger

# `{{ data.file }}`, not `data.file_name`
_WANTS_FILE = re.compile(r'\bdata\s*\.\s*file\b')
_DELETE_PREFIX, _DELETE_SUFFIX = 'on_preload_', '_delete'
_DELETE_OBJECT = {hook[len('on_postload_'):-len('_delete')]: e.object_type
                  for hook, e in wv.EVENT_BY_HOOK.items() if hook.endswith('_delete')}

# After a failed publish the next ones are skipped for a moment: with the broker unreachable each try can take
# seconds, and a burst of events would hold the request that makes them.
_BROKER_PAUSE = 30.0
_broker_down_until = 0.0

_SUBSCRIBERS = sa_text("""
    SELECT w.id, w.conditions, w.retry_for, w.hold_until, w.body_mode, w.body_template,
           (SELECT instance_url FROM server_settings ORDER BY id LIMIT 1) AS instance_url
      FROM webhook w WHERE w.is_enabled AND w.events @> CAST(:event AS jsonb) ORDER BY w.id""")

_INSERT = sa_text("""
    INSERT INTO webhook_delivery (delivery_uuid, webhook_id, kind, event, title, object_type, object_id, case_id,
                                  payload, status, attempts, next_attempt_at, deadline_at, created_at, created_by_id,
                                  resend_of_id)
    VALUES (:uuid, :webhook_id, :kind, :event, :title, :object_type, :object_id, :case_id, CAST(:payload AS json),
            'pending', 0, :now, :deadline, :now, :user_id, :resend_of) RETURNING id""")


def deadline(retry_for, now):
    """When a delivery is given up. Without retries an event still waits this long for its first attempt."""
    return now + datetime.timedelta(seconds=wv.RETRY_SECONDS.get(retry_for) or wv.FIRST_TRY_SECONDS)


def insert_delivery(conn, webhook_id, retry_for, payload, kind='event', user_id=None, resend_of=None):
    """One waiting delivery of `payload` (plain JSON types). Returns its id."""
    now = datetime.datetime.utcnow()
    case = payload.get('case') or {}
    object_id = payload.get('object_id')
    return conn.execute(_INSERT, {
        'uuid': str(uuid.uuid4()), 'webhook_id': webhook_id, 'kind': kind, 'event': payload['event'],
        'title': payload.get('title'), 'object_type': payload.get('object_type'),
        'object_id': object_id if isinstance(object_id, int) else None, 'case_id': case.get('id'),
        'payload': json.dumps(payload), 'now': now, 'deadline': deadline(retry_for, now), 'user_id': user_id,
        'resend_of': resend_of}).scalar()


def wake(webhook_ids):
    """Ask a worker to look at these webhooks now. Never raises, never waits for long."""
    global _broker_down_until
    if not webhook_ids or time.monotonic() < _broker_down_until:
        return
    from app.iris_engine.webhooks.tasks import task_send_webhook
    for webhook_id in webhook_ids:
        try:
            task_send_webhook.apply_async(args=[webhook_id], retry=False)
        except Exception as e:  # noqa: BLE001 - the one-minute task sends what waits
            _broker_down_until = time.monotonic() + _BROKER_PAUSE
            log.warning(f'webhooks: no worker could be reached ({e.__class__.__name__}); deliveries wait')
            return


def workflows_of(event, conn, guarded=True):
    """The AI workflows listening to `event`; [] when they cannot be read (an event is never lost for a webhook).

    `guarded` reads them in a savepoint, so that a failure leaves `conn` usable. A caller whose own connection is not
    read again after a failed lookup passes False and saves the savepoint's two statements (`emit_hook`, on every
    module hook)."""
    try:
        from app.iris_engine.ai_workflows import triggers
        if not guarded:
            return triggers.listening(conn, event)
        with conn.begin_nested():                           # a failure here leaves the connection usable
            return triggers.listening(conn, event)
    except Exception:  # noqa: BLE001
        log.exception('webhooks: the AI workflows listening to %s could not be read', event)
        return []


def _workflow_events(conn):
    try:
        from app.iris_engine.ai_workflows import triggers
        with conn.begin_nested():                           # the caller's own transaction, when a session asks
            return triggers.wanted_events(conn)
    except Exception:  # noqa: BLE001
        log.exception('webhooks: the events AI workflows listen to could not be read')
        return set()


def instance_url_of(conn):
    return conn.execute(sa_text('SELECT instance_url FROM server_settings ORDER BY id LIMIT 1')).scalar()


def hand_to_workflows(batches):
    """`[(workflows, payloads)]`: start the runs. Never raises."""
    if not batches:
        return []
    try:
        from app.iris_engine.ai_workflows import triggers
        return triggers.on_events([(flows, [pl.to_json(p)[0] for p in payloads]) for flows, payloads in batches])
    except Exception:  # noqa: BLE001
        log.exception('webhooks: saved events did not reach the AI workflows')
        return []


def _settle_session():
    """A read that failed inside the caller's transaction leaves it unusable. With nothing of the caller's waiting in
    it, start it afresh; otherwise the caller has to see the failure."""
    try:
        if not (db.session.new or db.session.dirty or db.session.deleted):
            db.session.rollback()
    except Exception:  # noqa: BLE001
        log.exception('webhooks: the session could not be reset')


def _deleted_object_type(hook_name):
    """The object type of `on_preload_<object>_delete`, else None. Plain string tests, no pattern (code scanning #59):
    the text between the two ends is looked up among the object names, each of them a word (letters, digits, `_`),
    so the answer is the one the pattern `on_preload_(<word>)_delete` gave."""
    if not (hook_name.startswith(_DELETE_PREFIX) and hook_name.endswith(_DELETE_SUFFIX)):
        return None
    return _DELETE_OBJECT.get(hook_name[len(_DELETE_PREFIX):-len(_DELETE_SUFFIX)])


def remember(hook_name, data):
    """`on_preload_<object>_delete`: keep what a deletion event says about the object, while it still exists."""
    object_type = _deleted_object_type(hook_name)
    if object_type is not None and isinstance(data, int):
        remember_deleted(object_type, [data])


def remember_deleted(object_type, object_ids):
    """Keep the description of objects about to be deleted, when a webhook listens. Never raises."""
    try:
        from flask import g
        from flask import has_app_context
        if not has_app_context():
            return
        with db.engine.connect() as conn:
            if conn.execute(_SUBSCRIBERS, {'event': json.dumps([object_type + '.deleted'])}).first() is None \
                    and not workflows_of(object_type + '.deleted', conn, guarded=False):
                return
        kept = g.setdefault('iris_webhook_deleted', {})
        with db.session.no_autoflush:
            for object_id in object_ids:
                obj = pl.load(object_type, object_id)
                if obj is None:
                    continue
                about = pl.describe(object_type, obj)
                if object_type == 'case':
                    # the case's content goes with the case: its name and number stay, as in the activity list
                    about['data'] = {k: about['data'].get(k) for k in ('case_id', 'case_uuid', 'soc_id', 'name')}
                about['path'] = None
                kept[(object_type, object_id)] = about
    except Exception as e:  # noqa: BLE001
        log.exception('webhooks: an object about to be deleted could not be described')
        if isinstance(e, DBAPIError):
            _settle_session()


def _remembered():
    from flask import g
    from flask import has_app_context
    return g.get('iris_webhook_deleted', {}) if has_app_context() else {}


def emit_hook(hook_name, data, case_id=None):
    """Called once by `call_modules_hook`, before the modules. Never raises."""
    try:
        if hook_name.startswith('on_preload_'):
            remember(hook_name, data)
            return 0
        entry = wv.EVENT_BY_HOOK.get(hook_name)
        if entry is None:
            return 0
        with db.engine.connect() as conn:
            subscribers = conn.execute(_SUBSCRIBERS, {'event': json.dumps([entry.name])}).all()
            # unguarded: after a failed lookup (flows == []) this connection is not read again
            flows = workflows_of(entry.name, conn, guarded=False)
            if not subscribers and not flows:
                return 0
            instance_url = subscribers[0].instance_url if subscribers else instance_url_of(conn)
        actor = pl.current_actor()
        try:
            found = pl.from_hook(entry, data, case_id, _remembered())
        except Exception as e:  # noqa: BLE001 - an object that cannot be described still happened
            log.exception(f'webhooks: the object of {entry.name} could not be described')
            if isinstance(e, DBAPIError):
                _settle_session()
            found = [({'object_id': data if isinstance(data, int) else None, 'object_name': None, 'case': None
                       if case_id is None else {'id': case_id, 'name': None}, 'customer': None, 'severity': None,
                       'tlp': None, 'data': {}, 'path': None}, None)]
        payloads = [pl.assemble(entry.name, about, actor, instance_url, comment=comment) for about, comment in found]
        report = data.get('file') if entry.object_type == 'report' and isinstance(data, dict) else None
        written = store(subscribers, payloads, report=report) if subscribers else 0
        hand_to_workflows([(flows, payloads)] if flows else [])
        return written
    except Exception:  # noqa: BLE001
        log.exception(f'webhooks: {hook_name} was not sent to any webhook')
        return 0


def store(subscribers, payloads, report=None):
    """One delivery per webhook whose conditions hold, for each payload; then wake a worker."""
    return store_all([(subscribers, payloads)], report=report)


def store_all(batches, report=None):
    """The same for several events, `[(subscribers, payloads)]`, in their order and in one transaction."""
    now = datetime.datetime.utcnow()
    to_wake, written = [], 0
    batches = [(subscribers, [pl.to_json(p)[0] for p in payloads]) for subscribers, payloads in batches]
    with db.engine.begin() as conn:
        for subscribers, plain in batches:
            for sub in subscribers:
                for item in plain:
                    if sub.conditions and not evaluate_tree(sub.conditions, item):
                        continue
                    if report is not None and sub.body_mode == 'template' \
                            and _WANTS_FILE.search(sub.body_template or ''):
                        fits = len(report) <= wv.FILE_MAX
                        item = dict(item, data=dict(item['data'], file=report if fits else None,
                                                    file_left_out=not fits))
                    insert_delivery(conn, sub.id, sub.retry_for, item)
                    written += 1
                    if sub.id not in to_wake and (sub.hold_until is None or sub.hold_until <= now):
                        to_wake.append(sub.id)
    wake(to_wake)
    return written


def send_by_hand(webhook, menu, objects, user_id):
    """One delivery for each object somebody chose in an item menu; returns how many. The webhook's conditions are not
    asked: a person decided. Raises what goes wrong, for that person to see."""
    instance_url = _instance_url()
    actor = pl.current_actor()
    payloads = [manual_event(menu, obj, actor, instance_url) for obj in objects]
    with db.engine.begin() as conn:
        for item in payloads:
            insert_delivery(conn, webhook.id, webhook.retry_for, item, kind='manual', user_id=user_id)
    wake([webhook.id])
    return len(payloads)


def _instance_url():
    return db.session.scalar(sa_text('SELECT instance_url FROM server_settings ORDER BY id LIMIT 1'))


def manual_event(menu, obj, actor=None, instance_url=None):
    """The event of one object somebody chose in an item menu ("Sent by hand"), as plain JSON: what a webhook's
    delivery carries, and the trigger of an AI workflow run from that menu."""
    object_type = wv.MANUAL_OBJECT[menu]
    if instance_url is None:
        instance_url = _instance_url()
    if actor is None:
        actor = pl.current_actor()
    with db.session.no_autoflush:
        return pl.to_json(pl.assemble(
            wv.MANUAL_EVENT_PREFIX + menu, dict(pl.describe(object_type, obj), object_type=object_type), actor,
            instance_url, label=wv.MANUAL_LABEL, phrase=wv.MANUAL_PHRASE))[0]


def manual_object(menu, obj):
    """(id, case id or None) of an object of an item menu."""
    kind = pl.KINDS[wv.MANUAL_OBJECT[menu]]
    return getattr(obj, kind.pk), (getattr(obj, kind.case) if kind.case else None)


def subscribers_of(event, conn):
    return conn.execute(_SUBSCRIBERS, {'event': json.dumps([event])}).all()


def wanted_events(conn):
    """Every event an enabled webhook or a switched-on AI workflow listens to (two queries for a whole commit's worth
    of events)."""
    return {row[0] for row in conn.execute(sa_text(
        'SELECT DISTINCT jsonb_array_elements_text(events) FROM webhook WHERE is_enabled'))} | _workflow_events(conn)
