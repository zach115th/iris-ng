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

"""AI workflows (iris-ng 2026-12-16): graphs of nodes that run on IRIS events or a click, read a case or an alert,
ask the AI backend, and leave what they find for an analyst.

- `graph.py` checks a graph and walks it (which nodes are ready, which paths are dead);
- `gather.py` reads a case or an alert for the model; `steps.py` runs one node;
- `engine.py` runs a run (claim, nodes, AI steps on the AI worker, recovery, the one-minute task);
- `triggers.py` starts runs (events from the webhooks' bus, clicks) within the limits;
- `tasks.py` holds the Celery tasks. The vocabulary is `models/ai_workflow_vocab.py`.
"""
