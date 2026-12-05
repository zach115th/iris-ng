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

"""Case graph REST (iris-ng 2026-12-03).

  /api/v2/manage/graph-relations                  GET (any user; ?counts=true adds in_use_count for those who
                                                  manage them) / POST (graph_relations_manage or administrator)
  /api/v2/manage/graph-relations/vocab            GET
  /api/v2/manage/graph-relations/<id>             PUT / DELETE (graph_relations_manage or administrator)
  /api/v2/manage/graph-relations/reorder          POST {ids} (graph_relations_manage or administrator)
  /api/v2/cases/<cid>/graph                       GET ?layers=events,evidence,notes,alerts,cases,vulnerabilities
                                                  (case read access)
  /api/v2/cases/<cid>/graph/events                GET ?q=words | #<id>: timeline events for the relation dialogs'
                                                  picker, newest first (case read access)
  /api/v2/cases/<cid>/graph/relations             POST {type, source: {kind, id}, target: {kind, id}, note?,
                                                  status?, origin?, confidence?, events?} (full access)
  /api/v2/cases/<cid>/graph/relations/<rid>       GET (read) / PUT {type?, note?, status?, confidence?, swap?,
                                                  events?, expect?} / DELETE ?expect=<stamp>&restore=true (full
                                                  access; `expect` refused 409 `changed` when the relation changed
                                                  since, `restore` answers {restore: <signed snapshot>})
  /api/v2/cases/<cid>/graph/relations/materialise POST {source: {kind, id}, target: {kind, id}, note?}: store a
                                                  derived "Seen together" pair with its events (full access)
  /api/v2/cases/<cid>/graph/tags                  POST {objects: ["asset:<id>" | "ioc:<id>"], tag} (full access)
  /api/v2/cases/<cid>/graph/paste-indicators      POST {asset: "asset:<id>", text, dry_run: true} = the preview;
                                                  POST {asset, items: [{value, type_id}], tlp_id, relation_type?,
                                                  direction?} = create the IOCs and join them (full access)
  /api/v2/cases/<cid>/graph/stix                  GET: STIX 2.1 bundle (case read access; X-IRIS-TLP-Withheld,
                                                  X-IRIS-Relations-Withheld)
  (iris-ng 2026-12-05, slice 2)
  /api/v2/cases/<cid>/graph/nodes                 POST {kind, label, note?}: a free node (full access)
  /api/v2/cases/<cid>/graph/nodes/<nid>           GET (read) / PUT {kind?, label?, note?, expect?} / DELETE
                                                  ?expect=&restore=true (full access; deletes its relations too)
  /api/v2/cases/<cid>/graph/views                 GET (read: the list, without each view's JSON) / POST {name, view,
                                                  is_default?} (read access; is_default needs full access)
  /api/v2/cases/<cid>/graph/views/<vid>           GET (read) / PUT {name?, view?, is_default?} / DELETE (its author
                                                  or full access)
  /api/v2/cases/<cid>/graph/restore               POST {restore}: brings back what a delete's snapshot holds, as new
                                                  rows (full access)
  /api/v2/cases/<cid>/graph/gaps                  GET: the Insights' gaps (read access)
  /api/v2/cases/<cid>/graph/ai/suggestions        POST ?sync=true: AI relation suggestions stored as pending (full
                                                  access; 202 + task_id, poll GET /api/v2/ai/jobs/<task_id>)

The legacy GET /case/graph/getdata is unchanged. A guest (portal) session reaches none of these routes.
"""

from flask import Blueprint
from flask import Response
from flask import request
from flask_login import current_user

from app import db
from app.blueprints.access_controls import ac_api_requires
from app.blueprints.access_controls import ac_api_return_access_denied
from app.blueprints.responses import response
from app.blueprints.responses import response_error
from app.blueprints.rest.endpoints import response_api_created
from app.blueprints.rest.endpoints import response_api_deleted
from app.blueprints.rest.endpoints import response_api_not_found
from app.blueprints.rest.endpoints import response_api_success
from app.blueprints.rest.parsing import parse_boolean
from app.business import case_graph as cg
from app.business import case_graph_insights as insights
from app.business import case_graph_nodes as gnodes
from app.business import case_graph_undo as undo
from app.business import case_graph_views as gviews
from app.business import graph_relation_types as grt
from app.business.graph_relation_types import GraphError
from app.datamgmt.manage.manage_access_control_db import user_has_client_access
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.access_control.utils import ac_fast_check_current_user_has_case_access
from app.iris_engine.access_control.utils import ac_get_fast_user_cases_access
from app.iris_engine.utils.tracker import track_activity
from app.models import graph_relation_vocab as gv
from app.models.authorization import CaseAccessLevel
from app.models.authorization import Permissions
from app.models.cases import Cases
from app.models.models import CaseGraphRelation
from app.models.models import GraphRelationType

case_graph_blueprint = Blueprint('case_graph_rest_v2', __name__)


def _err(e):
    return response_error(e.message, data=e.data, status=e.status)


def _json():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


def _can_manage():
    return (ac_current_user_has_permission(Permissions.graph_relations_manage)
            or ac_current_user_has_permission(Permissions.server_administrator))


def _manage_only():
    if not _can_manage():
        return response_error('Changing the graph relation types needs the graph_relations_manage permission.',
                              status=403)
    return None


# ================================================================= relation types

@case_graph_blueprint.route('/manage/graph-relations', methods=['GET'])
@ac_api_requires()
def list_relation_types():
    wanted = (request.args.get('counts') or '').lower() == 'true'
    return response_api_success(grt.list_types(with_counts=wanted and bool(_can_manage())))


@case_graph_blueprint.route('/manage/graph-relations/vocab', methods=['GET'])
@ac_api_requires()
def relation_type_vocab():
    out = grt.vocab()
    out['can_manage'] = bool(_can_manage())
    return response_api_success(out)


@case_graph_blueprint.route('/manage/graph-relations', methods=['POST'])
@ac_api_requires()
def create_relation_type():
    denied = _manage_only()
    if denied is not None:
        return denied
    try:
        t = grt.create_type(_json(), current_user.id)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('created graph relation type "%s"' % t.label, ctx_less=True)
    return response_api_created(grt.type_row(t, 0))


@case_graph_blueprint.route('/manage/graph-relations/reorder', methods=['POST'])
@ac_api_requires()
def reorder_relation_types():
    denied = _manage_only()
    if denied is not None:
        return denied
    try:
        grt.reorder(_json().get('ids'))
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('reordered the graph relation types', ctx_less=True)
    return response_api_success(grt.list_types(with_counts=True))


@case_graph_blueprint.route('/manage/graph-relations/<int:type_id>', methods=['PUT'])
@ac_api_requires()
def update_relation_type(type_id):
    denied = _manage_only()
    if denied is not None:
        return denied
    t = db.session.get(GraphRelationType, type_id)
    if t is None:
        return response_api_not_found()
    try:
        grt.update_type(t, _json(), current_user.id)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('updated graph relation type "%s"' % t.label, ctx_less=True)
    return response_api_success([r for r in grt.list_types(with_counts=True) if r['id'] == t.id][0])


@case_graph_blueprint.route('/manage/graph-relations/<int:type_id>', methods=['DELETE'])
@ac_api_requires()
def delete_relation_type(type_id):
    denied = _manage_only()
    if denied is not None:
        return denied
    t = db.session.get(GraphRelationType, type_id)
    if t is None:
        return response_api_not_found()
    label = t.label
    try:
        grt.delete_type(t)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('deleted graph relation type "%s"' % label, ctx_less=True)
    return response_api_deleted()


# ================================================================= the case graph

def _case_or_none(cid):
    """The case, checked to exist BEFORE any access check (an administrator's check passes for any id)."""
    return db.session.get(Cases, cid)


def _case_read(cid):
    return ac_fast_check_current_user_has_case_access(cid, [CaseAccessLevel.read_only, CaseAccessLevel.full_access])


def _case_write(cid):
    return ac_fast_check_current_user_has_case_access(cid, [CaseAccessLevel.full_access])


def _relation(cid, rid):
    rel = db.session.get(CaseGraphRelation, rid)
    return rel if rel is not None and rel.case_id == cid else None


def _wants_restore():
    return (request.args.get('restore') or '').lower() == 'true'


@case_graph_blueprint.route('/cases/<int:cid>/graph', methods=['GET'])
@ac_api_requires()
def get_case_graph(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    layers = [x.strip() for x in (request.args.get('layers') or '').split(',') if x.strip() in gv.LAYERS]
    viewer_cases = ac_get_fast_user_cases_access(current_user.id)
    payload = cg.graph_payload(
        cid, viewer_cases, layers=layers,
        alerts_allowed=bool(ac_current_user_has_permission(Permissions.alerts_read)),
        can_edit=bool(_case_write(cid)),
        customer_allowed=lambda customer_id: user_has_client_access(current_user.id, customer_id),
        viewer_id=current_user.id)
    return response_api_success(payload)


@case_graph_blueprint.route('/cases/<int:cid>/graph/events', methods=['GET'])
@ac_api_requires()
def search_case_graph_events(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    try:
        return response_api_success(cg.search_events(cid, request.args.get('q', '')))
    except GraphError as e:
        return _err(e)


@case_graph_blueprint.route('/cases/<int:cid>/graph/relations', methods=['POST'])
@ac_api_requires()
def create_case_relation(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    try:
        rel = cg.create_relation(cid, _json(), current_user.id)
        text = cg.describe(rel, cg.object_labels(cid))
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('added graph relation %s' % text, caseid=cid)
    return response_api_created(cg.relation_row(rel, cg.user_names([rel.created_by_id])))


@case_graph_blueprint.route('/cases/<int:cid>/graph/relations/<int:rid>', methods=['GET'])
@ac_api_requires()
def get_case_relation(cid, rid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    rel = _relation(cid, rid)
    if rel is None:
        return response_api_not_found()
    return response_api_success(cg.relation_row(rel, cg.user_names([rel.created_by_id, rel.reviewed_by_id])))


@case_graph_blueprint.route('/cases/<int:cid>/graph/relations/<int:rid>', methods=['PUT'])
@ac_api_requires()
def update_case_relation(cid, rid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    rel = _relation(cid, rid)
    if rel is None:
        return response_api_not_found()
    try:
        cg.update_relation(rel, _json(), current_user.id)
        text = cg.describe(rel, cg.object_labels(cid))
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('updated graph relation %s' % text, caseid=cid)
    return response_api_success(cg.relation_row(rel, cg.user_names([rel.created_by_id, rel.reviewed_by_id])))


@case_graph_blueprint.route('/cases/<int:cid>/graph/relations/<int:rid>', methods=['DELETE'])
@ac_api_requires()
def delete_case_relation(cid, rid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    rel = _relation(cid, rid)
    if rel is None:
        return response_api_not_found()
    text = cg.describe(rel, cg.object_labels(cid))
    try:
        cg.check_expect(rel, request.args.get('expect'))
        token = undo.sign_relations(cid, [rel]) if _wants_restore() else None
        cg.delete_relation(rel)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('deleted graph relation %s' % text, caseid=cid)
    if token is not None:
        return response_api_success({'restore': token})
    return response_api_deleted()


@case_graph_blueprint.route('/cases/<int:cid>/graph/relations/materialise', methods=['POST'])
@ac_api_requires()
def materialise_case_relation(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    try:
        rel = cg.materialise_relation(cid, _json(), current_user.id)
        text = cg.describe(rel, cg.object_labels(cid))
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('stored graph relation %s from the timeline' % text, caseid=cid)
    return response_api_created(cg.relation_row(rel, cg.user_names([rel.created_by_id])))


@case_graph_blueprint.route('/cases/<int:cid>/graph/tags', methods=['POST'])
@ac_api_requires()
def tag_case_graph_objects(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    try:
        out = cg.add_tag(cid, _json())
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    if out['changed']:
        track_activity('added tag "%s" to %d object(s) from the graph' % (out['tag'], len(out['changed'])),
                       caseid=cid)
    return response_api_success(out)


@case_graph_blueprint.route('/cases/<int:cid>/graph/paste-indicators', methods=['POST'])
@ac_api_requires()
def paste_case_graph_indicators(cid):
    from app.business import indicator_paste
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    body = _json()
    try:
        if body.get('dry_run') is True:
            return response_api_success(indicator_paste.preview(cid, body))
        out = indicator_paste.commit(cid, body, current_user.id)
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    if out['created'] or out['linked']:
        labels = cg.object_labels(cid)
        track_activity('pasted %d indicator(s) on asset "%s" from the graph: %d IOC(s) created, %d joined' % (
            len(out['results']), labels.get(out['asset'], out['asset']), out['created'], out['linked']),
            caseid=cid)
    return response_api_success(out)


@case_graph_blueprint.route('/cases/<int:cid>/graph/stix', methods=['GET'])
@ac_api_requires()
def export_case_graph_stix(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    body, withheld_iocs, withheld_rel = cg.stix_json(cid)
    resp = Response(body, mimetype='application/json')
    resp.headers['Content-Disposition'] = 'attachment; filename="case-%d-graph-stix21.json"' % cid
    resp.headers['X-IRIS-TLP-Withheld'] = str(withheld_iocs)
    resp.headers['X-IRIS-Relations-Withheld'] = str(withheld_rel)
    return resp


# ================================================================= free nodes (iris-ng 2026-12-05)

def _node_row(node):
    return gnodes.node_object(node, cg.user_names([node.created_by_id]))


def _node(cid, nid):
    return gnodes.node_by_id(cid, nid)


@case_graph_blueprint.route('/cases/<int:cid>/graph/nodes', methods=['POST'])
@ac_api_requires()
def create_case_graph_node(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    try:
        node = gnodes.create_node(cid, _json(), current_user.id)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('added graph node "%s" (%s)' % (node.label, gv.NODE_KIND_LABELS.get(node.kind, node.kind)),
                   caseid=cid)
    return response_api_created(_node_row(node))


@case_graph_blueprint.route('/cases/<int:cid>/graph/nodes/<int:nid>', methods=['GET'])
@ac_api_requires()
def get_case_graph_node(cid, nid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    node = _node(cid, nid)
    if node is None:
        return response_api_not_found()
    return response_api_success(_node_row(node))


@case_graph_blueprint.route('/cases/<int:cid>/graph/nodes/<int:nid>', methods=['PUT'])
@ac_api_requires()
def update_case_graph_node(cid, nid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    node = _node(cid, nid)
    if node is None:
        return response_api_not_found()
    try:
        gnodes.update_node(node, _json(), current_user.id)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('updated graph node "%s"' % node.label, caseid=cid)
    return response_api_success(_node_row(node))


@case_graph_blueprint.route('/cases/<int:cid>/graph/nodes/<int:nid>', methods=['DELETE'])
@ac_api_requires()
def delete_case_graph_node(cid, nid):
    from app.datamgmt.case import case_graph_relations_db as gdb
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    node = _node(cid, nid)
    if node is None:
        return response_api_not_found()
    label = node.label
    try:
        cg.check_expect(node, request.args.get('expect'))
        token = undo.sign_relations(cid, gdb.node_relations(node.id), node=node) if _wants_restore() else None
        count = gnodes.delete_node(node)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('deleted graph node "%s" and its %d relation(s)' % (label, count), caseid=cid)
    if token is not None:
        return response_api_success({'restore': token, 'relations_deleted': count})
    return response_api_deleted()


# ================================================================= undo: bring back a delete (iris-ng 2026-12-05)

@case_graph_blueprint.route('/cases/<int:cid>/graph/restore', methods=['POST'])
@ac_api_requires()
def restore_case_graph(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    try:
        out = undo.restore(cid, _json().get('restore'), current_user.id)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    rels = {r.id: r for r in CaseGraphRelation.query.filter(
        CaseGraphRelation.id.in_([x['new'] for x in out['relations']] or [0])).all()}
    users = cg.user_names([r.created_by_id for r in rels.values()] + [r.reviewed_by_id for r in rels.values()])
    for x in out['relations']:
        x['row'] = cg.relation_row(rels[x['new']], users)
    if out['node'] is not None:
        out['node_row'] = _node_row(gnodes.node_by_id(cid, out['node']))
    track_activity('undid a graph delete: %d relation(s)%s brought back' % (
        len(out['relations']), ' and a node' if out['node'] is not None else ''), caseid=cid)
    return response_api_success(out)


# ================================================================= saved views (iris-ng 2026-12-05)

def _view(cid, vid):
    return gviews.view_by_id(cid, vid)


@case_graph_blueprint.route('/cases/<int:cid>/graph/views', methods=['GET'])
@ac_api_requires()
def list_case_graph_views(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    return response_api_success(gviews.list_views(cid, current_user.id, bool(_case_write(cid))))


@case_graph_blueprint.route('/cases/<int:cid>/graph/views', methods=['POST'])
@ac_api_requires()
def create_case_graph_view(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    full = bool(_case_write(cid))
    try:
        row = gviews.create_view(cid, _json(), current_user.id, full)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('saved graph view "%s"' % row.name, caseid=cid)
    return response_api_created(gviews.view_row(row, cg.user_names([row.created_by_id]), current_user.id, full))


@case_graph_blueprint.route('/cases/<int:cid>/graph/views/<int:vid>', methods=['GET'])
@ac_api_requires()
def get_case_graph_view(cid, vid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    row = _view(cid, vid)
    if row is None:
        return response_api_not_found()
    return response_api_success(gviews.view_row(row, cg.user_names([row.created_by_id, row.updated_by_id]),
                                                current_user.id, bool(_case_write(cid))))


@case_graph_blueprint.route('/cases/<int:cid>/graph/views/<int:vid>', methods=['PUT'])
@ac_api_requires()
def update_case_graph_view(cid, vid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    row = _view(cid, vid)
    if row is None:
        return response_api_not_found()
    full = bool(_case_write(cid))
    try:
        gviews.update_view(row, _json(), current_user.id, full)
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('updated graph view "%s"' % row.name, caseid=cid)
    return response_api_success(gviews.view_row(row, cg.user_names([row.created_by_id, row.updated_by_id]),
                                                current_user.id, full))


@case_graph_blueprint.route('/cases/<int:cid>/graph/views/<int:vid>', methods=['DELETE'])
@ac_api_requires()
def delete_case_graph_view(cid, vid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    row = _view(cid, vid)
    if row is None:
        return response_api_not_found()
    name = row.name
    try:
        gviews.delete_view(row, current_user.id, bool(_case_write(cid)))
        db.session.commit()
    except GraphError as e:
        db.session.rollback()
        return _err(e)
    track_activity('deleted graph view "%s"' % name, caseid=cid)
    return response_api_deleted()


# ================================================================= Insights (iris-ng 2026-12-05)

@case_graph_blueprint.route('/cases/<int:cid>/graph/gaps', methods=['GET'])
@ac_api_requires()
def case_graph_gaps(cid):
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_read(cid):
        return ac_api_return_access_denied(caseid=cid)
    return response_api_success(insights.gaps(cid))


@case_graph_blueprint.route('/cases/<int:cid>/graph/ai/suggestions', methods=['POST'])
@ac_api_requires()
def case_graph_ai_suggestions(cid):
    """AI relation suggestions, stored as pending relations of origin `ai`. Async by default: 202 + task_id, poll
    GET /api/v2/ai/jobs/<task_id>; ?sync=true runs inline."""
    from app.iris_engine.ai.ai_jobs import AiJobError
    from app.iris_engine.ai.ai_jobs import enqueue_ai_job
    if _case_or_none(cid) is None:
        return response_api_not_found()
    if not _case_write(cid):
        return ac_api_return_access_denied(caseid=cid)
    if request.args.get('sync', False, type=parse_boolean):
        from app.iris_engine.ai.graph_suggester import GraphSuggesterError
        from app.iris_engine.ai.graph_suggester import suggest_relations
        try:
            return response_api_success(suggest_relations(cid, actor_id=current_user.id))
        except GraphSuggesterError as exc:
            return response_error(str(exc))
    try:
        job = enqueue_ai_job(feature='graph_suggester', case_id=cid, user_id=current_user.id,
                             params={'actor_id': current_user.id})
    except AiJobError as exc:
        return response_error(str(exc))
    return response(202, data={'task_id': job.task_id, 'state': job.state, 'feature': job.feature})
