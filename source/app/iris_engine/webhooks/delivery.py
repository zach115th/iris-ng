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

"""Getting stored deliveries out: one webhook at a time, again and again until each ends (iris-ng 2026-12-14).

- **One drain per webhook.** `drain()` holds a PostgreSQL advisory lock on its own connection, so a webhook's requests
  never overlap however many workers there are, while different webhooks run side by side.
- **A row is claimed before its request** (`sending`, one atomic UPDATE) and the outcome is written after it. A worker
  that dies in between leaves the row in `sending`; the one-minute task takes it up again. The receiver can get the
  same event twice, never an event that IRIS forgot: `X-IRIS-Delivery` stays the same, so it can tell.
- **A receiver that is down is left alone.** A failure worth repeating holds the whole webhook, longer each time, and
  only one request is tried when the hold ends. What waits is given up at its own deadline.
- **One alert per outage**: when a webhook starts failing (three failures in a row, or one event given up) and when it
  works again.

All times are naive UTC made in Python, never the database's now().
"""

import datetime
import json
import time
from collections import namedtuple

from sqlalchemy import delete
from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy import text as sa_text
from sqlalchemy import update

from app import app
from app import db
from app.iris_engine.webhooks import render
from app.iris_engine.webhooks import sender
from app.iris_engine.webhooks.emit import insert_delivery
from app.iris_engine.webhooks.emit import wake
from app.iris_engine.webhooks.secret_box import SecretUnreadable
from app.models import webhook_vocab as wv
from app.models.models import Webhook
from app.models.models import WebhookDelivery

log = app.logger

_W = Webhook.__table__
_D = WebhookDelivery.__table__

_LOCK_SPACE = 871_231_146                 # pg advisory locks: (this, webhook id)
DRAIN_SECONDS = 60                        # then the worker gets back to its other tasks and a new drain is queued
GRACE = datetime.timedelta(minutes=10)    # the last try of a delivery is due AT its deadline
PRUNE_BATCH = 5000

SECRET_ERROR = ('A stored password, token or secret cannot be read any more, because the server\'s secret key changed. '
                'Enter it again in the webhook.')
OFF_ERROR = 'The webhook was switched off.'
STOPPED_ERROR = 'The worker stopped while sending. It is not known whether the receiver got the request.'
NO_WORKER_ERROR = 'Given up: it could not be sent in time.'

Change = namedtuple('Change', 'webhook_id name state reason waiting')      # state: failing / recovered


def utcnow():
    return datetime.datetime.utcnow()


def _failure(error, retry):
    return sender.Result(False, None, error, retry, None, None, 0)


def attempt(webhook, delivery_uuid, payload, proxies_of=None):
    """Build and send one request. Returns (Result, the log's view of the request or None); never raises."""
    from app.iris_engine.keystore import Keys
    view = None
    keys = Keys.for_webhooks()
    try:
        spec = render.spec_of(webhook)
        prepared = render.prepare(spec, payload, str(delivery_uuid), keys=keys)
        view = prepared.view
        result = sender.send(prepared, webhook.timeout_seconds, webhook.verify_tls,
                             sender.proxies_for(prepared.url, webhook.use_proxy, proxies_of), prepared.secrets)
        keys.touch()
        return result, view
    except SecretUnreadable:
        return _failure(SECRET_ERROR, True), view
    except render.RenderError as e:     # a keystore entry missing, unreadable or not allowed there waits as a secret does
        return _failure(str(e), render.keystore_problem(e)), view
    except Exception as e:  # noqa: BLE001 - one event must not stop the ones behind it
        log.exception('webhooks: a request could not be built or sent')
        return _failure('The request could not be built (%s).' % e.__class__.__name__, False), view


def _storable(value):
    """A request / reply as jsonb takes it."""
    if isinstance(value, str):
        return value.replace('\x00', '').encode('utf-8', 'replace').decode('utf-8')
    if isinstance(value, dict):
        return {k: _storable(v) for k, v in value.items()}
    return value


def _entry(now, result):
    return [{'at': now.replace(microsecond=0).isoformat() + 'Z', 'status': result.status,
             'error': _storable(result.error), 'duration_ms': result.duration_ms}]


def without_file(payload):
    """A generated report is kept only until its delivery ends."""
    data = (payload or {}).get('data')
    if isinstance(data, dict) and data.get('file'):
        return dict(payload, data=dict(data, file=None, file_left_out=True))
    return payload


def _reason(result):
    """Why it failed, for an alert: never an address."""
    return 'the receiver answered %d' % result.status if result.status is not None else (result.error or 'unknown')


# ------------------------------------------------------------------------------ a webhook's own state

def _waiting(conn, webhook_id):
    return conn.execute(select(func.count()).select_from(_D).where(
        _D.c.webhook_id == webhook_id, _D.c.status.in_(wv.WAITING_STATUSES))).scalar()


def _note_failure(conn, webhook_id, now, reason, final, hold=None, answered=True):
    """Count a failure; `hold` = seconds to leave the receiver alone, none when it answered and only refused this one
    event. `answered=False`: nothing was asked of it, its hold stays. Returns a Change when an alert is due."""
    hook = conn.execute(select(_W).where(_W.c.id == webhook_id).with_for_update()).first()
    if hook is None:
        return None
    since = hook.first_failed_at or now
    values = {'consecutive_failures': hook.consecutive_failures + 1, 'first_failed_at': since}
    if hold:
        values.update(hold_count=hook.hold_count + 1, hold_until=now + datetime.timedelta(seconds=hold))
    elif answered:
        values.update(hold_count=0, hold_until=None)
    change = None
    if hook.failing_since is None and (final or values['consecutive_failures'] >= wv.FAILING_AFTER):
        values['failing_since'] = since
        if hook.notified_at is None or (now - hook.notified_at).total_seconds() >= wv.NOTIFY_AGAIN_SECONDS:
            values['notified_at'] = now
            change = Change(webhook_id, hook.name, 'failing', reason, _waiting(conn, webhook_id))
    conn.execute(update(_W).where(_W.c.id == webhook_id).values(**values))
    return change


def _note_success(conn, webhook_id, now):
    hook = conn.execute(select(_W).where(_W.c.id == webhook_id).with_for_update()).first()
    if hook is None or (hook.consecutive_failures == 0 and hook.hold_until is None and hook.failing_since is None):
        return None
    conn.execute(update(_W).where(_W.c.id == webhook_id).values(
        consecutive_failures=0, hold_count=0, hold_until=None, first_failed_at=None, failing_since=None))
    if hook.failing_since is None:
        return None
    # the receiver is back: what failed while it was down need not sit out its own long wait
    conn.execute(update(_D).where(_D.c.webhook_id == webhook_id, _D.c.status == 'retrying',
                                  _D.c.next_attempt_at > now).values(next_attempt_at=now))
    if hook.notified_at is None or hook.notified_at < hook.failing_since:
        return None                                                        # nobody was told that it failed
    return Change(webhook_id, hook.name, 'recovered', None, _waiting(conn, webhook_id))


def announce(changes):
    """The bell and the email, after the transaction. `notify()` never raises."""
    changes = [c for c in changes if c is not None]
    if not changes:
        return
    from app.business.notifications import notify
    with db.engine.connect() as conn:
        admins = [row[0] for row in conn.execute(sa_text(
            'SELECT DISTINCT u.id FROM "user" u JOIN user_group ug ON ug.user_id = u.id '
            'JOIN groups g ON g.group_id = ug.group_id '
            'WHERE u.active AND NOT COALESCE(u.is_service_account, false) AND (g.group_permissions & 2) <> 0'))]
    for c in changes:
        waiting = '' if not c.waiting else ' %d %s waiting.' % (c.waiting, 'event is' if c.waiting == 1
                                                                else 'events are')
        if c.state == 'failing':
            title = 'Webhook failing: %s' % c.name
            reason = (c.reason or 'unknown').rstrip('.')
            body = 'IRIS could not deliver to the webhook "%s": %s.%s' % (c.name, reason[:1].lower() + reason[1:],
                                                                         waiting)
        else:
            title = 'Webhook working again: %s' % c.name
            body = 'The webhook "%s" delivers again.%s' % (c.name, waiting)
        notify('webhook_failing', admins, title, body=body, object_type='webhook', object_id=c.webhook_id,
               url='/manage/webhooks?webhook=%d&tab=deliveries' % c.webhook_id)


# ------------------------------------------------------------------------------ one delivery

def _claim(conn, webhook_id, now):
    """The next row to send, marked `sending`; None when nothing is due. Fewest attempts first: one event the receiver
    cannot take does not stand in front of the others."""
    due = select(_D.c.id).join(_W, _W.c.id == _D.c.webhook_id).where(
        _D.c.webhook_id == webhook_id, _D.c.status.in_(wv.WAITING_STATUSES), _D.c.next_attempt_at <= now,
        _W.c.is_enabled, (_W.c.hold_until.is_(None)) | (_W.c.hold_until <= now)
    ).order_by(_D.c.attempts, _D.c.id).limit(1).with_for_update(of=_D, skip_locked=True).scalar_subquery()
    return conn.execute(update(_D).where(_D.c.id == due).values(
        status='sending', attempts=_D.c.attempts + 1, claimed_at=now).returning(_D)).first()


def _finish(conn, webhook, row, result, view):
    """Write what happened to a claimed row and to its webhook. Returns a Change or None."""
    now = utcnow()
    values = {'attempt_log': _D.c.attempt_log + _entry(now, result), 'request': _storable(view),
              'response': _storable(result.reply), 'response_status': result.status, 'error': _storable(result.error),
              'claimed_at': None}
    again = not result.ok and result.retry and webhook.retry_for != 'none' and now < row.deadline_at
    if again:
        wait = max(wv.WAITS[min(row.attempts, len(wv.WAITS)) - 1], result.retry_after or 0)
        values.update(status='retrying',
                      next_attempt_at=min(now + datetime.timedelta(seconds=wait), row.deadline_at))
    else:
        values.update(status='delivered' if result.ok else 'failed', finished_at=now, next_attempt_at=None,
                      payload=without_file(row.payload))
    written = conn.execute(update(_D).where(_D.c.id == row.id, _D.c.status == 'sending',
                                            _D.c.claimed_at == row.claimed_at).values(**values))
    if not written.rowcount:
        return None                       # taken up by the one-minute task meanwhile, or gone with its webhook
    if not again:
        conn.execute(delete(_D).where(_D.c.id == row.id, _D.c.purge_when_done))
    if result.ok:
        return _note_success(conn, webhook.id, now)
    hold = None
    if result.retry:
        hold = max(wv.WAITS[min(webhook.hold_count, len(wv.WAITS) - 1)], result.retry_after or 0)
        if again:                         # the last try of a delivery at its deadline is not held back
            hold = min(hold, max((row.deadline_at - now).total_seconds(), 1))
    return _note_failure(conn, webhook.id, now, _reason(result), final=not again, hold=hold)


def skip_waiting(conn, webhook_id, reason=OFF_ERROR):
    """A webhook that is switched off sends nothing that was waiting. Returns how many."""
    now = utcnow()
    count = conn.execute(update(_D).where(
        _D.c.webhook_id == webhook_id, _D.c.status.in_(wv.WAITING_STATUSES)).values(
        status='skipped', finished_at=now, next_attempt_at=None, error=reason)).rowcount
    conn.execute(delete(_D).where(_D.c.webhook_id == webhook_id, _D.c.status == 'skipped', _D.c.purge_when_done))
    return count


def _expire(conn, now, webhook_id=None):
    """Give up what waited past its deadline. Returns the Changes."""
    late = [_D.c.status.in_(wv.WAITING_STATUSES), _D.c.deadline_at < now - GRACE]
    if webhook_id is not None:
        late.append(_D.c.webhook_id == webhook_id)
    changes = []
    for wid in sorted(set(conn.execute(select(_D.c.webhook_id).where(*late)).scalars())):
        hook = conn.execute(select(_W).where(_W.c.id == wid)).first()
        error = NO_WORKER_ERROR
        if hook is not None and hook.first_failed_at is not None:
            error = 'Given up: the webhook has been failing since %s UTC.' % \
                    hook.first_failed_at.strftime('%Y-%m-%d %H:%M')
        conn.execute(update(_D).where(*late, _D.c.webhook_id == wid).values(
            status='failed', finished_at=now, next_attempt_at=None, error=error))
        conn.execute(delete(_D).where(_D.c.webhook_id == wid, _D.c.status == 'failed', _D.c.purge_when_done))
        if hook is not None:
            changes.append(_note_failure(conn, wid, now, 'events waited too long and were given up', True,
                                         answered=False))
    return changes


def _proxies(conn):
    return conn.execute(sa_text('SELECT http_proxy, https_proxy FROM server_settings ORDER BY id LIMIT 1')).first()


def _is_due(conn, webhook_id):
    now = utcnow()
    return conn.execute(select(_D.c.id).join(_W, _W.c.id == _D.c.webhook_id).where(
        _D.c.webhook_id == webhook_id, _D.c.status.in_(wv.WAITING_STATUSES), _D.c.next_attempt_at <= now,
        _W.c.is_enabled, (_W.c.hold_until.is_(None)) | (_W.c.hold_until <= now)).limit(1)).first() is not None


def drain(webhook_id, seconds=DRAIN_SECONDS):
    """Send everything that is due for one webhook. Returns how many requests were made."""
    sent, started = 0, time.monotonic()
    with db.engine.connect() as conn:
        with conn.begin():
            locked = conn.execute(sa_text('SELECT pg_try_advisory_lock(:space, :id)'),
                                  {'space': _LOCK_SPACE, 'id': webhook_id}).scalar()
        if not locked:
            return 0                                       # whoever holds it looks again after letting go
        try:
            with conn.begin():
                proxies = _proxies(conn)
                changes = _expire(conn, utcnow(), webhook_id)
            announce(changes)
            while time.monotonic() - started < seconds:
                with conn.begin():
                    row = _claim(conn, webhook_id, utcnow())
                    webhook = None if row is None else conn.execute(select(_W).where(_W.c.id == webhook_id)).first()
                if row is None or webhook is None:
                    break
                result, view = attempt(webhook, row.delivery_uuid, row.payload, proxies)
                with conn.begin():
                    change = _finish(conn, webhook, row, result, view)
                sent += 1
                announce([change])
        finally:
            with conn.begin():
                conn.execute(sa_text('SELECT pg_advisory_unlock(:space, :id)'),
                             {'space': _LOCK_SPACE, 'id': webhook_id})
        # an event stored after the last claim found the lock taken: its own wake-up came to nothing
        with conn.begin():
            more = _is_due(conn, webhook_id)
    if more:
        wake([webhook_id])
    return sent


def send_test(webhook_id, payload, user_id=None):
    """One request now, in this process, whether the webhook is on or not. Returns the delivery's id. Not repeated and
    not counted when it fails; when it works, an outage is over."""
    now = utcnow()
    with db.engine.begin() as conn:
        delivery_id = insert_delivery(conn, webhook_id, 'none', payload, kind='test', user_id=user_id)
        row = conn.execute(update(_D).where(_D.c.id == delivery_id).values(
            status='sending', attempts=1, claimed_at=now).returning(_D)).first()
        webhook = conn.execute(select(_W).where(_W.c.id == webhook_id)).first()
        proxies = _proxies(conn)
    result, view = attempt(webhook, row.delivery_uuid, row.payload, proxies)
    change, now = None, utcnow()
    with db.engine.begin() as conn:
        conn.execute(update(_D).where(_D.c.id == delivery_id).values(
            status='delivered' if result.ok else 'failed', finished_at=now, claimed_at=None, next_attempt_at=None,
            attempt_log=_entry(now, result), request=_storable(view), response=_storable(result.reply),
            response_status=result.status, error=_storable(result.error), payload=without_file(row.payload)))
        if result.ok:
            change = _note_success(conn, webhook_id, now)
    announce([change])
    if result.ok:
        wake([webhook_id])
    return delivery_id


def resend(delivery_id, user_id=None):
    """A new delivery of the same event, with the webhook's settings of now. Returns its id, or None."""
    with db.engine.begin() as conn:
        row = conn.execute(select(_D).where(_D.c.id == delivery_id)).first()
        webhook = None if row is None else conn.execute(select(_W).where(_W.c.id == row.webhook_id)).first()
        if webhook is None or row.payload is None:
            return None
        new_id = insert_delivery(conn, webhook.id, webhook.retry_for, row.payload, kind='resend', user_id=user_id,
                                 resend_of=row.id)
        conn.execute(update(_W).where(_W.c.id == webhook.id).values(hold_until=None))
    wake([webhook.id])
    return new_id


# ------------------------------------------------------------------------------ once a minute

def _reclaim(conn, now):
    """Rows a worker left in `sending`. With retries off (or a test) it is not sent twice."""
    stale = [_D.c.status == 'sending', _D.c.claimed_at < now - datetime.timedelta(seconds=wv.STALE_SENDING_SECONDS)]
    entry = [{'at': now.replace(microsecond=0).isoformat() + 'Z', 'status': None, 'error': STOPPED_ERROR,
              'duration_ms': None}]
    once = (_D.c.kind == 'test') | _D.c.webhook_id.in_(select(_W.c.id).where(_W.c.retry_for == 'none'))
    values = {'attempt_log': _D.c.attempt_log + entry, 'error': STOPPED_ERROR, 'claimed_at': None}
    conn.execute(update(_D).where(*stale, once).values(status='failed', finished_at=now, next_attempt_at=None,
                                                       **values))
    conn.execute(update(_D).where(*stale).values(status='retrying', next_attempt_at=now, **values))


def _prune(conn, now):
    old = select(_D.c.id).where(_D.c.status.in_(wv.DONE_STATUSES), _D.c.purge_when_done
                                | (_D.c.created_at < now - datetime.timedelta(days=wv.KEEP_DAYS))).limit(PRUNE_BATCH)
    return conn.execute(delete(_D).where(_D.c.id.in_(old))).rowcount


def tick():
    """What no event asks for: rows a stopped worker left, deadlines, waits that ended, old log lines."""
    now = utcnow()
    with db.engine.begin() as conn:
        if not conn.execute(sa_text('SELECT pg_try_advisory_xact_lock(:space, 0)'), {'space': _LOCK_SPACE}).scalar():
            return []                                      # the one before is still at it
        _reclaim(conn, now)
        changes = _expire(conn, now)
        for webhook_id in conn.execute(select(_D.c.webhook_id).join(_W, _W.c.id == _D.c.webhook_id).where(
                _D.c.status.in_(wv.WAITING_STATUSES), _W.c.is_enabled.is_(False)).distinct()).scalars().all():
            skip_waiting(conn, webhook_id)
        _prune(conn, now)
        due = conn.execute(select(_D.c.webhook_id).join(_W, _W.c.id == _D.c.webhook_id).where(
            _D.c.status.in_(wv.WAITING_STATUSES), _D.c.next_attempt_at <= now, _W.c.is_enabled,
            (_W.c.hold_until.is_(None)) | (_W.c.hold_until <= now)).distinct()).scalars().all()
    announce(changes)
    wake(due)
    return due
