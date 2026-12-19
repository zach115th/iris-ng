"""AI workflows: categories, the library and sharing (iris-ng 2026-12-18)

`ai_workflow_category`: one list every workflow builder shares; `ai_workflow.category_id` files a workflow under one
(SET NULL: deleting a category leaves its workflows uncategorised). `ai_workflow_library`: the workflows builders
published for each other to copy, without their secrets (one entry per source workflow; SET NULL: an entry outlives
its workflow). Sharing: `ai_workflow.owner_id` (SET NULL), `ai_workflow.builders_access` (none / view / edit) and
`ai_workflow_share` (a group to view or to edit; CASCADE from the workflow and the group). Additive; the one change to
existing rows: a workflow made before gets its maker as its owner and stays open to every builder to change, as it was
(the two UPDATEs run only when the column is added).

Revision ID: a6d3f9c2e7b5
Revises: f2c7a9e4b6d1
Create Date: 2026-12-18
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.alembic.alembic_utils import _has_table
from app.alembic.alembic_utils import _table_has_column
from app.models import ai_workflow_vocab as aw

revision = 'a6d3f9c2e7b5'
down_revision = 'f2c7a9e4b6d1'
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
    if not _has_table('ai_workflow_category'):
        op.create_table(
            'ai_workflow_category',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('name', sa.String(aw.CATEGORY_NAME_MAX), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('created_by_id'))
    if not _has_index('uq_ai_workflow_category_name'):
        op.create_index('uq_ai_workflow_category_name', 'ai_workflow_category', [sa.text('lower(name)')], unique=True)

    if not _table_has_column('ai_workflow', 'category_id'):
        op.add_column('ai_workflow', sa.Column('category_id', sa.BigInteger(),
                                               sa.ForeignKey('ai_workflow_category.id', ondelete='SET NULL'),
                                               nullable=True))

    if not _table_has_column('ai_workflow', 'owner_id'):
        op.add_column('ai_workflow', _user('owner_id'))
        op.execute(sa.text('UPDATE ai_workflow SET owner_id = created_by_id'))
    if not _table_has_column('ai_workflow', 'builders_access'):
        op.add_column('ai_workflow', sa.Column('builders_access', sa.String(8), nullable=False,
                                               server_default=sa.text("'%s'" % aw.BUILDERS_ACCESS_DEFAULT)))
        op.execute(sa.text('UPDATE ai_workflow SET builders_access = :b').bindparams(b=aw.BUILDERS_ACCESS_BEFORE))
    if not _has_table('ai_workflow_share'):
        op.create_table(
            'ai_workflow_share',
            sa.Column('workflow_id', sa.BigInteger(), sa.ForeignKey('ai_workflow.id', ondelete='CASCADE'),
                      primary_key=True),
            sa.Column('group_id', sa.BigInteger(), sa.ForeignKey('groups.group_id', ondelete='CASCADE'),
                      primary_key=True),
            sa.Column('can_edit', sa.Boolean(), nullable=False, server_default=sa.text('false')),
            sa.Column('shared_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('shared_by_id'))

    if not _has_table('ai_workflow_library'):
        op.create_table(
            'ai_workflow_library',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('name', sa.String(aw.NAME_MAX), nullable=False),
            sa.Column('description', sa.Text(), nullable=True),
            sa.Column('category', sa.String(32), nullable=False,
                      server_default=sa.text("'%s'" % aw.LIBRARY_CATEGORY_DEFAULT)),
            sa.Column('document', JSONB(), nullable=False),
            sa.Column('source_workflow_id', sa.BigInteger(), sa.ForeignKey('ai_workflow.id', ondelete='SET NULL'),
                      nullable=True),
            sa.Column('published_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('published_by_id'),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            _user('updated_by_id'))
    if not _has_index('uq_ai_workflow_library_name'):
        op.create_index('uq_ai_workflow_library_name', 'ai_workflow_library', [sa.text('lower(name)')], unique=True)
    if not _has_index('uq_ai_workflow_library_source'):
        op.create_index('uq_ai_workflow_library_source', 'ai_workflow_library', ['source_workflow_id'], unique=True,
                        postgresql_where=sa.text('source_workflow_id IS NOT NULL'))

    for table, checks in list(aw.LIBRARY_CHECKS.items()) + list(aw.SHARING_CHECKS.items()):
        for name, condition in checks:
            if not _has_constraint(name):
                op.create_check_constraint(name, table, condition)


def downgrade():
    pass
