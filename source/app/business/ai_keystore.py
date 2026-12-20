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

"""The keystore's entries (iris-ng 2026-12-19): Settings -> AI -> Keystore, models/keystore_vocab.py.

Who does what (the routes first need *AI workflows manage* or server administrator):

- anybody there adds PERSONAL entries; they are theirs: only workflows they own read them, and they or a server
  administrator change or delete them;
- a server administrator adds SHARED entries, read by every webhook and by every workflow (`every_workflow`) or only by
  the workflows whose owner is in one of the entry's groups; only a server administrator changes or deletes them;
- the list shows a server administrator every entry, anybody else their personal entries and the shared entries their
  own workflows may read.

A secret entry's value is sealed (`iris_engine/webhooks/secret_box.py`) and never sent back: a change that leaves it
empty keeps it. A secret stays secret (a plain entry may become one, never the other way round), and a shared secret
names the hosts it may be sent to. The name and the scope stay as they were made: they are what templates and the
access rules read. Activity lines name the entry, never its value.
"""

import datetime

from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app import db
from app.iris_engine import keystore as ksr
from app.models import keystore_vocab as ks
from app.models.models import AiKeystoreEntry
from app.models.models import AiKeystoreShare

SHARED_SECRET_HOSTS = 'A shared secret names the hosts it may be sent to (Allowed hosts).'


class KeystoreEntryError(Exception):
    """Told to whoever changes the keystore; `field` names the part of the dialog it is about."""

    def __init__(self, message, status=400, field=None):
        super().__init__(message)
        self.message, self.status, self.field = message, status, field


def _iso(value):
    return value.isoformat() + 'Z' if value else None


def _names(user_ids):
    from app.models.authorization import User
    ids = {i for i in user_ids if i is not None}
    return dict(db.session.execute(select(User.id, User.name).where(User.id.in_(ids))).all()) if ids else {}


def _groups_of_entries(entry_ids):
    """{entry id: [{id, name}]}."""
    from app.models.authorization import Group
    out = {i: [] for i in entry_ids}
    if not entry_ids:
        return out
    rows = db.session.execute(select(AiKeystoreShare.entry_id, Group.group_id, Group.group_name)
                              .join(Group, Group.group_id == AiKeystoreShare.group_id)
                              .where(AiKeystoreShare.entry_id.in_(list(entry_ids)))
                              .order_by(func.lower(Group.group_name))).all()
    for entry_id, group_id, name in rows:
        out[entry_id].append({'id': group_id, 'name': name})
    return out


def _readable_ids(user_id):
    """The entries a user who is not a server administrator sees: their personal ones and every shared one their
    workflows may read."""
    return ksr.shared_ids_for(user_id) | set(db.session.scalars(select(AiKeystoreEntry.id).where(
        AiKeystoreEntry.scope == ks.PERSONAL, AiKeystoreEntry.owner_id == user_id)).all())


def _shadowed(entries, user_id):
    """The ids of shared entries a personal entry of `user_id` with the same name is read before."""
    mine = {e.name for e in entries if e.scope == ks.PERSONAL and e.owner_id == user_id}
    return {e.id for e in entries if e.scope == ks.SHARED and e.name in mine}


def may_change(entry, user_id, is_admin):
    """A server administrator changes every entry; anybody else their own personal ones."""
    return bool(is_admin) or (entry.scope == ks.PERSONAL and entry.owner_id == user_id)


def row(entry, names=None, groups=None, user_id=None, is_admin=False, shadowed=False):
    """An entry for the page. `shadowed`: a shared entry the user's own personal entry of the same name is read
    before, in the user's workflows."""
    names = names if names is not None else _names([entry.owner_id, entry.created_by_id, entry.updated_by_id])
    groups = groups if groups is not None else _groups_of_entries([entry.id])
    return {
        'id': entry.id, 'name': entry.name, 'is_secret': bool(entry.is_secret),
        'value': None if entry.is_secret else (entry.value or ''),    # a secret's value is never sent back
        'value_set': bool(entry.value),
        'description': entry.description or '',
        'scope': entry.scope, 'scope_label': ks.SCOPE_LABELS.get(entry.scope, entry.scope),
        'owner_id': entry.owner_id, 'owner': names.get(entry.owner_id),
        'every_workflow': bool(entry.every_workflow), 'groups': groups.get(entry.id, []),
        'allowed_hosts': list(entry.allowed_hosts or []),
        'created_at': _iso(entry.created_at), 'created_by': names.get(entry.created_by_id),
        'updated_at': _iso(entry.updated_at), 'updated_by': names.get(entry.updated_by_id),
        'last_used_at': _iso(entry.last_used_at),
        'can_edit': may_change(entry, user_id, is_admin),
        'shadowed': bool(shadowed),
    }


def list_rows(user_id, is_admin):
    q = select(AiKeystoreEntry)
    if not is_admin:
        q = q.where(AiKeystoreEntry.id.in_(list(_readable_ids(user_id)) or [0]))
    entries = db.session.scalars(q.order_by(AiKeystoreEntry.name, AiKeystoreEntry.scope,
                                            AiKeystoreEntry.id)).all()
    names = _names([u for e in entries for u in (e.owner_id, e.created_by_id, e.updated_by_id)])
    groups = _groups_of_entries([e.id for e in entries])
    shadowed = _shadowed(entries, user_id)
    return [row(e, names, groups, user_id, is_admin, e.id in shadowed) for e in entries]


def page_data(user_id, is_admin):
    """What the page needs besides the rows: may this user add shared entries, the groups to pick from, the limits."""
    from app.models.authorization import Group
    groups = [{'id': g, 'name': n} for g, n in db.session.execute(
        select(Group.group_id, Group.group_name).order_by(func.lower(Group.group_name))).all()] if is_admin else []
    return {'can_share': bool(is_admin), 'groups': groups,
            'limits': {'name': ks.NAME_MAX, 'value': ks.VALUE_MAX, 'description': ks.DESCRIPTION_MAX,
                       'hosts': ks.HOSTS_MAX, 'groups': ks.GROUPS_MAX}}


def get(entry_id, user_id, is_admin):
    """The entry, as one this user may see: 404 otherwise (as one that does not exist)."""
    entry = db.session.get(AiKeystoreEntry, entry_id)
    if entry is None:
        raise KeystoreEntryError('No such keystore entry.', 404)
    if not is_admin and entry.id not in _readable_ids(user_id):
        raise KeystoreEntryError('No such keystore entry.', 404)
    return entry


# ------------------------------------------------------------------------------ checking a body

def _flag(body, key, default, label):
    value = body.get(key, default)
    if not isinstance(value, bool):
        raise KeystoreEntryError('%s is true or false.' % label, field=key)
    return value


def _value(value, secret):
    """The value as stored before sealing; None = left empty."""
    if value is None or value == '':
        return None
    if not isinstance(value, str):
        raise KeystoreEntryError('The value is text.', field='value')
    if secret:
        value = value.strip()
    if not value:
        return None
    if len(value) > ks.VALUE_MAX:
        raise KeystoreEntryError('The value is longer than %d characters.' % ks.VALUE_MAX, field='value')
    allowed = '' if secret else '\t\n\r'
    if any((ord(c) < 32 and c not in allowed) or ord(c) == 127 for c in value):
        raise KeystoreEntryError('A secret value holds no line break or control character.' if secret else
                                 'The value holds a control character.', field='value')
    return value


def _description(body, stored=''):
    value = body.get('description', stored)
    if value is None:
        return ''
    if not isinstance(value, str):
        raise KeystoreEntryError('The description is text.', field='description')
    value = value.strip()
    if len(value) > ks.DESCRIPTION_MAX:
        raise KeystoreEntryError('The description is longer than %d characters.' % ks.DESCRIPTION_MAX,
                                 field='description')
    return value


def _hosts(value):
    if value is None:
        return []
    if isinstance(value, str):                     # the dialog's text box: one per line
        value = [line for line in value.splitlines()]
    if not isinstance(value, list):
        raise KeystoreEntryError('The allowed hosts are a list of host names.', field='allowed_hosts')
    out = []
    for item in value:
        if isinstance(item, str) and not item.strip():
            continue
        host = ksr.clean_host(item)
        if host is None:
            raise KeystoreEntryError('%s is not a host name: write example.org, or *.example.org for its subdomains '
                                     '(no scheme, port or path).' % str(item)[:80].strip(), field='allowed_hosts')
        if host not in out:
            out.append(host)
    if len(out) > ks.HOSTS_MAX:
        raise KeystoreEntryError('At most %d allowed hosts.' % ks.HOSTS_MAX, field='allowed_hosts')
    return out


def _group_ids(value):
    from app.models.authorization import Group
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > ks.GROUPS_MAX:
        raise KeystoreEntryError('groups is a list of at most %d group numbers.' % ks.GROUPS_MAX, field='groups')
    ids = []
    for g in value:
        if not isinstance(g, int) or isinstance(g, bool) or not 0 < g < 2 ** 31:
            raise KeystoreEntryError('groups is a list of group numbers.', field='groups')
        if g not in ids:
            ids.append(g)
    if ids:
        known = set(db.session.scalars(select(Group.group_id).where(Group.group_id.in_(ids))).all())
        if set(ids) - known:
            raise KeystoreEntryError('No such group: %s.' % ', '.join(str(i) for i in ids if i not in known),
                                     field='groups')
    return ids


def _set_groups(entry, ids):
    current = set(db.session.scalars(select(AiKeystoreShare.group_id).where(
        AiKeystoreShare.entry_id == entry.id)).all())
    for gone in current - set(ids):
        db.session.delete(db.session.get(AiKeystoreShare, (entry.id, gone)))
    for new in [i for i in ids if i not in current]:
        db.session.add(AiKeystoreShare(entry_id=entry.id, group_id=new))


def _save(name):
    try:
        db.session.commit()
    except IntegrityError as e:
        db.session.rollback()
        if 'uq_ai_keystore_entry' in str(e.orig):
            raise KeystoreEntryError('There is an entry %s already.' % name, 409, 'name') from e
        raise


def _taken(name, scope, owner_id, entry_id=None):
    q = select(AiKeystoreEntry.id).where(AiKeystoreEntry.name == name, AiKeystoreEntry.scope == scope)
    if scope == ks.PERSONAL:
        q = q.where(AiKeystoreEntry.owner_id == owner_id)
    if entry_id is not None:
        q = q.where(AiKeystoreEntry.id != entry_id)
    return db.session.scalar(q.limit(1)) is not None


# ------------------------------------------------------------------------------ changing it

def create(body, user_id, is_admin):
    from app.iris_engine.webhooks.secret_box import seal
    if not isinstance(body, dict):
        raise KeystoreEntryError('The body must be a JSON object.')
    if db.session.scalar(select(func.count()).select_from(AiKeystoreEntry)) >= ks.ENTRIES_MAX:
        raise KeystoreEntryError('The keystore holds %d entries already; delete one first.' % ks.ENTRIES_MAX, 409)
    name = body.get('name')
    if isinstance(name, str):
        name = name.strip()
    if not ks.is_name(name):
        raise KeystoreEntryError('A name is A-Z, 0-9 and _, at most %d characters.' % ks.NAME_MAX, field='name')
    scope = body.get('scope', ks.PERSONAL)
    if scope not in ks.SCOPES:
        raise KeystoreEntryError('The scope is personal or shared.', field='scope')
    if scope == ks.SHARED and not is_admin:
        raise KeystoreEntryError('Only a server administrator adds a shared entry.', 403, 'scope')
    secret = _flag(body, 'is_secret', True, '"Secret"')
    value = _value(body.get('value'), secret)
    if value is None:
        raise KeystoreEntryError('Enter the value.', field='value')
    every = _flag(body, 'every_workflow', False, '"Every workflow"') if scope == ks.SHARED else False
    groups = _group_ids(body.get('groups')) if scope == ks.SHARED else []
    if scope == ks.PERSONAL and (body.get('every_workflow') or body.get('groups')):
        raise KeystoreEntryError('A personal entry is read by its owner\'s workflows only: it has no groups.',
                                 field='groups')
    hosts = _hosts(body.get('allowed_hosts'))
    if scope == ks.SHARED and secret and not hosts:
        raise KeystoreEntryError(SHARED_SECRET_HOSTS, field='allowed_hosts')
    owner_id = user_id if scope == ks.PERSONAL else None
    if _taken(name, scope, owner_id):
        raise KeystoreEntryError('There is %s entry %s already.' % ('a personal' if scope == ks.PERSONAL
                                                                    else 'a shared', name), 409, 'name')
    now = datetime.datetime.utcnow()
    entry = AiKeystoreEntry(name=name, value=seal(value) if secret else value, is_secret=secret,
                            description=_description(body), scope=scope, owner_id=owner_id, every_workflow=every,
                            allowed_hosts=hosts, created_at=now, created_by_id=user_id, updated_at=now,
                            updated_by_id=user_id)
    db.session.add(entry)
    db.session.flush()
    _set_groups(entry, groups)
    _save(name)
    return entry


def change(entry, body, user_id, is_admin):
    """Returns the entry; what changed is in the entry. Raises KeystoreEntryError."""
    from app.iris_engine.webhooks.secret_box import seal
    if not may_change(entry, user_id, is_admin):
        raise KeystoreEntryError('Only its owner or a server administrator changes a personal entry; only a server '
                                 'administrator a shared one.', 403)
    if not isinstance(body, dict):
        raise KeystoreEntryError('The body must be a JSON object.')
    for key, label in (('name', 'name'), ('scope', 'scope')):
        if key in body and body[key] != getattr(entry, key):
            raise KeystoreEntryError('The %s stays as it is: add a new entry instead (templates and the access rules '
                                     'read it).' % label, field=key)
    secret = _flag(body, 'is_secret', bool(entry.is_secret), '"Secret"')
    if entry.is_secret and not secret:
        raise KeystoreEntryError('A secret entry stays secret: its value is never shown again. Add a plain entry '
                                 'instead.', field='is_secret')
    value = _value(body.get('value'), secret)
    if value is None:
        if not entry.is_secret and secret:
            value = _value(entry.value or None, True)    # a plain entry made secret keeps its value, now sealed
        if value is None and not entry.is_secret and 'value' in body:
            raise KeystoreEntryError('Enter the value.', field='value')
    if entry.scope == ks.SHARED:
        every = _flag(body, 'every_workflow', bool(entry.every_workflow), '"Every workflow"')
        groups = _group_ids(body['groups']) if 'groups' in body else None
    else:
        every, groups = False, None
        if body.get('every_workflow') or body.get('groups'):
            raise KeystoreEntryError('A personal entry is read by its owner\'s workflows only: it has no groups.',
                                     field='groups')
    hosts = _hosts(body['allowed_hosts']) if 'allowed_hosts' in body else list(entry.allowed_hosts or [])
    if entry.scope == ks.SHARED and secret and not hosts:
        raise KeystoreEntryError(SHARED_SECRET_HOSTS, field='allowed_hosts')
    entry.description = _description(body, entry.description or '')
    if value is not None:
        entry.value = seal(value) if secret else value
    entry.is_secret = secret
    entry.every_workflow = every
    entry.allowed_hosts = hosts
    if groups is not None:
        _set_groups(entry, groups)
    entry.updated_at, entry.updated_by_id = datetime.datetime.utcnow(), user_id
    _save(entry.name)
    return entry


def remove(entry, user_id, is_admin):
    if not may_change(entry, user_id, is_admin):
        raise KeystoreEntryError('Only its owner or a server administrator deletes a personal entry; only a server '
                                 'administrator a shared one.', 403)
    db.session.delete(entry)
    db.session.commit()


def label(entry):
    """How an activity line names an entry: its name and scope, never its value."""
    if entry.scope == ks.PERSONAL:
        return 'personal keystore entry %s' % entry.name
    return 'shared keystore entry %s' % entry.name
