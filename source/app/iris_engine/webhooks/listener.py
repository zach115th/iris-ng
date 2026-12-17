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

"""The events of IRIS-NG's own features, taken from what is written to the database (iris-ng 2026-12-14).

War rooms and what is in them, decisions, alert clusters, vulnerabilities and findings, case files and asset flags have
no module hook. They are read off the session instead, the way `business/war_room_activity.py` writes a room's activity
log, so no route has to remember to say it. (A bulk `Query.update()` / `.delete()` does not pass here: deleting a whole
war room says so itself, `room_deleted()`, and deleting a case sends one event for the case, not one for every file in
it.)

A change is an event once it is saved, not before:

    before_flush            what is about to be written is noted; what is about to be deleted is described
    after_flush             the notes get the ids the flush assigned
    after_commit            the outermost commit only - it also fires for a savepoint
    after_transaction_end   the connection is back in the pool: the events are described and stored, on a session and a
                            connection of their own

A rollback drops the notes, a savepoint's rollback those made inside it. Nothing here raises into the change itself.
"""

from sqlalchemy import event
from sqlalchemy.orm import Session

from app import app
from app import db
from app.business import war_room_activity as wa
from app.iris_engine.webhooks import emit
from app.iris_engine.webhooks import objects
from app.iris_engine.webhooks import payload as pl
from app.models import webhook_vocab as wv
from app.models.alerts import AlertCluster
from app.models.alerts import AlertClusterComment
from app.models.alerts import AlertClusterMember
from app.models.models import AiSuggestion
from app.models.models import AiWorkflowRun
from app.models.models import CaseAssetFlagChange
from app.models.models import DataStoreFile
from app.models.models import Vulnerability
from app.models.models import VulnerabilityFinding
from app.models.models import VulnerabilityFindingChange
from app.models.models import WarRoomDecision
from app.models.models import WarRoomDecisionEvent
from app.models.models import WarRoomMessage

log = app.logger

_NOTED = 'iris_wh_noted'            # in this flush, ids not known yet
_WAITING = 'iris_wh_waiting'        # flushed, not committed
_SAVED = 'iris_wh_saved'            # committed, not sent
_WANTED = 'iris_wh_wanted'          # the events somebody listens to, read at most once a transaction


class Note:
    """One thing that happened. `ref` is the object's row or its id; `about` its description where the row is being
    deleted; `item` = (type, row or id) of what a war-room line is about, `gone` the same described."""
    __slots__ = ('event', 'object_type', 'ref', 'extra', 'about', 'item', 'gone', 'text', 'case_id', 'comment_id',
                 'alert_id', 'actor', 'within')

    def __init__(self, event_name, object_type, ref, extra=None, item=None, text=None, case_id=None, comment_id=None,
                 alert_id=None, actor=None):
        self.event, self.object_type, self.ref, self.extra = event_name, object_type, ref, extra or {}
        self.item, self.text, self.case_id = item, text, case_id
        self.comment_id, self.alert_id, self.actor = comment_id, alert_id, actor
        self.about = self.gone = None
        self.within = ()


def _pk(value):
    """The id of a row (or the id itself)."""
    if value is None or isinstance(value, int):
        return value
    return value.__mapper__.primary_key_from_instance(value)[0]


# ------------------------------------------------------------------------------ what counts as a change
# Each handler(obj, op, changed) returns the notes; `changed` = the columns an update changes.

_CLUSTER_FIELDS = {'title', 'status', 'severity_override_id', 'owner_id', 'summary', 'escalated_case_id'}
_FILE_FIELDS = {'file_original_name', 'file_description', 'file_tags', 'file_is_ioc', 'file_is_evidence',
                'file_sha256', 'file_size'}
_VULN_IGNORED = {'updated_at', 'updated_by_id', 'created_at', 'created_by_id', 'enrichment', 'severity_auto'}


def _cluster(obj, op, changed):
    if op == 'insert':
        return [Note('alert_cluster.created', 'alert_cluster', obj)]
    changed = changed & _CLUSTER_FIELDS
    if op != 'update' or not changed:
        return []
    what = 'updated'
    if 'status' in changed and obj.status == 'escalated':
        what = 'escalated'
    elif 'status' in changed and obj.status in ('closed', 'dismissed'):
        what = 'closed'
    return [Note('alert_cluster.' + what, 'alert_cluster', obj, {'changed': sorted(changed)})]


def _cluster_member(obj, op, changed):
    if op == 'update':
        return []
    return [Note('alert_cluster.alert_added' if op == 'insert' else 'alert_cluster.alert_removed', 'alert_cluster',
                 obj.cluster_id, alert_id=obj.alert_id)]


def _cluster_comment(obj, op, changed):
    return [Note('alert_cluster.commented', 'alert_cluster', obj.cluster_id, comment_id=obj)] if op == 'insert' else []


def _file(obj, op, changed):
    if op != 'update':
        return [Note('case_file.created' if op == 'insert' else 'case_file.deleted', 'case_file', obj)]
    out = []
    if 'file_parent_id' in changed:
        out.append(Note('case_file.moved', 'case_file', obj))
    if changed & _FILE_FIELDS:
        out.append(Note('case_file.updated', 'case_file', obj, {'changed': sorted(changed & _FILE_FIELDS)}))
    return out


def _flag(obj, op, changed):
    if op != 'insert':
        return []
    return [Note('asset.flag_cleared' if obj.action == 'cleared' else 'asset.flag_set', 'asset', obj.asset_id,
                 {'flag': {'id': obj.flag_id, 'name': obj.flag_name, 'action': obj.action, 'reason': obj.reason,
                           'decision_ref': obj.decision_ref}})]


def _vulnerability(obj, op, changed):
    if op != 'update':
        return [Note('vulnerability.created' if op == 'insert' else 'vulnerability.deleted', 'vulnerability', obj)]
    changed = changed - _VULN_IGNORED
    return [Note('vulnerability.updated', 'vulnerability', obj, {'changed': sorted(changed)})] if changed else []


def _finding(obj, op, changed):
    return [Note('vulnerability_finding.deleted', 'vulnerability_finding', obj)] if op == 'delete' else []


def _finding_change(obj, op, changed):
    """A finding's own history says what changed; its first line is the finding being recorded."""
    if op != 'insert':
        return []
    if obj.field == 'created':
        return [Note('vulnerability_finding.created', 'vulnerability_finding', obj.finding_id)]
    return [Note('vulnerability_finding.updated', 'vulnerability_finding', obj.finding_id,
                 {'changed': [obj.field],
                  'changes': [{'field': obj.field, 'old': obj.old_value, 'new': obj.new_value}]})]


def _message(obj, op, changed):
    """A room's chat. Pinning is one of the activity log's lines, which come in through `room_lines()`."""
    if op == 'insert':
        what = 'message_posted'
    elif op == 'update' and 'deleted_at' in changed and obj.deleted_at is not None:
        what = 'message_deleted'
    elif op == 'update' and 'content' in changed and obj.deleted_at is None:
        what = 'message_edited'
    else:
        return []
    return [Note('war_room.' + what, 'war_room', obj.room_id, item=('message', obj))]


# `status_set` is left out: `approved` or `rejected` follows it at once
_DECISION_ACTIONS = {
    'proposed': 'proposed', 'promoted': 'proposed', 'edited': 'edited', 'vote_approved': 'voted',
    'vote_rejected': 'voted', 'approved': 'approved', 'rejected': 'rejected', 'implemented': 'implemented',
    'reopened': 'status_changed', 'superseded': 'status_changed',
}


def _decision_event(obj, op, changed):
    what = _DECISION_ACTIONS.get(obj.action) if op == 'insert' else None
    if what is None:
        return []
    extra = {}
    if what == 'voted':
        extra['vote'] = 'approved' if obj.action == 'vote_approved' else 'rejected'
    elif what == 'edited':
        extra['changed'] = [part.strip() for part in (obj.detail or '').split(',') if part.strip()]
    elif what == 'status_changed':
        extra['change'] = 'superseded %s' % obj.detail if obj.action == 'superseded' else 'no longer implemented'
    return [Note('war_room_decision.' + what, 'war_room_decision', obj.decision_id, extra)]


def _decision(obj, op, changed):
    return [Note('war_room_decision.deleted', 'war_room_decision', obj)] if op == 'delete' else []


def _suggestion(obj, op, changed):
    """A suggestion or question an AI workflow made (never a test run's), and a question answered. Accepting and
    dismissing claim the row with one UPDATE the listener does not see: `suggestion_decided()` notes those."""
    if op == 'insert':
        return [Note('ai_suggestion.created', 'ai_suggestion', obj)] if obj.status == 'open' else []
    if op == 'update' and 'status' in changed and obj.kind == 'question' and obj.status == 'accepted':
        return [Note('ai_suggestion.answered', 'ai_suggestion', obj)]
    return []


def _workflow_run(obj, op, changed):
    if op == 'update' and 'status' in changed and obj.status == 'failed' and not obj.is_test:
        return [Note('ai_workflow_run.failed', 'ai_workflow_run', obj)]
    return []


HANDLERS = {
    AlertCluster: _cluster,
    AlertClusterMember: _cluster_member,
    AlertClusterComment: _cluster_comment,
    DataStoreFile: _file,
    CaseAssetFlagChange: _flag,
    Vulnerability: _vulnerability,
    VulnerabilityFinding: _finding,
    VulnerabilityFindingChange: _finding_change,
    WarRoomMessage: _message,
    WarRoomDecisionEvent: _decision_event,
    WarRoomDecision: _decision,
    AiSuggestion: _suggestion,
    AiWorkflowRun: _workflow_run,
}


# ------------------------------------------------------------------------------ collecting

def _wanted(session):
    """The events somebody listens to: asked only where something is deleted, to describe it while it is there. On the
    change's own connection: a second one, held by every thread at once, could empty the pool."""
    if _WANTED not in session.info:
        session.info[_WANTED] = emit.wanted_events(session.connection())
    return session.info[_WANTED]


def _savepoints(session):
    out, t = [], session.get_nested_transaction()
    while t is not None:
        if t.nested:
            out.append(t)
        t = t.parent
    return tuple(out)


def _wait(session, notes):
    within = _savepoints(session)
    for note in notes:
        note.within = within
    session.info.setdefault(_WAITING, []).extend(notes)


def _before_flush(session, flush_context, instances):
    try:
        notes = []
        for op, objs in (('insert', session.new), ('update', session.dirty), ('delete', session.deleted)):
            for obj in objs:
                handler = HANDLERS.get(type(obj))
                if handler is None:
                    continue
                changed = wa._changed(obj) if op == 'update' else set()
                for note in handler(obj, op, changed):
                    if note.event.endswith('.deleted'):
                        if note.event not in _wanted(session):
                            continue
                        with session.no_autoflush:
                            note.about = objects.describe(session, note.object_type, obj)
                    notes.append(note)
        if notes:
            actor = wa.current_actor()
            for note in notes:
                note.actor = actor
            session.info[_NOTED] = session.info.get(_NOTED, []) + notes
    except Exception:  # noqa: BLE001 - a webhook never stops the change it would report
        log.exception('webhooks: a change could not be noted')


def _after_flush(session, flush_context):
    notes = session.info.pop(_NOTED, None)
    if not notes:
        return
    try:
        for note in notes:
            note.ref, note.comment_id = _pk(note.ref), _pk(note.comment_id)
            if note.item is not None:
                note.item = (note.item[0], _pk(note.item[1]))
        _wait(session, notes)
    except Exception:  # noqa: BLE001
        log.exception('webhooks: a change could not be noted')


def room_lines(session, lines):
    """The war rooms' activity lines of one flush, from `war_room_activity._after_flush`."""
    try:
        notes = []
        for line in lines:
            name = wv.ROOM_EVENT_OF_LINE.get(line.activity_type)
            room_id = wa._id(line.room)
            if name is None or room_id is None:
                continue
            row = None if line.ref is None or isinstance(line.ref, int) else line.ref
            note = Note(name, 'war_room', room_id, item=(line.ref_type, _pk(line.ref)), text=line.body,
                        case_id=line.ref_case_id, actor=line.actor)
            if row is not None and row in session.deleted and name in _wanted(session):
                with session.no_autoflush:
                    note.gone = objects.room_item(session, line.ref_type, row, room_id)
            notes.append(note)
        if notes:
            _wait(session, notes)
    except Exception:  # noqa: BLE001
        log.exception("webhooks: a war room's activity could not be noted")


def room_deleted(room):
    """Called by `war_rooms.delete_room()`, whose bulk delete passes no listener, before it deletes."""
    try:
        session = db.session()
        if 'war_room.deleted' not in _wanted(session):
            return
        note = Note('war_room.deleted', 'war_room', room.id, actor=wa.current_actor())
        with session.no_autoflush:
            note.about = objects.describe(session, 'war_room', room)
        _wait(session, [note])
    except Exception:  # noqa: BLE001
        log.exception('webhooks: the deletion of a war room could not be noted')


def suggestion_decided(suggestion, accepted):
    """Called by `ai_suggestions.accept()` / `dismiss()` before the commit that ends the decision: sent with it, or
    not at all when it is rolled back."""
    try:
        note = Note('ai_suggestion.accepted' if accepted else 'ai_suggestion.dismissed', 'ai_suggestion',
                    suggestion.id, actor=wa.current_actor())
        _wait(db.session(), [note])
    except Exception:  # noqa: BLE001
        log.exception('webhooks: a decided AI suggestion could not be noted')


def _after_commit(session):
    if session.in_nested_transaction():
        return                                              # a savepoint was released, nothing is saved yet
    waiting = session.info.pop(_WAITING, None)
    if waiting:
        session.info[_SAVED] = waiting


def _after_soft_rollback(session, previous_transaction):
    session.info.pop(_NOTED, None)
    waiting = session.info.get(_WAITING)
    if not waiting:
        return
    if previous_transaction.nested:
        session.info[_WAITING] = [n for n in waiting if previous_transaction not in n.within]


def _after_transaction_end(session, transaction):
    if transaction.parent is not None:
        return
    info = session.info
    saved = info.pop(_SAVED, None)
    for key in (_NOTED, _WAITING, _WANTED):                 # rolled back, or closed without a commit
        info.pop(key, None)
    if saved:
        send(saved)


# ------------------------------------------------------------------------------ after the commit

def settle(notes):
    """What one commit comes down to: a new object is one event, not `created` and the changes that finished it; a
    change written in two steps is one change; what was made and deleted at once never was."""
    def has(*names):
        return {(n.object_type, n.ref) for n in notes if n.event in names}

    made = has('alert_cluster.created', 'case_file.created', 'vulnerability.created', 'vulnerability_finding.created')
    gone = has('case_file.deleted', 'vulnerability.deleted', 'vulnerability_finding.deleted',
               'war_room_decision.deleted')
    ended = has('alert_cluster.escalated', 'alert_cluster.closed')
    out, seen = [], {}
    for n in notes:
        key = (n.object_type, n.ref)
        what = n.event.split('.', 1)[1]
        if key in gone and (key in made or what != 'deleted'):
            continue
        if key in made and what in ('updated', 'moved', 'alert_added'):
            continue
        if key in ended and what == 'updated':
            continue
        same = (n.event, key, n.item, n.text, n.alert_id, n.comment_id, str(n.extra.get('flag')))
        first = seen.get(same)
        if first is None:
            seen[same] = n
            out.append(n)
            continue
        for name, value in n.extra.items():                 # `changed` and `changes` of the second step
            if isinstance(value, list):
                known = first.extra.setdefault(name, [])
                known.extend(v for v in value if v not in known)
    return out


def payload_of(session, note, instance_url, who=None, test=False):
    """The payload of a note. `who` = the actor, where it is not the note's (a preview, a test)."""
    about = note.about or objects.describe(session, note.object_type, note.ref)
    about = dict(about, data=dict(about['data']))
    war_room = about.pop('war_room', None)
    who = who or objects.actor(session, *(note.actor or (None, None)))
    entry = wv.EVENT_BY_NAME[note.event]
    phrase, summary, comment = entry.phrase, None, None
    about['data'].update(note.extra)
    if note.event.endswith('.deleted'):
        about['path'] = None
    if note.alert_id is not None:
        about['data']['alert'] = objects.alert_of_cluster(session, note.alert_id)
    if note.comment_id is not None:
        comment = objects.cluster_comment(session, note.comment_id)
    if note.item is not None:
        item_type, item_id = note.item
        item = note.gone if note.gone is not None else objects.room_item(session, item_type, item_id, note.ref)
        about['data'].update(item_type=item_type, item=item)
        about['path'] = objects.room_path(note.ref, item_type, item_id, gone=note.gone is not None)
        if item_type == 'message' and item and item.get('content'):
            phrase = '%s: %s' % (phrase, pl.clip(item['content'], 300)) if phrase else None
    if note.text is not None:
        about['data']['text'] = note.text
        summary = '%s (war room %s, by %s)' % (pl.clip(note.text, 300), about['object_name'] or '#%s' % note.ref,
                                               who['name'])
    if note.case_id is not None:
        about['case'], about['customer'] = pl.case_and_customer(note.case_id, session)
    if note.extra.get('change'):
        phrase = '%s: %s' % (phrase, note.extra['change'])
    return pl.assemble(note.event, about, who, instance_url, phrase=phrase, summary=summary, comment=comment,
                       war_room=war_room, test=test)


def send(notes):
    """Describe and store what was saved. Never raises."""
    try:
        with db.engine.connect() as conn:
            wanted = emit.wanted_events(conn)
            notes = [n for n in settle(notes) if n.event in wanted] if wanted else []
            if not notes:
                return 0
            names = {n.event for n in notes}
            listening = {name: emit.subscribers_of(name, conn) for name in names}
            flows = {name: emit.workflows_of(name, conn) for name in names}
            instance_url = emit.instance_url_of(conn)
        batches, flow_batches = [], []
        with Session(bind=db.engine) as session:
            for note in notes:
                subscribers, workflows = listening[note.event], flows[note.event]
                if not subscribers and not workflows:
                    continue
                try:
                    payload = payload_of(session, note, instance_url)
                except Exception:  # noqa: BLE001 - what cannot be described still happened
                    log.exception(f'webhooks: the object of {note.event} could not be described')
                    session.rollback()
                    about = {'object_id': note.ref, 'object_name': None, 'case': None, 'customer': None,
                             'severity': None, 'tlp': None, 'data': {}, 'path': None}
                    payload = pl.assemble(note.event, about, pl.NOBODY, instance_url)
                if subscribers:
                    batches.append((subscribers, [payload]))
                if workflows:
                    flow_batches.append((workflows, [payload]))
        written = emit.store_all(batches) if batches else 0
        emit.hand_to_workflows(flow_batches)
        return written
    except Exception:  # noqa: BLE001
        log.exception('webhooks: saved changes were not sent to any webhook')
        return 0


def install():
    """Attach the listener once a process (imported by the webhooks' REST blueprint, in the app and the workers)."""
    if event.contains(Session, 'before_flush', _before_flush):
        return
    event.listen(Session, 'before_flush', _before_flush)
    event.listen(Session, 'after_flush', _after_flush)
    event.listen(Session, 'after_commit', _after_commit)
    event.listen(Session, 'after_soft_rollback', _after_soft_rollback)
    event.listen(Session, 'after_transaction_end', _after_transaction_end)
    wa.SINKS.append(room_lines)


install()
