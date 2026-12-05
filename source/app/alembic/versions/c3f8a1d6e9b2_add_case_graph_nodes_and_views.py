"""Case graph free nodes and saved views (iris-ng 2026-12-05)

`case_graph_node`: a node of the case Graph tab that is not an asset or an IOC (a threat actor, a person, an
organisation...), with a kind and a label not repeated in the case. `case_graph_relation` gains a third kind of end,
`source_node_id` / `target_node_id` (deleted with the node): each end is exactly one of an asset, an IOC and a node
(the two-way end checks and the four-column unique index of a4d8e2f6c9b1 are replaced by three-way ones under new
names - on a database that never had them, a4d8e2f6c9b1 creates the old ones first, and this migration drops them).
`case_graph_view`: the views of the graph saved with the case, one of them its default. Additive: no row changes.

Revision ID: c3f8a1d6e9b2
Revises: e9c4b2a7d5f1
Create Date: 2026-12-05
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.alembic.alembic_utils import _has_table
from app.alembic.alembic_utils import _table_has_column
from app.models import graph_relation_vocab as gv

revision = 'c3f8a1d6e9b2'
down_revision = 'e9c4b2a7d5f1'
branch_labels = None
depends_on = None


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def _has_index(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_indexes WHERE indexname = :n'), {'n': name}).first() \
        is not None


def _check(name, table, condition):
    if not _has_constraint(name):
        op.create_check_constraint(name, table, condition)


def upgrade():
    # ---------------------------------------------------------------- free nodes
    if not _has_table('case_graph_node'):
        op.create_table(
            'case_graph_node',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('case_id', sa.BigInteger(), sa.ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False),
            sa.Column('kind', sa.String(32), nullable=False, server_default=sa.text("'other'")),
            sa.Column('label', sa.String(gv.NODE_LABEL_MAX), nullable=False),
            sa.Column('note', sa.Text(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            sa.Column('created_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            sa.Column('updated_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True))
    if not _has_index('ix_case_graph_node_case_id'):
        op.create_index('ix_case_graph_node_case_id', 'case_graph_node', ['case_id'])
    if not _has_index('uq_case_graph_node_label'):
        op.create_index('uq_case_graph_node_label', 'case_graph_node',
                        ['case_id', 'kind', sa.text('lower(label)')], unique=True)
    _check('ck_case_graph_node_kind', 'case_graph_node', gv.sql_in('kind', gv.NODE_KIND_NAMES))
    _check('ck_case_graph_node_label', 'case_graph_node', 'length(btrim(label)) > 0')

    # ---------------------------------------------------------------- the relations' node ends
    for end in ('source', 'target'):
        column = '%s_node_id' % end
        if not _table_has_column('case_graph_relation', column):
            op.add_column('case_graph_relation', sa.Column(column, sa.BigInteger(), nullable=True))
        fk = 'case_graph_relation_%s_fkey' % column
        if not _has_constraint(fk):
            op.create_foreign_key(fk, 'case_graph_relation', 'case_graph_node', [column], ['id'], ondelete='CASCADE')
        ix = 'ix_case_graph_relation_%s' % column
        if not _has_index(ix):
            op.create_index(ix, 'case_graph_relation', [column])
    # the two-way end checks and the unique index without the node ends go; the three-way ones take their place
    for old in ('ck_case_graph_relation_source', 'ck_case_graph_relation_target'):
        if _has_constraint(old):
            op.drop_constraint(old, 'case_graph_relation', type_='check')
    if _has_index('uq_case_graph_relation'):
        op.drop_index('uq_case_graph_relation', table_name='case_graph_relation')
    _check('ck_case_graph_relation_source_end', 'case_graph_relation', gv.END_CHECK % {'end': 'source'})
    _check('ck_case_graph_relation_target_end', 'case_graph_relation', gv.END_CHECK % {'end': 'target'})
    _check('ck_case_graph_relation_node_loop', 'case_graph_relation',
           'source_node_id IS NULL OR target_node_id IS NULL OR source_node_id <> target_node_id')
    if not _has_index('uq_case_graph_relation_ends'):
        op.create_index('uq_case_graph_relation_ends', 'case_graph_relation', [
            'case_id', 'type_id', sa.text('coalesce(source_asset_id, 0)'), sa.text('coalesce(source_ioc_id, 0)'),
            sa.text('coalesce(source_node_id, 0)'), sa.text('coalesce(target_asset_id, 0)'),
            sa.text('coalesce(target_ioc_id, 0)'), sa.text('coalesce(target_node_id, 0)')], unique=True)

    # ---------------------------------------------------------------- saved views
    if not _has_table('case_graph_view'):
        op.create_table(
            'case_graph_view',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('case_id', sa.BigInteger(), sa.ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False),
            sa.Column('name', sa.String(gv.VIEW_NAME_MAX), nullable=False),
            sa.Column('view', JSONB(), nullable=False),
            sa.Column('is_default', sa.Boolean(), nullable=False, server_default=sa.text('false')),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            sa.Column('created_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            sa.Column('updated_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True))
    if not _has_index('ix_case_graph_view_case_id'):
        op.create_index('ix_case_graph_view_case_id', 'case_graph_view', ['case_id'])
    if not _has_index('uq_case_graph_view_name'):
        op.create_index('uq_case_graph_view_name', 'case_graph_view', ['case_id', sa.text('lower(name)')],
                        unique=True)
    if not _has_index('uq_case_graph_view_default'):
        op.create_index('uq_case_graph_view_default', 'case_graph_view', ['case_id'], unique=True,
                        postgresql_where=sa.text('is_default'))
    _check('ck_case_graph_view_name', 'case_graph_view', 'length(btrim(name)) > 0')


def downgrade():
    pass
