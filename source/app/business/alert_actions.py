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

"""What the alert routes do once a request is read (iris-ng 2026-12-16): updating an alert, escalating it to a new
case, merging it into a case, commenting on it. Moved here from `blueprints/rest/alerts_routes.py` unchanged, so an
accepted AI suggestion does exactly what the routes do, as the person who accepts it.

Each function works as `current_user`, in that person's request, and commits. A refusal raises AlertActionError with
the routes' own message and status; anything else raised is what the routes answer as a 400 with its text.
"""

from datetime import datetime

from flask_login import current_user

from app import db
from app.business.alerts_ingest import NESTED_FIELDS_MESSAGE
from app.business.alerts_ingest import nested_alert_fields
from app.business.cases import apply_creation_tags
from app.datamgmt.alerts.alerts_db import create_case_from_alert
from app.datamgmt.alerts.alerts_db import merge_alert_in_case
from app.datamgmt.manage.manage_access_control_db import check_ua_case_client
from app.datamgmt.manage.manage_access_control_db import user_has_client_access
from app.datamgmt.manage.manage_case_templates_db import get_case_template_by_id
from app.iris_engine.access_control.utils import ac_fast_check_user_has_case_access
from app.iris_engine.access_control.utils import ac_set_new_case_access
from app.iris_engine.module_handler.module_handler import call_modules_hook
from app.iris_engine.utils.tracker import track_activity
from app.models.alerts import AlertStatus
from app.models.authorization import CaseAccessLevel
from app.models.models import Client
from app.schema.marshables import AlertSchema
from app.schema.marshables import CommentSchema
from app.util import add_obj_history_entry


class AlertActionError(Exception):
    """A refusal, answered with `message` and `status`."""

    def __init__(self, message, status=400, data=None):
        super().__init__(message)
        self.message, self.status, self.data = message, status, data


# iris-ng (backlog #51, 2026-11-24): what an alert update may change. AlertSchema loads every relationship
# (include_relationships), so a nested object in an update body created its row - a customer, a severity, an alert
# status, IOCs, assets - and alert_customer_id moved the alert into any customer: the update routes checked only
# the alert's current customer. The pages send id and text columns only.

def update_refusal(data, alert_id=None):
    """None when `data` may be applied to an alert the caller may already update, else (message, status): no
    relationship (a nested object or a list of them), no other alert id, and a customer only one the caller can
    access. `alert_id`: the URL's id (a single update); None for a batch, whose updates never carry one."""
    if not isinstance(data, dict):
        return 'An object of alert fields is expected', 400
    nested = nested_alert_fields(data)
    if nested:
        return NESTED_FIELDS_MESSAGE % ', '.join(nested), 400
    if 'alert_id' in data and (alert_id is None or str(data.get('alert_id')) != str(alert_id)):
        return 'An alert update cannot change the alert id', 400
    if 'alert_customer_id' in data:
        try:
            target = int(data.get('alert_customer_id'))
        except (TypeError, ValueError):
            return 'alert_customer_id: a customer id is expected', 400
        if Client.query.filter(Client.client_id == target).first() is None:
            return f'Customer #{target} not found', 400
        if not user_has_client_access(current_user.id, target):
            return 'User not entitled to update alerts for the client', 403
    return None


def update_alert(alert, data):
    """Apply an update the caller may make (`update_refusal` passed, the alert's customer is the caller's): the
    changes into the activity line and the alert's history, the hooks, the assignment notification. An unowned
    alert becomes the caller's. Returns the alert."""
    alert_id = alert.alert_id
    alert_schema = AlertSchema()

    do_resolution_hook = False
    do_status_hook = False

    activity_data = []
    for key, value in data.items():
        old_value = getattr(alert, key, None)

        if type(old_value) is int:
            old_value = str(old_value)

        if type(value) is int:
            value = str(value)

        if old_value != value:
            if key == "alert_resolution_status_id":
                do_resolution_hook = True
            if key == 'alert_status_id':
                do_status_hook = True

            if key not in ["alert_content", "alert_note"]:
                activity_data.append(f"\"{key}\" from \"{old_value}\" to \"{value}\"")
            else:
                activity_data.append(f"\"{key}\"")

    # Phase 5: capture the pre-update owner for the assignment notification.
    previous_owner_id = alert.alert_owner_id

    # Deserialize the JSON data into an Alert object
    updated_alert = alert_schema.load(data, instance=alert, partial=True)
    if data.get('alert_owner_id') is None and updated_alert.alert_owner_id is None:
        updated_alert.alert_owner_id = current_user.id

    if data.get('alert_owner_id') == "-1" or data.get('alert_owner_id') == -1:
        updated_alert.alert_owner_id = None

    # Save the changes
    db.session.commit()

    updated_alert = call_modules_hook('on_postload_alert_update', data=updated_alert)

    if do_resolution_hook:
        updated_alert = call_modules_hook('on_postload_alert_resolution_update', data=updated_alert)

    if do_status_hook:
        updated_alert = call_modules_hook('on_postload_alert_status_update', data=updated_alert)

    if activity_data:
        activity_data_as_string = ','.join(activity_data)
        track_activity(f'updated alert #{alert_id}: {activity_data_as_string}', ctx_less=True)
        add_obj_history_entry(updated_alert, f'updated alert: {activity_data_as_string}')
    else:
        track_activity(f'updated alert #{alert_id}', ctx_less=True)
        add_obj_history_entry(updated_alert, 'updated alert')

    db.session.commit()

    # Phase 5: assignment notification - post-commit, fail-soft by contract.
    if updated_alert.alert_owner_id and updated_alert.alert_owner_id != previous_owner_id:
        from app.business.notifications import notify
        notify('alert_assigned', [updated_alert.alert_owner_id],
               f'Alert #{alert_id} "{updated_alert.alert_title}" assigned to you',
               object_type='alert', object_id=alert_id,
               url=f'/alerts?alert_ids={alert_id}',
               actor_id=current_user.id)

    return updated_alert


def escalation_inputs(data):
    """An escalation's optional inputs, read before anything is written: (iocs_import_list, assets_import_list,
    case_tags). Since IRIS-NG-v2.44.3 an absent one reads as empty (a missing case_tags raised None.split(',') and
    a missing list `for x in None` after the alert was saved and the case made); case_tags may be a list."""
    case_tags = data.get('case_tags')
    if isinstance(case_tags, list):
        case_tags = ','.join(str(t) for t in case_tags if t)
    return data.get('iocs_import_list') or [], data.get('assets_import_list') or [], case_tags or ''


def escalation_request(data):
    """What an escalation request asks for, read from its body before anything is checked or written."""
    iocs_import_list, assets_import_list, case_tags = escalation_inputs(data)
    return {'iocs_import_list': iocs_import_list, 'assets_import_list': assets_import_list, 'case_tags': case_tags,
            'note': data.get('note'), 'import_as_event': data.get('import_as_event'),
            'case_title': data.get('case_title'), 'case_template_id': data.get('case_template_id', None)}


def unknown_case_template(case_template_id) -> bool:
    """True when the request names a case template that does not exist (none named: False). Checked before any
    write: an unknown one made the case, then answered 'Failed to create case from alert' (IRIS-NG-v2.44.3)."""
    if case_template_id is None or case_template_id == 0 or case_template_id == '':
        return False
    try:
        return get_case_template_by_id(int(case_template_id)) is None
    except (TypeError, ValueError):
        return True


def escalate_alert(alert, asked):
    """Escalate the alert to a new case (`asked` from `escalation_request`). Returns the case."""
    # Check if the user has access to the client
    if not user_has_client_access(current_user.id, alert.alert_customer_id):
        raise AlertActionError('User not entitled to escalate alerts for the client', status=403)

    if unknown_case_template(asked['case_template_id']):
        raise AlertActionError('Invalid case template ID')

    # Create a new case from the alert
    case = create_case_from_alert(alert, iocs_list=asked['iocs_import_list'],
                                  assets_list=asked['assets_import_list'], note=asked['note'],
                                  import_as_event=asked['import_as_event'], case_tags=asked['case_tags'],
                                  case_title=asked['case_title'], template_id=asked['case_template_id'])

    if not case:
        raise AlertActionError('Failed to create case from alert')

    ac_set_new_case_access(None, case.case_id, case.client_id)

    # The alert is Escalated once its case exists (IRIS-NG-v2.44.3: it was saved first, so a failure in
    # between left an Escalated alert with no case).
    alert.alert_status_id = AlertStatus.query.filter_by(status_name='Escalated').first().status_id
    db.session.commit()

    apply_creation_tags(case)

    case = call_modules_hook('on_postload_case_create', data=case)

    add_obj_history_entry(case, 'created')
    track_activity("new case {case_name} created from alert".format(case_name=case.name),
                   ctx_less=True)

    add_obj_history_entry(alert, f"Alert escalated to case #{case.case_id}")

    # Phase 5: escalation notification to the alert owner - fail-soft.
    from app.business.notifications import notify
    notify('alert_escalated', [alert.alert_owner_id],
           f'Alert #{alert.alert_id} "{alert.alert_title}" escalated to case #{case.case_id}',
           object_type='alert', object_id=alert.alert_id, case_id=case.case_id,
           url=f'/case?cid={case.case_id}',
           actor_id=current_user.id)

    call_modules_hook('on_postload_alert_escalate', data=alert)
    return case


def merge_alert(alert, case, data):
    """Merge the alert into an existing case (`data`: the merge request's body). Returns the case."""
    alert_id = alert.alert_id
    target_case_id = data.get('target_case_id')
    iocs_import_list = data.get('iocs_import_list')
    assets_import_list = data.get('assets_import_list')
    note = data.get('note')
    import_as_event = data.get('import_as_event')
    case_tags = data.get('case_tags')

    # Check if the user has access to the client
    if not user_has_client_access(current_user.id, alert.alert_customer_id):
        raise AlertActionError('User not entitled to merge alerts for the client', status=403)

    # Check if the user has access to the case
    if not check_ua_case_client(current_user.id, target_case_id):
        raise AlertActionError('User not entitled to merge alerts for the case', status=403)

    # iris-ng 2026-12-16: the customer check above passes a user denied this case; merging writes into the case,
    # so it needs full access to it
    if not ac_fast_check_user_has_case_access(current_user.id, case.case_id, [CaseAccessLevel.full_access]):
        raise AlertActionError('User not entitled to merge alerts for the case', status=403)

    # Merge the alert into a case
    alert.alert_status_id = AlertStatus.query.filter_by(status_name='Merged').first().status_id
    db.session.commit()

    # Merge alert in the case
    merge_alert_in_case(alert, case,
                        iocs_list=iocs_import_list, assets_list=assets_import_list, note=note,
                        import_as_event=import_as_event, case_tags=case_tags)

    alert = call_modules_hook('on_postload_alert_merge', data=alert, caseid=target_case_id)

    track_activity(f"merge alert #{alert_id} into existing case #{target_case_id}", caseid=target_case_id)
    add_obj_history_entry(alert, f"Alert merged into existing case #{target_case_id}")
    return case


def add_comment(alert, body):
    """Comment on the alert as the caller (whose access to its customer was checked). Returns (comment, its dump).
    A body the comment schema refuses raises its ValidationError."""
    comment_schema = CommentSchema()

    comment = comment_schema.load(body)
    comment.comment_alert_id = alert.alert_id
    comment.comment_user_id = current_user.id
    comment.comment_date = datetime.now()
    comment.comment_update_date = datetime.now()
    db.session.add(comment)
    db.session.commit()

    add_obj_history_entry(alert, 'commented')

    db.session.commit()

    hook_data = {
        "comment": comment_schema.dump(comment),
        "alert": AlertSchema().dump(alert)
    }
    call_modules_hook('on_postload_alert_commented', data=hook_data)

    # Phase 5: @login mentions notify - fail-soft, ACL-bounded to users
    # with access to the alert's client.
    from app.business.notifications import client_access_filter, notify_mentions, scan_mentions
    mentioned = client_access_filter(scan_mentions(comment.comment_text),
                                     alert.alert_customer_id)
    notify_mentions(comment.comment_text,
                    f'{current_user.name} mentioned you on alert #{alert.alert_id} "{alert.alert_title}"',
                    body=(comment.comment_text or '')[:280],
                    object_type='alert', object_id=alert.alert_id,
                    url=f'/alerts?alert_ids={alert.alert_id}',
                    actor_id=current_user.id,
                    allowed_user_ids=mentioned)

    track_activity(f"alert \"{alert.alert_id}\" commented", ctx_less=True)
    return comment, comment_schema.dump(comment)
