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

"""What an accepted AI suggestion does, action by action (iris-ng 2026-12-16).

Each action runs in the request of the person who accepts it, as `current_user`, through the function IRIS's own page
or route uses for the same change - so module hooks, webhooks, activity lines, history and notifications follow, and
the same access is needed: full access to the case for a change to it (and *standard user* for the case's own fields),
*Alerts write* and the alert's customer for a change to an alert, full access to the target case to merge into it, a
responder's or lead's role in the war room to attach the case. A model's words cannot get past any of it.

`run_action()` returns (object, message) or raises ActionRefused with what to tell the analyst; anything else raised
is a failure of the action. The caller rolls back after either.
"""

from flask_login import current_user
from sqlalchemy import func

from app import db
from app.business.errors import BusinessProcessingError
from app.iris_engine.ai_workflows import suggest as sg
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.access_control.utils import ac_fast_check_current_user_has_case_access
from app.iris_engine.access_control.utils import ac_fast_check_user_has_case_access
from app.models import ai_workflow_vocab as aw
from app.models.authorization import CaseAccessLevel
from app.models.authorization import Permissions


class ActionRefused(Exception):
    """The action may not run or did not: `message` says why, to the analyst."""

    def __init__(self, message):
        super().__init__(message)
        self.message = message


def _is_admin():
    return ac_current_user_has_permission(Permissions.server_administrator)


def _full(case_id):
    if not ac_fast_check_current_user_has_case_access(case_id, [CaseAccessLevel.full_access]):
        raise ActionRefused('You need full access to case #%d.' % case_id)


def _standard():
    if not ac_current_user_has_permission(Permissions.standard_user):
        raise ActionRefused('Changing a case needs the Standard user permission.')


def _name_id(kind, value):
    try:
        return sg.resolve_name(kind, value)[0]
    except sg.ArgError as e:
        raise ActionRefused(str(e)) from e


def _active_user(user_id):
    from app.models.authorization import User
    user = db.session.get(User, user_id)
    if user is None or not user.active:
        raise ActionRefused('There is no active user #%d.' % user_id)
    return user


def _who(value, owner_id, what):
    """A `user` argument as a user id: `owner` = the case's or alert's owner, `accepter` = who accepts."""
    if value == 'accepter':
        return current_user.id
    if value == 'owner':
        if owner_id is None:
            raise ActionRefused('The %s has no owner.' % what)
        return owner_id
    return value


def _case(case_id):
    from app.models.cases import Cases
    case = db.session.get(Cases, case_id)
    if case is None:
        raise ActionRefused('There is no case #%d.' % case_id)
    return case


# ------------------------------------------------------------------------------ on a case

def _create_task(case, args):
    from app.business.task_suggestions import _todo_status_id
    from app.business.tasks import tasks_create
    from app.iris_engine.ai.task_suggester import assignable_users
    _full(case.case_id)
    assignee = None
    if args.get('assignee') is not None:
        assignee = _who(args['assignee'], case.owner_id, 'case')
        if assignee not in {u['user_id'] for u in assignable_users(case.case_id)}:
            raise ActionRefused('User #%d cannot work this case (no full access, or not active).' % assignee)
    _msg, task = tasks_create(case.case_id, {
        'task_title': args['title'], 'task_description': args.get('description') or '',
        'task_status_id': _todo_status_id(), 'task_tags': aw.TASK_TAG,
        'task_assignees_id': [assignee] if assignee is not None else []})
    return {'type': 'task', 'id': task.id}, 'Task "%s" added' % task.task_title


def _add_case_tags(case, args):
    from app.business.cases import cases_update
    _full(case.case_id)
    _standard()
    existing = [t.tag_title for t in (case.tags or []) if t.tag_title]
    known = {t.lower() for t in existing}
    new = [t for t in args['tags'] if t.lower() not in known]
    if not new:
        return None, 'The case has these tags already'
    cases_update(case.case_id, {'case_tags': ','.join(existing + new)})
    return None, 'Tags added: %s' % ', '.join(new)


def _note_folder(case_id, name):
    from app.models.models import NoteDirectory
    folder = NoteDirectory.query.filter(NoteDirectory.case_id == case_id, NoteDirectory.parent_id.is_(None),
                                        func.lower(NoteDirectory.name) == name.lower()) \
        .order_by(NoteDirectory.id).first()
    if folder is None:
        folder = NoteDirectory(name=name, case_id=case_id, parent_id=None)
        db.session.add(folder)
        db.session.flush()
    return folder


def _add_note(case, args):
    from app.business.notes import notes_create
    _full(case.case_id)
    folder = _note_folder(case.case_id, args.get('folder') or aw.NOTE_FOLDER_DEFAULT)
    note = notes_create({'note_title': args['title'], 'note_content': args.get('content') or '',
                         'directory_id': folder.id}, case.case_id)
    return {'type': 'note', 'id': note.note_id}, 'Note "%s" added' % note.note_title


def _add_ioc(case, args):
    from app.business.iocs import iocs_create
    from app.datamgmt.case.case_iocs_db import find_existing_ioc
    _full(case.case_id)
    type_id = _name_id('ioc_type', args['type'])
    tlp_id = _name_id('tlp', args.get('tlp') or 'amber')
    found = find_existing_ioc(case.case_id, type_id, args['value'])
    if found is not None:
        return {'type': 'ioc', 'id': found.ioc_id}, 'The case holds this IOC already'
    ioc, _msg = iocs_create({'ioc_value': args['value'], 'ioc_type_id': type_id, 'ioc_tlp_id': tlp_id,
                             'ioc_description': args.get('description') or '',
                             'ioc_tags': ','.join(args.get('tags') or [])}, case.case_id)
    return {'type': 'ioc', 'id': ioc.ioc_id}, 'IOC "%s" added' % ioc.ioc_value


def _add_asset(case, args):
    from app.business.assets import assets_create
    from app.datamgmt.case.case_assets_db import get_unspecified_analysis_status_id
    from app.models.models import CaseAssets
    _full(case.case_id)
    type_id = _name_id('asset_type', args['type'])
    found = CaseAssets.query.filter(CaseAssets.case_id == case.case_id,
                                    func.lower(CaseAssets.asset_name) == args['name'].lower(),
                                    CaseAssets.asset_type_id == type_id).order_by(CaseAssets.asset_id).first()
    if found is not None:
        return {'type': 'asset', 'id': found.asset_id}, 'The case holds this asset already'
    _msg, asset = assets_create(case.case_id, {
        'asset_name': args['name'], 'asset_type_id': type_id, 'asset_description': args.get('description') or '',
        'asset_ip': args.get('ip') or '', 'asset_domain': args.get('domain') or '',
        'asset_tags': ','.join(args.get('tags') or []), 'asset_compromise_status_id': 0,
        'analysis_status_id': get_unspecified_analysis_status_id()})
    return {'type': 'asset', 'id': asset.asset_id}, 'Asset "%s" added' % asset.asset_name


def _update_case(case, args):
    from app.business.cases import cases_update
    from app.datamgmt.manage.manage_case_state_db import get_case_state_by_name
    _full(case.case_id)
    _standard()
    body, said = {}, []
    if args.get('owner') is not None:
        owner = _who(args['owner'], case.owner_id, 'case')
        user = _active_user(owner)
        if not ac_fast_check_user_has_case_access(owner, case.case_id, [CaseAccessLevel.full_access]):
            raise ActionRefused('%s has no full access to the case.' % user.name)
        body['owner_id'] = owner
        said.append('owner %s' % user.name)
    if args.get('state') is not None:
        state_id = _name_id('case_state', args['state'])
        closed = get_case_state_by_name('Closed')
        if closed is not None and state_id == closed.state_id and case.reviewer_id is None:
            raise ActionRefused('A case needs a reviewer before it is closed.')
        body['state_id'] = state_id
        said.append('state %s' % args['state'])
    if args.get('outcome') is not None:
        body['status_id'] = _name_id('outcome', args['outcome'])
        said.append('outcome %s' % args['outcome'])
    cases_update(case.case_id, body)
    return None, 'Case changed: %s' % ', '.join(said)


def _set_asset_flag(case, args):
    from app.business import asset_flags as fl
    from app.business.asset_flags import FlagError
    from app.iris_engine.utils.tracker import track_activity
    from app.models.models import AssetFlag
    from app.models.models import CaseAssets
    _full(case.case_id)
    asset = db.session.get(CaseAssets, args['asset'])
    if asset is None or asset.case_id != case.case_id:
        raise ActionRefused('The asset #%d is not one of this case.' % args['asset'])
    flag = db.session.get(AssetFlag, _name_id('asset_flag', args['flag']))
    try:
        row, action = fl.set_flag(case.case_id, asset, flag, {'reason': args.get('reason')}, current_user,
                                  _is_admin())
        db.session.commit()
    except FlagError as e:
        raise ActionRefused(e.message) from e
    if action:
        track_activity(fl.activity_text(flag, asset.asset_name, action, row.get('reason')), caseid=case.case_id)
        return {'type': 'asset', 'id': asset.asset_id}, 'Flag "%s" %s on "%s"' % (flag.name, action, asset.asset_name)
    return {'type': 'asset', 'id': asset.asset_id}, 'The asset carries this flag already'


def _attach_war_room(case, args):
    from app.business.war_room_ics import seed_ics_notes_soft
    from app.business.war_rooms import attach_case
    from app.business.war_rooms import effective_user_role
    from app.business.war_rooms import get_room
    from app.business.war_rooms import role_at_least
    if not ac_fast_check_current_user_has_case_access(case.case_id, [CaseAccessLevel.read_only,
                                                                     CaseAccessLevel.full_access]):
        raise ActionRefused('You cannot open case #%d.' % case.case_id)
    room = get_room(args['war_room'])
    if room is None:
        raise ActionRefused('There is no war room #%d.' % args['war_room'])
    role = effective_user_role(room.id, current_user.id)
    if role is None and _is_admin():
        role = 'lead'
    if not role_at_least(role, 'responder'):
        raise ActionRefused('Attaching a case to war room #%d needs a responder or a lead of the room.' % room.id)
    attach_case(room, case.case_id, current_user.id)
    ics = seed_ics_notes_soft(room, current_user.id)
    if ics.get('created'):
        from app.iris_engine.ai.ics_draft import enqueue_ics_draft_soft
        enqueue_ics_draft_soft(room, current_user.id)
    return {'type': 'war_room', 'id': room.id}, 'Attached to war room "%s"' % room.name


# ------------------------------------------------------------------------------ on an alert

def _alert_write(alert):
    from app.datamgmt.manage.manage_access_control_db import user_has_client_access
    if not ac_current_user_has_permission(Permissions.alerts_write):
        raise ActionRefused('Changing an alert needs the Alerts write permission.')
    if not user_has_client_access(current_user.id, alert.alert_customer_id):
        raise ActionRefused('User not entitled to update alerts for the client')


def _imports(alert, args):
    """What a merge or an escalation takes from the alert: every IOC and asset, and the timeline event, unless an
    argument says no (the escalation dialog's defaults)."""
    iocs = [str(i.ioc_uuid) for i in alert.iocs] if args.get('import_iocs', True) is not False else []
    assets = [str(a.asset_uuid) for a in alert.assets] if args.get('import_assets', True) is not False else []
    return iocs, assets, args.get('import_as_event', True) is not False


def _merge_alert(alert, args):
    from app.business import alert_actions
    from app.datamgmt.case.case_db import get_case
    _alert_write(alert)
    case = get_case(args['case'])
    if case is None:
        raise ActionRefused('There is no case #%d.' % args['case'])
    iocs, assets, as_event = _imports(alert, args)
    try:
        alert_actions.merge_alert(alert, case, {'target_case_id': case.case_id, 'iocs_import_list': iocs,
                                                'assets_import_list': assets, 'note': args.get('note'),
                                                'import_as_event': as_event, 'case_tags': None})
    except alert_actions.AlertActionError as e:
        raise ActionRefused(e.message) from e
    return {'type': 'case', 'id': case.case_id}, 'Merged into case #%d' % case.case_id


def _escalate_alert(alert, args):
    from app.business import alert_actions
    _alert_write(alert)
    iocs, assets, as_event = _imports(alert, args)
    asked = alert_actions.escalation_request({
        'iocs_import_list': iocs, 'assets_import_list': assets, 'case_tags': args.get('tags') or [],
        'note': args.get('note'), 'import_as_event': as_event, 'case_title': args.get('case_title')})
    try:
        case = alert_actions.escalate_alert(alert, asked)
    except alert_actions.AlertActionError as e:
        raise ActionRefused(e.message) from e
    return {'type': 'case', 'id': case.case_id}, 'Escalated to case #%d' % case.case_id


def _update_alert(alert, args):
    from app.business import alert_actions
    _alert_write(alert)
    data, said = {}, []
    if args.get('status') is not None:
        data['alert_status_id'] = _name_id('alert_status', args['status'])
        said.append('status %s' % args['status'])
    if args.get('severity') is not None:
        data['alert_severity_id'] = _name_id('severity', args['severity'])
        said.append('severity %s' % args['severity'])
    if args.get('owner') is not None:
        owner = _who(args['owner'], alert.alert_owner_id, 'alert')
        data['alert_owner_id'] = _active_user(owner).id
        said.append('owner #%d' % owner)
    if args.get('tags'):
        existing = [t.strip() for t in (alert.alert_tags or '').split(',') if t.strip()]
        known = {t.lower() for t in existing}
        new = [t for t in args['tags'] if t.lower() not in known]
        if new:
            data['alert_tags'] = ','.join(existing + new)
            said.append('tags %s' % ', '.join(new))
    if not data:
        return None, 'Nothing to change'
    refused = alert_actions.update_refusal(data, alert.alert_id)
    if refused is not None:
        raise ActionRefused(refused[0])
    alert_actions.update_alert(alert, data)
    return None, 'Alert changed: %s' % ', '.join(said)


def _comment_alert(alert, args):
    from marshmallow import ValidationError

    from app.business import alert_actions
    _alert_write(alert)
    try:
        comment, _dumped = alert_actions.add_comment(alert, {'comment_text': args['text']})
    except ValidationError as e:
        raise ActionRefused('The comment was refused: %s' % e.normalized_messages()) from e
    return {'type': 'comment', 'id': comment.comment_id}, 'Comment added'


_ON_CASE = {'create_task': _create_task, 'add_case_tags': _add_case_tags, 'add_note': _add_note,
            'add_ioc': _add_ioc, 'add_asset': _add_asset, 'update_case': _update_case,
            'set_asset_flag': _set_asset_flag, 'attach_war_room': _attach_war_room}
_ON_ALERT = {'merge_alert': _merge_alert, 'escalate_alert': _escalate_alert, 'update_alert': _update_alert,
             'comment_alert': _comment_alert}
EXECUTORS = dict(_ON_CASE, **_ON_ALERT)


def run_action(action_type, args, entity_type, entity_id):
    """Do one action on the case or alert, as the current user. Returns (object or None, message)."""
    if action_type in _ON_CASE:
        if entity_type != 'case':
            raise ActionRefused('This action works on a case.')
        return _ON_CASE[action_type](_case(entity_id), args)
    if action_type in _ON_ALERT:
        from app.models.alerts import Alert
        if entity_type != 'alert':
            raise ActionRefused('This action works on an alert.')
        alert = db.session.get(Alert, entity_id)
        if alert is None:
            raise ActionRefused('There is no alert #%d.' % entity_id)
        return _ON_ALERT[action_type](alert, args)
    raise ActionRefused('Unknown action.')


def failure_text(exc):
    """What the analyst reads about an action that raised."""
    if isinstance(exc, ActionRefused):
        return exc.message
    if isinstance(exc, BusinessProcessingError):
        data = exc.get_data()
        return exc.get_message() + (': %s' % data if isinstance(data, (dict, list)) and data else '')
    return 'The action failed (%s).' % exc.__class__.__name__
