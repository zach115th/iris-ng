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

"""The one vocabulary of the case graph: relation types and the relations drawn between a case's assets and IOCs
(iris-ng 2026-12-03).

The ORM CHECK constraints, the migration, the business validation and the GET .../graph/vocab answer all read
these tuples - add a value here and nowhere else. Import-free on purpose (the migration imports it).
"""

import re

# ------------------------------------------------------------------ relation types

# Colour names and their hex values (the asset flags' palette; the page draws from the /vocab answer).
COLORS = (
    ('slate', '#64748b'), ('gray', '#6b7280'), ('red', '#ef4444'), ('orange', '#f97316'), ('amber', '#f59e0b'),
    ('yellow', '#eab308'), ('lime', '#84cc16'), ('green', '#22c55e'), ('emerald', '#10b981'), ('teal', '#14b8a6'),
    ('cyan', '#06b6d4'), ('sky', '#0ea5e9'), ('blue', '#3b82f6'), ('indigo', '#6366f1'), ('violet', '#8b5cf6'),
    ('purple', '#a855f7'), ('fuchsia', '#d946ef'), ('pink', '#ec4899'), ('rose', '#f43f5e'),
)
COLOR_NAMES = tuple(c for c, _ in COLORS)
LINE_STYLES = ('solid', 'dashed', 'dotted')
LINE_STYLE_LABELS = {'solid': 'Solid', 'dashed': 'Dashed', 'dotted': 'Dotted'}

LABEL_MAX = 64
NAME_MAX = 64
DESCRIPTION_MAX = 2000
STIX_MAX = 64
TYPES_MAX = 200                      # relation types one server keeps

# a type's name: the identifier of the API, exports and imports
NAME_RE = re.compile(r'[a-z][a-z0-9_]{0,63}')
NAME_CHECK = "name ~ '^[a-z][a-z0-9_]{0,63}$'"
# a STIX 2.1 relationship_type: lower case words joined by hyphens
STIX_RE = re.compile(r'[a-z0-9]+(-[a-z0-9]+)*')
STIX_CHECK = "stix_relationship ~ '^[a-z0-9]+(-[a-z0-9]+)*$'"

# The built-in types, in their order. A built-in can be edited (not its name) and reordered, never deleted.
# name: (label, directed, color, line style, STIX relationship_type, description)
BUILTINS = (
    ('related_to', 'Related to', False, 'slate', 'dashed', 'related-to',
     'The two objects are related, without saying how.'),
    ('co_occurs', 'Seen together', False, 'gray', 'dashed', 'related-to',
     'The two objects are on the same timeline event. Drawn from the timeline, never by hand.'),
    ('connected_to', 'Connected to', True, 'blue', 'solid', 'communicates-with',
     'A network connection from the source to the target.'),
    ('authenticated_to', 'Authenticated to', True, 'indigo', 'solid', 'authenticated-to',
     'The source signed in to the target.'),
    ('lateral_movement', 'Lateral movement', True, 'red', 'solid', 'lateral-movement-to',
     'The attacker moved from the source to the target.'),
    ('executed_on', 'Executed on', True, 'orange', 'solid', 'executed-on',
     'The source (a file, a command, a tool) ran on the target.'),
    ('dropped', 'Dropped', True, 'amber', 'solid', 'drops',
     'The source wrote the target (a file, a payload) to disk.'),
    ('downloaded_from', 'Downloaded from', True, 'yellow', 'solid', 'downloaded-from',
     'The source was downloaded from the target (a URL, a domain, an address).'),
    ('resolves_to', 'Resolves to', True, 'teal', 'solid', 'resolves-to',
     'The source name resolves to the target address.'),
    ('beacons_to', 'Beacons to', True, 'rose', 'solid', 'beacons-to',
     'The source calls back to the target (command and control).'),
    ('exfiltrated_to', 'Exfiltrated to', True, 'fuchsia', 'solid', 'exfiltrates-to',
     'Data left the source for the target.'),
    ('owns_account', 'Owns account', True, 'violet', 'solid', 'owns',
     'The source owns or uses the target account.'),
    ('same_as', 'Same as', False, 'green', 'dotted', 'duplicate-of',
     'The two objects are the same thing under two names.'),
    ('parent_of', 'Parent of', True, 'slate', 'dotted', 'parent-of',
     'The source is the parent of the target (a process, a domain, a folder).'),
    ('involved_in', 'Involved in', True, 'slate', 'dotted', 'involved-in',
     'The source takes part in the target.'),
)
BUILTIN_NAMES = tuple(b[0] for b in BUILTINS)
# Types drawn from the timeline only: never offered to draw, never stored.
DERIVED_TYPES = ('co_occurs',)
# The type an existing link (IOC <-> asset, note <-> IOC, evidence <-> asset) is shown as.
LINK_TYPE = 'related_to'

# ------------------------------------------------------------------ relations

OBJECT_KINDS = ('asset', 'ioc')
OBJECT_KIND_LABELS = {'asset': 'Asset', 'ioc': 'IOC'}
ORIGINS = ('analyst', 'module', 'import', 'ai')
ORIGIN_LABELS = {'analyst': 'Analyst', 'module': 'Module', 'import': 'Import', 'ai': 'AI'}
STATUSES = ('accepted', 'pending', 'rejected')
STATUS_LABELS = {'accepted': 'Accepted', 'pending': 'Pending review', 'rejected': 'Rejected'}
NOTE_MAX = 4000
CONFIDENCE_MIN, CONFIDENCE_MAX = 0, 100
RELATIONS_PER_CASE_MAX = 5000        # stored relations one case keeps

# ------------------------------------------------------------------ the graph payload

# Data layers the page can ask for besides assets and IOCs (always sent).
LAYERS = ('events', 'evidence', 'notes', 'alerts', 'cases', 'vulnerabilities')
LAYER_LABELS = {'events': 'Timeline events', 'evidence': 'Evidence', 'notes': 'Notes', 'alerts': 'Alerts',
                'cases': 'Other cases', 'vulnerabilities': 'Vulnerabilities'}
EVENTS_PER_PAIR_MAX = 20             # event ids one derived relation lists (the count is complete)
LAYER_NODES_MAX = 500                # nodes one layer adds


def sql_in(column, values):
    """`column IN ('a', 'b')` for a CHECK constraint (the values are code constants)."""
    return "%s IN (%s)" % (column, ", ".join("'%s'" % v.replace("'", "''") for v in values))
