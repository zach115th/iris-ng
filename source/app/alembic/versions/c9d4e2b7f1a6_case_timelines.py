"""Named timelines of a case (iris-ng 2026-12-28)

`case_timeline`: a case's named timelines (a name unique per case whatever its case and spacing, a colour, a
position), CASCADE with the case. `case_timeline_event`: the events of each, CASCADE with the timeline and with the
event. The master timeline holds every event and is never stored. Additive: nothing existing changes.

Revision ID: c9d4e2b7f1a6
Revises: e4c7b1d9f3a8
Create Date: 2026-12-28
"""
import sqlalchemy as sa
from alembic import op

from app.alembic.alembic_utils import _has_table
from app.models import case_timeline_vocab as ctv

revision = 'c9d4e2b7f1a6'
down_revision = 'e4c7b1d9f3a8'
branch_labels = None
depends_on = None


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def _has_index(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_indexes WHERE indexname = :n'), {'n': name}).first() \
        is not None


def _user(name):
    return sa.Column(name, sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


def upgrade():
    if not _has_table('case_timeline'):
        op.create_table(
            'case_timeline',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('case_id', sa.BigInteger(), sa.ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False),
            sa.Column('name', sa.String(ctv.NAME_MAX), nullable=False),
            sa.Column('color', sa.String(7), nullable=False, server_default=sa.text("'%s'" % ctv.COLOR_DEFAULT)),
            sa.Column('position', sa.Integer(), nullable=False, server_default=sa.text('0')),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('created_by_id'),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            _user('updated_by_id'))
    if not _has_index('ix_case_timeline_case_id'):
        op.create_index('ix_case_timeline_case_id', 'case_timeline', ['case_id'])
    if not _has_index('uq_case_timeline_name'):
        op.create_index('uq_case_timeline_name', 'case_timeline', ['case_id', sa.text('lower(btrim(name))')],
                        unique=True)
    for name, condition in ctv.CHECKS['case_timeline']:
        if not _has_constraint(name):
            op.create_check_constraint(name, 'case_timeline', condition)

    if not _has_table('case_timeline_event'):
        op.create_table(
            'case_timeline_event',
            sa.Column('timeline_id', sa.BigInteger(), sa.ForeignKey('case_timeline.id', ondelete='CASCADE'),
                      primary_key=True),
            sa.Column('event_id', sa.BigInteger(), sa.ForeignKey('cases_events.event_id', ondelete='CASCADE'),
                      primary_key=True),
            sa.Column('added_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('added_by_id'))
    if not _has_index('ix_case_timeline_event_event_id'):
        op.create_index('ix_case_timeline_event_event_id', 'case_timeline_event', ['event_id'])


def downgrade():
    pass
