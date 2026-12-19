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

"""The Suggestions page (iris-ng 2026-12-16; tabs and filters since 2026-12-18): what AI workflows suggest and ask on the
cases and alerts the viewer can open - to review, by status, workflow, case or alert, severity, the viewer's own - and,
for somebody who builds workflows, what test runs left (dry runs). Open to anybody signed in; /api/v2/ai-suggestions
decides which rows each viewer sees. A notification about an alert's suggestion links here (?suggestion=<id>).

The page carries what its first paint needs (`sg_state`): whether the viewer builds workflows (the Dry runs tab),
whether AI workflows are switched on, and, for a builder, the names of the workflows they may open for the filter
(each row says itself whether its "Why?" link leads anywhere). While they are switched off a note says where the
switch is, a link for a server administrator (`can_switch`)."""

from typing import Union

from flask import Blueprint
from flask import redirect
from flask import render_template
from flask import request
from flask import url_for
from flask_login import current_user
from flask_wtf import FlaskForm
from werkzeug import Response

from app.blueprints.access_controls import ac_requires
from app.business import ai_suggestions as sgs
from app.iris_engine.ai_workflows import engine

ai_suggestions_page_blueprint = Blueprint('ai_suggestions_page', __name__, template_folder='templates')


@ai_suggestions_page_blueprint.route('/suggestions', methods=['GET'])
@ac_requires(no_cid_required=True)
def suggestions_page(caseid, url_redir) -> Union[str, Response]:
    if url_redir:
        keep = {}
        suggestion = request.args.get('suggestion')
        if isinstance(suggestion, str) and suggestion.isdecimal() and len(suggestion) <= 18:
            keep['suggestion'] = suggestion
        return redirect(url_for('ai_suggestions_page.suggestions_page', cid=caseid, **keep))
    viewer = sgs.Viewer(current_user.id)
    state = {'manager': viewer.manager, 'switched_on': engine.switched_on(),
             'workflows': sgs.workflow_names(viewer)}
    return render_template('ai_suggestions.html', form=FlaskForm(), sg_state=state, can_switch=viewer.admin)
