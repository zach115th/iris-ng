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

"""AI workflow categories (iris-ng 2026-12-18): one list every workflow builder shares.

Anybody who builds workflows (*AI workflows manage* or server administrator; the routes check) lists, adds, renames
and deletes a category, and files a workflow under one. Deleting a category leaves its workflows uncategorised; filing
a workflow changes neither its graph nor its version.
"""

import unicodedata

from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError

from app import db
from app.business.ai_workflows import WorkflowError
from app.models import ai_workflow_vocab as aw
from app.models.models import AiWorkflow
from app.models.models import AiWorkflowCategory


def clean_name(raw):
    """A category name: trimmed, inner whitespace collapsed, no control or format characters, 1 to CATEGORY_NAME_MAX
    characters."""
    if not isinstance(raw, str):
        raise WorkflowError('A category needs a name.', field='name')
    name = ' '.join(''.join(ch for ch in raw if not unicodedata.category(ch).startswith('C')).split())
    if not name:
        raise WorkflowError('A category needs a name.', field='name')
    if len(name) > aw.CATEGORY_NAME_MAX:
        raise WorkflowError('A category name is %d characters at most.' % aw.CATEGORY_NAME_MAX, field='name')
    return name


def rows(visible=None):
    """Every category by name, with how many workflows each holds; `visible` = the ids of the workflows the viewer may
    see (None: every one), the only ones counted."""
    q = select(AiWorkflow.category_id, func.count()).where(AiWorkflow.category_id.is_not(None))
    if visible is not None:
        q = q.where(AiWorkflow.id.in_(sorted(visible)))
    counts = dict(db.session.execute(q.group_by(AiWorkflow.category_id)).all())
    from app.business.ai_workflows import _user_names
    cats = db.session.scalars(select(AiWorkflowCategory).order_by(func.lower(AiWorkflowCategory.name),
                                                                  AiWorkflowCategory.id)).all()
    names = _user_names(c.created_by_id for c in cats)
    return [{'id': c.id, 'name': c.name, 'workflows': counts.get(c.id, 0), 'created_by_id': c.created_by_id,
             'created_by': names.get(c.created_by_id)} for c in cats]


def get(category_id):
    if not isinstance(category_id, int) or isinstance(category_id, bool):
        raise WorkflowError('No such category.', 404)
    c = db.session.get(AiWorkflowCategory, category_id)
    if c is None:
        raise WorkflowError('No such category.', 404)
    return c


def _taken(name, exclude=None):
    q = select(AiWorkflowCategory.id).where(func.lower(AiWorkflowCategory.name) == name.lower())
    if exclude is not None:
        q = q.where(AiWorkflowCategory.id != exclude)
    return db.session.scalar(q.limit(1)) is not None


def _commit():
    try:
        db.session.commit()
    except IntegrityError as e:            # two builders adding the same name at once
        db.session.rollback()
        if 'uq_ai_workflow_category_name' in str(e.orig):
            raise WorkflowError('Another category has this name.', 409, 'name') from e
        raise


def create(body, user_id):
    name = clean_name((body or {}).get('name'))
    if db.session.scalar(select(func.count()).select_from(AiWorkflowCategory)) >= aw.CATEGORIES_MAX:
        raise WorkflowError('There are %d categories already; delete one first.' % aw.CATEGORIES_MAX, 409)
    if _taken(name):
        raise WorkflowError('Another category has this name.', 409, 'name')
    c = AiWorkflowCategory(name=name, created_by_id=user_id)
    db.session.add(c)
    _commit()
    return c


def rename(c, body):
    name = clean_name((body or {}).get('name'))
    if _taken(name, exclude=c.id):
        raise WorkflowError('Another category has this name.', 409, 'name')
    old, c.name = c.name, name
    _commit()
    return old


def remove(c):
    """Its workflows become uncategorised first (in the same transaction), then the category goes. Returns how many
    workflows it held."""
    held = db.session.execute(update(AiWorkflow).where(AiWorkflow.category_id == c.id).values(category_id=None)
                              .execution_options(synchronize_session='fetch')).rowcount
    db.session.delete(c)
    db.session.commit()
    return held


def category_id_of(value):
    """A request's `category_id`: null = uncategorised, else an existing category's id (400 otherwise)."""
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool) or db.session.get(AiWorkflowCategory, value) is None:
        raise WorkflowError('No such category.', field='category_id')
    return value


def move(w, body):
    """File a workflow under a category, or under none. Its version and graph stay."""
    if not isinstance(body, dict) or 'category_id' not in body:
        raise WorkflowError('category_id is required (null = uncategorised).', field='category_id')
    w.category_id = category_id_of(body['category_id'])
    db.session.commit()
    return w
