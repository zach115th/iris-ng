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

"""The two Celery tasks of the webhooks (iris-ng 2026-12-14). Registered by the REST blueprint's import of this module.

`task_send_webhook` is only a wake-up: what there is to send, and whether it is time, is in the database
(`delivery.py`). So a message lost with the broker costs at most a minute.
"""

from app import app
from app import celery
from app import db
from app.iris_engine.webhooks import delivery

log = app.logger


@celery.task(bind=True, ignore_result=True, soft_time_limit=180, time_limit=240)
def task_send_webhook(self, webhook_id):
    with app.app_context():
        try:
            delivery.drain(int(webhook_id))
        except Exception:  # noqa: BLE001 - the one-minute task takes up what is left
            db.session.rollback()
            log.exception('webhooks: the deliveries of webhook %s were interrupted', webhook_id)


@celery.task(bind=True, ignore_result=True, soft_time_limit=50, time_limit=110)
def task_webhook_tick(self):
    with app.app_context():
        try:
            delivery.tick()
        except Exception:  # noqa: BLE001
            db.session.rollback()
            log.exception('webhooks: the one-minute task failed')


@celery.on_after_finalize.connect
def setup_webhook_tick(sender, **kwargs):
    sender.add_periodic_task(60.0, task_webhook_tick.s(), name='iris_webhook_tick', expires=55)
