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

"""Named timelines and the timeline's Search view (iris-ng 2026-12-28): the one vocabulary.

Import-free: the models, the migration, the business layer, the routes and the page read it.

A case's master timeline is MAIN: it holds every event. A named timeline is a set of the case's events, an event in
as many named timelines as the analyst puts it in; MAIN is never stored and can lose no event. "Move" to a timeline
takes the events off the named timelines being looked at (every named timeline when all are shown) and puts them on
the target; "add" only puts them there; "remove" takes them off one.
"""

NAME_MAX = 64
MAX_TIMELINES = 50          # named timelines per case
MAX_ASSIGN = 5000           # events per move / add / remove request
MAIN = 'main'
RESERVED_NAMES = ('main', 'master', 'working')
MODES = ('move', 'add', 'remove')
PALETTE = ('#ef4444', '#f97316', '#f59e0b', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#a855f7', '#ec4899',
           '#94a3b8')
COLOR_DEFAULT = '#3b82f6'
COLOR_PATTERN = r'^#[0-9a-fA-F]{6}$'

CHECKS = {
    'case_timeline': (
        ('ck_case_timeline_name', "char_length(btrim(name)) BETWEEN 1 AND %d" % NAME_MAX),
        ('ck_case_timeline_color', "color ~ '%s'" % COLOR_PATTERN),
    ),
}

# ------------------------------------------------------------------ the Search view

PAGE_SIZE = 200
MAX_PAGE = 1000
FIELD_VALUES = 50           # values per field in the Fields list
TEXT_CAP = 4000             # characters of an event's content / raw in a search row
HISTOGRAM_BUCKETS = 80      # the bars asked for when the page does not say
HISTOGRAM_MAX_BUCKETS = 200
# the widths a histogram bar may have, in seconds - the smallest that keeps the bars within the count asked for
HISTOGRAM_STEPS = (1, 5, 10, 15, 30, 60, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 2 * 86400,
                   7 * 86400, 14 * 86400, 30 * 86400, 90 * 86400, 180 * 86400, 365 * 86400,
                   5 * 365 * 86400, 10 * 365 * 86400, 50 * 365 * 86400, 100 * 365 * 86400, 500 * 365 * 86400)
MAX_QUERY = 2000
MAX_VALUE_LEN = 200

# alias: (kind, synonyms, what it matches) - the search box's fields; the page's help lists them in this order
QUERY_FIELDS = {
    'title': ('text', ('name',), 'title:<text> - part of the title'),
    'content': ('text', ('description', 'desc'), 'content:<text> - part of the description'),
    'raw': ('text', (), 'raw:<text> - part of the raw data'),
    'source': ('text', (), 'source:<text> - the source, whole (source:*sysmon* for part)'),
    'tag': ('tag', ('tags',), 'tag:<tag> - a tag, whole (tag:phish* for a start)'),
    'category': ('category', ('cat',), 'category:<name> - the category (category:none for none)'),
    'asset': ('asset', ('assets',), 'asset:<name> - a linked asset, whole name (asset:DC* for a start)'),
    'ioc': ('ioc', ('iocs',), 'ioc:<value> - a linked IOC, whole value (ioc:*evil* for part)'),
    'verdict': ('verdict', (), 'verdict:tp | fp | tbd - true positive, false positive, to be determined'),
    'is': ('is', (), 'is:flagged | unflagged | child | parent | summary | graph'),
    'timeline': ('timeline', (), 'timeline:<name> - in a named timeline (timeline:none for in none)'),
    'user': ('user', ('by', 'added_by', 'creator'), 'user:<login or name> - who added it (user:me for you)'),
    'date': ('date', ('time', 'when'), 'date:2026-07-31, date:>=2026-07-31T08:00, date:[2026-07-01 TO 2026-07-31]'),
    'added': ('added', (), 'added:<date> - when it was added, as date:'),
    'id': ('id', ('event_id', 'event'), 'id:<number> - the event #'),
    'asset_id': ('asset_id', (), 'asset_id:<number> - a linked asset, by its #'),
    'ioc_id': ('ioc_id', (), 'ioc_id:<number> - a linked IOC, by its #'),
    # the Cards filter's keywords, read the same way
    'startdate': ('startdate', (), 'startDate:<date> - on or after'),
    'enddate': ('enddate', (), 'endDate:<date> - on or before'),
    'flag': ('flag', (), 'flag:true | false - flagged or not'),
}
HIDDEN_FIELDS = ('startdate', 'enddate', 'flag')    # accepted, left out of the help

IS_VALUES = ('flagged', 'unflagged', 'child', 'parent', 'summary', 'graph')
VERDICTS = ('to_be_determined', 'true_positive', 'false_positive')
VERDICT_SYNONYMS = {'tbd': 'to_be_determined', 'tp': 'true_positive', 'fp': 'false_positive',
                    'to_be_determined': 'to_be_determined', 'true_positive': 'true_positive',
                    'false_positive': 'false_positive'}
VERDICT_LABELS = {'to_be_determined': 'To be determined', 'true_positive': 'True positive',
                  'false_positive': 'False positive'}
NONE = 'none'
ME = 'me'

# the Fields list, in the order shown: field -> the clause a value writes
FIELDS = ('category', 'source', 'tag', 'asset', 'ioc', 'verdict', 'user', 'flagged')
FIELD_LABELS = {'category': 'Category', 'source': 'Source', 'tag': 'Tags', 'asset': 'Assets', 'ioc': 'IOCs',
                'verdict': 'Verdict', 'user': 'Added by', 'flagged': 'Flag'}

TIME_PRESETS = (
    ('all', 'All time', None),
    ('1h', 'Last hour', 3600),
    ('24h', 'Last 24 hours', 86400),
    ('7d', 'Last 7 days', 7 * 86400),
    ('30d', 'Last 30 days', 30 * 86400),
    ('90d', 'Last 90 days', 90 * 86400),
    ('1y', 'Last year', 365 * 86400),
)


def canonical_field(name):
    """A field name or synonym, in any case -> its alias, else None."""
    low = (name or '').lower()
    for alias, spec in QUERY_FIELDS.items():
        if low == alias or low in spec[1]:
            return alias
    return None


def client_vocab():
    """What the page needs: the help's fields, the limits, the palette, the presets, the Fields list's labels."""
    return {
        'fields': [{'name': alias, 'aka': list(spec[1]), 'help': spec[2]}
                   for alias, spec in QUERY_FIELDS.items() if alias not in HIDDEN_FIELDS],
        'is_values': list(IS_VALUES),
        'verdicts': [{'value': v, 'label': VERDICT_LABELS[v]} for v in VERDICTS],
        'field_order': list(FIELDS),
        'field_labels': dict(FIELD_LABELS),
        'palette': list(PALETTE),
        'presets': [{'key': k, 'label': label, 'seconds': s} for k, label, s in TIME_PRESETS],
        'page_size': PAGE_SIZE,
        'text_cap': TEXT_CAP,
        'histogram_max': HISTOGRAM_MAX_BUCKETS,
        'max_timelines': MAX_TIMELINES,
        'name_max': NAME_MAX,
        'max_query': MAX_QUERY,
        'reserved': list(RESERVED_NAMES),
    }
