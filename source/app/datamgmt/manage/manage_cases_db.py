#  IRIS Source Code
#  Copyright (C) 2021 - Airbus CyberSecurity (SAS)
#  ir@cyberactionlab.net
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
from datetime import datetime
from datetime import date
from datetime import timedelta
from pathlib import Path

from sqlalchemy import and_
from sqlalchemy import text
from sqlalchemy.orm import aliased
from functools import reduce

from app import db
from app import app
from app.datamgmt.alerts.alerts_db import search_alert_resolution_by_name
from app.datamgmt.case.case_db import get_case_tags
from app.datamgmt.manage.manage_case_state_db import get_case_state_by_name
from app.datamgmt.conversions import convert_sort_direction
from app.datamgmt.authorization import has_deny_all_access_level
from app.datamgmt.states import delete_case_states
from app.datamgmt.object_cleanup import comment_ids_of_case
from app.datamgmt.object_cleanup import delete_asset_rows
from app.datamgmt.object_cleanup import delete_comments
from app.datamgmt.object_cleanup import delete_ioc_rows
from app.models.models import CaseAssets
from app.models.models import NoteRevisions
from app.models.models import CaseClassification
from app.models.models import alert_assets_association
from app.models.models import alert_iocs_association
from app.models.models import CaseStatus
from app.models.models import TaskAssignee
from app.models.models import NoteDirectory
from app.models.models import Tags
from app.models.models import CaseEventCategory
from app.models.models import CaseEventsAssets
from app.models.models import CaseEventsIoc
from app.models.models import CaseReceivedFile
from app.models.models import CaseTasks
from app.models.cases import Cases
from app.models.cases import CasesEvent
from app.models.models import Client
from app.models.models import DataStoreFile
from app.models.models import DataStorePath
from app.models.models import IocAssetLink
from app.models.models import Notes
from app.models.models import NotesGroup
from app.models.models import NotesGroupLink
from app.models.models import UserActivity
from app.models.alerts import AlertCaseAssociation
from app.models.authorization import CaseAccessLevel
from app.models.authorization import GroupCaseAccess
from app.models.authorization import OrganisationCaseAccess
from app.models.authorization import User
from app.models.authorization import UserCaseAccess
from app.models.authorization import UserCaseEffectiveAccess
from app.models.models import Ioc
from app.models.cases import CaseProtagonist
from app.models.cases import CaseTags
from app.models.cases import CaseState
from app.models.pagination_parameters import PaginationParameters


def list_cases_id():
    res = Cases.query.with_entities(
        Cases.case_id
    ).all()

    return [r.case_id for r in res]


def list_cases_dict_unrestricted():
    owner_alias = aliased(User)
    user_alias = aliased(User)

    res = Cases.query.with_entities(
        Cases.name.label('case_name'),
        Cases.description.label('case_description'),
        Client.name.label('client_name'),
        Cases.open_date.label('case_open_date'),
        Cases.close_date.label('case_close_date'),
        Cases.soc_id.label('case_soc_id'),
        Cases.user_id.label('opened_by_user_id'),
        user_alias.user.label('opened_by'),
        Cases.owner_id,
        owner_alias.name.label('owner'),
        Cases.case_id
    ).join(
        Cases.client
    ).join(
        user_alias, and_(Cases.user_id == user_alias.id)
    ).join(
        owner_alias, and_(Cases.owner_id == owner_alias.id)
    ).order_by(
        Cases.open_date
    ).all()

    data = []
    for row in res:
        row = row._asdict()
        row['case_open_date'] = row['case_open_date'].strftime("%m/%d/%Y")
        row['case_close_date'] = row['case_close_date'].strftime("%m/%d/%Y") if row["case_close_date"] else ""
        data.append(row)

    return data


def list_cases_dict(user_id):
    owner_alias = aliased(User)
    user_alias = aliased(User)

    res = UserCaseEffectiveAccess.query.with_entities(
        Cases.name.label('case_name'),
        Cases.description.label('case_description'),
        Client.name.label('client_name'),
        Cases.open_date.label('case_open_date'),
        Cases.close_date.label('case_close_date'),
        Cases.soc_id.label('case_soc_id'),
        Cases.user_id.label('opened_by_user_id'),
        user_alias.user.label('opened_by'),
        Cases.owner_id,
        owner_alias.name.label('owner'),
        Cases.case_id,
        Cases.case_uuid,
        Cases.classification_id,
        CaseClassification.name.label('classification'),
        Cases.state_id,
        CaseState.state_name,
        # iris-next: additive — the v3 list's per-row Close action carries
        # the #84 reviewer-before-close UI gate, which needs to know
        # whether a reviewer is assigned without opening the modal.
        Cases.reviewer_id,
        UserCaseEffectiveAccess.access_level
    ).join(
        UserCaseEffectiveAccess.case
    ).join(
        Cases.client
    ).join(
        Cases.user
    ).outerjoin(
        Cases.classification
    ).outerjoin(
        Cases.state
    ).join(
        user_alias, and_(Cases.user_id == user_alias.id)
    ).join(
        owner_alias, and_(Cases.owner_id == owner_alias.id)
    ).filter(
        UserCaseEffectiveAccess.user_id == user_id
    ).order_by(
        Cases.open_date, Cases.case_id  # iris-ng (backlog #63, 2.43.2): the case id settles a day's order
    ).all()

    data = []
    for row in res:
        if has_deny_all_access_level(row):
            continue

        row = row._asdict()
        row['case_open_date'] = row['case_open_date'].strftime("%m/%d/%Y")
        row['case_close_date'] = row['case_close_date'].strftime("%m/%d/%Y") if row["case_close_date"] else ""
        data.append(row)

    return data


def user_list_cases_view(user_id):
    res = UserCaseEffectiveAccess.query.with_entities(
        UserCaseEffectiveAccess.case_id
    ).filter(and_(
        UserCaseEffectiveAccess.user_id == user_id,
        UserCaseEffectiveAccess.access_level != CaseAccessLevel.deny_all.value
    )).all()

    return [r.case_id for r in res]


def close_case(case_id):
    res = Cases.query.filter(
        Cases.case_id == case_id
    ).first()

    if res:
        res.close_date = datetime.utcnow()

        res.state_id = get_case_state_by_name('Closed').state_id

        db.session.commit()
        return res

    return None


def map_alert_resolution_to_case_status(case_status_id):
    if case_status_id == CaseStatus.false_positive.value:
        ares = search_alert_resolution_by_name('False Positive', exact_match=True)

    elif case_status_id == CaseStatus.true_positive_with_impact.value:
        ares = search_alert_resolution_by_name('True Positive With Impact', exact_match=True)

    elif case_status_id == CaseStatus.true_positive_without_impact.value:
        ares = search_alert_resolution_by_name('True Positive Without Impact', exact_match=True)

    elif case_status_id == CaseStatus.legitimate.value:
        ares = search_alert_resolution_by_name('Legitimate', exact_match=True)

    elif case_status_id == CaseStatus.unknown.value:
        ares = search_alert_resolution_by_name('Unknown', exact_match=True)

    else:
        ares = search_alert_resolution_by_name('Not Applicable', exact_match=True)

    if ares:
        return ares.resolution_status_id

    return None


def reopen_case(case_id):
    res = Cases.query.filter(
        Cases.case_id == case_id
    ).first()

    if res:
        res.close_date = None

        res.state_id = get_case_state_by_name('Open').state_id

        db.session.commit()
        return res

    return None


def get_case_protagonists(case_id):
    protagonists = CaseProtagonist.query.with_entities(
        CaseProtagonist.role,
        CaseProtagonist.name,
        CaseProtagonist.contact,
        User.name.label('user_name'),
        User.user.label('user_login')
    ).filter(
        CaseProtagonist.case_id == case_id
    ).outerjoin(
        CaseProtagonist.user
    ).all()

    return protagonists


def get_case_details_rt(case_id):
    case = Cases.query.filter(Cases.case_id == case_id).first()
    if case:
        owner_alias = aliased(User)
        user_alias = aliased(User)
        review_alias = aliased(User)

        res = db.session.query(Cases, Client, user_alias, owner_alias).with_entities(
            Cases.name.label('case_name'),
            Cases.description.label('case_description'),
            Cases.open_date, Cases.close_date,
            Cases.soc_id.label('case_soc_id'),
            Cases.case_id,
            Cases.case_uuid,
            Client.name.label('customer_name'),
            Cases.client_id.label('customer_id'),
            Cases.user_id.label('open_by_user_id'),
            user_alias.user.label('open_by_user'),
            Cases.owner_id,
            owner_alias.name.label('owner'),
            Cases.status_id,
            Cases.state_id,
            CaseState.state_name,
            Cases.custom_attributes,
            Cases.modification_history,
            Cases.initial_date,
            Cases.classification_id,
            CaseClassification.name.label('classification'),
            Cases.reviewer_id,
            review_alias.name.label('reviewer'),
        ).filter(and_(
            Cases.case_id == case_id
        )).join(
            user_alias, and_(Cases.user_id == user_alias.id)
        ).outerjoin(
            owner_alias, and_(Cases.owner_id == owner_alias.id)
        ).outerjoin(
            review_alias, and_(Cases.reviewer_id == review_alias.id)
        ).join(
            Cases.client,
        ).outerjoin(
            Cases.classification
        ).outerjoin(
            Cases.state
        ).first()

        if res is None:
            return None

        res = res._asdict()

        res['case_tags'] = ",".join(get_case_tags(case_id))
        res['status_name'] = CaseStatus(res['status_id']).name.replace("_", " ").title()

        res['protagonists'] = [r._asdict() for r in get_case_protagonists(case_id)]

    else:
        res = None

    return res


def delete_case(case_id):
    """Delete a case and everything it holds, in one transaction (IRIS-NG-v2.44.0, backlog #47).

    IOCs and assets an alert still holds go back to their alert (their `case_id` is cleared); the others are deleted
    with every row naming them. Every comment written in the case goes, with its links: the database refuses to
    delete the case while one is left. Nothing is committed until the case row itself is gone, and its datastore
    files are removed from disk only after that commit, so a delete that fails leaves the case whole. Before 2.44.0
    the function committed twice on the way, and an uncorrelated EXISTS kept every asset of the case (cleared of its
    case) once any alert in the database held an asset; `scripts/scan_orphaned_rows.py` finds the rows that left.

    Returns False when the case does not exist, True once it is deleted; raises (after a rollback) when it cannot be.
    """
    if not Cases.query.filter(Cases.case_id == case_id).first():
        return False

    try:
        stored_files = _delete_case_rows(case_id)
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise

    for local_name in stored_files:
        try:
            path = Path(local_name)
            if path.is_file():
                path.unlink(missing_ok=True)
        except OSError as e:
            app.logger.warning(f'Case {case_id} deleted, but its datastore file {local_name} stays on disk: {e}')

    return True


def _delete_case_rows(case_id):
    """Every delete of `delete_case()`, without a commit. Returns the local paths of the case's datastore files."""
    # Vanilla DFIR-IRIS imports keep the legacy `ioc_link` M2M table around:
    # upstream migration 3715d4fac4de migrated its rows into `ioc.case_id`
    # but left `op.drop_table('ioc_link')` commented out, so the table and
    # its FK to ioc.ioc_id stay intact. On such DBs the Ioc.query.delete()
    # below fails with a foreign-key violation and the whole transaction
    # rolls back, leaving the case undeleted. Drop matching rows first.
    if db.session.execute(text("SELECT to_regclass('public.ioc_link')")).scalar():
        db.session.execute(
            text('DELETE FROM ioc_link WHERE case_id = :cid '
                 'OR ioc_id IN (SELECT ioc_id FROM ioc WHERE case_id = :cid)'),
            {'cid': case_id})

    # Every comment written in the case, with its links, read while the case still holds its IOCs and assets.
    delete_comments(comment_ids_of_case(case_id))

    # Delete all IOC-dependent tables BEFORE deleting IOCs (foreign key constraints)
    # iris-ng MISP sync module creates misp_attribute_link and misp_event_link:
    # misp_attribute_link has FK to ioc.ioc_id, so delete them before IOCs
    if db.session.execute(text("SELECT to_regclass('public.misp_attribute_link')")).scalar():
        db.session.execute(
            text('DELETE FROM misp_attribute_link '
                 'WHERE ioc_id IN (SELECT ioc_id FROM ioc WHERE case_id = :cid)'),
            {'cid': case_id})

    if db.session.execute(text("SELECT to_regclass('public.misp_event_link')")).scalar():
        db.session.execute(
            text('DELETE FROM misp_event_link WHERE case_id = :cid'),
            {'cid': case_id})

    # Delete case_events_ioc (references IOC) before deleting IOCs
    CaseEventsIoc.query.filter(CaseEventsIoc.case_id == case_id).delete()

    # Delete ioc_note_link (iris-ng feature: IOC source provenance)
    if db.session.execute(text("SELECT to_regclass('public.ioc_note_link')")).scalar():
        db.session.execute(
            text('DELETE FROM ioc_note_link '
                 'WHERE ioc_id IN (SELECT ioc_id FROM ioc WHERE case_id = :cid)'),
            {'cid': case_id})

    # Delete IocAssetLink (references IOC)
    IocAssetLink.query.filter(
        IocAssetLink.ioc_id.in_(
            db.session.query(Ioc.ioc_id).filter(Ioc.case_id == case_id)
        )
    ).delete()

    # Webhook deliveries about the case: what is done goes now, what still waits is sent first and goes then.
    # In this order: a delivery that ends in between is one of the two.
    db.session.execute(text('UPDATE webhook_delivery SET purge_when_done = true WHERE case_id = :cid'),
                       {'cid': case_id})
    db.session.execute(text("DELETE FROM webhook_delivery WHERE case_id = :cid "
                            "AND status IN ('delivered', 'failed', 'skipped')"), {'cid': case_id})

    delete_case_states(caseid=case_id)
    UserActivity.query.filter(UserActivity.case_id == case_id).delete()
    CaseReceivedFile.query.filter(CaseReceivedFile.case_id == case_id).delete()

    # iris-ng fix (2026-09-01): alert escalation/merge re-anchors the ALERT'S
    # OWN Ioc rows into the case (add_ioc sets case_id on the same row), so a
    # blind delete here violates alert_iocs_association's FK and the whole
    # delete rolls back — any case escalated from an alert with imported
    # IOCs was undeletable while the alert lived. Mirror the asset treatment
    # below: DETACH rows still referenced by alerts (back to their alert-only
    # state), delete only the rest.
    Ioc.query.filter(
        Ioc.case_id == case_id,
        Ioc.ioc_id.in_(db.session.query(alert_iocs_association.c.ioc_id))
    ).update({Ioc.case_id: None}, synchronize_session=False)
    delete_ioc_rows([row[0] for row in db.session.query(Ioc.ioc_id).filter(Ioc.case_id == case_id)])

    CaseTags.query.filter(CaseTags.case_id == case_id).delete()
    CaseProtagonist.query.filter(CaseProtagonist.case_id == case_id).delete()
    AlertCaseAssociation.query.filter(AlertCaseAssociation.case_id == case_id).delete()

    # The files leave the disk only once the deletion is committed (delete_case).
    stored_files = [row[0] for row in db.session.query(DataStoreFile.file_local_name).filter(
        DataStoreFile.file_case_id == case_id) if row[0]]
    DataStoreFile.query.filter(DataStoreFile.file_case_id == case_id).delete(synchronize_session=False)
    DataStorePath.query.filter(DataStorePath.path_case_id == case_id).delete()

    # Links of this case's assets, including links to IOCs of other cases (the IOC-side links went above).
    # This filter once compared the asset's id with itself, which is always true: deleting any case that
    # had an asset deleted every IOC-asset link of every case.
    IocAssetLink.query.filter(IocAssetLink.asset_id.in_(
        db.session.query(CaseAssets.asset_id).filter(CaseAssets.case_id == case_id)
    )).delete(synchronize_session=False)

    CaseEventsAssets.query.filter(CaseEventsAssets.case_id == case_id).delete()

    # Assets an alert holds go back to their alert, as its IOCs do above; the others are deleted. Until 2.44.0 the
    # alert check here was an EXISTS that named the asset table a second time, so it never looked at the asset
    # being deleted: once any alert held an asset, no asset was deleted and every asset of the case lost its case.
    CaseAssets.query.filter(
        CaseAssets.case_id == case_id,
        CaseAssets.asset_id.in_(db.session.query(alert_assets_association.c.asset_id))
    ).update({CaseAssets.case_id: None}, synchronize_session=False)
    delete_asset_rows([row[0] for row in db.session.query(CaseAssets.asset_id).filter(
        CaseAssets.case_id == case_id)])

    # Legacy code
    NotesGroupLink.query.filter(NotesGroupLink.case_id == case_id).delete()
    NotesGroup.query.filter(NotesGroup.group_case_id == case_id).delete()

    NoteRevisions.query.filter(
        and_(
            Notes.note_case_id == case_id,
            NoteRevisions.note_id == Notes.note_id
        )
    ).delete()

    Notes.query.filter(Notes.note_case_id == case_id).delete()
    NoteDirectory.query.filter(NoteDirectory.case_id == case_id).delete()

    TaskAssignee.query.filter(TaskAssignee.task_id.in_(
        db.session.query(CaseTasks.id).filter(CaseTasks.task_case_id == case_id)
    )).delete(synchronize_session=False)
    CaseTasks.query.filter(CaseTasks.task_case_id == case_id).delete(synchronize_session=False)

    CaseEventCategory.query.filter(CaseEventCategory.event_id.in_(
        db.session.query(CasesEvent.event_id).filter(CasesEvent.case_id == case_id)
    )).delete(synchronize_session=False)
    CasesEvent.query.filter(CasesEvent.case_id == case_id).delete()

    UserCaseAccess.query.filter(UserCaseAccess.case_id == case_id).delete()
    UserCaseEffectiveAccess.query.filter(UserCaseEffectiveAccess.case_id == case_id).delete()
    GroupCaseAccess.query.filter(GroupCaseAccess.case_id == case_id).delete()
    OrganisationCaseAccess.query.filter(OrganisationCaseAccess.case_id == case_id).delete()

    Cases.query.filter(Cases.case_id == case_id).delete()

    return stored_files


# TODO is it really necessary to have both case_name and search_value
#      as of now, it seems case_name does a case.name.ilike, whereas search_value does a case.name.like
def build_filter_case_query(current_user_id,
                            start_open_date: str = None,
                            end_open_date: str = None,
                            case_customer_id: int = None,
                            case_ids: list = None,
                            case_name: str = None,
                            case_description: str = None,
                            case_classification_id: int = None,
                            case_owner_id: int = None,
                            case_opening_user_id: int = None,
                            case_severity_id: int = None,
                            case_state_id: int = None,
                            case_soc_id: str = None,
                            case_tags: str = None,
                            case_open_since: int = None,
                            search_value=None,
                            sort_by=None,
                            sort_dir='asc',
                            is_open: bool=None
                            ):
    """
    Get a list of cases from the database, filtered by the given parameters
    """
    conditions = []
    if start_open_date is not None and end_open_date is not None:
        conditions.append(Cases.open_date.between(start_open_date, end_open_date))

    if case_customer_id is not None:
        conditions.append(Cases.client_id == case_customer_id)

    if case_ids is not None:
        conditions.append(Cases.case_id.in_(case_ids))

    if case_name is not None:
        conditions.append(Cases.name.ilike(f'%{case_name}%'))

    if case_description is not None:
        conditions.append(Cases.description.ilike(f'%{case_description}%'))

    if case_classification_id is not None:
        conditions.append(Cases.classification_id == case_classification_id)

    if case_owner_id is not None:
        conditions.append(Cases.owner_id == case_owner_id)

    if case_opening_user_id is not None:
        conditions.append(Cases.user_id == case_opening_user_id)

    if case_severity_id is not None:
        conditions.append(Cases.severity_id == case_severity_id)

    if case_state_id is not None:
        conditions.append(Cases.state_id == case_state_id)

    if case_soc_id is not None:
        conditions.append(Cases.soc_id == case_soc_id)

    if search_value is not None:
        conditions.append(Cases.name.like(f"%{search_value}%"))

    if case_open_since is not None:
        result = date.today() - timedelta(case_open_since)
        conditions.append(Cases.open_date == result)

    if is_open is not None:

        if is_open:
            conditions.append(Cases.close_date.is_(None))
        else:
            conditions.append(Cases.close_date.is_not(None))

    if len(conditions) > 1:
        conditions = [reduce(and_, conditions)]
    conditions.append(Cases.case_id.in_(user_list_cases_view(current_user_id)))
    query = Cases.query.filter(*conditions)

    if case_tags is not None:
        return query.join(Tags, Tags.tag_title.ilike(f'%{case_tags}%')).filter(CaseTags.case_id == Cases.case_id)

    if sort_by is not None:
        order_func = convert_sort_direction(sort_dir)

        if sort_by == 'owner':
            query = query.join(User, Cases.owner_id == User.id).order_by(order_func(User.name))

        elif sort_by == 'opened_by':
            query = query.join(User, Cases.user_id == User.id).order_by(order_func(User.name))

        elif sort_by == 'customer_name':
            query = query.join(Client, Cases.client_id == Client.client_id).order_by(order_func(Client.name))

        elif sort_by == 'state':
            query = query.join(CaseState, Cases.state_id == CaseState.state_id).order_by(order_func(CaseState.state_name))

        elif hasattr(Cases, sort_by):
            query = query.order_by(order_func(getattr(Cases, sort_by)))
    return query


def get_filtered_cases(current_user_id,
                       pagination_parameters: PaginationParameters,
                       start_open_date: str = None,
                       end_open_date: str = None,
                       case_customer_id: int = None,
                       case_ids: list = None,
                       case_name: str = None,
                       case_description: str = None,
                       case_classification_id: int = None,
                       case_owner_id: int = None,
                       case_opening_user_id: int = None,
                       case_severity_id: int = None,
                       case_state_id: int = None,
                       case_soc_id: str = None,
                       case_open_since: int = None,
                       search_value=None,
                       is_open: bool = None
                       ):
    data = build_filter_case_query(case_classification_id=case_classification_id, case_customer_id=case_customer_id, case_description=case_description,
                                   case_ids=case_ids, case_name=case_name, case_opening_user_id=case_opening_user_id, case_owner_id=case_owner_id,
                                   case_severity_id=case_severity_id, case_soc_id=case_soc_id, case_open_since=case_open_since,
                                   case_state_id=case_state_id, current_user_id=current_user_id, end_open_date=end_open_date,
                                   search_value=search_value, start_open_date=start_open_date, is_open=is_open,
                                   sort_by=pagination_parameters.get_order_by(), sort_dir=pagination_parameters.get_direction())

    try:

        filtered_cases = data.paginate(page=pagination_parameters.get_page(), per_page=pagination_parameters.get_per_page(), error_out=False)

    except Exception as e:
        app.logger.exception(f'Error getting cases: {str(e)}')
        return None

    return filtered_cases
