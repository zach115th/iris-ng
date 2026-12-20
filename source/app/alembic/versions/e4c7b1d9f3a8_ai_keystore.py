"""The keystore: values AI workflows and webhooks read as {{ key('NAME') }} (iris-ng 2026-12-19)

`ai_keystore_entry`: a name, a value (sealed when secret), a description, a scope - personal (`owner_id`, CASCADE
with the user) or shared (a server administrator's, for every workflow or only those of `ai_keystore_share`'s groups,
CASCADE with the entry and the group) -, the hosts a request carrying it may go to, and when it was last used. Unique
per owner for a personal entry, across the keystore for a shared one.

`ai_workflow.keystore_owner_id`: whose save last let a workflow read the keystore (a run reads it only while that is
its owner); set to each workflow's owner. Additive: nothing existing changes.

Revision ID: e4c7b1d9f3a8
Revises: a6d3f9c2e7b5
Create Date: 2026-12-19
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.alembic.alembic_utils import _has_table
from app.alembic.alembic_utils import _table_has_column
from app.models import keystore_vocab as ks

revision = 'e4c7b1d9f3a8'
down_revision = 'a6d3f9c2e7b5'
branch_labels = None
depends_on = None


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def _has_index(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_indexes WHERE indexname = :n'), {'n': name}).first() \
        is not None


def _user(name, ondelete='SET NULL'):
    return sa.Column(name, sa.BigInteger(), sa.ForeignKey('user.id', ondelete=ondelete), nullable=True)


def upgrade():
    if not _has_table('ai_keystore_entry'):
        op.create_table(
            'ai_keystore_entry',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('name', sa.String(ks.NAME_MAX), nullable=False),
            sa.Column('value', sa.Text(), nullable=False),
            sa.Column('is_secret', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('description', sa.Text(), nullable=True),
            sa.Column('scope', sa.String(16), nullable=False, server_default=sa.text("'%s'" % ks.PERSONAL)),
            _user('owner_id', 'CASCADE'),
            sa.Column('every_workflow', sa.Boolean(), nullable=False, server_default=sa.text('false')),
            sa.Column('allowed_hosts', JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('created_by_id'),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            _user('updated_by_id'),
            sa.Column('last_used_at', sa.DateTime(), nullable=True))
    if not _has_index('uq_ai_keystore_entry_personal'):
        op.create_index('uq_ai_keystore_entry_personal', 'ai_keystore_entry', ['owner_id', 'name'], unique=True,
                        postgresql_where=sa.text("scope = 'personal'"))
    if not _has_index('uq_ai_keystore_entry_shared'):
        op.create_index('uq_ai_keystore_entry_shared', 'ai_keystore_entry', ['name'], unique=True,
                        postgresql_where=sa.text("scope = 'shared'"))
    for name, condition in ks.CHECKS['ai_keystore_entry']:
        if not _has_constraint(name):
            op.create_check_constraint(name, 'ai_keystore_entry', condition)

    if not _has_table('ai_keystore_share'):
        op.create_table(
            'ai_keystore_share',
            sa.Column('entry_id', sa.BigInteger(), sa.ForeignKey('ai_keystore_entry.id', ondelete='CASCADE'),
                      primary_key=True),
            sa.Column('group_id', sa.BigInteger(), sa.ForeignKey('groups.group_id', ondelete='CASCADE'),
                      primary_key=True))

    if not _table_has_column('ai_workflow', 'keystore_owner_id'):
        op.add_column('ai_workflow', _user('keystore_owner_id'))
        # no workflow read the keystore before: each reads its owner's from the start
        op.execute(sa.text('UPDATE ai_workflow SET keystore_owner_id = owner_id'))


def downgrade():
    pass
