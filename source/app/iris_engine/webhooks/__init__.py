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

"""IRIS's own webhooks (iris-ng 2026-12-14; Settings -> Webhooks).

- `emit.py`        an event happened: find the webhooks that listen, store one delivery each, wake a worker
- `listener.py`    the events of IRIS-NG's own features, read from what a commit wrote
- `payload.py`     the event as JSON
- `render.py`      a webhook + an event -> the request (address, headers, body), and what the log may show of it
- `sender.py`      the one HTTP request
- `delivery.py`    claim, send, record, retry, hold, alert, prune - all of it in the database
- `tasks.py`       the two celery tasks around `delivery.py`
- `secret_box.py`  passwords, tokens and signing secrets at rest
- `legacy.py`      the import from the IrisWebHooks module

The vocabulary is `app/models/webhook_vocab.py`; the page's side is `app/business/webhooks.py`.
"""
