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
# Types drawn from the timeline: never offered to draw by hand. One is stored only when an analyst materialises a
# derived pair (it then keeps its events whatever the timeline does).
DERIVED_TYPES = ('co_occurs',)
# The type an existing link (IOC <-> asset, note <-> IOC, evidence <-> asset) is shown as.
LINK_TYPE = 'related_to'

# ------------------------------------------------------------------ relations

OBJECT_KINDS = ('asset', 'ioc', 'node')
OBJECT_KIND_LABELS = {'asset': 'Asset', 'ioc': 'IOC', 'node': 'Node'}
ORIGINS = ('analyst', 'module', 'import', 'ai')
ORIGIN_LABELS = {'analyst': 'Analyst', 'module': 'Module', 'import': 'Import', 'ai': 'AI'}
STATUSES = ('accepted', 'pending', 'rejected')
STATUS_LABELS = {'accepted': 'Accepted', 'pending': 'Pending review', 'rejected': 'Rejected'}
NOTE_MAX = 4000
CONFIDENCE_MIN, CONFIDENCE_MAX = 0, 100
RELATIONS_PER_CASE_MAX = 5000        # stored relations one case keeps
RELATION_EVENTS_MAX = 100            # supporting timeline events one stored relation keeps (iris-ng 2026-12-04)

# ------------------------------------------------------------------ actions on the canvas (iris-ng 2026-12-04)

BULK_OBJECTS_MAX = 500               # objects one bulk action (a tag) changes
TAG_MAX = 64                         # characters of one tag added from the graph
PASTE_TEXT_MAX = 200000              # characters of pasted text read for indicators
PASTE_ITEMS_MAX = 200                # indicators one paste creates / links
# What a pasted indicator is detected as -> the IOC type names tried in order (the first this server has wins).
PASTE_KINDS = (
    ('ipv4', ('ip-dst', 'ip-any', 'ip-src')),
    ('ipv6', ('ip-dst', 'ip-any', 'ip-src')),
    ('url', ('url', 'uri')),
    ('email', ('email', 'email-src', 'email-dst')),
    ('domain', ('domain', 'hostname')),
    ('md5', ('md5',)),
    ('sha1', ('sha1',)),
    ('sha256', ('sha256',)),
    ('sha512', ('sha512',)),
)
PASTE_KIND_NAMES = tuple(k for k, _ in PASTE_KINDS)

# ------------------------------------------------------------------ free nodes (iris-ng 2026-12-05)

# A node of the case's own that is not an asset or an IOC: what the analyst knows about but the case does not record
# as an object (a threat actor, a person, an organisation...). Relations to and from it are stored like any other.
NODE_KINDS = (
    ('threat_actor', 'Threat actor'), ('infrastructure', 'Attacker infrastructure'), ('account', 'Account'),
    ('person', 'Person'), ('organisation', 'Organisation'), ('location', 'Location'), ('malware', 'Malware / tool'),
    ('other', 'Other'),
)
NODE_KIND_NAMES = tuple(k for k, _ in NODE_KINDS)
NODE_KIND_LABELS = dict(NODE_KINDS)
NODE_LABEL_MAX = 128
NODES_PER_CASE_MAX = 1000            # free nodes one case keeps
# A relation end is exactly one of an asset, an IOC and a free node (the CHECK on each end; %(end)s = source / target).
END_CHECK = ('((%(end)s_asset_id IS NOT NULL)::int + (%(end)s_ioc_id IS NOT NULL)::int'
             ' + (%(end)s_node_id IS NOT NULL)::int) = 1')

# ------------------------------------------------------------------ saved views (iris-ng 2026-12-05)

VIEW_NAME_MAX = 80
VIEWS_PER_CASE_MAX = 100
# What a view keeps - the page's own closed sets (case.graph.js): every value is re-derived on the server.
VIEW_LAYOUTS = ('force', 'hierarchical', 'chrono', 'radial', 'grid')
VIEW_GROUPS = ('kind', 'type', 'compromise', 'tlp', 'tag')
VIEW_OVERLAYS = ('compromise', 'flags', 'criticality', 'analysis', 'tlp', 'crosscase')
VIEW_FLAGS = ('bundle', 'showPending', 'showRejected', 'showIsolated', 'minimap', 'locked')
VIEW_MODES = ('canvas', 'table')
VIEW_SEARCH_MAX = 500                # characters of the search a view keeps
VIEW_NODES_MAX = 5000                # node ids one list of a view (added, removed, pinned) keeps
VIEW_FOLD_MAX = 999
# A node id a view may name: an object of the case or a data layer's node (the page's own node ids).
VIEW_NODE_RE = re.compile(r'(asset|ioc|node|event|evidence|note|alert|case|vulnerability):[1-9][0-9]{0,17}')
VIEW_TIME_RE = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,6})?)?Z')

# ------------------------------------------------------------------ undo (iris-ng 2026-12-05)

RESTORE_MAX_AGE = 12 * 3600          # seconds a deleted relation / node can be brought back by the page's undo

# ------------------------------------------------------------------ insights (iris-ng 2026-12-05)

SUGGESTIONS_PER_RUN_MAX = 25         # relations one AI run stores as suggestions
SUGGESTER_EVENTS_MAX = 300           # timeline events the AI run reads (the newest, then in time order)
SUGGESTER_OBJECTS_MAX = 400          # assets + IOCs the AI run reads
REASON_MAX = 600                     # characters of a suggestion's reason (stored as the relation's note)
GAP_PAIR_EVENTS_MIN = 3              # a "Seen together" pair on at least this many events with no typed relation
GAP_ITEMS_MAX = 200                  # rows one gap list sends (the count is complete)

# ------------------------------------------------------------------ the graph payload

# Data layers the page can ask for besides assets and IOCs (always sent).
LAYERS = ('events', 'evidence', 'notes', 'alerts', 'cases', 'vulnerabilities')
LAYER_LABELS = {'events': 'Timeline events', 'evidence': 'Evidence', 'notes': 'Notes', 'alerts': 'Alerts',
                'cases': 'Other cases', 'vulnerabilities': 'Vulnerabilities'}
EVENTS_PER_PAIR_MAX = 20             # event ids one derived relation lists (the count is complete)
OBJECT_EVENTS_MAX = 50               # event ids one object lists, in time order (the count is complete)
EVENT_SEARCH_MAX = 25                # timeline events one search of the relation dialogs' picker answers
EVENT_SEARCH_TEXT_MAX = 200          # characters of that search
LAYER_NODES_MAX = 500                # nodes one layer adds


def sql_in(column, values):
    """`column IN ('a', 'b')` for a CHECK constraint (the values are code constants)."""
    return "%s IN (%s)" % (column, ", ".join("'%s'" % v.replace("'", "''") for v in values))
