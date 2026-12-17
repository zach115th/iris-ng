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
    NodeType('ai', 'AI step', ('ok', 'error'), True),
    NodeType('condition', 'Condition', ('yes', 'no'), True),
    NodeType('set', 'Set variables', ('next',), True),
    NodeType('stop', 'Stop', (), True),
    NodeType('note', 'Note', (), False),
)
NODE_TYPE_NAMES = tuple(n.name for n in NODE_TYPES)
NODE_BY_NAME = {n.name: n for n in NODE_TYPES}

# Nodes that change nothing outside the run: after a worker stopped in the middle of one, it runs again.
REPEATABLE_NODES = ('trigger', 'gather', 'ai', 'condition', 'set', 'stop')

# ---------------------------------------------------------------- triggers
# What a Trigger node can listen for (more come with later releases).
TRIGGER_KINDS = (
    ('event', 'An event happens'),
    ('manual', 'Somebody runs it on a case or an alert'),
)
TRIGGER_KIND_NAMES = tuple(k for k, _l in TRIGGER_KINDS)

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
SUGGESTION_STATUSES = ('open', 'accepted', 'failed', 'dismissed', 'expired', 'test')
SUGGESTION_SEVERITIES = ('info', 'low', 'medium', 'high', 'critical')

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
