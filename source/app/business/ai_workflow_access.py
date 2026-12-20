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

"""Who may do what with an AI workflow (iris-ng 2026-12-18).

Every route under /api/v2/manage/ai-workflows needs *AI workflows manage* or server administrator first. Then each
workflow says who besides its owner (`ai_workflow.owner_id`: its maker, unless a server administrator handed it on) may
open it: every builder (`builders_access`: none, view or edit) and the groups it is shared with (`ai_workflow_share`,
each to view or to edit). A user's level is the highest of these:

  manage  its owner and every server administrator: all of the below, and switch it on or off, file it under a
          category, publish it, share it, delete it
  edit    change and save its graph, name and description, restore a version, cancel a run - never its Active switch,
          its category, its limits or its sharing (MANAGE_FIELDS)
  view    open it, its versions and runs, test it, export it, copy it
  None    the workflow is left out of every list, of the Runs page and of the category counts, and answers 404 as one
          that does not exist

What a workflow does by itself (an event, a schedule, another workflow) and a run an analyst starts from a case or an
alert do not depend on any of this. `levels()` and `visible_ids()` answer the same question, one for rows in hand, one
in SQL; the suite holds them to the same answer.
"""
from sqlalchemy import delete
from sqlalchemy import func
from sqlalchemy import or_
from sqlalchemy import select

from app import db
from app.business.ai_workflows import WorkflowError
from app.business.ai_workflows import _user_names
from app.business.ai_workflows import key_uses
from app.models import ai_workflow_vocab as aw
from app.models.models import AiWorkflow
from app.models.models import AiWorkflowShare

RANK = {None: 0, 'view': 1, 'edit': 2, 'manage': 3}
SHARED = ('view', 'edit')               # the builders_access values that open a workflow to every builder

# What only `manage` changes on a save; `edit` may send each one only as it is stored.
MANAGE_FIELDS = (('is_enabled', 'its Active switch'), ('category_id', 'its category'),
                 ('runs_per_hour', 'its limits'), ('tokens_per_run', 'its limits'), ('dedup_minutes', 'its limits'),
                 ('skip_while_active', 'its limits'))

REFUSED = {
    'edit': 'You may open and test this workflow, not change it: its owner or a server administrator shares it with '
            'you to edit.',
    'manage': 'Only the owner of this workflow or a server administrator does that.',
}


def groups_of(user_id):
    """The ids of the groups the user is in."""
    from app.models.authorization import UserGroup
    return set(db.session.scalars(select(UserGroup.group_id).where(UserGroup.user_id == user_id)).all())


def _share_levels(workflow_ids, groups):
    """{workflow id: 'edit' | 'view'}: the most a share with one of the groups gives."""
    ids = [i for i in workflow_ids if i is not None]
    if not ids or not groups:
        return {}
    out = {}
    for workflow_id, can_edit in db.session.execute(
            select(AiWorkflowShare.workflow_id, AiWorkflowShare.can_edit).where(
                AiWorkflowShare.workflow_id.in_(ids), AiWorkflowShare.group_id.in_(list(groups)))):
        level = 'edit' if can_edit else 'view'
        if RANK[level] > RANK[out.get(workflow_id)]:
            out[workflow_id] = level
    return out


def levels(workflows, user_id, is_admin):
    """{workflow id: the user's level} of the workflows given (None: the user may not see it)."""
    if is_admin:
        return {w.id: 'manage' for w in workflows}
    shared = _share_levels([w.id for w in workflows], groups_of(user_id))
    out = {}
    for w in workflows:
        if w.owner_id is not None and w.owner_id == user_id:
            out[w.id] = 'manage'
            continue
        best = shared.get(w.id)
        everyone = w.builders_access if w.builders_access in SHARED else None
        out[w.id] = everyone if RANK[everyone] > RANK[best] else best
    return out


def level(w, user_id, is_admin):
    return levels([w], user_id, is_admin)[w.id]


def need(w, user_id, is_admin, at_least):
    """The user's level on the workflow, refused below `at_least`: 404 when they may not see it at all (as a workflow
    that does not exist), 403 when they may see it."""
    got = level(w, user_id, is_admin)
    if got is None:
        raise WorkflowError('No such workflow.', 404)
    if RANK[got] < RANK[at_least]:
        raise WorkflowError(REFUSED[at_least], 403)
    return got


def visible_ids(user_id, is_admin):
    """The ids of the workflows the user may see; None = every one (a server administrator)."""
    if is_admin:
        return None
    groups = groups_of(user_id)
    seen = [AiWorkflow.owner_id == user_id, AiWorkflow.builders_access.in_(SHARED)]
    if groups:
        seen.append(AiWorkflow.id.in_(select(AiWorkflowShare.workflow_id).where(
            AiWorkflowShare.group_id.in_(list(groups)))))
    return set(db.session.scalars(select(AiWorkflow.id).where(or_(*seen))).all())


def _same(value, stored):
    """A sent value equal to the stored one, of the same type (True is not 1)."""
    if value is None or stored is None:
        return value is None and stored is None
    return type(value) is type(stored) and value == stored


def guard_change(w, body, got):
    """A save by a user who may edit but not manage: each manage-only field may be sent only as it is stored."""
    if got == 'manage' or not isinstance(body, dict):
        return
    for key, label in MANAGE_FIELDS:
        if key in body and not _same(body[key], getattr(w, key)):
            raise WorkflowError('Only the owner of this workflow or a server administrator changes %s.' % label, 403,
                                key)


def shares_of(workflow_ids):
    """{workflow id: [{id, name, can_edit}]} (each list by group name)."""
    from app.models.authorization import Group
    ids = [i for i in workflow_ids if i is not None]
    out = {i: [] for i in ids}
    if not ids:
        return out
    for workflow_id, group_id, name, can_edit in db.session.execute(
            select(AiWorkflowShare.workflow_id, AiWorkflowShare.group_id, Group.group_name, AiWorkflowShare.can_edit)
            .join(Group, Group.group_id == AiWorkflowShare.group_id).where(AiWorkflowShare.workflow_id.in_(ids))
            .order_by(func.lower(Group.group_name), AiWorkflowShare.group_id)):
        out[workflow_id].append({'id': group_id, 'name': name, 'can_edit': bool(can_edit)})
    return out


def builders():
    """The people a server administrator may hand a workflow to: active users holding *AI workflows manage* or server
    administrator through a group, by name."""
    from app.models.authorization import Group, Permissions, User, UserGroup
    mask = Permissions.ai_workflows_manage.value | Permissions.server_administrator.value
    rows = db.session.execute(
        select(User.id, User.name, User.user).join(UserGroup, UserGroup.user_id == User.id)
        .join(Group, Group.group_id == UserGroup.group_id)
        .where(Group.group_permissions.op('&')(mask) != 0, User.active.is_(True)).distinct()).all()
    return sorted(({'id': i, 'name': n or login or '', 'login': login or ''} for i, n, login in rows),
                  key=lambda u: (u['name'].lower(), u['id']))


def all_groups():
    from app.models.authorization import Group
    return [{'id': i, 'name': n} for i, n in db.session.execute(
        select(Group.group_id, Group.group_name).order_by(func.lower(Group.group_name), Group.group_id))]


def sharing(w, is_admin):
    """What the Share dialog shows: the owner, what every builder may do, the groups, and the choices."""
    names = _user_names([w.owner_id])
    return {'workflow_id': w.id, 'owner_id': w.owner_id, 'owner': names.get(w.owner_id),
            'builders': w.builders_access, 'groups': shares_of([w.id])[w.id], 'all_groups': all_groups(),
            'owners': builders() if is_admin else None, 'can_change_owner': bool(is_admin)}


def _whole(value):
    return isinstance(value, int) and not isinstance(value, bool) and 0 < value < 2 ** 63


def save_sharing(w, body, user_id, is_admin):
    """Change who may open the workflow. Returns {owner: (before, after) or None, shared: whether what every builder
    may do or the groups changed, switched_off: a workflow that reads the keystore was switched off as it changed hands
    (it reads its new owner's entries from then on)}. Everything is checked before anything is written."""
    if not isinstance(body, dict):
        raise WorkflowError('The body must be a JSON object.')
    builders_access = body.get('builders', w.builders_access)
    if builders_access not in aw.BUILDERS_ACCESS_NAMES:
        raise WorkflowError('What every builder may do is one of: %s.' % ', '.join(aw.BUILDERS_ACCESS_NAMES),
                            field='builders')
    current = {g['id']: g['can_edit'] for g in shares_of([w.id])[w.id]}
    wanted = dict(current)
    if 'groups' in body:
        groups = body['groups']
        if not isinstance(groups, list) or len(groups) > aw.SHARE_GROUPS_MAX:
            raise WorkflowError('groups is a list of at most %d groups.' % aw.SHARE_GROUPS_MAX, field='groups')
        wanted = {}
        for g in groups:
            if not isinstance(g, dict) or not _whole(g.get('id')) or not isinstance(g.get('can_edit', False), bool):
                raise WorkflowError('Each group is {"id": its number, "can_edit": true or false}.', field='groups')
            if g['id'] in wanted:
                raise WorkflowError('A group is named twice.', field='groups')
            wanted[g['id']] = g.get('can_edit', False)
        if wanted:
            from app.models.authorization import Group
            known = set(db.session.scalars(select(Group.group_id).where(Group.group_id.in_(list(wanted)))).all())
            if set(wanted) - known:
                raise WorkflowError('No such group: %s.' % ', '.join(str(i) for i in sorted(set(wanted) - known)),
                                    field='groups')
    owner = None
    if 'owner_id' in body and body['owner_id'] != w.owner_id:
        if not is_admin:
            raise WorkflowError('Only a server administrator hands a workflow to somebody else.', 403, 'owner_id')
        if not _whole(body['owner_id']) or body['owner_id'] not in {u['id'] for u in builders()}:
            raise WorkflowError('The new owner is an active user who builds workflows.', field='owner_id')
        owner = (w.owner_id, body['owner_id'])
    shared = builders_access != w.builders_access or wanted != current
    if owner is None and not shared:
        return {'owner': None, 'shared': False}
    gone = [i for i in current if i not in wanted]
    if gone:
        db.session.execute(delete(AiWorkflowShare).where(AiWorkflowShare.workflow_id == w.id,
                                                         AiWorkflowShare.group_id.in_(gone)))
    for group_id, can_edit in wanted.items():
        row = db.session.get(AiWorkflowShare, (w.id, group_id))
        if row is None:
            db.session.add(AiWorkflowShare(workflow_id=w.id, group_id=group_id, can_edit=can_edit,
                                           shared_by_id=user_id))
        elif row.can_edit != can_edit:
            row.can_edit = can_edit
    w.builders_access = builders_access
    switched_off = False
    if owner is not None:
        w.owner_id = owner[1]
        if w.is_enabled and key_uses(w.graph)[0]:
            # it reads its new owner's keystore only once they save it or switch it back on (keystore_owner_id)
            w.is_enabled, w.schedule_next_at, switched_off = False, None, True
    db.session.commit()
    return {'owner': owner, 'shared': shared, 'switched_off': switched_off}
