#  IRIS Source Code
#  Copyright (C) 2021 - Airbus CyberSecurity (SAS)
#  ir@cyberactionlab.net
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

from flask import Blueprint
from flask import redirect
from flask import render_template
from flask import request
from flask import url_for
from flask_login import current_user

from app.business.search_quick import KINDS
from app.business.search_quick import QUICK_MAX
from app.business.search_scope import search_case_brief
from app.forms import SearchForm
from app.models.authorization import Permissions
from app.blueprints.access_controls import ac_requires

search_blueprint = Blueprint('search',
                             __name__,
                             template_folder='templates')


@search_blueprint.route('/search', methods=['GET'])
@ac_requires(Permissions.search_across_cases)
def search_file_get(caseid, url_redir):
    if url_redir:
        # iris-ng 2026-12-15: the redirect that adds the case keeps the top bar's ?q= / ?kind= / ?scope=
        keep = {k: request.args.get(k) for k in ('q', 'kind', 'scope') if request.args.get(k)}
        return redirect(url_for('search.search_file_get', cid=caseid, **keep))

    form = SearchForm(request.form)
    # iris-ng 2026-12-15: the case picker's "Current case" shortcut, drawn with the page (None = no such case);
    # the top bar's Search box opens this page with ?q= (the text), ?kind= (one of the eight
    # kinds) and ?scope=case (narrowed to the current case); the page fills its form and runs the search.
    q = request.args.get('q')
    kind = request.args.get('kind')
    preset = None
    if isinstance(q, str) and q.strip():
        preset = {'q': q.strip()[:QUICK_MAX], 'kind': kind if kind in KINDS else None,
                  'current_case': request.args.get('scope') == 'case'}
    return render_template('search.html', form=form,
                           search_current_case=search_case_brief(caseid, current_user.id),
                           search_preset=preset)
