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

"""War rooms REST surface (iris-ng v2, Phase 6).

Access model: room visibility = membership (server_administrator sees all,
elevated to lead). A NON-member gets 404 on every room route — room existence
is data. A member with an insufficient role gets a 400 with the reason.
No new permission bits (project rule); roles are row-level.

Case attach requires the ACTOR to have access to that case; the room stream
filters case activity per VIEWER by case ACL (membership does not grant case
access — v1 decision).

iris-ng guests (maintainer decisions 2026-09-30): a guest takes part at full
responder level on everything that belongs to the room, and every case
attached to the room is shared with its guests read-only (attaching is the
sharing act). Guests never manage membership, room settings, correlation,
exports or any AI feature — those routes keep the default deny.
"""

import json

from flask import Blueprint
from flask import Response
from flask import g as flask_g
from flask import request
from flask_login import current_user

from app import db
from app.blueprints.access_controls import ac_api_requires  # noqa: F401 (non-room routes)
from app.blueprints.access_controls import ac_room_api_requires
from app.blueprints.access_controls import current_room_principal
from app.blueprints.responses import response_error
from app.blueprints.rest.endpoints import response
from app.blueprints.rest.endpoints import response_api_error
from app.blueprints.rest.endpoints import response_api_not_found
from app.blueprints.rest.endpoints import response_api_success
from app.business import war_room_categories as wcat
from app.business.errors import BusinessProcessingError
from app.business.war_rooms import ClusterAlreadyPromoted
from app.business.war_rooms import archive_room
from app.business.war_rooms import restore_room
from app.business.war_rooms import add_member
from app.business.war_rooms import actor_label
from app.business.war_rooms import add_message
from app.business.war_rooms import set_room_status
from app.business.war_rooms import promote_cluster_to_room
from app.business.war_rooms import attach_case
from app.business.war_rooms import create_room
from app.business.war_rooms import delete_room
from app.business.war_rooms import create_sitrep
from app.business.war_rooms import delete_sitrep
from app.business.war_rooms import detach_case
from app.business.war_rooms import get_room
from app.business.war_rooms import get_sitrep
from app.business.war_rooms import list_messages
from app.business.war_rooms import list_sitreps
from app.business.war_rooms import publish_sitrep
from app.business.war_rooms import sitrep_revisions
from app.business.war_rooms import update_sitrep
from app.business.war_rooms import remove_member
from app.business.war_rooms import role_at_least
from app.business.war_rooms import rooms_for_user
from app.business.war_rooms import set_member_role
from app.business.war_rooms import update_room
from app.business.war_rooms import user_room_role
from app.business.war_rooms import effective_guest_role
from app.business.war_rooms import effective_user_role
from app.business.war_rooms import highest_role
from app.business.war_rooms import room_team_roles
from app.business.war_rooms import user_team_roles_by_room
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.iris_engine.access_control.utils import ac_fast_check_user_has_case_access
from app.iris_engine.access_control.utils import ac_get_fast_user_cases_access
from app.models.authorization import CaseAccessLevel
from app.models.authorization import Permissions
from app.models.cases import Cases
from app.iris_engine.utils.tracker import track_activity
from app.models.models import WarRoom
from app.models.models import WarRoomCaseLink
from app.models.models import WarRoomMember

war_rooms_blueprint = Blueprint('rest_v2_war_rooms', __name__)


def _iso(dt):
    if dt is None:
        return None
    return dt.isoformat() + ('Z' if dt.tzinfo is None else '')


def _principal():
    return current_room_principal()


def _uid():
    """The acting USER id — None when the principal is a guest (authorship
    columns then carry the guest id instead)."""
    p = _principal()
    return p.user_id if p is not None else current_user.id


def _gid():
    p = _principal()
    return p.guest_id if p is not None else None


def _is_guest():
    p = _principal()
    return p is not None and p.is_guest


def _my_role(room):
    return 'guest' if _is_guest() else effective_user_role(room.id, current_user.id)


def _resolve(room_id, min_role, guests=False):
    """(room, effective_role, error_response). Non-members 404 — existence is
    data; members below min_role get a 400 with the reason (the v2 error
    helper is 400-only by design).

    iris-ng guests: a portal session is admitted ONLY when the route passes
    `guests=True` (deny by default), only for the room it is bound to, and
    always at most a `responder` — never a lead.

    GitHub #196: the role is the EFFECTIVE one - a member's own raised by the roles of their teams, a guest's own
    (observer or responder) raised by theirs, capped at responder. A non-member holding war_rooms_read_all
    reads the room as an observer and may only GET (`flask_g.room_reads_only`); a server administrator is a
    lead in every room, as before."""
    room = get_room(room_id)
    if room is None:
        return None, None, response_api_not_found()
    p = _principal()
    if p is not None and p.is_guest:
        if p.guest is None or p.guest.room_id != room.id:
            return None, None, response_api_not_found()
        if not guests:
            return None, None, response_error('Guests cannot do this in the room', status=403)
        guest_role = effective_guest_role(p.guest)
        if not role_at_least(guest_role, min_role):
            return None, None, response_api_error('Insufficient room role')
        return room, guest_role, None
    role = effective_user_role(room_id, current_user.id)
    if role is None:
        if ac_current_user_has_permission(Permissions.server_administrator):
            role = 'lead'
        elif ac_current_user_has_permission(Permissions.war_rooms_read_all):
            if request.method not in ('GET', 'HEAD'):
                return None, None, response_error(
                    'You can read this room but are not a member of it: a lead can add you.', status=403)
            flask_g.room_reads_only = True
            role = 'observer'
        else:
            return None, None, response_api_not_found()
    if not role_at_least(role, min_role):
        return None, None, response_api_error('Insufficient room role')
    return room, role, None


def _room_row(room, role=None):
    from app.business.war_room_guests import portal_base
    from app.business.war_rooms import room_slug
    slug = room_slug(room)
    base, source = portal_base(request.url_root)
    return {
        'id': room.id, 'uuid': str(room.room_uuid), 'name': room.name,
        'slug': slug,
        # Guest-portal addresses: the always-valid form and, when the base is a
        # real portal hostname (Settings or a running tunnel), the short form
        # the portal nginx block rewrites (rooms.example.com/<slug>).
        'portal_room_url': f'{base}/portal/r/{slug}',
        'portal_room_short': (f'{base}/{slug}' if source != 'browser' else None),
        'portal_base_source': source,
        'description': room.description, 'summary': room.summary,
        'status': room.status, 'severity': room.severity,
        'source_cluster_id': room.source_cluster_id,
        'campaign_tag': room.campaign_tag,
        'created_by': room.created_by,
        'created_by_name': room.creator.name if room.creator else None,
        'created_at': _iso(room.created_at),
        # iris-ng 2026-11-10: closed_at is when the room was closed (the column's historic name is archived_at);
        # archived / archived_at describe the separate archive flag (the room keeps its state).
        'closed_at': _iso(room.archived_at),
        'archived': room.archived_on is not None,
        'archived_at': _iso(room.archived_on),
        'archived_by_name': room.archiver.name if room.archiver else None,
        'category_id': room.category_id,
        'category_name': room.category.name if room.category else None,
        'my_role': role,
        'member_count': WarRoomMember.query.filter_by(room_id=room.id).count(),
        'case_count': WarRoomCaseLink.query.filter_by(room_id=room.id).count(),
    }


def _member_row(m, team_roles=None):
    # GitHub #196: `role` is the member's own; `effective_role` the one they act with, raised by
    # `team_role` (the highest role their teams carry, given by the teams named in `team_role_from`).
    team_role, team_names = (team_roles or {}).get(m.user_id, (None, []))
    return {
        'user_id': m.user_id,
        'user_name': m.user.name if m.user else 'deleted user',
        'user_login': m.user.user if m.user else None,
        'role': m.role, 'added_at': _iso(m.added_at),
        'team_role': team_role, 'team_role_from': list(team_names),
        'effective_role': highest_role(m.role, team_role),
    }


def _message_row(m):
    from app.business.war_rooms import actor_label
    return {
        'id': m.id, 'user_id': m.user_id,
        'user_name': actor_label(m.user, m.guest),
        'guest_id': m.guest_id, 'is_guest': m.guest_id is not None,
        'content': m.content, 'created_at': _iso(m.created_at),
        'topic': m.topic, 'msg_kind': m.kind, 'parent_id': m.parent_id,
        'thread_title': m.thread_title, 'pinned': m.pinned,
    }


# ------------------------------------------------------------------- rooms

@war_rooms_blueprint.route('/war-rooms', methods=['GET'])
@ac_room_api_requires()
def list_war_rooms():
    # Every status is returned; the page filters client-side via the v3
    # chips (All / Open / Active / Standby / Closed). iris-ng 2026-11-10:
    # archived rooms too (`archived`), unless ?archived=0 or ?archived=1;
    # `can_manage` = this viewer may archive, restore and file the room.
    # GitHub #196: war_rooms_read_all lists every room too (reading only); a member's role is the effective one.
    is_admin = ac_current_user_has_permission(Permissions.server_administrator)
    all_rooms = is_admin or ac_current_user_has_permission(Permissions.war_rooms_read_all)
    rows = rooms_for_user(current_user.id, all_rooms=all_rooms)
    team_roles = user_team_roles_by_room(current_user.id)
    rows = [(room, highest_role(role, team_roles.get(room.id)) if role else None) for room, role in rows]
    wanted = request.args.get('archived', 'any')
    if wanted in ('0', 'false'):
        rows = [(room, role) for room, role in rows if room.archived_on is None]
    elif wanted in ('1', 'true'):
        rows = [(room, role) for room, role in rows if room.archived_on is not None]
    out = []
    for room, role in rows:
        r = _room_row(room, role)
        r['can_manage'] = role == 'lead' or is_admin
        out.append(r)
    return response_api_success({'rooms': out})


@war_rooms_blueprint.route('/war-rooms', methods=['POST'])
@ac_room_api_requires(Permissions.war_rooms_create, Permissions.server_administrator)
def create_war_room():
    data = request.get_json(silent=True) or {}
    try:
        room = create_room(data.get('name'), data.get('description'),
                           current_user.id, category_id=data.get('category_id'))
    except wcat.CategoryError as e:
        return response_error(str(e), status=e.status)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_room_row(room, 'lead'))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>', methods=['GET'])
@ac_room_api_requires()
def get_war_room(room_id):
    room, role, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    out = _room_row(room, role)
    out['viewer_id'] = _uid()
    # GitHub #196: true for a non-member reading the room through war_rooms_read_all.
    out['reads_only'] = bool(flask_g.get('room_reads_only'))
    team_roles, _guest_team_roles = room_team_roles(room.id)
    out['members'] = [_member_row(m, team_roles) for m in
                      WarRoomMember.query.filter_by(room_id=room.id).all()]
    # Guests get the read-only view of every attached case (no customer, no
    # owner, no counts, no deep link); members get the ACL-shaped rows.
    out['cases'] = _guest_case_rows(room) if _is_guest() else _case_rows(room)
    # 2026-12-02: members see each guest's access scope; a guest sees no other guest's
    out['guests'] = [serialize_guest(gst, room, scope=not _is_guest()) for gst in list_guests(room)]
    out['viewer_guest'] = (serialize_guest(_principal().guest, room, scope=True)
                           if _is_guest() else None)
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>', methods=['PUT'])
@ac_room_api_requires()
def update_war_room(room_id):
    room, role, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        update_room(room, name=data.get('name'),
                    description=data.get('description'),
                    summary=data.get('summary'),
                    slug=data.get('slug'),
                    severity=data.get('severity'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_room_row(room, role))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/status', methods=['POST'])
@ac_room_api_requires()
def set_war_room_status(room_id):
    """Lead sets the room status (open/active/standby/closed — the v3
    four-state model). Closing is the read-only state and frees a promoted
    cluster for re-promotion."""
    room, role, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        set_room_status(room, data.get('status'), actor_id=current_user.id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_room_row(room, role))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/delete', methods=['POST'])
@ac_room_api_requires()
def delete_war_room(room_id):
    """Lead-only hard delete for an accidentally created room. Deliberately
    works on a CLOSED room too — the closed-room write guard protects room
    CONTENT, and an accidental room may already have been closed. Everything
    hanging off the room cascades; linked cases are untouched; a promoted
    cluster is freed for re-promotion. See business delete_room."""
    room, role, err = _resolve(room_id, 'lead')
    if err:
        return err
    name, rid = room.name, room.id
    delete_room(room)
    track_activity(f"war room '{name}' (#{rid}) deleted", ctx_less=True)
    return response_api_success({'deleted': rid})


# ------------------------------------------------ archive and categories
# iris-ng 2026-11-10 (maintainer): archived is neither closed nor deleted -
# the room keeps its state and everything in it, and leaves the main list.
# A room's leads (and server administrators) archive, restore and file it;
# the category list is shared and any signed-in user adds or renames one.
# Guests reach none of this: lead routes refuse them, and a category route
# has no room in its URL, so the room decorator admits no portal session
# there (401); it also refuses a user session arriving through the portal.

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/archive', methods=['POST'])
@ac_room_api_requires()
def archive_war_room(room_id):
    room, role, err = _resolve(room_id, 'lead')
    if err:
        return err
    try:
        archive_room(room, actor_id=current_user.id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_room_row(room, role))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/archive', methods=['DELETE'])
@ac_room_api_requires()
def restore_war_room(room_id):
    room, role, err = _resolve(room_id, 'lead')
    if err:
        return err
    try:
        restore_room(room)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_room_row(room, role))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/category', methods=['PUT'])
@ac_room_api_requires()
def set_war_room_category(room_id):
    room, role, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or 'category_id' not in data:
        return response_api_error('category_id is required (null takes the room out of its category)')
    try:
        wcat.set_room_category(room, data.get('category_id'))
    except wcat.CategoryError as e:
        return response_error(str(e), status=e.status)
    return response_api_success(_room_row(room, role))


def _categories_payload():
    return {
        'categories': [wcat.row(c) for c in wcat.list_categories()],
        'viewer_id': current_user.id,
        'is_admin': bool(ac_current_user_has_permission(Permissions.server_administrator)),
    }


@war_rooms_blueprint.route('/war-rooms/categories', methods=['GET'])
@ac_room_api_requires()
def list_war_room_categories():
    return response_api_success(_categories_payload())


@war_rooms_blueprint.route('/war-rooms/categories', methods=['POST'])
@ac_room_api_requires()
def create_war_room_category():
    data = request.get_json(silent=True)
    data = data if isinstance(data, dict) else {}
    try:
        category = wcat.create_category(data.get('name'), current_user.id)
    except wcat.CategoryError as e:
        return response_error(str(e), status=e.status)
    return response_api_success(wcat.row(category))


@war_rooms_blueprint.route('/war-rooms/categories/<int:category_id>', methods=['PUT'])
@ac_room_api_requires()
def rename_war_room_category(category_id):
    data = request.get_json(silent=True)
    data = data if isinstance(data, dict) else {}
    try:
        category = wcat.rename_category(category_id, data.get('name'))
    except wcat.CategoryError as e:
        return response_error(str(e), status=e.status)
    return response_api_success(wcat.row(category))


@war_rooms_blueprint.route('/war-rooms/categories/<int:category_id>', methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_category(category_id):
    try:
        wcat.delete_category(category_id, current_user.id,
                             bool(ac_current_user_has_permission(Permissions.server_administrator)))
    except wcat.CategoryError as e:
        return response_error(str(e), status=e.status)
    return response_api_success({'deleted': category_id})


# -------------------------------------------------- discovery promote

def _parse_iso_date(value):
    if not value:
        return None
    from datetime import datetime as _dt
    try:
        return _dt.fromisoformat(value)
    except (TypeError, ValueError):
        return None


@war_rooms_blueprint.route('/war-rooms/promote-cluster', methods=['POST'])
@ac_room_api_requires(Permissions.war_rooms_create, Permissions.server_administrator)
def promote_cluster():
    """Promote a computed correlation cluster into a war room — explicit
    click only, never automatic (user rule). The report is recomputed
    server-side under the ACTOR's ACL, so a client cannot smuggle case ids;
    a second promote of the same cluster 409s with the existing room."""
    data = request.get_json(silent=True) or {}
    cluster_id = (data.get('cluster_id') or '').strip()
    if not cluster_id:
        return response_api_error('cluster_id is required')
    try:
        min_shared = int(data.get('min_shared') or 2)
    except (TypeError, ValueError):
        min_shared = 2
    try:
        room = promote_cluster_to_room(
            cluster_id, current_user.id, min_shared=min_shared,
            start_date=_parse_iso_date(data.get('start_date')),
            end_date=_parse_iso_date(data.get('end_date')))
    except ClusterAlreadyPromoted as e:
        return response(409, data={
            'reason': 'already_promoted',
            'room_id': e.room.id,
            'message': f'Cluster {cluster_id} was already promoted to war '
                       f'room #{e.room.id}.',
        })
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    track_activity(f'promoted correlation cluster {cluster_id} to war room '
                   f'#{room.id}', ctx_less=True)
    return response_api_success(_room_row(room, 'lead'))


@war_rooms_blueprint.route('/war-rooms/promoted-clusters', methods=['GET'])
@ac_room_api_requires()
def promoted_clusters():
    """{cluster_id: room_id} for ACTIVE promoted rooms — lets the Discovery
    panel mark clusters that already have a room. Exposes only the room id;
    a non-member still 404s on the room itself."""
    rows = WarRoom.query.filter(
        WarRoom.source_cluster_id.isnot(None),
        WarRoom.status != 'closed').all()
    return response_api_success({
        'promoted': {r.source_cluster_id: r.id for r in rows}})


# ----------------------------------------------------------------- members

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/members', methods=['GET'])
@ac_room_api_requires()
def list_war_room_members(room_id):
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    members = WarRoomMember.query.filter_by(room_id=room.id).all()
    return response_api_success({'members': [_member_row(m) for m in members]})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/members', methods=['POST'])
@ac_room_api_requires()
def add_war_room_member(room_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        member = add_member(room, int(data.get('user_id') or 0),
                            data.get('role') or 'responder', current_user.id)
    except (BusinessProcessingError, ValueError, TypeError) as e:
        return response_api_error(str(e))
    return response_api_success(_member_row(member))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/members/<int:user_id>',
                           methods=['PUT'])
@ac_room_api_requires()
def set_war_room_member_role(room_id, user_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        member = set_member_role(room, user_id, data.get('role'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_member_row(member))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/members/<int:user_id>',
                           methods=['DELETE'])
@ac_room_api_requires()
def remove_war_room_member(room_id, user_id):
    # Self-leave needs only membership; removing someone else needs lead.
    # A guest session has no current_user id (anonymous): it resolves to
    # 'lead' and is refused by _resolve like every membership route.
    min_role = 'observer' if user_id == getattr(current_user, 'id', None) else 'lead'
    room, _, err = _resolve(room_id, min_role)
    if err:
        return err
    try:
        remove_member(room, user_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'removed': user_id})


# ------------------------------------------------------------------- teams

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/teams', methods=['GET'])
@ac_room_api_requires()
def list_war_room_teams(room_id):
    from app.business.war_rooms import list_teams
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    return response_api_success({'teams': list_teams(room)})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/teams', methods=['POST'])
@ac_room_api_requires()
def create_war_room_team(room_id):
    from app.business.war_rooms import create_team
    from app.business.war_rooms import list_teams
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        create_team(room, data.get('name'), _uid(),
                    description=data.get('description'),
                    color=data.get('color'), guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'teams': list_teams(room)})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/teams/<int:team_id>',
                           methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_team(room_id, team_id):
    from app.business.war_rooms import delete_team
    room, role, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        delete_team(room, team_id, actor_role=role)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': team_id})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/teams/<int:team_id>/members', methods=['POST'])
@ac_room_api_requires()
def add_war_room_team_member(room_id, team_id):
    from app.business.war_rooms import add_team_member
    from app.business.war_rooms import list_teams
    room, role, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        add_team_member(room, team_id, int(data.get('user_id') or 0), actor_role=role)
    except (ValueError, TypeError):
        return response_api_error('Invalid user_id')
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'teams': list_teams(room)})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/teams/<int:team_id>/members/<int:user_id>',
    methods=['DELETE'])
@ac_room_api_requires()
def remove_war_room_team_member(room_id, team_id, user_id):
    from app.business.war_rooms import list_teams
    from app.business.war_rooms import remove_team_member
    room, role, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        remove_team_member(room, team_id, user_id, actor_role=role)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'teams': list_teams(room)})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/teams/<int:team_id>/guests', methods=['POST'])
@ac_room_api_requires()
def add_war_room_team_guest(room_id, team_id):
    """iris-ng guests in teams (maintainer 2026-09-30): body {guest_id}."""
    from app.business.war_rooms import add_team_guest
    from app.business.war_rooms import list_teams
    room, role, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        add_team_guest(room, team_id, int(data.get('guest_id') or 0), actor_role=role)
    except (ValueError, TypeError):
        return response_api_error('Invalid guest_id')
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'teams': list_teams(room)})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/teams/<int:team_id>/guests/<int:guest_id>',
    methods=['DELETE'])
@ac_room_api_requires()
def remove_war_room_team_guest(room_id, team_id, guest_id):
    from app.business.war_rooms import list_teams
    from app.business.war_rooms import remove_team_guest
    room, role, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        remove_team_guest(room, team_id, guest_id, actor_role=role)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'teams': list_teams(room)})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/teams/<int:team_id>/role', methods=['PUT'])
@ac_room_api_requires()
def set_war_room_team_role(room_id, team_id):
    """GitHub #196: a lead gives the team a room role - body {role: lead | responder | observer | null}."""
    from app.business.war_rooms import list_teams
    from app.business.war_rooms import set_team_role
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        set_team_role(room, team_id, data.get('role'))
    except (ValueError, TypeError):
        return response_api_error('Invalid team')
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'teams': list_teams(room)})


# ------------------------------------------------------------------- cases

def _case_rows(room):
    """Attached cases. All members see id/name/client (a shared workspace
    names its cases by design); `accessible` marks whether THIS viewer can
    open it — deep links, stream activity, and the ENRICHED fields (state,
    owner, task counts) stay ACL-bound."""
    from sqlalchemy import func
    from app.models.models import CaseTasks
    from app.models.models import TaskStatus
    acl = set(ac_get_fast_user_cases_access(current_user.id) or [])
    links = (db.session.query(WarRoomCaseLink, Cases)
             .join(Cases, Cases.case_id == WarRoomCaseLink.case_id)
             .filter(WarRoomCaseLink.room_id == room.id).all())
    vis = [c.case_id for _, c in links if c.case_id in acl]
    totals, opens = {}, {}
    if vis:
        rows = (db.session.query(
                    CaseTasks.task_case_id, TaskStatus.status_name,
                    func.count())
                .outerjoin(TaskStatus,
                           CaseTasks.task_status_id == TaskStatus.id)
                .filter(CaseTasks.task_case_id.in_(vis))
                .group_by(CaseTasks.task_case_id,
                          TaskStatus.status_name).all())
        for cid, status_name, n in rows:
            totals[cid] = totals.get(cid, 0) + n
            if status_name not in ('Done', 'Canceled'):
                opens[cid] = opens.get(cid, 0) + n
    out = []
    for link, c in links:
        acc = c.case_id in acl
        row = {
            'case_id': c.case_id, 'case_name': c.name,
            'client_name': c.client.name if c.client else None,
            'closed': c.close_date is not None,
            'added_at': _iso(link.added_at),
            'accessible': acc,
            'note': link.note,
        }
        if acc:
            row.update({
                'state_name': c.state.state_name if c.state else None,
                'owner_name': c.owner.name if c.owner else None,
                'open_date': c.open_date.isoformat() if c.open_date else None,
                'tasks_total': totals.get(c.case_id, 0),
                'tasks_open': opens.get(c.case_id, 0),
            })
        out.append(row)
    return out


def _guest_case_rows(room):
    """The Cases tab as a GUEST sees it: every attached case, read-only —
    id, name, state, open date and the attachment note. Never the customer,
    the owner, task counts or a deep link into the case pages (a guest has
    no session there). `accessible` is True so the tab renderers list the
    case; `guest_view` tells the page which shape it holds. A guest who reads
    the room's own content only (2026-12-02) gets no case at all."""
    from app.business.war_rooms import room_visible_case_ids
    if not room_visible_case_ids(room.id, None, guest=_gid() or True):
        return []
    links = (db.session.query(WarRoomCaseLink, Cases)
             .join(Cases, Cases.case_id == WarRoomCaseLink.case_id)
             .filter(WarRoomCaseLink.room_id == room.id).all())
    return [{
        'case_id': c.case_id, 'case_name': c.name,
        'closed': c.close_date is not None,
        'state_name': c.state.state_name if c.state else None,
        'open_date': c.open_date.isoformat() if c.open_date else None,
        'added_at': _iso(link.added_at),
        'accessible': True, 'guest_view': True, 'note': link.note,
    } for link, c in links]


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/cases', methods=['GET'])
@ac_room_api_requires()
def list_war_room_cases(room_id):
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    rows = _guest_case_rows(room) if _is_guest() else _case_rows(room)
    return response_api_success({'cases': rows})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/cases', methods=['POST'])
@ac_room_api_requires()
def attach_war_room_case(room_id):
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        case_id = int(data.get('case_id') or 0)
    except (ValueError, TypeError):
        return response_api_error('Invalid case_id')
    # The case must exist AND the actor must be able to see it — a server
    # admin's access check short-circuits True for ANY id, including ids
    # that do not exist, so existence is checked explicitly first.
    if db.session.get(Cases, case_id) is None:
        return response_api_not_found()
    if not ac_fast_check_user_has_case_access(
            current_user.id, case_id,
            [CaseAccessLevel.read_only, CaseAccessLevel.full_access]):
        return response_api_not_found()
    try:
        attach_case(room, case_id, current_user.id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    # ICS room-note templates (201/202/203/204/205A/209/214) are seeded on
    # the FIRST case attach, one set per room, idempotent by title, fail-soft
    # — a seeding problem never fails the attach (business/war_room_ics.py).
    from app.business.war_room_ics import seed_ics_notes_soft
    ics = seed_ics_notes_soft(room, current_user.id)
    # Second pass: when the seed created forms, queue the AI pass that fills
    # the fields still at `—` from the case material (iris_engine/ai/
    # ics_draft.py). Fail-soft too; None when no backend/broker.
    ai_task_id = None
    if ics.get('created'):
        from app.iris_engine.ai.ics_draft import enqueue_ics_draft_soft
        ai_task_id = enqueue_ics_draft_soft(room, current_user.id)
    return response_api_success({'cases': _case_rows(room),
                                 'ics_seeded': ics.get('created', []),
                                 'ics_ai_task_id': ai_task_id})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/cases/<int:case_id>/note', methods=['PUT'])
@ac_room_api_requires()
def set_war_room_case_note(room_id, case_id):
    from app.business.war_rooms import set_case_link_note
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        link = set_case_link_note(room, case_id, data.get('note'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'case_id': case_id, 'note': link.note})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/cases/<int:case_id>/peek', methods=['GET'])
@ac_room_api_requires()
def peek_war_room_case(room_id, case_id):
    from app.business.war_rooms import case_peek
    room, _, err = _resolve(room_id, 'observer')
    if err:
        return err
    try:
        out = case_peek(room, current_user.id, case_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    out['open_date'] = out['open_date'].isoformat() if out['open_date'] else None
    out['close_date'] = (out['close_date'].isoformat()
                         if out['close_date'] else None)
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/cases/<int:case_id>',
                           methods=['DELETE'])
@ac_room_api_requires()
def detach_war_room_case(room_id, case_id):
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    try:
        detach_case(room, case_id, actor_id=current_user.id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'removed': case_id})


# ---------------------------------------------------------------- messages

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/messages', methods=['GET'])
@ac_room_api_requires()
def list_war_room_messages(room_id):
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    msgs = list_messages(room, before_id=request.args.get('before_id'),
                         limit=request.args.get('limit', 50), guest_id=_gid())
    return response_api_success({'messages': [_message_row(m) for m in msgs]})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/messages', methods=['POST'])
@ac_room_api_requires()
def post_war_room_message(room_id):
    """Post to the stream. Optional chat-machinery fields: topic, kind
    (message|note|decision), parent_id (reply — anchors to the thread
    root), thread_title (names a new thread), pinned."""
    room, role, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        msg = add_message(room, _uid(), data.get('content'),
                          topic=data.get('topic') or 'main',
                          kind=data.get('kind') or 'message',
                          parent_id=data.get('parent_id'),
                          thread_title=data.get('thread_title'),
                          pinned=bool(data.get('pinned')),
                          guest_id=_gid())
    except (BusinessProcessingError, ValueError, TypeError) as e:
        return response_api_error(str(e))
    row = _message_row(msg)
    # 2026-12-02: @mentioned guests who do not read this topic got nothing - the poster is told
    row['not_notified'] = list(getattr(msg, 'iris_not_notified', None) or [])
    if msg.kind == 'decision' and msg.guest_id is None:
        # GitHub #208: a member's /decision also enters the register, proposed; a guest's stays a chat message that a
        # member registers with 'From chat'. A refusal leaves the message posted and says why.
        from app.business import war_room_decisions as wd
        try:
            d, _ = wd.register_chat_decision(room, msg, _uid(), role)
            db.session.commit()
        except wd.DecisionError as e:
            db.session.rollback()
            row['decision_note'] = e.message
        else:
            row['decision'] = {'decision_id': d.id, 'ref': wd.ref(d), 'status': d.status}
            track_activity('proposed decision %s "%s" in war room "%s"' % (wd.ref(d), d.title, room.name),
                           ctx_less=True)
    return response_api_success(row)


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/messages/<int:message_id>/pin',
    methods=['POST'])
@ac_room_api_requires()
def pin_war_room_message(room_id, message_id):
    from app.business.war_rooms import set_message_pinned
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        msg = set_message_pinned(room, message_id,
                                 data.get('pinned', True), guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_message_row(msg))


# ------------------------------------------------------------------- polls

def _poll_response(poll):
    from app.business.war_rooms import serialize_poll
    out = serialize_poll(poll, _uid(), _gid())
    out['closes_at'] = _iso(out['closes_at'])
    return out


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/polls', methods=['POST'])
@ac_room_api_requires()
def create_war_room_poll(room_id):
    from app.business.war_rooms import create_poll
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    closes_at = _parse_iso_date(data.get('closes_at'))
    try:
        poll = create_poll(room, _uid(), data.get('question'),
                           data.get('options'),
                           multiple=bool(data.get('multiple')),
                           anonymous=bool(data.get('anonymous')),
                           closes_at=closes_at, guest_id=_gid(),
                           topic=data.get('topic') or 'main')
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_poll_response(poll))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/polls/<int:poll_id>/vote', methods=['POST'])
@ac_room_api_requires()
def vote_war_room_poll(room_id, poll_id):
    """Everyone with room access can vote (v3 wording) — observers included."""
    from app.business.war_rooms import vote_poll
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        poll = vote_poll(room, poll_id, _uid(),
                         int(data.get('option_id') or 0), guest_id=_gid())
    except (BusinessProcessingError, ValueError, TypeError) as e:
        return response_api_error(str(e))
    return response_api_success(_poll_response(poll))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/polls/<int:poll_id>/close', methods=['POST'])
@ac_room_api_requires()
def close_war_room_poll(room_id, poll_id):
    from app.business.war_rooms import close_poll
    room, role, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    try:
        poll = close_poll(room, poll_id, _uid(),
                          is_lead=(role == 'lead'), guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_poll_response(poll))


# -------------------------------------------------------------- room tasks

def _room_task_row(t):
    return {
        'id': t.id, 'title': t.title, 'status': t.status,
        'description': t.description, 'due_date': _iso(t.due_date),
        'tags': t.tags, 'parent_task_id': t.parent_task_id,
        'assignee_id': t.assignee_id,
        'assignee_guest_id': t.assignee_guest_id,
        'assignee_name': actor_label(t.assignee, t.assignee_guest, None),
        'created_by_name': actor_label(t.creator, t.created_by_guest, None),
        'created_at': _iso(t.created_at), 'done_at': _iso(t.done_at),
    }


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/room-tasks',
                           methods=['GET'])
@ac_room_api_requires()
def list_war_room_room_tasks(room_id):
    from app.business.war_rooms import list_room_tasks
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    return response_api_success({
        'tasks': [_room_task_row(t) for t in list_room_tasks(room)]})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/room-tasks',
                           methods=['POST'])
@ac_room_api_requires()
def create_war_room_room_task(room_id):
    from app.business.war_rooms import add_room_task
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        t = add_room_task(room, data.get('title'), _uid(),
                          assignee_id=data.get('assignee_id'),
                          assignee_guest_id=data.get('assignee_guest_id'),
                          description=data.get('description'),
                          status=data.get('status') or 'no_status',
                          due_date=_parse_iso_date(data.get('due_date')),
                          tags=data.get('tags'),
                          parent_task_id=data.get('parent_task_id'), created_by_guest_id=_gid())
    except (BusinessProcessingError, ValueError, TypeError) as e:
        return response_api_error(str(e))
    return response_api_success(_room_task_row(t))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/room-tasks/<int:task_id>', methods=['PUT'])
@ac_room_api_requires()
def update_war_room_room_task(room_id, task_id):
    from app.business.war_rooms import set_room_task
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    kwargs = {'status': data.get('status')}
    if 'assignee_id' in data:
        kwargs['assignee_id'] = data.get('assignee_id') or 0
    if 'assignee_guest_id' in data:
        kwargs['assignee_guest_id'] = data.get('assignee_guest_id') or 0
    for k in ('title', 'description', 'tags'):
        if k in data:
            kwargs[k] = data.get(k)
    if 'due_date' in data:
        parsed = _parse_iso_date(data.get('due_date'))
        if parsed is not None:
            kwargs['due_date'] = parsed
        else:
            kwargs['clear_due'] = True
    try:
        t = set_room_task(room, task_id, _uid(), guest_id=_gid(), **kwargs)
    except (BusinessProcessingError, ValueError, TypeError) as e:
        return response_api_error(str(e))
    return response_api_success(_room_task_row(t))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/room-tasks/<int:task_id>', methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_room_task(room_id, task_id):
    from app.business.war_rooms import delete_room_task
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        delete_room_task(room, task_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': task_id})


# ----------------------------------------------------------------- sitreps

def _sitrep_row(s, with_content=True):
    out = {
        'id': s.id, 'room_id': s.room_id, 'title': s.title,
        'status': s.status,
        'created_by': s.created_by,
        'created_by_name': actor_label(s.creator, s.creator_guest, None),
        'created_at': _iso(s.created_at), 'updated_at': _iso(s.updated_at),
        'published_at': _iso(s.published_at),
        'published_by_name': s.publisher.name if s.publisher else None,
        'revision_count': len(s.revisions),
        # v3 meta: "v1 · Draft" — the version is the edit generation.
        'version': len(s.revisions) + 1,
    }
    if with_content:
        from app.iris_engine.safe_markdown import render_markdown_safe
        out['content'] = s.content
        out['content_html'] = render_markdown_safe(s.content or '')
    return out


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps/preview',
                           methods=['POST'])
@ac_room_api_requires()
def preview_war_room_sitrep(room_id):
    """Stateless markdown preview for the SitRep editor (safe renderer)."""
    from app.iris_engine.safe_markdown import render_markdown_safe
    _, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    return response_api_success(
        {'content_html': render_markdown_safe(data.get('content') or '')})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps', methods=['GET'])
@ac_room_api_requires()
def list_war_room_sitreps(room_id):
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    return response_api_success({
        'sitreps': [_sitrep_row(s, with_content=False)
                    for s in list_sitreps(room)]})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps', methods=['POST'])
@ac_room_api_requires()
def create_war_room_sitrep(room_id):
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        s = create_sitrep(room, data.get('title'), data.get('content'),
                          _uid(), guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_sitrep_row(s))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps/<int:sitrep_id>',
                           methods=['GET'])
@ac_room_api_requires()
def get_war_room_sitrep(room_id, sitrep_id):
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    s = get_sitrep(room, sitrep_id)
    if s is None:
        return response_api_not_found()
    return response_api_success(_sitrep_row(s))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps/<int:sitrep_id>',
                           methods=['PUT'])
@ac_room_api_requires()
def update_war_room_sitrep(room_id, sitrep_id):
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    s = get_sitrep(room, sitrep_id)
    if s is None:
        return response_api_not_found()
    data = request.get_json(silent=True) or {}
    try:
        update_sitrep(room, s, title=data.get('title'),
                      content=data.get('content'), user_id=_uid(),
                      guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_sitrep_row(s))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps/<int:sitrep_id>',
                           methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_sitrep(room_id, sitrep_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    s = get_sitrep(room, sitrep_id)
    if s is None:
        return response_api_not_found()
    try:
        delete_sitrep(room, s)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': sitrep_id})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/sitreps/<int:sitrep_id>/publish',
    methods=['POST'])
@ac_room_api_requires()
def publish_war_room_sitrep(room_id, sitrep_id):
    # Publishing is a lead action — a SitRep is the room's outward report.
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    s = get_sitrep(room, sitrep_id)
    if s is None:
        return response_api_not_found()
    try:
        publish_sitrep(room, s, current_user.id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_sitrep_row(s))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/sitreps/<int:sitrep_id>/revisions',
    methods=['GET'])
@ac_room_api_requires()
def war_room_sitrep_revisions(room_id, sitrep_id):
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    s = get_sitrep(room, sitrep_id)
    if s is None:
        return response_api_not_found()
    return response_api_success({'revisions': [{
        'revision_number': r.revision_number, 'title': r.title,
        'content': r.content,
        'user_name': actor_label(r.user, r.guest, None),
        'revision_timestamp': _iso(r.revision_timestamp),
    } for r in sitrep_revisions(s)]})


# ------------------------------------------- room-scoped correlation + STIX

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/correlation',
                           methods=['GET'])
@ac_room_api_requires()
def war_room_correlation(room_id):
    """Shared-IOC view scoped to the room's attached cases — the correlation
    ENGINE reused via its additive case_ids filter, never reimplemented.
    Pairs are additionally scoped by the VIEWER's case ACL (membership does
    not grant case access), and the stats block says how many linked cases
    the viewer cannot see so an empty table is never ambiguous."""
    from app.business.ioc_correlation import build_correlation_report
    from app.business.war_rooms import room_case_ids
    room, _, err = _resolve(room_id, 'observer')
    if err:
        return err
    linked = room_case_ids(room.id)
    acl = set(ac_get_fast_user_cases_access(current_user.id) or [])
    accessible = [c for c in linked if c in acl]
    if linked:
        report = build_correlation_report(current_user.id, min_shared=1,
                                          case_ids=linked)
    else:
        report = {'pairs': [], 'case_meta': {}}
    return response_api_success({
        'pairs': report.get('pairs', []),
        'case_meta': report.get('case_meta', {}),
        'campaign_tag': room.campaign_tag,
        'stats': {
            'linked_cases': len(linked),
            'accessible_cases': len(accessible),
            'inaccessible_cases': len(linked) - len(accessible),
            'shared_ioc_count': len(report.get('pairs', [])),
        },
    })


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/stix', methods=['GET'])
@ac_room_api_requires()
def war_room_stix(room_id):
    """STIX 2.1 bundle for the room's attached cases — same outbound TLP
    gate as the cluster export (only shareable TLPs; withheld count in the
    X-IRIS-TLP-Withheld header, since a file response has no body for a
    warning). The room name + analyst-owned summary become the campaign
    name/description — the summary REACHES THE EXPORT, same authority as an
    analyst-edited cluster narrative on the correlation path."""
    from app.business.ioc_correlation import build_correlation_report
    from app.business.war_rooms import room_case_ids
    from app.iris_engine.stix_export import build_cluster_stix_bundle
    room, _, err = _resolve(room_id, 'observer')
    if err:
        return err
    linked = room_case_ids(room.id)
    if not linked:
        return response_api_error('No cases attached to this room')

    report = build_correlation_report(current_user.id, min_shared=1,
                                      case_ids=linked)
    pairs = report.get('pairs', [])
    tlp_withheld = sum(1 for p in pairs if not p.get('tlp_shareable'))
    pairs = [p for p in pairs if p.get('tlp_shareable')]
    if not pairs:
        return response_api_error(
            f'Nothing to export — all {tlp_withheld} shared indicator(s) in '
            'this room are held back because their TLP does not permit '
            'redistribution. Only TLP:GREEN and TLP:CLEAR are exported; an '
            'indicator with no TLP set is treated as not shareable.')

    cluster_id = room.source_cluster_id or f'war-room-{room.id}'
    cluster = {
        'cluster_id': cluster_id,
        'case_ids': sorted(linked),
        'shared_ioc_count': len(pairs),
        'suggested_campaign_tag': room.campaign_tag
                                  or f'campaign:war-room-{room.id}',
    }
    narrative = ({'suggested_name': room.name, 'narrative': room.summary}
                 if room.summary else None)
    # iris-ng (2.44.2): the room's name and summary leave redacted, as the
    # room's MISP push sends them (the MISP module's switch and terms)
    from app.blueprints.rest.v2.correlation import _outbound_redactor
    from app.blueprints.rest.v2.correlation import _redacted_narrative
    from app.blueprints.rest.v2.correlation import _redaction_headers
    scrub, redaction = _outbound_redactor(
        linked, [p.get('ioc_value') for p in pairs])
    narrative = _redacted_narrative(narrative, scrub)
    bundle = build_cluster_stix_bundle(
        cluster=cluster, pairs_for_cluster=pairs,
        case_meta=report.get('case_meta', {}), narrative=narrative)

    headers = {'Content-Disposition':
               f'attachment; filename="iris-ng-war-room-{room.id}-stix21.json"'}
    headers.update(_redaction_headers(redaction))
    if tlp_withheld:
        headers['X-IRIS-TLP-Withheld'] = str(tlp_withheld)
    return Response(json.dumps(bundle, indent=2, ensure_ascii=False),
                    mimetype='application/json', headers=headers)


# ----------------------------------------------------------- MISP push

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/misp-push',
                           methods=['POST'])
@ac_room_api_requires()
def war_room_misp_push(room_id):
    """Publish the room to MISP as a single campaign event — the MISP push
    REBASED onto the room's durable id (war_room_misp_link supersedes
    MispClusterLink's comma-separated case_ids hack). Lead action: this
    sends data to a third party.

    Same contract as the cluster push: 409 on repeat, force=true republishes
    into a NEW MISP event and updates the link row; outbound TLP gate via
    the shared _build_ioc_records; entity names redacted by the module
    (every client name + the linked cases' names, derived fresh per push).
    The room name + analyst summary supply the event title/description and
    go through the same redaction — a hand-typed summary carries no prompt
    guarantee, exactly like an analyst-edited narrative."""
    from datetime import datetime as _dt

    from app.blueprints.rest.v2.correlation import _build_ioc_records
    from app.blueprints.rest.v2.correlation import _misp_cluster_module_config
    from app.business.ioc_correlation import build_correlation_report
    from app.business.war_rooms import room_case_ids
    from app.models.cases import Cases
    from app.models.models import Client
    from app.models.models import WarRoomMispLink

    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    linked = room_case_ids(room.id)
    if not linked:
        return response_api_error('No cases attached to this room')

    data = request.get_json(silent=True) or {}
    force = str(data.get('force', '')).lower() in ('1', 'true', 'yes')

    existing = WarRoomMispLink.query.filter_by(room_id=room.id).first()
    if existing is not None and not force:
        cfg_url = (_misp_cluster_module_config().get('misp_cluster_url')
                   or '').rstrip('/')
        return response(409, data={
            'message': (f'This room was already published to MISP as event '
                        f'#{existing.misp_event_id}. Re-publishing creates a '
                        f'NEW event — retry with force=true to confirm.'),
            'data': {
                'reason': 'already_published',
                'misp_event_id': existing.misp_event_id,
                'misp_event_url': (f'{cfg_url}/events/view/'
                                   f'{existing.misp_event_id}'
                                   if cfg_url else None),
                'pushed_at': (existing.pushed_at.isoformat()
                              if existing.pushed_at else None),
                'pushed_by': (existing.pushed_by.name
                              if existing.pushed_by else None),
            }})

    report = build_correlation_report(current_user.id, min_shared=1,
                                      case_ids=linked)
    pairs = report.get('pairs', [])
    ioc_records, tlp_withheld = _build_ioc_records(pairs)
    if not ioc_records:
        if tlp_withheld:
            return response_api_error(
                f'No publishable indicators in this room — {tlp_withheld} '
                'indicator(s) are held back because their TLP does not permit '
                'redistribution (only TLP:GREEN and TLP:CLEAR are published; '
                'an indicator with no TLP set is treated as not shareable)')
        return response_api_error(
            'No publishable indicators in this room — no IOC is shared by '
            'two or more attached cases, or every shared IOC type lacks a '
            'MISP attribute-type mapping (IocType.type_taxonomy)')

    redact_terms = [c.name for c in Client.query.all() if c.name]
    for case in Cases.query.filter(Cases.case_id.in_(linked)).all():
        if case.name:
            redact_terms.append(case.name)

    cluster = {
        'cluster_id': room.source_cluster_id or f'war-room-{room.id}',
        'case_ids': sorted(linked),
        'shared_ioc_count': len(pairs),
        'suggested_campaign_tag': room.campaign_tag
                                  or f'campaign:war-room-{room.id}',
    }
    narrative = ({'suggested_name': room.name, 'narrative': room.summary}
                 if room.summary else {'suggested_name': room.name,
                                       'narrative': room.description or ''})

    import iris_misp_cluster_module.IrisMISPClusterInterface as misp_mod
    from app import app as _app
    handler = misp_mod.IrisMISPClusterHandler(
        mod_config=_misp_cluster_module_config(), logger=_app.logger)
    try:
        result = handler.push_cluster(
            cluster=cluster, narrative=narrative, ioc_records=ioc_records,
            campaign_tag=cluster['suggested_campaign_tag'],
            redact_terms=redact_terms)
    except misp_mod.IrisMISPClusterError as exc:
        return response_api_error(str(exc))
    except Exception as exc:
        _app.logger.exception('war_room_misp_push failed')
        return response_api_error(f'MISP push failed: {exc}')

    if existing is not None:
        existing.misp_event_id = result['misp_event_id']
        existing.misp_event_uuid = result.get('misp_event_uuid')
        existing.pushed_at = _dt.utcnow()
        existing.pushed_by_id = current_user.id
    else:
        db.session.add(WarRoomMispLink(
            room_id=room.id,
            misp_event_id=result['misp_event_id'],
            misp_event_uuid=result.get('misp_event_uuid'),
            pushed_by_id=current_user.id))
    db.session.commit()
    track_activity(f'published war room #{room.id} to MISP event '
                   f"#{result['misp_event_id']}", ctx_less=True)

    if tlp_withheld:
        result = dict(result)
        result['tlp_withheld_count'] = tlp_withheld
        result['tlp_withheld_note'] = (
            f'{tlp_withheld} indicator(s) were not published because their '
            'TLP does not permit redistribution. Only TLP:GREEN and '
            'TLP:CLEAR are sent; an indicator with no TLP set is treated as '
            'not shareable.')
    return response_api_success(result)


# ---------------------------------------------------------- AI SitRep draft

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps/ai-draft',
                           methods=['GET'])
@ac_room_api_requires()
def get_sitrep_ai_draft(room_id):
    from app.iris_engine.ai.sitrep_draft import SitrepDraftError
    from app.iris_engine.ai.sitrep_draft import artifact_to_result
    from app.iris_engine.ai.sitrep_draft import get_latest_draft
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    art = get_latest_draft(room.id)
    if art is None:
        return response_api_not_found()
    try:
        return response_api_success(artifact_to_result(art, cached=True))
    except SitrepDraftError as e:
        return response_api_error(str(e))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/sitreps/ai-draft',
                           methods=['POST'])
@ac_room_api_requires()
def generate_sitrep_ai_draft(room_id):
    """Draft a SitRep with AI. Async by default (202 + task_id, poll
    /api/v2/ai/jobs/<task_id>); ?sync=true runs inline for scripts. The
    result pre-fills the editor — AI NEVER publishes; no 409 guard because
    the artifact is a pure cache (the SitRep editor is the override)."""
    from app.iris_engine.ai.sitrep_draft import SitrepDraftError
    from app.iris_engine.ai.sitrep_draft import generate_sitrep_draft
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    if room.status == 'closed':
        return response_api_error('Room is closed')

    data = request.get_json(silent=True) or {}
    force = bool(data.get('force', False))

    if request.args.get('sync') == 'true':
        try:
            return response_api_success(
                generate_sitrep_draft(room.id, force=force))
        except SitrepDraftError as e:
            return response_api_error(str(e))

    from app.iris_engine.ai.ai_jobs import enqueue_ai_job
    job = enqueue_ai_job(feature='sitrep_draft', case_id=None,
                         user_id=current_user.id,
                         params={'room_id': room.id, 'force': force})
    return response(202, data={'task_id': job.task_id, 'state': 'queued'})


# ------------------------------------------ operational summary (Summary tab)
#
# The room's ongoing ICS/ESF operational summary: its own AiArtifact
# (kind='room_summary'), NOT `room.summary` (the short export blurb). Read
# needs observer; generate / edit / revert need responder. Regeneration over
# an analyst edit answers 409 `manual_edit_present` unless `discard_edit`.

def _summary_payload(room, art, *, cached=True):
    from app.iris_engine.ai.room_summary import artifact_to_result
    from app.iris_engine.ai.room_summary import auto_refresh_state
    from app.iris_engine.ai.room_summary import derive_esfs
    from app.iris_engine.ai.room_summary import is_stale
    from app.iris_engine.ai.room_summary import load_esf_map
    from app.iris_engine.ai.room_summary import room_sector_slugs
    stale = is_stale(room, art)
    return {
        'artifact': (artifact_to_result(room, art, cached=cached, stale=stale)
                     if art is not None else None),
        'stale': stale,
        # Derived NOW (not from the stored artifact) so the chips reflect the
        # cases currently attached even before the first generation.
        'esf': derive_esfs(room_sector_slugs(room)),
        'esf_list': load_esf_map()['list'],
        'auto_refresh': auto_refresh_state(room, art),
        'my_role': _my_role(room),
    }


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/summary', methods=['GET'])
@ac_room_api_requires()
def get_room_operational_summary(room_id):
    from app.iris_engine.ai.room_summary import RoomSummaryError
    from app.iris_engine.ai.room_summary import get_latest
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    try:
        return response_api_success(_summary_payload(room, get_latest(room.id)))
    except RoomSummaryError as e:
        return response_api_error(str(e))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/summary/ai/generate',
                           methods=['POST'])
@ac_room_api_requires()
def generate_room_operational_summary(room_id):
    """Generate or regenerate. Async by default (202 + task_id, poll
    /api/v2/ai/jobs/<task_id>); ?sync=true runs inline for scripts. The
    path carries `/ai/` on purpose: nginx exempts `^/api/v2/.+/ai/` from
    its 90 s proxy timeout (a reasoning model needs minutes), so the sync
    form works through the proxy too. 409 when an analyst edit exists and
    the caller did not pass discard_edit — the guard lives HERE, never
    client-side."""
    from app.iris_engine.ai.room_summary import RoomSummaryError
    from app.iris_engine.ai.room_summary import generate_room_summary
    from app.iris_engine.ai.room_summary import get_latest
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    if room.status == 'closed':
        return response_api_error('Room is closed')
    data = request.get_json(silent=True) or {}
    force = bool(data.get('force', True))
    discard_edit = bool(data.get('discard_edit', False))

    latest = get_latest(room.id)
    if latest is not None and latest.is_edited and not discard_edit:
        return response(409, data={
            'message': 'This summary carries an analyst edit. Regenerating would '
                       'discard it — retry with discard_edit=true to confirm.',
            'reason': 'manual_edit_present',
            'edited_by_name': latest.edited_by.name if latest.edited_by else None,
            'edited_at': _iso(latest.edited_at),
        })

    if request.args.get('sync') == 'true':
        try:
            res = generate_room_summary(room.id, force=force)
            # `cached` is the generator's verdict (input-hash hit or fresh
            # call) — the payload builder must not overwrite it.
            return response_api_success(
                _summary_payload(room, get_latest(room.id), cached=bool(res.get('cached'))))
        except RoomSummaryError as e:
            return response_api_error(str(e))

    from app.iris_engine.ai.ai_jobs import enqueue_ai_job
    job = enqueue_ai_job(feature='room_summary', case_id=None,
                         user_id=current_user.id,
                         params={'room_id': room.id, 'force': force, 'reason': 'manual'})
    return response(202, data={'task_id': job.task_id, 'state': 'queued'})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/summary', methods=['PUT'])
@ac_room_api_requires()
def edit_room_operational_summary(room_id):
    from app.iris_engine.ai.room_summary import RoomSummaryError
    from app.iris_engine.ai.room_summary import set_manual_edit
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    if room.status == 'closed':
        return response_api_error('Room is closed')
    data = request.get_json(silent=True) or {}
    try:
        art = set_manual_edit(room, data.get('content'), current_user.id)
        return response_api_success(_summary_payload(room, art))
    except RoomSummaryError as e:
        return response_api_error(str(e))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/summary/revert',
                           methods=['POST'])
@ac_room_api_requires()
def revert_room_operational_summary(room_id):
    from app.iris_engine.ai.room_summary import RoomSummaryError
    from app.iris_engine.ai.room_summary import revert_edit
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    if room.status == 'closed':
        return response_api_error('Room is closed')
    try:
        art = revert_edit(room)
        return response_api_success(_summary_payload(room, art))
    except RoomSummaryError as e:
        return response_api_error(str(e))


# ------------------------------------------------------------------- guests
#
# iris-ng: guest participants (business/war_room_guests.py). Management is
# lead-only and users-only; the guest's own view of the room comes from the
# room GET (`guests`, `viewer_guest`). The invitation secret is returned ONCE
# (create / rotate) — it is never stored in clear.

from app.business.war_room_guests import create_guest
from app.business.war_room_guests import delete_guest
from app.business.war_room_guests import extend_guest
from app.business.war_room_guests import invite_url
from app.business.war_room_guests import list_guests
from app.business.war_room_guests import portal_base_url
from app.business.war_room_guests import portal_base_is_configured
from app.business.war_room_guests import portal_base
from app.business.war_room_guests import queue_invite_email
from app.business.war_room_guests import set_guest_access
from app.business.war_room_guests import reset_guest_password
from app.business.war_room_guests import revoke_guest
from app.business.war_room_guests import rotate_secret
from app.business.war_room_guests import serialize_guest
from app.business.war_room_guests import set_guest_handle
from app.business.war_room_guests import set_guest_role
from app.business.war_room_guests import smtp_configured


def _room_portal_address(room):
    row = _room_row(room)
    return row.get('portal_room_short') or row.get('portal_room_url')


def _guest_invite_payload(room, gst, secret, emailed, password=None):
    url = invite_url(secret, request.url_root) if secret else None
    return {
        'guest': serialize_guest(gst, room, manage=True),
        'invite_url': url,
        # Shown ONCE (create / reset); never retrievable afterwards.
        'password': password,
        'room_url': _room_portal_address(room),
        'portal_base': portal_base_url(request.url_root),
        'portal_base_source': portal_base(request.url_root)[1],
        'portal_base_configured': portal_base_is_configured(),
        'email_queued': bool(emailed),
        'smtp_configured': smtp_configured(),
    }


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests', methods=['GET'])
@ac_room_api_requires()
def list_war_room_guests(room_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    return response_api_success({
        'guests': [serialize_guest(gst, room, manage=True) for gst in list_guests(room)],
        'portal_base': portal_base_url(request.url_root),
        'smtp_configured': smtp_configured(),
    })


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests', methods=['POST'])
@ac_room_api_requires()
def invite_war_room_guest(room_id):
    """Invite a guest: create the row, email the link when SMTP is configured
    and ALWAYS return the link to the lead (shown once)."""
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst, secret, password = create_guest(room, current_user.id, data.get('email'),
                                             data.get('display_name'), data.get('organisation'),
                                             days=data.get('days'), password=data.get('password'),
                                             role=data.get('role'), topic_scope=data.get('topic_scope'),
                                             topics=data.get('topics'), case_access=data.get('case_access'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    url = invite_url(secret, request.url_root)
    emailed = (queue_invite_email(gst, room, url, current_user.name, password=password,
                                  room_url=_room_portal_address(room))
               if data.get('send_email', True) else False)
    return response_api_success(_guest_invite_payload(room, gst, secret, emailed, password=password))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>/reset-password',
                           methods=['POST'])
@ac_room_api_requires()
def reset_war_room_guest_password(room_id, guest_id):
    """Lead-only reset: a new password (generated unless one is given,
    policy-checked when given), emailed, and shown to the lead once."""
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst, password = reset_guest_password(room, guest_id, data.get('password'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    emailed = (queue_invite_email(gst, room, '', current_user.name, password=password,
                                  room_url=_room_portal_address(room), kind='reset')
               if data.get('send_email', True) else False)
    return response_api_success(_guest_invite_payload(room, gst, None, emailed, password=password))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>/rotate',
                           methods=['POST'])
@ac_room_api_requires()
def rotate_war_room_guest(room_id, guest_id):
    """New link: the previous secret stops working immediately."""
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst, secret = rotate_secret(room, guest_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    url = invite_url(secret, request.url_root)
    emailed = (queue_invite_email(gst, room, url, current_user.name,
                                  room_url=_room_portal_address(room))
               if data.get('send_email', True) else False)
    return response_api_success(_guest_invite_payload(room, gst, secret, emailed))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>',
                           methods=['PUT'])
@ac_room_api_requires()
def update_war_room_guest(room_id, guest_id):
    """Lead edit of the @-mention handle (blank = derive it again)."""
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst = set_guest_handle(room, guest_id, data.get('handle'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(serialize_guest(gst, room, manage=True))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>/access', methods=['PUT'])
@ac_room_api_requires()
def set_war_room_guest_access(room_id, guest_id):
    """2026-12-02: a lead sets what the guest reads beyond the room's own content - body {topic_scope: all | listed,
    topics: [names] (with listed), case_access: shared | room}; a part left out stays as it is."""
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst = set_guest_access(room, guest_id, topic_scope=data.get('topic_scope'), topics=data.get('topics'),
                               case_access=data.get('case_access'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(serialize_guest(gst, room, manage=True))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>/role', methods=['PUT'])
@ac_room_api_requires()
def set_war_room_guest_role(room_id, guest_id):
    """GitHub #196: a lead sets the guest's own role - body {role: observer | responder}."""
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst = set_guest_role(room, guest_id, data.get('role'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(serialize_guest(gst, room, manage=True))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>/revoke',
                           methods=['POST'])
@ac_room_api_requires()
def revoke_war_room_guest(room_id, guest_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    try:
        gst = revoke_guest(room, guest_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(serialize_guest(gst, room, manage=True))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>/extend',
                           methods=['POST'])
@ac_room_api_requires()
def extend_war_room_guest(room_id, guest_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        gst = extend_guest(room, guest_id, days=data.get('days'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(serialize_guest(gst, room, manage=True))


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/guests/<int:guest_id>',
                           methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_guest(room_id, guest_id):
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    try:
        delete_guest(room, guest_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response(204)


# ------------------------------------- read-only tab aggregations (v3 tabs)

@war_rooms_blueprint.route('/war-rooms/<int:room_id>/timeline', methods=['GET'])
@ac_room_api_requires()
def war_room_timeline(room_id):
    """Timelines tab payload: read-only CASE events (viewer-ACL) merged with
    the room's own timelines. The case-page timelines are only READ
    (invariant); room timelines are the read-write layer."""
    from app.business.war_rooms import room_timeline
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    out = room_timeline(room, _uid(), guest=_gid() or False,
                        limit=request.args.get('limit', 500))
    for r in out['events']:
        r['event_date'] = _iso(r['event_date'])
        w = r.get('event_date_wtz')
        if w is not None and hasattr(w, 'isoformat'):
            r['event_date_wtz'] = w.isoformat()
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/timelines',
                           methods=['POST'])
@ac_room_api_requires()
def create_war_room_timeline(room_id):
    from app.business.war_rooms import create_room_timeline
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        tl = create_room_timeline(room, data.get('name'), _uid(),
                                  color=data.get('color'), guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'id': tl.id, 'name': tl.name,
                                 'color': tl.color, 'event_count': 0})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/timelines/<int:timeline_id>',
    methods=['PUT'])
@ac_room_api_requires()
def update_war_room_timeline(room_id, timeline_id):
    from app.business.war_rooms import update_room_timeline
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    fields = {k: data.get(k) for k in ('name', 'color') if k in data}
    try:
        tl = update_room_timeline(room, timeline_id, **fields)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'id': tl.id, 'name': tl.name,
                                 'color': tl.color,
                                 'event_count': len(tl.events)})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/timelines/<int:timeline_id>',
    methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_timeline(room_id, timeline_id):
    from app.business.war_rooms import delete_room_timeline
    room, _, err = _resolve(room_id, 'lead')
    if err:
        return err
    try:
        delete_room_timeline(room, timeline_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': timeline_id})


def _timeline_event_row(ev):
    from app.business.war_rooms import event_local_iso
    return {'id': ev.id, 'timeline_id': ev.timeline_id,
            'event_date': _iso(ev.event_date),
            'event_tz': ev.event_tz or '+00:00',
            'event_date_wtz': event_local_iso(ev),
            'title': ev.title,
            'content': ev.content, 'category': ev.category,
            'color': ev.color, 'tags': ev.tags}


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/timelines/<int:timeline_id>/events',
    methods=['POST'])
@ac_room_api_requires()
def create_war_room_timeline_event(room_id, timeline_id):
    from app.business.war_rooms import add_timeline_event, parse_event_when
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        when, tz = parse_event_when(data.get('event_date'), data.get('event_tz'))
        ev = add_timeline_event(
            room, timeline_id, _uid(), data.get('title'), when,
            content=data.get('content'), category=data.get('category'),
            color=data.get('color'), tags=data.get('tags'), guest_id=_gid(),
            event_tz=tz)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_timeline_event_row(ev))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/timelines/<int:timeline_id>/events/<int:event_id>',
    methods=['PUT'])
@ac_room_api_requires()
def update_war_room_timeline_event(room_id, timeline_id, event_id):
    from app.business.war_rooms import update_timeline_event
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    fields = {}
    for k in ('title', 'content', 'category', 'color', 'tags'):
        if k in data:
            fields[k] = data.get(k)
    if 'event_date' in data:
        fields['event_date_raw'] = data.get('event_date')
    if 'event_tz' in data:
        fields['event_tz_raw'] = data.get('event_tz')
    try:
        ev = update_timeline_event(room, timeline_id, event_id, **fields)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success(_timeline_event_row(ev))


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/timelines/<int:timeline_id>/events/<int:event_id>',
    methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_timeline_event(room_id, timeline_id, event_id):
    from app.business.war_rooms import delete_timeline_event
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        delete_timeline_event(room, timeline_id, event_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': event_id})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/tasks', methods=['GET'])
@ac_room_api_requires()
def war_room_tasks(room_id):
    from app.business.war_rooms import room_tasks
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    rows = room_tasks(room, _uid(), guest=_gid() or False,
                      limit=request.args.get('limit', 200))
    for r in rows:
        r['task_last_update'] = _iso(r['task_last_update'])
    return response_api_success({'tasks': rows})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes', methods=['GET'])
@ac_room_api_requires()
def war_room_notes(room_id):
    from app.business.war_rooms import room_notes
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    out = room_notes(room, _uid(), guest=_gid() or False,
                     limit=request.args.get('limit', 200))
    for r in out['case_notes']:
        r['note_lastupdate'] = _iso(r['note_lastupdate'])
    for r in out['room_notes']:
        r['updated_at'] = _iso(r['updated_at'])
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/folders',
                           methods=['POST'])
@ac_room_api_requires()
def create_war_room_note_folder(room_id):
    from app.business.war_rooms import create_note_folder
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        f = create_note_folder(room, data.get('name'), _uid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'id': f.id, 'name': f.name})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/notes/folders/<int:folder_id>',
    methods=['PUT'])
@ac_room_api_requires()
def rename_war_room_note_folder(room_id, folder_id):
    from app.business.war_rooms import rename_note_folder
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        f = rename_note_folder(room, folder_id, data.get('name'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'id': f.id, 'name': f.name})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/notes/folders/<int:folder_id>',
    methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_note_folder(room_id, folder_id):
    from app.business.war_rooms import delete_note_folder
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        delete_note_folder(room, folder_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': folder_id})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/ics',
                           methods=['GET'])
@ac_room_api_requires()
def war_room_ics_state(room_id):
    """Which ICS forms (201/202/203/204/205A/209/214) exist in this room,
    by title."""
    from app.business.war_room_ics import ics_state
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    st = ics_state(room)
    return response_api_success({'present': st['present'], 'missing': st['missing'],
                                 'note_ids': st['note_ids']})


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/ics/seed',
                           methods=['POST'])
@ac_room_api_requires()
def seed_war_room_ics(room_id):
    """Create the missing ICS forms for this room (idempotent by title — an
    existing form is never touched). The same seeding runs automatically on
    the first case attach; this is the manual path for rooms that predate
    it or where a form was deleted."""
    from app.business.war_room_ics import seed_ics_notes
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        out = seed_ics_notes(room, _uid(), guest_id=_gid())
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    out['ai_task_id'] = None
    # A guest seeds the forms but never triggers the AI pass (guests get no
    # AI feature, maintainer decision) — the analysts run it from theirs.
    if out.get('created') and not _is_guest():
        from app.iris_engine.ai.ics_draft import enqueue_ics_draft_soft
        out['ai_task_id'] = enqueue_ics_draft_soft(room, current_user.id)
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/ics/ai-draft',
                           methods=['POST'])
@ac_room_api_requires()
def ai_draft_war_room_ics(room_id):
    """AI pass over the ICS forms: fills ONLY the fields still at their
    seeded `—` from the attached cases' material and marks every fill;
    anything the seed or an analyst wrote is never touched. Seeds any
    missing form first (the deterministic pass always precedes the AI
    pass). Async by default (202 + task_id, poll /api/v2/ai/jobs/<task_id>);
    ?sync=true runs inline for scripts. body.force=true bypasses the
    proposal cache."""
    from app.business.war_room_ics import seed_ics_notes
    from app.iris_engine.ai.ics_draft import IcsDraftError
    from app.iris_engine.ai.ics_draft import run_ics_draft
    room, _, err = _resolve(room_id, 'responder')
    if err:
        return err
    if room.status == 'closed':
        return response_api_error('Room is closed')
    try:
        seeded = seed_ics_notes(room, current_user.id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))

    data = request.get_json(silent=True) or {}
    force = bool(data.get('force', False))

    if request.args.get('sync') == 'true':
        try:
            out = run_ics_draft(room.id, current_user.id, force=force)
        except IcsDraftError as e:
            return response_api_error(str(e))
        out['seeded'] = seeded.get('created', [])
        return response_api_success(out)

    from app.iris_engine.ai.ai_jobs import enqueue_ai_job
    job = enqueue_ai_job(feature='ics_draft', case_id=None,
                         user_id=current_user.id,
                         params={'room_id': room.id, 'actor_id': current_user.id,
                                 'force': force})
    return response(202, data={'task_id': job.task_id, 'state': 'queued',
                               'seeded': seeded.get('created', [])})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/notes/room/<int:note_id>/ics-pdf', methods=['GET'])
@ac_room_api_requires()
def war_room_note_ics_pdf(room_id, note_id):
    """The official FEMA ICS form, filled from this room note (the note
    title names the form: "ICS 201 - ...", any folder). Read access, like
    reading the note. Response headers carry what a file body cannot:
    `X-IRIS-ICS-Overflow` (rows that did not fit, per block),
    `X-IRIS-ICS-Unreviewed` (AI-drafted fields still carrying their marker)
    and `X-IRIS-ICS-Unmapped` (note sections no block accepts). ?format=json
    returns the field values and the same report instead of the PDF."""
    from app.business.war_room_ics import form_number
    from app.business.war_room_ics_pdf import IcsPdfError
    from app.business.war_room_ics_pdf import build_field_values
    from app.business.war_room_ics_pdf import render_ics_pdf
    from app.business.war_rooms import _get_room_note
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    try:
        n = _get_room_note(room, note_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    number = form_number(n.title)
    if number is None:
        return response_api_error(
            'Not an ICS form: the note title must start with "ICS <number> - "')
    try:
        if request.args.get('format') == 'json':
            return response_api_success(build_field_values(number, n.content or ''))
        pdf, report = render_ics_pdf(number, n.content or '')
    except IcsPdfError as e:
        return response_api_error(str(e))
    resp = Response(pdf, mimetype='application/pdf')
    resp.headers['Content-Disposition'] = (
        'attachment; filename="ICS-%s-WR%d.pdf"' % (number, room.id))
    resp.headers['X-IRIS-ICS-Overflow'] = json.dumps(report['overflow'])
    resp.headers['X-IRIS-ICS-Unreviewed'] = str(report['unreviewed_ai_fields'])
    resp.headers['X-IRIS-ICS-Unmapped'] = json.dumps(report['unmapped'])
    return resp


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/room',
                           methods=['POST'])
@ac_room_api_requires()
def create_war_room_note(room_id):
    from app.business.war_rooms import create_room_note
    from app.business.war_rooms import serialize_room_note
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    try:
        n = create_room_note(room, _uid(), title=data.get('title'),
                             folder_id=data.get('folder_id'), guest_id=_gid(),
                             content=data.get('content'))
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    out = serialize_room_note(n)
    out['updated_at'] = _iso(out['updated_at'])
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/room/<int:note_id>',
                           methods=['GET'])
@ac_room_api_requires()
def get_war_room_note(room_id, note_id):
    from app.business.war_rooms import _get_room_note
    from app.business.war_rooms import serialize_room_note
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    try:
        n = _get_room_note(room, note_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    out = serialize_room_note(n)
    out['updated_at'] = _iso(out['updated_at'])
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/room/<int:note_id>',
                           methods=['PUT'])
@ac_room_api_requires()
def update_war_room_note(room_id, note_id):
    from app.business.war_rooms import serialize_room_note
    from app.business.war_rooms import update_room_note
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    data = request.get_json(silent=True) or {}
    fields = {k: data.get(k) for k in ('title', 'content', 'folder_id')
              if k in data}
    try:
        n = update_room_note(room, note_id, _uid(), guest_id=_gid(), **fields)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    out = serialize_room_note(n)
    out['updated_at'] = _iso(out['updated_at'])
    return response_api_success(out)


@war_rooms_blueprint.route('/war-rooms/<int:room_id>/notes/room/<int:note_id>',
                           methods=['DELETE'])
@ac_room_api_requires()
def delete_war_room_note(room_id, note_id):
    from app.business.war_rooms import delete_room_note
    room, _, err = _resolve(room_id, 'responder', guests=True)
    if err:
        return err
    try:
        delete_room_note(room, note_id)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    return response_api_success({'deleted': note_id})


@war_rooms_blueprint.route(
    '/war-rooms/<int:room_id>/notes/case/<int:case_id>/<int:note_id>',
    methods=['GET'])
@ac_room_api_requires()
def get_war_room_case_note(room_id, case_id, note_id):
    from app.business.war_rooms import get_case_note_for_room
    room, _, err = _resolve(room_id, 'observer', guests=True)
    if err:
        return err
    try:
        out = get_case_note_for_room(room, _uid(), case_id, note_id,
                                     guest=_gid() or False)
    except BusinessProcessingError as e:
        return response_api_error(str(e))
    out['updated_at'] = _iso(out['updated_at'])
    return response_api_success(out)


# The stream (GET /war-rooms/<id>/stream) lives in app/blueprints/rest/v2/war_room_stream (iris-ng 2026-11-08).
