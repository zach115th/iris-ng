"""The one vocabulary of AI workflows (iris-ng 2026-12-16; Settings -> AI workflows): the node types and their ports,
the triggers, what a Gather node can read, the reply field types of an AI step, the run and step states, the reasons a
run is not started, and the limits.

The ORM CHECK constraints, the migration, the graph validation, the engine and the page's vocabulary answer all read
these tuples - add a value here and nowhere else. Import-free on purpose (the migration imports it).

A workflow is a graph `{"nodes": [...], "edges": [...]}` (format FORMAT). A node is `{"id", "type", "x", "y", "label",
"config"}`; an edge joins an output port of one node to the input of another: `{"from", "port", "to"}`. A node runs
when every edge into it is settled and at least one of them fired: a Condition's other port, and everything only it
leads to, is settled without running. A run therefore always ends - a graph with a cycle is refused.
"""

from collections import namedtuple

FORMAT = 'iris-ng-ai-workflow/1'

# ---------------------------------------------------------------- nodes
# name, label on the page, output ports (in the page's order), executed (a Note is a comment on the canvas)
NodeType = namedtuple('NodeType', 'name label ports executed')

NODE_TYPES = (
    NodeType('trigger', 'Trigger', ('next',), True),
    NodeType('gather', 'Gather data', ('next',), True),
    NodeType('find_related', 'Find related', ('next',), True),
    NodeType('ai', 'AI step', ('ok', 'error'), True),
    NodeType('condition', 'Condition', ('yes', 'no'), True),
    NodeType('set', 'Set variables', ('next',), True),
    NodeType('suggest', 'Suggest', ('next',), True),
    NodeType('ask', 'Ask an analyst', ('answered', 'timed_out'), True),
    NodeType('http', 'HTTP request', ('ok', 'failed'), True),
    NodeType('notify', 'Notify', ('next',), True),
    NodeType('delay', 'Delay', ('next',), True),
    NodeType('run_workflow', 'Run workflow', ('next',), True),
    NodeType('stop', 'Stop', (), True),
    NodeType('note', 'Note', (), False),
)
NODE_TYPE_NAMES = tuple(n.name for n in NODE_TYPES)
NODE_BY_NAME = {n.name: n for n in NODE_TYPES}

# Nodes a worker runs again after it stopped in the middle of one: they change nothing outside the run, or what they
# write (a suggestion, a question, a called workflow's run) is written in the same commit as the node's end or found
# again by the node, so a stopped worker wrote none twice. An HTTP request or a notification may have gone out before
# the worker stopped: its step is marked interrupted and the run fails there instead.
REPEATABLE_NODES = ('trigger', 'gather', 'find_related', 'ai', 'condition', 'set', 'suggest', 'ask', 'delay',
                    'run_workflow', 'stop')

# The port a node leaves by when it could not do its work; a run whose graph connects nothing to it fails there.
FAIL_PORTS = {'ai': 'error', 'http': 'failed'}

# ---------------------------------------------------------------- triggers
# What a Trigger node can listen for.
TRIGGER_KINDS = (
    ('event', 'An event happens'),
    ('manual', 'Somebody runs it on a case or an alert'),
    ('schedule', 'On a schedule, on open cases or alerts'),
    ('called', 'Another workflow runs it'),
)
TRIGGER_KIND_NAMES = tuple(k for k, _l in TRIGGER_KINDS)

# A schedule: every few minutes or hours (a whole fraction of a day, so the times fall on the same marks each day), or
# once a day at a time (UTC). Each time it fires it starts one run per open case or alert its condition matches, the
# ones idle longest (a case) or waiting longest (an alert) first.
SCHEDULE_EVERY = (
    ('minutes', 'Every few minutes or hours'),
    ('daily', 'Every day at a time (UTC)'),
)
SCHEDULE_EVERY_NAMES = tuple(k for k, _l in SCHEDULE_EVERY)
SCHEDULE_MINUTES = (15, 30, 60, 120, 180, 240, 360, 480, 720)
SCHEDULE_MINUTES_DEFAULT = 60
SCHEDULE_AT_DEFAULT = '08:00'
SCHEDULE_TARGETS = (
    ('cases', 'Open cases'),
    ('alerts', 'Open alerts'),
)
SCHEDULE_TARGET_NAMES = tuple(k for k, _l in SCHEDULE_TARGETS)
SCHEDULE_TARGET_ENTITY = {'cases': 'case', 'alerts': 'alert'}
SCHEDULE_TARGETS_DEFAULT, SCHEDULE_TARGETS_MAX = 10, 50     # runs started each time it fires
SCHEDULE_SCAN_MAX = 2000                  # open cases or alerts looked at each time
# What a schedule's condition reads about each open case or alert (`trigger.record` in the run).
SCHEDULE_FIELDS = {
    'cases': ('id', 'name', 'soc_id', 'customer', 'state', 'outcome', 'severity', 'classification', 'owner', 'tags',
              'open_days', 'idle_days'),
    'alerts': ('id', 'title', 'customer', 'status', 'severity', 'classification', 'owner', 'source', 'tags',
               'age_hours', 'age_days'),
}

# How a run started (the run's `trigger` column).
RUN_TRIGGERS = ('event', 'manual', 'schedule', 'workflow', 'test')

# What a run is about. An event names its case or alert; an IOC's event, its case.
ENTITY_TYPES = ('case', 'alert')

# ---------------------------------------------------------------- Gather
CASE_DOMAINS = (
    ('details', 'Case details'),
    ('iocs', 'IOCs'),
    ('assets', 'Assets'),
    ('timeline', 'Timeline'),
    ('tasks', 'Tasks'),
    ('notes', 'Notes'),
    ('evidence', 'Evidence'),
    ('linked_alerts', 'Linked alerts'),
    ('war_rooms', 'War rooms'),
    ('activity', 'Recent activity'),
)
ALERT_DOMAINS = (
    ('details', 'Alert details'),
    ('iocs', 'IOCs'),
    ('assets', 'Assets'),
    ('cluster', 'Its cluster'),
    ('linked_cases', 'Linked cases'),
    ('similar_alerts', 'Recent alerts sharing an IOC'),
)
DOMAINS = {'case': tuple(d for d, _l in CASE_DOMAINS), 'alert': tuple(d for d, _l in ALERT_DOMAINS)}
ALL_DOMAINS = tuple(sorted(set(DOMAINS['case']) | set(DOMAINS['alert'])))
GATHER_LIST_MAX = 300                     # IOCs, assets: more are counted in `<domain>_left_out`
LINKED_ALERTS_MAX = 20
ACTIVITY_MAX = 20
SIMILAR_ALERTS_MAX = 10
SIMILAR_ALERTS_DAYS = 30

# ---------------------------------------------------------------- AI step
# The nodes whose output an AI step can be shown ("Data from"; all of them that ran when it names none). An HTTP
# request's reply is shown without the request that was sent.
DATA_NODE_TYPES = ('gather', 'find_related', 'http')
# The reply fields an AI step asks for: name -> what a value must be.
FIELD_TYPES = (
    ('text', 'Text'),
    ('number', 'Number'),
    ('integer', 'Whole number'),
    ('boolean', 'Yes / no'),
    ('choice', 'One of a list'),
    ('list', 'List of texts'),
)
FIELD_TYPE_NAMES = tuple(t for t, _l in FIELD_TYPES)
FIELDS_MAX = 20
FIELD_DESCRIPTION_MAX = 300
CHOICES_MAX = 30
CHOICE_MAX = 100
REPLY_TEXT_MAX = 4000                     # one text in a reply
REPLY_LIST_MAX = 50                       # items of a list in a reply
INSTRUCTIONS_MAX = 20000                  # the template
PROMPT_MAX = 400_000                      # the instructions and the data, as sent
AI_TOKENS_DEFAULT, AI_TOKENS_MIN, AI_TOKENS_MAX = 6000, 500, 16000
PROMPT_ID = 'AiWorkflowStepSystemPrompt-v1'
FEATURE = 'ai_workflows'                  # the per-feature backend key and the system prompt's file stem
PROMPT_KEY = 'ai_workflow_step'

# ---------------------------------------------------------------- Set variables
VARS_MAX = 30
VAR_TYPES = (('text', 'Text'), ('number', 'Number'), ('json', 'JSON'))
VAR_TYPE_NAMES = tuple(t for t, _l in VAR_TYPES)
VALUE_TEMPLATE_MAX = 4000
VALUE_MAX = 20000                         # one rendered value

# ---------------------------------------------------------------- Stop
STOP_OUTCOMES = ('succeeded', 'failed')

# ---------------------------------------------------------------- Find related
# Open cases and recent alerts that hold one of the run's IOC values or asset names (compared trimmed, any case).
RELATED_LOOK_FOR = (
    ('cases', 'Cases'),
    ('alerts', 'Alerts'),
)
RELATED_LOOK_FOR_NAMES = tuple(k for k, _l in RELATED_LOOK_FOR)
RELATED_MATCH = (
    ('iocs', 'Same IOC values'),
    ('assets', 'Same asset names'),
)
RELATED_MATCH_NAMES = tuple(k for k, _l in RELATED_MATCH)
RELATED_LIMIT_DEFAULT, RELATED_LIMIT_MAX = 10, 20          # cases, and alerts, listed
RELATED_ALERT_DAYS_DEFAULT, RELATED_ALERT_DAYS_MAX = 30, 365
RELATED_VALUES_MAX = 300                  # the run's IOC values and asset names looked for
RELATED_SHOWN_MAX = 10                    # shared values listed with each case or alert

# ---------------------------------------------------------------- HTTP request
# The webhooks' sender: their refused networks, no redirect, at most 30 seconds. A secret (a header marked secret, a
# password, a token) is sealed when the workflow is saved, never shown again, and hidden in what the run keeps.
HTTP_HEADERS_MAX = 20
HTTP_RESERVED_HEADERS = ('host', 'content-length', 'transfer-encoding', 'connection', 'te', 'trailer', 'upgrade',
                         'expect', 'proxy-authorization', 'proxy-connection', 'keep-alive', 'authorization')
HTTP_USER_AGENT = 'IRIS-NG-AI-Workflows'

# ---------------------------------------------------------------- Notify
NOTIFY_EVENT = 'ai_workflow_message'      # the bell's event (and email, where the person chose it)
NOTIFY_USERS_MAX = 20
MESSAGE_BODY_MAX = 2000

# ---------------------------------------------------------------- Delay
DELAY_UNITS = (
    ('minutes', 'Minutes', 1),
    ('hours', 'Hours', 60),
    ('days', 'Days', 1440),
)
DELAY_UNIT_MINUTES = {k: m for k, _l, m in DELAY_UNITS}
DELAY_MINUTES_MAX = 7 * 1440

# ---------------------------------------------------------------- Run workflow
# Another workflow, on the same case or alert. Its trigger must allow it ("Another workflow can run it"). A run started
# so is at most CHAIN_DEPTH_MAX workflows deep; a test run's are test runs.
CHAIN_DEPTH_MAX = 2

# What a test run may do, ticked in its dialog (each off unless ticked).
TEST_OPTIONS = ('allow_http', 'allow_notify')

# ---------------------------------------------------------------- runs
RUN_STATUSES = ('queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled', 'skipped')
ACTIVE_RUN_STATUSES = ('queued', 'running', 'waiting')
DONE_RUN_STATUSES = ('succeeded', 'failed', 'cancelled', 'skipped')
STEP_STATUSES = ('running', 'succeeded', 'failed', 'interrupted')

# Why an event or a click did not start a run (counted on the workflow, no row written).
SKIP_REASONS = (
    ('dedup', 'A run on the same case or alert started within the dedup window'),
    ('active_run', 'A run on the same case or alert had not ended'),
    ('hourly_cap', 'The runs-per-hour limit was reached'),
    ('daily_budget', "The day's AI token budget was used up"),
)
SKIP_REASON_NAMES = tuple(r for r, _l in SKIP_REASONS)

# ---------------------------------------------------------------- suggestions (what a run leaves for an analyst)
SUGGESTION_KINDS = ('action', 'question')
# open: waiting for an analyst; accepted: every action done (a question: answered); failed: an action of the bundle
# failed when accepted (those before it were done); dismissed; expired: a question nobody answered in time, or whose
# run ended; test: left by a test run - shown only with the run, never accepted
SUGGESTION_STATUSES = ('open', 'accepted', 'failed', 'dismissed', 'expired', 'test')
DECIDED_STATUSES = ('accepted', 'failed', 'dismissed', 'expired')
SUGGESTION_SEVERITIES = ('info', 'low', 'medium', 'high', 'critical')
TITLE_MAX = 300                           # a suggestion's or a question's title, as rendered
RATIONALE_MAX = 4000
DISMISS_REASON_MAX = 500
DISMISSED_DAYS = 30                       # a dismissed suggestion is not offered again for this long
RUN_SUGGESTIONS_MAX = 5                   # suggestions and questions one run may leave

# What a suggestion may cite (`refs`): somebody sees it only when they can open every one. An asset or an IOC is
# opened through its case; a war room by its members (and who reads every room).
REF_TYPES = ('case', 'alert', 'asset', 'ioc', 'war_room')

# ---------------------------------------------------------------- the actions a suggestion proposes
# An argument: name, label, kind, required. Kinds:
#   title         one line of text (ARG_TITLE_MAX)        text      text (ARG_TEXT_MAX)
#   long_text     text (ARG_LONG_TEXT_MAX)                texts     a list of short texts (tags; ARG_TEXTS_MAX items)
#   boolean       true / false                            user      a user id, `owner` (the case's or alert's owner
#                                                                   when accepted) or `accepter` (who accepts)
#   case / asset / war_room   the id of one: cited by the suggestion (`refs`), and only those
#   ioc_type, tlp, asset_type, case_state, outcome, alert_status, severity, asset_flag   a name from IRIS's lists
# Every argument of a Suggest node is a template; an analyst's edits when accepting are values.
ArgSpec = namedtuple('ArgSpec', 'name label kind required')
ActionType = namedtuple('ActionType', 'name label entity args')

ARG_KINDS = ('title', 'text', 'long_text', 'texts', 'boolean', 'user', 'case', 'asset', 'war_room', 'ioc_type',
             'tlp', 'asset_type', 'case_state', 'outcome', 'alert_status', 'severity', 'asset_flag')
REF_ARG_KINDS = ('case', 'asset', 'war_room')
NAME_ARG_KINDS = ('ioc_type', 'tlp', 'asset_type', 'case_state', 'outcome', 'alert_status', 'severity', 'asset_flag')
USER_KEYWORDS = ('owner', 'accepter')
ARG_TITLE_MAX = 255
ARG_TEXT_MAX = 4000
ARG_LONG_TEXT_MAX = 20000
ARG_TEXTS_MAX = 50
ARG_TEXT_ITEM_MAX = 100
ARG_NAME_MAX = 100
NOTE_FOLDER_DEFAULT = 'AI suggestions'
TASK_TAG = 'ai-suggested'

_IMPORTS = (
    ArgSpec('import_iocs', 'Import its IOCs', 'boolean', False),
    ArgSpec('import_assets', 'Import its assets', 'boolean', False),
    ArgSpec('import_as_event', 'Add it to the timeline', 'boolean', False),
)

ACTION_TYPES = (
    ActionType('create_task', 'Create a task', 'case', (
        ArgSpec('title', 'Title', 'title', True),
        ArgSpec('description', 'Description', 'text', False),
        ArgSpec('assignee', 'Assignee', 'user', False),
    )),
    ActionType('add_case_tags', 'Add case tags', 'case', (
        ArgSpec('tags', 'Tags', 'texts', True),
    )),
    ActionType('add_note', 'Add a note', 'case', (
        ArgSpec('title', 'Title', 'title', True),
        ArgSpec('content', 'Content', 'long_text', False),
        ArgSpec('folder', 'Folder', 'title', False),
    )),
    ActionType('add_ioc', 'Add an IOC', 'case', (
        ArgSpec('value', 'Value', 'title', True),
        ArgSpec('type', 'Type', 'ioc_type', True),
        ArgSpec('tlp', 'TLP', 'tlp', False),
        ArgSpec('description', 'Description', 'text', False),
        ArgSpec('tags', 'Tags', 'texts', False),
    )),
    ActionType('add_asset', 'Add an asset', 'case', (
        ArgSpec('name', 'Name', 'title', True),
        ArgSpec('type', 'Type', 'asset_type', True),
        ArgSpec('description', 'Description', 'text', False),
        ArgSpec('ip', 'IP address', 'title', False),
        ArgSpec('domain', 'Domain', 'title', False),
        ArgSpec('tags', 'Tags', 'texts', False),
    )),
    ActionType('update_case', 'Change the case', 'case', (
        ArgSpec('owner', 'Owner', 'user', False),
        ArgSpec('state', 'State', 'case_state', False),
        ArgSpec('outcome', 'Outcome', 'outcome', False),
    )),
    ActionType('set_asset_flag', 'Flag an asset', 'case', (
        ArgSpec('asset', 'Asset', 'asset', True),
        ArgSpec('flag', 'Flag', 'asset_flag', True),
        ArgSpec('reason', 'Reason', 'text', False),
    )),
    ActionType('attach_war_room', 'Attach to a war room', 'case', (
        ArgSpec('war_room', 'War room', 'war_room', True),
    )),
    ActionType('merge_alert', 'Merge into a case', 'alert', (
        ArgSpec('case', 'Case', 'case', True),
        ArgSpec('note', 'Note', 'text', False),
    ) + _IMPORTS),
    ActionType('escalate_alert', 'Escalate to a new case', 'alert', (
        ArgSpec('case_title', 'Case title', 'title', False),
        ArgSpec('note', 'Note', 'text', False),
        ArgSpec('tags', 'Case tags', 'texts', False),
    ) + _IMPORTS),
    ActionType('update_alert', 'Change the alert', 'alert', (
        ArgSpec('status', 'Status', 'alert_status', False),
        ArgSpec('severity', 'Severity', 'severity', False),
        ArgSpec('owner', 'Owner', 'user', False),
        ArgSpec('tags', 'Add tags', 'texts', False),
    )),
    ActionType('comment_alert', 'Comment on the alert', 'alert', (
        ArgSpec('text', 'Comment', 'long_text', True),
    )),
)
ACTION_TYPE_NAMES = tuple(a.name for a in ACTION_TYPES)
ACTION_BY_NAME = {a.name: a for a in ACTION_TYPES}
# Actions whose arguments may all be left out, but not every one of them: at least one change.
ONE_ARG_NEEDED = ('update_case', 'update_alert')
ACTIONS_MAX = 10                          # in one suggestion
ACTION_STATUSES = ('done', 'failed', 'not_run', 'skipped')     # skipped: left out by whoever accepted

# ---------------------------------------------------------------- Ask an analyst
FORM_FIELD_TYPES = (
    ('text', 'Text'),
    ('choice', 'One of a list'),
    ('boolean', 'Yes / no'),
    ('number', 'Number'),
)
FORM_FIELD_TYPE_NAMES = tuple(t for t, _l in FORM_FIELD_TYPES)
FORM_FIELDS_MAX = 30
FORM_LABEL_MAX = 200
ANSWER_TEXT_MAX = 4000
QUESTION_HOURS_DEFAULT, QUESTION_HOURS_MIN, QUESTION_HOURS_MAX = 24, 1, 168

# Who a Suggest or Ask node tells (the bell, and email where the person chose it), among those who can see what it
# left: a case's owner and its Team tab analysts, an alert's owner. A test run tells nobody.
NOTIFY_CHOICES = (
    ('owner', 'The owner'),
    ('assignees', 'The owner and the assigned analysts'),
    ('nobody', 'Nobody'),
)
NOTIFY_NAMES = tuple(k for k, _l in NOTIFY_CHOICES)
NOTIFY_DEFAULT = 'owner'

# The Run menus (the modules' "run on this" entries of cases, alerts and their items): an AI workflow that runs by hand
# is offered there with this `module_name` prefix, as the webhooks are with `webhook:`.
MENU_MODULE_PREFIX = 'aiwf:'
MENU_RUNS_MAX = 50                         # objects started with one click

# (iris-ng 2026-12-21) The Run menus a workflow that runs by hand is offered in - its trigger's `manual_menus`: menu
# (the word of the modules' `on_manual_trigger_<menu>`), what the run is about, the label of the list, one of them.
# From a case's or an alert's menu it runs on that case or alert; from an item's it runs on the item's case, with the
# item as its trigger (the event a webhook's "Sent by hand" delivery carries). A trigger saved before the list
# existed is offered where every such workflow was: on cases and alerts.
MENUS = (
    ('case', 'case', 'Cases', 'Case'), ('alert', 'alert', 'Alerts', 'Alert'), ('asset', 'case', 'Assets', 'Asset'),
    ('ioc', 'case', 'IOCs', 'IOC'), ('note', 'case', 'Notes', 'Note'), ('task', 'case', 'Tasks', 'Task'),
    ('evidence', 'case', 'Evidence', 'Evidence'), ('event', 'case', 'Timeline events', 'Timeline event'),
)
MENU_NAMES = tuple(m for m, _e, _l, _o in MENUS)
MENU_ENTITY = {m: e for m, e, _l, _o in MENUS}
MENU_ONE = {m: o for m, _e, _l, o in MENUS}
MENUS_DEFAULT = ('case', 'alert')

# ---------------------------------------------------------------- the page: categories, the library, the canvas
# (iris-ng 2026-12-18) A workflow is filed under one category of a list every builder shares
# (`ai_workflow_category`): any builder adds, renames or deletes one; deleting one leaves its workflows uncategorised.
CATEGORY_NAME_MAX = 64
CATEGORIES_MAX = 100

# The library: the built-in templates and the workflows builders published for each other to copy
# (`ai_workflow_library`). Its categories are this fixed list, so an entry's category never disappears under it.
LIBRARY_CATEGORIES = (
    ('triage', 'Triage'),
    ('investigation', 'Investigation'),
    ('enrichment', 'Enrichment'),
    ('hunting', 'Hunting'),
    ('reporting', 'Reporting'),
    ('operations', 'Operations'),
    ('other', 'Other'),
)
LIBRARY_CATEGORY_NAMES = tuple(k for k, _l in LIBRARY_CATEGORIES)
LIBRARY_CATEGORY_DEFAULT = 'other'
LIBRARY_MAX = 200

# Who besides its owner and the server administrators may open a workflow (business/ai_workflow_access.py): every
# builder (`builders_access`) and the groups it is shared with (`ai_workflow_share`, each to view or to edit). A new
# workflow is its owner's alone; one made before sharing existed stays open to every builder to change, as it was.
ACCESS_LEVELS = ('view', 'edit', 'manage')
BUILDERS_ACCESS = (
    ('none', 'Nobody else'),
    ('view', 'May view and test it'),
    ('edit', 'May edit it'),
)
BUILDERS_ACCESS_NAMES = tuple(k for k, _l in BUILDERS_ACCESS)
BUILDERS_ACCESS_DEFAULT = 'none'
BUILDERS_ACCESS_BEFORE = 'edit'
SHARE_GROUPS_MAX = 50

# How the canvas lays a graph out: left to right (the default: nothing stored) or top to bottom (`"direction": "TB"`
# in the graph). Any other value is dropped.
DIRECTIONS = ('LR', 'TB')
DIRECTION_STORED = 'TB'

# The editor's palette in groups, in its order; every node type is in exactly one.
NODE_GROUPS = (
    ('trigger', 'Trigger', ('trigger',)),
    ('ai', 'AI', ('ai',)),
    ('logic', 'Logic', ('condition', 'set')),
    ('integration', 'Integration', ('http',)),
    ('human', 'Human', ('suggest', 'ask', 'notify')),
    ('iris', 'IRIS', ('gather', 'find_related')),
    ('flow', 'Flow', ('delay', 'run_workflow', 'stop', 'note')),
)


# ---------------------------------------------------------------- limits
NAME_MAX = 128
DESCRIPTION_MAX = 2000
LABEL_MAX = 80
NODE_ID_MAX = 32
NOTE_TEXT_MAX = 2000
WORKFLOWS_MAX = 200
GRAPH_NODES_MAX = 200
GRAPH_EDGES_MAX = 400
GRAPH_BYTES_MAX = 1024 * 1024
COORD_MAX = 100_000                       # canvas coordinates, either sign
VERSIONS_KEPT = 50

RUNS_PER_HOUR_DEFAULT, RUNS_PER_HOUR_MIN, RUNS_PER_HOUR_MAX = 60, 1, 1000
TOKENS_PER_RUN_DEFAULT, TOKENS_PER_RUN_MIN, TOKENS_PER_RUN_MAX = 50_000, 1000, 1_000_000
DEDUP_MINUTES_DEFAULT, DEDUP_MINUTES_MAX = 10, 10080
DAILY_TOKENS_DEFAULT, DAILY_TOKENS_MAX = 1_000_000, 100_000_000

RUN_NODES_MAX = 50                        # nodes executed in one run
RUN_AI_STEPS_MAX = 10
RUN_WORK_SECONDS_MAX = 3600               # time spent working, waits left out
CONTEXT_MAX = 2 * 1024 * 1024             # the run's node outputs and variables
TRIGGER_PAYLOAD_MAX = 64 * 1024           # the event stored with a run; a larger one loses `data`
SNAPSHOT_MAX = 64 * 1024                  # what a step keeps of an AI request or reply
STALE_RUNNING_SECONDS = 300               # a run a stopped worker left in `running`
STALE_AI_SECONDS = 1500                   # an AI step a stopped worker left (one call gives up after 600, a retry too)
SCHEDULES_PER_TICK = 20                   # schedules fired by one pass of the one-minute task
AI_STEP_ATTEMPTS = 2                      # sends of one AI step, a lost worker included
NODE_ATTEMPTS = 2                         # runs of one node a stopped worker interrupted, before the run fails
KEEP_RUN_DAYS = 90
KEEP_DECIDED_SUGGESTION_DAYS = 365


def sql_in(column, values):
    """`column IN ('a', 'b')` - one spelling for the model's CHECK and the migration's."""
    return "%s IN (%s)" % (column, ', '.join("'%s'" % v for v in values))


CHECKS = {
    'ai_workflow': (
        ('ck_ai_workflow_name', 'length(btrim(name)) > 0'),
        ('ck_ai_workflow_runs_per_hour', 'runs_per_hour BETWEEN %d AND %d' % (RUNS_PER_HOUR_MIN, RUNS_PER_HOUR_MAX)),
        ('ck_ai_workflow_tokens_per_run',
         'tokens_per_run BETWEEN %d AND %d' % (TOKENS_PER_RUN_MIN, TOKENS_PER_RUN_MAX)),
        ('ck_ai_workflow_dedup_minutes', 'dedup_minutes BETWEEN 0 AND %d' % DEDUP_MINUTES_MAX),
    ),
    'ai_workflow_run': (
        ('ck_ai_workflow_run_status', sql_in('status', RUN_STATUSES)),
        ('ck_ai_workflow_run_trigger', sql_in('trigger', RUN_TRIGGERS)),
        ('ck_ai_workflow_run_entity_type', sql_in('entity_type', ENTITY_TYPES)),
    ),
    'ai_workflow_run_step': (
        ('ck_ai_workflow_run_step_status', sql_in('status', STEP_STATUSES)),
    ),
    'ai_suggestion': (
        ('ck_ai_suggestion_kind', sql_in('kind', SUGGESTION_KINDS)),
        ('ck_ai_suggestion_status', sql_in('status', SUGGESTION_STATUSES)),
        ('ck_ai_suggestion_severity', 'severity IS NULL OR ' + sql_in('severity', SUGGESTION_SEVERITIES)),
        ('ck_ai_suggestion_anchor', '(case_id IS NULL) <> (alert_id IS NULL)'),
        ('ck_ai_suggestion_confidence', 'confidence IS NULL OR confidence BETWEEN 0 AND 100'),
    ),
}

# The tables of the categories and the library (migration a6d3f9c2e7b5): kept apart from CHECKS, which the first
# migration (f2c7a9e4b6d1) walks whole.
LIBRARY_CHECKS = {
    'ai_workflow_category': (
        ('ck_ai_workflow_category_name', 'length(btrim(name)) > 0'),
    ),
    'ai_workflow_library': (
        ('ck_ai_workflow_library_name', 'length(btrim(name)) > 0'),
        ('ck_ai_workflow_library_category', sql_in('category', LIBRARY_CATEGORY_NAMES)),
    ),
}

# The sharing column of `ai_workflow` (migration a6d3f9c2e7b5 too), apart from CHECKS for the same reason.
SHARING_CHECKS = {
    'ai_workflow': (
        ('ck_ai_workflow_builders_access', sql_in('builders_access', BUILDERS_ACCESS_NAMES)),
    ),
}
