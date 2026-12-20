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

"""The keystore (iris-ng 2026-12-19): values a template reads as `{{ key('NAME') }}` (business/ai_keystore.py).

Every route needs *AI workflows manage* or server administrator; then a personal entry is its owner's (and every server
administrator's), a shared one a server administrator's to change. A secret's value is never sent back.

  /api/v2/manage/ai-keystore          GET   {entries, can_share, groups, limits}
                                      POST  {name, value, is_secret, description, scope: personal | shared,
                                             every_workflow, groups: [group ids], allowed_hosts: [hosts]}
  /api/v2/manage/ai-keystore/<id>     GET / PUT (the same fields; name and scope stay; an empty value keeps a
                                      secret's) / DELETE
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
from app.business import ai_keystore as aks
from app.business.ai_keystore import KeystoreEntryError
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.utils.tracker import track_activity
from app.models.authorization import Permissions

ai_keystore_blueprint = Blueprint('ai_keystore_rest_v2', __name__, url_prefix='/manage/ai-keystore')

_MANAGE = (Permissions.ai_workflows_manage, Permissions.server_administrator)


def _refused(e):
    db.session.rollback()
    return response_error(e.message, data={'field': e.field} if e.field else None, status=e.status)


ai_keystore_blueprint.register_error_handler(KeystoreEntryError, _refused)


def _json():
    body = request.get_json(silent=True)
    return {k: v for k, v in body.items() if k != 'csrf_token'} if isinstance(body, dict) else None


def _is_admin():
    return bool(ac_current_user_has_permission(Permissions.server_administrator))


@ai_keystore_blueprint.get('')
@ac_api_requires(*_MANAGE)
def list_entries():
    admin = _is_admin()
    return response_api_success(dict(aks.page_data(current_user.id, admin),
                                     entries=aks.list_rows(current_user.id, admin)))


@ai_keystore_blueprint.post('')
@ac_api_requires(*_MANAGE)
def add_entry():
    admin = _is_admin()
    entry = aks.create(_json(), current_user.id, admin)
    track_activity('added %s' % aks.label(entry), ctx_less=True)
    return response_api_created(aks.row(entry, user_id=current_user.id, is_admin=admin))


@ai_keystore_blueprint.get('/<int:entry_id>')
@ac_api_requires(*_MANAGE)
def get_entry(entry_id):
    admin = _is_admin()
    return response_api_success(aks.row(aks.get(entry_id, current_user.id, admin), user_id=current_user.id,
                                        is_admin=admin))


@ai_keystore_blueprint.put('/<int:entry_id>')
@ac_api_requires(*_MANAGE)
def change_entry(entry_id):
    admin = _is_admin()
    entry = aks.change(aks.get(entry_id, current_user.id, admin), _json(), current_user.id, admin)
    track_activity('changed %s' % aks.label(entry), ctx_less=True)
    return response_api_success(aks.row(entry, user_id=current_user.id, is_admin=admin))


@ai_keystore_blueprint.delete('/<int:entry_id>')
@ac_api_requires(*_MANAGE)
def delete_entry(entry_id):
    admin = _is_admin()
    entry = aks.get(entry_id, current_user.id, admin)
    what = aks.label(entry)
    aks.remove(entry, current_user.id, admin)
    track_activity('deleted %s' % what, ctx_less=True)
    return response_api_deleted()
