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

"""v3-style Settings pages (2026-08-31): four panes extracted VERBATIM out
of /manage/settings' tab bar into standalone pages under the shared
MANAGE IRIS rail — Notifications (org defaults matrix), Mail rules
(rules + ingest log; the IMAP/SMTP mailbox CONFIG stays on Server
settings, exactly the split v3 makes), Clustering Rules and
Investigation flows — plus the new Banners management page. All
server_administrator, like the tabs they came from."""

from typing import Union

from flask import Blueprint
from flask import redirect
from flask import render_template
from flask import request
from flask import url_for
from flask_wtf import FlaskForm
from werkzeug import Response

from app.blueprints.access_controls import ac_requires
from app.models.authorization import Permissions
from app.models.alerts import Severity
from app.models.models import CaseClassification
from app.models.models import Client

manage_settings_pages_blueprint = Blueprint(
    'manage_settings_pages',
    __name__,
    template_folder='templates'
)


@manage_settings_pages_blueprint.route('/manage/notifications', methods=['GET'])
@ac_requires(Permissions.server_administrator, no_cid_required=True)
def manage_notifications_view_route(caseid, url_redir) -> Union[str, Response]:
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_notifications_view_route', cid=caseid))

    from app.datamgmt.manage.manage_srv_settings_db import get_srv_settings
    from app.business.notifications import org_defaults_matrix
    server_settings = get_srv_settings()
    return render_template('manage_notifications.html', form=FlaskForm(),
                           settings=server_settings,
                           notification_events=org_defaults_matrix(server_settings))


@manage_settings_pages_blueprint.route('/manage/mail-rules', methods=['GET'])
@ac_requires(Permissions.mail_rules_read, Permissions.mail_rules_write, Permissions.server_administrator, no_cid_required=True)
def manage_mail_rules_view_route(caseid, url_redir) -> Union[str, Response]:
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_mail_rules_view_route', cid=caseid))

    # Catalogs for the rule editor selects — lookup ids vary per deployment,
    # always server-render from the live tables (moved here with the editor).
    mail_customers = Client.query.order_by(Client.name.asc()).all()
    mail_severities = Severity.query.order_by(Severity.severity_id.asc()).all()
    mail_classifications = CaseClassification.query.order_by(CaseClassification.name.asc()).all()
    return render_template('manage_mail_rules.html', form=FlaskForm(),
                           mail_customers=mail_customers,
                           mail_severities=mail_severities,
                           mail_classifications=mail_classifications)


@manage_settings_pages_blueprint.route('/manage/clustering-rules', methods=['GET'])
@ac_requires(Permissions.clustering_rules_read, Permissions.clustering_rules_write, Permissions.server_administrator, no_cid_required=True)
def manage_clustering_rules_view_route(caseid, url_redir) -> Union[str, Response]:
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_clustering_rules_view_route', cid=caseid))

    return render_template('manage_clustering_rules.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/investigation-flows', methods=['GET'])
@ac_requires(Permissions.investigation_flows_read, Permissions.investigation_flows_write, Permissions.server_administrator, no_cid_required=True)
def manage_investigation_flows_view_route(caseid, url_redir) -> Union[str, Response]:
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_investigation_flows_view_route', cid=caseid))

    return render_template('manage_investigation_flows.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/banners', methods=['GET'])
@ac_requires(Permissions.banners_manage, Permissions.server_administrator, no_cid_required=True)
def manage_banners_view_route(caseid, url_redir) -> Union[str, Response]:
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_banners_view_route', cid=caseid))

    return render_template('manage_banners.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/ai-prompts', methods=['GET'])
@ac_requires(Permissions.ai_prompts_manage, Permissions.server_administrator, no_cid_required=True)
def manage_ai_prompts_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng (GitHub #37): the system prompts every AI feature sends - each editable, with its versions and a
    revert to the shipped default. The feature list is embedded for the first paint; a prompt loads when picked."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_ai_prompts_view_route', cid=caseid))

    from app.business.ai_prompts import list_state
    return render_template('manage_ai_prompts.html', form=FlaskForm(), ai_prompts_state=list_state())


@manage_settings_pages_blueprint.route('/manage/guest-portal', methods=['GET'])
@ac_requires(Permissions.server_administrator, no_cid_required=True)
def manage_guest_portal_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng guests: tunnel mode (quick / named), public hostname, tunnel
    token (write-only) and the portal agent's live status."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_guest_portal_view_route', cid=caseid))

    return render_template('manage_guest_portal.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/asset-flags', methods=['GET'])
@ac_requires(Permissions.asset_flags_manage, Permissions.server_administrator, no_cid_required=True)
def manage_asset_flags_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng 2026-11-07: the asset flags analysts set on case assets (name, colour, icon, kind,
    reason / decision requirements, order, presets)."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_asset_flags_view_route', cid=caseid))

    return render_template('manage_asset_flags.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/graph-relations', methods=['GET'])
@ac_requires(Permissions.graph_relations_manage, Permissions.server_administrator, no_cid_required=True)
def manage_graph_relations_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng 2026-12-03: the relation types analysts draw on the case Graph tab (label, name, direction, colour,
    line style, STIX relationship, order); the fifteen built-ins cannot be deleted."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_graph_relations_view_route', cid=caseid))

    return render_template('manage_graph_relations.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/webhooks', methods=['GET'])
@ac_requires(Permissions.server_administrator, no_cid_required=True)
def manage_webhooks_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng 2026-12-14: IRIS's own webhooks - which events call which address, with what, and the log of what was
    sent. Drawn by manage.webhooks.js from /api/v2/manage/webhooks."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_webhooks_view_route', cid=caseid))

    return render_template('manage_webhooks.html', form=FlaskForm())


@manage_settings_pages_blueprint.route('/manage/ai-workflows', methods=['GET'])
@ac_requires(Permissions.ai_workflows_manage, Permissions.server_administrator, no_cid_required=True)
def manage_ai_workflows_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng 2026-12-16: AI workflows - the list, the graph editor, versions, test runs and the runs' inspector,
    drawn by manage.ai_workflows.js from /api/v2/manage/ai-workflows. The vocabulary, the switch of every workflow
    and whether the viewer may change it are in the page. `?workflow=<id>|new&tab=<tab>&run=<id>` opens the editor
    (a failed run's webhook links there); `?view=runs[&run=<id>]` the page of every run, `?view=library` the library
    (2026-12-18)."""
    if url_redir:
        keep = {}
        for key in ('workflow', 'run'):
            value = request.args.get(key)
            if isinstance(value, str) and ((value.isdecimal() and len(value) <= 18) or (key == 'workflow' and value == 'new')):
                keep[key] = value
        tab = request.args.get('tab')
        if tab in ('graph', 'settings', 'versions', 'runs'):
            keep['tab'] = tab
        if request.args.get('view') in ('runs', 'library'):     # the Runs page; the library dialog (2026-12-18)
            keep['view'] = request.args.get('view')
        return redirect(url_for('manage_settings_pages.manage_ai_workflows_view_route', cid=caseid, **keep))

    from app.business import ai_workflows as awf
    from app.iris_engine.access_control.utils import ac_current_user_has_permission
    page = {'vocab': awf.vocab(), 'settings': awf.settings(),
            'can_admin': bool(ac_current_user_has_permission(Permissions.server_administrator))}
    return render_template('manage_ai_workflows.html', form=FlaskForm(), page=page)


@manage_settings_pages_blueprint.route('/manage/ai-keystore', methods=['GET'])
@ac_requires(Permissions.ai_workflows_manage, Permissions.server_administrator, no_cid_required=True)
def manage_ai_keystore_view_route(caseid, url_redir) -> Union[str, Response]:
    """iris-ng 2026-12-19: the keystore - values workflows and webhooks read as {{ key('NAME') }}, drawn by
    manage.ai_keystore.js from /api/v2/manage/ai-keystore. The rows and what the viewer may do are in the page."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_ai_keystore_view_route', cid=caseid))

    from flask_login import current_user
    from app.business import ai_keystore as aks
    from app.iris_engine.access_control.utils import ac_current_user_has_permission
    admin = bool(ac_current_user_has_permission(Permissions.server_administrator))
    page = dict(aks.page_data(current_user.id, admin), entries=aks.list_rows(current_user.id, admin))
    return render_template('manage_ai_keystore.html', form=FlaskForm(), page=page)


@manage_settings_pages_blueprint.route('/manage/war-room-teams', methods=['GET'])
@ac_requires(Permissions.server_administrator, no_cid_required=True)
def manage_war_room_teams_view_route(caseid, url_redir) -> Union[str, Response]:
    """#115: org-wide default @-mention teams seeded into every new war room."""
    if url_redir:
        return redirect(url_for('manage_settings_pages.manage_war_room_teams_view_route', cid=caseid))

    return render_template('manage_war_room_teams.html', form=FlaskForm())
