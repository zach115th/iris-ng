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

"""War rooms slim v1 (iris-ng v2, Phase 6).

Roles: lead > responder > observer. Membership does NOT grant case access —
the room stream filters case activity per viewer by case ACL (v1 decision,
flagged for revisit). Rooms close rather than delete (v3 four-state model:
open/active/standby/closed); closed rooms reject writes, reads stay.

Chat transport is REST + short polling by DESIGN, not omission: the upstream
socket_io_event_handlers package is dead code — it is imported nowhere, and a
runtime probe of the running app showed the ONLY registered socket.io
namespace was /server-updates (the retired updater's, since removed). Client->server events (join/save/
change) have never worked in this tree, so there is no working precedent to
extend; a live socket layer is a deliberate later step.
"""

from datetime import datetime, timedelta, timezone

from sqlalchemy import desc
from sqlalchemy import func

import re

import app
from app import db
from app.business.errors import BusinessProcessingError
from app.business.notifications import notify
from app.business.notifications import notify_mentions
from app.business.war_room_guests import GUEST_ROLE
from app.business.war_room_guests import GUEST_ROLES
from app.iris_engine.access_control.utils import ac_get_fast_user_cases_access
from app.models.authorization import User
from app.models.models import AiArtifact
from app.models.models import SitRep
from app.models.models import SitRepRevision
from app.models.models import UserActivity
from app.models.models import WarRoomGuest
from app.models.models import WarRoom
from app.models.models import WarRoomCaseLink
from app.models.models import WarRoomMember
from app.models.models import WarRoomMessage
from app.models.models import WarRoomPoll
from app.models.models import WarRoomPollOption
from app.models.models import WarRoomPollVote
from app.models.models import WarRoomNote
from app.models.models import WarRoomNoteFolder
from app.models.models import WarRoomTask
from app.models.models import WarRoomTeam
from app.models.models import WarRoomTeamGuest
from app.models.models import WarRoomTeamMember
from app.models.models import WarRoomTeamTemplate
from app.models.models import WarRoomTimeline
from app.models.models import WarRoomTimelineEvent

log = app.app.logger

# iris-ng 2026-11-08: importing the activity log module attaches its session listener (app and workers).
from app.business import war_room_activity as _war_room_activity  # noqa: E402,F401

ROLE_RANK = {'observer': 1, 'responder': 2, 'lead': 3}

# v3 four-state model (maintainer decision). Only 'closed' is read-only;
# open/active/standby differ in meaning, not in what they permit.
ROOM_STATUSES = ('open', 'active', 'standby', 'closed')
ROOM_SEVERITIES = ('low', 'medium', 'high', 'critical')


def actor_label(user=None, guest=None, fallback='deleted user'):
    """Display name of whoever authored a room object: the user, else the
    guest ("Name (Organisation)"), else the fallback."""
    if user is not None:
        return user.name
    if guest is not None:
        return guest.label
    return fallback


def get_room(room_id):
    return db.session.get(WarRoom, room_id)


SLUG_RE = re.compile(r'^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$')


def slugify(name):
    s = re.sub(r'[^a-z0-9]+', '-', (name or '').lower()).strip('-')
    s = re.sub(r'-{2,}', '-', s)[:63].strip('-')
    return s or 'room'


def assign_slug(room, wanted=None):
    """Give the room a unique slug (derived from its name unless `wanted`).
    Session-only: the caller commits. A taken slug gets -2, -3, ..."""
    base = slugify(wanted or room.name)
    candidate = base
    n = 2
    while True:
        clash = (WarRoom.query.filter(WarRoom.slug == candidate,
                                      WarRoom.id != (room.id or -1)).first())
        if clash is None:
            room.slug = candidate
            return candidate
        candidate = f'{base[:60]}-{n}'
        n += 1


def room_slug(room):
    """The slug, minted on first read for rooms that predate the column."""
    if not room.slug:
        assign_slug(room)
        db.session.commit()
    return room.slug


def get_room_by_slug(slug):
    if not slug or not SLUG_RE.match(slug):
        return None
    return WarRoom.query.filter_by(slug=slug).first()


def user_room_role(room_id, user_id):
    """Membership role or None. Admin elevation is the REST layer's call —
    this answers only about actual membership."""
    m = WarRoomMember.query.filter_by(room_id=room_id, user_id=user_id).first()
    return m.role if m else None


def role_at_least(role, min_role):
    return ROLE_RANK.get(role, 0) >= ROLE_RANK.get(min_role, 99)


# ---- effective roles (GitHub #196) ----------------------------------------
# A team may carry a room role. A MEMBER acts with the highest of their own role and the roles of the teams
# they are in; a GUEST with the highest of their own (observer / responder) and their teams', never above
# responder. A team role never makes anyone a member: it raises the role of people the room already admits.

def highest_role(*roles):
    """The highest of the given room roles; None and unknown values are skipped; None when none is left."""
    best = None
    for r in roles:
        if r in ROLE_RANK and (best is None or ROLE_RANK[r] > ROLE_RANK[best]):
            best = r
    return best


def user_team_role(room_id, user_id):
    """The highest role the user's teams in this room carry (None when none)."""
    rows = (db.session.query(WarRoomTeam.role)
            .join(WarRoomTeamMember, WarRoomTeamMember.team_id == WarRoomTeam.id)
            .filter(WarRoomTeam.room_id == room_id, WarRoomTeamMember.user_id == user_id,
                    WarRoomTeam.role.isnot(None))
            .all())
    return highest_role(*[r[0] for r in rows])


def effective_user_role(room_id, user_id):
    """The role a room member acts with; None for a non-member, whatever teams they were once in."""
    own = user_room_role(room_id, user_id)
    if own is None:
        return None
    return highest_role(own, user_team_role(room_id, user_id))


def guest_team_role(guest):
    """The highest role the guest's teams in their room carry (None when none)."""
    rows = (db.session.query(WarRoomTeam.role)
            .join(WarRoomTeamGuest, WarRoomTeamGuest.team_id == WarRoomTeam.id)
            .filter(WarRoomTeam.room_id == guest.room_id, WarRoomTeamGuest.guest_id == guest.id,
                    WarRoomTeam.role.isnot(None))
            .all())
    return highest_role(*[r[0] for r in rows])


def effective_guest_role(guest):
    """The role a guest acts with: their own (observer / responder) raised by their teams', capped at
    responder - a guest is never a lead."""
    own = guest.role if guest.role in GUEST_ROLES else GUEST_ROLE
    best = highest_role(own, guest_team_role(guest))
    return GUEST_ROLE if best == 'lead' else best


def user_team_roles_by_room(user_id):
    """{room_id: the highest role the user's teams there carry}, one query for the rooms list."""
    out = {}
    for room_id, role in (db.session.query(WarRoomTeam.room_id, WarRoomTeam.role)
                          .join(WarRoomTeamMember, WarRoomTeamMember.team_id == WarRoomTeam.id)
                          .filter(WarRoomTeamMember.user_id == user_id, WarRoomTeam.role.isnot(None))
                          .all()):
        out[room_id] = highest_role(out.get(room_id), role)
    return out


def room_team_roles(room_id):
    """Per person, the highest team role in the room and the teams that give it:
    ({user_id: (role, [team names])}, {guest_id: (role, [team names])})."""
    teams = WarRoomTeam.query.filter(WarRoomTeam.room_id == room_id, WarRoomTeam.role.isnot(None)).all()
    users, guests = {}, {}

    def _add(bucket, key, team):
        role, names = bucket.get(key, (None, []))
        if role is None or ROLE_RANK[team.role] > ROLE_RANK[role]:
            bucket[key] = (team.role, [team.name])
        elif team.role == role:
            names.append(team.name)

    for t in sorted(teams, key=lambda x: x.name):
        for m in t.members:
            _add(users, m.user_id, t)
        for gm in t.guest_members:
            _add(guests, gm.guest_id, t)
    return users, guests


def rooms_for_user(user_id, all_rooms=False):
    """Rooms the user is a member of (all_rooms=True for server admins),
    every status included — the list page filters client-side via the v3
    chips. Returns (room, role|None) tuples, newest first."""
    if all_rooms:
        q = db.session.query(WarRoom, WarRoomMember.role).outerjoin(
            WarRoomMember, (WarRoomMember.room_id == WarRoom.id)
            & (WarRoomMember.user_id == user_id))
    else:
        q = db.session.query(WarRoom, WarRoomMember.role).join(
            WarRoomMember, (WarRoomMember.room_id == WarRoom.id)
            & (WarRoomMember.user_id == user_id))
    return q.order_by(desc(WarRoom.id)).all()


def create_room(name, description, creator_id, category_id=None):
    name = (name or '').strip()
    if not name:
        raise BusinessProcessingError('Room name is required')
    if category_id not in (None, ''):
        # iris-ng 2026-11-10: filed at creation (the New war room dialog's optional Category).
        from app.business.war_room_categories import get_category
        category_id = get_category(category_id).id
    else:
        category_id = None
    room = WarRoom(name=name, description=description or None,
                   created_by=creator_id, category_id=category_id)
    db.session.add(room)
    db.session.flush()
    assign_slug(room)
    db.session.add(WarRoomMember(room_id=room.id, user_id=creator_id,
                                 role='lead', added_by=creator_id))
    # #115: default teams ride in the SAME transaction as the room.
    seed_default_teams(room, creator_id)
    # iris-ng 2026-11-08: every room has its # Main topic row.
    from app.business.war_room_stream import ensure_topic
    ensure_topic(room, 'main', user_id=creator_id)
    db.session.commit()
    return room


def update_room(room, name=None, description=None, summary=None,
                severity=None, slug=None):
    if name is not None:
        name = name.strip()
        if not name:
            raise BusinessProcessingError('Room name cannot be empty')
        room.name = name
    if slug is not None:
        s = (slug or '').strip().lower()
        if not s:
            assign_slug(room)  # blank = derive from the (possibly new) name
        else:
            if not SLUG_RE.match(s):
                raise BusinessProcessingError(
                    'Slug: lowercase letters, digits and hyphens, 1-63 characters, '
                    'no leading or trailing hyphen')
            clash = WarRoom.query.filter(WarRoom.slug == s, WarRoom.id != room.id).first()
            if clash is not None:
                raise BusinessProcessingError('Slug already used by another room')
            room.slug = s
    if description is not None:
        room.description = description or None
    if summary is not None:
        room.summary = summary or None
    if severity is not None:
        # '' clears the severity; anything else must be in the catalog.
        if severity == '':
            room.severity = None
        elif severity in ROOM_SEVERITIES:
            room.severity = severity
        else:
            raise BusinessProcessingError('Invalid severity')
    db.session.commit()
    return room


def set_room_status(room, status, actor_id=None):
    if status not in ROOM_STATUSES:
        raise BusinessProcessingError('Invalid status')
    room.status = status
    # The archived_at column is the CLOSE time (closed_at in the API); archiving is archive_room().
    room.archived_at = datetime.utcnow() if status == 'closed' else None
    db.session.commit()
    _room_summary_refresh(room, actor_id, f'status:{status}')
    return room


def archive_room(room, actor_id=None):
    """iris-ng 2026-11-10 (maintainer: archived is neither closed nor deleted): file the room away from the list.
    It keeps its state, open or closed, and everything in it; restore_room() brings it back unchanged."""
    if room.archived_on is not None:
        raise BusinessProcessingError('The room is already archived')
    room.archived_on = datetime.utcnow()
    room.archived_by = actor_id
    db.session.commit()
    return room


def restore_room(room):
    if room.archived_on is None:
        raise BusinessProcessingError('The room is not archived')
    room.archived_on = None
    room.archived_by = None
    db.session.commit()
    return room


def delete_room(room):
    """Hard delete for an accidentally created room (lead-only at the
    endpoint). Every child table's room FK is ondelete=CASCADE — members,
    case links, teams + team members, messages, tasks, sitreps + revisions,
    polls + options + votes, timelines + events, notes + folders and the
    MISP link all go with the row, while linked CASES are untouched (the
    LINK cascades, the case does not). The bulk query DELETE bypasses ORM
    relationship handling on purpose so the database does the cascading.

    A room promoted from a correlation cluster frees the cluster by
    construction: the promoted-clusters map and the duplicate-promote guard
    only consult live rooms. Cached AI artifacts (sitrep drafts) are
    anchored WITHOUT an FK, so they are cleared explicitly rather than left
    as orphan cache rows.
    """
    from app.iris_engine.webhooks.listener import room_deleted
    room_deleted(room)          # iris-ng 2026-12-14: the bulk delete below passes no listener
    AiArtifact.query.filter_by(anchor_type='war_room',
                               anchor_id=room.id).delete()
    room_id = room.id
    WarRoom.query.filter_by(id=room_id).delete()
    db.session.commit()
    # iris-ng 2026-11-08: the files attached in its chat go with it (fail-soft; the rows cascaded).
    from app.business.war_room_stream import delete_room_files
    delete_room_files(room_id)


def _room_summary_refresh(room, actor_id, reason):
    """Post-commit, fail-soft: the Summary tab's operational summary
    regenerates itself on room events while it is untouched (never after an
    analyst edit, never on a closed room, never before the first Generate).
    The module decides; this is only the call site."""
    try:
        from app.iris_engine.ai.room_summary import auto_refresh
        auto_refresh(room, actor_id, reason)
    except Exception:  # noqa: BLE001 — a hook never breaks the write it follows
        app.app.logger.exception('room summary auto-refresh hook failed')


def _assert_writable(room):
    if room.status == 'closed':
        raise BusinessProcessingError('Room is closed')


def _lead_count(room_id):
    return WarRoomMember.query.filter_by(room_id=room_id, role='lead').count()


def add_member(room, user_id, role, actor_id):
    _assert_writable(room)
    if role not in ROLE_RANK:
        raise BusinessProcessingError('Invalid role')
    target = db.session.get(User, user_id)
    if target is None or not target.active:
        raise BusinessProcessingError('Invalid user')
    existing = WarRoomMember.query.filter_by(room_id=room.id,
                                             user_id=user_id).first()
    if existing:
        raise BusinessProcessingError('User is already a member')
    member = WarRoomMember(room_id=room.id, user_id=user_id, role=role,
                           added_by=actor_id)
    db.session.add(member)
    db.session.commit()
    # Post-commit, fail-soft by notify()'s contract. Actor-drop applies, so
    # the creator's own lead row (room creation) never self-notifies.
    notify('war_room_added', [user_id],
           f'You were added to war room "{room.name}"',
           object_type='war_room', object_id=room.id,
           url=f'/war-rooms/{room.id}', actor_id=actor_id)
    return member


def set_member_role(room, user_id, role):
    _assert_writable(room)
    if role not in ROLE_RANK:
        raise BusinessProcessingError('Invalid role')
    member = WarRoomMember.query.filter_by(room_id=room.id,
                                           user_id=user_id).first()
    if member is None:
        raise BusinessProcessingError('Not a member')
    # A room must always keep at least one lead.
    if member.role == 'lead' and role != 'lead' and _lead_count(room.id) <= 1:
        raise BusinessProcessingError('Cannot demote the last lead')
    member.role = role
    db.session.commit()
    return member


def remove_member(room, user_id):
    _assert_writable(room)
    member = WarRoomMember.query.filter_by(room_id=room.id,
                                           user_id=user_id).first()
    if member is None:
        raise BusinessProcessingError('Not a member')
    if member.role == 'lead' and _lead_count(room.id) <= 1:
        raise BusinessProcessingError('Cannot remove the last lead')
    db.session.delete(member)
    db.session.commit()


def room_case_ids(room_id):
    return [r.case_id for r in
            WarRoomCaseLink.query.filter_by(room_id=room_id).all()]


def attach_case(room, case_id, actor_id):
    """Caller has already verified the ACTOR's access to the case — attaching
    exposes case identity (name) to room members via the stream."""
    _assert_writable(room)
    existing = WarRoomCaseLink.query.filter_by(room_id=room.id,
                                               case_id=case_id).first()
    if existing:
        return existing
    link = WarRoomCaseLink(room_id=room.id, case_id=case_id,
                           added_by=actor_id)
    db.session.add(link)
    db.session.commit()
    _room_summary_refresh(room, actor_id, 'case_attached')
    return link


def detach_case(room, case_id, actor_id=None):
    _assert_writable(room)
    # An ORM delete (not a bulk one) so the activity log records the detach.
    for link in WarRoomCaseLink.query.filter_by(room_id=room.id, case_id=case_id).all():
        db.session.delete(link)
    db.session.commit()
    _room_summary_refresh(room, actor_id, 'case_detached')


def set_case_link_note(room, case_id, note):
    """The attachment note is a property of the case-in-this-room
    relationship (v3's "Primary case for this room")."""
    _assert_writable(room)
    link = WarRoomCaseLink.query.filter_by(room_id=room.id,
                                           case_id=case_id).first()
    if link is None:
        raise BusinessProcessingError('Case is not attached')
    link.note = (note or '').strip()[:500] or None
    db.session.commit()
    return link


def case_peek(room, viewer_id, case_id):
    """v3's click-to-peek modal: full case tiles + safe-rendered
    description. ACL-checked against the VIEWER — membership does not
    grant case access."""
    from app.business.cases import case_peek_payload
    link = WarRoomCaseLink.query.filter_by(room_id=room.id,
                                           case_id=int(case_id)).first()
    if link is None:
        raise BusinessProcessingError('Case is not attached')
    if int(case_id) not in room_visible_case_ids(room.id, viewer_id):
        raise BusinessProcessingError('Case is outside your access')
    # the tiles + summary come from the shared builder; the room adds only
    # what is room-specific (the per-attachment note)
    out = case_peek_payload(case_id)
    if out is None:
        raise BusinessProcessingError('Case is not attached')
    out['note'] = link.note
    return out


def member_user_ids(room_id):
    return [m.user_id for m in
            WarRoomMember.query.filter_by(room_id=room_id).all()]


# The team a published SitRep is addressed to (maintainer, 2026-09-18). Team
# names are stored lower-case (create_team / the templates normalise), so a
# plain equality is the case-insensitive match.
LEADERSHIP_TEAM_NAME = 'leadership'


def sitrep_leadership_user_ids(room_id):
    """Recipients of the leadership copy of a SitRep: the members of the
    room's @leadership team; when the room has no such team or it is empty
    (rooms from before the default teams, a disabled template, shells nobody
    filled), the room LEADS — a SitRep must reach someone accountable."""
    team = (WarRoomTeam.query
            .filter(WarRoomTeam.room_id == room_id,
                    func.lower(WarRoomTeam.name) == LEADERSHIP_TEAM_NAME)
            .first())
    ids = [m.user_id for m in team.members] if team is not None else []
    if not ids:
        ids = [m.user_id for m in
               WarRoomMember.query.filter_by(room_id=room_id, role='lead').all()]
    return ids


def sitrep_leadership_guests(room_id):
    """Guests placed in the @leadership team by a lead (maintainer decision
    2026-09-30): they get the FULL SitRep by email on publish. No fallback —
    a guest is on the list only when someone put them there."""
    team = (WarRoomTeam.query
            .filter(WarRoomTeam.room_id == room_id,
                    func.lower(WarRoomTeam.name) == LEADERSHIP_TEAM_NAME)
            .first())
    return team_guests(team) if team is not None else []


# ------------------------------------------------------------------- teams

# The team name is what people type after @ — same charset as the mention
# regex so a team token scans exactly like a login token.
_TEAM_NAME_RE = None


def _valid_team_name(name):
    global _TEAM_NAME_RE
    if _TEAM_NAME_RE is None:
        import re as _re
        _TEAM_NAME_RE = _re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')
    return bool(name) and bool(_TEAM_NAME_RE.match(name))


def list_teams(room):
    out = []
    for t in (WarRoomTeam.query.filter_by(room_id=room.id)
              .order_by(WarRoomTeam.name).all()):
        out.append({
            'id': t.id, 'name': t.name, 'description': t.description,
            'color': t.color,
            # GitHub #196: the room role the team gives its members, or None.
            'role': t.role,
            'members': ([{'user_id': m.user_id, 'guest_id': None, 'is_guest': False,
                          'user_name': m.user.name if m.user else 'deleted user'}
                         for m in t.members]
                        + [{'user_id': None, 'guest_id': gm.guest_id, 'is_guest': True,
                            'user_name': gm.guest.label if gm.guest else 'removed guest'}
                           for gm in t.guest_members]),
        })
    return out


def create_team(room, name, user_id, description=None, color=None,
                guest_id=None):
    _assert_writable(room)
    name = (name or '').strip().lstrip('@').lower()
    if not _valid_team_name(name):
        raise BusinessProcessingError(
            'Team name must be letters/digits/._- (e.g. ir-leads)')
    if WarRoomTeam.query.filter_by(room_id=room.id, name=name).first():
        raise BusinessProcessingError('A team with that name already exists')
    t = WarRoomTeam(room_id=room.id, name=name,
                    description=(description or '').strip()[:500] or None,
                    color=color if _valid_color(color) else None,
                    created_by=user_id, created_by_guest_id=guest_id)
    db.session.add(t)
    db.session.commit()
    return t


def _get_team(room, team_id):
    t = db.session.get(WarRoomTeam, int(team_id))
    if t is None or t.room_id != room.id:
        raise BusinessProcessingError('Invalid team')
    return t


TEAM_ROLE_LEAD_ONLY = 'Only a lead can change a team that carries a room role.'


def _assert_team_change(t, actor_role):
    """GitHub #196: a team that carries a role is a lead's to change - its people, the team itself, the
    role - or a responder could raise themselves (or anyone) by joining it. A team without a role keeps
    today's rule (responders and guests manage it)."""
    if t.role is not None and actor_role != 'lead':
        raise BusinessProcessingError(TEAM_ROLE_LEAD_ONLY)


def set_team_role(room, team_id, role):
    """A lead gives the team a room role (lead / responder / observer) or takes it away (None or '')."""
    _assert_writable(room)
    t = _get_team(room, team_id)
    if role is None or role == '':
        role = None
    elif role not in ROLE_RANK:
        raise BusinessProcessingError('Invalid role')
    t.role = role
    db.session.commit()
    return t


def delete_team(room, team_id, actor_role=None):
    _assert_writable(room)
    t = _get_team(room, team_id)
    _assert_team_change(t, actor_role)
    db.session.delete(t)
    db.session.commit()


def add_team_member(room, team_id, user_id, actor_role=None):
    """Teams group ROOM members only; a team that carries a role raises its members' role (GitHub #196)."""
    _assert_writable(room)
    t = _get_team(room, team_id)
    _assert_team_change(t, actor_role)
    if user_room_role(room.id, user_id) is None:
        raise BusinessProcessingError('User is not a member of this room')
    if not WarRoomTeamMember.query.filter_by(team_id=t.id,
                                             user_id=user_id).first():
        db.session.add(WarRoomTeamMember(team_id=t.id, user_id=user_id))
        db.session.commit()
    return t


def remove_team_member(room, team_id, user_id, actor_role=None):
    _assert_writable(room)
    t = _get_team(room, team_id)
    _assert_team_change(t, actor_role)
    for row in WarRoomTeamMember.query.filter_by(team_id=t.id, user_id=user_id).all():
        db.session.delete(row)
    db.session.commit()


def add_team_guest(room, team_id, guest_id, actor_role=None):
    """Guests of THIS room only (active ones); a team's role raises a guest's, never above responder."""
    from app.business.war_room_guests import get_guest
    from app.business.war_room_guests import guest_is_active
    _assert_writable(room)
    t = _get_team(room, team_id)
    _assert_team_change(t, actor_role)
    g = get_guest(room, guest_id)
    if not guest_is_active(g, room):
        raise BusinessProcessingError('Guest is not active in this room')
    if not WarRoomTeamGuest.query.filter_by(team_id=t.id, guest_id=g.id).first():
        db.session.add(WarRoomTeamGuest(team_id=t.id, guest_id=g.id))
        db.session.commit()
    return t


def remove_team_guest(room, team_id, guest_id, actor_role=None):
    _assert_writable(room)
    t = _get_team(room, team_id)
    _assert_team_change(t, actor_role)
    for row in WarRoomTeamGuest.query.filter_by(team_id=t.id, guest_id=int(guest_id)).all():
        db.session.delete(row)
    db.session.commit()


def team_guests(team):
    """The team's ACTIVE guest rows (a revoked or expired guest is skipped)."""
    from app.business.war_room_guests import guest_is_active
    return [gm.guest for gm in team.guest_members
            if gm.guest is not None and guest_is_active(gm.guest)]


# ---- team templates (#115, Settings > War Room Teams) --------------------
# Org-wide defaults: every NEW room gets one EMPTY team per enabled template.
# Shells only, by maintainer decision — the lead adds people. Seeding runs
# inside room creation's transaction (create_room, promote) and never
# touches an existing room; a seeded team is an ordinary room team after.

def _normalise_team_name(name):
    return (name or '').strip().lstrip('@').lower()


def list_team_templates(active_only=False):
    q = WarRoomTeamTemplate.query
    if active_only:
        q = q.filter(WarRoomTeamTemplate.is_active.is_(True))
    return q.order_by(WarRoomTeamTemplate.sort_order,
                      WarRoomTeamTemplate.id).all()


def team_template_row(t):
    return {'id': t.id, 'name': t.name, 'description': t.description,
            'color': t.color, 'is_active': bool(t.is_active),
            'sort_order': t.sort_order,
            'created_at': t.created_at.isoformat() + 'Z' if t.created_at else None,
            'created_by': t.created_by}


def create_team_template(name, user_id, description=None, color=None,
                         is_active=True):
    name = _normalise_team_name(name)
    if not _valid_team_name(name):
        raise BusinessProcessingError(
            'Team name must be letters/digits/._- (e.g. leadership)')
    if WarRoomTeamTemplate.query.filter_by(name=name).first():
        raise BusinessProcessingError('A team template with that name already exists')
    if color and not _valid_color(color):
        raise BusinessProcessingError('Colour must be a #hex value')
    last = (WarRoomTeamTemplate.query
            .order_by(desc(WarRoomTeamTemplate.sort_order)).first())
    t = WarRoomTeamTemplate(
        name=name, description=(description or '').strip()[:500] or None,
        color=color or None, is_active=bool(is_active),
        sort_order=(last.sort_order + 1) if last else 0, created_by=user_id)
    db.session.add(t)
    db.session.commit()
    return t


def _get_team_template(template_id):
    t = db.session.get(WarRoomTeamTemplate, int(template_id))
    if t is None:
        raise BusinessProcessingError('Invalid team template')
    return t


def update_team_template(template_id, **fields):
    t = _get_team_template(template_id)
    if 'name' in fields and fields['name'] is not None:
        name = _normalise_team_name(fields['name'])
        if not _valid_team_name(name):
            raise BusinessProcessingError(
                'Team name must be letters/digits/._- (e.g. leadership)')
        dup = WarRoomTeamTemplate.query.filter_by(name=name).first()
        if dup is not None and dup.id != t.id:
            raise BusinessProcessingError('A team template with that name already exists')
        t.name = name
    if 'description' in fields:
        t.description = (fields['description'] or '').strip()[:500] or None
    if 'color' in fields:
        c = fields['color']
        if c and not _valid_color(c):
            raise BusinessProcessingError('Colour must be a #hex value')
        t.color = c or None
    if 'is_active' in fields and fields['is_active'] is not None:
        t.is_active = bool(fields['is_active'])
    db.session.commit()
    return t


def delete_team_template(template_id):
    t = _get_team_template(template_id)
    db.session.delete(t)
    db.session.commit()


def reorder_team_templates(ids):
    """ids = the full desired order. Listed templates take positions
    0..n-1; anything not listed keeps a position after them (never lost)."""
    try:
        wanted = [int(i) for i in (ids or [])]
    except (TypeError, ValueError):
        raise BusinessProcessingError('Invalid order')
    rows = {t.id: t for t in WarRoomTeamTemplate.query.all()}
    if any(i not in rows for i in wanted):
        raise BusinessProcessingError('Unknown team template in order')
    pos = 0
    for i in wanted:
        rows[i].sort_order = pos
        pos += 1
    for t in sorted((t for t in rows.values() if t.id not in wanted),
                    key=lambda t: (t.sort_order, t.id)):
        t.sort_order = pos
        pos += 1
    db.session.commit()


def seed_default_teams(room, user_id):
    """Add one EMPTY WarRoomTeam per enabled template that the room does not
    already have (by name). Adds to the session only — the caller owns the
    transaction, so a room and its default teams commit together. Returns
    the names seeded, in order."""
    existing = {t.name for t in
                WarRoomTeam.query.filter_by(room_id=room.id).all()}
    out = []
    for tpl in list_team_templates(active_only=True):
        if tpl.name in existing:
            continue
        db.session.add(WarRoomTeam(room_id=room.id, name=tpl.name,
                                   description=tpl.description,
                                   color=tpl.color, created_by=user_id))
        existing.add(tpl.name)
        out.append(tpl.name)
    return out


def _notify_guest_mentions(room, content, title, body, actor_guest_id=None, topic=None):
    """@handle in a message emails that guest (guests have no in-app bell;
    maintainer decision 2026-09-30). Active guests only; a guest mentioning
    themself is skipped; trailing punctuation on the token is tolerated.
    2026-12-02: never a guest who does not read the message's topic - their
    handles come back (the poster is told). Fail-soft."""
    skipped = []
    try:
        import re as _re
        from app.business import war_room_guests as _wg
        by_handle = _wg.active_guests_by_handle(room)
        if not by_handle:
            return skipped
        tokens = set()
        for tok in _re.findall(r'@([A-Za-z0-9][A-Za-z0-9._-]{0,63})', content or ''):
            tokens.add(tok.lower())
            tokens.add(tok.lower().rstrip('._-'))
        hit = [g for h, g in by_handle.items() if h in tokens and g.id != actor_guest_id]
        if not hit:
            return skipped
        addr = _wg.room_portal_address(room)
        for g in hit:
            if topic is not None and not _guest_reads_topic(g, topic):
                skipped.append('@' + _wg.guest_handle(g))
                continue
            _wg.queue_guest_email(
                g, f'[IRIS-NG] {title}',
                f'{title}\n\n{body}\n\n' + (f'Room address: {addr}\n' if addr else ''))
    except Exception:
        app.app.logger.exception('guest mention notify failed')
    return skipped


def _guest_reads_topic(g, topic):
    from app.business import war_room_guests as _wg
    names = _wg.guest_topic_names(g)
    return names is None or (topic or 'main') in names


def _notify_team_mentions(room, content, title, body, actor_id, topic=None):
    """@team-name in a message notifies every member of that team (v3).
    Recipients are intersected with CURRENT room members at send time —
    someone who left the room stops receiving team pings. 2026-12-02: a
    team's guest who does not read the message's topic gets no email (their
    handles come back). Fail-soft."""
    skipped = []
    try:
        import re as _re
        teams = WarRoomTeam.query.filter_by(room_id=room.id).all()
        if not teams:
            return skipped
        tokens = {t.lower() for t in
                  _re.findall(r'@([A-Za-z0-9][A-Za-z0-9._-]{0,63})',
                              content or '')}
        if not tokens:
            return skipped
        members = set(member_user_ids(room.id))
        recipients = set()
        guests = {}
        for t in teams:
            if t.name.lower() in tokens:
                recipients |= {m.user_id for m in t.members}
                for g in team_guests(t):
                    if topic is not None and not _guest_reads_topic(g, topic):
                        from app.business import war_room_guests as _wg
                        skipped.append('@' + _wg.guest_handle(g))
                        continue
                    guests[g.id] = g
        recipients &= members
        if recipients:
            notify('mention', list(recipients), title, body=body,
                   object_type='war_room', object_id=room.id,
                   url=f'/war-rooms/{room.id}?pane=stream', actor_id=actor_id,
                   keep_actor=True)
        if guests:
            from app.business import war_room_guests as _wg
            addr = _wg.room_portal_address(room)
            for g in guests.values():
                _wg.queue_guest_email(
                    g, f'[IRIS-NG] {title}',
                    f'{title}\n\n{body}\n\n' + (f'Room address: {addr}\n' if addr else ''))
    except Exception:
        app.app.logger.exception('team mention notify failed')
    return skipped


MESSAGE_KINDS = ('message', 'note', 'decision')


def add_message(room, user_id, content, topic='main', kind='message',
                parent_id=None, thread_title=None, pinned=False,
                guest_id=None):
    from app.business import war_room_stream as _ws
    from app.models import war_room_stream_vocab as _sv
    _assert_writable(room)
    content = (content or '').strip()
    if not content:
        raise BusinessProcessingError('Empty message')
    if len(content) > _sv.MESSAGE_MAX:
        raise BusinessProcessingError('Message is too long')
    if kind not in MESSAGE_KINDS:
        raise BusinessProcessingError('Invalid message kind')
    topic = _ws.clean_topic_name(topic or 'main')
    root = None
    if parent_id:
        parent = db.session.get(WarRoomMessage, int(parent_id))
        # A reply is only valid inside its own room, and always anchors to
        # the ROOT of the thread (one-level threading, replies to a reply
        # re-anchor to the same root).
        if parent is None or parent.room_id != room.id or parent.deleted_at is not None:
            raise BusinessProcessingError('Invalid reply target')
        root = db.session.get(WarRoomMessage, parent.parent_id) if parent.parent_id else parent
        if root is None or root.deleted_at is not None:
            raise BusinessProcessingError('Invalid reply target')
        if guest_id and not _ws.topic_readable(_ws.guest_topics(guest_id), root.topic):
            # 2026-12-02: a thread of a topic the guest does not read does not exist for them
            raise BusinessProcessingError('Invalid reply target')
        # A reply lives in its thread's topic.
        topic = root.topic
    # iris-ng 2026-11-08: an archived topic is read-only; attachments must be files of this room (2026-12-02: that
    # the poster may read). A guest who reads listed topics only posts in theirs; a topic they start is theirs.
    _ws.check_message_files(room, content, guest_id)
    topic = _ws.admit_topic(room, topic, user_id=user_id, guest_id=guest_id)
    title = ' '.join((thread_title or '').split())[:_sv.THREAD_TITLE_MAX] or None
    msg = WarRoomMessage(room_id=room.id, user_id=user_id, guest_id=guest_id,
                         content=content,
                         topic=topic, kind=kind, parent_id=root.id if root else None,
                         thread_title=title if root is None else None,
                         pinned=bool(pinned))
    db.session.add(msg)
    db.session.flush()
    # Followers: the author of a named thread follows it; a reply makes the thread's author and the
    # replier followers (unless either unfollowed it before).
    if root is not None:
        _ws.ensure_follow(root.id, user_id=root.user_id if root.guest_id is None else None,
                          guest_id=root.guest_id)
        _ws.ensure_follow(root.id, user_id=user_id, guest_id=guest_id)
    elif title:
        _ws.ensure_follow(msg.id, user_id=user_id, guest_id=guest_id)
    db.session.commit()
    # Post-commit, both fail-soft by contract. war_room_message is
    # QUIET-BY-DEFAULT (per-event code default in notifications.py) so
    # emitting on every message is safe — only opted-in members get rows.
    # Mentions ride the normal 'mention' event, restricted to members.
    members = member_user_ids(room.id)
    author = db.session.get(User, user_id) if user_id else None
    guest = db.session.get(WarRoomGuest, guest_id) if guest_id else None
    author_name = actor_label(author, guest, 'someone')
    notify('war_room_message', members,
           f'{author_name} in war room "{room.name}"',
           body=content[:280], object_type='war_room', object_id=room.id,
           url=f'/war-rooms/{room.id}?pane=stream', actor_id=user_id)
    notify_mentions(content,
                    f'{author_name} mentioned you in war room "{room.name}"',
                    body=content[:280], object_type='war_room',
                    object_id=room.id, url=f'/war-rooms/{room.id}?pane=stream',
                    actor_id=user_id, allowed_user_ids=members)
    skipped = _notify_team_mentions(
        room, content,
        f'{author_name} mentioned your team in war room "{room.name}"',
        content[:280], user_id, topic=topic)
    skipped += _notify_guest_mentions(
        room, content,
        f'{author_name} mentioned you in war room "{room.name}"',
        content[:500], actor_guest_id=guest_id, topic=topic)
    # 2026-12-02: the guests a mention did not reach (they do not read this topic), for the poster
    msg.iris_not_notified = sorted(set(skipped))
    if root is not None:
        _ws.notify_thread_reply(room, root, msg, author_name, actor_id=user_id, actor_guest_id=guest_id)
    return msg


def set_message_pinned(room, message_id, pinned, guest_id=None):
    from app.business import war_room_stream as _ws
    _assert_writable(room)
    msg = db.session.get(WarRoomMessage, int(message_id))
    if msg is None or msg.room_id != room.id or msg.deleted_at is not None:
        raise BusinessProcessingError('Invalid message')
    if guest_id and not _ws.topic_readable(_ws.guest_topics(guest_id), msg.topic):
        raise BusinessProcessingError('Invalid message')
    msg.pinned = bool(pinned)
    db.session.commit()
    return msg


# --------------------------------------------------------------- room tasks

def list_room_tasks(room):
    return (WarRoomTask.query.filter_by(room_id=room.id)
            .order_by(WarRoomTask.status.desc(), desc(WarRoomTask.id)).all())


ROOM_TASK_STATUSES = ('no_status', 'todo', 'in_progress', 'on_hold',
                      'done', 'cancelled')


def _check_assignee(room, assignee_id, current_id=None):
    """An active user who is a MEMBER of the room, else an error. iris-ng 2.44.1: any active user was accepted, and
    an assignee outside the room was sent a task_assigned notification for a room they cannot open. A task's
    current assignee is kept as it is (one assigned before 2.44.1, or a member who has left since) - only a
    change is checked."""
    if assignee_id is None:
        return None
    uid = int(assignee_id)
    if current_id is not None and uid == current_id:
        return uid
    target = db.session.get(User, uid)
    if target is None or not target.active:
        raise BusinessProcessingError('Invalid assignee')
    if WarRoomMember.query.filter_by(room_id=room.id, user_id=uid).first() is None:
        raise BusinessProcessingError('Invalid assignee (not a member of this room)')
    return uid


def _check_assignee_guest(room, guest_id, current_id=None):
    """An ACTIVE guest of THIS room, else an error (maintainer 2026-09-30:
    room tasks may be assigned to guests). iris-ng 2.44.1: the task's current guest assignee is kept as it is (an
    edit of a task whose guest was revoked since), as `_check_assignee` keeps its current user."""
    if guest_id is None:
        return None
    if current_id is not None and int(guest_id) == current_id:
        return current_id
    from app.business.war_room_guests import guest_is_active
    g = db.session.get(WarRoomGuest, int(guest_id))
    if g is None or g.room_id != room.id or not guest_is_active(g, room):
        raise BusinessProcessingError('Invalid assignee (not an active guest of this room)')
    return g.id


def _email_task_to_guest(room, task, guest_id):
    from app.business import war_room_guests as _wg
    g = db.session.get(WarRoomGuest, int(guest_id)) if guest_id else None
    if g is None:
        return
    addr = _wg.room_portal_address(room)
    _wg.queue_guest_email(
        g, f'[IRIS-NG] Task "{task.title}" assigned to you in "{room.name}"',
        f'You were assigned the task "{task.title}" in the incident coordination room '
        f'"{room.name}".\n\n' + (f'{task.description}\n\n' if task.description else '')
        + (f'Room address: {addr}\n' if addr else ''))


def add_room_task(room, title, actor_id, assignee_id=None, description=None,
                  status='no_status', due_date=None, tags=None,
                  parent_task_id=None, created_by_guest_id=None,
                  assignee_guest_id=None):
    _assert_writable(room)
    title = (title or '').strip()
    if not title:
        raise BusinessProcessingError('Task title is required')
    status = status or 'no_status'
    if status not in ROOM_TASK_STATUSES:
        raise BusinessProcessingError('Invalid status')
    if assignee_id and assignee_guest_id:
        raise BusinessProcessingError('A task has one assignee: a user or a guest')
    assignee_id = _check_assignee(room, assignee_id)
    assignee_guest_id = _check_assignee_guest(room, assignee_guest_id)
    if parent_task_id:
        parent = db.session.get(WarRoomTask, int(parent_task_id))
        # One-level subtasks: parent must be a top-level task in this room.
        if (parent is None or parent.room_id != room.id
                or parent.parent_task_id is not None):
            raise BusinessProcessingError('Invalid parent task')
        parent_task_id = parent.id
    task = WarRoomTask(room_id=room.id, title=title,
                       description=(description or '').strip() or None,
                       assignee_id=assignee_id, status=status,
                       assignee_guest_id=assignee_guest_id,
                       due_date=due_date,
                       tags=(tags or '').strip() or None,
                       parent_task_id=parent_task_id, created_by=actor_id,
                       created_by_guest_id=created_by_guest_id)
    if status == 'done':
        task.done_at = datetime.utcnow()
        task.done_by = actor_id
        task.done_by_guest_id = created_by_guest_id
    db.session.add(task)
    db.session.commit()
    if assignee_id and (actor_id is None or int(assignee_id) != int(actor_id)):
        # Room tasks ride the existing task_assigned event (post-commit,
        # fail-soft by notify()'s contract).
        notify('task_assigned', [assignee_id],
               f'Task "{title}" assigned to you in war room "{room.name}"',
               object_type='war_room', object_id=room.id,
               url=f'/war-rooms/{room.id}?pane=tasks', actor_id=actor_id)
    if assignee_guest_id:
        _email_task_to_guest(room, task, assignee_guest_id)
    return task


def set_room_task(room, task_id, actor_id, status=None, assignee_id=None,
                  title=None, description=None, due_date=None, tags=None,
                  clear_due=False, guest_id=None, assignee_guest_id=None):
    _assert_writable(room)
    task = db.session.get(WarRoomTask, int(task_id))
    if task is None or task.room_id != room.id:
        raise BusinessProcessingError('Invalid task')
    if title is not None:
        t = title.strip()
        if not t:
            raise BusinessProcessingError('Task title cannot be empty')
        task.title = t
    if description is not None:
        task.description = description.strip() or None
    if status is not None:
        if status not in ROOM_TASK_STATUSES:
            raise BusinessProcessingError('Invalid status')
        was_done = task.status == 'done'
        task.status = status
        if status == 'done' and not was_done:
            task.done_at = datetime.utcnow()
            task.done_by = actor_id
            task.done_by_guest_id = guest_id
        elif status != 'done':
            task.done_at = None
            task.done_by = None
            task.done_by_guest_id = None
    if assignee_guest_id is not None:
        # Assigning a guest replaces a user assignee and vice versa (one
        # assignee per task); 0 / '' clears the guest assignee.
        new_guest = (_check_assignee_guest(room, assignee_guest_id, task.assignee_guest_id)
                     if assignee_guest_id else None)
        changed_guest = new_guest != task.assignee_guest_id
        task.assignee_guest_id = new_guest
        if new_guest:
            task.assignee_id = None
            if changed_guest:
                db.session.flush()
                _email_task_to_guest(room, task, new_guest)
    if assignee_id is not None:
        new_assignee = _check_assignee(room, assignee_id, task.assignee_id) if assignee_id else None
        changed = new_assignee != task.assignee_id
        task.assignee_id = new_assignee
        if new_assignee:
            task.assignee_guest_id = None
        # A guest actor has no user id: every assignment by a guest is to
        # someone else, so it always notifies.
        if (changed and new_assignee
                and (actor_id is None or int(new_assignee) != int(actor_id))):
            notify('task_assigned', [new_assignee],
                   f'Task "{task.title}" assigned to you in war room '
                   f'"{room.name}"',
                   object_type='war_room', object_id=room.id,
                   url=f'/war-rooms/{room.id}?pane=tasks', actor_id=actor_id)
    if due_date is not None:
        task.due_date = due_date
    elif clear_due:
        task.due_date = None
    if tags is not None:
        task.tags = tags.strip() or None
    db.session.commit()
    return task


def delete_room_task(room, task_id):
    _assert_writable(room)
    task = db.session.get(WarRoomTask, int(task_id))
    if task is None or task.room_id != room.id:
        raise BusinessProcessingError('Invalid task')
    db.session.delete(task)   # CASCADE removes subtasks
    db.session.commit()


# -------------------------------------------------------------------- polls

def poll_is_closed(poll):
    if poll.closed:
        return True
    return poll.closes_at is not None and poll.closes_at < datetime.utcnow()


def create_poll(room, user_id, question, options, multiple=False,
                anonymous=False, closes_at=None, guest_id=None, topic='main'):
    """2026-12-02: a poll belongs to the topic it is started in (# Main when
    none is given), admitted as a message's topic is."""
    from app.business import war_room_stream as _ws
    _assert_writable(room)
    question = (question or '').strip()
    if not question:
        raise BusinessProcessingError('Poll question is required')
    texts = [str(o).strip() for o in (options or []) if str(o).strip()]
    if len(texts) < 2 or len(texts) > 20:
        raise BusinessProcessingError('A poll needs 2 to 20 options')
    topic = _ws.admit_topic(room, topic if isinstance(topic, str) else 'main', user_id=user_id, guest_id=guest_id)
    poll = WarRoomPoll(room_id=room.id, question=question,
                       multiple=bool(multiple), anonymous=bool(anonymous),
                       closes_at=closes_at, created_by=user_id,
                       created_by_guest_id=guest_id, topic=topic)
    db.session.add(poll)
    db.session.flush()
    for pos, txt in enumerate(texts):
        db.session.add(WarRoomPollOption(poll_id=poll.id, text=txt,
                                         position=pos))
    db.session.commit()
    return poll


def _get_room_poll(room, poll_id, guest_id=None):
    from app.business import war_room_stream as _ws
    poll = db.session.get(WarRoomPoll, int(poll_id))
    if poll is None or poll.room_id != room.id:
        raise BusinessProcessingError('Invalid poll')
    if guest_id and poll.topic is not None and not _ws.topic_readable(_ws.guest_topics(guest_id), poll.topic):
        raise BusinessProcessingError('Invalid poll')
    return poll


def vote_poll(room, poll_id, user_id, option_id, guest_id=None):
    """Toggle a vote. Everyone with room access may vote (v3 wording), so
    the endpoint gates at observer. Single-choice polls replace the voter's
    previous vote."""
    from app.business import war_room_stream as _ws
    _assert_writable(room)
    poll = _get_room_poll(room, poll_id, guest_id)
    if poll_is_closed(poll):
        raise BusinessProcessingError('Poll is closed')
    if poll.topic is not None:
        _ws.assert_topic_open(room, poll.topic)  # an archived topic is read-only (backlog #51), its polls too
    opt = db.session.get(WarRoomPollOption, int(option_id))
    if opt is None or opt.poll_id != poll.id:
        raise BusinessProcessingError('Invalid option')
    if user_id is None and guest_id is None:
        raise BusinessProcessingError('Invalid voter')
    voter = ({'user_id': user_id} if user_id is not None
             else {'guest_id': guest_id})
    existing = WarRoomPollVote.query.filter_by(option_id=opt.id, **voter).first()
    if existing is not None:
        db.session.delete(existing)
    else:
        if not poll.multiple:
            WarRoomPollVote.query.filter_by(poll_id=poll.id, **voter).delete()
        db.session.add(WarRoomPollVote(poll_id=poll.id, option_id=opt.id, **voter))
    db.session.commit()
    return poll


def close_poll(room, poll_id, user_id, is_lead, guest_id=None):
    poll = _get_room_poll(room, poll_id, guest_id)
    mine = ((user_id is not None and poll.created_by == user_id)
            or (guest_id is not None and poll.created_by_guest_id == guest_id))
    if not mine and not is_lead:
        raise BusinessProcessingError(
            'Only the poll creator or a lead can close a poll')
    poll.closed = True
    db.session.commit()
    return poll


def _voter_key(v):
    return ('u', v.user_id) if v.user_id is not None else ('g', v.guest_id)


def serialize_poll(poll, viewer_id, viewer_guest_id=None):
    votes = WarRoomPollVote.query.filter_by(poll_id=poll.id).all()
    by_opt = {}
    for v in votes:
        by_opt.setdefault(v.option_id, []).append(v)
    voters_total = len({_voter_key(v) for v in votes})
    me = (('u', viewer_id) if viewer_id is not None else ('g', viewer_guest_id))
    return {
        'id': poll.id, 'question': poll.question, 'topic': poll.topic,
        'multiple': poll.multiple, 'anonymous': poll.anonymous,
        'closed': poll_is_closed(poll),
        'closes_at': poll.closes_at,
        'created_by': poll.created_by,
        'created_by_name': actor_label(poll.creator, poll.creator_guest, None),
        # iris-ng 2.44.1: whether the VIEWER started it (close_poll's own rule, a lead aside). The page compared
        # created_by with its own user id - null for every guest, so a guest saw "Close poll" on every guest's poll.
        'mine': ((viewer_id is not None and poll.created_by == viewer_id)
                 or (viewer_guest_id is not None and poll.created_by_guest_id == viewer_guest_id)),
        'total_voters': voters_total,
        'options': [{
            'id': o.id, 'text': o.text,
            'count': len(by_opt.get(o.id, [])),
            'voted': any(_voter_key(v) == me
                         for v in by_opt.get(o.id, [])),
            # Voter names are withheld on anonymous polls BY THE SERVER —
            # never rely on the client to hide them.
            'voters': ([] if poll.anonymous else
                       [actor_label(v.user, v.guest)
                        for v in by_opt.get(o.id, [])]),
        } for o in poll.options],
    }


# ------------------------------------------------------------------- topics

def room_topics(room):
    """Topic names, 'main' always first (the topics endpoint carries their state)."""
    from app.business.war_room_stream import topic_rows
    return [t['name'] for t in topic_rows(room)]


def list_messages(room, before_id=None, limit=50, guest_id=None):
    """Keyset pagination on the (room_id, id) index, newest first (a guest's: of the topics they read)."""
    from app.business import war_room_stream as _ws
    limit = min(int(limit or 50), 100)
    # iris-ng (backlog #51): a deleted message is kept for the record but read by no one - this list returned its
    # content to every member and guest after the Stream had hidden it.
    q = WarRoomMessage.query.filter(WarRoomMessage.room_id == room.id, WarRoomMessage.deleted_at.is_(None))
    names = _ws.guest_topics(guest_id)
    if names is not None:
        q = q.filter(WarRoomMessage.topic.in_(sorted(names)))
    if before_id:
        q = q.filter(WarRoomMessage.id < int(before_id))
    return q.order_by(desc(WarRoomMessage.id)).limit(limit).all()


# --------------------------------------------------- promote from discovery

class ClusterAlreadyPromoted(BusinessProcessingError):
    """The cluster already has an active room — carry it for the 409."""
    def __init__(self, room):
        super().__init__('Cluster already promoted')
        self.room = room


def promote_cluster_to_room(cluster_id, user_id, min_shared=2,
                            start_date=None, end_date=None):
    """Promote a COMPUTED correlation cluster into a war room. Rooms are
    NEVER auto-created (user rule) — this runs only on an explicit click.

    The report is recomputed server-side under the ACTOR's ACL (never trust
    a client-supplied case list), the analyst-edited cluster narrative
    (display_content) seeds the room summary AND the first SitRep draft,
    and the campaign tag + cluster hash ride along as provenance. The
    correlation ENGINE is reused, not reimplemented."""
    from app.business.ioc_correlation import build_correlation_report

    report = build_correlation_report(user_id, min_shared=min_shared,
                                      start_date=start_date,
                                      end_date=end_date)
    cluster = next((c for c in report.get('clusters', [])
                    if c.get('cluster_id') == cluster_id), None)
    if cluster is None:
        raise BusinessProcessingError(
            'Cluster not found in the current report — it may have changed '
            'with the filters')

    # Any non-closed room occupies the cluster; closing it frees the
    # cluster for re-promotion.
    existing = WarRoom.query.filter(
        WarRoom.source_cluster_id == cluster_id,
        WarRoom.status != 'closed').first()
    if existing is not None:
        raise ClusterAlreadyPromoted(existing)

    # Narrative seed is best-effort: promote must work without one.
    name = f'Cluster {cluster_id}'
    narrative_prose = None
    try:
        import json as _json
        from app.iris_engine.ai.cluster_narrative import get_latest_cluster_narrative
        art = get_latest_cluster_narrative(min(cluster['case_ids']), cluster_id)
        if art is not None:
            obj = _json.loads(art.display_content)
            if obj.get('suggested_name'):
                name = str(obj['suggested_name'])[:120]
            narrative_prose = (obj.get('narrative') or '').strip() or None
    except Exception:
        log.exception('promote: narrative seed failed for cluster %s '
                      '(promoting without it)', cluster_id)

    room = WarRoom(
        name=name,
        description=f'Promoted from correlation cluster {cluster_id}',
        summary=narrative_prose,
        source_cluster_id=cluster_id,
        campaign_tag=cluster.get('suggested_campaign_tag'),
        created_by=user_id)
    db.session.add(room)
    db.session.flush()
    assign_slug(room)
    db.session.add(WarRoomMember(room_id=room.id, user_id=user_id,
                                 role='lead', added_by=user_id))
    # #115: a promoted room is a new room — same default teams.
    seed_default_teams(room, user_id)
    for cid in cluster['case_ids']:
        db.session.add(WarRoomCaseLink(room_id=room.id, case_id=cid,
                                       added_by=user_id))
    if narrative_prose:
        db.session.add(SitRep(
            room_id=room.id, title=f'Initial situation — {name}'[:255],
            content=narrative_prose, created_by=user_id))
    db.session.commit()
    return room


# ------------------------------------------------------------------ sitreps

def list_sitreps(room):
    return (SitRep.query.filter_by(room_id=room.id)
            .order_by(desc(SitRep.id)).all())


def get_sitrep(room, sitrep_id):
    s = db.session.get(SitRep, sitrep_id)
    # A sitrep is only reachable through its own room.
    if s is None or s.room_id != room.id:
        return None
    return s


def create_sitrep(room, title, content, user_id, guest_id=None):
    _assert_writable(room)
    title = (title or '').strip()
    if not title:
        raise BusinessProcessingError('SitRep title is required')
    s = SitRep(room_id=room.id, title=title, content=content or None,
               created_by=user_id, created_by_guest_id=guest_id)
    db.session.add(s)
    db.session.commit()
    return s


def update_sitrep(room, sitrep, title=None, content=None, user_id=None,
                  guest_id=None):
    """Snapshot the CURRENT state as a revision, then apply the edit
    (NoteRevisions pattern). Published sitreps stay editable — the revision
    trail is what makes that safe."""
    _assert_writable(room)
    if title is not None and not title.strip():
        raise BusinessProcessingError('SitRep title cannot be empty')
    last = (SitRepRevision.query.filter_by(sitrep_id=sitrep.id)
            .order_by(desc(SitRepRevision.revision_number)).first())
    db.session.add(SitRepRevision(
        sitrep_id=sitrep.id,
        revision_number=(last.revision_number + 1) if last else 1,
        title=sitrep.title, content=sitrep.content, user_id=user_id,
        guest_id=guest_id))
    if title is not None:
        sitrep.title = title.strip()
    if content is not None:
        sitrep.content = content or None
    sitrep.updated_at = datetime.utcnow()
    db.session.commit()
    return sitrep


def publish_sitrep(room, sitrep, user_id):
    _assert_writable(room)
    if sitrep.status == 'published':
        raise BusinessProcessingError('SitRep is already published')
    sitrep.status = 'published'
    sitrep.published_at = datetime.utcnow()
    sitrep.published_by = user_id
    db.session.commit()
    # Post-commit, fail-soft by notify()'s contract. Fires on the draft ->
    # published transition ONLY: later edits of a published SitRep write
    # revisions (update_sitrep) and re-notify nobody (maintainer decision).
    #
    # Two audiences, two events: the @leadership team (or the room leads)
    # gets the FULL report on the leadership event (in-app + email by code
    # default); everyone else in the room keeps the teaser on the ordinary
    # event. A leadership recipient is removed from the member set so nobody
    # is told twice.
    title = f'SitRep "{sitrep.title}" published in war room "{room.name}"'
    leadership = set(sitrep_leadership_user_ids(room.id))
    members = set(member_user_ids(room.id)) - leadership
    notify('sitrep_published_leadership', list(leadership), title,
           body=(sitrep.content or ''),
           object_type='war_room', object_id=room.id,
           url=f'/war-rooms/{room.id}?pane=sitreps', actor_id=user_id)
    notify('sitrep_published', list(members), title,
           body=(sitrep.content or '')[:280],
           object_type='war_room', object_id=room.id,
           url=f'/war-rooms/{room.id}?pane=sitreps', actor_id=user_id)
    # Leadership GUESTS get the full report by email (they have no in-app
    # notifications). Fail-soft by the email helper's contract.
    from app.business import war_room_guests as _wg
    addr = _wg.room_portal_address(room)
    for g in sitrep_leadership_guests(room.id):
        _wg.queue_guest_email(
            g, f'[IRIS-NG] {title}',
            f'{title}\n\n{sitrep.content or ""}\n\n'
            + (f'Room address: {addr}\n' if addr else ''))
    # The summary never READS SitReps (circular reporting); a publish is
    # still a room event that moves the operational picture on.
    _room_summary_refresh(room, user_id, 'sitrep_published')
    return sitrep


def delete_sitrep(room, sitrep):
    """Lead-only at the REST layer. v3 parity (maintainer decision
    2026-08-26): published SitReps are deletable too — supersedes the
    earlier published-undeletable rule."""
    _assert_writable(room)
    db.session.delete(sitrep)
    db.session.commit()


def sitrep_revisions(sitrep):
    return (SitRepRevision.query.filter_by(sitrep_id=sitrep.id)
            .order_by(desc(SitRepRevision.revision_number)).all())


def room_stream(room, viewer_id, limit=50, viewer_guest_id=None, kinds=None, before=None, topics=None,
                q=None, include_replies=False):
    """The newest stream items (iris-ng 2026-11-08: one paged feed, app.business.war_room_stream). Kinds:
    app.models.war_room_stream_vocab.KINDS - messages and polls, the room's activity log (notes, pins,
    SitReps, cases attached / detached, tasks, members, the room's state and priority...), the attached
    cases' activity FILTERED to the cases the viewer can open (membership does not grant case access) and
    the decision trail. Newest first."""
    from app.business.war_room_stream import stream_page
    return stream_page(room, viewer_id, viewer_guest_id=viewer_guest_id, kinds=kinds, before=before,
                       limit=limit, topics=topics, q=q, include_replies=include_replies)['items']


# --------------------------------------------- read-only tab aggregations

def _visibility_guest_id(guest):
    """The guest a case-visibility call is for: their id, or True = the request's own guest (None outside a request,
    where no principal exists)."""
    if isinstance(guest, bool):
        from flask import g as _g
        from flask import has_app_context
        p = getattr(_g, 'room_principal', None) if has_app_context() else None
        return p.guest_id if (p is not None and getattr(p, 'is_guest', False)) else None
    return int(guest)


def room_visible_case_ids(room_id, viewer_id, guest=False):
    """Linked cases THIS viewer may read through the room. A user is bound
    by their case ACL (membership never grants case access). A guest has no
    ACL at all: by maintainer decision (2026-09-30) every case attached to
    the room is shared with its guests, so attaching IS the sharing act -
    unless the lead set the guest to the room's own content only
    (case_access 'room', 2026-12-02): such a guest reads no case.
    `guest` is the guest's id (or True for the request's own guest).
    A caller that does not say `guest` gets nothing for a guest."""
    linked = room_case_ids(room_id)
    if guest:
        gid = _visibility_guest_id(guest)
        if gid is not None:
            from app.business.war_room_guests import guest_shares_cases
            gst = db.session.get(WarRoomGuest, gid)
            if gst is None or gst.room_id != room_id or not guest_shares_cases(gst):
                return []
        return linked
    if viewer_id is None:
        return []
    acl = set(ac_get_fast_user_cases_access(viewer_id) or [])
    return [c for c in linked if c in acl]


def room_timeline(room, viewer_id, limit=500, guest=False):
    """The Timelines tab payload: read-only CASE events (linked cases the
    VIEWER can access — the case-page timelines are only READ, invariant)
    merged with the room's OWN timelines (read-write coordination
    annotations, maintainer decision). Enriched for the v3 card layout:
    category, colour, tags, parent (tree view), asset/IOC counts (bulk
    queries — never per-row)."""
    from sqlalchemy import func
    from app.models.cases import CasesEvent
    from app.models.models import CaseEventCategory
    from app.models.models import CaseEventsAssets
    from app.models.models import CaseEventsIoc
    from app.models.models import EventCategory
    visible = room_visible_case_ids(room.id, viewer_id, guest=guest)
    events = []
    if visible:
        rows = (CasesEvent.query
                .filter(CasesEvent.case_id.in_(visible))
                .order_by(desc(CasesEvent.event_date))
                .limit(min(int(limit or 500), 1000)).all())
        ids = [e.event_id for e in rows]
        asset_counts = dict(
            db.session.query(CaseEventsAssets.event_id, func.count())
            .filter(CaseEventsAssets.event_id.in_(ids))
            .group_by(CaseEventsAssets.event_id).all()) if ids else {}
        ioc_counts = dict(
            db.session.query(CaseEventsIoc.event_id, func.count())
            .filter(CaseEventsIoc.event_id.in_(ids))
            .group_by(CaseEventsIoc.event_id).all()) if ids else {}
        cats = dict(
            db.session.query(CaseEventCategory.event_id, EventCategory.name)
            .join(EventCategory,
                  CaseEventCategory.category_id == EventCategory.id)
            .filter(CaseEventCategory.event_id.in_(ids)).all()) if ids else {}
        for e in rows:
            events.append({
                'source': 'case', 'event_id': e.event_id,
                'case_id': e.case_id,
                'event_date': e.event_date, 'event_title': e.event_title,
                'event_tz': e.event_tz, 'event_date_wtz': e.event_date_wtz,
                'event_content': (e.event_content or '')[:400],
                'category': cats.get(e.event_id),
                'color': e.event_color,
                'tags': e.event_tags or '',
                'parent_event_id': e.parent_event_id,
                'asset_count': asset_counts.get(e.event_id, 0),
                'ioc_count': ioc_counts.get(e.event_id, 0),
            })

    timelines = []
    for tl in (WarRoomTimeline.query.filter_by(room_id=room.id)
               .order_by(WarRoomTimeline.id).all()):
        timelines.append({'id': tl.id, 'name': tl.name, 'color': tl.color,
                          'event_count': len(tl.events)})
        for e in tl.events:
            events.append({
                'source': 'room', 'event_id': e.id,
                'timeline_id': tl.id, 'timeline_name': tl.name,
                'event_date': e.event_date, 'event_title': e.title,
                'event_tz': e.event_tz or '+00:00',
                'event_date_wtz': event_local_iso(e),
                'event_content': (e.content or '')[:400],
                # Events without their own colour inherit the timeline's
                # (v3 behaviour — the swatch on the New-timeline modal).
                'category': e.category, 'color': e.color or tl.color,
                'tags': e.tags or '', 'parent_event_id': None,
                'asset_count': 0, 'ioc_count': 0,
            })
    events.sort(key=lambda x: x['event_date'] or datetime.min, reverse=True)
    return {'timelines': timelines, 'events': events,
            'visible_cases': len(visible)}


# ------------------------------------------------------- room timelines

_COLOR_RE = None


def _valid_color(color):
    """Colours land in a style attribute — validate the shape server-side,
    never trust free text into CSS."""
    global _COLOR_RE
    if _COLOR_RE is None:
        import re as _re
        _COLOR_RE = _re.compile(r'^#[0-9a-fA-F]{3,8}$')
    return bool(color) and bool(_COLOR_RE.match(color))


def create_room_timeline(room, name, user_id, color=None, guest_id=None):
    _assert_writable(room)
    name = (name or '').strip()
    if not name:
        raise BusinessProcessingError('Timeline name is required')
    tl = WarRoomTimeline(room_id=room.id, name=name[:120],
                         color=color if _valid_color(color) else None,
                         created_by=user_id, created_by_guest_id=guest_id)
    db.session.add(tl)
    db.session.commit()
    return tl


def _get_room_timeline(room, timeline_id):
    tl = db.session.get(WarRoomTimeline, int(timeline_id))
    if tl is None or tl.room_id != room.id:
        raise BusinessProcessingError('Invalid timeline')
    return tl


def update_room_timeline(room, timeline_id, **fields):
    _assert_writable(room)
    tl = _get_room_timeline(room, timeline_id)
    if 'name' in fields and fields['name'] is not None:
        n = (fields['name'] or '').strip()
        if not n:
            raise BusinessProcessingError('Timeline name cannot be empty')
        tl.name = n[:120]
    if 'color' in fields:
        tl.color = fields['color'] if _valid_color(fields['color']) else None
    db.session.commit()
    return tl


def delete_room_timeline(room, timeline_id):
    _assert_writable(room)
    tl = _get_room_timeline(room, timeline_id)
    db.session.delete(tl)
    db.session.commit()


# ------------------------------------------- room event dates (UTC + offset)
# Mirrors the case timeline: `event_date` is the instant in UTC (naive),
# `event_tz` the +HH:MM offset the analyst entered it in, so the UI can show
# UTC everywhere and still re-open the editor with what was typed.
_TZ_RE = re.compile(r'^[+-]\d{2}:\d{2}$')


def _parse_offset(tz):
    sign = -1 if tz[0] == '-' else 1
    return sign * timedelta(hours=int(tz[1:3]), minutes=int(tz[4:6]))


def _fmt_offset(td):
    total = int(td.total_seconds())
    sign = '+' if total >= 0 else '-'
    total = abs(total)
    return '%s%02d:%02d' % (sign, total // 3600, (total % 3600) // 60)


def parse_event_when(value, tz=None):
    """ISO date-time (+ optional `tz` offset) -> (naive UTC datetime, offset).

    An aware value (`...Z` or `...+02:00`) carries its own offset and wins; a
    naive value is read in `tz`, or as UTC when no offset is given (what every
    API client got before the offset existed). A malformed value or offset is
    a BusinessProcessingError (-> 400), never a silent default."""
    if value is None or value == '':
        return None, None
    if tz not in (None, '') and not _TZ_RE.match(str(tz)):
        raise BusinessProcessingError('Invalid time zone offset, use +HH:MM')
    try:
        dt = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        raise BusinessProcessingError('Invalid event date')
    if dt.tzinfo is not None:
        off = dt.utcoffset() or timedelta(0)
        return dt.astimezone(timezone.utc).replace(tzinfo=None), _fmt_offset(off)
    tz = tz or '+00:00'
    return dt - _parse_offset(tz), tz


def event_local_iso(ev):
    """The event's wall-clock in the offset it was entered in (no suffix)."""
    if ev.event_date is None:
        return None
    return (ev.event_date + _parse_offset(ev.event_tz or '+00:00')).isoformat()


def add_timeline_event(room, timeline_id, user_id, title, event_date,
                       content=None, category=None, color=None, tags=None,
                       guest_id=None, event_tz=None):
    _assert_writable(room)
    tl = _get_room_timeline(room, timeline_id)
    title = (title or '').strip()
    if not title:
        raise BusinessProcessingError('Event title is required')
    if event_date is None:
        raise BusinessProcessingError('Event date is required')
    ev = WarRoomTimelineEvent(
        timeline_id=tl.id, event_date=event_date, event_tz=event_tz, title=title,
        content=content or None, category=(category or '').strip()[:64] or None,
        color=color if _valid_color(color) else None,
        tags=(tags or '').strip() or None, created_by=user_id,
        created_by_guest_id=guest_id)
    db.session.add(ev)
    db.session.commit()
    return ev


def _get_timeline_event(room, timeline_id, event_id):
    tl = _get_room_timeline(room, timeline_id)
    ev = db.session.get(WarRoomTimelineEvent, int(event_id))
    if ev is None or ev.timeline_id != tl.id:
        raise BusinessProcessingError('Invalid event')
    return ev


def update_timeline_event(room, timeline_id, event_id, **fields):
    _assert_writable(room)
    ev = _get_timeline_event(room, timeline_id, event_id)
    if 'title' in fields and fields['title'] is not None:
        t = fields['title'].strip()
        if not t:
            raise BusinessProcessingError('Event title cannot be empty')
        ev.title = t
    # Dates arrive RAW here so the offset rule lives in one place:
    #  - event_date (+ optional event_tz): re-read -> new instant + offset;
    #  - event_tz alone: the typed wall-clock stays, the instant moves (the
    #    "I entered it in the wrong zone" correction).
    if fields.get('event_date_raw') not in (None, ''):
        utc, tz = parse_event_when(fields['event_date_raw'], fields.get('event_tz_raw'))
        ev.event_date, ev.event_tz = utc, tz
    elif fields.get('event_tz_raw') not in (None, ''):
        tz = str(fields['event_tz_raw'])
        if not _TZ_RE.match(tz):
            raise BusinessProcessingError('Invalid time zone offset, use +HH:MM')
        local = ev.event_date + _parse_offset(ev.event_tz or '+00:00')
        ev.event_date, ev.event_tz = local - _parse_offset(tz), tz
    if 'content' in fields:
        ev.content = fields['content'] or None
    if 'category' in fields:
        ev.category = (fields['category'] or '').strip()[:64] or None
    if 'color' in fields:
        ev.color = fields['color'] if _valid_color(fields['color']) else None
    if 'tags' in fields:
        ev.tags = (fields['tags'] or '').strip() or None
    ev.updated_at = datetime.utcnow()
    db.session.commit()
    return ev


def delete_timeline_event(room, timeline_id, event_id):
    _assert_writable(room)
    ev = _get_timeline_event(room, timeline_id, event_id)
    db.session.delete(ev)
    db.session.commit()


def room_tasks(room, viewer_id, limit=200, guest=False):
    """Aggregated case tasks across linked, viewer-accessible cases."""
    from app.models.models import CaseTasks
    from app.models.models import TaskStatus
    visible = room_visible_case_ids(room.id, viewer_id, guest=guest)
    if not visible:
        return []
    rows = (db.session.query(CaseTasks, TaskStatus.status_name)
            .outerjoin(TaskStatus, CaseTasks.task_status_id == TaskStatus.id)
            .filter(CaseTasks.task_case_id.in_(visible))
            .order_by(desc(CaseTasks.task_last_update))
            .limit(min(int(limit or 200), 500)).all())
    return [{
        'task_id': t.id, 'case_id': t.task_case_id,
        'task_title': t.task_title, 'status_name': status_name,
        'task_last_update': t.task_last_update,
    } for t, status_name in rows]


def room_notes(room, viewer_id, limit=200, guest=False):
    """The Notes tab payload: read-write ROOM notes + folders, plus
    read-only note titles across linked, viewer-accessible cases (the
    case-page notes are only READ by the room — invariant)."""
    from app.models.models import Notes
    folders = [{'id': f.id, 'name': f.name}
               for f in (WarRoomNoteFolder.query
                         .filter_by(room_id=room.id)
                         .order_by(WarRoomNoteFolder.name).all())]
    own = [{
        'id': n.id, 'title': n.title, 'folder_id': n.folder_id,
        'updated_at': n.updated_at or n.created_at,
        'updated_by_name': _note_author(n),
    } for n in (WarRoomNote.query.filter_by(room_id=room.id)
                .order_by(WarRoomNote.title).all())]
    visible = room_visible_case_ids(room.id, viewer_id, guest=guest)
    case_rows = []
    if visible:
        rows = (Notes.query
                .filter(Notes.note_case_id.in_(visible))
                .order_by(desc(Notes.note_lastupdate))
                .limit(min(int(limit or 200), 500)).all())
        case_rows = [{
            'note_id': n.note_id, 'case_id': n.note_case_id,
            'note_title': n.note_title,
            'note_lastupdate': n.note_lastupdate,
        } for n in rows]
    return {'folders': folders, 'room_notes': own, 'case_notes': case_rows}


def get_case_note_for_room(room, viewer_id, case_id, note_id, guest=False):
    """One linked-case note, read-only, ACL-checked against the VIEWER.
    Content is returned server-rendered (render_markdown_safe) only —
    the room never edits case notes."""
    from app.iris_engine.safe_markdown import render_markdown_safe
    from app.models.models import Notes
    visible = room_visible_case_ids(room.id, viewer_id, guest=guest)
    if int(case_id) not in visible:
        raise BusinessProcessingError('Invalid note')
    n = db.session.get(Notes, int(note_id))
    if n is None or n.note_case_id != int(case_id):
        raise BusinessProcessingError('Invalid note')
    return {
        'note_id': n.note_id, 'case_id': n.note_case_id,
        'title': n.note_title,
        'content_html': render_markdown_safe(n.note_content or ''),
        'updated_at': n.note_lastupdate,
    }


def create_note_folder(room, name, user_id):
    _assert_writable(room)
    name = (name or '').strip()
    if not name:
        raise BusinessProcessingError('Folder name is required')
    f = WarRoomNoteFolder(room_id=room.id, name=name[:120],
                          created_by=user_id)
    db.session.add(f)
    db.session.commit()
    return f


def _get_note_folder(room, folder_id):
    f = db.session.get(WarRoomNoteFolder, int(folder_id))
    if f is None or f.room_id != room.id:
        raise BusinessProcessingError('Invalid folder')
    return f


def rename_note_folder(room, folder_id, name):
    _assert_writable(room)
    f = _get_note_folder(room, folder_id)
    name = (name or '').strip()
    if not name:
        raise BusinessProcessingError('Folder name cannot be empty')
    f.name = name[:120]
    db.session.commit()
    return f


def delete_note_folder(room, folder_id):
    """Deleting a folder MOVES its notes to the root — never deletes
    content (FK is SET NULL; made explicit here so ORM state agrees)."""
    _assert_writable(room)
    f = _get_note_folder(room, folder_id)
    WarRoomNote.query.filter_by(room_id=room.id, folder_id=f.id).update(
        {'folder_id': None})
    db.session.delete(f)
    db.session.commit()


def create_room_note(room, user_id, title=None, folder_id=None, guest_id=None,
                     content=None):
    """`content` (iris-ng #137): the /note slash command creates a note WITH
    its body in one call; the Notes-tab buttons keep creating an empty one."""
    _assert_writable(room)
    title = (title or '').strip() or 'New note'
    if folder_id:
        _get_note_folder(room, folder_id)
    n = WarRoomNote(room_id=room.id, title=title[:255],
                    folder_id=folder_id or None, content=(content or ''),
                    created_by=user_id, created_by_guest_id=guest_id)
    db.session.add(n)
    db.session.commit()
    return n


def _get_room_note(room, note_id):
    n = db.session.get(WarRoomNote, int(note_id))
    if n is None or n.room_id != room.id:
        raise BusinessProcessingError('Invalid note')
    return n


def _note_author(n):
    if n.editor:
        return n.editor.name
    if getattr(n, 'editor_guest', None):
        return n.editor_guest.label
    if n.creator:
        return n.creator.name
    if getattr(n, 'creator_guest', None):
        return n.creator_guest.label
    return None


def serialize_room_note(n):
    from app.business.war_room_ics import form_number
    from app.iris_engine.safe_markdown import render_markdown_safe
    return {
        'id': n.id, 'title': n.title, 'folder_id': n.folder_id,
        'content': n.content or '',
        'content_html': render_markdown_safe(n.content or ''),
        # '201', '205A', ... when the title names an ICS form (the PDF
        # export offers itself on those notes); None otherwise.
        'ics_form': form_number(n.title),
        'updated_at': n.updated_at or n.created_at,
        'updated_by_name': _note_author(n),
    }


def update_room_note(room, note_id, user_id, guest_id=None, **fields):
    _assert_writable(room)
    n = _get_room_note(room, note_id)
    if 'title' in fields and fields['title'] is not None:
        t = (fields['title'] or '').strip()
        if not t:
            raise BusinessProcessingError('Note title cannot be empty')
        n.title = t[:255]
    if 'content' in fields:
        n.content = fields['content'] or ''
    if 'folder_id' in fields:
        fid = fields['folder_id']
        if fid:
            _get_note_folder(room, fid)
        n.folder_id = fid or None
    n.updated_at = datetime.utcnow()
    n.updated_by = user_id
    n.updated_by_guest_id = guest_id if user_id is None else None
    db.session.commit()
    from app.business.war_room_ics import form_number
    if form_number(n.title):
        _room_summary_refresh(room, user_id, f'ics_note:{form_number(n.title)}')
    return n


def delete_room_note(room, note_id):
    _assert_writable(room)
    n = _get_room_note(room, note_id)
    db.session.delete(n)
    db.session.commit()
