"""IRIS's own webhooks (iris-ng 2026-12-14)

`webhook`: what to send where, and when; `webhook_delivery`: every send, the queue and the log in one.
`server_settings.instance_url`: the address users open IRIS at, for the links in webhooks and e-mails.
Additive: no existing row changes.

Revision ID: d5b9e3f7a1c4
Revises: c3f8a1d6e9b2
Create Date: 2026-12-14
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSON
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID

from app.alembic.alembic_utils import _has_table
from app.alembic.alembic_utils import _table_has_column
from app.models import webhook_vocab as wv

revision = 'd5b9e3f7a1c4'
down_revision = 'c3f8a1d6e9b2'
branch_labels = None
depends_on = None


def _has_constraint(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_constraint WHERE conname = :n'), {'n': name}).first() \
        is not None


def _has_index(name):
    return op.get_bind().execute(sa.text('SELECT 1 FROM pg_indexes WHERE indexname = :n'), {'n': name}).first() \
        is not None


def _flag(name, default):
    return sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.text(default))


def _list(name):
    return sa.Column(name, JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb"))


def _user(name):
    return sa.Column(name, sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


def upgrade():
    if not _table_has_column('server_settings', 'instance_url'):
        op.add_column('server_settings', sa.Column('instance_url', sa.Text(), nullable=True))

    if not _has_table('webhook'):
        op.create_table(
            'webhook',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('name', sa.String(wv.NAME_MAX), nullable=False),
            sa.Column('description', sa.Text(), nullable=True),
            _flag('is_enabled', 'false'),
            _list('events'),
            sa.Column('conditions', JSONB(), nullable=True),
            sa.Column('method', sa.String(8), nullable=False, server_default=sa.text("'POST'")),
            sa.Column('url', sa.Text(), nullable=False),
            _list('query_values'),
            _list('headers'),
            sa.Column('auth_type', sa.String(16), nullable=False, server_default=sa.text("'none'")),
            sa.Column('auth_username', sa.Text(), nullable=True),
            sa.Column('auth_secret', sa.Text(), nullable=True),
            sa.Column('signing_secret', sa.Text(), nullable=True),
            sa.Column('body_mode', sa.String(16), nullable=False, server_default=sa.text("'event'")),
            sa.Column('body_template', sa.Text(), nullable=True),
            sa.Column('content_type', sa.String(wv.CONTENT_TYPE_MAX), nullable=True),
            _flag('verify_tls', 'true'),
            _flag('use_proxy', 'true'),
            sa.Column('timeout_seconds', sa.Integer(), nullable=False,
                      server_default=sa.text(str(wv.TIMEOUT_DEFAULT))),
            sa.Column('retry_for', sa.String(8), nullable=False, server_default=sa.text("'%s'" % wv.DEFAULT_RETRY)),
            _list('manual_types'),
            sa.Column('manual_label', sa.String(wv.LABEL_MAX), nullable=True),
            sa.Column('consecutive_failures', sa.Integer(), nullable=False, server_default=sa.text('0')),
            sa.Column('first_failed_at', sa.DateTime(), nullable=True),
            sa.Column('hold_count', sa.Integer(), nullable=False, server_default=sa.text('0')),
            sa.Column('hold_until', sa.DateTime(), nullable=True),
            sa.Column('failing_since', sa.DateTime(), nullable=True),
            sa.Column('notified_at', sa.DateTime(), nullable=True),
            sa.Column('legacy', JSONB(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('created_by_id'),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            _user('updated_by_id'))
    if not _has_index('uq_webhook_name'):
        op.create_index('uq_webhook_name', 'webhook', [sa.text('lower(name)')], unique=True)

    if not _has_table('webhook_delivery'):
        op.create_table(
            'webhook_delivery',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('delivery_uuid', UUID(as_uuid=True), nullable=False,
                      server_default=sa.text('gen_random_uuid()')),
            sa.Column('webhook_id', sa.BigInteger(), sa.ForeignKey('webhook.id', ondelete='CASCADE'),
                      nullable=False),
            sa.Column('kind', sa.String(16), nullable=False, server_default=sa.text("'event'")),
            sa.Column('event', sa.String(64), nullable=False),
            sa.Column('title', sa.Text(), nullable=True),
            sa.Column('object_type', sa.String(32), nullable=True),
            sa.Column('object_id', sa.BigInteger(), nullable=True),
            sa.Column('case_id', sa.BigInteger(), nullable=True),
            sa.Column('payload', JSON(), nullable=True),
            sa.Column('status', sa.String(16), nullable=False, server_default=sa.text("'pending'")),
            sa.Column('attempts', sa.Integer(), nullable=False, server_default=sa.text('0')),
            sa.Column('next_attempt_at', sa.DateTime(), nullable=True),
            sa.Column('deadline_at', sa.DateTime(), nullable=False),
            sa.Column('claimed_at', sa.DateTime(), nullable=True),
            _list('attempt_log'),
            sa.Column('request', JSONB(), nullable=True),
            sa.Column('response', JSONB(), nullable=True),
            sa.Column('response_status', sa.Integer(), nullable=True),
            sa.Column('error', sa.Text(), nullable=True),
            sa.Column('resend_of_id', sa.BigInteger(), nullable=True),
            _flag('purge_when_done', 'false'),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            sa.Column('finished_at', sa.DateTime(), nullable=True),
            _user('created_by_id'))
    for name, columns, unique, where in (
            ('uq_webhook_delivery_uuid', ['delivery_uuid'], True, None),
            ('ix_webhook_delivery_webhook', ['webhook_id', 'id'], False, None),
            ('ix_webhook_delivery_waiting', ['webhook_id', 'next_attempt_at'], False,
             "status IN ('pending', 'sending', 'retrying')"),
            ('ix_webhook_delivery_case', ['case_id'], False, 'case_id IS NOT NULL'),
            ('ix_webhook_delivery_created', ['created_at'], False, None)):
        if not _has_index(name):
            op.create_index(name, 'webhook_delivery', columns, unique=unique,
                            postgresql_where=sa.text(where) if where else None)

    for table, checks in wv.CHECKS.items():
        for name, condition in checks:
            if not _has_constraint(name):
                op.create_check_constraint(name, table, condition)


def downgrade():
    pass
