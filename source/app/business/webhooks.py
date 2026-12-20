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

"""IRIS's own webhooks: what an administrator configures (iris-ng 2026-12-14; Settings -> Webhooks).

The sending side is `iris_engine/webhooks/`. Here: the rules a saved webhook obeys, what the API shows of one, and its
delivery log. Three things are never returned: passwords, secret values (only that one is set) and the full address
outside the editor (many services put their key in it). Activity lines name the webhook, nothing else.
"""

import datetime
import re
from urllib.parse import urlsplit

from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy import text as sa_text
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError

from app import db
from app.business.condition_eval import evaluate_tree
from app.business.condition_eval import validate_tree
from app.iris_engine.keystore import ref_name
from app.iris_engine.keystore import template_refs
from app.iris_engine.utils.instance_url import clean_instance_url
from app.iris_engine.webhooks import delivery
from app.iris_engine.webhooks import emit
from app.iris_engine.webhooks import legacy
from app.iris_engine.webhooks import presets
from app.iris_engine.webhooks import render
from app.iris_engine.webhooks import samples
from app.iris_engine.webhooks.emit import wake
from app.iris_engine.webhooks.payload import current_actor
from app.iris_engine.webhooks.secret_box import MASK
from app.iris_engine.webhooks.secret_box import SecretUnreadable
from app.iris_engine.webhooks.secret_box import readable
from app.iris_engine.webhooks.secret_box import seal
from app.models import webhook_vocab as wv
from app.models.models import IrisModule
from app.models.models import ServerSettings
from app.models.models import Webhook
from app.models.models import WebhookDelivery

PAGE_MAX = 100
_CONTROL = re.compile(r'[\x00-\x08\x0a-\x1f\x7f]')
_RESERVED_HEADERS = {'host', 'content-length', 'transfer-encoding', 'connection', 'te', 'trailer', 'upgrade', 'expect',
                     'proxy-authorization', 'proxy-connection', 'keep-alive'}


class WebhookError(Exception):
    """Told to the administrator. `field` names the part of the editor it is about."""

    def __init__(self, message, status=400, field=None):
        super().__init__(message)
        self.message, self.status, self.field = message, status, field


def _iso(value):
    """Stored datetimes are naive UTC: say so."""
    return value.replace(microsecond=0).isoformat() + 'Z' if value is not None else None


# ------------------------------------------------------------------------------ the editor's vocabulary

def vocab():
    return {
        'groups': [{'key': key, 'label': label, 'events': [
            {'name': e.name, 'label': e.label} for e in wv.EVENTS if e.group == key]} for key, label in wv.GROUPS],
        'manual_types': [{'key': t, 'label': label} for t, _o, label in wv.MANUAL_TYPES],
        'methods': list(wv.METHODS), 'bodyless_methods': list(wv.BODYLESS_METHODS),
        'retry_policies': [{'key': k, 'label': label} for k, label, _s in wv.RETRY_POLICIES],
        'presets': [dict(p) for p in presets.PRESETS],
        'variables': [{'name': n, 'about': a} for n, a in presets.VARIABLES],
        'condition_fields': list(presets.CONDITION_FIELDS),
        'defaults': {'method': 'POST', 'timeout_seconds': wv.TIMEOUT_DEFAULT, 'retry_for': wv.DEFAULT_RETRY,
                     'content_type': wv.DEFAULT_CONTENT_TYPE},
        'limits': {'name': wv.NAME_MAX, 'label': wv.LABEL_MAX, 'url': wv.URL_MAX, 'value': wv.VALUE_MAX,
                   'pairs': wv.PAIRS_MAX, 'template': wv.TEMPLATE_MAX, 'timeout_min': wv.TIMEOUT_MIN,
                   'timeout_max': wv.TIMEOUT_MAX, 'webhooks': wv.WEBHOOKS_MAX, 'keep_days': wv.KEEP_DAYS},
    }


# ------------------------------------------------------------------------------ reading

def _host(url):
    return urlsplit(url or '').netloc or None


def _ref(value):
    """`{{ key('NAME') }}` as a secret field stores it (a name, not a secret: shown as written), else None."""
    return value.strip() if ref_name(value) else None


def _readable(value):
    return _ref(value) is not None or readable(value)


def _pairs_out(items):
    """Headers / query values for the editor: a secret one says only that it is set, and whether it still opens; one
    that names a keystore entry shows that name."""
    out = []
    for p in items or []:
        if p.get('secret'):
            out.append({'name': p['name'], 'secret': True, 'value': _ref(p.get('value')), 'set': True,
                        'readable': _readable(p.get('value'))})
        else:
            out.append({'name': p['name'], 'secret': False, 'value': p.get('value') or ''})
    return out


def _lost_secrets(w):
    """The stored secrets SECRET_KEY no longer opens, in words."""
    lost = [] if _readable(w.auth_secret) else ['the password or token']
    lost += [] if _readable(w.signing_secret) else ['the signing secret']
    lost += ['the value of %s' % p['name'] for p in list(w.headers or []) + list(w.query_values or [])
             if p.get('secret') and not _readable(p.get('value'))]
    return lost


_STATS = sa_text("""
    SELECT d.webhook_id, count(*) FILTER (WHERE d.status IN ('pending', 'sending', 'retrying')) AS waiting,
           count(*) FILTER (WHERE d.status = 'delivered' AND d.finished_at >= :since) AS delivered,
           count(*) FILTER (WHERE d.status = 'failed' AND d.finished_at >= :since) AS failed,
           max(d.id) FILTER (WHERE d.attempts > 0) AS last_id
      FROM webhook_delivery d WHERE CAST(:ids AS bigint[]) IS NULL OR d.webhook_id = ANY(CAST(:ids AS bigint[]))
     GROUP BY d.webhook_id""")


def _stats(ids=None):
    """{webhook id: figures of its log}; two statements for the whole list."""
    since = datetime.datetime.utcnow() - datetime.timedelta(hours=24)
    out = {}
    for r in db.session.execute(_STATS, {'since': since, 'ids': None if ids is None else list(ids)}):
        out[r.webhook_id] = {'waiting': r.waiting, 'delivered_24h': r.delivered, 'failed_24h': r.failed,
                             'last_id': r.last_id}
    wanted = [s['last_id'] for s in out.values() if s['last_id']]
    last = {} if not wanted else {r.id: r for r in db.session.execute(select(
        WebhookDelivery.id, WebhookDelivery.status, WebhookDelivery.response_status, WebhookDelivery.error,
        WebhookDelivery.kind, func.coalesce(WebhookDelivery.finished_at, WebhookDelivery.created_at).label('at')
    ).where(WebhookDelivery.id.in_(wanted)))}
    for s in out.values():
        r = last.get(s.pop('last_id'))
        s['last'] = None if r is None else {'id': r.id, 'status': r.status, 'response_status': r.response_status,
                                            'error': r.error, 'at': _iso(r.at), 'kind': r.kind}
    return out


_NO_STATS = {'waiting': 0, 'delivered_24h': 0, 'failed_24h': 0, 'last': None}


def row(w, stats=None):
    """A webhook in the list: no address beyond its host."""
    held = w.hold_until is not None and w.hold_until > datetime.datetime.utcnow()
    out = {
        'id': w.id, 'name': w.name, 'description': w.description, 'is_enabled': w.is_enabled, 'method': w.method,
        'host': _host(w.url), 'events': list(w.events or []), 'manual_types': list(w.manual_types or []),
        'manual_label': w.manual_label, 'has_conditions': bool(w.conditions), 'imported': bool(w.legacy),
        'failing_since': _iso(w.failing_since), 'hold_until': _iso(w.hold_until) if held else None,
        'lost_secrets': _lost_secrets(w), 'updated_at': _iso(w.updated_at or w.created_at),
    }
    out.update(stats or _NO_STATS)
    return out


def list_rows():
    stats = _stats()
    return [row(w, stats.get(w.id)) for w in Webhook.query.order_by(func.lower(Webhook.name)).all()]


def detail(w):
    """Everything the editor needs. Secrets only as "one is set"."""
    out = row(w, _stats([w.id]).get(w.id))
    out.update({
        'url': w.url, 'query': _pairs_out(w.query_values), 'headers': _pairs_out(w.headers), 'conditions': w.conditions,
        'auth_type': w.auth_type, 'auth_username': w.auth_username, 'auth_secret_set': bool(w.auth_secret),
        'auth_secret': _ref(w.auth_secret), 'signing_secret': _ref(w.signing_secret),
        'signing_secret_set': bool(w.signing_secret), 'body_mode': w.body_mode, 'body_template': w.body_template,
        'content_type': w.content_type, 'verify_tls': w.verify_tls, 'use_proxy': w.use_proxy,
        'timeout_seconds': w.timeout_seconds, 'retry_for': w.retry_for, 'legacy': w.legacy})
    return out


def get(webhook_id):
    w = db.session.get(Webhook, webhook_id)
    if w is None:
        raise WebhookError('This webhook does not exist any more.', 404)
    return w


# ------------------------------------------------------------------------------ what may be saved

def _text(body, key, limit, label, required=False, lines=False):
    value = body.get(key)
    if value is None:
        value = ''
    if not isinstance(value, str):
        raise WebhookError('%s must be text.' % label, field=key)
    value = value if lines else value.strip()
    if required and not value.strip():
        raise WebhookError('%s is required.' % label, field=key)
    if len(value) > limit:
        raise WebhookError('%s is longer than %d characters.' % (label, limit), field=key)
    if '\x00' in value or (not lines and _CONTROL.search(value)):
        raise WebhookError('%s holds a line break or a control character.' % label, field=key)
    return value


def _choice(body, key, allowed, label, default):
    value = body.get(key, default)
    if not isinstance(value, str) or value not in allowed:
        raise WebhookError('%s must be one of %s.' % (label, ', '.join(allowed)), field=key)
    return value


def _flag(body, key, default):
    value = body.get(key, default)
    if not isinstance(value, bool):
        raise WebhookError('%s must be true or false.' % key, field=key)
    return value


def _names(body, key, allowed, label):
    value = body.get(key) or []
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise WebhookError('%s must be a list.' % label, field=key)
    unknown = [v for v in value if v not in allowed]
    if unknown:
        raise WebhookError('%s: %s is not known.' % (label, ', '.join(v[:60] for v in unknown[:3])), field=key)
    chosen = set(value)
    return [v for v in allowed if v in chosen]


def _syntax(template, what, field):
    try:
        render.check_syntax(template, what)
    except render.RenderError as e:
        raise WebhookError(str(e), field=field) from e
    return template


def _secret(value, label, field):
    """A typed secret: what a header can carry, on one line."""
    if not isinstance(value, str):
        raise WebhookError('%s must be text.' % label, field=field)
    value = value.strip()
    if len(value) > wv.VALUE_MAX:
        raise WebhookError('%s is longer than %d characters.' % (label, wv.VALUE_MAX), field=field)
    if _CONTROL.search(value) or '\t' in value:
        raise WebhookError('%s holds a line break or a control character.' % label, field=field)
    return value


def _is_blank(value):
    """Nothing typed: an untouched field, or the mask sent back."""
    return value is None or value == MASK or (isinstance(value, str) and not value.strip())


def _stored_secret(value, label, field):
    """A typed secret as stored: `{{ key('NAME') }}` alone as written (the keystore entry is read at each request),
    anything else sealed."""
    ref = _ref(value) if isinstance(value, str) else None
    return ref if ref is not None else seal(_secret(value, label, field))


def _check_keys(out):
    """Every keystore entry the webhook names is a shared one, used rightly, and allows the webhook's host."""
    from app.iris_engine.keystore import entries_for
    from app.iris_engine.keystore import host_matches
    named = []                                                   # (field, name)

    def template(text, field, what):
        names, problem = template_refs(text or '')
        if problem:
            raise WebhookError('The %s: %s' % (what, problem), field=field)
        named.extend((field, n) for n in names)

    template(render.split_url(out['url'])[1], 'url', 'address')
    for key, items in (('query', out['query_values']), ('headers', out['headers'])):
        for p in items:
            if p['secret']:
                if _ref(p['value']):
                    named.append((key, ref_name(p['value'])))
            else:
                template(p['value'], key, 'value of %s' % p['name'])
    if out['body_mode'] == 'template':
        template(out['body_template'], 'body_template', 'body')
    for key in ('auth_secret', 'signing_secret'):
        if out.get(key) and _ref(out[key]):
            named.append((key, ref_name(out[key])))
    if not named:
        return
    known = entries_for(webhooks=True)
    host = urlsplit(out['url']).hostname
    for field, name in named:
        entry = known.get(name)
        if entry is None:
            raise WebhookError('No shared keystore entry %s: add it in Settings -> AI -> Keystore first.' % name,
                               field=field)
        if entry.allowed_hosts and not any(host_matches(host, p) for p in entry.allowed_hosts):
            raise WebhookError('The keystore entry %s may not be sent to %s: its allowed hosts are %s.'
                               % (name, host, ', '.join(entry.allowed_hosts[:5])), field=field)


def _pairs(body, key, label, stored, header):
    """Headers or query values. A secret one left blank keeps what is stored under its name."""
    value = body.get(key) or []
    if not isinstance(value, list) or not all(isinstance(p, dict) for p in value):
        raise WebhookError('%s must be a list.' % label, field=key)
    if len(value) > wv.PAIRS_MAX:
        raise WebhookError('%s: at most %d.' % (label, wv.PAIRS_MAX), field=key)
    kept = {p['name'].lower() if header else p['name']: p['value'] for p in stored or [] if p.get('secret')}
    out, seen = [], set()
    for p in value:
        name, text, secret = p.get('name'), p.get('value'), bool(p.get('secret'))
        if not isinstance(name, str) or not name.strip():
            if _is_blank(text):
                continue                                                  # an empty row of the editor
            raise WebhookError('%s: a value has no name.' % label, field=key)
        name = name.strip()
        if len(name) > 128 or _CONTROL.search(name) or (header and not render.HEADER_NAME.fullmatch(name)):
            raise WebhookError('%s: "%s" is not a valid name.' % (label, name[:60]), field=key)
        if header and (name.lower() in _RESERVED_HEADERS or name.lower().startswith('x-iris-')):
            raise WebhookError('%s: IRIS sets %s itself.' % (label, name), field=key)
        same = name.lower() if header else name
        if same in seen and (header or secret):
            raise WebhookError('%s: %s is there twice.' % (label, name), field=key)
        seen.add(same)
        if secret and _is_blank(text):
            if same not in kept:
                raise WebhookError('%s: enter the value of %s.' % (label, name), field=key)
            out.append({'name': name, 'value': kept[same], 'secret': True})
            continue
        if secret:
            out.append({'name': name, 'value': _stored_secret(text, name, key), 'secret': True})
            continue
        text = '' if text is None else text
        if not isinstance(text, str) or len(text) > wv.VALUE_MAX:
            raise WebhookError('%s: the value of %s must be text of at most %d characters.'
                               % (label, name, wv.VALUE_MAX), field=key)
        if _CONTROL.search(text):
            raise WebhookError('%s: the value of %s holds a line break.' % (label, name), field=key)
        out.append({'name': name, 'value': _syntax(text.strip(), '%s value' % name, key), 'secret': False})
    return out


def clean(body, stored=None):
    """The column values of a webhook from the editor's JSON. A blank secret keeps the stored one. Raises
    WebhookError."""
    if not isinstance(body, dict):
        raise WebhookError('A webhook is an object.')
    out = {
        'name': _text(body, 'name', wv.NAME_MAX, 'The name', required=True),
        'description': _text(body, 'description', 2000, 'The description', lines=True).strip() or None,
        'events': _names(body, 'events', tuple(wv.EVENT_BY_NAME), 'Events'),
        'manual_types': _names(body, 'manual_types', wv.MANUAL_TYPE_NAMES, 'Item menus'),
        'manual_label': _text(body, 'manual_label', wv.LABEL_MAX, 'The menu text') or None,
        'method': _choice(body, 'method', wv.METHODS, 'The method', 'POST'),
        'url': _text(body, 'url', wv.URL_MAX, 'The address', required=True),
        'body_mode': _choice(body, 'body_mode', wv.BODY_MODES, 'The body', 'event'),
        'content_type': _text(body, 'content_type', wv.CONTENT_TYPE_MAX, 'The content type') or None,
        'verify_tls': _flag(body, 'verify_tls', True), 'use_proxy': _flag(body, 'use_proxy', True),
        'retry_for': _choice(body, 'retry_for', wv.RETRY_NAMES, 'How long to retry', wv.DEFAULT_RETRY),
        'auth_type': _choice(body, 'auth_type', wv.AUTH_TYPES, 'The sign-in', 'none'),
    }
    try:
        _origin, rest = render.split_url(out['url'])
    except render.RenderError as e:
        raise WebhookError(str(e), field='url') from e
    if ' ' in rest.split('{{')[0]:
        raise WebhookError('The address holds a space.', field='url')
    _syntax(rest, 'address', 'url')

    template = _text(body, 'body_template', wv.TEMPLATE_MAX, 'The template', lines=True)
    out['body_template'] = template or None
    if out['body_mode'] == 'template':
        if not template.strip():
            raise WebhookError('Write the template, or send the event itself.', field='body_template')
        _syntax(template, 'body', 'body_template')

    timeout = body.get('timeout_seconds', wv.TIMEOUT_DEFAULT)
    if isinstance(timeout, bool) or not isinstance(timeout, int) or not wv.TIMEOUT_MIN <= timeout <= wv.TIMEOUT_MAX:
        raise WebhookError('The timeout must be %d to %d seconds.' % (wv.TIMEOUT_MIN, wv.TIMEOUT_MAX),
                           field='timeout_seconds')
    out['timeout_seconds'] = timeout

    conditions = body.get('conditions')
    problems = validate_tree(conditions)
    if problems:
        raise WebhookError('Conditions: %s.' % '; '.join(problems[:3]), field='conditions')
    out['conditions'] = conditions or None

    out['headers'] = _pairs(body, 'headers', 'Headers', stored.headers if stored else None, True)
    out['query_values'] = _pairs(body, 'query', 'Query values', stored.query_values if stored else None, False)

    out['auth_username'] = out['auth_secret'] = None
    if out['auth_type'] == 'basic':
        out['auth_username'] = _text(body, 'auth_username', wv.VALUE_MAX, 'The user name', required=True)
    if out['auth_type'] != 'none':
        typed = body.get('auth_secret')
        if not _is_blank(typed):
            out['auth_secret'] = _stored_secret(typed, 'The password or token', 'auth_secret')
        elif stored is not None and stored.auth_secret and stored.auth_type == out['auth_type']:
            out['auth_secret'] = stored.auth_secret
        elif out['auth_type'] == 'bearer':
            raise WebhookError('Enter the token.', field='auth_secret')
    typed = body.get('signing_secret')
    if not _is_blank(typed):
        out['signing_secret'] = _stored_secret(typed, 'The signing secret', 'signing_secret')
    else:
        keep = stored is not None and body.get('clear_signing_secret') is not True
        out['signing_secret'] = stored.signing_secret if keep else None
    _check_keys(out)
    return out


def _can_fire(w):
    if not w.events and not w.manual_types:
        raise WebhookError('Choose at least one event or item menu before switching it on.', field='events')


def _save():
    try:
        db.session.commit()
    except IntegrityError as e:
        db.session.rollback()
        if 'uq_webhook_name' in str(e.orig):
            raise WebhookError('Another webhook has this name.', 409, 'name') from e
        raise


def _clear_hold(w):
    """New settings deserve a new chance: the next look tries at once."""
    w.hold_until, w.hold_count = None, 0


def _switched(w, was_on):
    if was_on and not w.is_enabled:
        with db.engine.begin() as conn:
            delivery.skip_waiting(conn, w.id)
    elif w.is_enabled:
        wake([w.id])


def create(body, user_id):
    if db.session.scalar(select(func.count()).select_from(Webhook)) >= wv.WEBHOOKS_MAX:
        raise WebhookError('There are %d webhooks already; delete one first.' % wv.WEBHOOKS_MAX, 409)
    w = Webhook(**clean(body), created_by_id=user_id)
    w.is_enabled = _flag(body, 'is_enabled', False)
    if w.is_enabled:
        _can_fire(w)
    db.session.add(w)
    _save()
    return w


def change(w, body, user_id):
    values = clean(body, stored=w)
    was_on = w.is_enabled
    values['is_enabled'] = _flag(body, 'is_enabled', was_on)
    for key, value in values.items():
        setattr(w, key, value)
    if w.is_enabled:
        try:
            _can_fire(w)
        except WebhookError:
            db.session.rollback()
            raise
    w.updated_at, w.updated_by_id = datetime.datetime.utcnow(), user_id
    _clear_hold(w)
    _save()
    _switched(w, was_on)
    return w


def switch(w, on, user_id):
    """On or off from the list. Off drops what waits (it stays in the log as skipped, and can be resent)."""
    if on:
        _can_fire(w)
    was_on = w.is_enabled
    w.is_enabled, w.updated_at, w.updated_by_id = on, datetime.datetime.utcnow(), user_id
    if on and not was_on:
        _clear_hold(w)
        w.consecutive_failures, w.first_failed_at, w.failing_since = 0, None, None
    _save()
    _switched(w, was_on)
    return w


_COPIED = ('description', 'events', 'conditions', 'method', 'url', 'query_values', 'headers', 'auth_type',
           'auth_username', 'auth_secret', 'signing_secret', 'body_mode', 'body_template', 'content_type', 'verify_tls',
           'use_proxy', 'timeout_seconds', 'retry_for', 'manual_types', 'manual_label')


def free_name(wanted):
    """`wanted`, else `wanted (2)`, `wanted (3)`, ...: the first name nobody has."""
    names = {n.lower() for n in db.session.scalars(select(Webhook.name))}
    wanted = wanted[:wv.NAME_MAX]
    if wanted.lower() not in names:
        return wanted
    base = wanted[:wv.NAME_MAX - 8]
    return next(n for n in ('%s (%d)' % (base, i) for i in range(2, len(names) + 3)) if n.lower() not in names)


def duplicate(w, user_id):
    new = Webhook(name=free_name('%s (copy)' % w.name[:wv.NAME_MAX - 14]), is_enabled=False, created_by_id=user_id,
                  **{k: getattr(w, k) for k in _COPIED})
    db.session.add(new)
    _save()
    return new


def remove(w):
    """Its deliveries go with it (ON DELETE CASCADE)."""
    db.session.delete(w)
    db.session.commit()


# ------------------------------------------------------------------------------ preview and test

def _known_event(name, w=None):
    """The event a preview is for: the asked one, else the webhook's first, else a case update."""
    if isinstance(name, str) and name:
        menu = name[len(wv.MANUAL_EVENT_PREFIX):] if name.startswith(wv.MANUAL_EVENT_PREFIX) else None
        if name in wv.EVENT_BY_NAME or menu in wv.MANUAL_OBJECT:
            return name
        raise WebhookError('This event is not known.', field='event')
    if w is not None and w.events:
        return w.events[0]
    if w is not None and w.manual_types:
        return wv.MANUAL_EVENT_PREFIX + w.manual_types[0]
    return 'case.updated'


def instance_url():
    return db.session.scalar(select(ServerSettings.instance_url).order_by(ServerSettings.id).limit(1))


def preview(body, webhook_id=None, event=None):
    """The request the editor's content would make, secrets masked. Nothing is sent, nothing is saved."""
    stored = get(webhook_id) if webhook_id is not None else None
    draft = dict(body) if isinstance(body, dict) else {}
    draft['name'] = draft.get('name') or 'preview'
    values = clean(draft, stored=stored)
    w = Webhook(**values)                       # never added to the session
    payload, source = samples.sample(_known_event(event, w), current_actor(), instance_url())
    out = {'event': payload['event'], 'source': source, 'payload': payload, 'request': None, 'error': None,
           'conditions_hold': None if not values['conditions'] else evaluate_tree(values['conditions'], payload)}
    try:
        out['request'] = render.prepare(render.spec_of(w), payload, '00000000-0000-4000-8000-000000000000').view
    except (render.RenderError, SecretUnreadable) as e:
        out['error'] = delivery.SECRET_ERROR if isinstance(e, SecretUnreadable) else str(e)
    return out


def test(w, event, user_id):
    """Send one request now. Returns its delivery's id."""
    webhook_id = w.id
    payload, _source = samples.sample(_known_event(event, w), current_actor(), instance_url(), test=True)
    db.session.commit()                        # no transaction stays open while the receiver takes its time
    return delivery.send_test(webhook_id, payload, user_id)


# ------------------------------------------------------------------------------ the delivery log

def _delivery_row(d):
    entry = wv.EVENT_BY_NAME.get(d.event)
    last = d.attempt_log[-1] if d.attempt_log else {}
    return {'id': d.id, 'uuid': str(d.delivery_uuid), 'kind': d.kind, 'event': d.event,
            'event_label': entry.label if entry is not None else wv.MANUAL_LABEL, 'title': d.title,
            'object_type': d.object_type, 'object_id': d.object_id, 'case_id': d.case_id, 'status': d.status,
            'attempts': d.attempts, 'created_at': _iso(d.created_at), 'next_attempt_at': _iso(d.next_attempt_at)
            if d.status in wv.WAITING_STATUSES else None, 'finished_at': _iso(d.finished_at),
            'deadline_at': _iso(d.deadline_at), 'response_status': d.response_status, 'error': d.error,
            'duration_ms': last.get('duration_ms'), 'resend_of_id': d.resend_of_id}


def deliveries(w, status=None, before=None, limit=50):
    """A page of the log, newest first; `before` = the last id of the page before."""
    query = WebhookDelivery.query.filter(WebhookDelivery.webhook_id == w.id)
    if status == 'waiting':
        query = query.filter(WebhookDelivery.status.in_(wv.WAITING_STATUSES + ('sending',)))
    elif status:
        if status not in wv.DELIVERY_STATUSES:
            raise WebhookError('This status is not known.')
        query = query.filter(WebhookDelivery.status == status)
    if before:
        query = query.filter(WebhookDelivery.id < before)
    limit = min(max(limit, 1), PAGE_MAX)
    found = query.order_by(WebhookDelivery.id.desc()).limit(limit + 1).all()
    return {'deliveries': [_delivery_row(d) for d in found[:limit]], 'more': len(found) > limit,
            'webhook': row(w, _stats([w.id]).get(w.id))}


def _delivery(delivery_id):
    d = db.session.get(WebhookDelivery, delivery_id, populate_existing=True)
    if d is None:
        raise WebhookError('This delivery is not in the log any more.', 404)
    return d


def _file_gone(d):
    data = (d.payload or {}).get('data')
    return isinstance(data, dict) and data.get('file_left_out') is True


def delivery_detail(delivery_id):
    d = _delivery(delivery_id)
    return dict(_delivery_row(d), webhook_id=d.webhook_id, request=d.request, response=d.response,
                attempt_log=d.attempt_log, payload=delivery.without_file(d.payload),
                can_resend=d.payload is not None and d.kind != 'test' and d.status in wv.DONE_STATUSES)


def resend(delivery_id, user_id):
    """Returns (webhook, the new delivery's id)."""
    d = _delivery(delivery_id)
    w = get(d.webhook_id)
    if not w.is_enabled:
        raise WebhookError('Switch the webhook on first.', 409)
    if d.status not in wv.DONE_STATUSES:
        raise WebhookError('This delivery is still on its way.', 409)
    if d.kind == 'test':
        raise WebhookError('A test is not sent again; send another one.', 409)
    if _file_gone(d) and w.body_mode == 'template' and 'data.file' in (w.body_template or ''):
        raise WebhookError('The report file of this delivery is no longer kept. Generate the report again.', 409)
    db.session.commit()
    new_id = delivery.resend(delivery_id, user_id)
    if new_id is None:
        raise WebhookError('This delivery holds no event any more.', 409)
    return w, new_id


def retry_now(w):
    """What waits goes out now instead of at its time."""
    db.session.execute(update(WebhookDelivery).where(
        WebhookDelivery.webhook_id == w.id, WebhookDelivery.status.in_(wv.WAITING_STATUSES)).values(
        next_attempt_at=datetime.datetime.utcnow()))
    w.hold_until = None
    db.session.commit()
    wake([w.id])


# ------------------------------------------------------------------------------ IRIS's own address

def set_instance_url(value):
    settings = ServerSettings.query.order_by(ServerSettings.id).first()
    if settings is None:
        raise WebhookError('The server settings are missing.', 409)
    try:
        settings.instance_url = clean_instance_url(value)
    except ValueError as e:
        raise WebhookError(str(e), field='instance_url') from e
    db.session.commit()
    return settings.instance_url


# ------------------------------------------------------------------------------ the item menus

def menu_entries(menu, taken=()):
    """The enabled webhooks with an entry in the menus of this type, in the shape the menus know from the modules.
    `taken` = the entries already there: the menus find an entry by its text."""
    out, texts = [], set(taken)
    if menu not in wv.MANUAL_OBJECT:
        return out
    for w in Webhook.query.filter(Webhook.is_enabled.is_(True), Webhook.manual_types.contains([menu])).order_by(
            func.lower(Webhook.name)):
        text = w.manual_label or w.name
        if text in texts:
            text = '%s (%s)' % (text, w.name)
        texts.add(text)
        out.append({'manual_hook_ui_name': text, 'hook_name': 'on_manual_trigger_%s' % menu,
                    'module_name': '%s%d' % (wv.MANUAL_MODULE_PREFIX, w.id)})
    return out


def send_by_hand(module_name, menu, objects, user_id):
    """An entry of `menu_entries()` was clicked. Returns (the webhook's name, how many were sent)."""
    number = module_name[len(wv.MANUAL_MODULE_PREFIX):]
    w = db.session.get(Webhook, int(number)) if number.isdecimal() and len(number) < 19 else None
    if w is None or not w.is_enabled or menu not in (w.manual_types or []):
        raise WebhookError('This webhook is not in this menu any more. Reload the page.', 404)
    if len(objects) > wv.MANUAL_MAX:
        raise WebhookError('At most %d objects at once.' % wv.MANUAL_MAX)
    return w.name, emit.send_by_hand(w, menu, objects, user_id)


# ------------------------------------------------------------------------------ the IrisWebHooks module

def _module():
    return IrisModule.query.filter(IrisModule.module_name == legacy.MODULE_NAME).order_by(IrisModule.id).first()


def _copies():
    """{digest of the module's webhook: its copy}, the oldest copy first."""
    out = {}
    for w in Webhook.query.filter(Webhook.legacy.isnot(None)).order_by(Webhook.id):
        out.setdefault((w.legacy or {}).get('source'), w)
    return out


def _module_webhooks(config):
    """[(name, active, its copy or None)] of the module's webhooks as they are configured now."""
    copies, out = _copies(), []
    for hook in config.get('webhooks') or []:
        named = isinstance(hook, dict)
        out.append((str(hook.get('name') or 'Without a name')[:wv.NAME_MAX] if named else 'Not an object',
                    named and hook.get('active') is not False, copies.get(legacy.digest(hook))))
    return out


def module_state():
    """What the page says about the module: its webhooks, which have a copy, and whether both would send."""
    module = _module()
    out = {'present': module is not None, 'active': False, 'problem': None, 'webhooks': [], 'to_import': 0,
           'to_switch': 0, 'both': False}
    if module is None:
        return out
    config, out['problem'] = legacy.read_config(module.module_config)
    out['active'] = bool(module.is_active)
    found = _module_webhooks(config)
    out['webhooks'] = [{'name': name, 'active': active, 'copy_id': w.id if w is not None else None,
                        'copy_on': w is not None and w.is_enabled} for name, active, w in found]
    out['to_import'] = sum(1 for _n, _a, w in found if w is None)
    out['to_switch'] = sum(1 for _n, active, w in found if active and w is not None and not w.is_enabled)
    out['both'] = out['active'] and any(active and w is not None and w.is_enabled for _n, active, w in found)
    return out


def import_from_module(user_id):
    """Copies every webhook of the module that has no copy yet, switched off. The module is not changed."""
    module = _module()
    if module is None:
        raise WebhookError('The IrisWebHooks module is not registered.', 409)
    config, problem = legacy.read_config(module.module_config)
    if problem:
        raise WebhookError(problem, 409)
    copies, created, skipped, notes = _copies(), [], [], []
    count = db.session.scalar(select(func.count()).select_from(Webhook))
    for hook in config.get('webhooks') or []:
        source = legacy.digest(hook)
        if source in copies:
            continue
        name = str(hook.get('name') or 'Without a name')[:wv.NAME_MAX] if isinstance(hook, dict) else 'Not an object'
        try:
            if count + len(created) >= wv.WEBHOOKS_MAX:
                raise WebhookError('there are %d webhooks already.' % wv.WEBHOOKS_MAX)
            body, was_active, told = legacy.translate(hook)
            w = Webhook(**clean(body), created_by_id=user_id, is_enabled=False)
        except (legacy.NotImportable, WebhookError) as e:
            skipped.append({'name': name, 'reason': str(e)})
            continue
        w.name = free_name(w.name)
        w.legacy = {'module': legacy.MODULE_NAME, 'source': source, 'was_active': was_active, 'notes': told}
        db.session.add(w)
        db.session.flush()
        copies[source] = w
        created.append(w)

    address = config.get('instance_url')
    settings = ServerSettings.query.order_by(ServerSettings.id).first()
    if address and settings is not None:
        try:
            address = clean_instance_url(address)
            if not settings.instance_url:
                settings.instance_url = address
                notes.append('The IRIS address was taken over: %s' % address)
            elif settings.instance_url != address:
                notes.append('The module names another IRIS address (%s); the one in the server settings was kept.'
                             % address)
        except ValueError:
            notes.append("The module's instance_url is not an address and was left out.")
    _save()
    return {'created': [{'id': w.id, 'name': w.name, 'was_active': w.legacy['was_active'], 'notes': w.legacy['notes']}
                        for w in created], 'skipped': skipped, 'notes': notes}


def switch_over(user_id):
    """The module off and the copies of what is active in it on, in one transaction: no event is sent twice, none is
    lost. Returns (the webhooks switched on, the module's active ones that now send nothing)."""
    module = _module()
    if module is None or not module.is_active:
        raise WebhookError('The IrisWebHooks module is not active.', 409)
    config, problem = legacy.read_config(module.module_config)
    found = _module_webhooks(config)
    if problem or not any(w is not None for _n, _a, w in found):
        raise WebhookError(problem or 'Nothing was imported from the module yet.', 409)
    on, left = [], []
    for name, active, w in found:
        if not active:
            continue
        if w is None:
            left.append(name)
            continue
        if w.is_enabled:
            continue
        try:
            _can_fire(w)
        except WebhookError:
            left.append(w.name)
            continue
        w.is_enabled, w.updated_at, w.updated_by_id = True, datetime.datetime.utcnow(), user_id
        _clear_hold(w)
        w.consecutive_failures, w.first_failed_at, w.failing_since = 0, None, None
        on.append(w)
    module.is_active = False
    _save()
    return [w.name for w in on], left
