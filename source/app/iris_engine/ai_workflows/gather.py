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

"""What a Gather node reads about a run's case or alert (iris-ng 2026-12-16).

The server builds it, with the server's access, as the executive summary does: a run reads everything; who may SEE
what it leads to is decided when its suggestions are read. A case's lists come from the summary's own builders (the
same caps, the same "Add to summary" rule for the timeline). Absent data is said, never left out: a domain that does
not apply to the entity is `null` and named in `not_applicable`; a list cut at its cap says how many were left out.
"""

import json

from sqlalchemy import func
from sqlalchemy import select

from app import db
from app.models import ai_workflow_vocab as aw
from app.models.alerts import Alert
from app.models.alerts import AlertCaseAssociation
from app.models.alerts import AlertCluster
from app.models.alerts import AlertClusterMember
from app.models.authorization import User
from app.models.cases import Cases
from app.models.models import Ioc
from app.models.models import UserActivity
from app.models.models import WarRoom
from app.models.models import WarRoomCaseLink
from app.models.models import alert_iocs_association

DETAILS_TEXT_MAX = 2000
SOURCE_CONTENT_MAX = 20000


class EntityGone(Exception):
    """The run's case or alert no longer exists."""


def _iso(value):
    if value is None:
        return None
    return value.isoformat() + ('Z' if hasattr(value, 'hour') else '')


def _clip(text, limit):
    if text is None:
        return None
    text = str(text)
    return text if len(text) <= limit else text[:limit] + ' [...]'


def _capped(items, name, out, limit=aw.GATHER_LIST_MAX):
    out[name] = items[:limit]
    out[name + '_left_out'] = max(0, len(items) - limit)


def _is_red(tlp):
    return isinstance(tlp, str) and tlp.strip().lower() == 'red'


def entity_row(entity_type, entity_id):
    model = Cases if entity_type == 'case' else Alert
    return db.session.get(model, entity_id)


def describe_entity(entity_type, entity_id):
    """{type, id, name, path} of the run's case or alert; raises EntityGone."""
    row = entity_row(entity_type, entity_id)
    if row is None:
        raise EntityGone('The %s #%s no longer exists.' % (entity_type, entity_id))
    if entity_type == 'case':
        return {'type': 'case', 'id': row.case_id, 'name': row.name, 'path': '/case?cid=%d' % row.case_id}
    return {'type': 'alert', 'id': row.alert_id, 'name': row.alert_title, 'path': '/alerts?alert_ids=%d' % row.alert_id}


# ------------------------------------------------------------------------------ a case

def _case_details(case):
    from app.business.case_header import outcome_label
    return {
        'id': case.case_id, 'name': case.name, 'soc_id': case.soc_id or None,
        'customer': case.client.name if case.client else None,
        'open_date': _iso(case.open_date), 'close_date': _iso(case.close_date),
        'state': case.state.state_name if case.state else None,
        'outcome': outcome_label(case.status_id),
        'severity': case.severity.severity_name if case.severity else None,
        'classification': case.classification.name if case.classification else None,
        'owner': case.owner.name if case.owner else None,
        'tags': [t.tag_title for t in (case.tags or []) if t.tag_title],
        'description': _clip(case.description, DETAILS_TEXT_MAX),
        'closing_note': _clip(case.closing_note, DETAILS_TEXT_MAX),
    }


def _linked_alerts(case_id):
    rows = db.session.execute(
        select(Alert).join(AlertCaseAssociation, AlertCaseAssociation.alert_id == Alert.alert_id)
        .where(AlertCaseAssociation.case_id == case_id)
        .order_by(Alert.alert_creation_time.desc(), Alert.alert_id.desc()).limit(aw.LINKED_ALERTS_MAX + 1)
    ).scalars().all()
    total = db.session.scalar(select(func.count()).select_from(AlertCaseAssociation)
                              .where(AlertCaseAssociation.case_id == case_id))
    return [{'id': a.alert_id, 'title': a.alert_title, 'source': a.alert_source,
             'severity': a.severity.severity_name if a.severity else None,
             'status': a.status.status_name if a.status else None,
             'created': _iso(a.alert_creation_time)} for a in rows[:aw.LINKED_ALERTS_MAX]], total


def _war_rooms(case_id):
    rows = db.session.execute(
        select(WarRoom.id, WarRoom.name, WarRoom.status, WarRoomCaseLink.added_at)
        .join(WarRoomCaseLink, WarRoomCaseLink.room_id == WarRoom.id)
        .where(WarRoomCaseLink.case_id == case_id).order_by(WarRoom.id)
    ).all()
    return [{'id': r.id, 'name': r.name, 'status': r.status, 'attached': _iso(r.added_at)} for r in rows]


def _activity(case_id):
    rows = db.session.execute(
        select(UserActivity.activity_date, UserActivity.activity_desc, User.name)
        .outerjoin(User, User.id == UserActivity.user_id)
        .where(UserActivity.case_id == case_id, UserActivity.display_in_ui.isnot(False))
        .order_by(UserActivity.activity_date.desc(), UserActivity.id.desc()).limit(aw.ACTIVITY_MAX)
    ).all()
    return [{'date': _iso(r.activity_date), 'by': r.name, 'what': _clip(r.activity_desc, 300)} for r in rows]


def _case(case, domains, leave_out_red):
    from app.iris_engine.ai import case_summary as cs
    case_id = case.case_id
    out = {}
    if 'details' in domains:
        out['details'] = _case_details(case)
    if 'iocs' in domains:
        iocs = cs._build_iocs_payload(case_id)[0]['iocs']
        if leave_out_red:
            kept = [i for i in iocs if not _is_red(i.get('tlp'))]
            out['iocs_withheld_red'] = len(iocs) - len(kept)
            iocs = kept
        _capped(iocs, 'iocs', out)
    if 'assets' in domains:
        _capped(cs._build_assets_payload(case_id)[0]['assets'], 'assets', out)
    if 'timeline' in domains:
        timeline = cs._build_timeline_payload(case_id)[0]
        out['timeline'] = timeline['timeline']
        out['timeline_excluded_by_analyst'] = timeline['events_excluded_by_analyst']
    if 'tasks' in domains:
        _capped(cs._build_tasks_payload(case_id), 'tasks', out)
    if 'notes' in domains:
        out['notes'] = cs._build_notes_payload(case_id)[0]['notes']
    if 'evidence' in domains:
        _capped(cs._build_evidence_payload(case_id)[0]['evidence'], 'evidence', out)
    if 'linked_alerts' in domains:
        alerts, total = _linked_alerts(case_id)
        out['linked_alerts'] = alerts
        out['linked_alerts_left_out'] = max(0, total - len(alerts))
    if 'war_rooms' in domains:
        out['war_rooms'] = _war_rooms(case_id)
    if 'activity' in domains:
        out['activity'] = _activity(case_id)
    return out


# ------------------------------------------------------------------------------ an alert

def _source_content(value):
    """The alert's raw source, unless it is too large to be worth a model's attention."""
    if not isinstance(value, (dict, list)):
        return value, False
    text = json.dumps(value, ensure_ascii=False, default=str)
    return (value, False) if len(text) <= SOURCE_CONTENT_MAX else (None, True)


def _alert_details(alert):
    content, left_out = _source_content(alert.alert_source_content)
    return {
        'id': alert.alert_id, 'title': alert.alert_title,
        'description': _clip(alert.alert_description, DETAILS_TEXT_MAX),
        'source': alert.alert_source, 'source_ref': alert.alert_source_ref,
        'severity': alert.severity.severity_name if alert.severity else None,
        'status': alert.status.status_name if alert.status else None,
        'classification': alert.classification.name if alert.classification else None,
        'resolution': alert.resolution_status.resolution_status_name if alert.resolution_status else None,
        'customer': alert.customer.name if alert.customer else None,
        'owner': alert.owner.name if alert.owner else None,
        'tags': [t.strip() for t in (alert.alert_tags or '').split(',') if t.strip()],
        'note': _clip(alert.alert_note, DETAILS_TEXT_MAX),
        'event_time': _iso(alert.alert_source_event_time), 'created': _iso(alert.alert_creation_time),
        'context': alert.alert_context if isinstance(alert.alert_context, dict) else {},
        'source_content': content, 'source_content_left_out': left_out,
    }


def _alert_iocs(alert, leave_out_red):
    iocs = [{'ioc_id': i.ioc_id, 'value': i.ioc_value,
             'type': i.ioc_type.type_name if getattr(i, 'ioc_type', None) else None,
             'tlp': i.tlp.tlp_name if getattr(i, 'tlp', None) else None,
             'description': _clip(i.ioc_description, 500), 'tags': i.ioc_tags or None}
            for i in sorted(alert.iocs or [], key=lambda x: x.ioc_id)]
    withheld = 0
    if leave_out_red:
        kept = [i for i in iocs if not _is_red(i['tlp'])]
        withheld, iocs = len(iocs) - len(kept), kept
    return iocs, withheld


def _alert_assets(alert):
    return [{'asset_id': a.asset_id, 'name': a.asset_name,
             'type': a.asset_type.asset_name if getattr(a, 'asset_type', None) else None,
             'ip': a.asset_ip or None, 'domain': a.asset_domain or None,
             'description': _clip(a.asset_description, 1000), 'tags': a.asset_tags or None}
            for a in sorted(alert.assets or [], key=lambda x: x.asset_id)]


def _cluster(alert_id):
    row = db.session.execute(
        select(AlertCluster).join(AlertClusterMember, AlertClusterMember.cluster_id == AlertCluster.id)
        .where(AlertClusterMember.alert_id == alert_id)).scalars().first()
    if row is None:
        return None
    size = db.session.scalar(select(func.count()).select_from(AlertClusterMember)
                             .where(AlertClusterMember.cluster_id == row.id))
    return {'id': row.id, 'title': row.title, 'status': row.status, 'alerts': size}


def _similar(alert):
    """Recent alerts of the same customer that share an IOC value with this one."""
    import datetime
    values = {(i.ioc_value or '').strip().lower() for i in alert.iocs or [] if (i.ioc_value or '').strip()}
    if not values:
        return []
    since = datetime.datetime.utcnow() - datetime.timedelta(days=aw.SIMILAR_ALERTS_DAYS)
    shared = select(alert_iocs_association.c.alert_id).join(Ioc, Ioc.ioc_id == alert_iocs_association.c.ioc_id) \
        .where(func.lower(func.btrim(Ioc.ioc_value)).in_(sorted(values)[:200]))
    rows = db.session.execute(
        select(Alert).where(Alert.alert_id.in_(shared), Alert.alert_id != alert.alert_id,
                            Alert.alert_customer_id == alert.alert_customer_id,
                            Alert.alert_creation_time >= since)
        .order_by(Alert.alert_creation_time.desc(), Alert.alert_id.desc()).limit(aw.SIMILAR_ALERTS_MAX)
    ).scalars().all()
    return [{'id': a.alert_id, 'title': a.alert_title,
             'severity': a.severity.severity_name if a.severity else None,
             'status': a.status.status_name if a.status else None, 'created': _iso(a.alert_creation_time),
             'cases': [c.case_id for c in a.cases or []]} for a in rows]


def _alert(alert, domains, leave_out_red):
    out = {}
    if 'details' in domains:
        out['details'] = _alert_details(alert)
    if 'iocs' in domains:
        iocs, withheld = _alert_iocs(alert, leave_out_red)
        if leave_out_red:
            out['iocs_withheld_red'] = withheld
        _capped(iocs, 'iocs', out)
    if 'assets' in domains:
        _capped(_alert_assets(alert), 'assets', out)
    if 'cluster' in domains:
        out['cluster'] = _cluster(alert.alert_id)
    if 'linked_cases' in domains:
        out['linked_cases'] = [{'id': c.case_id, 'name': c.name, 'state': c.state.state_name if c.state else None}
                               for c in sorted(alert.cases or [], key=lambda x: x.case_id)]
    if 'similar_alerts' in domains:
        out['similar_alerts'] = _similar(alert)
    return out


def gather(entity_type, entity_id, domains, leave_out_red=True):
    """The output of a Gather node. Raises EntityGone."""
    row = entity_row(entity_type, entity_id)
    if row is None:
        raise EntityGone('The %s #%s no longer exists.' % (entity_type, entity_id))
    applicable = [d for d in domains if d in aw.DOMAINS[entity_type]]
    with db.session.no_autoflush:
        out = _case(row, applicable, leave_out_red) if entity_type == 'case' else _alert(row, applicable,
                                                                                         leave_out_red)
    out['not_applicable'] = [d for d in domains if d not in aw.DOMAINS[entity_type]]
    for d in out['not_applicable']:
        out[d] = None
    return out
