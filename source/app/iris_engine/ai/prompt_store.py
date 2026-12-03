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

"""Where every AI feature gets its system prompt (iris-ng, GitHub #37).

`load_prompt(key)` returns the customization saved in Settings -> AI Prompts (an `ai_prompt` row) or else the shipped
default (`resources/ai_prompts/<key>.md`, read as before). The row is read on a connection of its own: the caller's
session is never flushed or touched (SQLAlchemy 2.1 autoflushes on execute), and it works the same in a request, a
celery worker and the summary's threads. A read that fails logs a warning and uses the default.

Every AI cache key already hashes the system prompt's text, so a custom prompt gets fresh answers and reverting finds
the cached ones again. `prompt_stamp()` marks what a custom prompt produced: the stored `prompt_id` becomes
`<id>+custom.<first 8 of the text's sha256>` (the AI Prompts page shows that hash on each version).
"""

import hashlib
from pathlib import Path

from sqlalchemy import text as sql_text

from app import app
from app import db
from app.iris_engine.ai.prompt_registry import PROMPT_KEYS

PROMPTS_DIR = Path(__file__).parent.parent.parent / "resources" / "ai_prompts"
# key -> fixed path: a key is only ever a dict key here, no path is built from a caller's string
PROMPT_FILES = {key: PROMPTS_DIR / f'{key}.md' for key in PROMPT_KEYS}


def sha256_text(value: str) -> str:
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def default_prompt(key: str) -> str:
    """The shipped prompt. Raises KeyError for a key the registry does not list (a typo at a call site)."""
    path = PROMPT_FILES.get(key) if isinstance(key, str) else None
    if path is None:
        raise KeyError(f'unknown AI prompt {key!r}')
    return path.read_text(encoding='utf-8')


def custom_prompt(key: str):
    """The saved customization of `key`, or None (none saved, or the read failed - logged)."""
    try:
        with db.engine.connect() as conn:
            row = conn.execute(sql_text('SELECT content FROM ai_prompt WHERE prompt_key = :k'), {'k': key}).first()
    except Exception as exc:  # the table missing, the database away: the shipped prompt still works
        app.logger.warning(f'AI prompt {key}: could not read a customization ({exc.__class__.__name__}); '
                           f'using the default')
        return None
    return row[0] if row is not None else None


def load_prompt(key: str) -> str:
    """The system prompt a feature sends: the customization, else the shipped default."""
    default = default_prompt(key)  # validates the key first, whatever is stored
    custom = custom_prompt(key)
    return custom if custom is not None else default


def prompt_stamp(base_id: str, used_text: str, key: str) -> str:
    """The prompt id to store with what `used_text` produced: `base_id` for the shipped prompt, else
    `base_id+custom.<sha8>`."""
    try:
        if used_text == default_prompt(key):
            return base_id
    except (KeyError, OSError):
        return base_id
    return f'{base_id}+custom.{sha256_text(used_text)[:8]}'
