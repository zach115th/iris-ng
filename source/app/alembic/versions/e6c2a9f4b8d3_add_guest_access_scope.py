"""Guest access scope (iris-ng, 2026-12-02)

A war-room guest's Stream topics and case access: `war_room_guest.topic_scope` ('all' | 'listed', default 'all')
with the table `war_room_guest_topic` (guest_id, topic name) for a listed guest, and `war_room_guest.case_access`
('shared' | 'room', default 'shared'), each with its CHECK; and `war_room_poll.topic` (nullable: a poll from before
keeps no topic and shows in every topic). The defaults are what every guest had before. Additive only.

Revision ID: e6c2a9f4b8d3
Revises: d8a3f5c1e7b2
Create Date: 2026-12-02
"""
import sqlalchemy as sa
from alembic import op

from app.alembic.alembic_utils import _has_table
from app.alembic.alembic_utils import _table_has_column

revision = 'e6c2a9f4b8d3'
down_revision = 'd8a3f5c1e7b2'
branch_labels = None
depends_on = None


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def upgrade():
    if not _table_has_column('war_room_guest', 'topic_scope'):
        op.add_column('war_room_guest', sa.Column('topic_scope', sa.String(16), nullable=False,
                                                  server_default=sa.text("'all'")))
    if not _has_constraint('ck_war_room_guest_topic_scope'):
        op.create_check_constraint('ck_war_room_guest_topic_scope', 'war_room_guest',
                                   "topic_scope IN ('all', 'listed')")

    if not _table_has_column('war_room_guest', 'case_access'):
        op.add_column('war_room_guest', sa.Column('case_access', sa.String(16), nullable=False,
                                                  server_default=sa.text("'shared'")))
    if not _has_constraint('ck_war_room_guest_case_access'):
        op.create_check_constraint('ck_war_room_guest_case_access', 'war_room_guest',
                                   "case_access IN ('shared', 'room')")

    if not _has_table('war_room_guest_topic'):
        op.create_table(
            'war_room_guest_topic',
            sa.Column('guest_id', sa.BigInteger(), sa.ForeignKey('war_room_guest.id', ondelete='CASCADE'),
                      primary_key=True),
            sa.Column('topic', sa.String(64), primary_key=True))

    if not _table_has_column('war_room_poll', 'topic'):
        op.add_column('war_room_poll', sa.Column('topic', sa.String(64), nullable=True))


def downgrade():
    pass
