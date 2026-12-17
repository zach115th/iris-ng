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

"""The three Celery tasks of the AI workflows (iris-ng 2026-12-16). Registered by the REST blueprint's import of this
module.

`task_run_workflow` (the `celery` queue) and `task_workflow_ai_step` (`ai_queue`, routed in `configuration.py`, sent
at the lowest priority) are only wake-ups: what there is to do is in the run's row (`engine.py`), so a message lost
with the broker costs at most a minute - the one-minute task finds the run.
"""

from app import app
from app import celery
from app import db
from app.iris_engine.ai_workflows import engine

log = app.logger


@celery.task(bind=True, ignore_result=True, soft_time_limit=600, time_limit=660)
def task_run_workflow(self, run_id):
    with app.app_context():
        try:
            engine.drive(int(run_id))
        except Exception:  # noqa: BLE001 - the one-minute task takes up what is left
            db.session.rollback()
            log.exception('ai workflows: run %s was interrupted', run_id)


@celery.task(bind=True, ignore_result=True, soft_time_limit=1300, time_limit=1360)
def task_workflow_ai_step(self, run_id, step_id):
    with app.app_context():
        try:
            engine.run_ai_step(int(run_id), int(step_id))
        except Exception:  # noqa: BLE001
            db.session.rollback()
            log.exception('ai workflows: the AI step %s of run %s was interrupted', step_id, run_id)


@celery.task(bind=True, ignore_result=True, soft_time_limit=50, time_limit=110)
def task_ai_workflow_tick(self):
    with app.app_context():
        try:
            engine.tick()
        except Exception:  # noqa: BLE001
            db.session.rollback()
            log.exception('ai workflows: the one-minute task failed')


@celery.on_after_finalize.connect
def setup_ai_workflow_tick(sender, **kwargs):
    sender.add_periodic_task(60.0, task_ai_workflow_tick.s(), name='iris_ai_workflow_tick', expires=55)
