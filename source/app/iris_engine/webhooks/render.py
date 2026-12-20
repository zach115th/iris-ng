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

"""A webhook's settings + an event -> the HTTP request, and the copy of it the log may show (iris-ng 2026-12-14).

Templates are Jinja in a sandbox, written by server administrators and fed with case content. Three rules keep case
content from changing the request's shape:

- a body that is itself JSON keeps its structure: every string in it is rendered on its own and encoded again, so a
  quote or a line break in an IOC's description cannot break the message. A string that is one `{{ expression }}`
  alone keeps the value's type (a number stays a number, a list a list). Any other template is rendered as text;
- an address is a template only after its host, and every value put in it is percent-encoded;
- a header value loses its line breaks.

A JSON body that does not parse is never sent.
"""

import base64
import hashlib
import hmac
import html
import json
import re
import time
from collections import namedtuple
from urllib.parse import parse_qsl
from urllib.parse import quote
from urllib.parse import urlencode
from urllib.parse import urlsplit
from urllib.parse import urlunsplit

from jinja2 import ChainableUndefined
from jinja2 import TemplateError
from jinja2 import TemplateSyntaxError
from jinja2.sandbox import ImmutableSandboxedEnvironment
from jinja2.sandbox import SecurityError

from app import app
from app.iris_engine.webhooks.secret_box import MASK
from app.iris_engine.webhooks.secret_box import unseal
from app.models import webhook_vocab as wv

RENDER_SECONDS = 5.0
HEADER_NAME = re.compile(r"[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}")
_HOST_PART = re.compile(r'(https?://[^/?#\s]+)(.*)', re.DOTALL | re.IGNORECASE)
_SECRET_NAME = re.compile(r'(key|token|secret|sig|signature|password|pass|pwd|code|auth)$', re.IGNORECASE)

# One value of a webhook with its secrets opened. `query` / `headers` = [(name, value, is_secret)].
Spec = namedtuple('Spec', 'method url query headers auth_type auth_username auth_secret signing_secret body_mode '
                          'body_template content_type')
# `secrets`: what the log must not show, the keystore's values included (None: secrets_of(spec) alone).
Prepared = namedtuple('Prepared', 'method url headers body view secrets', defaults=(None,))


class RenderError(Exception):
    """The request cannot be built from this event; the message is for the administrator."""


class _Environment(ImmutableSandboxedEnvironment):
    """Jinja's immutable sandbox, with the operators that can build a huge value out of a short template bounded."""
    intercepted_binops = frozenset(('*', '**', '%'))

    def call_binop(self, context, operator, left, right):
        if operator == '%' and isinstance(left, str):
            raise SecurityError('the % operator on text is not available')
        if operator == '**' and not (isinstance(right, (int, float)) and abs(right) <= 64):
            raise SecurityError('that power is too large')
        if operator == '*':
            for text, times in ((left, right), (right, left)):
                if isinstance(text, (str, list, tuple)) and isinstance(times, int) \
                        and len(text) * times > wv.TEMPLATE_MAX:
                    raise SecurityError('that repetition is too long')
        return super().call_binop(context, operator, left, right)


def _dumps(value, indent=None):
    return json.dumps(value, ensure_ascii=False, indent=indent, default=str)


def _slack(value):
    """Slack's mrkdwn reads & < > as control characters."""
    return str('' if value is None else value).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def pick(value, path):
    """`data | pick('client.customer_name')`: the field at a path, an empty text where there is none. On a list the next
    part of the path stands for every item, whatever it says: `pick('iocs.*.ioc_value')`. That is the IrisWebHooks
    module's rule, whose paths arrive here through an import."""
    def walk(node, keys):
        if not keys:
            return node
        if isinstance(node, (list, tuple)):
            return [walk(item, keys[1:]) for item in node]
        if isinstance(node, dict) and keys[0] in node:
            return walk(node[keys[0]], keys[1:])
        return None
    found = walk(value, str(path).split('.'))
    return '' if found is None else found


def _environment(finalize):
    env = _Environment(autoescape=False, undefined=ChainableUndefined, finalize=finalize, keep_trailing_newline=True)
    env.filters['tojson'] = _dumps
    env.filters['slack'] = _slack
    env.filters['pick'] = pick
    for name in ('pprint', 'xmlattr', 'urlize', 'center', 'indent', 'wordwrap'):
        env.filters.pop(name, None)
    return env


_TEXT = _environment(lambda v: '' if v is None else v)
_URL = _environment(lambda v: '' if v is None else quote(str(v), safe=''))


# ------------------------------------------------------------------------------ the template's variables

def _linked(payload, link, plain):
    """The summary with the object's and the case's names turned into links."""
    parts = [(payload.get('summary') or '', None)]
    case = payload.get('case') or {}
    for label, url in ((payload.get('object_name'), payload.get('url')), (case.get('name'), case.get('url'))):
        if not label or not url:
            continue
        for i, (chunk, target) in enumerate(parts):
            if target is None and label in chunk:
                before, after = chunk.split(label, 1)
                parts[i:i + 1] = [(before, None), (label, url), (after, None)]
                break
    return ''.join(plain(chunk) if url is None else link(chunk, url) for chunk, url in parts)


def _md(text):
    return re.sub(r'([\\\[\]*_`])', r'\\\1', text)


def _plain(value):
    """IRIS's engine reads stored JSON as OrderedDict, which a template would print as `OrderedDict({...})`."""
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return [_plain(v) for v in value] if isinstance(value, list) else value


def context(payload, delivery_id):
    payload = _plain(payload)
    out = dict(payload, delivery_id=delivery_id)
    out['summary_markdown'] = _linked(payload, lambda t, u: '[%s](%s)' % (_md(t), u), _md)
    out['summary_slack'] = _linked(payload, lambda t, u: '<%s|%s>' % (u, _slack(t).replace('|', '/')), _slack)
    out['summary_html'] = _linked(payload, lambda t, u: '<a href="%s">%s</a>' % (html.escape(u), html.escape(t)),
                                  html.escape)
    return out


def _problem(e):
    if isinstance(e, TemplateSyntaxError):
        return 'line %s: %s' % (e.lineno, e.message)
    if isinstance(e, (TemplateError, TypeError, ValueError, ArithmeticError, LookupError, AttributeError)):
        return str(e)[:300] or e.__class__.__name__
    return e.__class__.__name__


def render_text(template, values, env=_TEXT, limit=wv.RENDERED_MAX, what='body'):
    """A template rendered as text, bounded in size and time. Where `key` is offered, the template calls it only as a
    whole `{{ key('NAME') }}` (iris_engine/keystore.py; checked when it was saved, and here again for a template saved
    before that rule)."""
    if 'key' in values and isinstance(template, str) and 'key' in template:
        from app.iris_engine.keystore import template_refs
        problem = template_refs(template)[1]
        if problem:
            raise RenderError('The %s template: %s' % (what, problem))
    started, size, out = time.monotonic(), 0, []
    try:
        for chunk in env.from_string(template).generate(values):
            size += len(chunk)
            if size > limit:
                raise RenderError('The %s is longer than %d KB.' % (what, limit // 1024))
            if time.monotonic() - started > RENDER_SECONDS:
                raise RenderError('The %s took too long to build.' % what)
            out.append(chunk)
    except RenderError:
        raise
    except Exception as e:  # noqa: BLE001 - whatever a template does wrong is the administrator's to read
        raise RenderError('The %s template: %s' % (what, _problem(e))) from e
    return ''.join(out)


def check_syntax(template, what):
    """Raise RenderError when a template cannot be parsed (asked when a webhook is saved)."""
    try:
        _TEXT.parse(template)
    except TemplateSyntaxError as e:
        raise RenderError('The %s template: %s' % (what, _problem(e))) from e


def _single_expression(value):
    """The expression of a text that is one {{ ... }} and nothing else, around it only white space; else None.

    Plain string tests, no pattern (code scanning #59): the inside holds no {{, }} or {%, and does not end with }.
    """
    text_ = value.strip()
    if len(text_) < 4 or not text_.startswith('{{') or not text_.endswith('}}'):
        return None
    inner = text_[2:-2]
    if '{{' in inner or '}}' in inner or '{%' in inner or inner.endswith('}'):
        return None
    return inner


def _json_leaf(value, values, limit):
    single = _single_expression(value)
    if single is None:
        return render_text(value, values, limit=limit) if '{{' in value or '{%' in value else value
    try:
        result = _TEXT.compile_expression(single, undefined_to_none=True)(**values)
        return json.loads(_dumps(result))
    except Exception as e:  # noqa: BLE001
        raise RenderError('The body template: %s in "%s"' % (_problem(e), value.strip()[:80])) from e


def _json_tree(node, values, limit):
    if isinstance(node, str):
        return _json_leaf(node, values, limit)
    if isinstance(node, dict):
        return {key: _json_tree(child, values, limit) for key, child in node.items()}
    if isinstance(node, list):
        return [_json_tree(child, values, limit) for child in node]
    return node


def is_json(content_type):
    return 'json' in (content_type or wv.DEFAULT_CONTENT_TYPE).lower()


def render_body(spec, values):
    """The body as text, or None. A report file's own length does not count against the limit."""
    if spec.body_mode == 'none' or spec.method in wv.BODYLESS_METHODS:
        return None
    if spec.body_mode == 'event':
        event = {k: v for k, v in values.items() if not k.startswith('summary_') and k != 'key'}
        return _dumps(event)
    template = spec.body_template or ''
    report = (values.get('data') or {}).get('file') if isinstance(values.get('data'), dict) else None
    limit = wv.RENDERED_MAX + (len(report) if isinstance(report, str) else 0)
    if not is_json(spec.content_type):
        return render_text(template, values, limit=limit)
    try:
        tree = json.loads(template)
    except ValueError:
        tree = None
    if isinstance(tree, (dict, list)):
        return _dumps(_json_tree(tree, values, limit))
    body = render_text(template, values, limit=limit)
    try:
        json.loads(body)
    except ValueError as e:
        raise RenderError('The body is not valid JSON, so it was not sent: %s. Write the template as JSON with '
                          '{{ }} inside its strings, or end a value with "| tojson".' % str(e)[:200]) from e
    return body


# ------------------------------------------------------------------------------ the address

def split_url(url):
    """(scheme and host, the rest). Raises RenderError on an address that is not http(s)://host..."""
    match = _HOST_PART.fullmatch((url or '').strip())
    if match is None:
        raise RenderError('The address must start with http:// or https:// and a host.')
    origin, rest = match.groups()
    if '{' in origin or '@' in origin or '\\' in origin:
        raise RenderError('The host of the address cannot hold a variable, a user name or a password.')
    return origin, rest


def build_url(spec, values):
    origin, rest = split_url(spec.url)
    rest = render_text(rest, values, env=_URL, limit=wv.URL_MAX * 4, what='address') \
        if '{{' in rest or '{%' in rest else rest
    parts = urlsplit(origin + rest)
    pairs = [(name, value if secret else render_text(value, values, what='query value "%s"' % name))
             for name, value, secret in spec.query]
    query = '&'.join(p for p in (parts.query, urlencode(pairs)) if p)
    path = quote(parts.path or '/', safe="/%:@!$&'()*+,;=~-._")
    return urlunsplit((parts.scheme.lower(), parts.netloc, path, query, ''))


def _looks_secret(value):
    """A path segment or query value that reads like a key: long, and not plain words."""
    return len(value) >= 16 and (any(c.isdigit() for c in value) or (value != value.lower()
                                                                     and value != value.upper()))


def mask_url(url, secret_names=()):
    """The address for a log: keys in its path or query are not shown."""
    parts = urlsplit(url)
    path = '/'.join(s[:4] + '\u2026' if _looks_secret(s) else s for s in parts.path.split('/'))
    query = '&'.join('%s=%s' % (k, MASK if k in secret_names or _SECRET_NAME.search(k) or _looks_secret(v)
                                else quote(v, safe=''))
                     for k, v in parse_qsl(parts.query, keep_blank_values=True))
    return urlunsplit((parts.scheme, parts.netloc, path, query, ''))


# ------------------------------------------------------------------------------ the request

def open_secret(value):
    """A stored secret field opened: sealed text unsealed, `{{ key('NAME') }}` (stored as written) left for
    `resolve_secrets`. Raises SecretUnreadable."""
    from app.iris_engine.keystore import ref_name
    return value if ref_name(value) else unseal(value)


def spec_of(webhook):
    """A `webhook` row with its secrets opened. Raises SecretUnreadable."""
    def pairs(items):
        return [(p['name'], open_secret(p['value']) if p.get('secret') else p.get('value') or '',
                 bool(p.get('secret'))) for p in items or []]
    return Spec(webhook.method, webhook.url, pairs(webhook.query_values), pairs(webhook.headers), webhook.auth_type,
                webhook.auth_username, open_secret(webhook.auth_secret) if webhook.auth_secret else None,
                open_secret(webhook.signing_secret) if webhook.signing_secret else None, webhook.body_mode,
                webhook.body_template, webhook.content_type)


def resolve_secrets(spec, keys):
    """The spec with each secret field that is `{{ key('NAME') }}` replaced by the entry's value. Raises
    RenderError (its cause the KeystoreError)."""
    from app.iris_engine.keystore import KeystoreError
    try:
        def pairs(items):
            return [(n, keys.resolve(v) if secret else v, secret) for n, v, secret in items]
        return spec._replace(query=pairs(spec.query), headers=pairs(spec.headers),
                             auth_secret=keys.resolve(spec.auth_secret) if spec.auth_secret else spec.auth_secret,
                             signing_secret=keys.resolve(spec.signing_secret) if spec.signing_secret
                             else spec.signing_secret)
    except KeystoreError as e:
        raise RenderError(str(e)) from e


def check_keys_host(keys, url):
    """RenderError when an entry given for this request does not allow its host."""
    from app.iris_engine.keystore import KeystoreError
    try:
        keys.check_host(url)
    except KeystoreError as e:
        raise RenderError(str(e)) from e


def keystore_problem(e):
    """Whether a RenderError came from the keystore (an entry missing, unreadable or not allowed there)."""
    from app.iris_engine.keystore import KeystoreError
    return isinstance(getattr(e, '__cause__', None), KeystoreError)


def secrets_of(spec):
    values = [v for _n, v, secret in list(spec.query) + list(spec.headers) if secret]
    values += [v for v in (spec.auth_secret, spec.signing_secret) if v]
    if spec.auth_type == 'basic' and spec.auth_secret:
        values.append(base64.b64encode(('%s:%s' % (spec.auth_username or '', spec.auth_secret)).encode()).decode())
    return sorted({v for v in values if len(v) >= 4}, key=len, reverse=True)


def hide(text, secrets):
    for value in secrets:
        text = text.replace(value, MASK)
    return text


def signature(secret, timestamp, body):
    """`sha256=` + HMAC-SHA256 of "<timestamp>.<body>" - what X-IRIS-Signature carries."""
    return 'sha256=' + hmac.new(secret.encode('utf-8'), str(timestamp).encode() + b'.' + (body or b''),
                                hashlib.sha256).hexdigest()


def prepare(spec, payload, delivery_id, now=None, keys=None):
    """The request for one event. Raises RenderError. `keys`: the keystore as webhooks read it (its own when not
    given); the request may go only to a host every entry it used allows."""
    if keys is None:
        from app.iris_engine.keystore import Keys
        keys = Keys.for_webhooks()
    spec = resolve_secrets(spec, keys)
    values = dict(context(payload, delivery_id), key=keys.function(True))
    url = build_url(spec, values)
    text = render_body(spec, values)
    body = text.encode('utf-8') if text is not None else None
    timestamp = int(now if now is not None else time.time())

    version = str(app.config.get('IRIS_VERSION') or '').removeprefix('IRIS-NG-v')
    headers = {'User-Agent': 'IRIS-NG-Webhooks/%s' % version, 'Accept': '*/*'}
    if body is not None:
        headers['Content-Type'] = (wv.DEFAULT_CONTENT_TYPE if spec.body_mode == 'event'
                                   else spec.content_type or wv.DEFAULT_CONTENT_TYPE)
    hidden = {'authorization'} if spec.auth_type != 'none' else set()
    if spec.auth_type == 'basic':
        pair = '%s:%s' % (spec.auth_username or '', spec.auth_secret or '')
        headers['Authorization'] = 'Basic ' + base64.b64encode(pair.encode('utf-8')).decode()
    elif spec.auth_type == 'bearer':
        headers['Authorization'] = 'Bearer ' + (spec.auth_secret or '')
    for name, value, secret in spec.headers:
        if not secret and ('{{' in value or '{%' in value):
            value = render_text(value, values, what='header "%s"' % name)
        for known in [k for k in headers if k.lower() == name.lower()]:
            del headers[known]
        headers[name] = ' '.join(value.split()) if not secret else value.strip()
        if secret:
            hidden.add(name.lower())
    headers['X-IRIS-Event'] = payload['event']
    headers['X-IRIS-Delivery'] = delivery_id
    headers['X-IRIS-Timestamp'] = str(timestamp)
    if spec.signing_secret:
        headers['X-IRIS-Signature'] = signature(spec.signing_secret, timestamp, body)
    headers = {k: v.encode('latin-1', 'replace').decode('latin-1') for k, v in headers.items()}
    check_keys_host(keys, url)

    secrets = sorted(set(secrets_of(spec)) | set(keys.masks()), key=len, reverse=True)
    shown = text
    report = (payload.get('data') or {}).get('file') if isinstance(payload.get('data'), dict) else None
    if shown and isinstance(report, str) and report:
        shown = shown.replace(report, '(the report file, %d characters)' % len(report))
    if shown is not None:
        shown = hide(shown, secrets)
    view = {
        'method': spec.method,
        # a secret first (a keystore entry can sit in the path), then what merely looks like a key
        'url': hide(mask_url(hide(url, secrets), {n for n, _v, secret in spec.query if secret}), secrets),
        'headers': {k: MASK if k.lower() in hidden else hide(v, secrets) for k, v in headers.items()},
        'body': shown if shown is None else shown[:wv.LOG_BODY_MAX],
        'body_cut': bool(shown) and len(shown) > wv.LOG_BODY_MAX,
        'body_bytes': len(body) if body is not None else 0,
    }
    return Prepared(spec.method, url, headers, body, view, secrets)
