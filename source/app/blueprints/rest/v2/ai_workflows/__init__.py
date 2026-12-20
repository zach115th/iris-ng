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

"""AI workflows (iris-ng 2026-12-16).

Building them and reading their runs - *AI workflows manage* or server administrator, and then each workflow's own
access (business/ai_workflow_access.py, since 2026-12-18): its owner and the administrators manage it, the groups it is
shared with and every builder view or edit it as it says, anybody else gets 404. In the list below, [view], [edit] and
[manage] name the level a route needs; the list, the Runs page and the category counts hold only what the viewer may see.

  /api/v2/manage/ai-workflows                               GET / POST
  /api/v2/manage/ai-workflows/vocab                         GET     node types, events, domains, limits
  /api/v2/manage/ai-workflows/settings                      GET / PUT {enabled, daily_tokens} (PUT: administrators)
  /api/v2/manage/ai-workflows/check                         POST {graph, workflow_id}  the graph's problems, nothing saved
  /api/v2/manage/ai-workflows/targets                       GET ?entity_type= &q=  what a test run can be pointed at
  /api/v2/manage/ai-workflows/templates                     GET     the built-in templates New starts from
  /api/v2/manage/ai-workflows/users                         GET     the people a Notify node can name
  /api/v2/manage/ai-workflows/<id>                          GET [view] / PUT [edit: the Active switch, the category
                                                                and the limits only as they are, unless manage] /
                                                                DELETE [manage]
  /api/v2/manage/ai-workflows/<id>/switch                   PUT {is_enabled} [manage]
  /api/v2/manage/ai-workflows/<id>/versions                 GET [view]
  /api/v2/manage/ai-workflows/<id>/versions/<n>             GET [view]
  /api/v2/manage/ai-workflows/<id>/versions/<n>/restore     POST [edit]
  /api/v2/manage/ai-workflows/<id>/test                     POST {entity_type, entity_id, allow_http, allow_notify} [view]
  /api/v2/manage/ai-workflows/<id>/runs                     GET ?status= &before= &limit= [view]
  /api/v2/manage/ai-workflows/runs/<run>                    GET [view]
  /api/v2/manage/ai-workflows/runs/<run>/cancel             POST [edit]
  /api/v2/manage/ai-workflows/<id>/sharing                  GET / PUT {owner_id (administrators), builders: none |
                                                                view | edit, groups: [{id, can_edit}]} [manage]
  /api/v2/manage/ai-workflows/runs                          GET ?workflow_id= &status= &entity_type= &entity_id=
                                                                &before= &limit=   every workflow's runs (since 2026-12-18)
  /api/v2/manage/ai-workflows/categories                    GET / POST {name}
  /api/v2/manage/ai-workflows/categories/<id>               PUT {name} / DELETE (its workflows become uncategorised)
  /api/v2/manage/ai-workflows/<id>/category                 PUT {category_id}  (null = uncategorised) [manage]
  /api/v2/manage/ai-workflows/library                       GET     the built-in templates and the published workflows
  /api/v2/manage/ai-workflows/library/<entry>               GET / DELETE (DELETE: its publisher or an administrator)
  /api/v2/manage/ai-workflows/<id>/publish                  POST {name, description, category}  (again = replace)
                                                                [manage]

Running one by hand - anybody who can open the case or alert:

  /api/v2/ai-workflows/manual                               GET ?entity_type= &entity_id=
  /api/v2/ai-workflows/<id>/run                             POST {entity_type, entity_id}
"""

from flask import Blueprint
from flask import request
from flask_login import current_user

from app import db
from app.blueprints.access_controls import ac_api_requires
from app.blueprints.responses import response_error
from app.blueprints.rest.endpoints import response_api_created
from app.blueprints.rest.endpoints import response_api_deleted
from app.blueprints.rest.endpoints import response_api_success
from app.business import ai_workflow_access as acc
from app.business import ai_workflow_categories as cats
from app.business import ai_workflow_library as lib
from app.business import ai_workflows as awf
from app.business.ai_workflows import WorkflowError
from app.iris_engine.ai_workflows import graph as gr
from app.iris_engine.ai_workflows import tasks  # noqa: F401  (registers the Celery tasks at worker start)
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.utils.tracker import track_activity
from app.models.authorization import Permissions

ai_workflows_manage_blueprint = Blueprint('ai_workflows_manage_rest_v2', __name__, url_prefix='/manage/ai-workflows')
ai_workflows_blueprint = Blueprint('ai_workflows_rest_v2', __name__, url_prefix='/ai-workflows')

_MANAGE = (Permissions.ai_workflows_manage, Permissions.server_administrator)


def _refused(e):
    db.session.rollback()
    data = {}
    if e.field:
        data['field'] = e.field
    if e.problems is not None:
        data['problems'] = e.problems
    return response_error(e.message, data=data or None, status=e.status)


def _not_a_graph(e):
    """A body whose `graph` is not an object with lists of nodes and edges: told, like any refusal."""
    db.session.rollback()
    return response_error(str(e), data={'field': 'graph'}, status=400)


ai_workflows_manage_blueprint.register_error_handler(WorkflowError, _refused)
ai_workflows_blueprint.register_error_handler(WorkflowError, _refused)
ai_workflows_manage_blueprint.register_error_handler(gr.GraphError, _not_a_graph)
ai_workflows_blueprint.register_error_handler(gr.GraphError, _not_a_graph)


def _json():
    body = request.get_json(silent=True)
    return {k: v for k, v in body.items() if k != 'csrf_token'} if isinstance(body, dict) else {}


def _number(name, default=None):
    value = request.args.get(name)
    if value is None or value == '':
        return default
    if not value.isdecimal() or len(value) > 18:
        raise WorkflowError('%s must be a number.' % name, field=name)
    return int(value)


# ------------------------------------------------------------------------------ building

def _is_admin():
    return bool(ac_current_user_has_permission(Permissions.server_administrator))


def _wf(workflow_id, at_least):
    """The workflow and the viewer's level on it, refused below `at_least` (404 when they may not see it)."""
    w = awf.get(workflow_id)
    return w, acc.need(w, current_user.id, _is_admin(), at_least)


def _run(run_id, at_least):
    """A run and the viewer's level on its workflow: a run of a workflow they may not see does not exist for them."""
    run = awf.get_run(run_id)
    w = awf.get(run.workflow_id)
    if acc.level(w, current_user.id, _is_admin()) is None:
        raise WorkflowError('No such run.', 404)
    acc.need(w, current_user.id, _is_admin(), at_least)
    return run


def _visible():
    return acc.visible_ids(current_user.id, _is_admin())


@ai_workflows_manage_blueprint.get('')
@ac_api_requires(*_MANAGE)
def list_workflows():
    return response_api_success({'workflows': awf.list_rows(current_user.id, _is_admin()), 'settings': awf.settings(),
                                 'categories': cats.rows(_visible())})


@ai_workflows_manage_blueprint.post('')
@ac_api_requires(*_MANAGE)
def create_workflow():
    w, _problems = awf.create(_json(), current_user.id)
    track_activity('created AI workflow "%s"' % w.name, ctx_less=True)
    return response_api_created(awf.detail(w, 'manage'))


@ai_workflows_manage_blueprint.get('/vocab')
@ac_api_requires(*_MANAGE)
def workflow_vocab():
    return response_api_success(awf.vocab())


@ai_workflows_manage_blueprint.get('/settings')
@ac_api_requires(*_MANAGE)
def workflow_settings():
    return response_api_success(awf.settings())


@ai_workflows_manage_blueprint.put('/settings')
@ac_api_requires(Permissions.server_administrator)
def update_workflow_settings():
    before = awf.settings()
    after = awf.save_settings(_json(), current_user.id)
    if before['enabled'] != after['enabled']:
        track_activity('switched AI workflows %s' % ('on' if after['enabled'] else 'off'), ctx_less=True)
    if before['daily_tokens'] != after['daily_tokens']:
        track_activity("set the AI workflows' daily token budget to %d" % after['daily_tokens'], ctx_less=True)
    return response_api_success(after)


@ai_workflows_manage_blueprint.post('/check')
@ac_api_requires(*_MANAGE)
def check_workflow():
    body = _json()
    workflow_id = body.get('workflow_id')
    if workflow_id is not None and (not isinstance(workflow_id, int) or isinstance(workflow_id, bool)):
        raise WorkflowError('workflow_id is a workflow number.', field='workflow_id')
    from app.models.models import AiWorkflow
    owner_id = current_user.id               # a new workflow reads its maker's keystore
    if workflow_id is not None:
        w = db.session.get(AiWorkflow, workflow_id)
        if w is not None and acc.level(w, current_user.id, _is_admin()) is not None:
            owner_id = awf.keystore_reader(w, current_user.id)  # a stored one its owner's (as a save now would judge
            # it; one the caller cannot see tells nothing)
    _graph, problems = awf.check_graph(body.get('graph'), workflow_id, owner_id)
    return response_api_success({'problems': problems})


@ai_workflows_manage_blueprint.get('/templates')
@ac_api_requires(*_MANAGE)
def workflow_templates():
    return response_api_success({'templates': awf.templates()})


@ai_workflows_manage_blueprint.get('/users')
@ac_api_requires(*_MANAGE)
def workflow_users():
    return response_api_success({'users': awf.users()})


@ai_workflows_manage_blueprint.get('/targets')
@ac_api_requires(*_MANAGE)
def workflow_targets():
    return response_api_success({'targets': awf.targets(request.args.get('entity_type'), request.args.get('q'),
                                                        current_user.id)})


@ai_workflows_manage_blueprint.get('/<int:workflow_id>')
@ac_api_requires(*_MANAGE)
def get_workflow(workflow_id):
    w, got = _wf(workflow_id, 'view')
    return response_api_success(awf.detail(w, got))


@ai_workflows_manage_blueprint.put('/<int:workflow_id>')
@ac_api_requires(*_MANAGE)
def update_workflow(workflow_id):
    w, got = _wf(workflow_id, 'edit')
    body = _json()
    acc.guard_change(w, body, got)
    was_on = w.is_enabled
    w, _problems = awf.change(w, body, current_user.id)
    track_activity('changed AI workflow "%s"' % w.name, ctx_less=True)
    if was_on != w.is_enabled:
        track_activity('switched AI workflow "%s" %s' % (w.name, 'on' if w.is_enabled else 'off'), ctx_less=True)
    return response_api_success(awf.detail(w, got))


@ai_workflows_manage_blueprint.delete('/<int:workflow_id>')
@ac_api_requires(*_MANAGE)
def delete_workflow(workflow_id):
    w, _got = _wf(workflow_id, 'manage')
    name = w.name
    awf.remove(w)
    track_activity('deleted AI workflow "%s"' % name, ctx_less=True)
    return response_api_deleted()


@ai_workflows_manage_blueprint.put('/<int:workflow_id>/switch')
@ac_api_requires(*_MANAGE)
def switch_workflow(workflow_id):
    on = _json().get('is_enabled')
    if not isinstance(on, bool):
        raise WorkflowError('is_enabled must be true or false.', field='is_enabled')
    w, got = _wf(workflow_id, 'manage')
    was_on = w.is_enabled
    awf.switch(w, on, current_user.id)
    if was_on != on:
        track_activity('switched AI workflow "%s" %s' % (w.name, 'on' if on else 'off'), ctx_less=True)
    return response_api_success(awf.row(w, access=got))


@ai_workflows_manage_blueprint.get('/<int:workflow_id>/versions')
@ac_api_requires(*_MANAGE)
def workflow_versions(workflow_id):
    return response_api_success({'versions': awf.versions(_wf(workflow_id, 'view')[0])})


@ai_workflows_manage_blueprint.get('/<int:workflow_id>/versions/<int:number>')
@ac_api_requires(*_MANAGE)
def workflow_version(workflow_id, number):
    return response_api_success(awf.version_detail(_wf(workflow_id, 'view')[0], number))


@ai_workflows_manage_blueprint.post('/<int:workflow_id>/versions/<int:number>/restore')
@ac_api_requires(*_MANAGE)
def restore_workflow_version(workflow_id, number):
    w, got = _wf(workflow_id, 'edit')
    w, _problems = awf.restore(w, number, current_user.id)
    track_activity('restored version %d of AI workflow "%s"' % (number, w.name), ctx_less=True)
    return response_api_success(awf.detail(w, got))


@ai_workflows_manage_blueprint.post('/<int:workflow_id>/test')
@ac_api_requires(*_MANAGE)
def test_workflow(workflow_id):
    w, _got = _wf(workflow_id, 'view')
    run_id = awf.start_test(w, _json(), current_user.id)
    return response_api_created({'run_id': run_id})


@ai_workflows_manage_blueprint.get('/<int:workflow_id>/runs')
@ac_api_requires(*_MANAGE)
def workflow_runs(workflow_id):
    w, _got = _wf(workflow_id, 'view')
    status = request.args.get('status') or None
    return response_api_success({'runs': awf.runs(w, current_user.id, status=status, before=_number('before'),
                                                  limit=_number('limit', 50))})


@ai_workflows_manage_blueprint.get('/runs/<int:run_id>')
@ac_api_requires(*_MANAGE)
def workflow_run(run_id):
    return response_api_success(awf.run_detail(_run(run_id, 'view'), current_user.id))


@ai_workflows_manage_blueprint.post('/runs/<int:run_id>/cancel')
@ac_api_requires(*_MANAGE)
def cancel_workflow_run(run_id):
    run = awf.cancel(_run(run_id, 'edit'), current_user.id)
    return response_api_success(awf.run_detail(run, current_user.id))


@ai_workflows_manage_blueprint.get('/runs')
@ac_api_requires(*_MANAGE)
def every_run():
    return response_api_success({'runs': awf.all_runs(
        current_user.id, workflow_id=_number('workflow_id'), status=request.args.get('status') or None,
        entity_type=request.args.get('entity_type') or None, entity_id=_number('entity_id'),
        before=_number('before'), limit=_number('limit', 50), visible=_visible())})


# ------------------------------------------------------------------------------ sharing

@ai_workflows_manage_blueprint.get('/<int:workflow_id>/sharing')
@ac_api_requires(*_MANAGE)
def workflow_sharing(workflow_id):
    w, _got = _wf(workflow_id, 'manage')
    return response_api_success(acc.sharing(w, _is_admin()))


@ai_workflows_manage_blueprint.put('/<int:workflow_id>/sharing')
@ac_api_requires(*_MANAGE)
def share_workflow(workflow_id):
    w, _got = _wf(workflow_id, 'manage')
    done = acc.save_sharing(w, _json(), current_user.id, _is_admin())
    if done['owner'] is not None:
        new = done['owner'][1]
        track_activity('handed AI workflow "%s" to %s' % (w.name, awf._user_names([new]).get(new) or 'user #%d' % new),
                       ctx_less=True)
        if done.get('switched_off'):
            track_activity('switched AI workflow "%s" off: it reads the keystore of its new owner' % w.name,
                           ctx_less=True)
    if done['shared']:
        track_activity('changed who may open AI workflow "%s"' % w.name, ctx_less=True)
    return response_api_success(dict(acc.sharing(w, _is_admin()), switched_off=bool(done.get('switched_off'))))


# ------------------------------------------------------------------------------ categories

@ai_workflows_manage_blueprint.get('/categories')
@ac_api_requires(*_MANAGE)
def list_categories():
    return response_api_success({'categories': cats.rows(_visible())})


@ai_workflows_manage_blueprint.post('/categories')
@ac_api_requires(*_MANAGE)
def create_category():
    c = cats.create(_json(), current_user.id)
    track_activity('created AI workflow category "%s"' % c.name, ctx_less=True)
    return response_api_created({'id': c.id, 'name': c.name})


@ai_workflows_manage_blueprint.put('/categories/<int:category_id>')
@ac_api_requires(*_MANAGE)
def rename_category(category_id):
    c = cats.get(category_id)
    old = cats.rename(c, _json())
    if old != c.name:
        track_activity('renamed AI workflow category "%s" to "%s"' % (old, c.name), ctx_less=True)
    return response_api_success({'id': c.id, 'name': c.name})


@ai_workflows_manage_blueprint.delete('/categories/<int:category_id>')
@ac_api_requires(*_MANAGE)
def delete_category(category_id):
    c = cats.get(category_id)
    name = c.name
    cats.remove(c)
    track_activity('deleted AI workflow category "%s"' % name, ctx_less=True)
    return response_api_deleted()


@ai_workflows_manage_blueprint.put('/<int:workflow_id>/category')
@ac_api_requires(*_MANAGE)
def move_workflow(workflow_id):
    w, got = _wf(workflow_id, 'manage')
    before = w.category_id
    cats.move(w, _json())
    if before != w.category_id:
        track_activity('filed AI workflow "%s" under %s' % (w.name, '"%s"' % w.category.name if w.category else
                                                           'no category'), ctx_less=True)
    return response_api_success(awf.row(w, access=got))


# ------------------------------------------------------------------------------ the library

@ai_workflows_manage_blueprint.get('/library')
@ac_api_requires(*_MANAGE)
def library():
    return response_api_success({'items': lib.rows(current_user.id, _is_admin())})


@ai_workflows_manage_blueprint.get('/library/<int:entry_id>')
@ac_api_requires(*_MANAGE)
def library_entry(entry_id):
    return response_api_success(lib.detail(lib.get(entry_id), current_user.id, _is_admin()))


@ai_workflows_manage_blueprint.delete('/library/<int:entry_id>')
@ac_api_requires(*_MANAGE)
def unpublish(entry_id):
    entry = lib.get(entry_id)
    name = entry.name
    lib.remove(entry, current_user.id, _is_admin())
    track_activity('removed "%s" from the AI workflow library' % name, ctx_less=True)
    return response_api_deleted()


@ai_workflows_manage_blueprint.post('/<int:workflow_id>/publish')
@ac_api_requires(*_MANAGE)
def publish(workflow_id):
    w, _got = _wf(workflow_id, 'manage')
    entry, created = lib.publish(w, _json(), current_user.id, _is_admin())
    track_activity(('published AI workflow "%s" to the library as "%s"' if created else
                    'updated the library entry of AI workflow "%s" ("%s")') % (w.name, entry.name), ctx_less=True)
    out = lib.detail(entry, current_user.id, _is_admin())
    return response_api_created(out) if created else response_api_success(out)


# ------------------------------------------------------------------------------ running one by hand

def _entity_args():
    entity_type = request.args.get('entity_type')
    entity_id = _number('entity_id')
    if entity_type not in ('case', 'alert') or entity_id is None:
        raise WorkflowError('entity_type (case or alert) and entity_id are required.')
    return entity_type, entity_id


@ai_workflows_blueprint.get('/manual')
@ac_api_requires()
def manual_workflows():
    entity_type, entity_id = _entity_args()
    return response_api_success({'workflows': awf.manual_workflows(entity_type, entity_id, current_user.id)})


@ai_workflows_blueprint.post('/<int:workflow_id>/run')
@ac_api_requires()
def run_workflow(workflow_id):
    run_id = awf.start_manual(workflow_id, _json(), current_user.id)
    return response_api_created({'run_id': run_id})
