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

"""Queries behind the case Graph tab (iris-ng 2026-12-03): a case's assets and IOCs with what the canvas draws on
them, the stored relations, the timeline's co-occurrences, and the data layers (events, evidence, notes, alerts,
other cases, vulnerabilities); since 2026-12-05 its free nodes, its saved views and what the Insights read. Plain
rows, or the graph's own ORM rows (relations, free nodes, views). The legacy GET /case/graph/getdata keeps its own
queries (case_graph_db.py), unchanged.

Every function takes the case id and reads only that case's rows; what crosses cases (the other cases an object is
seen in) takes the case ids the viewer may open, which the caller computes.
"""

from datetime import datetime

from sqlalchemy import and_
from sqlalchemy import func
from sqlalchemy import or_

from app import db
from app.models.alerts import Alert
from app.models.alerts import AlertCaseAssociation
from app.models.alerts import Severity
from app.models.cases import Cases
from app.models.cases import CasesEvent
from app.models.models import AnalysisStatus
from app.models.models import AssetsType
from app.models.models import CaseAssets
from app.models.models import CaseEventsAssets
from app.models.models import CaseEventCategory
from app.models.models import CaseEventsIoc
from app.models.models import CaseGraphNode
from app.models.models import CaseGraphRelation
from app.models.models import CaseGraphRelationEvent
from app.models.models import CaseGraphView
from app.models.models import CaseReceivedFile
from app.models.models import Client
from app.models.models import CustomerAsset
from app.models.models import EventCategory
from app.models.models import EvidenceAssetLink
from app.models.models import GraphRelationType
from app.models.models import Ioc
from app.models.models import IocAssetLink
from app.models.models import IocNoteLink
from app.models.models import IocType
from app.models.models import Notes
from app.models.models import Tlp
from app.models.models import alert_assets_association
from app.models.models import alert_iocs_association


# ---------------------------------------------------------------- relation ends

# The kinds of end, in the order an undirected relation stores its ends (iris-ng 2026-12-05: free nodes last).
END_KINDS = ('asset', 'ioc', 'node')


def end_key(kind, ref_id):
    """The order two ends are stored in when the type has no direction: assets, then IOCs, then free nodes, then by
    id."""
    return (END_KINDS.index(kind), int(ref_id))


def normalise_ends(directed, source, target):
    """(source, target) as stored: unchanged for a directed type, ordered by end_key otherwise.
    Each end is a (kind, id) pair."""
    if directed or end_key(*source) <= end_key(*target):
        return source, target
    return target, source


def _end_of(rel, prefix):
    for kind in END_KINDS:
        ref = getattr(rel, '%s_%s_id' % (prefix, kind))
        if ref is not None:
            return kind, ref
    return None, None


def relation_ends(rel):
    return _end_of(rel, 'source'), _end_of(rel, 'target')


def set_relation_ends(rel, source, target):
    for prefix, end in (('source', source), ('target', target)):
        for kind in END_KINDS:
            setattr(rel, '%s_%s_id' % (prefix, kind), end[1] if end[0] == kind else None)


def _end_filter(prefix, kind, ref_id):
    conds = []
    for k in END_KINDS:
        col = getattr(CaseGraphRelation, '%s_%s_id' % (prefix, k))
        conds.append(col == ref_id if k == kind else col.is_(None))
    return and_(*conds)


def touches(kind, ref_id):
    """The filter of the relations with this object at either end."""
    return or_(getattr(CaseGraphRelation, 'source_%s_id' % kind) == ref_id,
               getattr(CaseGraphRelation, 'target_%s_id' % kind) == ref_id)


def find_relation(case_id, type_id, source, target, exclude_id=None):
    """The stored relation with exactly these ends and type, or None."""
    q = CaseGraphRelation.query.filter(CaseGraphRelation.case_id == case_id,
                                       CaseGraphRelation.type_id == type_id,
                                       _end_filter('source', *source), _end_filter('target', *target))
    if exclude_id is not None:
        q = q.filter(CaseGraphRelation.id != exclude_id)
    return q.first()


def case_object_ids(case_id):
    """({asset ids}, {ioc ids}) of the case."""
    assets = {r[0] for r in db.session.query(CaseAssets.asset_id).filter(CaseAssets.case_id == case_id)}
    iocs = {r[0] for r in db.session.query(Ioc.ioc_id).filter(Ioc.case_id == case_id)}
    return assets, iocs


def case_node_ids(case_id):
    """{free node ids} of the case."""
    return {r[0] for r in db.session.query(CaseGraphNode.id).filter(CaseGraphNode.case_id == case_id)}


def case_end_ids(case_id):
    """{kind: {ids}} of every kind of relation end of the case."""
    assets, iocs = case_object_ids(case_id)
    return {'asset': assets, 'ioc': iocs, 'node': case_node_ids(case_id)}


# ---------------------------------------------------------------- free nodes (iris-ng 2026-12-05)

def graph_nodes(case_id):
    """The free nodes of the case: ORM rows, by id."""
    return CaseGraphNode.query.filter(CaseGraphNode.case_id == case_id).order_by(CaseGraphNode.id).all()


def count_case_nodes(case_id):
    return CaseGraphNode.query.filter(CaseGraphNode.case_id == case_id).count()


def find_node(case_id, kind, label, exclude_id=None):
    """The free node of the case with this kind and label (ignoring case), or None."""
    q = CaseGraphNode.query.filter(CaseGraphNode.case_id == case_id, CaseGraphNode.kind == kind,
                                   func.lower(CaseGraphNode.label) == label.lower())
    if exclude_id is not None:
        q = q.filter(CaseGraphNode.id != exclude_id)
    return q.first()


def node_relations(node_id):
    """The stored relations with this free node at either end: ORM rows, by id."""
    return CaseGraphRelation.query.filter(touches('node', node_id)).order_by(CaseGraphRelation.id).all()


# ---------------------------------------------------------------- saved views (iris-ng 2026-12-05)

def graph_views(case_id):
    """The saved views of the case: ORM rows, the default first, then by name."""
    return CaseGraphView.query.filter(CaseGraphView.case_id == case_id).order_by(
        CaseGraphView.is_default.desc(), func.lower(CaseGraphView.name), CaseGraphView.id).all()


def count_case_views(case_id):
    return CaseGraphView.query.filter(CaseGraphView.case_id == case_id).count()


def find_view(case_id, name, exclude_id=None):
    q = CaseGraphView.query.filter(CaseGraphView.case_id == case_id,
                                   func.lower(CaseGraphView.name) == name.lower())
    if exclude_id is not None:
        q = q.filter(CaseGraphView.id != exclude_id)
    return q.first()


def clear_default_view(case_id, exclude_id=None):
    """No view of the case is its default any more (but `exclude_id`). Session only."""
    q = CaseGraphView.query.filter(CaseGraphView.case_id == case_id, CaseGraphView.is_default.is_(True))
    if exclude_id is not None:
        q = q.filter(CaseGraphView.id != exclude_id)
    for v in q.all():
        v.is_default = False
    db.session.flush()


# ---------------------------------------------------------------- insights (iris-ng 2026-12-05)

def ioc_ids_on_events(case_id):
    """{ioc ids} of the case named by any timeline event of the case (shown on the graph or not)."""
    return {r[0] for r in db.session.query(CaseEventsIoc.ioc_id).join(
        CasesEvent, CasesEvent.event_id == CaseEventsIoc.event_id).join(
        Ioc, Ioc.ioc_id == CaseEventsIoc.ioc_id).filter(CasesEvent.case_id == case_id, Ioc.case_id == case_id)}


def suggester_events(case_id, limit):
    """Rows of (event_id, event_title, event_date, category) - the newest `limit` timeline events of the case that name
    an asset or an IOC of it, in time order (undated last) - and {event_id: [(kind, ref_id)]}."""
    named = db.session.query(CaseEventsAssets.event_id.label('event_id')).join(
        CaseAssets, CaseAssets.asset_id == CaseEventsAssets.asset_id).filter(CaseAssets.case_id == case_id).union(
        db.session.query(CaseEventsIoc.event_id.label('event_id')).join(
            Ioc, Ioc.ioc_id == CaseEventsIoc.ioc_id).filter(Ioc.case_id == case_id)).subquery()
    rows = db.session.query(CasesEvent.event_id, CasesEvent.event_title, CasesEvent.event_date,
                            EventCategory.name.label('category')).outerjoin(
        CaseEventCategory, CaseEventCategory.event_id == CasesEvent.event_id
    ).outerjoin(EventCategory, EventCategory.id == CaseEventCategory.category_id).filter(
        CasesEvent.case_id == case_id, CasesEvent.event_id.in_(db.session.query(named.c.event_id))
    ).order_by(CasesEvent.event_date.desc().nullslast(), CasesEvent.event_id.desc()).limit(limit).all()
    ids = [r.event_id for r in rows]
    names = {}
    if ids:
        for event_id, ref in db.session.query(CaseEventsAssets.event_id, CaseEventsAssets.asset_id).join(
                CaseAssets, CaseAssets.asset_id == CaseEventsAssets.asset_id).filter(
                CaseEventsAssets.event_id.in_(ids), CaseAssets.case_id == case_id):
            names.setdefault(event_id, []).append(('asset', ref))
        for event_id, ref in db.session.query(CaseEventsIoc.event_id, CaseEventsIoc.ioc_id).join(
                Ioc, Ioc.ioc_id == CaseEventsIoc.ioc_id).filter(CaseEventsIoc.event_id.in_(ids),
                                                                Ioc.case_id == case_id):
            names.setdefault(event_id, []).append(('ioc', ref))
    rows = sorted(rows, key=lambda r: event_order((r.event_id, r.event_date)))
    return rows, {k: sorted(set(v)) for k, v in names.items()}


def count_case_relations(case_id):
    return CaseGraphRelation.query.filter(CaseGraphRelation.case_id == case_id).count()


def transfer_ioc_relations(loser_id, survivor_id):
    """An IOC merge (#83): every relation of the loser moves to the survivor. One that would join the survivor to
    itself, or repeat a relation the survivor already has, is deleted instead - the supporting events of a repeat
    join the relation it repeats. Session only - the caller commits. Returns (moved, dropped)."""
    moved = dropped = 0
    rels = CaseGraphRelation.query.filter(or_(CaseGraphRelation.source_ioc_id == loser_id,
                                              CaseGraphRelation.target_ioc_id == loser_id)).all()
    for rel in rels:
        source, target = relation_ends(rel)
        source = ('ioc', survivor_id) if source == ('ioc', loser_id) else source
        target = ('ioc', survivor_id) if target == ('ioc', loser_id) else target
        directed = bool(rel.relation_type.directed) if rel.relation_type is not None else True
        source, target = normalise_ends(directed, source, target)
        dup = None if source == target else find_relation(rel.case_id, rel.type_id, source, target,
                                                          exclude_id=rel.id)
        if source == target or dup is not None:
            if dup is not None:
                add_relation_events(dup.id, relation_event_ids(rel.id))
                dup.updated_at = datetime.utcnow()     # it changed: a page's undo must see it (iris-ng 2026-12-05)
            db.session.delete(rel)
            dropped += 1
            continue
        set_relation_ends(rel, source, target)
        rel.updated_at = datetime.utcnow()
        moved += 1
    db.session.flush()
    return moved, dropped


# ---------------------------------------------------------------- a relation's supporting events

def event_order(item):
    """(event id, event date) pairs in time order, an undated event last, then by id."""
    return (0, item[1], item[0]) if item[1] is not None else (1, 0, item[0])


def case_event_ids(case_id, ids):
    """The ids among `ids` that are timeline events of the case."""
    ids = sorted({int(i) for i in ids})
    if not ids:
        return set()
    return {r[0] for r in db.session.query(CasesEvent.event_id).filter(CasesEvent.case_id == case_id,
                                                                       CasesEvent.event_id.in_(ids))}


def relation_event_ids(relation_id):
    return [r[0] for r in db.session.query(CaseGraphRelationEvent.event_id).filter(
        CaseGraphRelationEvent.relation_id == relation_id).order_by(CaseGraphRelationEvent.event_id)]


def relation_events(case_id, relation_ids=None):
    """{relation id: [(event id, event date), ...] in time order} for the stored relations of the case (only those
    in `relation_ids` when given). Event dates are the stored naive UTC instants."""
    if relation_ids is not None and not relation_ids:
        return {}
    q = db.session.query(CaseGraphRelationEvent.relation_id, CasesEvent.event_id, CasesEvent.event_date).join(
        CasesEvent, CasesEvent.event_id == CaseGraphRelationEvent.event_id
    ).join(CaseGraphRelation, CaseGraphRelation.id == CaseGraphRelationEvent.relation_id).filter(
        CaseGraphRelation.case_id == case_id, CasesEvent.case_id == case_id)
    if relation_ids is not None:
        q = q.filter(CaseGraphRelationEvent.relation_id.in_(sorted(relation_ids)))
    out = {}
    for r in q.all():
        out.setdefault(r.relation_id, []).append((r.event_id, r.event_date))
    for items in out.values():
        items.sort(key=event_order)
    return out


def set_relation_events(relation_id, event_ids):
    """Replaces the supporting events of a relation (the caller checked they are events of its case)."""
    CaseGraphRelationEvent.query.filter(CaseGraphRelationEvent.relation_id == relation_id).delete(
        synchronize_session=False)
    for event_id in sorted(set(event_ids)):
        db.session.add(CaseGraphRelationEvent(relation_id=relation_id, event_id=event_id))
    db.session.flush()


def add_relation_events(relation_id, event_ids):
    """Adds events to a relation's own, keeping those it has."""
    have = set(relation_event_ids(relation_id))
    for event_id in sorted(set(event_ids) - have):
        db.session.add(CaseGraphRelationEvent(relation_id=relation_id, event_id=event_id))
    db.session.flush()


def event_details(case_id, ids):
    """{event id: (title, event date, event tz, category name)} for the timeline events of the case among `ids`."""
    ids = sorted({int(i) for i in ids})
    if not ids:
        return {}
    rows = db.session.query(CasesEvent.event_id, CasesEvent.event_title, CasesEvent.event_date, CasesEvent.event_tz,
                            EventCategory.name.label('category')).outerjoin(
        CaseEventCategory, CaseEventCategory.event_id == CasesEvent.event_id
    ).outerjoin(EventCategory, EventCategory.id == CaseEventCategory.category_id).filter(
        CasesEvent.case_id == case_id, CasesEvent.event_id.in_(ids)).all()
    return {r.event_id: (r.event_title, r.event_date, r.event_tz, r.category) for r in rows}


def search_events(case_id, event_id, words, limit):
    """Rows of (event_id, event_title, event_date, event_tz, category) of the case's timeline events, newest first, at
    most `limit`: the event `event_id` when given, else those whose title holds every one of `words` (ignoring case;
    every event when there is none)."""
    q = db.session.query(CasesEvent.event_id, CasesEvent.event_title, CasesEvent.event_date, CasesEvent.event_tz,
                         EventCategory.name.label('category')).outerjoin(
        CaseEventCategory, CaseEventCategory.event_id == CasesEvent.event_id
    ).outerjoin(EventCategory, EventCategory.id == CaseEventCategory.category_id).filter(CasesEvent.case_id == case_id)
    if event_id is not None:
        q = q.filter(CasesEvent.event_id == event_id)
    for w in words:
        q = q.filter(CasesEvent.event_title.ilike(
            '%' + w.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%', escape='\\'))
    return q.order_by(CasesEvent.event_date.desc().nullslast(), CasesEvent.event_id.desc()).limit(limit).all()


# ---------------------------------------------------------------- the objects

def graph_assets(case_id):
    """Rows of (asset_id, asset_name, asset_description, asset_ip, asset_domain, asset_tags,
    asset_compromise_status_id, asset_type_id, type_name, icon_compromised, icon_not_compromised,
    analysis_status, date_added) for every asset of the case."""
    return db.session.query(
        CaseAssets.asset_id, CaseAssets.asset_name, CaseAssets.asset_description, CaseAssets.asset_ip,
        CaseAssets.asset_domain, CaseAssets.asset_tags, CaseAssets.asset_compromise_status_id,
        CaseAssets.asset_type_id, AssetsType.asset_name.label('type_name'),
        AssetsType.asset_icon_compromised.label('icon_compromised'),
        AssetsType.asset_icon_not_compromised.label('icon_not_compromised'),
        AnalysisStatus.name.label('analysis_status'), CaseAssets.date_added,
    ).outerjoin(AssetsType, AssetsType.asset_id == CaseAssets.asset_type_id
                ).outerjoin(AnalysisStatus, AnalysisStatus.id == CaseAssets.analysis_status_id
                            ).filter(CaseAssets.case_id == case_id).order_by(CaseAssets.asset_id).all()


def graph_iocs(case_id):
    """Rows of (ioc_id, ioc_value, ioc_description, ioc_tags, ioc_type_id, type_name, ioc_tlp_id, tlp_name) for every
    IOC of the case."""
    return db.session.query(
        Ioc.ioc_id, Ioc.ioc_value, Ioc.ioc_description, Ioc.ioc_tags, Ioc.ioc_type_id,
        IocType.type_name, Ioc.ioc_tlp_id, Tlp.tlp_name,
    ).outerjoin(IocType, IocType.type_id == Ioc.ioc_type_id
                ).outerjoin(Tlp, Tlp.tlp_id == Ioc.ioc_tlp_id
                            ).filter(Ioc.case_id == case_id).order_by(Ioc.ioc_id).all()


def registry_criticality(case_id):
    """{asset_id: criticality} from the customer-asset registry entry of each case asset (same customer, name
    ignoring case and surrounding spaces, same type); an asset with no entry or no criticality is left out."""
    rows = db.session.query(CaseAssets.asset_id, CustomerAsset.criticality).join(
        Cases, Cases.case_id == CaseAssets.case_id
    ).join(CustomerAsset, and_(
        CustomerAsset.customer_id == Cases.client_id,
        CustomerAsset.asset_name_norm == func.lower(func.trim(CaseAssets.asset_name)),
        CustomerAsset.asset_type_id == CaseAssets.asset_type_id,
    )).filter(CaseAssets.case_id == case_id, CustomerAsset.criticality.isnot(None)).all()
    return {r.asset_id: r.criticality for r in rows}


# ---------------------------------------------------------------- relations

def stored_relations(case_id):
    """Every stored relation of the case with its type's name: ORM rows (their type loaded)."""
    return CaseGraphRelation.query.filter(CaseGraphRelation.case_id == case_id).order_by(CaseGraphRelation.id).all()


def ioc_asset_links(case_id):
    """Rows of (ioc_id, asset_id): the IOC <-> asset links of the case (both ends in it)."""
    return db.session.query(IocAssetLink.ioc_id, IocAssetLink.asset_id).join(
        Ioc, Ioc.ioc_id == IocAssetLink.ioc_id
    ).join(CaseAssets, CaseAssets.asset_id == IocAssetLink.asset_id).filter(
        CaseAssets.case_id == case_id, Ioc.case_id == case_id
    ).distinct().all()


def event_objects(case_id):
    """Rows of (event_id, event_title, event_date, event_tz, kind, ref_id) for every timeline event of the case
    shown on the graph (`event_in_graph`), one per asset or IOC it names."""
    assets = db.session.query(
        CasesEvent.event_id, CasesEvent.event_title, CasesEvent.event_date, CasesEvent.event_tz,
        CaseEventsAssets.asset_id.label('ref_id'),
    ).join(CaseEventsAssets, CaseEventsAssets.event_id == CasesEvent.event_id
           ).join(CaseAssets, CaseAssets.asset_id == CaseEventsAssets.asset_id
                  ).filter(CasesEvent.case_id == case_id, CasesEvent.event_in_graph.is_(True),
                           CaseAssets.case_id == case_id).all()
    iocs = db.session.query(
        CasesEvent.event_id, CasesEvent.event_title, CasesEvent.event_date, CasesEvent.event_tz,
        CaseEventsIoc.ioc_id.label('ref_id'),
    ).join(CaseEventsIoc, CaseEventsIoc.event_id == CasesEvent.event_id
           ).join(Ioc, Ioc.ioc_id == CaseEventsIoc.ioc_id
                  ).filter(CasesEvent.case_id == case_id, CasesEvent.event_in_graph.is_(True),
                           Ioc.case_id == case_id).all()
    out = [(r.event_id, r.event_title, r.event_date, r.event_tz, 'asset', r.ref_id) for r in assets]
    out += [(r.event_id, r.event_title, r.event_date, r.event_tz, 'ioc', r.ref_id) for r in iocs]
    out.sort(key=lambda r: (r[0], r[4], r[5]))
    return out


# ---------------------------------------------------------------- data layers

def evidence_links(case_id):
    """Rows of (evidence_id, filename, asset_id) of the case."""
    return db.session.query(CaseReceivedFile.id, CaseReceivedFile.filename, EvidenceAssetLink.asset_id).join(
        EvidenceAssetLink, EvidenceAssetLink.evidence_id == CaseReceivedFile.id
    ).join(CaseAssets, CaseAssets.asset_id == EvidenceAssetLink.asset_id).filter(
        CaseReceivedFile.case_id == case_id, CaseAssets.case_id == case_id
    ).order_by(CaseReceivedFile.id, EvidenceAssetLink.asset_id).all()


def note_links(case_id):
    """Rows of (note_id, note_title, ioc_id) of the case."""
    return db.session.query(Notes.note_id, Notes.note_title, IocNoteLink.ioc_id).join(
        IocNoteLink, IocNoteLink.note_id == Notes.note_id
    ).join(Ioc, Ioc.ioc_id == IocNoteLink.ioc_id).filter(
        Notes.note_case_id == case_id, Ioc.case_id == case_id
    ).order_by(Notes.note_id, IocNoteLink.ioc_id).distinct().all()


def alert_objects(case_id):
    """The alerts attached to the case and the case objects each one carries: rows of (alert_id, alert_title,
    severity_name, alert_source_event_time, alert_customer_id, kind, ref_id). An alert carries a case object when it holds that very
    row, or one with the same type and value (an IOC) / the same type and name ignoring case (an asset)."""
    alerts = db.session.query(Alert.alert_id, Alert.alert_title, Severity.severity_name,
                              Alert.alert_source_event_time, Alert.alert_customer_id).join(
        AlertCaseAssociation, AlertCaseAssociation.alert_id == Alert.alert_id
    ).outerjoin(Severity, Severity.severity_id == Alert.alert_severity_id).filter(
        AlertCaseAssociation.case_id == case_id).all()
    if not alerts:
        return []
    meta = {a.alert_id: a for a in alerts}
    ids = list(meta)

    a_ioc = db.aliased(Ioc, name='a_ioc')
    c_ioc = db.aliased(Ioc, name='c_ioc')
    iocs = db.session.query(alert_iocs_association.c.alert_id, c_ioc.ioc_id).join(
        a_ioc, a_ioc.ioc_id == alert_iocs_association.c.ioc_id
    ).join(c_ioc, or_(c_ioc.ioc_id == a_ioc.ioc_id, and_(
        c_ioc.ioc_type_id == a_ioc.ioc_type_id, func.lower(c_ioc.ioc_value) == func.lower(a_ioc.ioc_value)))
    ).filter(alert_iocs_association.c.alert_id.in_(ids), c_ioc.case_id == case_id).distinct().all()

    a_asset = db.aliased(CaseAssets, name='a_asset')
    c_asset = db.aliased(CaseAssets, name='c_asset')
    assets = db.session.query(alert_assets_association.c.alert_id, c_asset.asset_id).join(
        a_asset, a_asset.asset_id == alert_assets_association.c.asset_id
    ).join(c_asset, or_(c_asset.asset_id == a_asset.asset_id, and_(
        c_asset.asset_type_id == a_asset.asset_type_id,
        func.lower(func.trim(c_asset.asset_name)) == func.lower(func.trim(a_asset.asset_name))))
    ).filter(alert_assets_association.c.alert_id.in_(ids), c_asset.case_id == case_id).distinct().all()

    out = []
    for kind, rows in (('asset', assets), ('ioc', iocs)):
        for alert_id, ref_id in rows:
            m = meta[alert_id]
            out.append((alert_id, m.alert_title, m.severity_name, m.alert_source_event_time, m.alert_customer_id,
                        kind, ref_id))
    out.sort(key=lambda r: (r[0], r[5], r[6]))
    return out


def other_case_iocs(case_id, ioc_ids, viewer_case_ids):
    """Rows of (ioc_id, other_case_id, case_name, client_name): another case the viewer may open holds an IOC of the
    same type and value. `viewer_case_ids` = the cases the viewer may open (an empty list: nothing)."""
    if not ioc_ids or not viewer_case_ids:
        return []
    src = db.aliased(Ioc, name='src')
    tgt = db.aliased(Ioc, name='tgt')
    return db.session.query(src.ioc_id, Cases.case_id, Cases.name, Client.name).select_from(src).join(
        tgt, and_(tgt.ioc_value == src.ioc_value, tgt.ioc_type_id == src.ioc_type_id, tgt.ioc_id != src.ioc_id)
    ).join(Cases, Cases.case_id == tgt.case_id).join(Client, Client.client_id == Cases.client_id).filter(
        src.ioc_id.in_(sorted(ioc_ids)), src.case_id == case_id, Cases.case_id != case_id,
        Cases.case_id.in_(sorted(viewer_case_ids))
    ).distinct().order_by(src.ioc_id, Cases.case_id).all()


def other_case_assets(case_id, viewer_case_ids):
    """Rows of (asset_id, other_case_id, case_name, client_name): another case the viewer may open holds an asset of
    the same type and name (ignoring case and surrounding spaces)."""
    if not viewer_case_ids:
        return []
    src = db.aliased(CaseAssets, name='src')
    tgt = db.aliased(CaseAssets, name='tgt')
    return db.session.query(src.asset_id, Cases.case_id, Cases.name, Client.name).select_from(src).join(
        tgt, and_(tgt.asset_type_id == src.asset_type_id,
                  func.lower(func.trim(tgt.asset_name)) == func.lower(func.trim(src.asset_name)),
                  tgt.asset_id != src.asset_id)
    ).join(Cases, Cases.case_id == tgt.case_id).join(Client, Client.client_id == Cases.client_id).filter(
        src.case_id == case_id, Cases.case_id != case_id, Cases.case_id.in_(sorted(viewer_case_ids))
    ).distinct().order_by(src.asset_id, Cases.case_id).all()


def relation_type_names():
    return {t.id: t.name for t in GraphRelationType.query.all()}
