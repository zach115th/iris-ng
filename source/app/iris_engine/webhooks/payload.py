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

"""What a webhook's event looks like (iris-ng 2026-12-14).

One flat, always complete set of keys; what does not apply is null, never absent:

  event, event_label, action   `ioc.created`, `IOC created`, `created`
  object_type, object_id, object_name
  timestamp                    when it happened, UTC
  title, summary               one line each, plain text
  url                          the object's page (null while Server settings has no IRIS address)
  case {id, name, url} | null, customer {id, name} | null, war_room {id, name, url} | null
  severity, tlp                names, null where the object has none
  actor {id, login, name, kind}  kind = user, service (a service account), guest, system (IRIS itself)
  comment {id, text, author} | null
  data                         the object itself, the same fields the module hooks dump
  iris {url, version}, test

`delivery_id` joins them when a request is built (`render.py`). `data` never carries a password, a token or a file
password: the case-side objects go through the app's own schemas, everything else through the lists below.
"""

import datetime
import decimal
import json
import math
import uuid

from sqlalchemy import select

from app import app
from app import db
from app.models import webhook_vocab as wv
from app.models.alerts import Alert
from app.models.cases import Cases
from app.models.cases import CasesEvent
from app.models.models import AssetComments
from app.models.models import CaseAssets
from app.models.models import CaseReceivedFile
from app.models.models import CaseTasks
from app.models.models import CaseTemplateReport
from app.models.models import Client
from app.models.models import Comments
from app.models.models import EventComments
from app.models.models import EvidencesComments
from app.models.models import GlobalTasks
from app.models.models import Ioc
from app.models.models import IocComments
from app.models.models import Notes
from app.models.models import NotesComments
from app.models.models import TaskComments

NAME_CLIP = 200
NOBODY = {'id': None, 'login': None, 'name': 'IRIS', 'kind': 'system'}        # IRIS itself


class Kind:
    """One object type that arrives through the module hooks. `schema` is looked up when used: the schemas import half
    the application, and this module is imported early."""
    __slots__ = ('model', 'pk', 'name', 'case', 'schema', 'path', 'comments')

    def __init__(self, model, pk, name, case, schema, path, comments=None):
        self.model, self.pk, self.name, self.case = model, pk, name, case
        self.schema, self.path, self.comments = schema, path, comments

    def key(self):
        return getattr(self.model, self.pk)

    def dump(self, obj):
        from app.schema import marshables
        return getattr(marshables, self.schema)().dump(obj)


KINDS = {
    'case': Kind(Cases, 'case_id', 'name', 'case_id', 'CaseDetailsSchema', '/case?cid={id}'),
    'alert': Kind(Alert, 'alert_id', 'alert_title', None, 'AlertSchema', '/alerts?alert_ids={id}'),
    'ioc': Kind(Ioc, 'ioc_id', 'ioc_value', 'case_id', 'IocSchema', '/case/ioc?cid={case}&shared={id}',
                (IocComments, 'comment_ioc_id')),
    'asset': Kind(CaseAssets, 'asset_id', 'asset_name', 'case_id', 'CaseAssetsSchema',
                  '/case/assets?cid={case}&shared={id}', (AssetComments, 'comment_asset_id')),
    'note': Kind(Notes, 'note_id', 'note_title', 'note_case_id', 'CaseNoteSchema',
                 '/case/notes?cid={case}&shared={id}', (NotesComments, 'comment_note_id')),
    'timeline_event': Kind(CasesEvent, 'event_id', 'event_title', 'case_id', 'EventSchema',
                           '/case/timeline?cid={case}&shared={id}', (EventComments, 'comment_event_id')),
    'task': Kind(CaseTasks, 'id', 'task_title', 'task_case_id', 'CaseTaskSchema',
                 '/case/tasks?cid={case}&shared={id}', (TaskComments, 'comment_task_id')),
    'global_task': Kind(GlobalTasks, 'id', 'task_title', None, 'GlobalTasksSchema', '/home'),
    'evidence': Kind(CaseReceivedFile, 'id', 'filename', 'case_id', 'CaseEvidenceSchema',
                     '/case/evidences?cid={case}&shared={id}', (EvidencesComments, 'comment_evidence_id')),
}


# ------------------------------------------------------------------------------ small parts

def clip(value, limit=NAME_CLIP):
    value = ' '.join(str(value or '').split())
    return value if len(value) <= limit else value[:limit - 1] + '\u2026'


def absolute(instance_url, path):
    return instance_url + path if instance_url and path else None


def current_actor():
    """Whoever acts in this request - a user, a service account, a war-room guest - else IRIS itself."""
    nobody = dict(NOBODY)
    try:
        from flask import g
        from flask import has_request_context
        if not has_request_context():
            return nobody
        principal = getattr(g, 'room_principal', None)
        if principal is not None and getattr(principal, 'is_guest', False):
            from app.models.models import WarRoomGuest
            with db.session.no_autoflush:
                guest = db.session.get(WarRoomGuest, principal.guest_id)
            return {'id': None, 'login': None, 'name': guest.label if guest is not None else 'a guest',
                    'kind': 'guest'}
        from flask_login import current_user
        if current_user is not None and getattr(current_user, 'is_authenticated', False):
            return {'id': current_user.id, 'login': current_user.user, 'name': current_user.name,
                    'kind': 'service' if current_user.is_service_account else 'user'}
    except Exception:  # noqa: BLE001 - who did it is part of the message, never a reason to lose the message
        app.logger.exception('webhooks: the actor could not be read')
    return nobody


def case_and_customer(case_id, session):
    """({id, name}, {id, name}) of a case; the case keeps its id when it is gone."""
    if case_id is None:
        return None, None
    row = session.execute(select(Cases.name, Client.client_id, Client.name).select_from(Cases).outerjoin(
        Client, Client.client_id == Cases.client_id).where(Cases.case_id == case_id)).first()
    if row is None:
        return {'id': case_id, 'name': None}, None
    return {'id': case_id, 'name': row[0]}, ({'id': row[1], 'name': row[2]} if row[1] is not None else None)


def customer_of(customer_id, session):
    name = session.execute(select(Client.name).where(Client.client_id == customer_id)).scalar()
    return None if name is None else {'id': customer_id, 'name': name}


def _json_value(value):
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).decode('utf-8', 'replace')
    if isinstance(value, (set, frozenset)):
        return sorted(value, key=str)
    return str(value)


def _storable(value):
    """JSON PostgreSQL's jsonb accepts: no NUL, no half surrogate, no NaN."""
    if isinstance(value, str):
        return value.replace('\x00', '').encode('utf-8', 'replace').decode('utf-8')
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {_storable(str(k)): _storable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_storable(v) for v in value]
    return value


def to_json(payload):
    """(payload as plain JSON types, its length). A payload over PAYLOAD_MAX loses the largest fields of `data`, named
    in `data_left_out`: the event goes out smaller, never not at all."""
    plain = _storable(json.loads(json.dumps(payload, default=_json_value)))
    size = len(json.dumps(plain, ensure_ascii=False).encode('utf-8'))
    data = plain.get('data')
    if size > wv.PAYLOAD_MAX and isinstance(data, dict):
        left_out = []
        weights = sorted(((len(json.dumps(v)), k) for k, v in data.items()), reverse=True)
        for weight, key in weights:
            if size <= wv.PAYLOAD_MAX:
                break
            data[key] = None
            left_out.append(key)
            size -= weight
        plain['data_left_out'] = left_out
        size = len(json.dumps(plain, ensure_ascii=False).encode('utf-8'))
    return plain, size


# ------------------------------------------------------------------------------ one object

def describe(object_type, obj, session=None):
    """The object's part of the payload from its ORM row."""
    session = session or db.session
    kind = KINDS[object_type]
    object_id = getattr(obj, kind.pk)
    case_id = getattr(obj, kind.case) if kind.case else None
    case, customer = case_and_customer(case_id, session)
    severity = getattr(getattr(obj, 'severity', None), 'severity_name', None)
    if object_type == 'alert' and obj.customer is not None:
        customer = {'id': obj.customer.client_id, 'name': obj.customer.name}
    tlp = getattr(getattr(obj, 'tlp', None), 'tlp_name', None)
    return {'object_id': object_id, 'object_name': clip(getattr(obj, kind.name)), 'case': case,
            'customer': customer, 'severity': severity, 'tlp': tlp, 'data': kind.dump(obj),
            'path': kind.path.format(id=object_id, case=case_id)}


def unknown(object_type, object_id, case_id=None, session=None):
    """The same part when only the id is known (the row is gone, or never was read)."""
    case, customer = case_and_customer(case_id, session or db.session)
    kind = KINDS.get(object_type)
    return {'object_id': object_id, 'object_name': None, 'case': case, 'customer': customer, 'severity': None,
            'tlp': None, 'data': {kind.pk: object_id} if kind is not None and object_id is not None else {},
            'path': None}


def load(object_type, object_id, session=None):
    kind = KINDS[object_type]
    return (session or db.session).query(kind.model).filter(kind.key() == object_id).first()


def assemble(event, about, actor, instance_url, label=None, phrase=None, summary=None, comment=None, war_room=None,
             test=False, timestamp=None):
    """The whole payload. `about` = describe() / unknown() / one of the listener's."""
    action = event.split('.', 1)[1] if '.' in event else event
    entry = wv.EVENT_BY_NAME.get(event)
    object_type = about.get('object_type') or (entry.object_type if entry is not None else None)
    label = label or (entry.label if entry is not None else event)
    name = about['object_name'] or ('#%s' % about['object_id'] if about['object_id'] is not None else '')
    case = about['case']
    if summary is None:
        summary = '%s %s' % (actor['name'], (phrase or (entry.phrase if entry is not None else None)
                                             or 'changed {name}').replace('{name}', name))
        if case is not None and object_type != 'case':
            summary += ' on case %s' % (case['name'] or '#%s' % case['id'])
    iris = {'url': instance_url, 'version': app.config.get('IRIS_VERSION')}
    return {
        'event': event, 'event_label': label, 'action': action,
        'object_type': object_type, 'object_id': about['object_id'], 'object_name': about['object_name'],
        'timestamp': (timestamp or datetime.datetime.utcnow()).replace(microsecond=0).isoformat() + 'Z',
        'title': clip('%s: %s' % (label, name) if name else label, 400), 'summary': clip(summary, 600),
        'url': absolute(instance_url, about['path']),
        'case': None if case is None else dict(case, url=absolute(instance_url, '/case?cid=%s' % case['id'])),
        'customer': about['customer'],
        'war_room': None if war_room is None else dict(
            war_room, url=absolute(instance_url, '/war-rooms/%s' % war_room['id'])),
        'severity': about['severity'], 'tlp': about['tlp'],
        'actor': actor, 'comment': comment, 'data': about['data'], 'iris': iris, 'test': test,
    }


# ------------------------------------------------------------------------------ the module hooks' data

def _comment(com):
    """{id, text, author, ...} from a Comments row or its dump."""
    if isinstance(com, dict):
        user = com.get('user') or {}
        return {'id': com.get('comment_id'), 'text': com.get('comment_text'),
                'author': user.get('user_name') or user.get('name')}
    return {'id': com.comment_id, 'text': com.comment_text,
            'author': com.user.name if getattr(com, 'user', None) is not None else None}


def _commented_id(object_type, data):
    """The id of the object a comment is on: from the comment's links, else from the request's own address."""
    if isinstance(data, Comments):
        if object_type == 'alert':
            return data.comment_alert_id
        link, column = KINDS[object_type].comments
        row = db.session.query(getattr(link, column)).filter(link.comment_id == data.comment_id).first()
        return row[0] if row else None
    if isinstance(data, dict):
        dumped = next((v for k, v in data.items() if k != 'comment' and isinstance(v, dict)), {})
        return dumped.get(KINDS[object_type].pk)
    try:
        from flask import has_request_context
        from flask import request
        args = (request.view_args or {}) if has_request_context() else {}
        return args.get('cur_id') or args.get('alert_id')
    except Exception:  # noqa: BLE001
        return None


def from_hook(entry, data, case_id, remembered):
    """[about, comment] for every object a module hook's data stands for. `remembered` = what `emit.remember()` kept
    of objects about to be deleted."""
    object_type, action = entry.object_type, entry.name.split('.', 1)[1]
    with db.session.no_autoflush:
        if action.startswith('comment'):
            object_id = _commented_id(object_type, data)
            obj = load(object_type, object_id) if object_id is not None else None
            about = describe(object_type, obj) if obj is not None else unknown(object_type, object_id, case_id)
            if isinstance(data, dict):
                comment = _comment(data.get('comment') or {})
            elif isinstance(data, Comments):
                comment = _comment(data)
            else:
                comment = {'id': data if isinstance(data, int) else None, 'text': None, 'author': None}
            return [(about, comment)]

        if object_type in ('report', 'activities_report'):
            return [(_report(object_type, data, case_id), None)]

        if action == 'deleted':
            if isinstance(data, dict):
                ids = data.get('alert_ids') or [data.get('id')]
            else:
                ids = data if isinstance(data, (list, tuple)) else [data]
            out = []
            for object_id in ids:
                kept = remembered.get((object_type, object_id))
                out.append((kept or unknown(object_type, object_id, None if object_type == 'case' else case_id),
                            None))
            return out

        return [(describe(object_type, obj), None) for obj in (data if isinstance(data, list) else [data])]


def _report(object_type, data, case_id):
    """A generated report. Its file stays out unless a template asks for it (`emit.py` puts it in)."""
    import os
    info = data if isinstance(data, dict) else {'report_id': data}
    template = db.session.get(CaseTemplateReport, info['report_id']) if info.get('report_id') else None
    about = unknown(object_type, info.get('report_id'), case_id)
    name = template.name if template is not None else None
    about.update(object_name=clip(name) or None, path='/case?cid=%s' % case_id if case_id else None, data={
        'report_id': info.get('report_id'), 'report_name': name,
        'file_name': os.path.basename(info['file_path']) if info.get('file_path') else None})
    return about


def newest(object_type):
    """The newest real object of a type, for a preview or a test."""
    kind = KINDS.get(object_type)
    if kind is None:
        return None
    query = db.session.query(kind.model)
    if kind.case and object_type != 'case':
        query = query.filter(getattr(kind.model, kind.case).isnot(None))
    return query.order_by(kind.key().desc()).first()
