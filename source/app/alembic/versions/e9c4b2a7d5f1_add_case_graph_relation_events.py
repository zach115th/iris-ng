"""Case graph relation events (iris-ng 2026-12-04)

`case_graph_relation_event`: the timeline events that support a stored relation of the case Graph tab - picked when
the relation is drawn or edited, or copied from the timeline when an analyst materialises a derived "Seen together"
pair. Both foreign keys delete the row with the relation or the event. Additive only.

Revision ID: e9c4b2a7d5f1
Revises: a4d8e2f6c9b1
Create Date: 2026-12-04
"""
import sqlalchemy as sa
from alembic import op

from app.alembic.alembic_utils import _has_table

revision = 'e9c4b2a7d5f1'
down_revision = 'a4d8e2f6c9b1'
branch_labels = None
depends_on = None


def _has_index(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_indexes WHERE indexname = :n'), {'n': name}).first() \
        is not None


def upgrade():
    if not _has_table('case_graph_relation_event'):
        op.create_table(
            'case_graph_relation_event',
            sa.Column('relation_id', sa.BigInteger(),
                      sa.ForeignKey('case_graph_relation.id', ondelete='CASCADE'), primary_key=True),
            sa.Column('event_id', sa.BigInteger(),
                      sa.ForeignKey('cases_events.event_id', ondelete='CASCADE'), primary_key=True))
    if not _has_index('ix_case_graph_relation_event_event_id'):
        op.create_index('ix_case_graph_relation_event_event_id', 'case_graph_relation_event', ['event_id'])


def downgrade():
    pass
