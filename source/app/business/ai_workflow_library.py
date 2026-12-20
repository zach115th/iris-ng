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

"""The AI workflow library (iris-ng 2026-12-18): the built-in templates and the workflows builders published for each
other to copy.

Every builder (*AI workflows manage* or server administrator; the routes check) reads the library and publishes a
workflow to it. What is published is the portable file - name, description, limits and graph - with an HTTP request's
password and secret header values left empty, so a copy needs them entered again. Publishing a workflow again replaces
its entry. An entry is removed by its publisher or a server administrator; it outlives the workflow it came from.
Adding an entry to one's workflows happens in the page: it opens an unsaved, switched-off copy in the editor.
"""

import copy

from sqlalchemy import func
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app import db
from app.business import ai_workflows as awf
from app.business.ai_workflows import WorkflowError
from app.iris_engine.ai_workflows import graph as gr
from app.iris_engine.ai_workflows import schedule as sc
from app.models import ai_workflow_vocab as aw
from app.models import webhook_vocab as wv
from app.models.models import AiWorkflowLibrary


def without_secrets(graph):
    """A copy of a stored graph with each HTTP request's password and secret header values emptied; a keystore
    reference (`{{ key('NAME') }}`) is kept - it names an entry, never holds a value."""
    from app.iris_engine.keystore import ref_name
    g = copy.deepcopy(graph) if isinstance(graph, dict) else {}
    for node in g.get('nodes') or []:
        if not isinstance(node, dict) or node.get('type') != 'http' or not isinstance(node.get('config'), dict):
            continue
        config = node['config']
        if 'password' in config and not ref_name(config.get('password')):
            config['password'] = ''
        for h in config.get('headers') or []:
            if isinstance(h, dict) and h.get('secret') is True and not ref_name(h.get('value')):
                h['value'] = ''
    return g


def starts(graph):
    """What starts a workflow, in a few words each: ["Alert created", "daily at 08:00 UTC on open cases", "By hand"]."""
    try:
        events, _condition, manual, _label = gr.trigger_of(graph)
        config = gr.trigger_config(graph)
    except (AttributeError, KeyError, TypeError, ValueError):
        return []
    labels = {e.name: e.label for e in wv.EVENTS}
    out = []
    if events:
        out.append(labels.get(events[0], events[0]) if len(events) == 1 else '%d events' % len(events))
    if config.get('schedule'):
        out.append(sc.describe(config['schedule']))
    if manual:
        out.append('By hand')
    if config.get('called'):
        out.append('By another workflow')
    return out


def _shape(graph):
    nodes = [n for n in (graph or {}).get('nodes') or [] if isinstance(n, dict)]
    return {'nodes': len(nodes), 'has_ai': any(n.get('type') == 'ai' for n in nodes), 'starts': starts(graph)}


def _category(value):
    return value if value in aw.LIBRARY_CATEGORY_NAMES else aw.LIBRARY_CATEGORY_DEFAULT


def _can_remove(entry, user_id, is_admin):
    return bool(is_admin) or (entry.published_by_id is not None and entry.published_by_id == user_id)


def entry_row(entry, names=None, user_id=None, is_admin=False):
    doc = entry.document if isinstance(entry.document, dict) else {}
    out = {'ref': 'published:%d' % entry.id, 'kind': 'published', 'id': entry.id, 'name': entry.name,
           'description': entry.description, 'category': _category(entry.category),
           'source_workflow_id': entry.source_workflow_id, 'published_by_id': entry.published_by_id,
           'published_by': (names or {}).get(entry.published_by_id), 'published_at': awf._iso(entry.published_at),
           'updated_at': awf._iso(entry.updated_at), 'can_remove': _can_remove(entry, user_id, is_admin)}
    out.update(_shape(doc.get('graph')))
    return out


def builtin_rows():
    out = []
    for t in awf.templates():
        row = {'ref': 'builtin:%s' % t['key'], 'kind': 'builtin', 'key': t['key'], 'name': t['name'],
               'description': t['description'], 'category': _category(t.get('category')), 'can_remove': False}
        row.update(_shape(t['graph']))
        out.append(row)
    return out


def rows(user_id, is_admin):
    """The library: the built-in templates first, then the published workflows by name."""
    entries = db.session.scalars(select(AiWorkflowLibrary).order_by(func.lower(AiWorkflowLibrary.name),
                                                                    AiWorkflowLibrary.id)).all()
    names = awf._user_names(e.published_by_id for e in entries)
    return builtin_rows() + [entry_row(e, names, user_id, is_admin) for e in entries]


def get(entry_id):
    entry = db.session.get(AiWorkflowLibrary, entry_id)
    if entry is None:
        raise WorkflowError('No such library entry.', 404)
    return entry


def detail(entry, user_id, is_admin):
    out = entry_row(entry, awf._user_names([entry.published_by_id]), user_id, is_admin)
    out['document'] = entry.document
    return out


def entry_of(workflow_id):
    return db.session.scalar(select(AiWorkflowLibrary).where(AiWorkflowLibrary.source_workflow_id == workflow_id))


def published_ids(workflow_ids):
    """{workflow id: its library entry's id} of the ids given."""
    ids = [i for i in workflow_ids if i is not None]
    if not ids:
        return {}
    return dict(db.session.execute(select(AiWorkflowLibrary.source_workflow_id, AiWorkflowLibrary.id).where(
        AiWorkflowLibrary.source_workflow_id.in_(ids))).all())


def document(w):
    """The portable file of a stored workflow, without its secrets (what Export writes)."""
    return {'format': aw.FORMAT, 'name': w.name, 'description': w.description, 'runs_per_hour': w.runs_per_hour,
            'tokens_per_run': w.tokens_per_run, 'dedup_minutes': w.dedup_minutes,
            'skip_while_active': w.skip_while_active, 'graph': without_secrets(w.graph)}


def publish(w, body, user_id, is_admin):
    """Publish a workflow (or replace its entry). Returns (entry, created)."""
    if not isinstance(body, dict):
        raise WorkflowError('The body must be a JSON object.')
    name = awf._text(body, 'name', aw.NAME_MAX, 'The name') if 'name' in body else None
    name = name or w.name
    description = awf._text(body, 'description', aw.DESCRIPTION_MAX, 'The description') if 'description' in body \
        else w.description
    category = body.get('category', aw.LIBRARY_CATEGORY_DEFAULT)
    if category not in aw.LIBRARY_CATEGORY_NAMES:
        raise WorkflowError('Choose one of the library\'s categories.', field='category')
    entry = entry_of(w.id)
    if entry is not None and not _can_remove(entry, user_id, is_admin):
        raise WorkflowError('Somebody else published this workflow: only they or a server administrator can replace '
                            'its entry.', 403)
    if entry is None and db.session.scalar(select(func.count()).select_from(AiWorkflowLibrary)) >= aw.LIBRARY_MAX:
        raise WorkflowError('The library holds %d workflows already; remove one first.' % aw.LIBRARY_MAX, 409)
    clash = select(AiWorkflowLibrary.id).where(func.lower(AiWorkflowLibrary.name) == name.lower())
    if entry is not None:
        clash = clash.where(AiWorkflowLibrary.id != entry.id)
    if db.session.scalar(clash.limit(1)) is not None or \
            any(str(t['name'] or '').lower() == name.lower() for t in awf.templates()):
        raise WorkflowError('The library has a workflow with this name already.', 409, 'name')
    doc = document(w)
    doc.update(name=name, description=description)
    now = awf.engine.utcnow()
    created = entry is None
    if created:
        entry = AiWorkflowLibrary(source_workflow_id=w.id, published_by_id=user_id, published_at=now)
        db.session.add(entry)
    else:
        entry.updated_at, entry.updated_by_id = now, user_id
    entry.name, entry.description, entry.category, entry.document = name, description, category, doc
    try:
        db.session.commit()
    except IntegrityError as e:
        db.session.rollback()
        if 'uq_ai_workflow_library_name' in str(e.orig):
            raise WorkflowError('The library has a workflow with this name already.', 409, 'name') from e
        if 'uq_ai_workflow_library_source' in str(e.orig):
            raise WorkflowError('This workflow was published meanwhile: open the library again.', 409) from e
        raise
    return entry, created


def remove(entry, user_id, is_admin):
    if not _can_remove(entry, user_id, is_admin):
        raise WorkflowError('Only the person who published it, or a server administrator, removes it from the '
                            'library.', 403)
    db.session.delete(entry)
    db.session.commit()
