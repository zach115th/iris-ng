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

"""AI suggestions (iris-ng 2026-12-16) - anybody signed in, each seeing those of the cases and alerts they can open
(business/ai_suggestions.py says who sees which):

  /api/v2/ai-suggestions                  GET ?entity_type= &entity_id= &status=open|decided|all|review|<status>
                                              (or several, separated by commas; `test` / `review`'s dry runs only
                                              for somebody who builds workflows) &kind=action|question
                                              &about=case|alert &workflow_id= &severity= &mine=1 &before= &limit=
  /api/v2/ai-suggestions/count            GET ?entity_type= &entity_id=      open ones on a case or an alert
  /api/v2/ai-suggestions/<id>             GET
  /api/v2/ai-suggestions/<id>/accept      POST {edits: [null | {argument: value}, ...], skip: [place, ...]}
                                              each action as the caller, but those left out (0 = the first)
  /api/v2/ai-suggestions/<id>/dismiss     POST {reason}
  /api/v2/ai-suggestions/<id>/answer      POST {answer: {field: value}}      a question; its run goes on
"""

from flask import Blueprint
from flask import request
from flask_login import current_user

from app import db
from app.blueprints.access_controls import ac_api_requires
from app.blueprints.responses import response_error
from app.blueprints.rest.endpoints import response_api_success
from app.business import ai_suggestions as sgs
from app.business.ai_suggestions import SuggestionError

ai_suggestions_blueprint = Blueprint('ai_suggestions_rest_v2', __name__, url_prefix='/ai-suggestions')


def _refused(e):
    db.session.rollback()
    return response_error(e.message, data={'field': e.field} if e.field else None, status=e.status)


ai_suggestions_blueprint.register_error_handler(SuggestionError, _refused)


def _json():
    body = request.get_json(silent=True)
    return {k: v for k, v in body.items() if k != 'csrf_token'} if isinstance(body, dict) else {}


def _number(name, default=None):
    value = request.args.get(name)
    if value is None or value == '':
        return default
    if not value.isdecimal() or len(value) > 18:
        raise SuggestionError('%s must be a number.' % name, field=name)
    return int(value)


def _flag(name):
    value = request.args.get(name)
    if value is None or value in ('', '0', 'false', 'no'):
        return False
    if value in ('1', 'true', 'yes'):
        return True
    raise SuggestionError('%s is 1 or 0.' % name, field=name)


def _viewer():
    return sgs.Viewer(current_user.id)


@ai_suggestions_blueprint.get('')
@ac_api_requires()
def list_suggestions():
    return response_api_success(sgs.list_rows(
        _viewer(), request.args.get('entity_type') or None, _number('entity_id'),
        status=request.args.get('status') or 'open', kind=request.args.get('kind') or None,
        before=_number('before'), limit=_number('limit', 50), about=request.args.get('about') or None,
        workflow_id=_number('workflow_id'), severity=request.args.get('severity') or None, mine=_flag('mine')))


@ai_suggestions_blueprint.get('/count')
@ac_api_requires()
def count_suggestions():
    return response_api_success(sgs.count_open(_viewer(), request.args.get('entity_type') or None,
                                               _number('entity_id')))


@ai_suggestions_blueprint.get('/<int:suggestion_id>')
@ac_api_requires()
def get_suggestion(suggestion_id):
    return response_api_success(sgs.detail(_viewer(), suggestion_id))


@ai_suggestions_blueprint.post('/<int:suggestion_id>/accept')
@ac_api_requires()
def accept_suggestion(suggestion_id):
    return response_api_success(sgs.accept(_viewer(), suggestion_id, _json()))


@ai_suggestions_blueprint.post('/<int:suggestion_id>/dismiss')
@ac_api_requires()
def dismiss_suggestion(suggestion_id):
    return response_api_success(sgs.dismiss(_viewer(), suggestion_id, _json()))


@ai_suggestions_blueprint.post('/<int:suggestion_id>/answer')
@ac_api_requires()
def answer_suggestion(suggestion_id):
    return response_api_success(sgs.answer(_viewer(), suggestion_id, _json()))
