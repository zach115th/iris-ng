"""Case graph relations (iris-ng 2026-12-03)

`graph_relation_type` (the relation types drawn on the case Graph tab, Settings -> Graph relations; the fifteen
built-ins are seeded here and again at start when one is missing) and `case_graph_relation` (a typed relation
between two of a case's objects - an asset or an IOC at each end, each end a foreign key that deletes the relation
with its asset, its IOC or its case), with their CHECKs and unique indexes. The permission `graph_relations_manage`
(0x4000000) is granted to nobody by this migration: server administrators pass its checks, and the Administrators
group is reset to every bit at each start. Additive only.

Revision ID: a4d8e2f6c9b1
Revises: c7f2e9a4d1b3
Create Date: 2026-12-03
"""
import sqlalchemy as sa
from alembic import op

from app.alembic.alembic_utils import _has_table
from app.models import graph_relation_vocab as gv

revision = 'a4d8e2f6c9b1'
down_revision = 'c7f2e9a4d1b3'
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
    if not _has_table('graph_relation_type'):
        op.create_table(
            'graph_relation_type',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('name', sa.String(64), nullable=False),
            sa.Column('label', sa.String(64), nullable=False),
            sa.Column('description', sa.Text(), nullable=True),
            sa.Column('directed', sa.Boolean(), nullable=False, server_default=sa.text('false')),
            sa.Column('color', sa.String(16), nullable=False, server_default=sa.text("'slate'")),
            sa.Column('line_style', sa.String(16), nullable=False, server_default=sa.text("'solid'")),
            sa.Column('stix_relationship', sa.String(64), nullable=False, server_default=sa.text("'related-to'")),
            sa.Column('sort_order', sa.Integer(), nullable=False, server_default=sa.text('0')),
            sa.Column('builtin_key', sa.String(64), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            sa.Column('created_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            sa.Column('updated_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True))
    if not _has_constraint('uq_graph_relation_type_name'):
        op.create_unique_constraint('uq_graph_relation_type_name', 'graph_relation_type', ['name'])
    if not _has_constraint('uq_graph_relation_type_builtin'):
        op.create_unique_constraint('uq_graph_relation_type_builtin', 'graph_relation_type', ['builtin_key'])
    if not _has_index('uq_graph_relation_type_label'):
        op.create_index('uq_graph_relation_type_label', 'graph_relation_type', [sa.text('lower(label)')],
                        unique=True)
    _check('ck_graph_relation_type_name', 'graph_relation_type', gv.NAME_CHECK)
    _check('ck_graph_relation_type_stix', 'graph_relation_type', gv.STIX_CHECK)
    _check('ck_graph_relation_type_color', 'graph_relation_type', gv.sql_in('color', gv.COLOR_NAMES))
    _check('ck_graph_relation_type_line', 'graph_relation_type', gv.sql_in('line_style', gv.LINE_STYLES))

    if not _has_table('case_graph_relation'):
        op.create_table(
            'case_graph_relation',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('case_id', sa.BigInteger(), sa.ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False),
            sa.Column('type_id', sa.BigInteger(), sa.ForeignKey('graph_relation_type.id', ondelete='RESTRICT'),
                      nullable=False),
            sa.Column('source_asset_id', sa.BigInteger(), sa.ForeignKey('case_assets.asset_id', ondelete='CASCADE'),
                      nullable=True),
            sa.Column('source_ioc_id', sa.BigInteger(), sa.ForeignKey('ioc.ioc_id', ondelete='CASCADE'),
                      nullable=True),
            sa.Column('target_asset_id', sa.BigInteger(), sa.ForeignKey('case_assets.asset_id', ondelete='CASCADE'),
                      nullable=True),
            sa.Column('target_ioc_id', sa.BigInteger(), sa.ForeignKey('ioc.ioc_id', ondelete='CASCADE'),
                      nullable=True),
            sa.Column('origin', sa.String(16), nullable=False, server_default=sa.text("'analyst'")),
            sa.Column('status', sa.String(16), nullable=False, server_default=sa.text("'accepted'")),
            sa.Column('confidence', sa.Integer(), nullable=True),
            sa.Column('note', sa.Text(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            sa.Column('created_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            sa.Column('updated_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True),
            sa.Column('reviewed_at', sa.DateTime(), nullable=True),
            sa.Column('reviewed_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'),
                      nullable=True))
    for column in ('case_id', 'type_id', 'source_asset_id', 'source_ioc_id', 'target_asset_id', 'target_ioc_id'):
        name = 'ix_case_graph_relation_%s' % column
        if not _has_index(name):
            op.create_index(name, 'case_graph_relation', [column])
    if not _has_index('uq_case_graph_relation'):
        op.create_index('uq_case_graph_relation', 'case_graph_relation', [
            sa.text('case_id'), sa.text('type_id'), sa.text('coalesce(source_asset_id, 0)'),
            sa.text('coalesce(source_ioc_id, 0)'), sa.text('coalesce(target_asset_id, 0)'),
            sa.text('coalesce(target_ioc_id, 0)')], unique=True)
    _check('ck_case_graph_relation_source', 'case_graph_relation',
           '(source_asset_id IS NULL) <> (source_ioc_id IS NULL)')
    _check('ck_case_graph_relation_target', 'case_graph_relation',
           '(target_asset_id IS NULL) <> (target_ioc_id IS NULL)')
    _check('ck_case_graph_relation_asset_loop', 'case_graph_relation',
           'source_asset_id IS NULL OR target_asset_id IS NULL OR source_asset_id <> target_asset_id')
    _check('ck_case_graph_relation_ioc_loop', 'case_graph_relation',
           'source_ioc_id IS NULL OR target_ioc_id IS NULL OR source_ioc_id <> target_ioc_id')
    _check('ck_case_graph_relation_origin', 'case_graph_relation', gv.sql_in('origin', gv.ORIGINS))
    _check('ck_case_graph_relation_status', 'case_graph_relation', gv.sql_in('status', gv.STATUSES))
    _check('ck_case_graph_relation_confidence', 'case_graph_relation',
           'confidence IS NULL OR (confidence >= 0 AND confidence <= 100)')

    # the fifteen built-ins, in their order, each once (by its key; a type that already has its name becomes it)
    bind = op.get_bind()
    for name, label, directed, color, line, stix, description in gv.BUILTINS:
        if bind.execute(sa.text('SELECT 1 FROM graph_relation_type WHERE builtin_key = :k'), {'k': name}).first():
            continue
        if bind.execute(sa.text('SELECT 1 FROM graph_relation_type WHERE name = :k'), {'k': name}).first():
            bind.execute(sa.text('UPDATE graph_relation_type SET builtin_key = :k WHERE name = :k'), {'k': name})
            continue
        if bind.execute(sa.text('SELECT 1 FROM graph_relation_type WHERE lower(label) = lower(:l)'),
                        {'l': label}).first():
            label = '%s (built-in)' % label
        bind.execute(sa.text(
            'INSERT INTO graph_relation_type (name, label, description, directed, color, line_style, '
            'stix_relationship, sort_order, builtin_key) VALUES (:name, :label, :description, :directed, :color, '
            ':line, :stix, (SELECT coalesce(max(sort_order) + 1, 0) FROM graph_relation_type), :name)'),
            {'name': name, 'label': label, 'description': description, 'directed': directed, 'color': color,
             'line': line, 'stix': stix})


def downgrade():
    pass
