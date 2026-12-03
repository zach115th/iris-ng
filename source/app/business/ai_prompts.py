#  IRIS Source Code
#  Copyright (C) 2026 - iris-ng
#
#  This program is free software; you can redistribute it and/or
#  modify it under the terms of the GNU Lesser General Public
#  License as published by the Free Software Foundation; either
#  version 3 of the License, or (at your option) any later version.
#
#  This program is distributed in the hope that it will be useful,
#  but WITHOUT ANY WARRANTY; without even the implied warranty of
#  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
#  Lesser General Public License for more details.
#
#  You should have received a copy of the GNU Lesser General Public License
#  along with this program; if not, write to the Free Software Foundation,
#  Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.

"""Custom AI prompts (iris-ng, GitHub #37): Settings -> AI Prompts.

A save keeps the text as the prompt's customization (`ai_prompt`) and a version (`ai_prompt_version`); a revert
deletes the customization (the shipped default is used again) and records a version without text; a restore saves
an earlier version's text again. Saving the default's exact text is a revert. A text that no longer mentions a reply
key / marker the feature's parser reads (`prompt_registry.REPLY_TOKENS`) is refused with 409 `missing_reply_format`
unless the caller confirms (`accept_missing`); the version records what was missing.
"""

import datetime

from sqlalchemy import func
from sqlalchemy import text as sql_text

from app import db
from app.iris_engine.ai import prompt_registry as reg
from app.iris_engine.ai.prompt_store import default_prompt
from app.iris_engine.ai.prompt_store import sha256_text
from app.iris_engine.utils.tracker import track_activity
from app.models.authorization import User
from app.models.models import AiPrompt
from app.models.models import AiPromptVersion

VERSIONS_LISTED = 50

# key -> the registry's own string: a key from a URL is re-derived here before it reaches a query or a path
_KEYS = {k: k for k in reg.PROMPT_KEYS}


class PromptError(Exception):
    def __init__(self, message, code='invalid', status=400, data=None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status
        self.data = data


def _key(value) -> str:
    key = _KEYS.get(value) if isinstance(value, str) else None
    if key is None:
        raise PromptError('Unknown prompt', code='not_found', status=404)
    return key


def _iso(dt):
    return dt.isoformat() + 'Z' if dt else None


def _names(ids) -> dict:
    ids = {i for i in ids if i is not None}
    if not ids:
        return {}
    return {u.id: u.name for u in User.query.filter(User.id.in_(ids)).with_entities(User.id, User.name)}


def _default_sha(key) -> str:
    return sha256_text(default_prompt(key))


def list_state() -> dict:
    """Every feature with its prompts' state, in the registry's order (the page's first paint)."""
    rows = {r.prompt_key: r for r in AiPrompt.query.all()}
    names = _names(r.updated_by_id for r in rows.values())
    features = []
    for fkey, flabel in reg.FEATURES:
        prompts = []
        for key in reg.prompts_of(fkey):
            row = rows.get(key)
            prompts.append({
                'key': key,
                'label': reg.PROMPT_LABEL[key],
                'customized': row is not None,
                'default_changed': row is not None and row.default_sha256 != _default_sha(key),
                'updated_at': _iso(row.updated_at) if row else None,
                'updated_by': names.get(row.updated_by_id) if row else None,
            })
        features.append({'key': fkey, 'label': flabel, 'prompts': prompts,
                         'customized': sum(1 for p in prompts if p['customized'])})
    return {'features': features, 'max_chars': reg.MAX_PROMPT_CHARS}


def feature_counts() -> dict:
    """feature key -> how many of its prompts are customized (the Server settings table's Prompts column)."""
    counts = {f: 0 for f, _ in reg.FEATURES}
    for (key,) in db.session.query(AiPrompt.prompt_key).all():
        feature = reg.PROMPT_FEATURE.get(key)
        if feature is not None:
            counts[feature] += 1
    return counts


def _version_dump(v, names, current_id, default_sha):
    return {
        'id': v.id,
        'action': v.action,
        'sha8': v.content_sha256[:8] if v.content_sha256 else None,
        'chars': len(v.content) if v.content is not None else None,
        'created_at': _iso(v.created_at),
        'created_by': names.get(v.created_by_id),
        'missing_tokens': list(v.missing_tokens or []),
        'restored_from_id': v.restored_from_id,
        'current': v.id == current_id,
        'older_default': v.default_sha256 != default_sha,
    }


def prompt_detail(key_in) -> dict:
    key = _key(key_in)
    default = default_prompt(key)
    default_sha = sha256_text(default)
    row = db.session.get(AiPrompt, key)
    versions = (AiPromptVersion.query.filter(AiPromptVersion.prompt_key == key)
                .order_by(AiPromptVersion.id.desc()).limit(VERSIONS_LISTED).all())
    total = db.session.query(func.count(AiPromptVersion.id)).filter(AiPromptVersion.prompt_key == key).scalar()
    names = _names([v.created_by_id for v in versions] + [row.updated_by_id if row else None])
    content = row.content if row is not None else default
    current_id = row.version_id if row is not None else None
    return {
        'key': key,
        'label': reg.PROMPT_LABEL[key],
        'feature': reg.PROMPT_FEATURE[key],
        'feature_label': reg.FEATURE_LABELS[reg.PROMPT_FEATURE[key]],
        'default': default,
        'default_sha8': default_sha[:8],
        'content': content,
        'content_sha8': sha256_text(content)[:8],
        'customized': row is not None,
        'default_changed': row is not None and row.default_sha256 != default_sha,
        'updated_at': _iso(row.updated_at) if row else None,
        'updated_by': names.get(row.updated_by_id) if row else None,
        'reply_tokens': list(reg.REPLY_TOKENS.get(key, ())),
        'missing': reg.missing_tokens(key, content),
        'max_chars': reg.MAX_PROMPT_CHARS,
        'versions': [_version_dump(v, names, current_id, default_sha) for v in versions],
        'versions_total': total,
    }


def version_content(key_in, version_id) -> dict:
    key = _key(key_in)
    v = db.session.get(AiPromptVersion, version_id) if isinstance(version_id, int) else None
    if v is None or v.prompt_key != key:
        raise PromptError('Version not found', code='not_found', status=404)
    return {'id': v.id, 'action': v.action, 'content': v.content,
            'sha8': v.content_sha256[:8] if v.content_sha256 else None}


def _lock(key):
    """One change per prompt at a time; taken before anything is added (an execute autoflushes)."""
    db.session.execute(sql_text('SELECT pg_advisory_xact_lock(hashtext(:k))'), {'k': 'ai_prompt:' + key})


def _normalise(content) -> str:
    if not isinstance(content, str):
        raise PromptError('The prompt must be text', code='invalid')
    return content.replace('\r\n', '\n').replace('\r', '\n')


def _revert_locked(key, row, user_id) -> dict:
    v = AiPromptVersion(prompt_key=key, action='revert', content=None, content_sha256=None,
                        default_sha256=_default_sha(key), created_at=datetime.datetime.utcnow(),
                        created_by_id=user_id)
    db.session.add(v)
    db.session.delete(row)
    db.session.commit()
    track_activity(f'AI prompt "{key}" reverted to the default', ctx_less=True)
    return {'changed': True, 'customized': False, 'reverted': True, 'version_id': v.id, 'missing': []}


def save_prompt(key_in, content, user_id, accept_missing=False, action='save', restored_from=None) -> dict:
    key = _key(key_in)
    content = _normalise(content)
    if not content.strip():
        raise PromptError('The prompt is empty. Use "Revert to default" to go back to the shipped prompt.',
                          code='empty')
    if len(content) > reg.MAX_PROMPT_CHARS:
        raise PromptError(f'The prompt is {len(content)} characters long; at most {reg.MAX_PROMPT_CHARS}.',
                          code='too_long')
    default = default_prompt(key)
    _lock(key)
    row = db.session.get(AiPrompt, key)
    if content == default:
        if row is None:
            db.session.rollback()
            return {'changed': False, 'customized': False, 'missing': []}
        return _revert_locked(key, row, user_id)
    if row is not None and row.content == content:
        db.session.rollback()
        return {'changed': False, 'customized': True, 'version_id': row.version_id,
                'missing': reg.missing_tokens(key, content)}
    missing = reg.missing_tokens(key, content)
    if missing and not accept_missing:
        db.session.rollback()
        raise PromptError('The edited prompt no longer mentions what the feature reads from the reply: '
                          + ', '.join(missing) + '. Save anyway?',
                          code='missing_reply_format', status=409, data={'missing': missing})
    now = datetime.datetime.utcnow()
    default_sha = sha256_text(default)
    v = AiPromptVersion(prompt_key=key, action=action, content=content, content_sha256=sha256_text(content),
                        default_sha256=default_sha, missing_tokens=missing or None, restored_from_id=restored_from,
                        created_at=now, created_by_id=user_id)
    db.session.add(v)
    db.session.flush()
    if row is None:
        row = AiPrompt(prompt_key=key)
        db.session.add(row)
    row.content = content
    row.default_sha256 = default_sha
    row.version_id = v.id
    row.updated_at = now
    row.updated_by_id = user_id
    db.session.commit()
    if restored_from is not None:
        track_activity(f'AI prompt "{key}" restored from version #{restored_from}', ctx_less=True)
    else:
        track_activity(f'AI prompt "{key}" customized (version #{v.id})', ctx_less=True)
    return {'changed': True, 'customized': True, 'version_id': v.id, 'missing': missing}


def revert_prompt(key_in, user_id) -> dict:
    key = _key(key_in)
    _lock(key)
    row = db.session.get(AiPrompt, key)
    if row is None:
        db.session.rollback()
        raise PromptError('This prompt is already the shipped default.', code='not_customized')
    return _revert_locked(key, row, user_id)


def restore_version(key_in, version_id, user_id, accept_missing=False) -> dict:
    key = _key(key_in)
    v = db.session.get(AiPromptVersion, version_id) if isinstance(version_id, int) else None
    if v is None or v.prompt_key != key:
        raise PromptError('Version not found', code='not_found', status=404)
    if v.content is None:
        raise PromptError('That version is the shipped default. Use "Revert to default".', code='is_default')
    return save_prompt(key, v.content, user_id, accept_missing=accept_missing, action='restore',
                       restored_from=v.id)
