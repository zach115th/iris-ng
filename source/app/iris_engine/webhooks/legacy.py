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

"""A webhook of the IrisWebHooks module -> what the editor would save for the same one (iris-ng 2026-12-14).

The copy sends what the module sends: the same fields of the same objects, the same types. The module has two ways to
write a body, and both become a JSON template:

- `use_rendering`: %TITLE%, %DESCRIPTION% and %FILE% are replaced anywhere in it;
- otherwise every text is the path of a field (`cases.case_id`, `iocs.ioc_value`, `object_url`), or a text with
  `${{paths}}` in it. A path that leads nowhere is an empty text, and so is a fixed text: the module takes it for a
  path.

`notes` tell the administrator where the copy differs. No database here; `business/webhooks.py` reads the module's row
and saves the copies.
"""

import hashlib
import json
import re
from urllib.parse import unquote
from urllib.parse import urlsplit

from app.iris_engine.webhooks.render import HEADER_NAME
from app.models import webhook_vocab as wv

MODULE_NAME = 'iris_webhooks_module'
CONFIG_PARAM = 'wh_configuration'

# the module's word for its list of objects -> the object type here
ROOTS = {'cases': 'case', 'assets': 'asset', 'notes': 'note', 'iocs': 'ioc', 'events': 'timeline_event',
         'evidences': 'evidence', 'tasks': 'task', 'alerts': 'alert'}
_SUMMARY = {'markdown': '{{ summary_markdown }}', 'markdown_slack': '{{ summary_slack }}',
            'html': '{{ summary_html }}'}
_TITLE = "[{{ case.name or 'N/A' }}] {{ event_label }}"
_PLACEHOLDER = re.compile(r'%(?:TITLE|DESCRIPTION|FILE)%')
_SECRET_HEADER = re.compile(r'auth|token|key|secret|pass|cookie|signature|credential', re.IGNORECASE)
_SAFE_KEY = re.compile(r'[^\'"\\{}%\r\n]+')
_JINJA = re.compile(r'\{(?=[{%#])|\{$')


class NotImportable(Exception):
    """Why this one cannot be copied, for the administrator."""


def digest(hook):
    """Recognises a webhook of the module that was copied before."""
    return hashlib.sha256(json.dumps(hook, sort_keys=True, default=str).encode('utf-8')).hexdigest()


def read_config(module_config):
    """(the module's JSON configuration, what is wrong with it or None) from `iris_module.module_config`."""
    entry = next((p for p in module_config or [] if isinstance(p, dict) and p.get('param_name') == CONFIG_PARAM), None)
    value = (entry or {}).get('value')
    if value is None or value == '':
        return {}, None
    try:
        config = json.loads(value) if isinstance(value, str) else value
    except ValueError:
        return {}, 'The configuration of the module is not valid JSON.'
    if not isinstance(config, dict) or not isinstance(config.get('webhooks', []), (list, type(None))):
        return {}, 'The configuration of the module is not what the module expects.'
    return config, None


# ------------------------------------------------------------------------------ events

def _is_preload_delete(trigger):
    """Whether a trigger is `on_preload_<word>_delete`, a word being letters and digits (as str.isalnum reads them)
    and `_`, as the pattern used before read it. Plain string tests: code scanning reads a pattern of that shape as
    slow (#59)."""
    middle = trigger[len('on_preload_'):-len('_delete')]
    return (trigger.startswith('on_preload_') and trigger.endswith('_delete') and middle != ''
            and all(c == '_' or c.isalnum() for c in middle))


def _triggers(hook, notes):
    """(event names, item menus) of `trigger_on`."""
    names, menus = set(), set()
    triggers = hook.get('trigger_on')
    for trigger in [triggers] if isinstance(triggers, str) else triggers or []:
        if trigger in ('all', 'all_create', 'all_update', 'all_delete'):
            ending = trigger[len('all'):]
            names.update(e.name for e in wv.HOOK_EVENTS if e.hook.endswith(ending))
        elif trigger in wv.EVENT_BY_HOOK:
            names.add(wv.EVENT_BY_HOOK[trigger].name)
        elif isinstance(trigger, str) and _is_preload_delete(trigger) \
                and trigger.replace('_preload_', '_postload_') in wv.EVENT_BY_HOOK:
            names.add(wv.EVENT_BY_HOOK[trigger.replace('_preload_', '_postload_')].name)
        elif isinstance(trigger, str) and trigger.startswith('on_manual_trigger_') \
                and trigger[len('on_manual_trigger_'):] in wv.MANUAL_TYPE_NAMES:
            if hook.get('manual_trigger_name'):
                menus.add(trigger[len('on_manual_trigger_'):])
            else:
                notes.append('%s was left out: it has no manual_trigger_name, so the module shows no menu entry either.'
                             % trigger)
        else:
            notes.append('%s was left out: the module does not support it.' % str(trigger)[:80])
    return [n for n in wv.HOOK_EVENT_NAMES if n in names], [m for m in wv.MANUAL_TYPE_NAMES if m in menus]


# ------------------------------------------------------------------------------ texts

def _literal(text):
    """A fixed text inside a template: what Jinja would read as its own is written out."""
    return _JINJA.sub("{{ '{' }}", text)


def _template(parts):
    """[(text, is an expression)] -> one template; a text without any variable stays as it is."""
    if not any(dynamic for _t, dynamic in parts):
        text = ''.join(t for t, _d in parts)
        return _literal(text) if '{{' in text or '{%' in text else text
    return ''.join(t if dynamic else _literal(t) for t, dynamic in parts)


def _split(pattern, text):
    """[(piece, the match or None)] in order."""
    out, at = [], 0
    for m in pattern.finditer(text):
        out.append((text[at:m.start()], None))
        out.append((m.group(), m))
        at = m.end()
    out.append((text[at:], None))
    return [p for p in out if p[0]]


def _split_paths(text):
    """[(piece, its path or None)] for the module's ${{ path }}: up to the first }} on the same line.

    One pass (code scanning #59): a pattern restarted at every ${{ that no }} closes on its line, a time that grows
    with the square of the line. A ${{ no }} closes on its line leaves the rest of that line as text, as before.
    """
    out, at, i = [], 0, 0
    while True:
        start = text.find('${{', i)
        if start < 0:
            break
        eol = text.find('\n', start)
        eol = len(text) if eol < 0 else eol
        close = text.find('}}', start + 3, eol)
        if close < 0:
            i = eol
            continue
        out.append((text[at:start], None))
        out.append((text[start:close + 2], text[start + 3:close]))
        at = i = close + 2
    out.append((text[at:], None))
    return [p for p in out if p[0]]


class _Body:
    """One body being translated. `kinds` = the object types its events are about."""

    def __init__(self, hook, kinds):
        self.kinds = kinds
        self.rendering = hook.get('request_rendering')
        self.rendered = bool(hook.get('use_rendering'))
        self.fixed, self.never_sent, self.uses = [], [], set()

    def expression(self, path):
        """The Jinja expression of a module path, without the braces; None when it names no field."""
        root, dot, rest = path.partition('.')
        if path == 'object_url':
            self.uses.add('url')
            return "url or ''"
        kind = ROOTS.get(root)
        if kind is None or (dot and not _SAFE_KEY.fullmatch(rest)):
            return None
        only = self.kinds == {kind}
        if not dot:
            return '[data]' if only else "[data] if object_type == '%s' else ''" % kind
        return "%s | pick('%s')" % ('data' if only else "(data if object_type == '%s' else none)" % kind, rest)

    def text(self, value, where):
        if self.rendered:
            parts = []
            for piece, found in _split(_PLACEHOLDER, value):
                if found is None:
                    parts.append((piece, False))
                elif piece == '%TITLE%':
                    self.uses.add('words')
                    parts.append((_TITLE, True))
                elif piece == '%FILE%':
                    parts.append(("{{ data.file or '' }}", True))
                else:
                    self.uses.add('words')
                    parts.append((_SUMMARY.get(self.rendering, "{{ summary }}{{ ' ' ~ url if url }}"), True))
            return _template(parts)
        if '${{' in value:
            parts = []
            for piece, path in _split_paths(value):
                expression = self.expression(path) if path is not None else None
                if path is None:
                    parts.append((piece, False))
                elif expression is not None:
                    parts.append(('{{ (%s) | string }}' % expression, True))
            return _template(parts)
        expression = self.expression(value)
        if expression is None:
            self.fixed.append((where, value))
            return ''
        return '{{ %s }}' % expression

    def tree(self, node, where=''):
        if isinstance(node, str):
            return self.text(node, where or 'the body')
        if isinstance(node, dict):
            return {str(k): self.tree(v, '%s.%s' % (where, k) if where else str(k)) for k, v in node.items()}
        if not self.rendered:
            self.never_sent.append(where or 'the body')          # the module stops at anything but a text or an object
        if isinstance(node, list):
            return [self.tree(v, '%s[%d]' % (where, i)) for i, v in enumerate(node)]
        return node


# ------------------------------------------------------------------------------ address and headers

def _address(hook, body, notes):
    url = hook.get('request_url')
    if not isinstance(url, str) or not url.strip():
        raise NotImportable('It has no request_url.')
    url = url.strip()
    try:
        parts = urlsplit(url)
        login, password, host = parts.username, parts.password, parts.netloc.rpartition('@')[2]
    except ValueError as e:
        raise NotImportable('Its address cannot be read: %s.' % e) from e
    if '@' in parts.netloc:
        url = url.replace(parts.netloc, host, 1)
        body.update(auth_type='basic', auth_username=unquote(login or ''), auth_secret=unquote(password or ''))
        notes.append('The user name and password in the address became a basic sign-in.')
    origin, slash, rest = url.partition('://')
    host, cut, rest = rest.partition('/')
    body['url'] = origin + slash + host + (cut + _literal(rest) if cut else '')


def _headers(hook, notes):
    headers = hook.get('request_headers') or {}
    if not isinstance(headers, dict):
        notes.append('request_headers was left out: it is not an object.')
        return []
    out = []
    for name, value in headers.items():
        if not HEADER_NAME.fullmatch(str(name)) or str(name).lower() in ('host', 'content-length') \
                or str(name).lower().startswith('x-iris-'):
            notes.append('The header %s was left out: IRIS sets it itself.' % str(name)[:60])
            continue
        value = '' if value is None else str(value).strip()
        secret = bool(value) and bool(_SECRET_HEADER.search(name))
        out.append({'name': name, 'value': value if secret else _literal(value), 'secret': secret})
    return out


# ------------------------------------------------------------------------------ one webhook

def translate(hook):
    """(the editor's JSON, was it active, notes). Raises NotImportable."""
    if not isinstance(hook, dict):
        raise NotImportable('It is not an object.')
    if hook.get('request_body') is None or hook.get('trigger_on') is None or hook.get('name') is None:
        raise NotImportable('name, request_url, request_body or trigger_on is missing.')
    notes = []
    events, menus = _triggers(hook, notes)
    kinds = {wv.EVENT_BY_NAME[n].object_type for n in events} | {wv.MANUAL_OBJECT[m] for m in menus}
    translator = _Body(hook, kinds)
    tree = translator.tree(hook['request_body'])
    out = {
        'name': ' '.join(str(hook['name']).split())[:wv.NAME_MAX] or 'Webhook',
        'description': 'Copied from the IrisWebHooks module.', 'events': events, 'manual_types': menus,
        'manual_label': ' '.join(str(hook.get('manual_trigger_name') or '').split())[:wv.LABEL_MAX],
        'method': 'POST', 'body_mode': 'template', 'body_template': json.dumps(tree, indent=2, ensure_ascii=False),
        'content_type': wv.DEFAULT_CONTENT_TYPE, 'auth_type': 'none',
        'verify_tls': hook.get('verify_ssl') is not False, 'headers': _headers(hook, notes),
    }
    _address(hook, out, notes)

    if translator.never_sent:
        notes.append('The module never sent this one: it stops at %s, which is neither a text nor an object. The copy '
                     'sends it.' % ', '.join(translator.never_sent[:5]))
    for where, value in translator.fixed[:10]:
        notes.append('%s: the module sends an empty text here, because "%s" is not the path of a field. So does the '
                     'copy; write the text into the template if it is meant.' % (where, value[:60]))
    if any('.comment' in n or n.endswith('.deleted') for n in events):
        notes.append('The module fails on deletions and comments. The copy sends them.')
    if menus:
        notes.append('Several objects chosen in a list go out as one request each, not as one request for all.')
    if 'words' in translator.uses:
        notes.append('The title and the description are worded a little differently.')
    if 'url' in translator.uses and kinds & {'ioc', 'alert'}:
        notes.append("object_url is the page of the object. The module leaves it empty for an IOC, and an alert's "
                     "leads to raw data.")
    return out, hook.get('active') is not False, notes
