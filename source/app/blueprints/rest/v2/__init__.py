from flask import Blueprint

from app.blueprints.rest.v2.auth import auth_blueprint
from app.blueprints.rest.v2.tasks import tasks_blueprint
from app.blueprints.rest.v2.iocs import iocs_blueprint
from app.blueprints.rest.v2.assets import assets_blueprint
from app.blueprints.rest.v2.alerts import alerts_blueprint
from app.blueprints.rest.v2.dashboard import dashboard_blueprint
from app.blueprints.rest.v2.cases import cases_blueprint
from app.blueprints.rest.v2.misp_tags import misp_tags_blueprint
from app.blueprints.rest.v2.ai_jobs import ai_jobs_blueprint
from app.blueprints.rest.v2.teams import teams_blueprint
from app.blueprints.rest.v2.correlation import correlation_blueprint
from app.blueprints.rest.v2.mail import mail_blueprint
from app.blueprints.rest.v2.alert_clusters import alert_clusters_blueprint
from app.blueprints.rest.v2.flows import flows_blueprint
from app.blueprints.rest.v2.customer_assets import customer_assets_blueprint
from app.blueprints.rest.v2.vulnerabilities import vulnerabilities_blueprint
from app.blueprints.rest.v2.asset_flags import asset_flags_blueprint
from app.blueprints.rest.v2.war_room_board import war_room_board_blueprint
from app.blueprints.rest.v2.war_room_scope import war_room_scope_blueprint
from app.blueprints.rest.v2.case_queue import case_queue_blueprint
from app.blueprints.rest.v2.custom_dashboards import custom_dashboards_blueprint
from app.blueprints.rest.v2.alert_queue import alert_queue_blueprint
from app.blueprints.rest.v2.war_room_stream import war_room_stream_blueprint
from app.blueprints.rest.v2.war_room_datastore import war_room_datastore_blueprint
from app.blueprints.rest.v2.notifications import notifications_blueprint
from app.blueprints.rest.v2.war_rooms import war_rooms_blueprint
from app.blueprints.rest.v2.sponsor import sponsor_blueprint
from app.blueprints.rest.v2.updates import updates_blueprint
from app.blueprints.rest.v2.help import help_blueprint as help_rest_blueprint
from app.blueprints.rest.v2.tutorials import tutorials_blueprint
from app.blueprints.rest.v2.case_graph import case_graph_blueprint
from app.blueprints.rest.v2.webhooks import webhooks_blueprint
from app.blueprints.rest.v2.ai_workflows import ai_workflows_blueprint
from app.blueprints.rest.v2.ai_workflows import ai_workflows_manage_blueprint
from app.blueprints.rest.v2.ai_suggestions import ai_suggestions_blueprint
from app.blueprints.rest.v2.ai_keystore import ai_keystore_blueprint


# Create root /api/v2 blueprint
rest_v2_blueprint = Blueprint("rest_v2", __name__, url_prefix="/api/v2")


# Register child blueprints
rest_v2_blueprint.register_blueprint(cases_blueprint)
rest_v2_blueprint.register_blueprint(auth_blueprint)
rest_v2_blueprint.register_blueprint(tasks_blueprint)
rest_v2_blueprint.register_blueprint(iocs_blueprint)
rest_v2_blueprint.register_blueprint(assets_blueprint)
rest_v2_blueprint.register_blueprint(alerts_blueprint)
rest_v2_blueprint.register_blueprint(dashboard_blueprint)
rest_v2_blueprint.register_blueprint(misp_tags_blueprint)
rest_v2_blueprint.register_blueprint(sponsor_blueprint)
rest_v2_blueprint.register_blueprint(updates_blueprint)
rest_v2_blueprint.register_blueprint(ai_jobs_blueprint)
rest_v2_blueprint.register_blueprint(teams_blueprint)
rest_v2_blueprint.register_blueprint(correlation_blueprint)
rest_v2_blueprint.register_blueprint(mail_blueprint)
rest_v2_blueprint.register_blueprint(alert_clusters_blueprint)
rest_v2_blueprint.register_blueprint(flows_blueprint)
rest_v2_blueprint.register_blueprint(customer_assets_blueprint)
rest_v2_blueprint.register_blueprint(vulnerabilities_blueprint)
rest_v2_blueprint.register_blueprint(asset_flags_blueprint)
rest_v2_blueprint.register_blueprint(war_room_board_blueprint)
rest_v2_blueprint.register_blueprint(war_room_scope_blueprint)
rest_v2_blueprint.register_blueprint(case_queue_blueprint)
rest_v2_blueprint.register_blueprint(custom_dashboards_blueprint)
rest_v2_blueprint.register_blueprint(alert_queue_blueprint)
rest_v2_blueprint.register_blueprint(war_room_stream_blueprint)
rest_v2_blueprint.register_blueprint(war_room_datastore_blueprint)
rest_v2_blueprint.register_blueprint(notifications_blueprint)
rest_v2_blueprint.register_blueprint(war_rooms_blueprint)
rest_v2_blueprint.register_blueprint(help_rest_blueprint)
rest_v2_blueprint.register_blueprint(tutorials_blueprint)
rest_v2_blueprint.register_blueprint(case_graph_blueprint)
rest_v2_blueprint.register_blueprint(webhooks_blueprint)
rest_v2_blueprint.register_blueprint(ai_workflows_manage_blueprint)
rest_v2_blueprint.register_blueprint(ai_workflows_blueprint)
rest_v2_blueprint.register_blueprint(ai_suggestions_blueprint)
rest_v2_blueprint.register_blueprint(ai_keystore_blueprint)
