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

"""The keystore's one vocabulary (iris-ng 2026-12-19): names, scopes, limits and the CHECKs. Import-free: the models,
the migration, the business layer, the resolver and the page read it.

An entry is referenced from a template as `{{ key('NAME') }}`. A personal entry is its owner's: only workflows they
own use it. A shared entry is a server administrator's: every webhook uses it, and every workflow (`every_workflow`) or
only the workflows whose owner is in one of its groups. A secret entry fills in only an HTTP request (an HTTP request
node, a webhook); a plain one any template.
"""

NAME_MAX = 64
NAME_CHARS = frozenset('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_')
VALUE_MAX = 8192                         # characters of a value
DESCRIPTION_MAX = 2000
HOSTS_MAX = 50
HOST_MAX = 253
HOST_LABEL_MAX = 63
HOST_CHARS = frozenset('abcdefghijklmnopqrstuvwxyz0123456789-')
GROUPS_MAX = 50
ENTRIES_MAX = 2000                       # in the whole keystore
MASK_MIN = 4                             # a shorter secret is not masked out of logs (it would blank every "a")

PERSONAL = 'personal'
SHARED = 'shared'
SCOPES = (PERSONAL, SHARED)
SCOPE_LABELS = {PERSONAL: 'Personal', SHARED: 'Shared'}


def is_name(value):
    """A-Z, 0-9 and _, 1 to NAME_MAX characters."""
    return isinstance(value, str) and 0 < len(value) <= NAME_MAX and all(c in NAME_CHARS for c in value)


CHECKS = {
    'ai_keystore_entry': (
        ('ck_ai_keystore_entry_scope', "scope IN ('personal', 'shared')"),
        ('ck_ai_keystore_entry_owner', "(scope = 'personal') = (owner_id IS NOT NULL)"),
        ('ck_ai_keystore_entry_every', "scope = 'shared' OR NOT every_workflow"),
        ('ck_ai_keystore_entry_name', "name ~ '^[A-Z0-9_]{1,64}$'"),
        ('ck_ai_keystore_entry_hosts', "jsonb_typeof(allowed_hosts) = 'array'"),
    ),
}
