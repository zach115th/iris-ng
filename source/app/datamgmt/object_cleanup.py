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
"""Deleting IOC, asset and comment rows together with every row that names them (IRIS-NG-v2.44.0).

Several tables name an IOC, an asset or a comment through a foreign key that does not cascade - the six comment link
tables, `ioc_asset_link`, `case_events_ioc` / `case_events_assets`, `alert_similarity`, `misp_attribute_link` and the
legacy `ioc_link` - so deleting the row before them fails. These helpers delete those rows first, then the rows asked
for, inside the caller's transaction: they never commit. Tables whose foreign keys cascade (`evidence_asset_link`,
`vulnerability_finding`, `case_asset_flag`, `case_graph_relation`, `ioc_note_link`, ...) are left to the database.

An IOC or an asset row belongs to a case (`case_id`), to alerts (`alert_iocs_association` /
`alert_assets_association`), or to both. The helpers never remove a row from an alert: a row an alert still holds
makes the delete fail on that foreign key, and the caller's transaction with it. `unheld_ioc_ids()` /
`unheld_asset_ids()` pick, among given ids, the rows that no case and no alert holds - nothing reaches those any more.
"""
from sqlalchemy import select
from sqlalchemy import text

from app import db
from app.models.alerts import AlertSimilarity
from app.models.cases import CasesEvent
from app.models.models import AssetComments
from app.models.models import CaseAssets
from app.models.models import CaseEventsAssets
from app.models.models import CaseEventsIoc
from app.models.models import CaseReceivedFile
from app.models.models import CaseTasks
from app.models.models import Comments
from app.models.models import EventComments
from app.models.models import EvidencesComments
from app.models.models import Ioc
from app.models.models import IocAssetLink
from app.models.models import IocComments
from app.models.models import Notes
from app.models.models import NotesComments
from app.models.models import TaskComments
from app.models.models import alert_assets_association
from app.models.models import alert_iocs_association

# Every table linking a comment to the object it is written on.
COMMENT_LINKS = (EventComments, TaskComments, NotesComments, EvidencesComments, IocComments, AssetComments)

# Ids per statement: an IN list is sent as one parameter per id.
CHUNK = 5000


def _ids(values) -> list:
    return sorted({int(v) for v in values if v is not None})


def _chunks(ids: list):
    for start in range(0, len(ids), CHUNK):
        yield ids[start:start + CHUNK]


def _table_exists(name: str) -> bool:
    return bool(db.session.execute(text('SELECT to_regclass(:t)'), {'t': 'public.' + name}).scalar())


def comment_ids_of_case(case_id: int) -> list:
    """The comments written in a case: those carrying its id, and those linked to one of its events, tasks, notes,
    evidence, IOCs or assets. Read it before an IOC or an asset of the case leaves the case."""
    ids = {row[0] for row in db.session.query(Comments.comment_id).filter(Comments.comment_case_id == case_id)}
    owners = (
        (EventComments.comment_event_id, select(CasesEvent.event_id).where(CasesEvent.case_id == case_id)),
        (TaskComments.comment_task_id, select(CaseTasks.id).where(CaseTasks.task_case_id == case_id)),
        (NotesComments.comment_note_id, select(Notes.note_id).where(Notes.note_case_id == case_id)),
        (EvidencesComments.comment_evidence_id,
         select(CaseReceivedFile.id).where(CaseReceivedFile.case_id == case_id)),
        (IocComments.comment_ioc_id, select(Ioc.ioc_id).where(Ioc.case_id == case_id)),
        (AssetComments.comment_asset_id, select(CaseAssets.asset_id).where(CaseAssets.case_id == case_id)),
    )
    for column, owner_ids in owners:
        link = column.class_
        ids.update(row[0] for row in db.session.query(link.comment_id).filter(column.in_(owner_ids)))
    return _ids(ids)


def delete_comments(comment_ids) -> int:
    """Delete these comments and every link naming them. Returns the number of comments deleted."""
    deleted = 0
    for chunk in _chunks(_ids(comment_ids)):
        for link in COMMENT_LINKS:
            link.query.filter(link.comment_id.in_(chunk)).delete(synchronize_session=False)
        deleted += Comments.query.filter(Comments.comment_id.in_(chunk)).delete(synchronize_session=False)
    return deleted


def unheld_asset_ids(asset_ids) -> list:
    """Of these assets, those in no case that no alert holds."""
    held = select(alert_assets_association.c.asset_id)
    found = []
    for chunk in _chunks(_ids(asset_ids)):
        found.extend(row[0] for row in db.session.query(CaseAssets.asset_id).filter(
            CaseAssets.asset_id.in_(chunk),
            CaseAssets.case_id.is_(None),
            CaseAssets.asset_id.notin_(held)))
    return _ids(found)


def unheld_ioc_ids(ioc_ids) -> list:
    """Of these IOCs, those in no case that no alert holds."""
    held = select(alert_iocs_association.c.ioc_id)
    found = []
    for chunk in _chunks(_ids(ioc_ids)):
        found.extend(row[0] for row in db.session.query(Ioc.ioc_id).filter(
            Ioc.ioc_id.in_(chunk),
            Ioc.case_id.is_(None),
            Ioc.ioc_id.notin_(held)))
    return _ids(found)


def delete_asset_rows(asset_ids) -> int:
    """Delete these assets with their comments and every link naming them. Returns the number of assets deleted."""
    deleted = 0
    for chunk in _chunks(_ids(asset_ids)):
        delete_comments([row[0] for row in db.session.query(AssetComments.comment_id).filter(
            AssetComments.comment_asset_id.in_(chunk))])
        IocAssetLink.query.filter(IocAssetLink.asset_id.in_(chunk)).delete(synchronize_session=False)
        CaseEventsAssets.query.filter(CaseEventsAssets.asset_id.in_(chunk)).delete(synchronize_session=False)
        AlertSimilarity.query.filter(AlertSimilarity.matching_asset_id.in_(chunk)).delete(synchronize_session=False)
        deleted += CaseAssets.query.filter(CaseAssets.asset_id.in_(chunk)).delete(synchronize_session=False)
    return deleted


def delete_ioc_rows(ioc_ids) -> int:
    """Delete these IOCs with their comments and every link naming them (their MISP attribute links included: the
    attributes stay in MISP). Returns the number of IOCs deleted."""
    ids = _ids(ioc_ids)
    if not ids:
        return 0
    # Vanilla imports keep the legacy `ioc_link` table, and the MISP module's link table may not exist yet.
    legacy_tables = [name for name in ('ioc_link', 'misp_attribute_link') if _table_exists(name)]
    deleted = 0
    for chunk in _chunks(ids):
        for name in legacy_tables:
            db.session.execute(text('DELETE FROM %s WHERE ioc_id = ANY(:ids)' % name), {'ids': chunk})
        delete_comments([row[0] for row in db.session.query(IocComments.comment_id).filter(
            IocComments.comment_ioc_id.in_(chunk))])
        IocAssetLink.query.filter(IocAssetLink.ioc_id.in_(chunk)).delete(synchronize_session=False)
        CaseEventsIoc.query.filter(CaseEventsIoc.ioc_id.in_(chunk)).delete(synchronize_session=False)
        AlertSimilarity.query.filter(AlertSimilarity.matching_ioc_id.in_(chunk)).delete(synchronize_session=False)
        deleted += Ioc.query.filter(Ioc.ioc_id.in_(chunk)).delete(synchronize_session=False)
    return deleted
