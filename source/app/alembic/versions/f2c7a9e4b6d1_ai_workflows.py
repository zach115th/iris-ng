"""AI workflows (iris-ng 2026-12-16)

`ai_workflow`: a graph of nodes and what starts it (events, a click, a schedule - `schedule`, `schedule_next_at`,
`schedule_last_at` -, another workflow - `called_enabled`); `ai_workflow_version`: every save; `ai_workflow_run` and
`ai_workflow_run_step`: each run, the queue and the log in one; `ai_suggestion`: what a run proposes on a case or an
alert. `server_settings.ai_workflows_enabled` (NULL = on) and `ai_workflows_daily_tokens` (NULL = the default).
The permission `ai_workflows_manage` needs no grant: nobody could do this before, and the administrators' mask is
every permission. Additive: no existing row changes.

Revision ID: f2c7a9e4b6d1
Revises: d5b9e3f7a1c4
Create Date: 2026-12-16
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from app.alembic.alembic_utils import _has_table
from app.alembic.alembic_utils import _table_has_column
from app.models import ai_workflow_vocab as aw

revision = 'f2c7a9e4b6d1'
down_revision = 'd5b9e3f7a1c4'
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


def _json(name, empty):
    return sa.Column(name, JSONB(), nullable=False, server_default=sa.text("'%s'::jsonb" % empty))


def _int(name, default):
    return sa.Column(name, sa.Integer(), nullable=False, server_default=sa.text(str(default)))


def _user(name):
    return sa.Column(name, sa.BigInteger(), sa.ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


def _created():
    return sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.text('now()'))


def upgrade():
    for column, kind in (('ai_workflows_enabled', sa.Boolean()), ('ai_workflows_daily_tokens', sa.BigInteger())):
        if not _table_has_column('server_settings', column):
            op.add_column('server_settings', sa.Column(column, kind, nullable=True))

    if not _has_table('ai_workflow'):
        op.create_table(
            'ai_workflow',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('name', sa.String(aw.NAME_MAX), nullable=False),
            sa.Column('description', sa.Text(), nullable=True),
            _flag('is_enabled', 'false'),
            _json('graph', '{}'),
            _int('version', 1),
            _json('trigger_events', '[]'),
            sa.Column('trigger_condition', JSONB(), nullable=True),
            _flag('manual_enabled', 'false'),
            sa.Column('schedule', JSONB(), nullable=True),
            sa.Column('schedule_next_at', sa.DateTime(), nullable=True),
            sa.Column('schedule_last_at', sa.DateTime(), nullable=True),
            _flag('called_enabled', 'false'),
            _int('runs_per_hour', aw.RUNS_PER_HOUR_DEFAULT),
            _int('tokens_per_run', aw.TOKENS_PER_RUN_DEFAULT),
            _int('dedup_minutes', aw.DEDUP_MINUTES_DEFAULT),
            _flag('skip_while_active', 'true'),
            _json('skip_counts', '{}'),
            sa.Column('last_skip_reason', sa.String(32), nullable=True),
            sa.Column('last_skipped_at', sa.DateTime(), nullable=True),
            _created(),
            _user('created_by_id'),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            _user('updated_by_id'))
    # a table made before the schedule and the calls existed (an earlier build of this revision)
    for column in (sa.Column('schedule', JSONB(), nullable=True),
                   sa.Column('schedule_next_at', sa.DateTime(), nullable=True),
                   sa.Column('schedule_last_at', sa.DateTime(), nullable=True),
                   _flag('called_enabled', 'false')):
        if not _table_has_column('ai_workflow', column.name):
            op.add_column('ai_workflow', column)
    if not _has_index('uq_ai_workflow_name'):
        op.create_index('uq_ai_workflow_name', 'ai_workflow', [sa.text('lower(name)')], unique=True)
    if not _has_index('ix_ai_workflow_listening'):
        op.create_index('ix_ai_workflow_listening', 'ai_workflow', ['id'], postgresql_where=sa.text('is_enabled'))
    if not _has_index('ix_ai_workflow_schedule_due'):
        op.create_index('ix_ai_workflow_schedule_due', 'ai_workflow', ['schedule_next_at'],
                        postgresql_where=sa.text('is_enabled AND schedule_next_at IS NOT NULL'))

    if not _has_table('ai_workflow_version'):
        op.create_table(
            'ai_workflow_version',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('workflow_id', sa.BigInteger(), sa.ForeignKey('ai_workflow.id', ondelete='CASCADE'),
                      nullable=False),
            sa.Column('version', sa.Integer(), nullable=False),
            sa.Column('name', sa.String(aw.NAME_MAX), nullable=False),
            sa.Column('description', sa.Text(), nullable=True),
            sa.Column('graph', JSONB(), nullable=False),
            sa.Column('saved_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            _user('saved_by_id'))
    if not _has_index('uq_ai_workflow_version'):
        op.create_index('uq_ai_workflow_version', 'ai_workflow_version', ['workflow_id', 'version'], unique=True)

    if not _has_table('ai_workflow_run'):
        op.create_table(
            'ai_workflow_run',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('workflow_id', sa.BigInteger(), sa.ForeignKey('ai_workflow.id', ondelete='CASCADE'),
                      nullable=False),
            sa.Column('version', sa.Integer(), nullable=False),
            sa.Column('trigger', sa.String(16), nullable=False),
            sa.Column('trigger_event', sa.String(64), nullable=True),
            sa.Column('trigger_payload', JSONB(), nullable=True),
            sa.Column('entity_type', sa.String(16), nullable=False),
            sa.Column('entity_id', sa.BigInteger(), nullable=False),
            sa.Column('status', sa.String(16), nullable=False, server_default=sa.text("'queued'")),
            _json('queue', '[]'),
            _json('state', '{}'),
            _json('context', '{}'),
            _int('tokens', 0),
            _int('ai_steps', 0),
            _int('nodes_run', 0),
            _int('suggestions', 0),
            _int('chain_depth', 0),
            _flag('is_test', 'false'),
            sa.Column('parent_run_id', sa.BigInteger(), nullable=True),
            _user('started_by_id'),
            sa.Column('claimed_at', sa.DateTime(), nullable=True),
            sa.Column('waiting_on', JSONB(), nullable=True),
            sa.Column('wait_until', sa.DateTime(), nullable=True),
            sa.Column('work_seconds', sa.Float(), nullable=False, server_default=sa.text('0')),
            sa.Column('error', sa.Text(), nullable=True),
            sa.Column('error_node', sa.String(aw.NODE_ID_MAX), nullable=True),
            _created(),
            sa.Column('started_at', sa.DateTime(), nullable=True),
            sa.Column('finished_at', sa.DateTime(), nullable=True))
    for name, columns, where in (
            ('ix_ai_workflow_run_workflow', ['workflow_id', 'id'], None),
            ('ix_ai_workflow_run_recent', ['workflow_id', 'created_at'], None),
            ('ix_ai_workflow_run_entity', ['workflow_id', 'entity_type', 'entity_id', 'created_at'], None),
            ('ix_ai_workflow_run_created', ['created_at'], None),
            ('ix_ai_workflow_run_active', ['status'], "status IN ('queued', 'running', 'waiting')")):
        if not _has_index(name):
            op.create_index(name, 'ai_workflow_run', columns, postgresql_where=sa.text(where) if where else None)

    if not _has_table('ai_workflow_run_step'):
        op.create_table(
            'ai_workflow_run_step',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('run_id', sa.BigInteger(), sa.ForeignKey('ai_workflow_run.id', ondelete='CASCADE'),
                      nullable=False),
            sa.Column('seq', sa.Integer(), nullable=False),
            sa.Column('node_id', sa.String(aw.NODE_ID_MAX), nullable=False),
            sa.Column('node_type', sa.String(16), nullable=False),
            sa.Column('status', sa.String(16), nullable=False, server_default=sa.text("'running'")),
            sa.Column('port', sa.String(16), nullable=True),
            sa.Column('input', JSONB(), nullable=True),
            sa.Column('output', JSONB(), nullable=True),
            sa.Column('error', sa.Text(), nullable=True),
            sa.Column('ai_request', JSONB(), nullable=True),
            sa.Column('ai_reply', JSONB(), nullable=True),
            sa.Column('model', sa.Text(), nullable=True),
            sa.Column('prompt_id', sa.Text(), nullable=True),
            _int('tokens', 0),
            _int('attempts', 1),
            sa.Column('started_at', sa.DateTime(), nullable=False, server_default=sa.text('now()')),
            sa.Column('finished_at', sa.DateTime(), nullable=True),
            sa.Column('duration_ms', sa.Integer(), nullable=True))
    if not _has_index('ix_ai_workflow_run_step_run'):
        op.create_index('ix_ai_workflow_run_step_run', 'ai_workflow_run_step', ['run_id', 'seq'])

    if not _has_table('ai_suggestion'):
        op.create_table(
            'ai_suggestion',
            sa.Column('id', sa.BigInteger(), primary_key=True),
            sa.Column('workflow_id', sa.BigInteger(), sa.ForeignKey('ai_workflow.id', ondelete='SET NULL'),
                      nullable=True),
            sa.Column('run_id', sa.BigInteger(), sa.ForeignKey('ai_workflow_run.id', ondelete='SET NULL'),
                      nullable=True),
            sa.Column('node_id', sa.String(aw.NODE_ID_MAX), nullable=True),
            sa.Column('case_id', sa.BigInteger(), sa.ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=True),
            sa.Column('alert_id', sa.BigInteger(), sa.ForeignKey('alerts.alert_id', ondelete='CASCADE'),
                      nullable=True),
            sa.Column('kind', sa.String(16), nullable=False),
            sa.Column('title', sa.Text(), nullable=False),
            sa.Column('rationale', sa.Text(), nullable=True),
            sa.Column('confidence', sa.Integer(), nullable=True),
            sa.Column('severity', sa.String(16), nullable=True),
            _json('actions', '[]'),
            _json('refs', '[]'),
            sa.Column('form', JSONB(), nullable=True),
            sa.Column('answer', JSONB(), nullable=True),
            sa.Column('status', sa.String(16), nullable=False, server_default=sa.text("'open'")),
            sa.Column('results', JSONB(), nullable=True),
            sa.Column('dedup_key', sa.String(64), nullable=True),
            sa.Column('dismiss_reason', sa.Text(), nullable=True),
            _user('decided_by_id'),
            sa.Column('decided_at', sa.DateTime(), nullable=True),
            sa.Column('expires_at', sa.DateTime(), nullable=True),
            _created())
    for name, columns, where in (
            ('ix_ai_suggestion_case', ['case_id', 'status'], 'case_id IS NOT NULL'),
            ('ix_ai_suggestion_alert', ['alert_id', 'status'], 'alert_id IS NOT NULL'),
            ('ix_ai_suggestion_dedup', ['dedup_key'], 'dedup_key IS NOT NULL'),
            ('ix_ai_suggestion_run', ['run_id'], 'run_id IS NOT NULL'),
            ('ix_ai_suggestion_open', ['created_at'], "status = 'open'")):
        if not _has_index(name):
            op.create_index(name, 'ai_suggestion', columns, postgresql_where=sa.text(where))

    for table, checks in aw.CHECKS.items():
        for name, condition in checks:
            if not _has_constraint(name):
                op.create_check_constraint(name, table, condition)


def downgrade():
    pass
