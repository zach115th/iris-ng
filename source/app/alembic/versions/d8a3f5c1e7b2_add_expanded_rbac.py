"""Expanded RBAC (iris-ng, GitHub #196, 2026-12-02)

War-room roles for teams and guests: `war_room_team.role` (nullable; lead / responder / observer) and
`war_room_guest.role` (NOT NULL, default responder; observer / responder), each with its CHECK. And the first of the
new group permissions, `war_rooms_create` (0x1000), granted to every existing group: until now every signed-in user
could create a war room, so every group keeps that. The other new permissions (0x2000 - 0x1000000) are granted to
nobody: what they open was for server administrators only, who keep it. Additive only.

Revision ID: d8a3f5c1e7b2
Revises: b3f7d1a9c5e2
Create Date: 2026-12-02
"""
import sqlalchemy as sa
from alembic import op

from app.alembic.alembic_utils import _table_has_column

revision = 'd8a3f5c1e7b2'
down_revision = 'b3f7d1a9c5e2'
branch_labels = None
depends_on = None

WAR_ROOMS_CREATE = 0x1000


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def upgrade():
    if not _table_has_column('war_room_team', 'role'):
        op.add_column('war_room_team', sa.Column('role', sa.String(16), nullable=True))
    if not _has_constraint('ck_war_room_team_role'):
        op.create_check_constraint('ck_war_room_team_role', 'war_room_team',
                                   "role IS NULL OR role IN ('lead', 'responder', 'observer')")

    if not _table_has_column('war_room_guest', 'role'):
        op.add_column('war_room_guest', sa.Column('role', sa.String(16), nullable=False,
                                                  server_default=sa.text("'responder'")))
    if not _has_constraint('ck_war_room_guest_role'):
        op.create_check_constraint('ck_war_room_guest_role', 'war_room_guest',
                                   "role IN ('observer', 'responder')")

    # Every group keeps room creation (an OR: running it again changes nothing).
    op.get_bind().execute(sa.text('UPDATE groups SET group_permissions = group_permissions | :bit '
                                  'WHERE group_permissions & :bit = 0'), {'bit': WAR_ROOMS_CREATE})


def downgrade():
    pass
