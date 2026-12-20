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

"""The HTTP request node (iris-ng 2026-12-16).

The request is built and sent by the webhooks' own pieces: the address split and filled in by `render.build_url`
(values in it are encoded), the body by `render.render_body` (a JSON body is filled in value by value), the sender with
its refused networks, no redirect and the node's timeout. What a webhook adds of its own (X-IRIS-Event, the delivery
id, the signature) is not sent.

A secret (a header marked secret, the password or token) is sealed in the stored graph and opened only here; the
request, the reply and the parsed reply the run keeps show it masked. A secret field may hold `{{ key('NAME') }}` alone
instead (stored as written), and the address, a header and the body may call `key('NAME')`: the keystore the engine
bound to this node gives the entry (a secret one only in a request like this), refuses a host the entry does not allow,
and every form of a secret it gave is masked as well (iris_engine/keystore.py). The node leaves by `ok` on a 2xx answer, else by
`failed` - a run whose `failed` port is connected to nothing fails (the engine's FAIL_PORTS). A test run sends nothing
unless its dialog allowed it: the request is built (so a mistake in it shows) and kept, and the node leaves by `ok`.
"""

import base64
import json

from sqlalchemy import text as sa_text

from app import app
from app import db
from app.iris_engine.ai_workflows import steps as st
from app.models import ai_workflow_vocab as aw
from app.models import webhook_vocab as wv

VIEW_BODY_MAX = 8192                      # what the run keeps of the request body it sent
SECRET_UNREADABLE = ('A secret of this request cannot be read any more (the server\'s key changed): enter it again '
                     'in the editor.')


def spec_of(config):
    """The node's request as the webhooks' `Spec`, its secrets opened. Raises StepError when one cannot be read."""
    from app.iris_engine.webhooks.render import Spec
    from app.iris_engine.webhooks.render import open_secret
    from app.iris_engine.webhooks.secret_box import SecretUnreadable
    auth = config.get('auth') or 'none'
    try:
        headers = [(h['name'], open_secret(h['value']) if h.get('secret') else h.get('value') or '',
                    bool(h.get('secret'))) for h in config.get('headers') or []]
        password = open_secret(config['password']) if auth != 'none' and config.get('password') else None
    except SecretUnreadable as e:
        raise st.StepError(SECRET_UNREADABLE) from e
    body = config.get('body') or ''
    return Spec(config.get('method') or 'GET', config.get('url') or '', [], headers, auth, config.get('username'),
                password, None, 'template' if body.strip() else 'none', body,
                config.get('content_type') or wv.DEFAULT_CONTENT_TYPE)


def prepare(spec, values, keys=None):
    """(Prepared, secrets). Raises StepError when the address, a header or the body cannot be filled in, or a keystore
    entry cannot be given (`keys`: the workflow's keystore; None = key() is not available)."""
    from app.iris_engine import keystore as ks
    from app.iris_engine.webhooks import render as rd
    if keys is None:
        keys = ks.Keys.none()
    try:
        spec = rd.resolve_secrets(spec, keys)
        values = dict(values, key=keys.function(True))
        url = rd.build_url(spec, values)
        text = rd.render_body(spec, values)
        version = str(app.config.get('IRIS_VERSION') or '').removeprefix('IRIS-NG-v')
        headers = {'User-Agent': '%s/%s' % (aw.HTTP_USER_AGENT, version), 'Accept': '*/*'}
        body = text.encode('utf-8') if text is not None else None
        if body is not None:
            headers['Content-Type'] = spec.content_type or wv.DEFAULT_CONTENT_TYPE
        hidden = {'authorization'} if spec.auth_type != 'none' else set()
        if spec.auth_type == 'basic':
            pair = '%s:%s' % (spec.auth_username or '', spec.auth_secret or '')
            headers['Authorization'] = 'Basic ' + base64.b64encode(pair.encode('utf-8')).decode()
        elif spec.auth_type == 'bearer':
            headers['Authorization'] = 'Bearer ' + (spec.auth_secret or '')
        for name, value, secret in spec.headers:
            if not secret and ('{{' in value or '{%' in value):
                value = rd.render_text(value, values, what='header "%s"' % name)
            for known in [k for k in headers if k.lower() == name.lower()]:
                del headers[known]
            headers[name] = ' '.join(value.split()) if not secret else value.strip()
            if secret:
                hidden.add(name.lower())
        rd.check_keys_host(keys, url)
    except rd.RenderError as e:
        raise st.StepError(str(e)) from e
    headers = {k: v.encode('latin-1', 'replace').decode('latin-1') for k, v in headers.items()}
    secrets = sorted(set(rd.secrets_of(spec)) | set(keys.masks()), key=len, reverse=True)
    shown = rd.hide(text, secrets) if text is not None else None
    view = {
        'method': spec.method,
        'url': rd.hide(rd.mask_url(rd.hide(url, secrets)), secrets),     # a secret first, then what looks like a key
        'headers': {k: rd.MASK if k.lower() in hidden else rd.hide(v, secrets) for k, v in headers.items()},
        'body': shown if shown is None else shown[:VIEW_BODY_MAX],
        'body_cut': bool(shown) and len(shown) > VIEW_BODY_MAX,
        'body_bytes': len(body) if body is not None else 0,
    }
    return rd.Prepared(spec.method, url, headers, body, view), secrets


def _proxies(url, use_proxy):
    from app.iris_engine.webhooks import sender
    settings = db.session.execute(sa_text('SELECT http_proxy, https_proxy FROM server_settings ORDER BY id LIMIT 1')
                                  ).first()
    return sender.proxies_for(url, use_proxy, settings)


def _parsed(reply):
    """The reply's body as JSON when it is whole and JSON, else None."""
    if not reply or reply.get('body_cut'):
        return None
    body = (reply.get('body') or '').strip()
    if not body or body[0] not in '{[':
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


def run_http(node, run, context):
    from app.iris_engine import keystore as ks
    config = node['config']
    spec = spec_of(config)
    keys = ks.current() or ks.Keys.for_workflow(run.workflow_id)
    prepared, secrets = prepare(spec, st.template_values(context), keys)
    allowed = ((context.get('run') or {}).get('allow_http') is True)
    if run.is_test and not allowed:
        return 'ok', {'sent': False, 'test': True, 'request': prepared.view}
    from app.iris_engine.webhooks import sender
    timeout = config.get('timeout') or wv.TIMEOUT_DEFAULT
    result = sender.send(prepared, timeout, config.get('verify_tls', True) is not False,
                         _proxies(prepared.url, config.get('use_proxy', True) is not False), secrets)
    reply = result.reply
    return ('ok' if result.ok else 'failed'), {
        'sent': True, 'ok': bool(result.ok), 'status': result.status, 'error': result.error,
        'duration_ms': result.duration_ms, 'request': prepared.view, 'reply': reply, 'json': _parsed(reply),
    }


def failure_text(output):
    """Why an HTTP request failed, for a run that has nowhere to go from `failed`."""
    if not isinstance(output, dict):
        return 'The request failed.'
    return output.get('error') or ('The receiver answered %s.' % output.get('status'))
