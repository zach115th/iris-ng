"""The one vocabulary of IRIS's own webhooks (iris-ng 2026-12-14): the events a webhook can listen to, how each is named
on the page and in a message, the request settings, the delivery states and the limits.

The ORM CHECK constraints, the migration, the validation, the event builders and the GET .../webhooks/vocab answer all
read these tuples - add a value here and nowhere else. Import-free on purpose (the migration imports it).

An event's name is `<object>.<what happened>`. Events are validated against EVENTS, not by a CHECK: the list grows with
releases. `hook` names the module hook an event comes with; an event without one comes from the session listener
(`iris_engine/webhooks/listener.py`).
"""

from collections import namedtuple

Event = namedtuple('Event', 'name label group object_type phrase hook')

# The groups of the event list, in the page's order.
GROUPS = (
    ('case', 'Cases'),
    ('alert', 'Alerts'),
    ('alert_cluster', 'Alert clusters'),
    ('ioc', 'IOCs'),
    ('asset', 'Assets'),
    ('note', 'Notes'),
    ('timeline_event', 'Timeline events'),
    ('task', 'Tasks'),
    ('evidence', 'Evidence'),
    ('case_file', 'Case files'),
    ('vulnerability', 'Vulnerabilities'),
    ('report', 'Reports'),
    ('war_room', 'War rooms'),
    ('war_room_decision', 'War-room decisions'),
    ('ai_workflow', 'AI workflows'),
)

# One object type: its label in a sentence.
OBJECT_LABELS = {
    'case': 'case', 'alert': 'alert', 'alert_cluster': 'alert cluster', 'ioc': 'IOC', 'asset': 'asset',
    'note': 'note', 'timeline_event': 'timeline event', 'task': 'task', 'global_task': 'global task',
    'evidence': 'evidence', 'case_file': 'case file', 'vulnerability': 'vulnerability',
    'vulnerability_finding': 'vulnerability finding', 'report': 'report', 'activities_report': 'activities report',
    'war_room': 'war room', 'war_room_decision': 'decision', 'ai_suggestion': 'AI suggestion',
    'ai_workflow_run': 'AI workflow run',
}


def _crud(obj, group, hook, label):
    return (
        Event(f'{obj}.created', f'{label} created', group, obj, f'created {OBJECT_LABELS[obj]} {{name}}',
              f'on_postload_{hook}_create'),
        Event(f'{obj}.updated', f'{label} updated', group, obj, f'updated {OBJECT_LABELS[obj]} {{name}}',
              f'on_postload_{hook}_update'),
        Event(f'{obj}.deleted', f'{label} deleted', group, obj, f'deleted {OBJECT_LABELS[obj]} {{name}}',
              f'on_postload_{hook}_delete'),
    )


def _comments(obj, group, hook, label):
    return (
        Event(f'{obj}.commented', f'Comment added to {label}', group, obj,
              f'commented on {OBJECT_LABELS[obj]} {{name}}', f'on_postload_{hook}_commented'),
        Event(f'{obj}.comment_updated', f'Comment edited on {label}', group, obj,
              f'edited a comment on {OBJECT_LABELS[obj]} {{name}}', f'on_postload_{hook}_comment_update'),
        Event(f'{obj}.comment_deleted', f'Comment deleted from {label}', group, obj,
              f'deleted a comment on {OBJECT_LABELS[obj]} {{name}}', f'on_postload_{hook}_comment_delete'),
    )


# ---------------------------------------------------------------- the 56 events that modules get too
HOOK_EVENTS = (
    _crud('case', 'case', 'case', 'Case')
    + (Event('case.time_updated', 'Time logged, edited or deleted on a case', 'case', 'case',
             'changed the time logged on case {name}', 'on_postload_case_time_update'),)
    + _crud('alert', 'alert', 'alert', 'Alert')
    + (Event('alert.status_updated', 'Alert status changed', 'alert', 'alert', 'changed the status of alert {name}',
             'on_postload_alert_status_update'),
       Event('alert.resolution_updated', 'Alert resolution changed', 'alert', 'alert',
             'changed the resolution of alert {name}', 'on_postload_alert_resolution_update'),
       Event('alert.escalated', 'Alert escalated to a case', 'alert', 'alert', 'escalated alert {name}',
             'on_postload_alert_escalate'),
       Event('alert.merged', 'Alert merged into a case', 'alert', 'alert', 'merged alert {name} into a case',
             'on_postload_alert_merge'),
       Event('alert.unmerged', 'Alert taken out of a case', 'alert', 'alert', 'took alert {name} out of a case',
             'on_postload_alert_unmerge'))
    + _comments('alert', 'alert', 'alert', 'an alert')
    + _crud('ioc', 'ioc', 'ioc', 'IOC') + _comments('ioc', 'ioc', 'ioc', 'an IOC')
    + _crud('asset', 'asset', 'asset', 'Asset') + _comments('asset', 'asset', 'asset', 'an asset')
    + _crud('note', 'note', 'note', 'Note') + _comments('note', 'note', 'note', 'a note')
    + _crud('timeline_event', 'timeline_event', 'event', 'Timeline event')
    + _comments('timeline_event', 'timeline_event', 'event', 'a timeline event')
    + _crud('task', 'task', 'task', 'Task') + _comments('task', 'task', 'task', 'a task')
    + _crud('global_task', 'task', 'global_task', 'Global task')
    + _crud('evidence', 'evidence', 'evidence', 'Evidence')
    + _comments('evidence', 'evidence', 'evidence', 'a piece of evidence')
    + (Event('report.created', 'Investigation report generated', 'report', 'report',
             'generated the investigation report {name}', 'on_postload_report_create'),
       Event('activities_report.created', 'Activities report generated', 'report', 'activities_report',
             'generated the activities report {name}', 'on_postload_activities_report_create'))
)

# ---------------------------------------------------------------- the war rooms' own activity lines
# activity_type of `business/war_room_activity.py` -> (what happened, label). The line's own sentence is the summary.
# `room.board` (somebody moved a tile) is left out on purpose.
ROOM_LINES = (
    ('system.room_created', 'created', 'War room created'),
    ('room.renamed', 'renamed', 'War room renamed'),
    ('room.updated', 'updated', 'War room details changed'),
    ('system.status', 'status_changed', 'War room state changed'),
    ('room.priority', 'priority_changed', 'War room priority changed'),
    ('room.category', 'category_changed', 'War room filed under a category'),
    ('room.archived', 'archived', 'War room archived'),
    ('room.restored', 'restored', 'War room restored from the archive'),
    ('case.attached', 'case_attached', 'Case attached'),
    ('case.detached', 'case_detached', 'Case detached'),
    ('room.case_note', 'case_note_updated', 'Note on an attached case changed'),
    ('member.added', 'member_added', 'Member added'),
    ('member.role', 'member_role_changed', 'Member role changed'),
    ('member.removed', 'member_removed', 'Member removed'),
    ('member.guest_invited', 'guest_invited', 'Guest invited'),
    ('system.guest_joined', 'guest_joined', 'Guest joined through the portal'),
    ('member.guest_updated', 'guest_updated', 'Guest details changed'),
    ('member.guest_access', 'guest_access_changed', 'Guest access changed'),
    ('member.guest_extended', 'guest_extended', 'Guest access end changed'),
    ('member.guest_revoked', 'guest_revoked', 'Guest revoked'),
    ('member.guest_restored', 'guest_restored', 'Guest restored'),
    ('member.guest_removed', 'guest_removed', 'Guest removed'),
    ('team.created', 'team_created', 'Team created'),
    ('team.updated', 'team_updated', 'Team changed'),
    ('team.deleted', 'team_deleted', 'Team deleted'),
    ('team.member_added', 'team_member_added', 'Somebody added to a team'),
    ('team.member_removed', 'team_member_removed', 'Somebody removed from a team'),
    ('topic.created', 'topic_created', 'Topic created'),
    ('topic.archived', 'topic_archived', 'Topic archived'),
    ('topic.restored', 'topic_restored', 'Topic restored'),
    ('pin.added', 'message_pinned', 'Message pinned'),
    ('room.unpinned', 'message_unpinned', 'Message unpinned'),
    ('note.created', 'note_created', 'Room note created'),
    ('note.updated', 'note_updated', 'Room note changed'),
    ('note.moved', 'note_moved', 'Room note moved'),
    ('note.deleted', 'note_deleted', 'Room note deleted'),
    ('folder.created', 'note_folder_created', 'Note folder created'),
    ('folder.renamed', 'note_folder_renamed', 'Note folder renamed'),
    ('folder.deleted', 'note_folder_deleted', 'Note folder deleted'),
    ('task.created', 'task_created', 'Room task created'),
    ('task.updated', 'task_updated', 'Room task changed'),
    ('task.status', 'task_status_changed', 'Room task moved to another status'),
    ('task.assigned', 'task_assigned', 'Room task assigned'),
    ('task.unassigned', 'task_unassigned', 'Room task unassigned'),
    ('task.completed', 'task_completed', 'Room task completed'),
    ('task.deleted', 'task_deleted', 'Room task deleted'),
    ('timeline.created', 'timeline_created', 'Room timeline created'),
    ('timeline.updated', 'timeline_updated', 'Room timeline changed'),
    ('timeline.deleted', 'timeline_deleted', 'Room timeline deleted'),
    ('event.created', 'timeline_event_created', 'Room timeline entry added'),
    ('event.updated', 'timeline_event_updated', 'Room timeline entry changed'),
    ('event.deleted', 'timeline_event_deleted', 'Room timeline entry deleted'),
    ('sitrep.created', 'sitrep_created', 'SitRep draft started'),
    ('sitrep.updated', 'sitrep_updated', 'SitRep changed'),
    ('sitrep.published', 'sitrep_published', 'SitRep published'),
    ('sitrep.deleted', 'sitrep_deleted', 'SitRep deleted'),
    ('vulnerability.tracked', 'vulnerability_tracked', 'Vulnerability tracked in the room'),
    ('vulnerability.updated', 'vulnerability_updated', 'Note on a tracked vulnerability changed'),
    ('vulnerability.untracked', 'vulnerability_untracked', 'Vulnerability no longer tracked'),
    ('datastore.uploaded', 'file_uploaded', 'Room file uploaded'),
    ('datastore.replaced', 'file_replaced', 'Room file replaced'),
    ('datastore.renamed', 'file_renamed', 'Room file renamed'),
    ('datastore.moved', 'file_moved', 'Room file moved'),
    ('datastore.updated', 'file_updated', 'Room file details changed'),
    ('datastore.deleted', 'file_deleted', 'Room file deleted'),
    ('datastore.folder_created', 'file_folder_created', 'Room file folder created'),
    ('datastore.folder_renamed', 'file_folder_renamed', 'Room file folder renamed'),
    ('datastore.folder_moved', 'file_folder_moved', 'Room file folder moved'),
    ('datastore.folder_deleted', 'file_folder_deleted', 'Room file folder deleted'),
)
ROOM_LINES_LEFT_OUT = ('room.board',)
ROOM_EVENT_OF_LINE = {line: f'war_room.{what}' for line, what, _label in ROOM_LINES}

# ---------------------------------------------------------------- events of IRIS-NG's own features
NEW_EVENTS = (
    (Event('alert_cluster.created', 'Alert cluster created', 'alert_cluster', 'alert_cluster',
           'created alert cluster {name}', None),
     Event('alert_cluster.updated', 'Alert cluster changed', 'alert_cluster', 'alert_cluster',
           'changed alert cluster {name}', None),
     Event('alert_cluster.escalated', 'Alert cluster escalated', 'alert_cluster', 'alert_cluster',
           'escalated alert cluster {name}', None),
     Event('alert_cluster.closed', 'Alert cluster closed', 'alert_cluster', 'alert_cluster',
           'closed alert cluster {name}', None),
     Event('alert_cluster.alert_added', 'Alert added to a cluster', 'alert_cluster', 'alert_cluster',
           'added an alert to cluster {name}', None),
     Event('alert_cluster.alert_removed', 'Alert taken out of a cluster', 'alert_cluster', 'alert_cluster',
           'took an alert out of cluster {name}', None),
     Event('alert_cluster.commented', 'Comment added to a cluster', 'alert_cluster', 'alert_cluster',
           'commented on alert cluster {name}', None),
     Event('case_file.created', 'File added to a case', 'case_file', 'case_file', 'added the file {name}', None),
     Event('case_file.updated', 'Case file changed', 'case_file', 'case_file', 'changed the file {name}', None),
     Event('case_file.moved', 'Case file moved', 'case_file', 'case_file', 'moved the file {name}', None),
     Event('case_file.deleted', 'Case file deleted', 'case_file', 'case_file', 'deleted the file {name}', None),
     Event('asset.flag_set', 'Flag set on an asset', 'asset', 'asset', 'flagged asset {name}', None),
     Event('asset.flag_cleared', 'Flag cleared from an asset', 'asset', 'asset', 'cleared a flag from asset {name}',
           None),
     Event('vulnerability.created', 'Vulnerability added', 'vulnerability', 'vulnerability',
           'added vulnerability {name}', None),
     Event('vulnerability.updated', 'Vulnerability changed', 'vulnerability', 'vulnerability',
           'changed vulnerability {name}', None),
     Event('vulnerability.deleted', 'Vulnerability deleted', 'vulnerability', 'vulnerability',
           'deleted vulnerability {name}', None),
     Event('vulnerability_finding.created', 'Finding recorded on an asset', 'vulnerability', 'vulnerability_finding',
           'recorded the finding {name}', None),
     Event('vulnerability_finding.updated', 'Finding changed', 'vulnerability', 'vulnerability_finding',
           'changed the finding {name}', None),
     Event('vulnerability_finding.deleted', 'Finding deleted', 'vulnerability', 'vulnerability_finding',
           'deleted the finding {name}', None))
    + tuple(Event(f'war_room.{what}', label, 'war_room', 'war_room', None, None) for _line, what, label in ROOM_LINES)
    + (Event('war_room.message_posted', 'Chat message posted', 'war_room', 'war_room', 'wrote in {name}', None),
       Event('war_room.message_edited', 'Chat message edited', 'war_room', 'war_room', 'edited a message in {name}',
             None),
       Event('war_room.message_deleted', 'Chat message deleted', 'war_room', 'war_room',
             'deleted a message in {name}', None),
       Event('war_room.deleted', 'War room deleted', 'war_room', 'war_room', 'deleted war room {name}', None))
    + (Event('war_room_decision.proposed', 'Decision proposed', 'war_room_decision', 'war_room_decision',
             'proposed decision {name}', None),
       Event('war_room_decision.edited', 'Decision edited', 'war_room_decision', 'war_room_decision',
             'edited decision {name}', None),
       Event('war_room_decision.voted', 'Approver voted', 'war_room_decision', 'war_room_decision',
             'voted on decision {name}', None),
       Event('war_room_decision.approved', 'Decision approved', 'war_room_decision', 'war_room_decision',
             'approved decision {name}', None),
       Event('war_room_decision.rejected', 'Decision rejected', 'war_room_decision', 'war_room_decision',
             'rejected decision {name}', None),
       Event('war_room_decision.implemented', 'Decision implemented', 'war_room_decision', 'war_room_decision',
             'marked decision {name} as implemented', None),
       Event('war_room_decision.status_changed', 'Decision put in another state', 'war_room_decision',
             'war_room_decision', 'changed the state of decision {name}', None),
       Event('war_room_decision.deleted', 'Decision deleted', 'war_room_decision', 'war_room_decision',
             'deleted decision {name}', None))
    # iris-ng 2026-12-16: what AI workflows leave for analysts, and a run that failed (never a test run's)
    + (Event('ai_suggestion.created', 'AI suggestion or question made', 'ai_workflow', 'ai_suggestion',
             'made the AI suggestion {name}', None),
       Event('ai_suggestion.accepted', 'AI suggestion accepted', 'ai_workflow', 'ai_suggestion',
             'accepted the AI suggestion {name}', None),
       Event('ai_suggestion.dismissed', 'AI suggestion dismissed', 'ai_workflow', 'ai_suggestion',
             'dismissed the AI suggestion {name}', None),
       Event('ai_suggestion.answered', 'AI question answered', 'ai_workflow', 'ai_suggestion',
             'answered the AI question {name}', None),
       Event('ai_workflow_run.failed', 'AI workflow run failed', 'ai_workflow', 'ai_workflow_run',
             'reports that the AI workflow run {name} failed', None))
)

EVENTS = HOOK_EVENTS + NEW_EVENTS
EVENT_BY_NAME = {e.name: e for e in EVENTS}
EVENT_BY_HOOK = {e.hook: e for e in HOOK_EVENTS}
HOOK_EVENT_NAMES = tuple(e.name for e in HOOK_EVENTS)
# Events an AI workflow cannot be started by: they are what workflows do, and a workflow on them could start itself
# again and again.
NOT_WORKFLOW_TRIGGERS = tuple(e.name for e in EVENTS if e.group == 'ai_workflow')

# ---------------------------------------------------------------- "run on this" entries of the item menus
# menu type (the word of the module hooks `on_manual_trigger_<type>`) -> (object type, label on the page)
MANUAL_TYPES = (
    ('case', 'case', 'Cases'), ('alert', 'alert', 'Alerts'), ('ioc', 'ioc', 'IOCs'), ('asset', 'asset', 'Assets'),
    ('note', 'note', 'Notes'), ('event', 'timeline_event', 'Timeline events'), ('task', 'task', 'Tasks'),
    ('evidence', 'evidence', 'Evidence'), ('global_task', 'global_task', 'Global tasks'),
)
MANUAL_TYPE_NAMES = tuple(t for t, _o, _l in MANUAL_TYPES)
MANUAL_OBJECT = {t: o for t, o, _l in MANUAL_TYPES}
MANUAL_EVENT_PREFIX = 'manual.'
MANUAL_LABEL, MANUAL_PHRASE = 'Sent by hand', 'sent {name}'
MANUAL_MAX = 500                           # objects sent with one click
MANUAL_MODULE_PREFIX = 'webhook:'          # what the item menus send as `module_name`

# ---------------------------------------------------------------- the request
METHODS = ('POST', 'PUT', 'PATCH', 'GET', 'DELETE')
BODYLESS_METHODS = ('GET',)
AUTH_TYPES = ('none', 'basic', 'bearer')
BODY_MODES = ('event', 'template', 'none')
DEFAULT_CONTENT_TYPE = 'application/json'

# How long a delivery is tried again: name -> (label, seconds)
RETRY_POLICIES = (('none', 'Do not retry', 0), ('1h', 'For 1 hour', 3600), ('24h', 'For 24 hours', 86400),
                  ('3d', 'For 3 days', 259200))
RETRY_NAMES = tuple(n for n, _l, _s in RETRY_POLICIES)
RETRY_SECONDS = {n: s for n, _l, s in RETRY_POLICIES}
DEFAULT_RETRY = '24h'
FIRST_TRY_SECONDS = 3600                   # how long an event waits for its FIRST attempt when retries are off
WAITS = (60, 300, 900, 3600, 10800, 21600, 43200)       # seconds before attempt 2, 3, 4, ...; the last repeats
RETRY_STATUSES = (408, 425, 429)           # beside every 5xx and every failed connection
RETRY_AFTER_MAX = 43200

# ---------------------------------------------------------------- deliveries
DELIVERY_KINDS = ('event', 'manual', 'test', 'resend')
DELIVERY_STATUSES = ('pending', 'sending', 'retrying', 'delivered', 'failed', 'skipped')
WAITING_STATUSES = ('pending', 'retrying')
DONE_STATUSES = ('delivered', 'failed', 'skipped')
FAILING_AFTER = 3                          # this many failed attempts in a row = the webhook is failing
NOTIFY_AGAIN_SECONDS = 6 * 3600            # a webhook that fails again sooner after an alert stays quiet
STALE_SENDING_SECONDS = 300                # a row a stopped worker left in `sending`
KEEP_DAYS = 30

# ---------------------------------------------------------------- limits
NAME_MAX = 128
LABEL_MAX = 64
URL_MAX = 2048
VALUE_MAX = 4096                           # one header, query value, password, token
PAIRS_MAX = 30
TEMPLATE_MAX = 65536
CONTENT_TYPE_MAX = 128
WEBHOOKS_MAX = 200
TIMEOUT_MIN, TIMEOUT_MAX, TIMEOUT_DEFAULT = 1, 30, 15
PAYLOAD_MAX = 1024 * 1024                  # the stored event; a larger one is sent with `data` cut down
FILE_MAX = 20 * 1024 * 1024                # a generated report carried for a template that names it
RENDERED_MAX = 2 * 1024 * 1024             # a built body, without the report
LOG_BODY_MAX = 65536                       # what the delivery log keeps of the request body
REPLY_MAX = 16384                          # ... and of the reply


def sql_in(column, values):
    """`column IN ('a', 'b')` - one spelling for the model's CHECK and the migration's."""
    return "%s IN (%s)" % (column, ', '.join("'%s'" % v for v in values))


CHECKS = {
    'webhook': (
        ('ck_webhook_method', sql_in('method', METHODS)),
        ('ck_webhook_auth_type', sql_in('auth_type', AUTH_TYPES)),
        ('ck_webhook_body_mode', sql_in('body_mode', BODY_MODES)),
        ('ck_webhook_retry_for', sql_in('retry_for', RETRY_NAMES)),
        ('ck_webhook_timeout', 'timeout_seconds BETWEEN %d AND %d' % (TIMEOUT_MIN, TIMEOUT_MAX)),
        ('ck_webhook_name', 'length(btrim(name)) > 0'),
    ),
    'webhook_delivery': (
        ('ck_webhook_delivery_status', sql_in('status', DELIVERY_STATUSES)),
        ('ck_webhook_delivery_kind', sql_in('kind', DELIVERY_KINDS)),
    ),
}
