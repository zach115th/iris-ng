"""Custom AI prompts (iris-ng, GitHub #37, 2026-12-02)

`ai_prompt` (one row per customized system prompt; none = the shipped default in `resources/ai_prompts/`) and
`ai_prompt_version` (every save, restore and revert, with its CHECKs). The permission `ai_prompts_manage` (0x2000000)
is granted to nobody by this migration: server administrators pass its checks, and the Administrators group is reset
to every bit at each start. Additive only.

Revision ID: c7f2e9a4d1b3
Revises: e6c2a9f4b8d3
Create Date: 2026-12-02
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.alembic.alembic_utils import _has_table

revision = 'c7f2e9a4d1b3'
down_revision = 'e6c2a9f4b8d3'
branch_labels = None
depends_on = None


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def _has_index(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_indexes WHERE indexname = :n'), {'n': name}).first() \
        is not None


def upgrade():
    if not _has_table('ai_prompt'):
        op.create_table(
            'ai_prompt',
            sa.Column('prompt_key', sa.String(64), primary_key=True),
            sa.Column('content', sa.Text(), nullable=False),
            sa.Column('default_sha256', sa.String(64), nullable=False),
            sa.Column('version_id', sa.BigInteger(), nullable=True),
            sa.Column('updated_at', sa.DateTime(), nullable=False),
            sa.Column('updated_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True))

    if not _has_table('ai_prompt_version'):
        op.create_table(
            'ai_prompt_version',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('prompt_key', sa.String(64), nullable=False),
            sa.Column('action', sa.String(16), nullable=False),
            sa.Column('content', sa.Text(), nullable=True),
            sa.Column('content_sha256', sa.String(64), nullable=True),
            sa.Column('default_sha256', sa.String(64), nullable=False),
            sa.Column('missing_tokens', JSONB(), nullable=True),
            sa.Column('restored_from_id', sa.BigInteger(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.Column('created_by_id', sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True))
    if not _has_constraint('ck_ai_prompt_version_action'):
        op.create_check_constraint('ck_ai_prompt_version_action', 'ai_prompt_version',
                                   "action IN ('save', 'restore', 'revert')")
    if not _has_constraint('ck_ai_prompt_version_content'):
        op.create_check_constraint('ck_ai_prompt_version_content', 'ai_prompt_version',
                                   "(action = 'revert') = (content IS NULL)")
    if not _has_index('ix_ai_prompt_version_key_id'):
        op.create_index('ix_ai_prompt_version_key_id', 'ai_prompt_version', ['prompt_key', 'id'])


def downgrade():
    pass
