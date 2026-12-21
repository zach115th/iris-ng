#  IRIS Source Code
#  Copyright (C) 2024 - DFIR-IRIS
#  contact@dfir-iris.org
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

from flask import Blueprint
from flask import request
from flask_login import current_user
import json
from sqlalchemy import desc

from app.datamgmt.manage.manage_access_control_db import user_has_client_access
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.module_handler.module_handler import call_modules_hook
from app.models.models import CeleryTaskMeta
from app.models.models import IrisHook
from app.models.models import IrisModule
from app.models.models import IrisModuleHook
from app.models.models import CaseAssets
from app.models.models import CaseReceivedFile
from app.models.models import CaseTasks
from app.models.cases import Cases
from app.models.cases import CasesEvent
from app.models.models import GlobalTasks
from app.models.models import Ioc
from app.models.models import Notes
from app.models.alerts import Alert
from app.models.authorization import CaseAccessLevel
from app.models.authorization import Permissions
from app.blueprints.access_controls import ac_requires_case_identifier
from app.blueprints.access_controls import ac_api_requires
from app.blueprints.responses import response_error
from app.blueprints.responses import response_success
from app.business import ai_workflows
from app.business import webhooks
from app.iris_engine.utils.tracker import track_activity
from app.models import ai_workflow_vocab
from app.models import webhook_vocab
from iris_interface.IrisInterfaceStatus import IIStatus

dim_tasks_rest_blueprint = Blueprint('dim_tasks_rest', __name__)


def _can_open_alert(alert):
    """The alerts pages' own rule: the permission, and access to the alert's customer."""
    return (alert is not None and ac_current_user_has_permission(Permissions.alerts_read)
            and user_has_client_access(current_user.id, alert.alert_customer_id))


def _of_case_or_alert(obj, caseid):
    """`obj` when it is in the request's case, or on an alert the caller can open; else None."""
    if obj is None or obj.case_id == caseid or any(_can_open_alert(alert) for alert in obj.alerts):
        return obj
    return None


@dim_tasks_rest_blueprint.route('/dim/hooks/call', methods=['POST'])
@ac_requires_case_identifier(CaseAccessLevel.full_access)
@ac_api_requires()
def dim_hooks_call(caseid):
    logs = []
    js_data = request.json

    if not js_data:
        return response_error('Invalid data')

    hook_name = js_data.get('hook_name')
    if not hook_name:
        return response_error('Missing hook_name')

    hook_ui_name = js_data.get('hook_ui_name')

    targets = js_data.get('targets')
    if not targets:
        return response_error('Missing targets')

    data_type = js_data.get('type')
    if not data_type:
        return response_error('Missing data type')

    module_name = js_data.get('module_name')

    index = 0
    obj_targets = []
    for target in js_data.get('targets'):
        if type(target) is str:
            try:
                target = int(target)
            except ValueError:
                return response_error('Invalid target')

        elif type(target) != int:
            return response_error('Invalid target')

        if data_type == 'ioc':
            obj = _of_case_or_alert(Ioc.query.filter(Ioc.ioc_id == target).first(), caseid)

        elif data_type == "case":
            obj = Cases.query.filter(Cases.case_id == caseid).first()

        elif data_type == "asset":
            obj = _of_case_or_alert(CaseAssets.query.filter(CaseAssets.asset_id == target).first(), caseid)

        elif data_type == "note":
            obj = Notes.query.filter(
                Notes.note_id == target,
                Notes.note_case_id == caseid
            ).first()

        elif data_type == "event":
            obj = CasesEvent.query.filter(
                CasesEvent.event_id == target,
                CasesEvent.case_id == caseid
            ).first()

        elif data_type == "task":
            obj = CaseTasks.query.filter(
                CaseTasks.id == target,
                CaseTasks.task_case_id == caseid
            ).first()

        elif data_type == "evidence":
            obj = CaseReceivedFile.query.filter(
                CaseReceivedFile.id == target,
                CaseReceivedFile.case_id == caseid
            ).first()

        elif data_type == "global_task":
            obj = GlobalTasks.query.filter(
                GlobalTasks.id == target
            ).first()

        elif data_type == 'alert':
            obj = Alert.query.filter(
                Alert.alert_id == target
            ).first()
            if not _can_open_alert(obj):
                obj = None

        else:
            logs.append(f'Data type {data_type} not supported')
            continue

        if not obj:
            logs.append(f'Object ID {target} not found')
            continue
        obj_targets.append(obj)

        # Call to queue task
        index += 1

    if isinstance(module_name, str) and module_name.startswith(webhook_vocab.MANUAL_MODULE_PREFIX):
        return _send_to_webhook(module_name, data_type, obj_targets, logs, caseid)
    if isinstance(module_name, str) and module_name.startswith(ai_workflow_vocab.MENU_MODULE_PREFIX):
        return _run_ai_workflow(module_name, data_type, obj_targets, logs, caseid)

    if len(obj_targets) > 0:
        call_modules_hook(hook_name=hook_name, hook_ui_name=hook_ui_name, data=obj_targets,
                          caseid=caseid, module_name=module_name)

    if len(logs) > 0:
        return response_error(f"Errors encountered during processing of data. Queued task with {index} objects",
                              data=logs)

    return response_success(f'Queued task with {index} objects')


def _send_to_webhook(module_name, data_type, targets, logs, caseid):
    """The menu entry of one of IRIS's own webhooks: no module is involved, the deliveries are queued here."""
    if not targets:
        return response_error('Nothing was sent', data=logs)
    try:
        name, sent = webhooks.send_by_hand(module_name, data_type, targets, current_user.id)
    except webhooks.WebhookError as e:
        return response_error(e.message, status=e.status)
    what = '%d object%s' % (sent, '' if sent == 1 else 's')
    track_activity(f'sent {what} to webhook "{name}" by hand', caseid=caseid,
                   ctx_less=data_type in ('alert', 'global_task'))
    if logs:
        return response_error(f'Sent {what} to {name}, the others were not found', data=logs)
    return response_success(f'Sent {what} to {name}')


def _run_ai_workflow(module_name, data_type, targets, logs, caseid):
    """The menu entry of an AI workflow that runs by hand: no module is involved, the runs start here (each run's
    activity line is written where it starts). An item's runs on its case, the request's."""
    if not targets:
        return response_error('Nothing was started', data=logs)
    try:
        name, started, refused = ai_workflows.run_from_menu(module_name, data_type, targets, current_user.id,
                                                            caseid=caseid)
    except ai_workflows.WorkflowError as e:
        return response_error(e.message, status=e.status)
    logs = logs + refused
    what = '%d run%s' % (len(started), '' if len(started) == 1 else 's')
    if not started:
        return response_error(f'No run of {name} started', data=logs)
    if logs:
        return response_error(f'Started {what} of {name}, not the others', data=logs)
    return response_success(f'Started {what} of {name}')


@dim_tasks_rest_blueprint.route('/dim/hooks/options/<hook_type>/list', methods=['GET'])
@ac_api_requires()
def list_dim_hook_options_ioc(hook_type):
    mods_options = (IrisModuleHook.query.with_entities(
        IrisModuleHook.manual_hook_ui_name,
        IrisHook.hook_name,
        IrisModule.module_name
    ).filter(
        IrisHook.hook_name == f"on_manual_trigger_{hook_type}",
        IrisModule.is_active == True
    )
                    .join(IrisHook, IrisHook.id == IrisModuleHook.hook_id)
                    .join(IrisModule, IrisModule.id == IrisModuleHook.module_id)
                    .all())

    data = [options._asdict() for options in mods_options]
    data += webhooks.menu_entries(hook_type, [entry['manual_hook_ui_name'] for entry in data])
    data += ai_workflows.menu_entries(hook_type, [entry['manual_hook_ui_name'] for entry in data])

    return response_success("", data=data)


@dim_tasks_rest_blueprint.route('/dim/tasks/list/<int:count>', methods=['GET'])
@ac_api_requires()
def list_dim_tasks(count):
    tasks = CeleryTaskMeta.query.filter(
        ~ CeleryTaskMeta.name.like('app.iris_engine.updater.updater.%')
    ).order_by(desc(CeleryTaskMeta.date_done)).limit(count).all()

    data = []

    for row in tasks:

        tkp = {'state': row.status, 'case': "Unknown", 'module': row.name, 'task_id': row.task_id, 'date_done': row.date_done, 'user': "Unknown"}

        try:
            _ = row.result
        except AttributeError:
            # Legacy task
            data.append(tkp)
            continue

        if row.name is not None and 'task_hook_wrapper' in row.name:
            task_name = f"{row.kwargs}::{row.kwargs}"
        else:
            task_name = row.name

        user = None
        case_name = None
        if row.kwargs and row.kwargs != b'{}':
            kwargs = json.loads(row.kwargs.decode('utf-8'))
            if kwargs:
                user = kwargs.get('init_user')
                case_name = f"Case #{kwargs.get('caseid')}"
                task_name = f"{kwargs.get('module_name')}::{kwargs.get('hook_name')}"

        # `tkp['state']` was already set to `row.status` -- celery's own task
        # state string ('SUCCESS' / 'FAILURE' / 'PENDING' / ...). Leave it
        # alone. It used to be overwritten here by
        # `"success" if success else str(row.result)` with `success` hardcoded
        # to None, so the truthy branch could never fire and every row rendered
        # its raw result blob as its state. The frontend compares that against
        # the literal string 'success', so EVERY task in this list displayed the
        # red failure icon regardless of outcome -- including tasks that had
        # plainly succeeded. Normalised to lowercase for that comparison.
        #
        # Do NOT try to recover the module's own verdict here: this list stays
        # at task level, and never decodes `row.result` itself. Since
        # IRIS-NG-v2.18.0 (celery 5.7) results are JSON - an IIStatus through
        # the type in app/iris_engine/tasker/result_backend.py - while rows
        # written before it are pickles, and unpickling one would turn write
        # access to the result backend into code execution in the web process.
        # The per-task modal reads a result through celery's AsyncResult and
        # IrisDatabaseBackend, which never unpickles. A task can be SUCCESS here
        # while the module inside it reported a failure -- that distinction is
        # what the modal's separate "Success" row is for.
        tkp['state'] = (row.status or 'unknown').lower()
        tkp['user'] = user if user else "Shadow Iris"
        tkp['module'] = task_name
        tkp['case'] = case_name if case_name else ""

        data.append(tkp)

    return response_success("", data=data)
