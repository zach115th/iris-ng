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

"""Settings -> AI Prompts (iris-ng, GitHub #37): the system prompts every AI feature sends, editable, with versions
and a revert to the shipped default. Legacy envelope ({status, message, data}); POSTs carry csrf_token in the JSON
body. Every route: `ai_prompts_manage` or `server_administrator`."""

from flask import Blueprint
from flask import request
from flask_login import current_user

from app.blueprints.access_controls import ac_api_requires
from app.blueprints.responses import response_error
from app.blueprints.responses import response_success
from app.business import ai_prompts
from app.business.ai_prompts import PromptError
from app.models.authorization import Permissions

manage_ai_prompts_rest_blueprint = Blueprint('manage_ai_prompts_rest', __name__)


def _error(e: PromptError):
    data = {'code': e.code}
    if e.data:
        data.update(e.data)
    return response_error(e.message, data=data, status=e.status)


def _body() -> dict:
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


@manage_ai_prompts_rest_blueprint.route('/manage/ai-prompts/list', methods=['GET'])
@ac_api_requires(Permissions.ai_prompts_manage, Permissions.server_administrator)
def ai_prompts_list():
    return response_success('', data=ai_prompts.list_state())


@manage_ai_prompts_rest_blueprint.route('/manage/ai-prompts/prompt/<string:key>', methods=['GET'])
@ac_api_requires(Permissions.ai_prompts_manage, Permissions.server_administrator)
def ai_prompts_detail(key):
    try:
        return response_success('', data=ai_prompts.prompt_detail(key))
    except PromptError as e:
        return _error(e)


@manage_ai_prompts_rest_blueprint.route('/manage/ai-prompts/prompt/<string:key>/versions/<int:version_id>',
                                        methods=['GET'])
@ac_api_requires(Permissions.ai_prompts_manage, Permissions.server_administrator)
def ai_prompts_version(key, version_id):
    try:
        return response_success('', data=ai_prompts.version_content(key, version_id))
    except PromptError as e:
        return _error(e)


@manage_ai_prompts_rest_blueprint.route('/manage/ai-prompts/prompt/<string:key>/save', methods=['POST'])
@ac_api_requires(Permissions.ai_prompts_manage, Permissions.server_administrator)
def ai_prompts_save(key):
    body = _body()
    try:
        result = ai_prompts.save_prompt(key, body.get('content'), current_user.id,
                                        accept_missing=body.get('accept_missing') is True)
    except PromptError as e:
        return _error(e)
    return response_success('Prompt saved' if result['changed'] else 'No change', data=result)


@manage_ai_prompts_rest_blueprint.route('/manage/ai-prompts/prompt/<string:key>/revert', methods=['POST'])
@ac_api_requires(Permissions.ai_prompts_manage, Permissions.server_administrator)
def ai_prompts_revert(key):
    try:
        result = ai_prompts.revert_prompt(key, current_user.id)
    except PromptError as e:
        return _error(e)
    return response_success('Prompt reverted to the default', data=result)


@manage_ai_prompts_rest_blueprint.route('/manage/ai-prompts/prompt/<string:key>/versions/<int:version_id>/restore',
                                        methods=['POST'])
@ac_api_requires(Permissions.ai_prompts_manage, Permissions.server_administrator)
def ai_prompts_restore(key, version_id):
    body = _body()
    try:
        result = ai_prompts.restore_version(key, version_id, current_user.id,
                                            accept_missing=body.get('accept_missing') is True)
    except PromptError as e:
        return _error(e)
    return response_success('Version restored' if result['changed'] else 'No change', data=result)
