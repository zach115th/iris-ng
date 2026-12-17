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

"""What IRIS-NG's own objects look like in a webhook (iris-ng 2026-12-14): alert clusters, case files, vulnerabilities
and findings, war rooms with what is in them, decisions, asset flags.

Every list below names the fields that go out, one by one. What is not listed does not leave: a guest's e-mail address,
password or invitation, a case file's password and its place on the disk.

Each function takes the session to read with: the events are described after the commit, on a session of their own
(`listener.py`).
"""

from app.iris_engine.webhooks import payload as pl
from app.models import ai_workflow_vocab as aw
from app.models import alert_queue_vocab as av
from app.models import webhook_vocab as wv
from app.models.alerts import Alert
from app.models.alerts import AlertCluster
from app.models.alerts import AlertClusterComment
from app.models.alerts import AlertClusterMember
from app.models.alerts import Severity
from app.models.authorization import User
from app.models.models import AiSuggestion
from app.models.models import AiWorkflow
from app.models.models import AiWorkflowRun
from app.models.models import CaseAssets
from app.models.models import CaseAssetFlagChange
from app.models.models import DataStoreFile
from app.models.models import SitRep
from app.models.models import Vulnerability
from app.models.models import VulnerabilityFinding
from app.models.models import WarRoom
from app.models.models import WarRoomActivity
from app.models.models import WarRoomCaseLink
from app.models.models import WarRoomDecision
from app.models.models import WarRoomDecisionApprover
from app.models.models import WarRoomDecisionAsset
from app.models.models import WarRoomDecisionCase
from app.models.models import WarRoomDsFile
from app.models.models import WarRoomDsFolder
from app.models.models import WarRoomGuest
from app.models.models import WarRoomMember
from app.models.models import WarRoomMessage
from app.models.models import WarRoomNote
from app.models.models import WarRoomNoteFolder
from app.models.models import WarRoomTask
from app.models.models import WarRoomTeam
from app.models.models import WarRoomTimeline
from app.models.models import WarRoomTimelineEvent
from app.models.models import WarRoomTopic
from app.models.models import WarRoomVulnerability

MODELS = {
    'alert_cluster': AlertCluster, 'case_file': DataStoreFile, 'asset': CaseAssets, 'vulnerability': Vulnerability,
    'vulnerability_finding': VulnerabilityFinding, 'war_room': WarRoom, 'war_room_decision': WarRoomDecision,
    'ai_suggestion': AiSuggestion, 'ai_workflow_run': AiWorkflowRun,
}


# ------------------------------------------------------------------------------ small parts

def _fields(obj, names):
    return {name: getattr(obj, name) for name in names}


def _name(person):
    return person.name if person is not None else None


def _about(object_id, name, data, path, case=None, customer=None, severity=None, tlp=None, war_room=None):
    return {'object_id': object_id, 'object_name': pl.clip(name) or None, 'case': case, 'customer': customer,
            'severity': severity, 'tlp': tlp, 'data': data, 'path': path, 'war_room': war_room}


def actor(session, user_id, guest_id):
    """The payload's `actor` from the ids the listener kept; nobody = IRIS itself (a worker, a rule)."""
    if guest_id is not None:
        guest = session.get(WarRoomGuest, guest_id)
        return {'id': None, 'login': None, 'name': guest.label if guest is not None else 'a guest', 'kind': 'guest'}
    user = session.get(User, user_id) if user_id is not None else None
    if user is None:
        return {'id': user_id, 'login': None, 'name': 'IRIS' if user_id is None else 'a user',
                'kind': 'system' if user_id is None else 'user'}
    return {'id': user.id, 'login': user.user, 'name': user.name,
            'kind': 'service' if user.is_service_account else 'user'}


# ------------------------------------------------------------------------------ alert clusters

def _highest(names):
    """The highest severity by name (severity ids are in no order of their own)."""
    order = [n.lower() for n in av.SEVERITY_ORDER]
    return max((n for n in names if n), key=lambda n: order.index(n.lower()) if n.lower() in order else -1,
               default=None)


def alert_cluster(session, c):
    severities = [n for (n,) in session.query(Severity.severity_name).join(
        Alert, Alert.alert_severity_id == Severity.severity_id).join(
        AlertClusterMember, AlertClusterMember.alert_id == Alert.alert_id).filter(
        AlertClusterMember.cluster_id == c.id)]
    severity = c.severity_override.severity_name if c.severity_override is not None else _highest(severities)
    case = pl.case_and_customer(c.escalated_case_id, session)[0]
    data = _fields(c, ('id', 'cluster_uuid', 'title', 'status', 'customer_id', 'correlation_values', 'summary',
                       'first_alert_at', 'last_alert_at', 'closed_at', 'created_at', 'escalated_case_id'))
    data.update(rule=_name(c.rule), owner=_name(c.owner), closed_by=_name(c.closer), severity=severity,
                alert_count=len(severities))
    customer = None if c.customer is None else {'id': c.customer.client_id, 'name': c.customer.name}
    return _about(c.id, c.title, data, '/alert-clusters/%s' % c.id, case=case, customer=customer, severity=severity)


def alert_of_cluster(session, alert_id):
    a = session.get(Alert, alert_id)
    if a is None:
        return {'alert_id': alert_id}
    return dict(_fields(a, ('alert_id', 'alert_title', 'alert_source', 'alert_source_ref', 'alert_creation_time')),
                severity=a.severity.severity_name if a.severity is not None else None,
                status=a.status.status_name if a.status is not None else None)


def cluster_comment(session, comment_id):
    c = session.get(AlertClusterComment, comment_id)
    return None if c is None else {'id': c.id, 'text': c.content, 'author': _name(c.user)}


# ------------------------------------------------------------------------------ case files, asset flags

def case_file(session, f):
    case, customer = pl.case_and_customer(f.file_case_id, session)
    data = _fields(f, ('file_id', 'file_uuid', 'file_original_name', 'file_description', 'file_date_added', 'file_tags',
                       'file_size', 'file_is_ioc', 'file_is_evidence', 'file_sha256', 'file_parent_id',
                       'file_case_id', 'added_by_user_id'))
    data.update(folder=f.data_parent.path_name if f.data_parent is not None else None, added_by=_name(f.user))
    return _about(f.file_id, f.file_original_name, data, '/case?cid=%s' % f.file_case_id, case=case, customer=customer)


def asset(session, a):
    return pl.describe('asset', a, session)


# ------------------------------------------------------------------------------ vulnerabilities

def _severity(value):
    return None if value in (None, 'unknown', 'none') else value.capitalize()


def vulnerability(session, v):
    from app.business.vulnerabilities import vuln_row
    data = vuln_row(v)
    data.pop('enrichment', None)            # what cve.org answered last: kept to tell a local edit, of no use outside
    return _about(v.vulnerability_id, v.identifier, data, '/vulnerabilities/%s' % v.vulnerability_id,
                  severity=_severity(v.severity), tlp=v.tlp.tlp_name if v.tlp is not None else None)


def vulnerability_finding(session, f):
    from app.business.vulnerabilities import summary_row
    v = f.vulnerability or session.get(Vulnerability, f.vulnerability_id)
    case, customer = pl.case_and_customer(f.case_id, session)
    data = _fields(f, ('finding_id', 'finding_uuid', 'scope', 'remediation_status', 'not_affected_justification',
                       'status_reason', 'exploitation_status', 'exploited_at', 'detection_source', 'detected_at',
                       'component', 'installed_version', 'fixed_version', 'notes', 'due_date', 'verified_at',
                       'verification_method', 'created_at', 'updated_at', 'case_id', 'asset_id', 'customer_asset_id',
                       'decision_id'))
    if f.scope == 'case':
        host = f.asset.asset_name if f.asset is not None else None
        path = '/case/assets?cid=%s&asset=%s&tab=vulns' % (f.case_id, f.asset_id)
    else:
        registered = f.customer_asset
        host = registered.asset_name if registered is not None else None
        path = '/manage/customer-assets?asset=%s' % f.customer_asset_id
        if registered is not None:
            customer = pl.customer_of(registered.customer_id, session)
    data.update(vulnerability=summary_row(v) if v is not None else None, asset_name=host, owner=_name(f.owner),
                verified_by=_name(f.verified_by))
    name = '%s on %s' % (v.identifier if v is not None else 'a vulnerability', host or 'an asset')
    return _about(f.finding_id, name, data, path, case=case, customer=customer,
                  severity=_severity(v.severity) if v is not None else None)


# ------------------------------------------------------------------------------ war rooms

def war_room(session, r):
    data = _fields(r, ('id', 'room_uuid', 'name', 'slug', 'description', 'status', 'severity', 'campaign_tag',
                       'created_at', 'archived_on'))
    data.update(closed_at=r.archived_at, category=_name(r.category), created_by=_name(r.creator))
    return _about(r.id, r.name, data, '/war-rooms/%s' % r.id, severity=r.severity,
                  war_room={'id': r.id, 'name': r.name})


def _guest_or_user(user, guest):
    return guest.label if guest is not None else _name(user)


def _task(session, t):
    return dict(_fields(t, _ITEM_FIELDS['task'][1]), assignee=_guest_or_user(t.assignee, t.assignee_guest))


def _sitrep(session, s):
    return dict(_fields(s, _ITEM_FIELDS['sitrep'][1]), author=_guest_or_user(s.creator, s.creator_guest),
                published_by=_name(s.publisher))


def _message(session, m):
    if m.deleted_at is not None:
        return _fields(m, ('id', 'topic', 'kind', 'parent_id', 'created_at', 'deleted_at'))
    return dict(_fields(m, _ITEM_FIELDS['message'][1]), author=_guest_or_user(m.user, m.guest))


def _tracked(session, t):
    from app.business.vulnerabilities import summary_row
    v = t.vulnerability or session.get(Vulnerability, t.vulnerability_id)
    return dict(_fields(t, _ITEM_FIELDS['vulnerability'][1]), vulnerability=summary_row(v) if v is not None else None)


# what an activity line points at (`ref_type`) -> (model, the fields that go out, its own function or None)
_ITEM_FIELDS = {
    'guest': (WarRoomGuest, ('id', 'display_name', 'organisation', 'handle', 'role', 'topic_scope', 'case_access',
                             'created_at', 'expires_at', 'revoked_at', 'first_seen_at'), None),
    'team': (WarRoomTeam, ('id', 'name', 'description', 'role', 'color', 'created_at'), None),
    'note': (WarRoomNote, ('id', 'title', 'content', 'folder_id', 'created_at', 'updated_at'), None),
    'folder': (WarRoomNoteFolder, ('id', 'name', 'created_at'), None),
    'task': (WarRoomTask, ('id', 'title', 'description', 'status', 'due_date', 'tags', 'parent_task_id', 'created_at',
                           'done_at'), _task),
    'timeline': (WarRoomTimeline, ('id', 'name', 'color', 'created_at'), None),
    'event': (WarRoomTimelineEvent, ('id', 'timeline_id', 'event_date', 'event_tz', 'title', 'content', 'category',
                                     'color', 'tags', 'created_at', 'updated_at'), None),
    'sitrep': (SitRep, ('id', 'title', 'content', 'status', 'created_at', 'updated_at', 'published_at'), _sitrep),
    'vulnerability': (WarRoomVulnerability, ('id', 'vulnerability_id', 'note', 'added_at'), _tracked),
    'topic': (WarRoomTopic, ('id', 'name', 'created_at', 'archived_at'), None),
    'message': (WarRoomMessage, ('id', 'topic', 'kind', 'content', 'thread_title', 'parent_id', 'pinned', 'created_at',
                                 'edited_at'), _message),
    'datastore_file': (WarRoomDsFile, ('id', 'folder_id', 'file_uuid', 'filename', 'mime_type', 'size', 'sha256',
                                       'description', 'tags', 'created_at', 'updated_at'), None),
    'datastore_folder': (WarRoomDsFolder, ('id', 'parent_id', 'name', 'created_at'), None),
}
_PANES = {'member': 'members', 'guest': 'members', 'team': 'teams', 'folder': 'notes', 'task': 'tasks',
          'timeline': 'timelines', 'event': 'timelines', 'sitrep': 'sitreps', 'case': 'cases',
          'vulnerability': 'scope&tab=vulnerabilities', 'topic': 'stream', 'message': 'stream'}


def room_item(session, item_type, item, room_id):
    """What an activity line is about: the row (or its id), as a plain dict. None for the room itself."""
    if item is None or item_type in (None, 'room'):
        return None
    if item_type == 'member':
        user = session.get(User, item)
        member = session.query(WarRoomMember).filter_by(room_id=room_id, user_id=item).first()
        return {'user_id': item, 'name': _name(user), 'login': user.user if user is not None else None,
                'role': member.role if member is not None else None}
    if item_type == 'case':
        link = session.query(WarRoomCaseLink).filter_by(room_id=room_id, case_id=item).first()
        case = pl.case_and_customer(item, session)[0]
        return {'case_id': item, 'name': case['name'], 'note': link.note if link is not None else None}
    if item_type not in _ITEM_FIELDS:
        return None
    model, fields, build = _ITEM_FIELDS[item_type]
    row = session.get(model, item) if isinstance(item, int) else item
    if row is None:
        return {'id': item}
    return build(session, row) if build is not None else _fields(row, fields)


def room_path(room_id, item_type=None, item_id=None, gone=False):
    path = '/war-rooms/%s' % room_id
    if item_type == 'note' and item_id is not None and not gone:
        return '%s?note=%s' % (path, item_id)
    pane = 'notes' if item_type == 'note' else _PANES.get(item_type)
    return '%s?pane=%s' % (path, pane) if pane else path


# ------------------------------------------------------------------------------ decisions

def war_room_decision(session, d):
    room = session.get(WarRoom, d.room_id)
    approvers = session.query(WarRoomDecisionApprover.verdict, User.name).join(
        User, User.id == WarRoomDecisionApprover.user_id).filter(
        WarRoomDecisionApprover.decision_id == d.id).order_by(WarRoomDecisionApprover.user_id).all()
    data = _fields(d, ('id', 'room_id', 'number', 'title', 'rationale', 'status', 'target_at', 'decided_at',
                       'implemented_at', 'supersedes_id', 'created_at', 'updated_at'))
    data.update(ref='D-%d' % d.number, owner=_name(d.owner),
                approvers=[{'name': name, 'verdict': verdict} for verdict, name in approvers],
                case_ids=sorted(c for (c,) in session.query(WarRoomDecisionCase.case_id).filter_by(decision_id=d.id)),
                asset_ids=sorted(a for (a,) in session.query(WarRoomDecisionAsset.asset_id).filter_by(
                    decision_id=d.id)))
    return _about(d.id, 'D-%d: %s' % (d.number, d.title), data, '/war-rooms/%s?pane=decisions&d=%s' % (d.room_id, d.id),
                  war_room={'id': d.room_id, 'name': _name(room)})


# ------------------------------------------------------------------------------ AI workflows

def _workflow(session, workflow_id):
    if workflow_id is None:
        return None
    w = session.get(AiWorkflow, workflow_id)
    return {'id': workflow_id, 'name': w.name if w is not None else None}


def _case_or_alert(session, entity_type, entity_id):
    """(case, customer) of the case or the alert an AI workflow worked on."""
    if entity_type == 'case':
        return pl.case_and_customer(entity_id, session)
    alert = session.get(Alert, entity_id) if entity_id is not None else None
    return None, (pl.customer_of(alert.alert_customer_id, session) if alert is not None else None)


def suggestion_path(s):
    """Where a suggestion is shown: its case's page opens the Suggestions panel on it; an alert's is in the inbox."""
    if s.case_id is not None:
        return '/case?cid=%s&suggestion=%s' % (s.case_id, s.id)
    return '/suggestions?suggestion=%s' % s.id


def ai_suggestion(session, s):
    entity_type, entity_id = ('case', s.case_id) if s.case_id is not None else ('alert', s.alert_id)
    case, customer = _case_or_alert(session, entity_type, entity_id)
    decided_by = session.get(User, s.decided_by_id) if s.decided_by_id is not None else None
    data = _fields(s, ('id', 'kind', 'status', 'title', 'rationale', 'confidence', 'severity', 'refs', 'form',
                       'answer', 'results', 'dismiss_reason', 'run_id', 'node_id', 'decided_at', 'expires_at',
                       'created_at'))
    actions = []
    for a in s.actions or []:
        if isinstance(a, dict):
            spec = aw.ACTION_BY_NAME.get(a.get('type'))
            actions.append({'type': a.get('type'), 'label': spec.label if spec is not None else a.get('type'),
                            'args': a.get('args') or {}})
    data.update(entity_type=entity_type, entity_id=entity_id, workflow=_workflow(session, s.workflow_id),
                actions=actions, decided_by=_name(decided_by))
    return _about(s.id, s.title, data, suggestion_path(s), case=case, customer=customer, severity=s.severity)


def ai_workflow_run(session, r):
    case, customer = _case_or_alert(session, r.entity_type, r.entity_id)
    workflow = _workflow(session, r.workflow_id)
    data = _fields(r, ('id', 'version', 'trigger', 'trigger_event', 'entity_type', 'entity_id', 'status', 'error',
                       'error_node', 'tokens', 'ai_steps', 'nodes_run', 'suggestions', 'created_at', 'started_at',
                       'finished_at'))
    data['workflow'] = workflow
    name = '%s, run #%s' % (workflow['name'], r.id) if workflow and workflow['name'] else 'run #%s' % r.id
    return _about(r.id, name, data, '/manage/ai-workflows?workflow=%s&run=%s' % (r.workflow_id, r.id), case=case,
                  customer=customer)


DESCRIBE = {'alert_cluster': alert_cluster, 'case_file': case_file, 'asset': asset, 'vulnerability': vulnerability,
            'vulnerability_finding': vulnerability_finding, 'war_room': war_room,
            'war_room_decision': war_room_decision, 'ai_suggestion': ai_suggestion,
            'ai_workflow_run': ai_workflow_run}


def describe(session, object_type, ref):
    """The object's part of the payload from its row or its id; an id whose row is gone keeps the id."""
    row = session.get(MODELS[object_type], ref) if isinstance(ref, int) else ref
    if row is None:
        return dict(pl.unknown(object_type, ref, None, session), war_room=None)
    return DESCRIBE[object_type](session, row)


# ------------------------------------------------------------------------------ for a preview or a test

def newest_line(session, event):
    """The newest activity line behind a `war_room.*` event; None when there is none."""
    kinds = [line for line, name in wv.ROOM_EVENT_OF_LINE.items() if name == event]
    if not kinds:
        return None
    return session.query(WarRoomActivity).filter(WarRoomActivity.activity_type.in_(kinds)).order_by(
        WarRoomActivity.id.desc()).first()


def item_type_of(event):
    """What a `war_room.*` event is about, for an example: the first part of its activity line's type."""
    if event.startswith('war_room.message_'):
        return 'message'
    line = next((line for line, name in wv.ROOM_EVENT_OF_LINE.items() if name == event), 'room.')
    if line.startswith('datastore.'):
        return 'datastore_folder' if '.folder_' in line else 'datastore_file'
    if 'guest' in line:
        return 'guest'
    first = line.split('.')[0]
    if line == 'room.case_note':
        return 'case'
    return first if first in _ITEM_FIELDS or first in ('member', 'case') else None


def newest_message(session, deleted):
    query = session.query(WarRoomMessage)
    query = query.filter(WarRoomMessage.deleted_at.isnot(None) if deleted else WarRoomMessage.deleted_at.is_(None))
    return query.order_by(WarRoomMessage.id.desc()).first()


def newest(session, event, object_type):
    """The newest row an event of this type can be shown on."""
    if object_type == 'asset':
        change = session.query(CaseAssetFlagChange).order_by(CaseAssetFlagChange.id.desc()).first()
        return session.get(CaseAssets, change.asset_id) if change is not None else None
    if object_type == 'ai_suggestion':                     # never a test run's: no event is sent for one
        query = session.query(AiSuggestion).filter(AiSuggestion.status != 'test')
        what = event.split('.', 1)[1]
        if what in ('accepted', 'dismissed', 'answered'):
            query = query.filter(AiSuggestion.kind == ('question' if what == 'answered' else 'action'),
                                 AiSuggestion.status.in_(('accepted', 'failed') if what == 'accepted'
                                                         else ('dismissed',) if what == 'dismissed'
                                                         else ('accepted',)))
        return query.order_by(AiSuggestion.id.desc()).first()
    if object_type == 'ai_workflow_run':
        return session.query(AiWorkflowRun).filter(AiWorkflowRun.status == 'failed',
                                                   AiWorkflowRun.is_test.is_(False)).order_by(
            AiWorkflowRun.id.desc()).first()
    model = MODELS[object_type]
    return session.query(model).order_by(list(model.__table__.primary_key.columns)[0].desc()).first()


_EXAMPLES = {'title': 'Example title', 'name': 'Example name', 'display_name': 'Jane Doe', 'filename': 'example.txt',
             'content': 'Example text', 'text': 'Example text', 'status': 'open', 'topic': 'main',
             'organisation': 'Example Organisation', 'handle': 'jane-doe', 'role': 'responder'}


def _example_value(name):
    if name.endswith(('_at', '_date', '_on')):
        return '2026-01-01T09:00:00'
    if name == 'id' or name.endswith('_id') or name == 'size':
        return 1
    return _EXAMPLES.get(name)


def example_item(item_type):
    """An invented item with every field of its kind."""
    if item_type == 'member':
        return {'user_id': 1, 'name': 'Jane Doe', 'login': 'jane.doe', 'role': 'responder'}
    if item_type == 'case':
        return {'case_id': 1, 'name': '#1 - Example case', 'note': None}
    if item_type not in _ITEM_FIELDS:
        return None
    return {name: _example_value(name) for name in _ITEM_FIELDS[item_type][1]}


def example(object_type):
    """An invented object's description with the fields a template can ask for."""
    fields = {
        'alert_cluster': ('id', 'title', 'status', 'customer_id', 'summary', 'first_alert_at', 'last_alert_at',
                          'closed_at', 'escalated_case_id', 'rule', 'owner', 'severity', 'alert_count'),
        'case_file': ('file_id', 'file_original_name', 'file_description', 'file_tags', 'file_size', 'file_is_ioc',
                      'file_is_evidence', 'file_sha256', 'folder', 'added_by'),
        'vulnerability': ('vulnerability_id', 'identifier', 'title', 'description', 'cvss_score', 'severity', 'kev',
                          'tags'),
        'vulnerability_finding': ('finding_id', 'remediation_status', 'exploitation_status', 'asset_name', 'owner',
                                  'due_date', 'notes', 'vulnerability'),
        'war_room': ('id', 'name', 'description', 'status', 'severity', 'category', 'created_at', 'created_by'),
        'war_room_decision': ('id', 'ref', 'title', 'rationale', 'status', 'owner', 'target_at', 'decided_at',
                              'approvers'),
        'ai_suggestion': ('id', 'kind', 'status', 'title', 'rationale', 'confidence', 'severity', 'entity_type',
                          'entity_id', 'workflow', 'actions', 'refs', 'answer', 'results', 'dismiss_reason',
                          'decided_by', 'decided_at', 'created_at'),
        'ai_workflow_run': ('id', 'workflow', 'version', 'trigger', 'trigger_event', 'entity_type', 'entity_id',
                            'status', 'error', 'error_node', 'tokens', 'created_at', 'finished_at'),
    }.get(object_type, ())
    out = {name: _example_value(name) for name in fields}
    if object_type == 'ai_suggestion':
        out.update(kind='action', entity_type='case', workflow={'id': 1, 'name': 'Example workflow'},
                   actions=[{'type': 'create_task', 'label': 'Create a task', 'args': {'title': 'Example title'}}],
                   refs=[{'type': 'case', 'id': 1}])
    elif object_type == 'ai_workflow_run':
        out.update(workflow={'id': 1, 'name': 'Example workflow'}, trigger='event', entity_type='case',
                   status='failed', error='Example error')
    return out
