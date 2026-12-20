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

"""`{{ key('NAME') }}`: the keystore's values in a template (iris-ng 2026-12-19; models/keystore_vocab.py).

A `Keys` answers for one principal and one piece of work (a workflow node, a webhook request):

- a workflow reads its OWNER's personal entries first, then the shared entries for every workflow or for a group its
  owner is in; a webhook reads every shared entry, never a personal one;
- a workflow handed to a new owner reads nothing until that owner saves it or switches it on
  (`ai_workflow.keystore_owner_id`): somebody else's graph never spends their entries, a test run included;
- a secret is given only where `secret_ok` (an HTTP request: its address, query, headers, body, and a secret field
  holding `{{ key('NAME') }}` alone); anywhere else naming one is an error, never its value;
- a template calls it only as a whole expression, `{{ key('NAME') }}` (inside {% if %} / {% for %} bodies too): what it
  prints is the value itself, never a value changed, compared or kept in a variable, so the masks below always find
  it in a request's log (`template_refs` refuses anything else when the template is saved);
- every entry it gave is remembered: `check_host()` refuses a request to a host one of them does not allow, `masks()`
  is every form of the secrets given (raw, percent-, form-, JSON- and base64-encoded) for the logs, `touch()` stamps
  `last_used_at`.

The workflow engine binds a `Keys` to the node it runs (`bound()`); `steps.render` reads it through `plain_function()`
and the HTTP request node through `current()`. Static checks (`template_refs`, `ref_name`) are plain walks of Jinja's
parse tree and string tests, no pattern over user text (code scanning #59).
"""

import base64
import contextvars
import datetime
import json
from collections import namedtuple
from contextlib import contextmanager
from urllib.parse import quote
from urllib.parse import quote_plus
from urllib.parse import urlsplit

from sqlalchemy import or_
from sqlalchemy import select
from sqlalchemy import update

from app import db
from app.models import keystore_vocab as ks

Entry = namedtuple('Entry', 'id name value is_secret allowed_hosts scope')

NOT_HERE = ('%s is a secret: a secret keystore entry fills in only an HTTP request (its address, query, headers, '
            'body, password or token).')
HANDED = ('This workflow was handed to its owner, who has not saved it or switched it on since: it reads no keystore '
          'entry (%s) until they look at it and save it.')
UNREADABLE = ('The keystore entry %s cannot be read any more (the server\'s secret key changed): enter its value again '
              'in Settings -> AI -> Keystore.')


class KeystoreError(ValueError):
    """A `key('NAME')` that cannot be given here; the message is for the workflow's author or the administrator."""


# ------------------------------------------------------------------------------ reading templates (no database)

def ref_name(value):
    """The NAME of a text that is `{{ key('NAME') }}` and nothing else (white space around it allowed), else None.
    What a secret field (a secret header, the password or token) holds instead of the secret itself."""
    if not isinstance(value, str) or len(value) > ks.NAME_MAX + 40:
        return None
    text_ = value.strip()
    if len(text_) < 4 or not text_.startswith('{{') or not text_.endswith('}}'):
        return None
    inner = text_[2:-2].strip()
    if not inner.startswith('key(') or not inner.endswith(')'):
        return None
    arg = inner[4:-1].strip()
    if len(arg) < 3 or arg[0] not in '\'"' or arg[-1] != arg[0]:
        return None
    name = arg[1:-1]
    return name if ks.is_name(name) else None


WHOLE_ONLY = ("key('NAME') is written alone between {{ and }}: its value is not changed, compared or kept in a "
              "variable.")


def template_refs(template):
    """(names, problem): the entries a template reads and a text when `key` is used other than as a whole
    `{{ key('NAME') }}` (a name in a variable, a call with other arguments, `key` alone, a filter, an operator, a
    condition, a variable or a block around it). A template that does not parse gives ([], None): its syntax is
    reported where it is checked. A walk of Jinja's parse tree, no pattern over the text."""
    if not isinstance(template, str) or 'key' not in template:
        return [], None
    from jinja2 import TemplateSyntaxError
    from jinja2 import nodes
    from app.iris_engine.webhooks.render import _TEXT
    try:
        tree = _TEXT.parse(template)
    except (TemplateSyntaxError, RecursionError):
        return [], None
    around = (nodes.Template, nodes.Output, nodes.If, nodes.For)   # what may hold the {{ }} that calls it
    names, problem = [], None
    stack = [(tree, ())]
    while stack:
        node, parents = stack.pop()
        parent = parents[-1] if parents else None
        if isinstance(node, nodes.Name) and node.name == 'key' \
                and not (isinstance(parent, nodes.Call) and parent.node is node):
            problem = "key is used only as key('NAME')."
        if isinstance(node, nodes.Call) and isinstance(node.node, nodes.Name) and node.node.name == 'key':
            arg = node.args[0] if len(node.args) == 1 else None
            if arg is None or node.kwargs or node.dyn_args or node.dyn_kwargs or not isinstance(arg, nodes.Const) \
                    or not isinstance(arg.value, str):
                problem = "key() takes the entry's name in quotes, as key('NAME')."
            elif not ks.is_name(arg.value):
                problem = '%s is not a keystore name: A-Z, 0-9 and _, at most %d characters.' % (
                    json.dumps(arg.value)[:70], ks.NAME_MAX)
            elif not isinstance(parent, nodes.Output) or not all(isinstance(p, around) for p in parents):
                problem = WHOLE_ONLY
            elif arg.value not in names:
                names.append(arg.value)
        stack.extend((child, parents + (node,)) for child in reversed(list(node.iter_child_nodes())))
    return names, problem


def clean_host(value):
    """A host as stored (lower case, no trailing dot), `*.` + a domain for its subdomains; None when it is not one."""
    if not isinstance(value, str):
        return None
    host = value.strip().lower().rstrip('.')
    wild = host.startswith('*.')
    bare = host[2:] if wild else host
    if not bare or len(host) > ks.HOST_MAX:
        return None
    labels = bare.split('.')
    if wild and len(labels) < 2:
        return None
    for label in labels:
        if not label or len(label) > ks.HOST_LABEL_MAX or label[0] == '-' or label[-1] == '-' \
                or not all(c in ks.HOST_CHARS for c in label):
            return None
    return host


def host_matches(host, pattern):
    """The host itself, or for `*.example.com` any subdomain of example.com at any depth (not example.com)."""
    host = (host or '').strip().lower().rstrip('.')
    if not host or not pattern:
        return False
    if pattern.startswith('*.'):
        return host.endswith(pattern[1:]) and len(host) > len(pattern) - 1
    return host == pattern


def variants(value):
    """The forms a secret can take in a request or a reply: as typed, percent-encoded (an address), form-encoded, inside
    a JSON string, base64, as a header carries it."""
    if not isinstance(value, str) or len(value) < ks.MASK_MIN:
        return set()
    out = {value, quote(value, safe=''), quote_plus(value), json.dumps(value)[1:-1],
           json.dumps(value, ensure_ascii=False)[1:-1], base64.b64encode(value.encode('utf-8')).decode(),
           ' '.join(value.split())}                     # a header's value loses its runs of white space
    return {v for v in out if len(v) >= ks.MASK_MIN}


# ------------------------------------------------------------------------------ who reads what

def _groups_of(user_id):
    from app.models.authorization import UserGroup
    return set(db.session.scalars(select(UserGroup.group_id).where(UserGroup.user_id == user_id)).all())


def shared_ids_for(owner_id):
    """The ids of every shared entry a workflow owned by `owner_id` may read (for every workflow, or for a group the
    owner is in), whether or not a personal entry of the same name is read first."""
    from app.models.models import AiKeystoreEntry as E
    from app.models.models import AiKeystoreShare as S
    shared = [E.every_workflow.is_(True)]
    groups = _groups_of(owner_id) if owner_id is not None else set()
    if groups:
        shared.append(E.id.in_(select(S.entry_id).where(S.group_id.in_(list(groups)))))
    return set(db.session.scalars(select(E.id).where(E.scope == ks.SHARED, or_(*shared))).all())


def entries_for(owner_id=None, webhooks=False):
    """{name: Entry} a workflow owned by `owner_id` reads (its personal entry wins over a shared one of the same name),
    or a webhook (`webhooks`: every shared entry)."""
    from app.models.models import AiKeystoreEntry as E
    from app.models.models import AiKeystoreShare as S
    if webhooks:
        where = E.scope == ks.SHARED
    else:
        shared = [E.every_workflow.is_(True)]
        groups = _groups_of(owner_id) if owner_id is not None else set()
        if groups:
            shared.append(E.id.in_(select(S.entry_id).where(S.group_id.in_(list(groups)))))
        where = (E.scope == ks.SHARED) & or_(*shared)
        if owner_id is not None:
            where = or_(where, (E.scope == ks.PERSONAL) & (E.owner_id == owner_id))
    out = {}
    for row in db.session.execute(select(E.id, E.name, E.value, E.is_secret, E.allowed_hosts, E.scope).where(where)):
        entry = Entry(row.id, row.name, row.value, bool(row.is_secret), list(row.allowed_hosts or []), row.scope)
        if entry.name not in out or entry.scope == ks.PERSONAL:
            out[entry.name] = entry
    return out


class Keys:
    """The keystore as one workflow (by its owner, read when first needed) or the webhooks see it."""

    def __init__(self, workflow_id=None, owner_id=None, webhooks=False):
        self.workflow_id = workflow_id
        self.webhooks = webhooks
        self._owner_id = owner_id
        self._owner_known = workflow_id is None
        self._entries = None
        self._values = {}                 # name -> the value given
        self._used = {}                   # name -> Entry
        self._secrets = set()
        self._none = False
        self._handed = False

    @classmethod
    def for_workflow(cls, workflow_id):
        return cls(workflow_id=workflow_id)

    @classmethod
    def for_webhooks(cls):
        return cls(webhooks=True)

    @classmethod
    def none(cls):
        """No keystore at all: every key('NAME') is refused."""
        keys = cls()
        keys._entries, keys._none = {}, True
        return keys

    def owner_id(self):
        if not self._owner_known:
            from app.models.models import AiWorkflow
            row = db.session.execute(select(AiWorkflow.owner_id, AiWorkflow.keystore_owner_id)
                                     .where(AiWorkflow.id == self.workflow_id)).first()
            self._owner_id = row.owner_id if row else None
            self._handed = row is None or row.keystore_owner_id != row.owner_id
            self._owner_known = True
        return self._owner_id

    def entries(self):
        if self._entries is None:
            owner = None if self.webhooks else self.owner_id()
            self._entries = {} if self._handed else entries_for(owner, self.webhooks)
        return self._entries

    def _missing(self, name):
        if self._none:
            return KeystoreError('key() is not available here.')
        if self._handed:
            return KeystoreError(HANDED % name)
        if self.webhooks:
            return KeystoreError('No shared keystore entry %s (Settings -> AI -> Keystore).' % name)
        return KeystoreError('No keystore entry %s that this workflow may use: a personal entry of its owner, or a '
                             'shared one (Settings -> AI -> Keystore).' % name)

    def value(self, name, secret_ok):
        """The value of `name`; raises KeystoreError."""
        if not ks.is_name(name):
            raise KeystoreError('%s is not a keystore name: A-Z, 0-9 and _, at most %d characters.'
                                % (json.dumps(name, default=str)[:70], ks.NAME_MAX))
        entry = self._used.get(name) or self.entries().get(name)
        if entry is None:
            raise self._missing(name)
        if entry.is_secret and not secret_ok:
            raise KeystoreError(NOT_HERE % name)
        if name not in self._values:
            if entry.is_secret:
                from app.iris_engine.webhooks.secret_box import SecretUnreadable
                from app.iris_engine.webhooks.secret_box import unseal
                try:
                    plain = unseal(entry.value)
                except SecretUnreadable as e:
                    raise KeystoreError(UNREADABLE % name) from e
                self._secrets.add(plain)
            else:
                plain = entry.value or ''
            self._values[name] = plain
            self._used[name] = entry
        return self._values[name]

    def function(self, secret_ok):
        """`key` as a template calls it."""
        def key(name):
            return self.value(name, secret_ok)
        return key

    def resolve(self, value, secret_ok=True):
        """A stored secret field: `{{ key('NAME') }}` alone becomes the entry's value; anything else is returned."""
        name = ref_name(value)
        return self.value(name, secret_ok) if name else value

    def check_host(self, url):
        """Refuse a request to a host an entry given for it does not allow (KeystoreError)."""
        try:
            host = urlsplit(url or '').hostname
        except ValueError:
            host = None
        for name in sorted(self._used):
            allowed = self._used[name].allowed_hosts
            if allowed and not any(host_matches(host, p) for p in allowed):
                raise KeystoreError('The keystore entry %s may not be sent to %s: its allowed hosts are %s.'
                                    % (name, host or 'this address', ', '.join(allowed[:5])
                                       + (' and more' if len(allowed) > 5 else '')))

    def masks(self):
        out = set()
        for value in self._secrets:
            out |= variants(value)
        return sorted(out, key=len, reverse=True)

    @property
    def used(self):
        return sorted(self._used)

    def touch(self):
        """Stamp `last_used_at` of every entry given, on a connection of its own (never part of the caller's work)."""
        ids = sorted({e.id for e in self._used.values()})
        if not ids:
            return
        from app.models.models import AiKeystoreEntry
        try:
            with db.engine.begin() as conn:
                conn.execute(update(AiKeystoreEntry).where(AiKeystoreEntry.id.in_(ids))
                             .values(last_used_at=datetime.datetime.utcnow()))
        except Exception:  # noqa: BLE001 - "last used" is a note, never a reason for a request to fail
            pass


# ------------------------------------------------------------------------------ the workflow node being run

_BOUND = contextvars.ContextVar('iris_keystore_keys', default=None)


@contextmanager
def bound(keys):
    """`keys` is what `key()` reads while the block runs (one workflow node)."""
    token = _BOUND.set(keys)
    try:
        yield keys
    finally:
        _BOUND.reset(token)


def current():
    return _BOUND.get()


def _unavailable(name):
    raise KeystoreError('key() is not available here.')


def plain_function():
    """`key` for a template outside an HTTP request: plain entries only."""
    keys = current()
    return _unavailable if keys is None else keys.function(False)
