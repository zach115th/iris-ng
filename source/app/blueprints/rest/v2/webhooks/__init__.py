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

"""IRIS's own webhooks (Settings -> Webhooks, iris-ng 2026-12-14). Server administrators only.

  /api/v2/manage/webhooks                               GET / POST
  /api/v2/manage/webhooks/vocab                         GET     events, presets, variables, limits
  /api/v2/manage/webhooks/settings                      GET / PUT {instance_url}
  /api/v2/manage/webhooks/preview                       POST {webhook, id, event}      nothing is sent or saved
  /api/v2/manage/webhooks/<id>                          GET / PUT / DELETE
  /api/v2/manage/webhooks/<id>/switch                   PUT {is_enabled}
  /api/v2/manage/webhooks/<id>/duplicate                POST
  /api/v2/manage/webhooks/<id>/test                     POST {event}                   one request, now
  /api/v2/manage/webhooks/<id>/retry                    POST                           what waits goes out now
  /api/v2/manage/webhooks/<id>/deliveries               GET ?status= &before= &limit=
  /api/v2/manage/webhooks/module                        GET     what the IrisWebHooks module has, and its copies
  /api/v2/manage/webhooks/module/import                 POST    copies, switched off
  /api/v2/manage/webhooks/module/switch-over            POST    the module off, the copies on
  /api/v2/manage/webhooks/deliveries/<id>               GET
  /api/v2/manage/webhooks/deliveries/<id>/resend        POST

Passwords, tokens and secret values go in and never come out; the list shows an address's host only.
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
from app.business import webhooks as wh
from app.business.webhooks import WebhookError
from app.iris_engine.utils.tracker import track_activity
from app.iris_engine.webhooks import listener  # noqa: F401  (attaches itself, in the app and in the workers)
from app.iris_engine.webhooks import tasks  # noqa: F401  (registers the Celery tasks at worker start)
from app.models.authorization import Permissions

webhooks_blueprint = Blueprint('webhooks_rest_v2', __name__, url_prefix='/manage/webhooks')


@webhooks_blueprint.errorhandler(WebhookError)
def _refused(e):
    db.session.rollback()
    return response_error(e.message, data={'field': e.field} if e.field else None, status=e.status)


def _json():
    body = request.get_json(silent=True)
    return {k: v for k, v in body.items() if k != 'csrf_token'} if isinstance(body, dict) else {}


def _number(name, default=None):
    value = request.args.get(name)
    if value is None or value == '':
        return default
    if not value.isdecimal() or len(value) > 18:
        raise WebhookError('%s must be a number.' % name)
    return int(value)


@webhooks_blueprint.get('')
@ac_api_requires(Permissions.server_administrator)
def list_webhooks():
    return response_api_success({'webhooks': wh.list_rows(), 'instance_url': wh.instance_url()})


@webhooks_blueprint.post('')
@ac_api_requires(Permissions.server_administrator)
def create_webhook():
    w = wh.create(_json(), current_user.id)
    track_activity('created webhook "%s"' % w.name, ctx_less=True)
    return response_api_created(wh.detail(w))


@webhooks_blueprint.get('/vocab')
@ac_api_requires(Permissions.server_administrator)
def webhook_vocab():
    return response_api_success(wh.vocab())


@webhooks_blueprint.get('/settings')
@ac_api_requires(Permissions.server_administrator)
def webhook_settings():
    return response_api_success({'instance_url': wh.instance_url()})


@webhooks_blueprint.put('/settings')
@ac_api_requires(Permissions.server_administrator)
def update_webhook_settings():
    before = wh.instance_url()
    after = wh.set_instance_url(_json().get('instance_url'))
    if before != after:
        track_activity("changed IRIS's own address in the server settings", ctx_less=True)
    return response_api_success({'instance_url': after})


@webhooks_blueprint.get('/module')
@ac_api_requires(Permissions.server_administrator)
def webhooks_module():
    return response_api_success(wh.module_state())


@webhooks_blueprint.post('/module/import')
@ac_api_requires(Permissions.server_administrator)
def import_webhooks_module():
    out = wh.import_from_module(current_user.id)
    for w in out['created']:
        track_activity('created webhook "%s" from the IrisWebHooks module' % w['name'], ctx_less=True)
    return response_api_success(dict(out, module=wh.module_state()))


@webhooks_blueprint.post('/module/switch-over')
@ac_api_requires(Permissions.server_administrator)
def switch_over_webhooks_module():
    on, left = wh.switch_over(current_user.id)
    track_activity('switched the IrisWebHooks module off', ctx_less=True)
    for name in on:
        track_activity('switched webhook "%s" on' % name, ctx_less=True)
    return response_api_success({'switched_on': on, 'left_off': left, 'module': wh.module_state()})


@webhooks_blueprint.post('/preview')
@ac_api_requires(Permissions.server_administrator)
def preview_webhook():
    body = _json()
    webhook_id = body.get('id')
    if webhook_id is not None and (isinstance(webhook_id, bool) or not isinstance(webhook_id, int)):
        raise WebhookError('id must be a number.')
    out = wh.preview(body.get('webhook'), webhook_id, body.get('event'))
    db.session.rollback()
    return response_api_success(out)


@webhooks_blueprint.get('/<int:webhook_id>')
@ac_api_requires(Permissions.server_administrator)
def get_webhook(webhook_id):
    return response_api_success(wh.detail(wh.get(webhook_id)))


@webhooks_blueprint.put('/<int:webhook_id>')
@ac_api_requires(Permissions.server_administrator)
def update_webhook(webhook_id):
    w = wh.change(wh.get(webhook_id), _json(), current_user.id)
    track_activity('updated webhook "%s"' % w.name, ctx_less=True)
    return response_api_success(wh.detail(w))


@webhooks_blueprint.delete('/<int:webhook_id>')
@ac_api_requires(Permissions.server_administrator)
def delete_webhook(webhook_id):
    w = wh.get(webhook_id)
    name = w.name
    wh.remove(w)
    track_activity('deleted webhook "%s"' % name, ctx_less=True)
    return response_api_deleted()


@webhooks_blueprint.put('/<int:webhook_id>/switch')
@ac_api_requires(Permissions.server_administrator)
def switch_webhook(webhook_id):
    on = _json().get('is_enabled')
    if not isinstance(on, bool):
        raise WebhookError('is_enabled must be true or false.')
    w = wh.get(webhook_id)
    changed = w.is_enabled != on
    w = wh.switch(w, on, current_user.id)
    if changed:
        track_activity('switched webhook "%s" %s' % (w.name, 'on' if on else 'off'), ctx_less=True)
    return response_api_success(wh.detail(w))


@webhooks_blueprint.post('/<int:webhook_id>/duplicate')
@ac_api_requires(Permissions.server_administrator)
def duplicate_webhook(webhook_id):
    new = wh.duplicate(wh.get(webhook_id), current_user.id)
    track_activity('created webhook "%s"' % new.name, ctx_less=True)
    return response_api_created(wh.detail(new))


@webhooks_blueprint.post('/<int:webhook_id>/test')
@ac_api_requires(Permissions.server_administrator)
def test_webhook(webhook_id):
    w = wh.get(webhook_id)
    name = w.name
    delivery_id = wh.test(w, _json().get('event'), current_user.id)
    track_activity('sent a test of webhook "%s"' % name, ctx_less=True)
    return response_api_success(wh.delivery_detail(delivery_id))


@webhooks_blueprint.post('/<int:webhook_id>/retry')
@ac_api_requires(Permissions.server_administrator)
def retry_webhook(webhook_id):
    w = wh.get(webhook_id)
    if not w.is_enabled:
        raise WebhookError('Switch the webhook on first.', 409)
    wh.retry_now(w)
    return response_api_success(wh.detail(w))


@webhooks_blueprint.get('/<int:webhook_id>/deliveries')
@ac_api_requires(Permissions.server_administrator)
def list_deliveries(webhook_id):
    return response_api_success(wh.deliveries(wh.get(webhook_id), request.args.get('status') or None,
                                              _number('before'), _number('limit', 50)))


@webhooks_blueprint.get('/deliveries/<int:delivery_id>')
@ac_api_requires(Permissions.server_administrator)
def get_delivery(delivery_id):
    return response_api_success(wh.delivery_detail(delivery_id))


@webhooks_blueprint.post('/deliveries/<int:delivery_id>/resend')
@ac_api_requires(Permissions.server_administrator)
def resend_delivery(delivery_id):
    w, new_id = wh.resend(delivery_id, current_user.id)
    track_activity('sent an event to webhook "%s" again' % w.name, ctx_less=True)
    return response_api_created(wh.delivery_detail(new_id))
