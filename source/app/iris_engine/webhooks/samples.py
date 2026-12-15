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

"""A payload to look at: for the editor's preview and for *Send test* (iris-ng 2026-12-14).

Built from the newest real object of the event's kind, so a template is tried on the data it will meet; where there is
none yet, from an invented one, and the page says which of the two it was.
"""

from app import db
from app.iris_engine.webhooks import objects
from app.iris_engine.webhooks import payload as pl
from app.models import webhook_vocab as wv
from app.models.alerts import AlertClusterMember

_EXAMPLE_CASE = {'id': 1, 'name': '#1 - Example case'}
_EXAMPLE_CUSTOMER = {'id': 1, 'name': 'Example Organisation'}
_WITHOUT_CASE = ('alert', 'alert_cluster', 'global_task', 'vulnerability', 'war_room', 'war_room_decision')
_EXAMPLE_COMMENT = {'id': 1, 'text': 'An example comment', 'author': 'Jane Doe'}
_EXAMPLE_FLAG = {'id': 1, 'name': 'Example flag', 'action': 'set', 'reason': 'An example reason', 'decision_ref': None}


def _example(object_type):
    label = wv.OBJECT_LABELS.get(object_type, object_type)
    return {'object_id': 1, 'object_name': 'Example %s' % label, 'object_type': object_type,
            'case': None if object_type in _WITHOUT_CASE else _EXAMPLE_CASE,
            'customer': None if object_type.startswith('war_room') else _EXAMPLE_CUSTOMER, 'severity': None,
            'tlp': None, 'data': objects.example(object_type), 'path': None}


def _note(event, object_type):
    """The listener's note for an event of IRIS-NG's own features, on the newest object there is; (note, source)."""
    from app.iris_engine.webhooks.listener import Note
    what = event.split('.', 1)[1]
    if object_type == 'war_room':
        line = objects.newest_line(db.session, event)
        if line is not None:
            note = Note(event, 'war_room', line.room_id, item=(line.ref_type, line.ref_id), text=line.body,
                        case_id=line.ref_case_id)
            if what.endswith(('_deleted', '_removed', '_untracked')) and line.ref_type != 'team':
                note.gone = objects.example_item(line.ref_type)         # the row itself is gone
            return note, 'recent'
        if what.startswith('message_'):
            message = objects.newest_message(db.session, what == 'message_deleted')
            if message is not None:
                return Note(event, 'war_room', message.room_id, item=('message', message.id)), 'recent'
    row = objects.newest(db.session, event, object_type)
    if row is None:
        return None, 'example'
    note, source = Note(event, object_type, row), 'recent'
    if object_type == 'war_room':
        note.ref, item_type = row.id, objects.item_type_of(event)
        if item_type is not None:
            note.item, note.gone, source = (item_type, 1), objects.example_item(item_type), 'example'
        if what not in ('deleted',) and not what.startswith('message_'):
            note.text = wv.EVENT_BY_NAME[event].label
    elif what in ('alert_added', 'alert_removed'):
        member = db.session.query(AlertClusterMember).filter_by(cluster_id=row.id).order_by(
            AlertClusterMember.alert_id.desc()).first()
        note.alert_id = member.alert_id if member is not None else None
    elif what in ('flag_set', 'flag_cleared'):
        note.extra['flag'] = dict(_EXAMPLE_FLAG, action='set' if what == 'flag_set' else 'cleared')
    elif what == 'voted':
        note.extra['vote'] = 'approved'
    elif what == 'status_changed':
        note.extra['change'] = 'no longer implemented'
    return note, source


def sample(event, actor, instance_url, test=False):
    """(payload as plain JSON, `recent` | `example`). `event` = an event's name or `manual.<menu type>`."""
    if event.startswith(wv.MANUAL_EVENT_PREFIX):
        menu = event[len(wv.MANUAL_EVENT_PREFIX):]
        object_type, label, phrase, hook = wv.MANUAL_OBJECT[menu], wv.MANUAL_LABEL, wv.MANUAL_PHRASE, True
    else:
        entry = wv.EVENT_BY_NAME[event]
        object_type, label, phrase, hook = entry.object_type, None, None, entry.hook
    about, source = None, 'recent'
    comment = _EXAMPLE_COMMENT if '.comment' in event else None
    with db.session.no_autoflush:
        if not hook:
            from app.iris_engine.webhooks.listener import payload_of
            note, source = _note(event, object_type)
            if note is not None:
                payload = payload_of(db.session, note, instance_url, who=actor, test=test)
                payload['comment'] = comment
                return pl.to_json(payload)[0], source
        elif object_type in pl.KINDS:
            obj = pl.newest(object_type)
            if obj is not None:
                about = dict(pl.describe(object_type, obj), object_type=object_type)
    war_room = None
    if about is None:
        about, source = _example(object_type), 'example'
        if object_type.startswith('war_room'):
            war_room = {'id': 1, 'name': 'Example war room'}
            if object_type == 'war_room':
                item_type = objects.item_type_of(event)
                about['data'].update(item_type=item_type, item=objects.example_item(item_type), text=label)
    if event.endswith('.deleted'):
        about = dict(about, path=None)
    payload = pl.assemble(event, about, actor, instance_url, label=label, phrase=phrase, comment=comment,
                          war_room=war_room, test=test)
    return pl.to_json(payload)[0], source
