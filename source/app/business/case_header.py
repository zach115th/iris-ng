"""What the case header shows beside the state and severity (iris-ng 2026-12-15): the case outcome, the alerts linked
to the case, the war rooms it is attached to and the open tasks assigned to the viewer.

The header route (`GET /api/v2/cases/<id>/header`) and the linked-alerts route read these; nothing here commits.

War rooms: the count is every room the case is attached to, the list names only the rooms the viewer can open (a
member, or `war_rooms_read_all`, or a server administrator) - room membership and case access stay separate, so a
case reader who is not in a room learns that it exists, never its name (the maintainer's choice, 2026-12-15).
"""
import re

from sqlalchemy import desc
from sqlalchemy import func
from sqlalchemy import or_

from app import db
from app.iris_engine.access_control.utils import ac_current_user_has_permission
from app.models.alerts import Alert
from app.models.alerts import AlertCaseAssociation
from app.models.authorization import Permissions
from app.models.models import CaseStatus
from app.models.models import CaseTasks
from app.models.models import TaskAssignee
from app.models.models import TaskStatus
from app.models.models import WarRoom
from app.models.models import WarRoomCaseLink
from app.models.models import WarRoomMember

# The case outcome (`cases.status_id`, the CaseStatus values) in the order and words of Edit Case Details.
OUTCOMES = (
    (CaseStatus.unknown.value, 'Unknown'),
    (CaseStatus.false_positive.value, 'False Positive'),
    (CaseStatus.true_positive_with_impact.value, 'True Positive with impact'),
    (CaseStatus.true_positive_without_impact.value, 'True Positive without impact'),
    (CaseStatus.legitimate.value, 'Legitimate'),
    (CaseStatus.not_applicable.value, 'Not applicable'),
)
OUTCOME_LABELS = dict(OUTCOMES)

LINKED_ALERTS_SHOWN = 20
MY_TASK_TITLES = 10
CLOSED_TASK_STATUSES = ('Done', 'Canceled')
ROOM_STATUS_ORDER = {'active': 0, 'open': 1, 'standby': 2, 'closed': 3}

_DIGITS = re.compile(r'[0-9]{1,3}')


def outcome_label(status_id):
    return OUTCOME_LABELS.get(status_id, 'Unknown')


def parse_outcome(value):
    """The outcome a case update may store: a CaseStatus value, as a whole number or as its digits (Edit Case Details
    posts the select's text). Anything else raises ValueError - a stored value outside CaseStatus breaks every page
    that names the outcome."""
    if isinstance(value, str) and _DIGITS.fullmatch(value.strip()):
        value = int(value.strip())
    if isinstance(value, bool) or not isinstance(value, int) or value not in OUTCOME_LABELS:
        raise ValueError('The outcome must be one of: ' + ', '.join(
            '%d (%s)' % (k, v) for k, v in OUTCOMES))
    return value


def my_open_tasks(case_id, user_id):
    """The case's tasks assigned to `user_id` that are not Done or Canceled: {count, tasks: [{id, title}]}."""
    rows = db.session.query(CaseTasks.id, CaseTasks.task_title).join(
        TaskAssignee, TaskAssignee.task_id == CaseTasks.id
    ).outerjoin(
        TaskStatus, TaskStatus.id == CaseTasks.task_status_id
    ).filter(
        CaseTasks.task_case_id == case_id,
        TaskAssignee.user_id == user_id,
        or_(TaskStatus.status_name.is_(None), TaskStatus.status_name.notin_(CLOSED_TASK_STATUSES))
    ).distinct().order_by(CaseTasks.id).all()
    return {'count': len(rows),
            'tasks': [{'id': r.id, 'title': r.task_title or ''} for r in rows[:MY_TASK_TITLES]]}


def viewer_sees_every_room():
    return (ac_current_user_has_permission(Permissions.server_administrator)
            or ac_current_user_has_permission(Permissions.war_rooms_read_all))


def case_war_rooms(case_id, user_id, sees_all):
    """{total, hidden, rooms}: `total` counts every room the case is attached to; `rooms` are those the viewer can
    open (`sees_all`, or a member), active / open first, archived last; `hidden` = the rest, by count only."""
    rooms = db.session.query(WarRoom).join(
        WarRoomCaseLink, WarRoomCaseLink.room_id == WarRoom.id
    ).filter(WarRoomCaseLink.case_id == case_id).all()
    if sees_all:
        visible = list(rooms)
    else:
        ids = [r.id for r in rooms]
        member_of = {r[0] for r in db.session.query(WarRoomMember.room_id).filter(
            WarRoomMember.user_id == user_id, WarRoomMember.room_id.in_(ids)).all()} if ids else set()
        visible = [r for r in rooms if r.id in member_of]
    visible.sort(key=lambda r: (r.archived_on is not None, ROOM_STATUS_ORDER.get(r.status, 9), -r.id))
    return {'total': len(rooms), 'hidden': len(rooms) - len(visible),
            'rooms': [{'id': r.id, 'name': r.name, 'status': r.status, 'severity': r.severity,
                       'archived': r.archived_on is not None} for r in visible]}


def suggestions_open(case_id, user_id):
    """iris-ng 2026-12-16: the open AI suggestions and questions on the case that the viewer sees (the Suggestions
    chip); None when they could not be read - the chip then stays hidden, never shows a 0 it did not count."""
    from app import db
    from app.business import ai_suggestions
    try:
        return ai_suggestions.count_open(ai_suggestions.Viewer(user_id), 'case', case_id)['open']
    except Exception:  # noqa: BLE001 - the header shows the rest
        db.session.rollback()
        return None


def ai_workflows_active():
    """Whether the Suggestions chip shows while nothing is open (False when it could not be read)."""
    from app import db
    from app.business import ai_suggestions
    try:
        return ai_suggestions.workflows_active()
    except Exception:  # noqa: BLE001 - the header shows the rest
        db.session.rollback()
        return False


def linked_alerts(case_id, user_id, limit=LINKED_ALERTS_SHOWN):
    """{total, hidden, alerts}: `total` counts every alert linked to the case; `alerts` (newest first, at most
    `limit`) are those of customers the viewer can open; `hidden` = the linked alerts of other customers."""
    from app.datamgmt.manage.manage_access_control_db import user_has_client_access

    linked = db.session.query(Alert.alert_customer_id, func.count(Alert.alert_id)).join(
        AlertCaseAssociation, AlertCaseAssociation.alert_id == Alert.alert_id
    ).filter(AlertCaseAssociation.case_id == case_id).group_by(Alert.alert_customer_id).all()
    total = sum(n for _, n in linked)
    # one check per customer (an administrator's session passes every one), never per alert
    allowed = [c for c, _ in linked if user_has_client_access(user_id, c)]
    visible_count = sum(n for c, n in linked if c in allowed)
    rows = []
    if allowed:
        rows = db.session.query(Alert).join(
            AlertCaseAssociation, AlertCaseAssociation.alert_id == Alert.alert_id
        ).filter(
            AlertCaseAssociation.case_id == case_id, Alert.alert_customer_id.in_(allowed)
        ).order_by(desc(Alert.alert_creation_time), desc(Alert.alert_id)).limit(limit).all()
    return {
        'total': total, 'shown_max': limit, 'visible': visible_count, 'hidden': total - visible_count,
        'alerts': [{
            'alert_id': a.alert_id, 'title': a.alert_title or '', 'source': a.alert_source or '',
            'status': a.status.status_name if a.status else None,
            'severity': a.severity.severity_name if a.severity else None,
            'created': a.alert_creation_time.isoformat() if a.alert_creation_time else None,
        } for a in rows],
    }
