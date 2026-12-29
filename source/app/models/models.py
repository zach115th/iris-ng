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
import datetime
# IMPORTS ------------------------------------------------
import enum
import uuid

from sqlalchemy import BigInteger, UniqueConstraint, Table, CheckConstraint
from sqlalchemy import Index
from sqlalchemy import Boolean
from sqlalchemy import Column
from sqlalchemy import Date
from sqlalchemy import DateTime
from sqlalchemy import Float
from sqlalchemy import ForeignKey
from sqlalchemy import Integer
from sqlalchemy import LargeBinary
from sqlalchemy import Sequence
from sqlalchemy import String
from sqlalchemy import TIMESTAMP
from sqlalchemy import Text
from sqlalchemy import create_engine
from sqlalchemy import text
from sqlalchemy.dialects.postgresql import JSON, JSONB
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import declared_attr
from sqlalchemy.orm import relationship
from sqlalchemy.orm import sessionmaker
from sqlalchemy.sql import func

from app.configuration import PG_CONNECT_ARGS

from app import app
from app import db
from app.models import webhook_vocab

Base = declarative_base()
metadata = Base.metadata


class CaseStatus(enum.Enum):
    unknown = 0x0
    false_positive = 0x1
    true_positive_with_impact = 0x2
    not_applicable = 0x3
    true_positive_without_impact = 0x4
    legitimate = 0x5


class ReviewStatusList:
    no_review_required = "No review required"
    not_reviewed = "Not reviewed"
    pending_review = "Pending review"
    review_in_progress = "Review in progress"
    reviewed = "Reviewed"


class CompromiseStatus(enum.Enum):
    to_be_determined = 0x0
    compromised = 0x1
    not_compromised = 0x2
    unknown = 0x3

    @classmethod
    def has_value(cls, value):
        return value in cls._value2member_map_


def create_safe(session, model, **kwargs):
    instance = session.query(model).filter_by(**kwargs).first()
    if instance:
        return False
    else:
        instance = model(**kwargs)
        session.add(instance)
        session.commit()
        return True


def create_safe_limited(session, model, keywords_list, **kwargs):
    kwdup = kwargs.keys()
    for kw in list(kwdup):
        if kw not in keywords_list:
            kwargs.pop(kw)

    instance = session.query(model).filter_by(**kwargs).first()
    if instance:
        return False
    else:
        instance = model(**kwargs)
        session.add(instance)
        session.commit()
        return True


def get_by_value_or_create(session, model, fieldname, **kwargs):
    select_value = {fieldname: kwargs.get(fieldname)}
    instance = session.query(model).filter_by(**select_value).first()
    if instance:
        return instance
    else:
        instance = model(**kwargs)
        session.add(instance)
        session.commit()
        return instance


def get_or_create(session, model, **kwargs):
    instance = session.query(model).filter_by(**kwargs).first()
    if instance:
        return instance
    else:
        instance = model(**kwargs)
        session.add(instance)
        session.commit()
        return instance


class Client(db.Model):
    __tablename__ = 'client'

    client_id = Column(BigInteger, primary_key=True)
    client_uuid = Column(UUID(as_uuid=True), server_default=text("gen_random_uuid()"), nullable=False)
    name = Column(Text, unique=True)
    description = Column(Text)
    sla = Column(Text)
    creation_date = Column(DateTime, server_default=func.now(), nullable=True)
    created_by = Column(ForeignKey('user.id'), nullable=True)
    last_update_date = Column(DateTime, server_default=func.now(), nullable=True)

    # iris-next: comma-separated DHS CIIP sector slugs (e.g. "financial-services,it").
    # New cases for this customer inherit these as case tags when the create
    # payload doesn't already include a sector tag. See app/business/cases.py.
    dhs_sectors = Column(Text, nullable=True)

    custom_attributes = Column(JSON)


class AssetsType(db.Model):
    __tablename__ = 'assets_type'

    asset_id = Column(Integer, primary_key=True)
    asset_name = Column(String(155))
    asset_description = Column(String(255))
    asset_icon_not_compromised = Column(String(255))
    asset_icon_compromised = Column(String(255))


alert_assets_association = Table(
    'alert_assets_association',
    db.Model.metadata,
    Column('alert_id', ForeignKey('alerts.alert_id'), primary_key=True),
    Column('asset_id', ForeignKey('case_assets.asset_id'), primary_key=True)
)

alert_iocs_association = Table(
    'alert_iocs_association',
    db.Model.metadata,
    Column('alert_id', ForeignKey('alerts.alert_id'), primary_key=True),
    Column('ioc_id', ForeignKey('ioc.ioc_id'), primary_key=True)
)


class CaseAssets(db.Model):
    __tablename__ = 'case_assets'

    asset_id = Column(BigInteger, primary_key=True)
    asset_uuid = Column(UUID(as_uuid=True), server_default=text("gen_random_uuid()"), nullable=False)
    asset_name = Column(Text)
    asset_description = Column(Text)
    asset_domain = Column(Text)
    asset_ip = Column(Text)
    asset_info = Column(Text)
    asset_compromise_status_id = Column(Integer, nullable=True)
    asset_type_id = Column(ForeignKey('assets_type.asset_id'))
    asset_tags = Column(Text)
    case_id = Column(ForeignKey('cases.case_id'))
    date_added = Column(DateTime)
    date_update = Column(DateTime)
    user_id = Column(ForeignKey('user.id'))
    analysis_status_id = Column(ForeignKey('analysis_status.id'))
    custom_attributes = Column(JSON)
    asset_enrichment = Column(JSONB)
    modification_history = Column(JSON)

    case = relationship('Cases')
    user = relationship('User')
    asset_type = relationship('AssetsType')
    analysis_status = relationship('AnalysisStatus')

    alerts = relationship('Alert', secondary=alert_assets_association, back_populates='assets')
    iocs = relationship('IocAssetLink', back_populates='asset')
    evidences = relationship('EvidenceAssetLink', back_populates='asset', cascade='all, delete-orphan')


class AnalysisStatus(db.Model):
    __tablename__ = 'analysis_status'

    id = Column(Integer, primary_key=True)
    name = Column(Text)


class CaseClassification(db.Model):
    __tablename__ = 'case_classification'

    id = Column(Integer, primary_key=True)
    name = Column(Text)
    name_expanded = Column(Text)
    description = Column(Text)
    creation_date = Column(DateTime, server_default=func.now(), nullable=True)
    created_by_id = Column(ForeignKey('user.id'), nullable=True)

    created_by = relationship('User')


class SectorCatalog(db.Model):
    """iris-ng: admin-editable sector catalog (Case Objects > Sectors).

    Replaces the hardcoded sector picker options + the recognition dicts in
    business/cases.py and business/dashboard_metrics.py. `slug` is the stable
    key — Client.dhs_sectors stores bare slugs, so it must never change once
    customers reference it. `tag` is the full MISP machine-tag the picker
    emits (e.g. dhs-ciip-sectors:DHS-critical-sectors="water" or
    threatmatch:sector="Education"). `enabled` gates the PICKERS only —
    recognition (soft-enforcement + metrics) derives from ALL rows so
    disabling a sector never orphans historical tags; deleting a row in a
    namespace the legacy constants don't cover does.
    """
    __tablename__ = 'sector_catalog'

    id = Column(Integer, primary_key=True)
    slug = Column(Text, nullable=False)
    name = Column(Text, nullable=False)
    tag = Column(Text, nullable=False)
    enabled = Column(Boolean, nullable=False, server_default=text('true'))
    creation_date = Column(DateTime, server_default=func.now(), nullable=True)

    __table_args__ = (
        UniqueConstraint('slug', name='uq_sector_catalog_slug'),
    )


class EvidenceTypes(db.Model):
    __tablename__ = 'evidence_type'

    id = Column(Integer, primary_key=True)
    name = Column(Text)
    description = Column(Text)
    creation_date = Column(DateTime, server_default=func.now(), nullable=True)
    created_by_id = Column(ForeignKey('user.id'), nullable=True)

    created_by = relationship('User')


class CaseTemplate(db.Model):
    __tablename__ = 'case_template'

    # Metadata
    id = Column(Integer, primary_key=True)
    created_by_user_id = Column(Integer, db.ForeignKey('user.id'))
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, onupdate=func.now())
    # Data
    name = Column(String, nullable=False)
    display_name = Column(String, nullable=True)
    description = Column(Text, nullable=True)
    author = Column(String, nullable=True)
    title_prefix = Column(String, nullable=True)
    summary = Column(String, nullable=True)
    tags = Column(JSON, nullable=True)
    tasks = Column(JSON, nullable=True)
    note_directories = Column(JSON, nullable=True)
    classification = Column(String, nullable=True)

    created_by_user = relationship('User')

    def __init__(self, **kwargs):
        super().__init__(**kwargs)

    def update_from_dict(self, data: dict):
        for field, value in data.items():
            setattr(self, field, value)


class Contact(db.Model):
    __tablename__ = 'contact'

    id = Column(BigInteger, primary_key=True)
    contact_uuid = Column(UUID(as_uuid=True), server_default=text("gen_random_uuid()"), nullable=False)
    contact_name = Column(Text)
    contact_email = Column(Text)
    contact_role = Column(Text)
    contact_note = Column(Text)
    contact_work_phone = Column(Text)
    contact_mobile_phone = Column(Text)
    custom_attributes = Column(JSON)
    client_id = Column(ForeignKey('client.client_id'))

    client = relationship('Client')


class CaseEventsAssets(db.Model):
    __tablename__ = 'case_events_assets'

    id = Column(BigInteger, primary_key=True)
    event_id = Column(ForeignKey('cases_events.event_id'))
    asset_id = Column(ForeignKey('case_assets.asset_id'))
    case_id = Column(ForeignKey('cases.case_id'))

    event = relationship('CasesEvent')
    asset = relationship('CaseAssets')
    case = relationship('Cases')


class CaseEventsIoc(db.Model):
    __tablename__ = 'case_events_ioc'

    id = Column(BigInteger, primary_key=True)
    event_id = Column(ForeignKey('cases_events.event_id'))
    ioc_id = Column(ForeignKey('ioc.ioc_id'))
    case_id = Column(ForeignKey('cases.case_id'))

    event = relationship('CasesEvent')
    ioc = relationship('Ioc')
    case = relationship('Cases')


class ObjectState(db.Model):
    __tablename__ = 'object_state'

    object_id = Column(BigInteger, primary_key=True)
    object_case_id = Column(ForeignKey('cases.case_id'))
    object_updated_by_id = db.Column(db.Integer(), db.ForeignKey('user.id'))
    object_name = Column(Text)
    object_state = Column(BigInteger)
    object_last_update = Column(TIMESTAMP)

    case = relationship('Cases')
    updated_by = relationship('User')


class EventCategory(db.Model):
    __tablename__ = 'event_category'

    id = Column(Integer, primary_key=True)
    name = Column(Text)


class CaseEventCategory(db.Model):
    __tablename__ = 'case_events_category'

    id = Column(Integer, primary_key=True)
    event_id = Column(ForeignKey('cases_events.event_id'), unique=True)
    category_id = Column(ForeignKey('event_category.id'))

    event = relationship('CasesEvent', cascade="delete")
    category = relationship('EventCategory')


class CaseGraphAssets(db.Model):
    __tablename__ = 'case_graph_assets'

    id = Column(Integer, primary_key=True)
    case_id = Column(ForeignKey('cases.case_id'))
    asset_id = Column(Integer)
    asset_type_id = Column(ForeignKey('assets_type.asset_id'))

    case = relationship('Cases')
    asset_type = relationship('AssetsType')


class CaseGraphLinks(db.Model):
    __tablename__ = 'case_graph_links'

    id = Column(Integer, primary_key=True)
    case_id = Column(ForeignKey('cases.case_id'))
    source_id = Column(ForeignKey('case_graph_assets.id'))
    dest_id = Column(ForeignKey('case_graph_assets.id'))

    case = relationship('Cases')


class Languages(db.Model):
    __tablename__ = 'languages'

    id = db.Column(db.Integer(), primary_key=True)
    name = db.Column(db.String(), unique=True)
    code = db.Column(db.String(), unique=True)


class ReportType(db.Model):
    __tablename__ = 'report_type'

    id = db.Column(db.Integer(), primary_key=True)
    name = db.Column(db.Text(), unique=True)


class CaseTemplateReport(db.Model):
    __tablename__ = 'case_template_report'

    id = db.Column(db.Integer(), primary_key=True)
    name = db.Column(db.String())
    description = db.Column(db.String())
    internal_reference = db.Column(db.String(), unique=True)
    naming_format = db.Column(db.String())
    created_by_user_id = db.Column(db.Integer(), db.ForeignKey('user.id'))
    date_created = db.Column(DateTime)
    language_id = db.Column(db.Integer(), db.ForeignKey('languages.id'))
    report_type_id = db.Column(db.Integer(), db.ForeignKey('report_type.id'))

    report_type = relationship('ReportType')
    language = relationship('Languages')
    created_by_user = relationship('User')


class Tlp(db.Model):
    __tablename__ = 'tlp'

    tlp_id = Column(Integer, primary_key=True)
    tlp_name = Column(Text)
    tlp_bscolor = Column(Text)


class Ioc(db.Model):
    __tablename__ = 'ioc'

    ioc_id = Column(BigInteger, primary_key=True)
    ioc_uuid = Column(UUID(as_uuid=True), server_default=text("gen_random_uuid()"), nullable=False)
    ioc_value = Column(Text)
    ioc_type_id = Column(ForeignKey('ioc_type.type_id'))
    ioc_description = Column(Text)
    ioc_tags = Column(String(512))
    user_id = Column(ForeignKey('user.id'))
    ioc_misp = Column(Text)
    ioc_tlp_id = Column(ForeignKey('tlp.tlp_id'))
    custom_attributes = Column(JSON)
    ioc_enrichment = Column(JSONB)
    modification_history = Column(JSON)

    case_id = Column(ForeignKey('cases.case_id'), nullable=True)

    user = relationship('User')
    tlp = relationship('Tlp')
    ioc_type = relationship('IocType')
    case = relationship('Cases')
    assets = relationship('IocAssetLink', back_populates='ioc', cascade="delete")
    events = relationship('CaseEventsIoc', back_populates='ioc', cascade="delete")
    comments = relationship('IocComments', back_populates='ioc', cascade="all, delete")
    alerts = relationship('Alert', secondary=alert_iocs_association, back_populates='iocs')
    misp_attribute_link = relationship('MispAttributeLink', back_populates='ioc', uselist=False,
                                       cascade="all, delete-orphan")


class CustomAttribute(db.Model):
    __tablename__ = 'custom_attribute'

    attribute_id = Column(Integer, primary_key=True)
    attribute_display_name = Column(Text)
    attribute_description = Column(Text)
    attribute_for = Column(Text)
    attribute_content = Column(JSON)


class DataStorePath(db.Model):
    __tablename__ = 'data_store_path'

    path_id = Column(BigInteger, primary_key=True)
    path_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4)
    path_name = Column(Text, nullable=False)
    path_parent_id = Column(BigInteger)
    path_is_root = Column(Boolean)
    path_case_id = Column(ForeignKey('cases.case_id'), nullable=False)

    case = relationship('Cases')


class DataStoreFile(db.Model):
    __tablename__ = 'data_store_file'

    file_id = Column(BigInteger, primary_key=True)
    file_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"), nullable=False)
    file_original_name = Column(Text, nullable=False)
    file_local_name = Column(Text, nullable=False)
    file_description = Column(Text)
    file_date_added = Column(DateTime)
    file_tags = Column(Text)
    file_size = Column(BigInteger)
    file_is_ioc = Column(Boolean)
    file_is_evidence = Column(Boolean)
    file_password = Column(Text)
    file_parent_id = Column(ForeignKey('data_store_path.path_id'), nullable=False)
    file_sha256 = Column(Text)
    added_by_user_id = Column(ForeignKey('user.id'), nullable=False)
    modification_history = Column(JSON)
    file_case_id = Column(ForeignKey('cases.case_id'), nullable=False)

    case = relationship('Cases')
    user = relationship('User')
    data_parent = relationship('DataStorePath')


class IocType(db.Model):
    __tablename__ = 'ioc_type'

    type_id = Column(Integer, primary_key=True)
    type_name = Column(Text)
    type_description = Column(Text)
    type_taxonomy = Column(Text)
    type_validation_regex = Column(Text)
    type_validation_expect = Column(Text)


class MispEventLink(db.Model):
    __tablename__ = 'misp_event_link'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(ForeignKey('cases.case_id'), nullable=False, unique=True)
    misp_event_id = Column(BigInteger, nullable=False, unique=True)
    misp_event_uuid = Column(Text, nullable=True, unique=True)
    misp_org_id = Column(Integer, nullable=True)
    misp_distribution = Column(Integer, nullable=True)
    misp_sharing_group_id = Column(Integer, nullable=True)
    date_created = Column(DateTime, server_default=func.now(), nullable=False)
    last_synced_at = Column(DateTime, nullable=True)

    case = relationship('Cases')
    attributes = relationship('MispAttributeLink', back_populates='event_link',
                              cascade="all, delete-orphan")


class MispAttributeLink(db.Model):
    __tablename__ = 'misp_attribute_link'

    id = Column(BigInteger, primary_key=True)
    event_link_id = Column(ForeignKey('misp_event_link.id'), nullable=False)
    # One IRIS IOC has at most one MISP attribute — this direction IS unique.
    ioc_id = Column(ForeignKey('ioc.ioc_id'), nullable=False, unique=True)
    # The reverse direction is NOT unique, and used to be (dropped in
    # d1a7c93f5e64). MISP deduplicates attributes within an event by
    # (type, value, category), so it hands the SAME attribute id to two
    # different IRIS IOCs whenever they share a value+type in one case — or
    # when an IOC is deleted and recreated, since that mints a new ioc_id and
    # a new ioc_uuid while MISP still holds the original attribute. Marking
    # these unique encoded an invariant MISP does not honour, and the insert
    # died on a UniqueViolation instead of syncing.
    misp_attribute_id = Column(BigInteger, nullable=False, index=True)
    misp_attribute_uuid = Column(Text, nullable=True, index=True)
    date_created = Column(DateTime, server_default=func.now(), nullable=False)
    last_synced_at = Column(DateTime, nullable=True)

    event_link = relationship('MispEventLink', back_populates='attributes')
    ioc = relationship('Ioc', back_populates='misp_attribute_link')


class AiOverrideMixin:
    """Analyst manual override of AI output (iris-ng; extracted to a mixin in
    v2 Phase 2 — refactor only, no schema change to case_ai_artifact).

    `content` always keeps the ORIGINAL model output so "View AI original" /
    "Revert to AI" stay available; `edited_content` is the analyst's corrected
    text and, when non-NULL, is what every read surface displays
    (``display_content``). Regeneration is guarded at the endpoint layer —
    a new generation inserts a NEW row, so an unguarded regen would silently
    orphan the edit (HTTP 409 unless discard_edit=true, built via response(),
    never response_api_error).
    """

    @declared_attr
    def edited_content(cls):
        return Column(Text, nullable=True)

    @declared_attr
    def edited_by_id(cls):
        return Column(ForeignKey('user.id'), nullable=True)

    @declared_attr
    def edited_at(cls):
        return Column(DateTime, nullable=True)

    @declared_attr
    def edited_by(cls):
        return relationship('User', foreign_keys=[cls.edited_by_id])

    @property
    def display_content(self) -> str:
        """Text that should be shown to analysts — the edit when present."""
        return self.edited_content if self.edited_content else self.content

    @property
    def is_edited(self) -> bool:
        return self.edited_content is not None


class CaseAiArtifact(AiOverrideMixin, db.Model):
    """Cached AI output keyed by (case_id, kind, input_hash).

    `kind` discriminates feature (e.g. 'case_summary'). `input_hash` is the
    MD5 of the canonical input payload used to generate `content`; identical
    inputs short-circuit to the cached row instead of re-calling the model.
    Manual-override columns + display_content/is_edited come from
    AiOverrideMixin (same columns as before the v2 refactor).
    """
    __tablename__ = 'case_ai_artifact'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    kind = Column(String(64), nullable=False)
    prompt_id = Column(String(128), nullable=False)
    model = Column(String(128), nullable=False)
    input_hash = Column(String(64), nullable=False, index=True)
    content = Column(Text, nullable=False)
    confidence = Column(Float, nullable=True)
    generated_at = Column(DateTime, server_default=func.now(), nullable=False)

    case = relationship('Cases')


class CustomerAsset(db.Model):
    """iris-ng v2 (Phase 4): org-wide asset registry — one row per asset a
    customer is known to have, aggregated across every case and alert.

    Identity is UNIQUE(customer_id, asset_name_norm, asset_type_id) with
    asset_name_norm = lower(trim(name)) and **no domain stripping** — 'host'
    and 'host.corp.local' are different assets (this is the rule that lived
    as dead code in CaseAssetsSchema.is_unique_for_customer, now enforced).
    Display casing (asset_name) is first-seen.

    Sync (business/customer_assets.py) only ever advances last_seen and
    RAISES compromise status from NULL/to_be_determined/unknown — it never
    overwrites analyst-set curation fields (criticality/environment/owner/
    notes/compromise downgrades). created_by NULL = the system sync created
    the row.

    Sightings are computed LIVE from case_assets/alert links — deliberately
    not denormalized here.
    """
    __tablename__ = 'customer_asset'

    id = Column(BigInteger, primary_key=True)
    customer_id = Column(BigInteger, ForeignKey('client.client_id', ondelete='CASCADE'),
                         nullable=False, index=True)
    asset_name = Column(Text, nullable=False)
    asset_name_norm = Column(Text, nullable=False)
    asset_type_id = Column(Integer, ForeignKey('assets_type.asset_id'), nullable=False)
    criticality = Column(String(16), nullable=True)
    environment = Column(Text, nullable=True)
    owner = Column(Text, nullable=True)
    # Reuses the CompromiseStatus enum values (0 tbd / 1 compromised /
    # 2 not_compromised / 3 unknown); NULL = never assessed.
    compromise_status = Column(Integer, nullable=True)
    compromise_since = Column(DateTime, nullable=True)
    notes = Column(Text, nullable=True)
    first_seen = Column(DateTime, nullable=False, server_default=text('now()'))
    last_seen = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)

    customer = relationship('Client')
    asset_type = relationship('AssetsType')
    creator = relationship('User')

    __table_args__ = (
        UniqueConstraint('customer_id', 'asset_name_norm', 'asset_type_id',
                         name='uq_customer_asset_identity'),
        CheckConstraint("criticality IN ('low', 'medium', 'high', 'critical')",
                        name='ck_customer_asset_criticality'),
    )


class CustomerAssetChange(db.Model):
    """iris-ng v2 (Phase 4): dedicated audit rows for registry changes —
    chosen over a JSON modification_history blob because org-level audit
    needs cross-asset queries ("what changed criticality this month").
    changed_by NULL = the system sync (e.g. a compromise-status raise)."""
    __tablename__ = 'customer_asset_change'

    id = Column(BigInteger, primary_key=True)
    customer_asset_id = Column(BigInteger,
                               ForeignKey('customer_asset.id', ondelete='CASCADE'),
                               nullable=False, index=True)
    field = Column(String(64), nullable=False)
    old_value = Column(Text, nullable=True)
    new_value = Column(Text, nullable=True)
    changed_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    changed_at = Column(DateTime, nullable=False, server_default=text('now()'))

    changed_by_user = relationship('User')


class AiArtifact(AiOverrideMixin, db.Model):
    """iris-ng v2 (Phase 2): generic AI cache for NON-case anchors — the same
    (kind, input_hash, content, override) contract as CaseAiArtifact, keyed by
    (anchor_type, anchor_id) instead of a case. Retires the anchor-case hacks
    (cluster narratives cached on min(case_ids)).

    anchor_id carries NO foreign key on purpose (polymorphic across anchor
    tables); orphaned rows are harmless cache and read paths always take the
    newest row for their anchor. CHECK on anchor_type lives here on
    __table_args__ (create_all-before-alembic fork rule); extending it for a
    new anchor type is a deliberate migration.

    NEVER persist a failed AI call as an artifact (project rule): raise, let
    the endpoint return a transient error — only parsed, expected-shape
    output is cached.
    """
    __tablename__ = 'ai_artifact'

    id = Column(BigInteger, primary_key=True)
    anchor_type = Column(String(32), nullable=False)
    anchor_id = Column(BigInteger, nullable=False)
    kind = Column(String(64), nullable=False)
    prompt_id = Column(String(128), nullable=False)
    model = Column(String(128), nullable=False)
    input_hash = Column(String(64), nullable=False)
    content = Column(Text, nullable=False)
    confidence = Column(Float, nullable=True)
    generated_at = Column(DateTime, server_default=func.now(), nullable=False)

    __table_args__ = (
        CheckConstraint("anchor_type IN ('alert_cluster', 'war_room')",
                        name='ck_ai_artifact_anchor_type'),
        Index('idx_ai_artifact_anchor', 'anchor_type', 'anchor_id', 'kind'),
    )


class MispClusterLink(db.Model):
    """Record of a correlation cluster published to MISP as a campaign event.

    One row per cluster. `cluster_id` is the MD5[:8] of the cluster's sorted
    case ids, so it is stable for a given set of cases — a UNIQUE constraint on
    it is what stops a second "Push to MISP" click from creating a duplicate
    event. Re-publishing is possible but must be explicit.

    UNIQUE lives on __table_args__ (not only in the migration) because IRIS runs
    db.create_all() from the ORM models BEFORE alembic; a constraint declared
    only in the migration would be skipped on a fresh install.
    """
    __tablename__ = 'misp_cluster_link'
    __table_args__ = (
        UniqueConstraint('cluster_id', name='uq_misp_cluster_link_cluster_id'),
    )

    id = Column(BigInteger, primary_key=True)
    cluster_id = Column(String(64), nullable=False, index=True)
    misp_event_id = Column(Integer, nullable=False)
    misp_event_uuid = Column(String(80), nullable=True)
    case_ids = Column(Text, nullable=True)          # comma-separated, as pushed
    pushed_at = Column(DateTime, server_default=func.now(), nullable=False)
    pushed_by_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    pushed_by = relationship('User', foreign_keys=[pushed_by_id])


class AiJob(db.Model):
    """Async AI job — one row per enqueued AI request (docs/19 §5b.3).

    The synchronous AI endpoints (case summary, chat, …) block a gunicorn
    worker for the full model latency (120-180s on gpt-oss-20b for a large
    case), which doesn't scale past a single analyst and brushes the worker
    timeout. This table backs the async pattern: the POST enqueues a celery
    task on the dedicated `ai_queue` (worker_concurrency=1 → bounds GPU load),
    returns 202 + task_id, and the client polls GET /api/v2/ai/jobs/<task_id>.

    Two result shapes are supported:
      - artifact-returning features (summary) set `artifact_id`; the client
        fetches the cached CaseAiArtifact.
      - dict-returning features (chat — not persisted as an artifact) set
        `result_json`; the client reads the payload straight off the job.
    """
    __tablename__ = 'ai_job'

    id = Column(BigInteger, primary_key=True)
    task_id = Column(String(36), unique=True, nullable=False, index=True)  # celery uuid
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=True, index=True)
    user_id = Column(ForeignKey('user.id'), nullable=False)
    feature = Column(String(64), nullable=False)        # 'case_summary' | 'chat' | …
    params = Column(Text, nullable=True)                # JSON-encoded call args (force, question, history, variant)
    priority = Column(Integer, nullable=False, default=5)  # 1=high … 9=low (celery priority)
    state = Column(String(16), nullable=False, default='queued', index=True)  # queued|running|done|error|cancelled
    submitted_at = Column(DateTime, server_default=func.now(), nullable=False)
    started_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)
    artifact_id = Column(ForeignKey('case_ai_artifact.id', ondelete='SET NULL'), nullable=True)
    result_json = Column(Text, nullable=True)           # for features that return a dict, not an artifact
    error_message = Column(Text, nullable=True)

    artifact = relationship('CaseAiArtifact')


class CaseSummaryRun(db.Model):
    """One pass of the verified executive-summary pipeline (iris-ng, 2026-10-09).

    The final markdown still lives in `case_ai_artifact` (kind `case_summary`)
    so every reader of the summary text is untouched; this row hangs the
    writer's structured claims, the deterministic check results, the verifier
    verdicts and the analyst's answers off that artifact. `pass_kind`:
      draft   - pass 1, the writer's first claims
      revise  - the one automatic revise pass (parent = pass 1)
      answers - a pass built from the analyst's answers to the review
                questions (parent = the run that asked them); as many as
                the analyst wants, each one started by hand
    `verifier_status`:
      verified             - both verifier passes ran to a contract reply
      skipped              - sparse case, nothing to verify
      verifier_failed      - the verifier backend errored or broke the contract
      verifier_unavailable - no backend for the verifier role
      disabled             - the verifier is switched off (Settings > AI); the
                             deterministic checks still ran
      carried              - an answers pass; the verdicts of the parent stand
    The summary status (draft while a question is unanswered, verified
    otherwise) is DERIVED from the flags (business/summary_verification.py).
    """
    __tablename__ = 'case_summary_run'
    __table_args__ = (
        CheckConstraint("pass_no >= 1", name='ck_case_summary_run_pass_no'),
        CheckConstraint("pass_kind IN ('draft', 'revise', 'answers')", name='ck_case_summary_run_pass_kind'),
        CheckConstraint(
            "verifier_status IN ('verified', 'skipped', 'verifier_failed', 'verifier_unavailable', 'disabled', 'carried')",
            name='ck_case_summary_run_verifier_status'),
        Index('ix_case_summary_run_case_hash', 'case_id', 'input_hash'),
    )

    id = Column(BigInteger, primary_key=True)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False)
    artifact_id = Column(ForeignKey('case_ai_artifact.id', ondelete='CASCADE'), nullable=False, unique=True)
    pass_no = Column(Integer, nullable=False, default=1)
    pass_kind = Column(String(16), nullable=False, default='draft', server_default=text("'draft'"))
    parent_run_id = Column(ForeignKey('case_summary_run.id', ondelete='SET NULL'), nullable=True)
    input_hash = Column(String(64), nullable=False)
    pipeline_version = Column(String(32), nullable=False)
    claims_json = Column(Text, nullable=False)          # the validated claims, as rendered
    writer_meta_json = Column(Text, nullable=True)      # status, counts, classification, coercions
    checks_json = Column(Text, nullable=True)           # CHECKS_VERSION + the raw deterministic flags
    verifier_status = Column(String(24), nullable=False, default='skipped')
    verifier_json = Column(Text, nullable=True)         # raw verdicts per claim + the document pass
    answers_json = Column(Text, nullable=True)          # answers pass: what was applied, per flag
    created_at = Column(DateTime, server_default=func.now(), nullable=False)

    artifact = relationship('CaseAiArtifact')
    steps = relationship('CaseSummaryStep', back_populates='run', cascade='all, delete-orphan',
                         passive_deletes=True, order_by='CaseSummaryStep.id')
    flags = relationship('CaseSummaryFlag', back_populates='run', cascade='all, delete-orphan',
                         passive_deletes=True, order_by='CaseSummaryFlag.id')


class CaseSummaryStep(db.Model):
    """Audit trail of one pipeline step: which backend (provider, id, label,
    model) and prompt produced it, cached or called, when, with what outcome.
    `backend_id` is deliberately not a foreign key - the audit outlives a
    deleted backend. The five specialist rows point at their `case_summary:*`
    artifact (a cache hit records `cached=True` with the stored row's
    provenance); the checks row stores CHECKS_VERSION in `prompt_id`.
    """
    __tablename__ = 'case_summary_step'
    __table_args__ = (
        CheckConstraint(
            "step IN ('specialist:notes', 'specialist:timeline', 'specialist:iocs', 'specialist:assets', "
            "'specialist:evidence', 'writer', 'checks', 'verifier:claims', 'verifier:document', 'questions', 'apply')",
            name='ck_case_summary_step_step'),
        CheckConstraint("outcome IN ('ok', 'failed', 'skipped')", name='ck_case_summary_step_outcome'),
    )

    id = Column(BigInteger, primary_key=True)
    run_id = Column(ForeignKey('case_summary_run.id', ondelete='CASCADE'), nullable=False, index=True)
    step = Column(String(32), nullable=False)
    provider = Column(String(32), nullable=True)
    backend_id = Column(BigInteger, nullable=True)
    backend_label = Column(Text, nullable=True)
    model = Column(Text, nullable=True)
    prompt_id = Column(String(96), nullable=True)
    artifact_id = Column(ForeignKey('case_ai_artifact.id', ondelete='SET NULL'), nullable=True)
    cached = Column(Boolean, nullable=False, default=False)
    outcome = Column(String(16), nullable=False, default='ok')
    error = Column(Text, nullable=True)
    usage_json = Column(Text, nullable=True)
    started_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)

    run = relationship('CaseSummaryRun', back_populates='steps')
    artifact = relationship('CaseAiArtifact')


class CaseSummaryFlag(db.Model):
    """One problem found with a summary claim (or with the document when
    `claim_id` is NULL), asked to the analyst as a review QUESTION. `source`
    says who raised it: the deterministic checks, the LLM verifier, or the
    pipeline itself (verifier unavailable). `question` + `options_json` are
    built once per pass (an LLM call on the verifier role proposes concrete
    rewrites / tier changes / drops; the server appends "keep as written" and
    "other"); `answer_json` records the analyst's choice. Every flag is a
    question whatever its severity; a summary reads `draft` until all are
    answered, and an answers pass applies them.
    """
    __tablename__ = 'case_summary_flag'
    __table_args__ = (
        CheckConstraint("severity IN ('high', 'medium', 'low')", name='ck_case_summary_flag_severity'),
        CheckConstraint("source IN ('checks', 'verifier', 'pipeline')", name='ck_case_summary_flag_source'),
        CheckConstraint("status IN ('open', 'answered')", name='ck_case_summary_flag_status'),
        Index('ix_case_summary_flag_run_status_sev', 'run_id', 'status', 'severity'),
    )

    id = Column(BigInteger, primary_key=True)
    run_id = Column(ForeignKey('case_summary_run.id', ondelete='CASCADE'), nullable=False)
    claim_id = Column(String(16), nullable=True)
    code = Column(String(48), nullable=False)
    severity = Column(String(8), nullable=False)
    source = Column(String(16), nullable=False)
    message = Column(Text, nullable=False)
    detail_json = Column(Text, nullable=True)
    source_refs_json = Column(Text, nullable=True)      # [{"type": "note", "id": 12}, ...]
    question = Column(Text, nullable=True)              # the plain-language question to the analyst
    options_json = Column(Text, nullable=True)          # [{"id", "label", "action", "text"?, "tier"?, "claim_id"?}]
    status = Column(String(16), nullable=False, default='open')
    answer_json = Column(Text, nullable=True)           # {"option_id", "action", "text"?, "tier"?, "claim_id"?, "note"?}
    answered_by_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    answered_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now(), nullable=False)

    run = relationship('CaseSummaryRun', back_populates='flags')
    answered_by = relationship('User', foreign_keys=[answered_by_id])


class IocAssetLink(db.Model):
    __tablename__ = 'ioc_asset_link'

    ioc_asset_link_id = Column(Integer, primary_key=True)
    ioc_id = Column(ForeignKey('ioc.ioc_id'), nullable=False)
    asset_id = Column(ForeignKey('case_assets.asset_id'), nullable=False)

    ioc = relationship('Ioc', back_populates='assets')
    asset = relationship('CaseAssets', back_populates='iocs')


class EvidenceAssetLink(db.Model):
    """Many-to-many link between case evidence (CaseReceivedFile) and case assets.

    Mirrors the IocAssetLink pattern. Stored once per (asset, evidence) pair —
    UNIQUE prevents accidental dupes when set_evidence_links() races, and the
    cascade='all, delete-orphan' on `CaseAssets.evidences` keeps the table tidy
    when an asset is deleted. Evidence-side back_populates does the same on
    file deletion.
    """
    __tablename__ = 'evidence_asset_link'
    __table_args__ = (
        UniqueConstraint('asset_id', 'evidence_id', name='uq_evidence_asset_link_pair'),
    )

    id = Column(BigInteger, primary_key=True)
    asset_id = Column(ForeignKey('case_assets.asset_id', ondelete='CASCADE'), nullable=False, index=True)
    evidence_id = Column(ForeignKey('case_received_file.id', ondelete='CASCADE'), nullable=False, index=True)

    asset = relationship('CaseAssets', back_populates='evidences')
    evidence = relationship('CaseReceivedFile', back_populates='assets')


class CaseTaskLink(db.Model):
    """Jira-style directed task relationship within a single case.

    Two link types in v1:

        blocks       <->  is blocked by      (rendered as inverse of `blocks`)
        depends_on   <->  is depended on by  (rendered as inverse of `depends_on`)

    Each pair is stored once in the canonical "forward" direction
    (`from_task_id` -> `to_task_id`); inverse views (`is blocked by`,
    `is depended on by`) are computed at read time from the same row.
    Adding a third link type later (e.g. `relates_to`, `duplicates`)
    is a one-line change to the CHECK constraint plus a UI label add.

    Constraints (DB-enforced):
      - `UNIQUE(from_task_id, to_task_id, link_type)` — no duplicate links.
      - `CHECK(from_task_id <> to_task_id)` — no self-link.
      - `CHECK(link_type IN ('blocks', 'depends_on'))` — known types only.

    Cycle prevention is intentionally NOT enforced in DB or model — an
    analyst may legitimately want to flag a circular dependency to make
    it visible to reviewers. The UI surfaces a soft warning if a new
    link would close a cycle, but doesn't reject it.
    """
    __tablename__ = 'case_task_link'

    id = Column(BigInteger, primary_key=True)
    from_task_id = Column(ForeignKey('case_tasks.id', ondelete='CASCADE'), nullable=False, index=True)
    to_task_id = Column(ForeignKey('case_tasks.id', ondelete='CASCADE'), nullable=False, index=True)
    link_type = Column(String(32), nullable=False)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    created_at = Column(DateTime, server_default=func.now(), nullable=False)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    from_task = relationship('CaseTasks', foreign_keys=[from_task_id])
    to_task = relationship('CaseTasks', foreign_keys=[to_task_id])

    # CHECK constraints live here (not just in the Alembic migration)
    # because IRIS runs `db.create_all()` from the ORM models BEFORE
    # alembic migrations run; if the table is auto-created without these
    # checks, the matching `op.create_table` in the migration is skipped
    # by `_has_table` and the constraints never land. Defining them on
    # the model is the source-of-truth path; the migration's identical
    # CHECKs are a belt-and-braces no-op for fresh installs.
    __table_args__ = (
        UniqueConstraint('from_task_id', 'to_task_id', 'link_type', name='uq_case_task_link_triple'),
        CheckConstraint('from_task_id <> to_task_id', name='ck_case_task_link_no_self'),
        CheckConstraint("link_type IN ('blocks', 'depends_on')", name='ck_case_task_link_type'),
    )


class CaseTimeEntry(db.Model):
    """iris-next: analyst time tracking, logged in 15-minute increments.

    Captures only what cannot be derived from the case itself —
    (case, analyst, minutes, date, optional note/task). The two
    management-reporting dimensions that would otherwise be analyst
    overhead — **sector** and **incident type** — are NOT stored here;
    they are joined at report time through the case
    (`Client.dhs_sectors` / case tag, and `Cases.classification_id`).
    This keeps logging to ~2 clicks and means historical reports
    self-correct when a case is reclassified or its sector fixed.

    The four breakdowns management asked for:
      - by case     -> case_id
      - by person   -> user_id
      - by sector   -> case -> client.dhs_sectors (report-time join)
      - by incident -> case -> classification_id  (report-time join)

    `task_id` is optional — logging from a task gives free per-task
    rollups; case-level logging leaves it NULL.

    Edit/delete policy is enforced in the business layer, not here:
    an analyst may freely edit/delete their own entries while the case
    is OPEN (`cases.close_date IS NULL`); entries lock when the case
    closes and unlock again if it is reopened (reopen nulls close_date).

    Constraints (DB-enforced):
      - `CHECK(minutes > 0 AND minutes % 15 = 0)` — 15-min increments only.

    CHECK lives on `__table_args__` (not just the migration) because IRIS
    runs `db.create_all()` from the ORM models BEFORE alembic; a constraint
    defined only in the migration would be skipped by `_has_table` and never
    land. Same rule as CaseTaskLink above.
    """
    __tablename__ = 'case_time_entry'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    user_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True, index=True)
    task_id = Column(ForeignKey('case_tasks.id', ondelete='SET NULL'), nullable=True, index=True)
    minutes = Column(Integer, nullable=False)
    activity_date = Column(Date, nullable=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now(), nullable=False)
    updated_at = Column(DateTime, server_default=func.now(), nullable=False)

    case = relationship('Cases', foreign_keys=[case_id])
    user = relationship('User', foreign_keys=[user_id])
    task = relationship('CaseTasks', foreign_keys=[task_id])

    __table_args__ = (
        CheckConstraint('minutes > 0 AND minutes % 15 = 0', name='ck_case_time_entry_increment'),
    )


class IocNoteLink(db.Model):
    """Provenance link from an Ioc row to one or more source Notes.

    Many-to-many: a single IOC can be cited by several notes, and a note
    can yield multiple IOCs. Populated automatically when the AI IOC
    extractor's `+ add` flow promotes a suggestion to a real IOC; the
    link records *which note* the analyst was editing at the time of
    the extraction. Used for analyst back-reference ("where did this
    IOC come from?"), LLM grounding (chat-bar can cite the source note),
    and the pinned dual-timeline / mind-map features.
    """
    __tablename__ = 'ioc_note_link'

    id = Column(BigInteger, primary_key=True)
    ioc_id = Column(ForeignKey('ioc.ioc_id', ondelete='CASCADE'), nullable=False, index=True)
    note_id = Column(ForeignKey('notes.note_id', ondelete='CASCADE'), nullable=False, index=True)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    source = Column(String(32), nullable=False, server_default='ai_extractor')
    created_at = Column(DateTime, server_default=func.now(), nullable=False)

    ioc = relationship('Ioc')
    note = relationship('Notes')

    __table_args__ = (
        UniqueConstraint('ioc_id', 'note_id', name='uq_ioc_note_link_pair'),
    )


class OsType(db.Model):
    __tablename__ = 'os_type'

    type_id = Column(Integer, primary_key=True)
    type_name = Column(String(155))


class CasesAssetsExt(db.Model):
    __tablename__ = 'cases_assets_ext'

    asset_id = Column(Integer, primary_key=True)
    type_id = Column(ForeignKey('assets_type.asset_id'))
    case_id = Column(ForeignKey('cases.case_id'))
    asset_content = Column(Text)

    type = relationship('AssetsType')
    case = relationship('Cases')


class Notes(db.Model):
    __tablename__ = 'notes'

    note_id = Column(BigInteger, primary_key=True)
    note_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"), nullable=False)
    note_title = Column(String(155))
    note_content = Column(Text)
    note_user = Column(ForeignKey('user.id'))
    note_creationdate = Column(DateTime)
    note_lastupdate = Column(DateTime)
    note_case_id = Column(ForeignKey('cases.case_id'))
    custom_attributes = Column(JSON)
    directory_id = Column(ForeignKey('note_directory.id'), nullable=True)
    modification_history = Column(JSON)
    # iris-ng #129: comma-separated like ioc_tags / asset_tags / task_tags /
    # event_tags; every tag is also registered in `tags` for autocomplete.
    note_tags = Column(Text)

    user = relationship('User')
    case = relationship('Cases')
    directory = relationship('NoteDirectory', backref='notes')
    versions = relationship('NoteRevisions', back_populates='note', cascade="all, delete-orphan")


class NoteRevisions(db.Model):
    __tablename__ = 'note_revisions'

    revision_id = Column(BigInteger, primary_key=True)
    note_id = Column(BigInteger, ForeignKey('notes.note_id'), nullable=False)
    revision_number = Column(Integer, nullable=False)
    note_title = Column(String(155))
    note_content = Column(Text)
    note_user = Column(ForeignKey('user.id'))
    revision_timestamp = Column(DateTime, default=datetime.datetime.utcnow)

    user = relationship('User')
    note = relationship('Notes', back_populates='versions')


class NoteDirectory(db.Model):
    __tablename__ = 'note_directory'

    id = Column(BigInteger, primary_key=True)
    name = Column(Text, nullable=False)
    parent_id = Column(ForeignKey('note_directory.id'), nullable=True)
    case_id = Column(ForeignKey('cases.case_id'), nullable=False)

    parent = relationship('NoteDirectory', remote_side=[id], backref='subdirectories')
    case = relationship('Cases', backref='note_directories')


class NotesGroup(db.Model):
    __tablename__ = 'notes_group'

    group_id = Column(BigInteger, primary_key=True)
    group_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"),
                        nullable=False)
    group_title = Column(String(155))
    group_user = Column(ForeignKey('user.id'))
    group_creationdate = Column(DateTime)
    group_lastupdate = Column(DateTime)
    group_case_id = Column(ForeignKey('cases.case_id'))

    user = relationship('User')
    case = relationship('Cases')


class NotesGroupLink(db.Model):
    __tablename__ = 'notes_group_link'

    link_id = Column(BigInteger, primary_key=True)
    group_id = Column(ForeignKey('notes_group.group_id'))
    note_id = Column(ForeignKey('notes.note_id'))
    case_id = Column(ForeignKey('cases.case_id'))

    note = relationship('Notes')
    note_group = relationship('NotesGroup')
    case = relationship('Cases')


class CaseKanban(db.Model):
    __tablename__ = 'case_kanban'

    case_id = Column(ForeignKey('cases.case_id'), primary_key=True)
    kanban_data = Column(Text)

    case = relationship('Cases')


class CaseReceivedFile(db.Model):
    __tablename__ = 'case_received_file'

    id = Column(BigInteger, primary_key=True)
    file_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"), nullable=False)
    filename = Column(Text)
    date_added = Column(DateTime)
    acquisition_date = Column(DateTime)
    file_hash = Column(Text)
    file_description = Column(Text)
    file_size = Column(BigInteger)
    start_date = Column(DateTime)
    end_date = Column(DateTime)
    case_id = Column(ForeignKey('cases.case_id'))
    user_id = Column(ForeignKey('user.id'))
    type_id = Column(ForeignKey('evidence_type.id'))
    # iris-next: physical-custody metadata. `user_id` records the IRIS account
    # that registered the evidence; `created_by` is the free-text custodian /
    # collector (may be an IRIS username or an external party). barcode +
    # physical_location track the physical chain-of-custody item.
    created_by = Column(Text)
    barcode = Column(Text)
    physical_location = Column(Text)
    # iris-next: the physical drive this evidence item lives on (Inventory tab).
    # Nullable — items not on a managed drive (or after the drive is wiped) have
    # drive_id = NULL. ondelete=SET NULL so deleting a drive doesn't cascade-kill
    # evidence rows (case history must survive).
    drive_id = Column(ForeignKey('evidence_drive.id', ondelete='SET NULL'), nullable=True)
    custom_attributes = Column(JSON)
    chain_of_custody = Column(JSON)
    modification_history = Column(JSON)

    case = relationship('Cases')
    user = relationship('User')
    type = relationship('EvidenceTypes')
    drive = relationship('EvidenceDrive', back_populates='evidences')
    assets = relationship('EvidenceAssetLink', back_populates='evidence', cascade='all, delete-orphan')


class EvidenceDrive(db.Model):
    """iris-next: a physical drive (the barcoded item) that holds digital
    evidence. One drive maps to one *current* case but is reusable across its
    lifecycle (assigned → in use → wiped → available → reassigned). Distinct
    from CaseReceivedFile, which is a logical evidence item *on* the drive.

    The Inventory tab on the dashboard scans/keys `barcode` to resolve the drive,
    its physical_location, current case, and the evidence items on it.
    """
    __tablename__ = 'evidence_drive'
    __table_args__ = (
        # Barcode is the scan key — must be unique. Defined here (not only in the
        # migration) because iris-ng runs db.create_all() before alembic; a
        # constraint living only in the migration would be skipped on fresh boot.
        UniqueConstraint('barcode', name='uq_evidence_drive_barcode'),
    )

    id = Column(BigInteger, primary_key=True)
    drive_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"), nullable=False)
    barcode = Column(Text, nullable=False)
    label = Column(Text)
    serial_number = Column(Text)
    physical_location = Column(Text)
    # available | in_use | wiped | retired
    status = Column(Text, nullable=False, server_default=text("'available'"))
    capacity = Column(Text)
    notes = Column(Text)
    created_by = Column(Text)
    case_id = Column(ForeignKey('cases.case_id', ondelete='SET NULL'), nullable=True)
    date_added = Column(DateTime, server_default=text("now()"))
    date_assigned = Column(DateTime)
    date_wiped = Column(DateTime)

    case = relationship('Cases')
    evidences = relationship('CaseReceivedFile', back_populates='drive')


class TaskStatus(db.Model):
    __tablename__ = 'task_status'

    id = Column(Integer, primary_key=True)
    status_name = Column(Text)
    status_description = Column(Text)
    status_bscolor = Column(Text)


class CaseTasks(db.Model):
    __tablename__ = 'case_tasks'

    id = Column(BigInteger, primary_key=True)
    task_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"), nullable=False)
    task_title = Column(Text)
    task_description = Column(Text)
    task_tags = Column(Text)
    task_open_date = Column(DateTime)
    task_close_date = Column(DateTime)
    task_last_update = Column(DateTime)
    task_userid_open = Column(ForeignKey('user.id'))
    task_userid_close = Column(ForeignKey('user.id'))
    task_userid_update = Column(ForeignKey('user.id'))
    task_status_id = Column(ForeignKey('task_status.id'))
    task_case_id = Column(ForeignKey('cases.case_id'))
    custom_attributes = Column(JSON)
    modification_history = Column(JSON)

    case = relationship('Cases')
    user_open = relationship('User', foreign_keys=[task_userid_open])
    user_close = relationship('User', foreign_keys=[task_userid_close])
    user_update = relationship('User', foreign_keys=[task_userid_update])
    status = relationship('TaskStatus', foreign_keys=[task_status_id])


class Tags(db.Model):
    __tablename__ = 'tags'

    id = Column(BigInteger, primary_key=True, nullable=False)
    tag_title = Column(Text, unique=True)
    tag_creation_date = Column(DateTime)
    tag_namespace = Column(Text)

    cases = relationship('Cases', secondary="case_tags", back_populates='tags', viewonly=True)

    def __init__(self, tag_title, namespace=None):
        self.id = None
        self.tag_title = tag_title
        self.tag_creation_date = datetime.datetime.now()
        self.tag_namespace = namespace

    def save(self):
        existing_tag = self.get_by_title(self.tag_title)
        if existing_tag is not None:
            return existing_tag
        else:
            db.session.add(self)
            db.session.commit()
            return self

    @classmethod
    def get_by_title(cls, tag_title):
        return cls.query.filter_by(tag_title=tag_title).first()


class TaskAssignee(db.Model):
    __tablename__ = "task_assignee"

    id = Column(BigInteger, primary_key=True, nullable=False)
    user_id = Column(BigInteger, ForeignKey('user.id'), nullable=False)
    task_id = Column(BigInteger, ForeignKey('case_tasks.id'), nullable=False)

    user = relationship('User')
    task = relationship('CaseTasks')

    UniqueConstraint('user_id', 'task_id')


class GlobalTasks(db.Model):
    __tablename__ = 'global_tasks'

    id = Column(BigInteger, primary_key=True)
    task_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"), nullable=False)
    task_title = Column(Text)
    task_description = Column(Text)
    task_tags = Column(Text)
    task_open_date = Column(DateTime)
    task_close_date = Column(DateTime)
    task_last_update = Column(DateTime)
    task_userid_open = Column(ForeignKey('user.id'))
    task_userid_close = Column(ForeignKey('user.id'))
    task_userid_update = Column(ForeignKey('user.id'))
    task_assignee_id = Column(ForeignKey('user.id'), nullable=True)
    task_status_id = Column(ForeignKey('task_status.id'))

    user_open = relationship('User', foreign_keys=[task_userid_open])
    user_close = relationship('User', foreign_keys=[task_userid_close])
    user_update = relationship('User', foreign_keys=[task_userid_update])
    user_assigned = relationship('User', foreign_keys=[task_assignee_id])
    status = relationship('TaskStatus', foreign_keys=[task_status_id])


class UserActivity(db.Model):
    __tablename__ = "user_activity"
    # iris-ng 2026-11-08: the case queue reads each case's newest entry (migration b2d7f4a9c1e6).
    __table_args__ = (
        Index('ix_user_activity_case_date', 'case_id', 'activity_date'),
    )

    id = Column(BigInteger, primary_key=True)
    user_id = Column(ForeignKey('user.id'), nullable=True)
    case_id = Column(ForeignKey('cases.case_id'), nullable=True)
    activity_date = Column(DateTime)
    activity_desc = Column(Text)
    user_input = Column(Boolean, default=False)
    is_from_api = Column(Boolean, default=False)
    display_in_ui = Column(Boolean, default=True)

    user = relationship('User')
    case = relationship('Cases')


class CaseNotificationAck(db.Model):
    """Per-(user, case) read watermark for the case-updates bell.

    One row per analyst per case, holding the timestamp of the most recent
    UserActivity row that analyst has acknowledged for that case. Absent row =
    never acknowledged, so the whole retained activity history counts as unread.

    The watermark is deliberately per-case and durable across logins: switching
    context to another case shows that case's own unread set, and logging out
    does not clear anything.
    """
    __tablename__ = "case_notification_ack"

    id = Column(BigInteger, primary_key=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'), nullable=False, index=True)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    last_ack_at = Column(DateTime, nullable=False)

    user = relationship('User')
    case = relationship('Cases')

    # UNIQUE lives on the model, not only in the migration: db.create_all() runs
    # from the ORM before alembic, so a constraint declared only in the migration
    # is skipped by alembic's _has_table guard and never lands.
    __table_args__ = (
        UniqueConstraint('user_id', 'case_id', name='uq_case_notification_ack_user_case'),
    )


class Notification(db.Model):
    """Addressed-to-me notification (iris-ng v2, Phase 5).

    Distinct scope from the per-case bell (CaseNotificationAck + user_activity):
    that one answers "what changed in the case I am looking at"; this one
    answers "what is addressed to ME across the whole instance" - mentions,
    assignments, escalations. Event types come from the catalog in
    business/notifications.py; rows are only created for recipients whose
    resolved preference has the in-app channel on.
    """
    __tablename__ = 'notification'

    id = Column(BigInteger, primary_key=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'), nullable=False)
    event_type = Column(String(64), nullable=False)
    title = Column(Text, nullable=False)
    body = Column(Text, nullable=True)
    # Loose anchor, no FK: the referenced object may be deleted later and the
    # notification must survive as history (same trade-off as AiArtifact).
    object_type = Column(String(32), nullable=True)
    object_id = Column(BigInteger, nullable=True)
    case_id = Column(BigInteger, nullable=True)
    url = Column(Text, nullable=True)
    is_read = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)

    user = relationship('User')

    __table_args__ = (
        Index('idx_notification_user_read_created', 'user_id', 'is_read', 'created_at'),
    )


class UserNotificationPreference(db.Model):
    """Per-user, per-event channel override (iris-ng v2, Phase 5).

    Absent row or NULL channel = inherit the org default
    (ServerSettings.notification_defaults, falling back to code defaults).
    A dedicated table rather than a JSONB blob on user: auto-creates on
    upgrade, queryable per event, and does not touch the user table.
    """
    __tablename__ = 'user_notification_preference'

    id = Column(BigInteger, primary_key=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'), nullable=False)
    event_type = Column(String(64), nullable=False)
    in_app = Column(Boolean, nullable=True)
    email = Column(Boolean, nullable=True)

    __table_args__ = (
        UniqueConstraint('user_id', 'event_type',
                         name='uq_user_notification_pref_user_event'),
    )


class UserFollow(db.Model):
    """A user following a case or alert (iris-ng v2, Phase 5).

    Feeds the home-page following feed. No FK on object_id (case and alert
    ids live in different tables); rows for deleted objects are skipped at
    read time.
    """
    __tablename__ = 'user_follow'

    id = Column(BigInteger, primary_key=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'), nullable=False)
    object_type = Column(String(16), nullable=False)
    object_id = Column(BigInteger, nullable=False)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)

    __table_args__ = (
        UniqueConstraint('user_id', 'object_type', 'object_id',
                         name='uq_user_follow_user_object'),
        CheckConstraint("object_type IN ('case', 'alert')",
                        name='ck_user_follow_object_type'),
    )


class WarRoom(db.Model):
    """iris-ng v2 (Phase 6): a war room — the first real persisted multi-case
    container. Attaches cases, holds members with roles, chat messages and
    versioned SitReps.

    Promotion provenance: a room promoted from a computed correlation cluster
    records the cluster hash (source_cluster_id) and the campaign tag it
    carried. Rooms are NEVER auto-created from computed clusters (user rule);
    the correlation ENGINE stays untouched — only the workspace migrates here.
    """
    __tablename__ = 'war_room'

    id = Column(BigInteger, primary_key=True)
    room_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4,
                       server_default=text("gen_random_uuid()"), nullable=False)
    name = Column(Text, nullable=False)
    # iris-ng guests: URL slug for the guest portal (rooms.example.com/<slug>);
    # derived from the name at creation, lead-editable, unique when set.
    slug = Column(Text, nullable=True)
    description = Column(Text, nullable=True)
    # Analyst-owned room summary; seeded from the analyst-edited cluster
    # narrative (display_content) on promote, editable afterwards.
    summary = Column(Text, nullable=True)
    # v3 four-state model: open (fresh) / active (ongoing response) /
    # standby (dormant, still writable) / closed (read-only; frees a
    # promoted cluster). The archived_at COLUMN records when the room was
    # CLOSED (its historic name; the API calls it closed_at). Archiving is a
    # separate flag, archived_on (iris-ng 2026-11-10).
    status = Column(String(16), nullable=False, default='open',
                    server_default=text("'open'"))
    # v3 header severity chip; NULL = unset, renders nothing.
    severity = Column(String(16), nullable=True)
    source_cluster_id = Column(String(64), nullable=True)
    campaign_tag = Column(Text, nullable=True)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    archived_at = Column(DateTime, nullable=True)
    # iris-ng 2026-11-10: filed away from the list (the room keeps its state and stays usable); who did it.
    archived_on = Column(DateTime, nullable=True)
    archived_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    # iris-ng 2026-11-10: the shared category the room is filed under; NULL = uncategorised.
    category_id = Column(ForeignKey('war_room_category.id', ondelete='SET NULL'), nullable=True, index=True)

    creator = relationship('User', foreign_keys=[created_by])
    archiver = relationship('User', foreign_keys=[archived_by])
    category = relationship('WarRoomCategory', foreign_keys=[category_id])

    __table_args__ = (
        UniqueConstraint('slug', name='uq_war_room_slug'),
        CheckConstraint("status IN ('open', 'active', 'standby', 'closed')",
                        name='ck_war_room_status'),
        CheckConstraint("severity IN ('low', 'medium', 'high', 'critical')",
                        name='ck_war_room_severity'),
    )


class WarRoomCategory(db.Model):
    """iris-ng 2026-11-10: one shared list of categories to file war rooms under (models.war_room_datastore_vocab).
    Anyone adds or renames one; deleting one un-files its rooms (the FK sets NULL), it never touches a room."""
    __tablename__ = 'war_room_category'

    id = Column(BigInteger, primary_key=True)
    name = Column(Text, nullable=False)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)

    creator = relationship('User', foreign_keys=[created_by])

    __table_args__ = (
        Index('uq_war_room_category_name_lower', text('lower(name)'), unique=True),
    )


class WarRoomDsFolder(db.Model):
    """iris-ng 2026-11-10: a folder of a war room's datastore. parent_id NULL = the room's top level; deleting a
    folder moves what it holds up one level (business.war_room_datastore), so SET NULL is only the backstop."""
    __tablename__ = 'war_room_ds_folder'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    parent_id = Column(ForeignKey('war_room_ds_folder.id', ondelete='SET NULL'), nullable=True)
    name = Column(Text, nullable=False)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)


class WarRoomDsFile(db.Model):
    """iris-ng 2026-11-10: a file of a war room's datastore, stored under
    DATASTORE_PATH/war-rooms/room-<id>/datastore/wrd-<file_uuid>. folder_id NULL = the room's top level."""
    __tablename__ = 'war_room_ds_file'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    folder_id = Column(ForeignKey('war_room_ds_folder.id', ondelete='SET NULL'), nullable=True, index=True)
    file_uuid = Column(UUID(as_uuid=True), nullable=False, default=uuid.uuid4,
                       server_default=text('gen_random_uuid()'))
    filename = Column(Text, nullable=False)
    mime_type = Column(String(128), nullable=False)
    size = Column(BigInteger, nullable=False)
    sha256 = Column(String(64), nullable=False)
    description = Column(Text, nullable=True)
    tags = Column(Text, nullable=True)
    uploaded_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    uploaded_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    updated_at = Column(DateTime, nullable=True)
    updated_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)


class WarRoomMember(db.Model):
    """Room membership with role. Role hierarchy lead > responder > observer
    (CaseAnalystLink precedent, plus the observer tier). Membership does NOT
    grant case access — the room stream is filtered per-viewer by case ACL
    (v1 decision, flagged for revisit)."""
    __tablename__ = 'war_room_member'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'), nullable=False)
    role = Column(String(16), nullable=False)
    added_at = Column(DateTime, server_default=text('now()'), nullable=False)
    added_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    user = relationship('User', foreign_keys=[user_id])

    __table_args__ = (
        UniqueConstraint('room_id', 'user_id',
                         name='uq_war_room_member_room_user'),
        CheckConstraint("role IN ('lead', 'responder', 'observer')",
                        name='ck_war_room_member_role'),
    )


class WarRoomGuest(db.Model):
    """iris-ng: a GUEST participant of one war room (maintainer decision
    2026-09-30). Guests are NOT users: they never have a `user` row, never
    log in at /login, hold no permissions and no case access, and cannot
    reach any route outside the room they were invited to. They enter
    through the guest portal with a signed, single-room invitation link
    (`token_hash` = sha256 of the secret; the secret is shown once) and get a
    portal session bound to (guest_id, room_id). Authorship on room objects
    is recorded through nullable `*guest_id` columns beside the user FKs.

    Lifetime: `expires_at` (default 14 days, extendable), `revoked_at`
    (lead), and the room's `closed` status — any of the three ends access
    on the next request."""
    __tablename__ = 'war_room_guest'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    email = Column(Text, nullable=False)
    display_name = Column(Text, nullable=False)
    organisation = Column(Text, nullable=True)
    token_hash = Column(String(64), nullable=False, unique=True)
    invited_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    revoked_at = Column(DateTime, nullable=True)
    invite_sent_at = Column(DateTime, nullable=True)
    first_seen_at = Column(DateTime, nullable=True)
    last_seen_at = Column(DateTime, nullable=True)
    # Password (bcrypt, same routine as users): email + password are the
    # credential; the link only pre-fills the sign-in. Lockout after
    # LOCKOUT_ATTEMPTS failures for LOCKOUT_MINUTES (business layer).
    password_hash = Column(Text, nullable=True)
    password_set_at = Column(DateTime, nullable=True)
    failed_logins = Column(Integer, nullable=False, default=0, server_default=text('0'))
    locked_until = Column(DateTime, nullable=True)
    # iris-ng: the @-mention handle (unique per room; minted from the display
    # name, lead-editable). NULL on rows from before the column: minted on read.
    handle = Column(String(64), nullable=True)
    # iris-ng (GitHub #196): the guest's own room role, observer or responder (never lead); a team that carries
    # a role can raise it, never past responder (business/war_rooms.effective_guest_role).
    role = Column(String(16), nullable=False, default='responder', server_default=text("'responder'"))
    # iris-ng 2026-12-02: what the guest reads beyond the room's own content. topic_scope: 'all' (every Stream
    # topic) or 'listed' (only the topics in war_room_guest_topic). case_access: 'shared' (every attached case,
    # read-only) or 'room' (the room's own content only: no case timelines, tasks, notes, Cases tab, case cards or
    # case activity). The defaults are what every guest had before.
    topic_scope = Column(String(16), nullable=False, default='all', server_default=text("'all'"))
    case_access = Column(String(16), nullable=False, default='shared', server_default=text("'shared'"))

    inviter = relationship('User', foreign_keys=[invited_by])

    __table_args__ = (
        UniqueConstraint('room_id', 'email', name='uq_war_room_guest_room_email'),
        UniqueConstraint('room_id', 'handle', name='uq_war_room_guest_room_handle'),
        CheckConstraint("role IN ('observer', 'responder')", name='ck_war_room_guest_role'),
        CheckConstraint("topic_scope IN ('all', 'listed')", name='ck_war_room_guest_topic_scope'),
        CheckConstraint("case_access IN ('shared', 'room')", name='ck_war_room_guest_case_access'),
    )

    @property
    def label(self) -> str:
        return (f'{self.display_name} ({self.organisation})'
                if self.organisation else self.display_name)


class WarRoomGuestTopic(db.Model):
    """iris-ng 2026-12-02: a Stream topic a guest whose topic_scope is 'listed' may read - by NAME, as
    war_room_message.topic keeps it (# Main is 'main'). Rows of a guest whose scope is 'all' are kept, unused."""
    __tablename__ = 'war_room_guest_topic'

    guest_id = Column(ForeignKey('war_room_guest.id', ondelete='CASCADE'), primary_key=True)
    topic = Column(String(64), primary_key=True)


class WarRoomCaseLink(db.Model):
    """Cases attached to a room. Composite PK; CASCADE both sides — a deleted
    case silently leaves the room, a deleted room drops its links."""
    __tablename__ = 'war_room_case_link'

    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     primary_key=True)
    case_id = Column(ForeignKey('cases.case_id', ondelete='CASCADE'),
                     primary_key=True)
    added_at = Column(DateTime, server_default=text('now()'), nullable=False)
    added_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    note = Column(Text, nullable=True)

    case = relationship('Cases')


class WarRoomTeam(db.Model):
    """Per-room @-mention group (v3 Teams tab). The name is what people
    type after @ — mentioning a team notifies every member. Since GitHub #196 a
    team may carry a room role (NULL = none): its members - users and guests -
    act with the highest of their own role and their teams' (a guest at most
    responder). It never makes anyone a member: the room ACL still admits."""
    __tablename__ = 'war_room_team'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    name = Column(String(64), nullable=False)
    description = Column(Text, nullable=True)
    color = Column(String(16), nullable=True)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    # iris-ng guests: creator when a guest made the team (created_by NULL).
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)

    creator = relationship('User')
    creator_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    # iris-ng (GitHub #196): the room role the team gives its members (lead / responder / observer), or NULL.
    role = Column(String(16), nullable=True)
    members = relationship('WarRoomTeamMember', back_populates='team',
                           cascade='all, delete-orphan')
    # iris-ng guests: guests grouped into the team beside the users.
    guest_members = relationship('WarRoomTeamGuest', back_populates='team',
                                 cascade='all, delete-orphan')

    __table_args__ = (
        UniqueConstraint('room_id', 'name', name='uq_war_room_team_name'),
        CheckConstraint("role IS NULL OR role IN ('lead', 'responder', 'observer')",
                        name='ck_war_room_team_role'),
    )


class WarRoomTeamMember(db.Model):
    __tablename__ = 'war_room_team_member'

    team_id = Column(ForeignKey('war_room_team.id', ondelete='CASCADE'),
                     primary_key=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'),
                     primary_key=True)
    added_at = Column(DateTime, server_default=text('now()'), nullable=False)

    team = relationship('WarRoomTeam', back_populates='members')
    user = relationship('User')


class WarRoomTeamGuest(db.Model):
    """iris-ng guests in an @-mention team. Its own link table (the user
    link's primary key is (team, user), which a nullable user column cannot
    join). A team mention emails its guest members; @leadership guests get
    the full SitRep on publish. Grouping only, like the user link."""
    __tablename__ = 'war_room_team_guest'

    team_id = Column(ForeignKey('war_room_team.id', ondelete='CASCADE'),
                     primary_key=True)
    guest_id = Column(ForeignKey('war_room_guest.id', ondelete='CASCADE'),
                      primary_key=True)
    added_at = Column(DateTime, server_default=text('now()'), nullable=False)

    team = relationship('WarRoomTeam', back_populates='guest_members')
    guest = relationship('WarRoomGuest')


class WarRoomMessage(db.Model):
    """Room chat. user_id SET NULL so history survives user deletion.
    Keyset pagination on (room_id, id).

    Chat machinery (v3 stream completion): `topic` groups messages
    (# Main = 'main'); `kind` distinguishes plain messages from /note and
    /decision entries (the Notes/Pins + Decisions rail counters); `pinned`
    highlights any message; `parent_id` is full reply-to threading — a
    reply anchors to its ROOT message (replies to a reply re-anchor to the
    same root, one level), and a root with `thread_title` is a named
    /thread."""
    __tablename__ = 'war_room_message'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False)
    user_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    # iris-ng guests: a guest-authored message carries guest_id and NULL
    # user_id (see WarRoomGuest).
    guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    content = Column(Text, nullable=False)
    topic = Column(String(64), nullable=False, default='main',
                   server_default=text("'main'"))
    kind = Column(String(16), nullable=False, default='message',
                  server_default=text("'message'"))
    parent_id = Column(ForeignKey('war_room_message.id', ondelete='CASCADE'),
                       nullable=True)
    thread_title = Column(Text, nullable=True)
    pinned = Column(Boolean, nullable=False, default=False,
                    server_default=text('false'))
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    # iris-ng 2026-11-08: the author edited it (shown "(edited)"); a deleted message is hidden from
    # the stream and its thread (soft delete: who deleted it stays on the row).
    edited_at = Column(DateTime, nullable=True)
    deleted_at = Column(DateTime, nullable=True)
    deleted_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    deleted_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)

    user = relationship('User', foreign_keys=[user_id])
    guest = relationship('WarRoomGuest', foreign_keys=[guest_id])

    __table_args__ = (
        Index('idx_war_room_message_room_id_id', 'room_id', 'id'),
        CheckConstraint("kind IN ('message', 'note', 'decision')",
                        name='ck_war_room_message_kind'),
    )


class WarRoomTask(db.Model):
    """ROOM-LEVEL task (maintainer decision: /task creates a war-room task,
    not a case task — coordination items belong to the room; case tasks
    stay on the case pages and are only aggregated read-only).

    v3 shape: description, five statuses, due date, tags, one-level
    subtasks via parent_task_id."""
    __tablename__ = 'war_room_task'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    title = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    assignee_id = Column(ForeignKey('user.id', ondelete='SET NULL'),
                         nullable=True)
    status = Column(String(16), nullable=False, default='no_status',
                    server_default=text("'no_status'"))
    due_date = Column(DateTime, nullable=True)
    tags = Column(Text, nullable=True)
    parent_task_id = Column(ForeignKey('war_room_task.id',
                                       ondelete='CASCADE'), nullable=True)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    done_at = Column(DateTime, nullable=True)
    done_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    # iris-ng guests: creator when a guest opened the task (created_by NULL);
    # done_by_guest_id when a guest completed it.
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)
    done_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                              nullable=True)

    # iris-ng guests: a room task may be assigned to a guest INSTEAD of a user
    # (the CHECK below keeps at most one of the two set).
    assignee_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                               nullable=True)

    assignee = relationship('User', foreign_keys=[assignee_id])
    assignee_guest = relationship('WarRoomGuest', foreign_keys=[assignee_guest_id])
    created_by_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    done_by_guest = relationship('WarRoomGuest', foreign_keys=[done_by_guest_id])
    creator = relationship('User', foreign_keys=[created_by])

    __table_args__ = (
        CheckConstraint("status IN ('no_status', 'todo', 'in_progress', "
                        "'on_hold', 'done', 'cancelled')",
                        name='ck_war_room_task_status'),
        CheckConstraint('assignee_id IS NULL OR assignee_guest_id IS NULL',
                        name='ck_war_room_task_one_assignee'),
    )


class SitRep(db.Model):
    """Versioned situation report on a war room. Own table, NOT Notes reuse —
    Notes.case_id is non-nullable and a SitRep belongs to a room, not a case.
    draft -> published; edits after publish write a revision row first
    (NoteRevisions pattern)."""
    __tablename__ = 'sitrep'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    title = Column(Text, nullable=False)
    content = Column(Text, nullable=True)
    status = Column(String(16), nullable=False, default='draft',
                    server_default=text("'draft'"))
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    updated_at = Column(DateTime, nullable=True)
    published_at = Column(DateTime, nullable=True)
    published_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    # iris-ng guests: creator when a guest drafted it (created_by NULL).
    # Publishing stays a lead action, so there is no published_by_guest_id.
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)

    creator = relationship('User', foreign_keys=[created_by])
    creator_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    publisher = relationship('User', foreign_keys=[published_by])
    revisions = relationship('SitRepRevision', back_populates='sitrep',
                             cascade='all, delete-orphan')

    __table_args__ = (
        CheckConstraint("status IN ('draft', 'published')",
                        name='ck_sitrep_status'),
    )


class SitRepRevision(db.Model):
    """Snapshot of a SitRep before an edit (NoteRevisions pattern verbatim)."""
    __tablename__ = 'sitrep_revision'

    id = Column(BigInteger, primary_key=True)
    sitrep_id = Column(ForeignKey('sitrep.id', ondelete='CASCADE'),
                       nullable=False, index=True)
    revision_number = Column(Integer, nullable=False)
    title = Column(Text)
    content = Column(Text)
    user_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    # iris-ng guests: the editor when a guest saved the edit (user_id NULL).
    guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    revision_timestamp = Column(DateTime, server_default=text('now()'),
                                nullable=False)

    user = relationship('User')
    guest = relationship('WarRoomGuest')
    sitrep = relationship('SitRep', back_populates='revisions')


class WarRoomPoll(db.Model):
    """Stream poll (v3 composer poll builder). Effective closed-ness is
    `closed OR closes_at < now` — computed at read time, no clock job."""
    __tablename__ = 'war_room_poll'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    question = Column(Text, nullable=False)
    multiple = Column(Boolean, nullable=False, default=False,
                      server_default=text('false'))
    anonymous = Column(Boolean, nullable=False, default=False,
                       server_default=text('false'))
    closes_at = Column(DateTime, nullable=True)
    closed = Column(Boolean, nullable=False, default=False,
                    server_default=text('false'))
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    # iris-ng guests: creator when a guest opened the poll (created_by NULL).
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)
    # iris-ng 2026-12-02: the Stream topic the poll was started in (shown, filtered and hidden from a guest with
    # it); NULL = a poll from before topics were recorded, shown in every topic.
    topic = Column(String(64), nullable=True)

    creator = relationship('User', foreign_keys=[created_by])
    creator_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    options = relationship('WarRoomPollOption', back_populates='poll',
                           cascade='all, delete-orphan',
                           order_by='WarRoomPollOption.position')


class WarRoomPollOption(db.Model):
    __tablename__ = 'war_room_poll_option'

    id = Column(BigInteger, primary_key=True)
    poll_id = Column(ForeignKey('war_room_poll.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    text = Column(Text, nullable=False)
    position = Column(Integer, nullable=False)

    poll = relationship('WarRoomPoll', back_populates='options')


class WarRoomPollVote(db.Model):
    """One row per (option, voter). Single-choice polls enforce one vote per
    poll in the business layer; the UNIQUE stops double-votes per option."""
    __tablename__ = 'war_room_poll_vote'

    id = Column(BigInteger, primary_key=True)
    poll_id = Column(ForeignKey('war_room_poll.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    option_id = Column(ForeignKey('war_room_poll_option.id',
                                  ondelete='CASCADE'), nullable=False)
    # iris-ng guests: a vote is cast by a user OR a guest (exactly one set).
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'),
                     nullable=True)
    guest_id = Column(ForeignKey('war_room_guest.id', ondelete='CASCADE'),
                      nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)

    user = relationship('User')
    guest = relationship('WarRoomGuest')

    __table_args__ = (
        UniqueConstraint('option_id', 'user_id',
                         name='uq_war_room_poll_vote_option_user'),
        # NULLs are distinct under UNIQUE, so guest double-votes need their
        # own partial index (mirrored in the migration).
        Index('uq_war_room_poll_vote_option_guest', 'option_id', 'guest_id',
              unique=True, postgresql_where=text('guest_id IS NOT NULL')),
        CheckConstraint('(user_id IS NOT NULL) OR (guest_id IS NOT NULL)',
                        name='ck_war_room_poll_vote_voter'),
    )


class WarRoomTimeline(db.Model):
    """Room-owned timeline (Timelines tab). Room events are coordination
    annotations; the case timelines stay the forensic source of truth and
    are only READ by the room (invariant)."""
    __tablename__ = 'war_room_timeline'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    name = Column(Text, nullable=False)
    color = Column(String(16), nullable=True)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    # iris-ng guests: creator when a guest made the timeline (created_by NULL).
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)

    creator = relationship('User')
    creator_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    events = relationship('WarRoomTimelineEvent', back_populates='timeline',
                          cascade='all, delete-orphan')


class WarRoomTimelineEvent(db.Model):
    __tablename__ = 'war_room_timeline_event'

    id = Column(BigInteger, primary_key=True)
    timeline_id = Column(ForeignKey('war_room_timeline.id',
                                    ondelete='CASCADE'),
                         nullable=False, index=True)
    # UTC instant (naive); `event_tz` is the +HH:MM offset the analyst
    # entered it in, like the case timeline's event_tz. NULL = +00:00 (rows
    # from before the column existed were always declared UTC).
    event_date = Column(DateTime, nullable=False)
    event_tz = Column(String(6), nullable=True)
    title = Column(Text, nullable=False)
    content = Column(Text, nullable=True)
    category = Column(String(64), nullable=True)
    color = Column(String(16), nullable=True)
    tags = Column(Text, nullable=True)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    updated_at = Column(DateTime, nullable=True)
    # iris-ng guests: creator when a guest added the event (created_by NULL).
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)

    creator = relationship('User')
    creator_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    timeline = relationship('WarRoomTimeline', back_populates='events')


class WarRoomNoteFolder(db.Model):
    """One-level folder for room notes (v3 Notes rail). Deleting a folder
    moves its notes to the root (SET NULL) — folders never own content."""
    __tablename__ = 'war_room_note_folder'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    name = Column(Text, nullable=False)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)

    creator = relationship('User')


class WarRoomNote(db.Model):
    """Room-owned read-write note (Notes tab). Case notes stay the forensic
    source of truth and are only READ by the room (invariant)."""
    __tablename__ = 'war_room_note'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False, index=True)
    folder_id = Column(ForeignKey('war_room_note_folder.id',
                                  ondelete='SET NULL'), nullable=True)
    title = Column(Text, nullable=False)
    content = Column(Text, nullable=True)
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)
    created_at = Column(DateTime, server_default=text('now()'), nullable=False)
    updated_at = Column(DateTime, nullable=True)
    updated_by = Column(ForeignKey('user.id', ondelete='SET NULL'),
                        nullable=True)

    # iris-ng guests: authorship when a guest created / last edited the note.
    created_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)
    updated_by_guest_id = Column(ForeignKey('war_room_guest.id', ondelete='SET NULL'),
                                 nullable=True)

    creator = relationship('User', foreign_keys=[created_by])
    editor = relationship('User', foreign_keys=[updated_by])
    creator_guest = relationship('WarRoomGuest', foreign_keys=[created_by_guest_id])
    editor_guest = relationship('WarRoomGuest', foreign_keys=[updated_by_guest_id])
    folder = relationship('WarRoomNoteFolder')


class WarRoomMispLink(db.Model):
    """Record of a war room published to MISP as a campaign event — the room's
    durable id supersedes MispClusterLink's comma-separated case_ids hack.
    UNIQUE(room_id): a second push returns 409; force republishes into a NEW
    MISP event and updates this row (same contract as MispClusterLink)."""
    __tablename__ = 'war_room_misp_link'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(ForeignKey('war_room.id', ondelete='CASCADE'),
                     nullable=False)
    misp_event_id = Column(Integer, nullable=False)
    misp_event_uuid = Column(String(80), nullable=True)
    pushed_at = Column(DateTime, server_default=func.now(), nullable=False)
    pushed_by_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    pushed_by = relationship('User', foreign_keys=[pushed_by_id])

    __table_args__ = (
        UniqueConstraint('room_id', name='uq_war_room_misp_link_room'),
    )


class AiBackend(db.Model):
    """One configured AI backend (iris-ng, 2026-10-09; replaces the two
    ServerSettings slots). Any number of rows; ServerSettings.ai_backend_active_id
    names the one every surface uses unless ai_feature_overrides pins a feature
    to another id. `api_key` is WRITE-ONLY through the schema (load_only +
    api_key_set), `model_catalog` is the Bedrock inference-profile listing
    written only by the per-backend catalog route. Labels are unique
    case-insensitively (the override table and the logs identify backends by
    label) -- the functional unique index lives here so db.create_all() and the
    migration both create it. The twelve legacy ai_backend_* slot columns on
    ServerSettings stay in place, unread, after the b8e3f1a7c2d5 import."""
    __tablename__ = 'ai_backend'

    id = Column(BigInteger, primary_key=True)
    label = Column(Text, nullable=False)
    provider = Column(String(32), nullable=False, server_default=text("'openai'"))
    url = Column(Text, nullable=True)
    api_key = Column(Text, nullable=True)
    model = Column(Text, nullable=True)
    model_catalog = Column(JSONB, nullable=True)
    position = Column(Integer, nullable=False, server_default=text('0'))
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    updated_at = Column(DateTime, nullable=False, server_default=text('now()'))

    __table_args__ = (
        Index('ix_ai_backend_label_lower', text('lower(label)'), unique=True),
    )


class AiPrompt(db.Model):
    """A customized AI system prompt (iris-ng, GitHub #37; Settings -> AI Prompts). A row exists only while the
    prompt differs from the shipped default (`resources/ai_prompts/<prompt_key>.md`, kept in the image); reverting
    deletes it. `default_sha256` is the default's hash when the text was saved - another hash today means a release
    changed the default since (the page says so; the custom text stays in use). Keys are validated against
    `iris_engine/ai/prompt_registry.py`, not by a CHECK (the list moves with releases)."""
    __tablename__ = 'ai_prompt'

    prompt_key = Column(String(64), primary_key=True)
    content = Column(Text, nullable=False)
    default_sha256 = Column(String(64), nullable=False)
    version_id = Column(BigInteger, nullable=True)
    updated_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow)
    updated_by_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


class AiPromptVersion(db.Model):
    """Every change to an AI prompt, newest last (iris-ng, GitHub #37): a save or a restore keeps the text, a revert
    to the shipped default keeps none. `missing_tokens` = the reply keys / markers the saved text no longer mentioned
    (saved after a confirmation). Constraints on the ORM: db.create_all() runs before alembic."""
    __tablename__ = 'ai_prompt_version'
    __table_args__ = (
        CheckConstraint("action IN ('save', 'restore', 'revert')", name='ck_ai_prompt_version_action'),
        CheckConstraint("(action = 'revert') = (content IS NULL)", name='ck_ai_prompt_version_content'),
        Index('ix_ai_prompt_version_key_id', 'prompt_key', 'id'),
    )

    id = Column(BigInteger, primary_key=True)
    prompt_key = Column(String(64), nullable=False)
    action = Column(String(16), nullable=False)
    content = Column(Text, nullable=True)
    content_sha256 = Column(String(64), nullable=True)
    default_sha256 = Column(String(64), nullable=False)
    missing_tokens = Column(JSONB, nullable=True)
    restored_from_id = Column(BigInteger, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow)
    created_by_id = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


class ServerSettings(db.Model):
    __table_name__ = "server_settings"

    id = Column(Integer, primary_key=True)
    https_proxy = Column(Text)
    http_proxy = Column(Text)
    prevent_post_mod_repush = Column(Boolean)
    prevent_post_objects_repush = Column(Boolean, default=False)
    has_updates_available = Column(Boolean)
    enable_updates_check = Column(Boolean)
    # iris-ng 2026-11-07: the vulnerability catalogue may fill an entry from cve.org
    # (only the CVE id is sent). NULL = on, like enable_updates_check.
    enable_cve_lookup = Column(Boolean, nullable=True)
    password_policy_min_length = Column(Integer)
    password_policy_upper_case = Column(Boolean)
    password_policy_lower_case = Column(Boolean)
    password_policy_digit = Column(Boolean)
    password_policy_special_chars = Column(Text)
    enforce_mfa = Column(Boolean)

    # AI backend (used by the Tier-1 AI features in source/app/iris_engine/ai/).
    # When ai_backend_enabled is False, the AI surfaces gracefully refuse with
    # "AI backend is not configured" instead of erroring. URL/key/model populate
    # from env (.env) on first install via post_init; admins can override here.
    ai_backend_enabled = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    # Slot-1 (the default / "primary" backend).
    ai_backend_url = Column(Text, nullable=True)
    ai_backend_api_key = Column(Text, nullable=True)
    ai_backend_model = Column(Text, nullable=True)
    ai_backend_label = Column(Text, nullable=True)
    # Slot-2 ("alternate" backend) — admins can keep two configs side-by-side
    # (e.g. LM Studio + a hosted OpenAI-compatible endpoint) and switch the active one via
    # ai_backend_active_slot without retyping the URL/key/model fields.
    ai_backend_alt_url = Column(Text, nullable=True)
    ai_backend_alt_api_key = Column(Text, nullable=True)
    ai_backend_alt_model = Column(Text, nullable=True)
    ai_backend_alt_label = Column(Text, nullable=True)
    # 'primary' or 'alt'. Read by build_default_client() to pick which slot
    # gets used. Defaults to 'primary' so existing rows keep behaviour.
    ai_backend_active_slot = Column(String(16), nullable=False, server_default=text("'primary'"))
    # Per-slot transport (a7c2d9e4f1b6): 'openai' = /v1/chat/completions,
    # 'bedrock' = AWS Bedrock Converse (iris_engine/ai/bedrock_client.py).
    # NULL reads as 'openai' so rows predating the column keep behaving; the
    # schema's OneOf is the gate (house style, no CHECK). Both API-key columns
    # are WRITE-ONLY through the schema since the same slice (load_only +
    # ai_backend_*_api_key_set booleans; the update route keeps the stored
    # value on an empty submission, like the mail passwords below).
    ai_backend_provider = Column(String(32), nullable=True)
    ai_backend_alt_provider = Column(String(32), nullable=True)
    # Bedrock only: the last inference-profile listing for the slot
    # ([{id, name, type, model}], bedrock_client.list_inference_profiles),
    # written by POST /manage/settings/ai/bedrock/catalog, dump_only through
    # the schema. Lets the Settings page render the Model dropdown with the
    # friendly names without an AWS call; ai_backend_model stores the chosen
    # entry's `id` (ARN / profile id), never the name.
    ai_backend_model_catalog = Column(JSONB, nullable=True)
    ai_backend_alt_model_catalog = Column(JSONB, nullable=True)
    ai_backend_confidence_threshold = Column(Float, nullable=True)
    # Per-feature overrides. JSONB dict: {"feature_key": <ai_backend.id as int>}
    # since b8e3f1a7c2d5 (the values were "primary"|"alt" before the import).
    # Missing key / null value = use the global ai_backend_active_id default.
    # Written/read by openai_client.build_default_client(feature=...).
    ai_feature_overrides = Column(JSONB, nullable=True)
    # The backend every AI surface uses unless a feature override says
    # otherwise (b8e3f1a7c2d5). NULL = no backend configured. ON DELETE SET
    # NULL is belt and braces: the delete route refuses to delete the active
    # backend. Relationship declared with the column (lesson 172).
    ai_backend_active_id = Column(BigInteger, ForeignKey('ai_backend.id', ondelete='SET NULL'), nullable=True)
    ai_backend_active = relationship('AiBackend', foreign_keys=[ai_backend_active_id])
    # iris-ng 2026-10-09: run the LLM verifier on executive summaries. NULL = on
    # (every install keeps verifying until an admin switches it off); False =
    # the deterministic checks only. Column added by c4d9a2e7f1b3.
    ai_summary_verify = Column(Boolean, nullable=True)

    # Pinecone vector DB (used by sigma_grounding + ATT&CK / Atomic RAG layers).
    # When pinecone_enabled is False, callers fall back to model-only suggestions
    # with no degradation in core behaviour. Hosts/key seed from PINECONE_*
    # environment variables on first install; UI values take precedence afterwards.
    pinecone_enabled = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    pinecone_api_key = Column(Text, nullable=True)
    pinecone_embed_model = Column(Text, nullable=True)
    pinecone_sigma_host = Column(Text, nullable=True)
    pinecone_attack_host = Column(Text, nullable=True)
    pinecone_atomic_host = Column(Text, nullable=True)

    # iris-next: time-tracking "you logged 0 time on cases you touched" nudge.
    # OFF by default — management asked for it but it must not add overhead
    # unless an admin opts in. Queried per page-load; no restart to flip.
    time_tracking_nudge_enabled = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    # iris-ng guests: public base URL of the guest portal (the tunnel hostname)
    # used in invitation links; empty = the request's own origin.
    portal_public_url = Column(Text, nullable=True)
    # iris-ng guests: tunnel mode the portal agent runs ('quick' = anonymous
    # trycloudflare test tunnel, 'named' = the account's tunnel by token),
    # the write-only tunnel token, and the agent's last reported status.
    portal_tunnel_mode = Column(String(16), nullable=False, default='quick',
                                server_default=text("'quick'"))
    portal_tunnel_token = Column(Text, nullable=True)
    portal_tunnel_status = Column(JSONB, nullable=True)

    # iris-ng 2026-12-14: the address users open this IRIS at (https://iris.example.org). Webhook bodies and
    # notification e-mails carry links, and neither a worker nor a proxied request knows it. NULL = not set: a
    # webhook's links are empty, an e-mail's stay relative.
    instance_url = Column(Text, nullable=True)

    # iris-ng 2026-12-16: AI workflows. `ai_workflows_enabled` NULL = on (the switch that stops every workflow at once);
    # `ai_workflows_daily_tokens` = the AI tokens all workflow runs of one UTC day may spend, NULL = the default of
    # `models/ai_workflow_vocab.py`, 0 = no AI step runs.
    ai_workflows_enabled = Column(Boolean, nullable=True)
    ai_workflows_daily_tokens = Column(BigInteger, nullable=True)

    # iris-next: physical evidence-drive retention policy. NULL = no policy.
    # Drives with status='in_use' and date_assigned older than (retention_months × 30)
    # days receive an 'overdue' flag on the Inventory tab to prompt wipe-and-rotate.
    retention_months = Column(Integer, nullable=True)

    # iris-next: capacity planning settings for the Inventory tab order-more indicator.
    # NULL = use UI defaults (window=3 months, target=2 months).
    capacity_planning_window_months = Column(Integer, nullable=True)
    capacity_planning_target_months = Column(Integer, nullable=True)

    # iris-ng v2 (Phase 1): mail ingest (IMAP mailbox -> mail rules -> alerts)
    # and outbound SMTP (the notification email channel consumes it in Phase 5).
    # The two password columns are WRITE-ONLY through the API:
    # ServerSettingsSchema marks them load_only and dumps mail_*_password_set
    # booleans instead, and the settings update route treats empty/masked values
    # as "keep stored" — the settings GET must never return a stored secret
    # (the ai_backend_*_api_key columns follow the same rule since 2026-10-07).
    # The mail poller reads them from this ORM row directly, never from the
    # dumped settings dict. Enum-ish columns are validated in the schema
    # (house style — ai_backend_active_slot has no CHECK either).
    mail_ingest_enabled = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    mail_imap_host = Column(Text, nullable=True)
    mail_imap_port = Column(Integer, nullable=True)
    mail_imap_ssl = Column(Boolean, nullable=False, server_default=text('true'))
    mail_imap_username = Column(Text, nullable=True)
    mail_imap_password = Column(Text, nullable=True)
    mail_imap_folder = Column(Text, nullable=False, server_default=text("'INBOX'"))
    # NULL = polling disabled even when mail_ingest_enabled is on.
    mail_poll_interval_minutes = Column(Integer, nullable=True)
    mail_smtp_host = Column(Text, nullable=True)
    mail_smtp_port = Column(Integer, nullable=True)
    # 'tls' (implicit TLS), 'starttls', or 'none'.
    mail_smtp_security = Column(String(16), nullable=False, server_default=text("'tls'"))
    mail_smtp_username = Column(Text, nullable=True)
    mail_smtp_password = Column(Text, nullable=True)
    mail_smtp_from_addr = Column(Text, nullable=True)
    # Run ingested mail through the AI triage (IOC extraction + severity /
    # classification suggestion) before the alert is created. Fail-soft: any
    # AI error falls back to the matching rule's defaults, never blocks ingest.
    mail_ai_triage_enabled = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    # Master switch for the outbound notification email channel (Phase 5).
    email_notifications_enabled = Column(Boolean, default=False, nullable=False, server_default=text('false'))
    # Org-wide notification defaults (Phase 5). JSONB dict keyed by event type:
    # {"mention": {"in_app": true, "email": false}, ...}. NULL / missing keys
    # fall back to the code defaults (in-app on, email off). Per-user overrides
    # live in user_notification_preference.
    notification_defaults = Column(JSONB, nullable=True)


class Comments(db.Model):
    __tablename__ = "comments"

    comment_id = Column(BigInteger, primary_key=True)
    comment_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, server_default=text("gen_random_uuid()"),
                          nullable=False)
    comment_text = Column(Text)
    comment_date = Column(DateTime)
    comment_update_date = Column(DateTime)
    comment_user_id = Column(ForeignKey('user.id'))
    comment_case_id = Column(ForeignKey('cases.case_id'))
    comment_alert_id = Column(ForeignKey('alerts.alert_id'))

    user = relationship('User')
    case = relationship('Cases')
    alert = relationship('Alert')


class EventComments(db.Model):
    __tablename__ = "event_comments"

    id = Column(BigInteger, primary_key=True)
    comment_id = Column(ForeignKey('comments.comment_id'))
    comment_event_id = Column(ForeignKey('cases_events.event_id'))

    event = relationship('CasesEvent')
    comment = relationship('Comments')


class TaskComments(db.Model):
    __tablename__ = "task_comments"

    id = Column(BigInteger, primary_key=True)
    comment_id = Column(ForeignKey('comments.comment_id'))
    comment_task_id = Column(ForeignKey('case_tasks.id'))

    task = relationship('CaseTasks')
    comment = relationship('Comments')


class IocComments(db.Model):
    __tablename__ = "ioc_comments"

    id = Column(BigInteger, primary_key=True)
    comment_id = Column(ForeignKey('comments.comment_id'))
    comment_ioc_id = Column(ForeignKey('ioc.ioc_id'))

    ioc = relationship('Ioc')
    comment = relationship('Comments')


class AssetComments(db.Model):
    __tablename__ = "asset_comments"

    id = Column(BigInteger, primary_key=True)
    comment_id = Column(ForeignKey('comments.comment_id'))
    comment_asset_id = Column(ForeignKey('case_assets.asset_id'))

    asset = relationship('CaseAssets')
    comment = relationship('Comments')


class EvidencesComments(db.Model):
    __tablename__ = "evidence_comments"

    id = Column(BigInteger, primary_key=True)
    comment_id = Column(ForeignKey('comments.comment_id'))
    comment_evidence_id = Column(ForeignKey('case_received_file.id'))

    evidence = relationship('CaseReceivedFile')
    comment = relationship('Comments')


class NotesComments(db.Model):
    __tablename__ = "note_comments"

    id = Column(BigInteger, primary_key=True)
    comment_id = Column(ForeignKey('comments.comment_id'))
    comment_note_id = Column(ForeignKey('notes.note_id'))

    note = relationship('Notes')
    comment = relationship('Comments')


class IrisModule(db.Model):
    __tablename__ = "iris_module"

    id = Column(Integer, primary_key=True)
    added_by_id = Column(ForeignKey('user.id'), nullable=False)
    module_human_name = Column(Text)
    module_name = Column(Text)
    module_description = Column(Text)
    module_version = Column(Text)
    interface_version = Column(Text)
    date_added = Column(DateTime)
    is_active = Column(Boolean)
    has_pipeline = Column(Boolean)
    pipeline_args = Column(JSON)
    module_config = Column(JSON)
    module_type = Column(Text)

    user = relationship('User')


class IrisHook(db.Model):
    __tablename__ = "iris_hooks"

    id = Column(Integer, primary_key=True)
    hook_name = Column(Text)
    hook_description = Column(Text)


class IrisModuleHook(db.Model):
    __tablename__ = "iris_module_hooks"

    id = Column(BigInteger, primary_key=True)
    module_id = Column(ForeignKey('iris_module.id'), nullable=False)
    hook_id = Column(ForeignKey('iris_hooks.id'), nullable=False)
    is_manual_hook = Column(Boolean)
    manual_hook_ui_name = Column(Text)
    retry_on_fail = Column(Boolean)
    max_retry = Column(Integer)
    run_asynchronously = Column(Boolean)
    wait_till_return = Column(Boolean)

    module = relationship('IrisModule')
    hook = relationship('IrisHook')


class IrisReport(db.Model):
    __tablename__ = 'iris_reports'

    report_id = Column(db.Integer, Sequence("iris_reports_id_seq"), primary_key=True)
    case_id = Column(ForeignKey('cases.case_id'), nullable=False)
    report_title = Column(String(155))
    report_date = Column(DateTime)
    report_content = Column('report_content', JSON)
    user_id = Column(ForeignKey('user.id'))

    user = relationship('User')
    case = relationship('Cases')

    def __init__(self, case_id, report_title, report_date, report_content, user_id):
        self.case_id = case_id
        self.report_title = report_title
        self.report_date = report_date
        self.report_content = report_content
        self.user_id = user_id

    def save(self):
        # Create an engine and a session because this method
        # will be called from Celery thread and might cause
        # error if it uses the session context of the app
        engine = create_engine(app.config['SQLALCHEMY_DATABASE_URI'], connect_args=dict(PG_CONNECT_ARGS))
        Session = sessionmaker(bind=engine)
        session = Session()

        # inject self into db session
        session.add(self)

        # commit change and save the object
        session.commit()

        # Close session
        session.close()

        # Dispose engine
        engine.dispose()

        return self


class SavedFilter(db.Model):
    __tablename__ = 'saved_filters'

    filter_id = Column(BigInteger, primary_key=True)
    created_by = Column(ForeignKey('user.id'), nullable=False)
    filter_name = Column(Text, nullable=False)
    filter_description = Column(Text)
    filter_data = Column(JSON, nullable=False)
    filter_is_private = Column(Boolean, nullable=False)
    filter_type = Column(Text, nullable=False)

    user = relationship('User', foreign_keys=[created_by])


class ReviewStatus(db.Model):
    __tablename__ = 'review_status'

    id = Column(Integer, primary_key=True)
    status_name = Column(Text, nullable=False)


class CeleryTaskMeta(db.Model):
    __bind_key__ = 'iris_tasks'
    __tablename__ = 'celery_taskmeta'

    id = Column(BigInteger, Sequence('task_id_sequence'), primary_key=True)
    task_id = Column(String(155))
    status = Column(String(50))
    result = Column(LargeBinary)
    date_done = Column(DateTime)
    traceback = Column(Text)
    name = Column(String(155))
    args = Column(LargeBinary)
    kwargs = Column(LargeBinary)
    worker = Column(String(155))
    retries = Column(Integer)
    queue = Column(String(155))

    def __repr__(self):
        return str(self.id) + ' - ' + str(self.user)


def create_safe_attr(session, attribute_display_name, attribute_description, attribute_for, attribute_content):
    cat = CustomAttribute.query.filter(
        CustomAttribute.attribute_display_name == attribute_display_name,
        CustomAttribute.attribute_description == attribute_description,
        CustomAttribute.attribute_for == attribute_for
    ).first()

    if cat:
        return False
    else:
        instance = CustomAttribute()
        instance.attribute_display_name = attribute_display_name
        instance.attribute_description = attribute_description
        instance.attribute_for = attribute_for
        instance.attribute_content = attribute_content
        session.add(instance)
        session.commit()
        return True


class RuntimeSecret(db.Model):
    """Server-generated secrets that must be identical across every process.

    Exists so a deployment that never edited IRIS_SECRET_KEY does not run on the
    well-known placeholder shipped in .env.model / values.yaml / the EKS
    manifests. That value is public, and SECRET_KEY signs the session cookie, so
    anyone could forge a session for any user.

    Deliberately NOT a column on server_settings: that model is serialised by
    ServerSettingsSchema and round-tripped through the admin settings form, so a
    secret there could be exposed in an API response or overwritten by a save.

    Stored in the database rather than generated per process because the app runs
    as several containers (app / worker / ai_worker) and can scale to multiple
    replicas under the Helm chart. A per-process key would mean a session signed
    by one replica is rejected by the next, logging users out at random.

    UNIQUE on `name` lives on __table_args__ (not only in the migration) because
    IRIS runs db.create_all() from the ORM models BEFORE alembic; a constraint
    declared only in the migration would be skipped on a fresh install. It is
    also what makes first-boot generation race-safe: replicas start together, the
    first INSERT wins, and the losers re-read the winner's value.
    """
    __tablename__ = 'runtime_secret'
    __table_args__ = (
        UniqueConstraint('name', name='uq_runtime_secret_name'),
    )

    id = Column(Integer, primary_key=True)
    name = Column(Text, nullable=False)
    value = Column(Text, nullable=False)
    created_at = Column(DateTime, server_default=text('now()'))


class WarRoomTeamTemplate(db.Model):
    """iris-ng v2 (#115, Settings > War Room Teams): org-wide default
    @-mention teams. Every NEW war room (created or promoted) is seeded with
    one EMPTY team per enabled template, in sort order — the lead fills them.
    Existing rooms are never touched, and a seeded team is an ordinary
    WarRoomTeam afterwards (the room can delete it); templates are defaults,
    not enforcement. `name` follows the team-name rule (what people type
    after @) and is unique across templates.

    UNIQUE lives on __table_args__ because db.create_all() runs before
    alembic — a constraint declared only in the migration is skipped on a
    fresh install.
    """
    __tablename__ = 'war_room_team_template'
    __table_args__ = (
        UniqueConstraint('name', name='uq_war_room_team_template_name'),
    )

    id = Column(Integer, primary_key=True)
    name = Column(String(64), nullable=False)
    description = Column(Text, nullable=True)
    color = Column(String(16), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    sort_order = Column(Integer, nullable=False, default=0, server_default='0')
    created_at = Column(DateTime, server_default=text('now()'))
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


class AnnouncementBanner(db.Model):
    """iris-ng v2: top-of-app announcement banners (v3 parity, Settings >
    Banners). Published to every AUTHENTICATED user while active — maintenance
    notices, outages, announcements. Message is plain text, escaped at render;
    level drives the strip colour through a validated map on the client (a
    free-form value must never reach a style attribute).

    CHECK lives on __table_args__ (not only the migration) because IRIS runs
    db.create_all() before alembic — a constraint declared only in the
    migration is skipped on a fresh install.
    """
    __tablename__ = 'announcement_banner'
    __table_args__ = (
        CheckConstraint("level IN ('info', 'warning', 'danger')",
                        name='ck_announcement_banner_level'),
    )

    id = Column(Integer, primary_key=True)
    message = Column(Text, nullable=False)
    level = Column(Text, nullable=False, default='info', server_default='info')
    is_active = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    created_at = Column(DateTime, server_default=text('now()'))
    created_by = Column(ForeignKey('user.id'), nullable=True)


# --------------------------------------------------------------------------
# iris-ng 2026-11-07: the vulnerability catalogue (sidebar Intel -> Vulnerabilities)
# and its findings. Vocabularies in app.models.vulnerability_vocab - the CHECKs
# below are built from the same tuples the API validates with. Constraints live
# here (db.create_all() runs before alembic; the migration only covers installs
# where that did not happen).
# --------------------------------------------------------------------------
from app.models import vulnerability_vocab as _vv  # noqa: E402


class Vulnerability(db.Model):
    """One catalogue entry: a public CVE / GHSA / advisory identifier, or a
    private IRIS-VULN-YYYY-NNNN entry that never leaves this instance.
    The identifier is unique ignoring case; aliases (other identifiers of the
    same issue, and the identifiers of entries merged into this one) are kept
    unique by the business layer. `enrichment.cve_org` holds the last values
    synced from cve.org, so a later sync can tell a local edit from a stale value."""
    __tablename__ = 'vulnerability'

    vulnerability_id = Column(BigInteger, primary_key=True)
    vulnerability_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, nullable=False, unique=True,
                                server_default=text("gen_random_uuid()"))
    identifier = Column(Text, nullable=False)
    is_private = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    kind = Column(String(32), nullable=False, default='other', server_default='other')
    title = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    cvss_version = Column(String(8), nullable=True)
    cvss_vector = Column(Text, nullable=True)
    cvss_score = Column(Float, nullable=True)
    severity = Column(String(16), nullable=False, default='unknown', server_default='unknown')
    # True = severity follows the CVSS score; False = set by hand.
    severity_auto = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    epss_score = Column(Float, nullable=True)
    epss_percentile = Column(Float, nullable=True)
    epss_date = Column(Date, nullable=True)
    kev = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    kev_date_added = Column(Date, nullable=True)
    kev_due_date = Column(Date, nullable=True)
    kev_ransomware = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    exploit_maturity = Column(String(16), nullable=False, default='unknown', server_default='unknown')
    patch_availability = Column(String(16), nullable=False, default='unknown', server_default='unknown')
    cwes = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    affected_products = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    reference_urls = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    aliases = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    published_at = Column(Date, nullable=True)
    modified_at = Column(Date, nullable=True)
    tlp_id = Column(Integer, ForeignKey('tlp.tlp_id'), nullable=True)
    tags = Column(Text, nullable=True)
    source = Column(String(16), nullable=False, default='manual', server_default='manual')
    enrichment = Column(JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb"))
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id'), nullable=True)

    tlp = relationship('Tlp')
    created_by = relationship('User', foreign_keys=[created_by_id])
    updated_by = relationship('User', foreign_keys=[updated_by_id])

    __table_args__ = (
        Index('uq_vulnerability_identifier', func.upper(identifier), unique=True),
        CheckConstraint(_vv.sql_in('kind', _vv.KINDS), name='ck_vulnerability_kind'),
        CheckConstraint(_vv.sql_in('severity', _vv.SEVERITIES), name='ck_vulnerability_severity'),
        CheckConstraint("cvss_version IS NULL OR " + _vv.sql_in('cvss_version', _vv.CVSS_VERSIONS),
                        name='ck_vulnerability_cvss_version'),
        CheckConstraint("cvss_score IS NULL OR (cvss_score >= 0 AND cvss_score <= 10)",
                        name='ck_vulnerability_cvss_score'),
        CheckConstraint("epss_score IS NULL OR (epss_score >= 0 AND epss_score <= 1)",
                        name='ck_vulnerability_epss_score'),
        CheckConstraint("epss_percentile IS NULL OR (epss_percentile >= 0 AND epss_percentile <= 1)",
                        name='ck_vulnerability_epss_percentile'),
        CheckConstraint(_vv.sql_in('exploit_maturity', _vv.EXPLOIT_MATURITIES),
                        name='ck_vulnerability_exploit_maturity'),
        CheckConstraint(_vv.sql_in('patch_availability', _vv.PATCH_AVAILABILITIES),
                        name='ck_vulnerability_patch_availability'),
        CheckConstraint(_vv.sql_in('source', _vv.SOURCES), name='ck_vulnerability_source'),
    )


class VulnerabilityFinding(db.Model):
    """A vulnerability recorded against something we look after: one of a
    case's assets (case_id + asset_id) or a customer-asset registry entry.
    Status vocabularies follow CISA VEX; the remediation group (open / fixed /
    dismissed) is derived, never stored. Deleting the case, the case asset,
    the registry entry or the catalogue entry deletes its findings."""
    __tablename__ = 'vulnerability_finding'

    finding_id = Column(BigInteger, primary_key=True)
    finding_uuid = Column(UUID(as_uuid=True), default=uuid.uuid4, nullable=False, unique=True,
                          server_default=text("gen_random_uuid()"))
    vulnerability_id = Column(BigInteger, ForeignKey('vulnerability.vulnerability_id', ondelete='CASCADE'),
                              nullable=False, index=True)
    scope = Column(String(16), nullable=False)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=True, index=True)
    asset_id = Column(BigInteger, ForeignKey('case_assets.asset_id', ondelete='CASCADE'), nullable=True,
                      index=True)
    customer_asset_id = Column(BigInteger, ForeignKey('customer_asset.id', ondelete='CASCADE'), nullable=True,
                               index=True)
    remediation_status = Column(String(24), nullable=False, default='under-analysis',
                                server_default='under-analysis')
    not_affected_justification = Column(String(64), nullable=True)
    status_reason = Column(Text, nullable=True)
    exploitation_status = Column(String(16), nullable=False, default='unknown', server_default='unknown')
    exploited_at = Column(DateTime, nullable=True)
    detection_source = Column(Text, nullable=True)
    detected_at = Column(DateTime, nullable=True)
    component = Column(Text, nullable=True)
    installed_version = Column(Text, nullable=True)
    fixed_version = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    due_date = Column(Date, nullable=True)
    verified_at = Column(DateTime, nullable=True)
    verified_by_id = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    verification_method = Column(Text, nullable=True)
    owner_id = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    # iris-ng 2026-11-07: the approved war-room decision a case finding cites (a risk acceptance, for
    # example) - the same rule as an asset flag that requires a decision. SET NULL when the room goes.
    decision_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='SET NULL'), nullable=True,
                         index=True)

    vulnerability = relationship('Vulnerability')
    case = relationship('Cases')
    asset = relationship('CaseAssets')
    customer_asset = relationship('CustomerAsset')
    owner = relationship('User', foreign_keys=[owner_id])
    verified_by = relationship('User', foreign_keys=[verified_by_id])
    decision = relationship('WarRoomDecision', foreign_keys=[decision_id])

    __table_args__ = (
        CheckConstraint(_vv.sql_in('scope', _vv.FINDING_SCOPES), name='ck_vulnerability_finding_scope_value'),
        CheckConstraint("(scope = 'case' AND case_id IS NOT NULL AND asset_id IS NOT NULL"
                        " AND customer_asset_id IS NULL)"
                        " OR (scope = 'registry' AND customer_asset_id IS NOT NULL AND case_id IS NULL"
                        " AND asset_id IS NULL)", name='ck_vulnerability_finding_anchor'),
        CheckConstraint(_vv.sql_in('remediation_status', _vv.REMEDIATION_STATUSES),
                        name='ck_vulnerability_finding_remediation'),
        CheckConstraint("not_affected_justification IS NULL OR "
                        + _vv.sql_in('not_affected_justification', _vv.VEX_JUSTIFICATIONS),
                        name='ck_vulnerability_finding_justification'),
        CheckConstraint(_vv.sql_in('exploitation_status', _vv.EXPLOITATION_STATUSES),
                        name='ck_vulnerability_finding_exploitation'),
        # One finding per vulnerability and anchor (a case asset or a registry entry).
        Index('uq_vulnerability_finding_case_asset', 'vulnerability_id', 'asset_id', unique=True,
              postgresql_where=text('asset_id IS NOT NULL')),
        Index('uq_vulnerability_finding_registry', 'vulnerability_id', 'customer_asset_id', unique=True,
              postgresql_where=text('customer_asset_id IS NOT NULL')),
    )


class VulnerabilityFindingChange(db.Model):
    """Audit rows for a finding (like customer_asset_change): one row per
    changed field; field 'created' marks the creation."""
    __tablename__ = 'vulnerability_finding_change'

    id = Column(BigInteger, primary_key=True)
    finding_id = Column(BigInteger, ForeignKey('vulnerability_finding.finding_id', ondelete='CASCADE'),
                        nullable=False, index=True)
    field = Column(String(64), nullable=False)
    old_value = Column(Text, nullable=True)
    new_value = Column(Text, nullable=True)
    changed_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    changed_at = Column(DateTime, nullable=False, server_default=text('now()'))

    changed_by_user = relationship('User')


class VulnerabilityFindingEvent(db.Model):
    """A case finding's link to a timeline event of the same case."""
    __tablename__ = 'vulnerability_finding_event'

    finding_id = Column(BigInteger, ForeignKey('vulnerability_finding.finding_id', ondelete='CASCADE'),
                        primary_key=True)
    event_id = Column(BigInteger, ForeignKey('cases_events.event_id', ondelete='CASCADE'), primary_key=True,
                      index=True)


class VulnerabilityFindingIoc(db.Model):
    """A case finding's link to an IOC of the same case."""
    __tablename__ = 'vulnerability_finding_ioc'

    finding_id = Column(BigInteger, ForeignKey('vulnerability_finding.finding_id', ondelete='CASCADE'),
                        primary_key=True)
    ioc_id = Column(BigInteger, ForeignKey('ioc.ioc_id', ondelete='CASCADE'), primary_key=True, index=True)


class WarRoomVulnerability(db.Model):
    """A catalogue entry a war room tracks, with the room's note on it."""
    __tablename__ = 'war_room_vulnerability'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    vulnerability_id = Column(BigInteger, ForeignKey('vulnerability.vulnerability_id', ondelete='CASCADE'),
                              nullable=False, index=True)
    note = Column(Text, nullable=True)
    added_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    added_at = Column(DateTime, nullable=False, server_default=text('now()'))

    vulnerability = relationship('Vulnerability')
    added_by_user = relationship('User')

    __table_args__ = (
        UniqueConstraint('room_id', 'vulnerability_id', name='uq_war_room_vulnerability'),
    )


# ------------------------------------------------------------------------------------------------------------------
# iris-ng 2026-11-07: asset flags (Settings -> Asset flags; set on case assets), war-room decisions (the register a
# flag that "requires a decision" cites) and the war-room Board's layout. One vocabulary: app/models/asset_flag_vocab.py.
from app.models import asset_flag_vocab as _af  # noqa: E402


class AssetFlag(db.Model):
    """A status flag an administrator defines (name, colour, icon, kind) and analysts set on case assets.
    Different from tags: a managed list, with a kind (status / done / exception) the war-room Board counts,
    optional reason / decision requirements, and a change history per asset."""
    __tablename__ = 'asset_flag'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(64), nullable=False)
    description = Column(Text, nullable=True)
    color = Column(String(16), nullable=False, default='slate', server_default=text("'slate'"))
    icon = Column(String(32), nullable=False, default='flag', server_default=text("'flag'"))
    kind = Column(String(16), nullable=False, default='status', server_default=text("'status'"))
    requires_reason = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    requires_decision = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    sort_order = Column(Integer, nullable=False, default=0, server_default=text('0'))
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = (
        Index('uq_asset_flag_name', func.lower(name), unique=True),
        CheckConstraint(_af.sql_in('color', _af.COLORS), name='ck_asset_flag_color'),
        CheckConstraint(_af.sql_in('icon', _af.ICONS), name='ck_asset_flag_icon'),
        CheckConstraint(_af.sql_in('kind', _af.KINDS), name='ck_asset_flag_kind'),
    )


class CaseAssetFlag(db.Model):
    """A flag set on one case asset (at most once). `decision_id` is the approved war-room decision a flag
    that requires one cites; a deleted decision cannot be cited any more (the business layer refuses to
    delete a decision a flag cites), the SET NULL only guards the database."""
    __tablename__ = 'case_asset_flag'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    asset_id = Column(BigInteger, ForeignKey('case_assets.asset_id', ondelete='CASCADE'), nullable=False,
                      index=True)
    flag_id = Column(BigInteger, ForeignKey('asset_flag.id', ondelete='CASCADE'), nullable=False, index=True)
    reason = Column(Text, nullable=True)
    decision_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='SET NULL'), nullable=True,
                         index=True)
    set_at = Column(DateTime, nullable=False, server_default=text('now()'))
    set_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    flag = relationship('AssetFlag')

    __table_args__ = (
        UniqueConstraint('asset_id', 'flag_id', name='uq_case_asset_flag'),
    )


class CaseAssetFlagChange(db.Model):
    """History of an asset's flags: set / updated (reason or decision changed) / cleared, by whom, when, why.
    The flag's name is kept, so the history reads the same after the flag is renamed or deleted."""
    __tablename__ = 'case_asset_flag_change'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    asset_id = Column(BigInteger, ForeignKey('case_assets.asset_id', ondelete='CASCADE'), nullable=False,
                      index=True)
    flag_id = Column(BigInteger, ForeignKey('asset_flag.id', ondelete='SET NULL'), nullable=True)
    flag_name = Column(String(64), nullable=False)
    action = Column(String(16), nullable=False)
    reason = Column(Text, nullable=True)
    decision_id = Column(BigInteger, nullable=True)
    decision_ref = Column(String(32), nullable=True)
    changed_by = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    changed_at = Column(DateTime, nullable=False, server_default=text('now()'))

    __table_args__ = (
        CheckConstraint(_af.sql_in('action', _af.FLAG_ACTIONS), name='ck_case_asset_flag_change_action'),
    )


class WarRoomDecision(db.Model):
    """A war-room decision (the register on the room's Decisions tab): D-<number> per room, title, rationale,
    owner, target date, optional approvers who vote, what it applies to (the whole room, or chosen cases /
    assets of the attached cases), implementation, and the decision it supersedes. Status: proposed ->
    approved / rejected (every approver approves / one rejects; with no approver a lead or the owner sets it),
    approved -> superseded when a decision superseding it is approved."""
    __tablename__ = 'war_room_decision'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    number = Column(Integer, nullable=False)
    title = Column(String(256), nullable=False)
    rationale = Column(Text, nullable=True)
    status = Column(String(16), nullable=False, default='proposed', server_default=text("'proposed'"))
    owner_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    target_at = Column(DateTime, nullable=True)
    decided_at = Column(DateTime, nullable=True)
    implemented_at = Column(DateTime, nullable=True)
    implemented_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    supersedes_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='SET NULL'), nullable=True)
    chat_message_id = Column(BigInteger, ForeignKey('war_room_message.id', ondelete='SET NULL'), nullable=True,
                             index=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    owner = relationship('User', foreign_keys=[owner_id])

    __table_args__ = (
        UniqueConstraint('room_id', 'number', name='uq_war_room_decision_number'),
        CheckConstraint(_af.sql_in('status', _af.DECISION_STATUSES), name='ck_war_room_decision_status'),
    )


class WarRoomDecisionApprover(db.Model):
    """A room member who must approve a decision, and their verdict."""
    __tablename__ = 'war_room_decision_approver'

    decision_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='CASCADE'), primary_key=True)
    user_id = Column(BigInteger, ForeignKey('user.id', ondelete='CASCADE'), primary_key=True)
    verdict = Column(String(16), nullable=False, default='pending', server_default=text("'pending'"))
    voted_at = Column(DateTime, nullable=True)

    __table_args__ = (
        CheckConstraint(_af.sql_in('verdict', _af.VERDICTS), name='ck_war_room_decision_approver_verdict'),
    )


class WarRoomDecisionCase(db.Model):
    """A case a decision applies to (no case and no asset = the whole war room)."""
    __tablename__ = 'war_room_decision_case'

    decision_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='CASCADE'), primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), primary_key=True, index=True)


class WarRoomDecisionAsset(db.Model):
    """A case asset a decision applies to."""
    __tablename__ = 'war_room_decision_asset'

    decision_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='CASCADE'), primary_key=True)
    asset_id = Column(BigInteger, ForeignKey('case_assets.asset_id', ondelete='CASCADE'), primary_key=True,
                      index=True)


class WarRoomDecisionEvent(db.Model):
    """A decision's trail (proposed, votes, outcome, implementation...). The room stream derives its decision
    lines from these rows, like every other system line."""
    __tablename__ = 'war_room_decision_event'

    id = Column(BigInteger, primary_key=True)
    decision_id = Column(BigInteger, ForeignKey('war_room_decision.id', ondelete='CASCADE'), nullable=False,
                         index=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    action = Column(String(24), nullable=False)
    detail = Column(Text, nullable=True)
    user_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    at = Column(DateTime, nullable=False, server_default=text('now()'))

    __table_args__ = (
        CheckConstraint(_af.sql_in('action', _af.DECISION_EVENTS), name='ck_war_room_decision_event_action'),
    )


class WarRoomBoard(db.Model):
    """The room's Board layout, set by a lead for everyone (no row = the default board). `widgets` is the
    validated list [{id, type, column, title, options}]; personal hide / reorder stays in each browser."""
    __tablename__ = 'war_room_board'

    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), primary_key=True)
    widgets = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


# --------------------------------------------------------------------------------------------- the Stream
# iris-ng 2026-11-08: the war-room Stream in three columns (Conversation, chat, Activity), its room
# activity log, each person's Activity settings, topics, reactions, followed threads and attached files.
from app.models import war_room_stream_vocab as _sv  # noqa: E402


class WarRoomActivity(db.Model):
    """The room's activity log: one row per change in the room (members, teams, notes, tasks, timelines,
    SitReps, cases attached / detached...), with who made it. Written by the session listener in
    app.business.war_room_activity; `kind` is the stream kind the row shows as, `activity_type` is
    `<family>.<verb>`. An actor of NULL is IRIS itself (a worker, an automatic step)."""
    __tablename__ = 'war_room_activity'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False)
    kind = Column(String(24), nullable=False)
    activity_type = Column(String(48), nullable=False)
    body = Column(Text, nullable=False)
    actor_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    actor_guest_id = Column(BigInteger, ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    ref_type = Column(String(32), nullable=True)
    ref_id = Column(BigInteger, nullable=True)
    ref_case_id = Column(Integer, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))

    __table_args__ = (
        CheckConstraint(_sv.sql_in('kind', _sv.ACTIVITY_KINDS), name='ck_war_room_activity_kind'),
        Index('ix_war_room_activity_room_created', 'room_id', 'created_at'),
    )


class WarRoomStreamPref(db.Model):
    """A user's Activity settings (where each lane goes, fold, quiet mode, mutes); one row per user,
    applied in every war room. Normalised by war_room_stream_vocab.normalise_prefs on read and write."""
    __tablename__ = 'war_room_stream_pref'

    user_id = Column(BigInteger, ForeignKey('user.id', ondelete='CASCADE'), primary_key=True)
    prefs = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    updated_at = Column(DateTime, nullable=True)


class WarRoomTopic(db.Model):
    """A chat topic of a room (# Main is the one every room has and the only one that cannot be
    archived). Messages keep the topic NAME in `war_room_message.topic`; this row carries its state.
    An archived topic is read-only."""
    __tablename__ = 'war_room_topic'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False)
    name = Column(String(64), nullable=False)
    created_by = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_by_guest_id = Column(BigInteger, ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    archived_at = Column(DateTime, nullable=True)
    archived_by = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    archived_by_guest_id = Column(BigInteger, ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = (
        UniqueConstraint('room_id', 'name', name='uq_war_room_topic_room_name'),
    )


class WarRoomMessageReaction(db.Model):
    """An emoji reaction to a chat message, by a user OR a guest (exactly one)."""
    __tablename__ = 'war_room_message_reaction'

    id = Column(BigInteger, primary_key=True)
    message_id = Column(BigInteger, ForeignKey('war_room_message.id', ondelete='CASCADE'), nullable=False,
                        index=True)
    user_id = Column(BigInteger, ForeignKey('user.id', ondelete='CASCADE'), nullable=True)
    guest_id = Column(BigInteger, ForeignKey('war_room_guest.id', ondelete='CASCADE'), nullable=True)
    emoji = Column(String(32), nullable=False)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))

    __table_args__ = (
        UniqueConstraint('message_id', 'user_id', 'emoji', name='uq_war_room_message_reaction_user'),
        Index('uq_war_room_message_reaction_guest', 'message_id', 'guest_id', 'emoji', unique=True,
              postgresql_where=text('guest_id IS NOT NULL')),
        CheckConstraint('(user_id IS NULL) <> (guest_id IS NULL)', name='ck_war_room_message_reaction_actor'),
    )


class WarRoomThreadFollow(db.Model):
    """Who follows a thread (its root message): followers hear about every reply. The author of the root
    and everyone who replies follow it automatically; `following` false keeps an explicit unfollow."""
    __tablename__ = 'war_room_thread_follow'

    id = Column(BigInteger, primary_key=True)
    message_id = Column(BigInteger, ForeignKey('war_room_message.id', ondelete='CASCADE'), nullable=False,
                        index=True)
    user_id = Column(BigInteger, ForeignKey('user.id', ondelete='CASCADE'), nullable=True)
    guest_id = Column(BigInteger, ForeignKey('war_room_guest.id', ondelete='CASCADE'), nullable=True)
    following = Column(Boolean, nullable=False, server_default=text('true'))
    updated_at = Column(DateTime, nullable=False, server_default=text('now()'))

    __table_args__ = (
        UniqueConstraint('message_id', 'user_id', name='uq_war_room_thread_follow_user'),
        Index('uq_war_room_thread_follow_guest', 'message_id', 'guest_id', unique=True,
              postgresql_where=text('guest_id IS NOT NULL')),
        CheckConstraint('(user_id IS NULL) <> (guest_id IS NULL)', name='ck_war_room_thread_follow_actor'),
    )


class WarRoomStagedObject(db.Model):
    """iris-ng 2026-11-08: an asset or an IOC waiting in a war room's staging inbox (the Scope's Staging tab),
    with the attached cases it is proposed for. `payload` holds the fields a case asset / IOC is created from
    (asset: asset_name, asset_type_id, asset_description, asset_ip, asset_domain, asset_tags,
    asset_compromise_status_id, analysis_status_id; IOC: ioc_value, ioc_type_id, ioc_tlp_id, ioc_description,
    ioc_tags). A push creates it in the cases through their own create paths; the row goes once every target
    case holds it."""
    __tablename__ = 'war_room_staged_object'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    kind = Column(String(8), nullable=False)
    payload = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    target_case_ids = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    note = Column(Text, nullable=True)
    created_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    updated_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    updated_at = Column(DateTime, nullable=True)

    creator = relationship('User', foreign_keys=[created_by])
    editor = relationship('User', foreign_keys=[updated_by])

    __table_args__ = (
        CheckConstraint(_af.sql_in('kind', _af.SCOPE_STAGED_KINDS),
                        name='ck_war_room_staged_object_kind'),
    )


class WarRoomRegistryAsset(db.Model):
    """iris-ng 2026-11-08: a customer-registry asset (the Assets Manager) put in a war room's scope, with or
    without one of the room's cases. Shown to users with access to its customer (counted for the others); a
    push copies it into an attached case as a case asset. Detaching keeps it in the registry."""
    __tablename__ = 'war_room_registry_asset'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    customer_asset_id = Column(BigInteger, ForeignKey('customer_asset.id', ondelete='CASCADE'), nullable=False,
                               index=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='SET NULL'), nullable=True)
    note = Column(Text, nullable=True)
    added_by = Column(BigInteger, ForeignKey('user.id'), nullable=True)
    added_at = Column(DateTime, nullable=False, server_default=text('now()'))

    customer_asset = relationship('CustomerAsset')
    adder = relationship('User', foreign_keys=[added_by])

    __table_args__ = (
        UniqueConstraint('room_id', 'customer_asset_id', name='uq_war_room_registry_asset'),
    )


class WarRoomFile(db.Model):
    """A file attached to the room's chat. Stored on disk under DATASTORE_PATH/war-rooms/room-<id>/
    wrf-<uuid>; `mime_type` is an image type only when the first bytes say so (never the declared type)."""
    __tablename__ = 'war_room_file'

    id = Column(BigInteger, primary_key=True)
    room_id = Column(BigInteger, ForeignKey('war_room.id', ondelete='CASCADE'), nullable=False, index=True)
    file_uuid = Column(UUID(as_uuid=True), nullable=False, default=uuid.uuid4,
                       server_default=text('gen_random_uuid()'))
    filename = Column(Text, nullable=False)
    mime_type = Column(String(128), nullable=False)
    size = Column(BigInteger, nullable=False)
    sha256 = Column(String(64), nullable=False)
    uploaded_by = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    uploaded_by_guest_id = Column(BigInteger, ForeignKey('war_room_guest.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))


# ----------------------------------------------------------------------------------------- custom dashboards
# iris-ng 2026-11-09: a user's dashboards of widgets (models.custom_dashboard_vocab). The built-in ones (Statistics)
# are code, never rows.


class CustomDashboard(db.Model):
    """A dashboard: sections of widgets, a filter bar and a default range (`definition`, validated by
    business.custom_dashboards). Its owner (and a server administrator) edits it; `is_shared` shows it to every
    user, read-only. Each viewer's figures cover only what that viewer may open."""
    __tablename__ = 'custom_dashboard'

    id = Column(BigInteger, primary_key=True)
    dashboard_uuid = Column(UUID(as_uuid=True), nullable=False, unique=True, default=uuid.uuid4,
                            server_default=text('gen_random_uuid()'))
    name = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    owner_id = Column(BigInteger, ForeignKey('user.id'), nullable=False, index=True)
    is_shared = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    definition = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    updated_at = Column(DateTime, nullable=False, server_default=text('now()'))

    owner = relationship('User', foreign_keys=[owner_id])


def _tutorial_audience_check():
    from app.models.tutorial_vocab import AUDIENCES
    return "audience IN (%s)" % ', '.join("'%s'" % a for a in AUDIENCES)


class Tutorial(db.Model):
    """iris-ng 2026-11-10: a tutorial written on this server (models.tutorial_vocab, validated by business.tutorials).
    A row with `builtin_key` is this server's version of a built-in tutorial: it replaces the built-in for everyone
    while published and hides it while not; deleting the row brings the built-in back. A row without one is a team
    tutorial. Server administrators edit them; every signed-in user runs the published ones meant for them."""
    __tablename__ = 'tutorial'

    id = Column(BigInteger, primary_key=True)
    builtin_key = Column(String(64), nullable=True)
    title = Column(Text, nullable=False)
    summary = Column(Text, nullable=True)
    duration = Column(String(24), nullable=True)
    audience = Column(String(16), nullable=False, default='everyone', server_default=text("'everyone'"))
    steps = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    published = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    created_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    updated_by = Column(ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=False, server_default=text('now()'))

    creator = relationship('User', foreign_keys=[created_by])
    updater = relationship('User', foreign_keys=[updated_by])

    __table_args__ = (
        UniqueConstraint('builtin_key', name='uq_tutorial_builtin_key'),
        CheckConstraint(_tutorial_audience_check(), name='ck_tutorial_audience'),
    )


class TutorialProgress(db.Model):
    """iris-ng 2026-11-10: one row per user and tutorial (`tutorial_ref`: builtin-<key>, team-<id>, or 'preview' for
    the editor's Try it): whether they completed it and, while it runs, where they are. At most one row per user runs
    (the partial unique index). `snapshot` is the tutorial as it was when the run started, so an edit never moves a
    learner mid-run; `vars` holds the values the run captured ({caseId}...). Personal state: it goes with the user."""
    __tablename__ = 'tutorial_progress'

    id = Column(BigInteger, primary_key=True)
    user_id = Column(ForeignKey('user.id', ondelete='CASCADE'), nullable=False, index=True)
    tutorial_ref = Column(String(80), nullable=False)
    running = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    minimized = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    run_seq = Column(Integer, nullable=False, default=0, server_default=text('0'))
    step = Column(Integer, nullable=False, default=0, server_default=text('0'))
    vars = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    snapshot = Column(JSONB, nullable=True)
    started_at = Column(DateTime, nullable=True)
    updated_at = Column(DateTime, nullable=False, server_default=text('now()'))
    completed_at = Column(DateTime, nullable=True)

    __table_args__ = (
        UniqueConstraint('user_id', 'tutorial_ref', name='uq_tutorial_progress_user_ref'),
        Index('uq_tutorial_progress_running', 'user_id', unique=True, postgresql_where=text('running')),
    )


# iris-ng 2026-12-03: the case Graph tab - relation types and the relations drawn between a case's objects.
from app.models import graph_relation_vocab as _gv  # noqa: E402


class GraphRelationType(db.Model):
    """A relation type analysts draw between a case's objects on the Graph tab (iris-ng 2026-12-03): its label, its
    identifier (`name`, used by the API and the exports), whether it has a direction, how it is drawn (colour, line
    style) and the STIX 2.1 relationship_type it exports as. `builtin_key` marks the fifteen built-ins (the migration
    seeds them, the boot re-seeds a missing one): they can be edited (not their name) and reordered, never deleted."""
    __tablename__ = 'graph_relation_type'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(64), nullable=False)
    label = Column(String(64), nullable=False)
    description = Column(Text, nullable=True)
    directed = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    color = Column(String(16), nullable=False, default='slate', server_default=text("'slate'"))
    line_style = Column(String(16), nullable=False, default='solid', server_default=text("'solid'"))
    stix_relationship = Column(String(64), nullable=False, default='related-to', server_default=text("'related-to'"))
    sort_order = Column(Integer, nullable=False, default=0, server_default=text('0'))
    builtin_key = Column(String(64), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = (
        UniqueConstraint('name', name='uq_graph_relation_type_name'),
        UniqueConstraint('builtin_key', name='uq_graph_relation_type_builtin'),
        Index('uq_graph_relation_type_label', func.lower(label), unique=True),
        CheckConstraint(_gv.NAME_CHECK, name='ck_graph_relation_type_name'),
        CheckConstraint(_gv.STIX_CHECK, name='ck_graph_relation_type_stix'),
        CheckConstraint(_gv.sql_in('color', _gv.COLOR_NAMES), name='ck_graph_relation_type_color'),
        CheckConstraint(_gv.sql_in('line_style', _gv.LINE_STYLES), name='ck_graph_relation_type_line'),
    )


class CaseGraphNode(db.Model):
    """A free node of the case Graph tab (iris-ng 2026-12-05): something the analyst knows about that the case does not
    record as an asset or an IOC - a threat actor, attacker infrastructure, an account, a person, an organisation, a
    location, malware or a tool. Relations to and from it are stored like any other (case_graph_relation's node
    ends); deleting it, or the case, deletes them in the database itself. A kind and a label (ignoring case) are not
    repeated in one case."""
    __tablename__ = 'case_graph_node'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    kind = Column(String(32), nullable=False, default='other', server_default=text("'other'"))
    label = Column(String(_gv.NODE_LABEL_MAX), nullable=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = (
        Index('uq_case_graph_node_label', 'case_id', 'kind', func.lower(label), unique=True),
        CheckConstraint(_gv.sql_in('kind', _gv.NODE_KIND_NAMES), name='ck_case_graph_node_kind'),
        CheckConstraint("length(btrim(label)) > 0", name='ck_case_graph_node_label'),
    )


class CaseGraphRelation(db.Model):
    """A typed relation between two of a case's objects, drawn on the Graph tab: an asset, an IOC or (iris-ng
    2026-12-05) a free node of the graph at each end.

    Each end is one of three foreign keys (an asset, an IOC or a free node - exactly one), so deleting the object or
    the case deletes the relation in the database itself, whatever path deleted them. A relation of an undirected
    type is stored once, its ends in a fixed order (business/case_graph.py). `origin` says who made it, `status`
    whether it is accepted, waiting for review (a suggestion) or rejected (kept so it is not suggested again)."""
    __tablename__ = 'case_graph_relation'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    type_id = Column(BigInteger, ForeignKey('graph_relation_type.id', ondelete='RESTRICT'), nullable=False,
                     index=True)
    source_asset_id = Column(BigInteger, ForeignKey('case_assets.asset_id', ondelete='CASCADE'), nullable=True,
                             index=True)
    source_ioc_id = Column(BigInteger, ForeignKey('ioc.ioc_id', ondelete='CASCADE'), nullable=True, index=True)
    source_node_id = Column(BigInteger, ForeignKey('case_graph_node.id', ondelete='CASCADE'), nullable=True,
                            index=True)
    target_asset_id = Column(BigInteger, ForeignKey('case_assets.asset_id', ondelete='CASCADE'), nullable=True,
                             index=True)
    target_ioc_id = Column(BigInteger, ForeignKey('ioc.ioc_id', ondelete='CASCADE'), nullable=True, index=True)
    target_node_id = Column(BigInteger, ForeignKey('case_graph_node.id', ondelete='CASCADE'), nullable=True,
                            index=True)
    origin = Column(String(16), nullable=False, default='analyst', server_default=text("'analyst'"))
    status = Column(String(16), nullable=False, default='accepted', server_default=text("'accepted'"))
    confidence = Column(Integer, nullable=True)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    reviewed_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    relation_type = relationship('GraphRelationType')
    # the ORM relationships of the node ends (lesson 172: a new FK column comes with its relationship)
    source_node = relationship('CaseGraphNode', foreign_keys=[source_node_id], passive_deletes=True)
    target_node = relationship('CaseGraphNode', foreign_keys=[target_node_id], passive_deletes=True)

    __table_args__ = (
        Index('uq_case_graph_relation_ends', 'case_id', 'type_id',
              func.coalesce(source_asset_id, 0), func.coalesce(source_ioc_id, 0), func.coalesce(source_node_id, 0),
              func.coalesce(target_asset_id, 0), func.coalesce(target_ioc_id, 0), func.coalesce(target_node_id, 0),
              unique=True),
        CheckConstraint(_gv.END_CHECK % {'end': 'source'}, name='ck_case_graph_relation_source_end'),
        CheckConstraint(_gv.END_CHECK % {'end': 'target'}, name='ck_case_graph_relation_target_end'),
        CheckConstraint('source_asset_id IS NULL OR target_asset_id IS NULL OR source_asset_id <> target_asset_id',
                        name='ck_case_graph_relation_asset_loop'),
        CheckConstraint('source_ioc_id IS NULL OR target_ioc_id IS NULL OR source_ioc_id <> target_ioc_id',
                        name='ck_case_graph_relation_ioc_loop'),
        CheckConstraint('source_node_id IS NULL OR target_node_id IS NULL OR source_node_id <> target_node_id',
                        name='ck_case_graph_relation_node_loop'),
        CheckConstraint(_gv.sql_in('origin', _gv.ORIGINS), name='ck_case_graph_relation_origin'),
        CheckConstraint(_gv.sql_in('status', _gv.STATUSES), name='ck_case_graph_relation_status'),
        CheckConstraint('confidence IS NULL OR (confidence >= 0 AND confidence <= 100)',
                        name='ck_case_graph_relation_confidence'),
    )


class CaseGraphRelationEvent(db.Model):
    """A timeline event that supports a stored relation (iris-ng 2026-12-04): picked when the relation is drawn or
    edited, or copied from the timeline when an analyst materialises a derived "Seen together" pair. Deleting the
    relation or the event deletes the row in the database itself."""
    __tablename__ = 'case_graph_relation_event'

    relation_id = Column(BigInteger, ForeignKey('case_graph_relation.id', ondelete='CASCADE'), primary_key=True)
    event_id = Column(BigInteger, ForeignKey('cases_events.event_id', ondelete='CASCADE'), primary_key=True,
                      index=True)


class CaseGraphView(db.Model):
    """A saved view of the case Graph tab (iris-ng 2026-12-05), shared with the case: its layers, layout, grouping,
    overlays, search, time window, the objects added or hidden by hand and the pinned positions (`view`, re-derived by
    business/case_graph_views.py before it is stored). Every reader of the case lists and opens them; the author or
    anyone with full access changes one. At most one per case is its default (the partial unique index)."""
    __tablename__ = 'case_graph_view'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    name = Column(String(_gv.VIEW_NAME_MAX), nullable=False)
    view = Column(JSONB, nullable=False)
    is_default = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    created_at = Column(DateTime, nullable=False, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = (
        Index('uq_case_graph_view_name', 'case_id', func.lower(name), unique=True),
        Index('uq_case_graph_view_default', 'case_id', unique=True, postgresql_where=text('is_default')),
        CheckConstraint("length(btrim(name)) > 0", name='ck_case_graph_view_name'),
    )


def _webhook_checks(table):
    return tuple(CheckConstraint(condition, name=name) for name, condition in webhook_vocab.CHECKS[table])


class Webhook(db.Model):
    """One of IRIS's own webhooks (iris-ng 2026-12-14; Settings -> Webhooks): when one of `events` happens (and
    `conditions` hold) IRIS sends a request to `url`. Every send is a `webhook_delivery` row.

    `headers` / `query_values` = [{name, value, secret}]; a secret one's value, `auth_secret` and `signing_secret` hold
    `iris_engine/webhooks/secret_box.py`'s ciphertext and are never returned by the API. The address is shown to server
    administrators only: many services put their key in it. `hold_until` = the receiver failed, nothing is sent
    before (`hold_count` holds in a row, each longer); `first_failed_at` = the first failure of a row of failures,
    copied to `failing_since` once the webhook counts as failing, which drives the one alert per outage. `legacy` =
    where an imported one came from. Vocabulary and CHECKs: `models/webhook_vocab.py`."""
    __tablename__ = 'webhook'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(webhook_vocab.NAME_MAX), nullable=False)
    description = Column(Text, nullable=True)
    is_enabled = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    events = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    conditions = Column(JSONB(none_as_null=True), nullable=True)
    method = Column(String(8), nullable=False, default='POST', server_default=text("'POST'"))
    url = Column(Text, nullable=False)
    query_values = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    headers = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    auth_type = Column(String(16), nullable=False, default='none', server_default=text("'none'"))
    auth_username = Column(Text, nullable=True)
    auth_secret = Column(Text, nullable=True)
    signing_secret = Column(Text, nullable=True)
    body_mode = Column(String(16), nullable=False, default='event', server_default=text("'event'"))
    body_template = Column(Text, nullable=True)
    content_type = Column(String(webhook_vocab.CONTENT_TYPE_MAX), nullable=True)
    verify_tls = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    use_proxy = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    timeout_seconds = Column(Integer, nullable=False, default=webhook_vocab.TIMEOUT_DEFAULT,
                             server_default=text(str(webhook_vocab.TIMEOUT_DEFAULT)))
    retry_for = Column(String(8), nullable=False, default=webhook_vocab.DEFAULT_RETRY,
                       server_default=text("'%s'" % webhook_vocab.DEFAULT_RETRY))
    manual_types = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    manual_label = Column(String(webhook_vocab.LABEL_MAX), nullable=True)
    consecutive_failures = Column(Integer, nullable=False, default=0, server_default=text('0'))
    first_failed_at = Column(DateTime, nullable=True)
    hold_count = Column(Integer, nullable=False, default=0, server_default=text('0'))
    hold_until = Column(DateTime, nullable=True)
    failing_since = Column(DateTime, nullable=True)
    notified_at = Column(DateTime, nullable=True)
    legacy = Column(JSONB(none_as_null=True), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = _webhook_checks('webhook') + (
        Index('uq_webhook_name', func.lower(name), unique=True),
    )


class WebhookDelivery(db.Model):
    """One event on its way to (or delivered to) one webhook. The row is the queue: a message broker only carries
    "look at webhook N", so a delivery survives a broker or worker that is down. `payload` is the event as it was when
    it happened (JSON, not JSONB, which would send its fields in another order than the preview shows); the request is
    built from it at every attempt, with the webhook's settings of that moment.
    `attempt_log` = [{at, status, error, duration_ms}], `request` / `response` = the last attempt's, secrets masked.
    `case_id` has no foreign key: the event of a deleted case names a case that is gone. `purge_when_done`: its case
    was deleted while it waited - the row goes once it ends."""
    __tablename__ = 'webhook_delivery'

    id = Column(BigInteger, primary_key=True)
    delivery_uuid = Column(UUID(as_uuid=True), nullable=False, default=uuid.uuid4,
                           server_default=text('gen_random_uuid()'))
    webhook_id = Column(BigInteger, ForeignKey('webhook.id', ondelete='CASCADE'), nullable=False)
    kind = Column(String(16), nullable=False, default='event', server_default=text("'event'"))
    event = Column(String(64), nullable=False)
    title = Column(Text, nullable=True)
    object_type = Column(String(32), nullable=True)
    object_id = Column(BigInteger, nullable=True)
    case_id = Column(BigInteger, nullable=True)
    payload = Column(JSON(none_as_null=True), nullable=True)
    status = Column(String(16), nullable=False, default='pending', server_default=text("'pending'"))
    attempts = Column(Integer, nullable=False, default=0, server_default=text('0'))
    next_attempt_at = Column(DateTime, nullable=True)
    deadline_at = Column(DateTime, nullable=False)
    claimed_at = Column(DateTime, nullable=True)
    attempt_log = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    request = Column(JSONB(none_as_null=True), nullable=True)
    response = Column(JSONB(none_as_null=True), nullable=True)
    response_status = Column(Integer, nullable=True)
    error = Column(Text, nullable=True)
    resend_of_id = Column(BigInteger, nullable=True)
    purge_when_done = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    finished_at = Column(DateTime, nullable=True)
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = _webhook_checks('webhook_delivery') + (
        Index('uq_webhook_delivery_uuid', 'delivery_uuid', unique=True),
        Index('ix_webhook_delivery_webhook', 'webhook_id', 'id'),
        Index('ix_webhook_delivery_waiting', 'webhook_id', 'next_attempt_at',
              postgresql_where=text("status IN ('pending', 'sending', 'retrying')")),
        Index('ix_webhook_delivery_case', 'case_id', postgresql_where=text('case_id IS NOT NULL')),
        Index('ix_webhook_delivery_created', 'created_at'),
    )


# ---------------------------------------------------------------------------- AI workflows (iris-ng 2026-12-16)
from app.models import ai_workflow_vocab as _aw  # noqa: E402


def _ai_workflow_checks(table):
    checks = _aw.CHECKS[table] if table in _aw.CHECKS else _aw.LIBRARY_CHECKS[table]
    return tuple(CheckConstraint(condition, name=name) for name, condition in checks)


def _ai_workflow_sharing_checks():
    return tuple(CheckConstraint(condition, name=name) for name, condition in _aw.SHARING_CHECKS['ai_workflow'])


class AiWorkflowCategory(db.Model):
    """A category to file AI workflows under (iris-ng 2026-12-18): one list every workflow builder shares. Deleting one
    leaves its workflows uncategorised (business.ai_workflow_categories does it; the FK's SET NULL is the backstop); it
    never touches a workflow's graph or version."""
    __tablename__ = 'ai_workflow_category'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(_aw.CATEGORY_NAME_MAX), nullable=False)
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = _ai_workflow_checks('ai_workflow_category') + (
        Index('uq_ai_workflow_category_name', func.lower(name), unique=True),
    )


class AiWorkflow(db.Model):
    """An AI workflow (Settings -> AI workflows): a graph of nodes a run walks through, started by an event or by
    somebody on a case or an alert. It never changes anything by itself: what it proposes is an `ai_suggestion` an
    analyst accepts or dismisses.

    `graph` is the current version's graph (`models/ai_workflow_vocab.py` describes it); every save is also an
    `ai_workflow_version` row. `trigger_events`, `trigger_condition`, `manual_enabled`, `schedule` and `called_enabled`
    are copied from the graph's Trigger node when it is saved, so an event finds its workflows with one small query.
    `schedule_next_at` = when its schedule fires next (NULL: no schedule), set when it is saved or switched on and each
    time it fires. `skip_counts` = {reason: n}: events and clicks a limit refused, counted instead of stored.
    `owner_id` (its maker unless a server administrator handed it on), `builders_access` and its `ai_workflow_share`
    rows say who else may open it (business/ai_workflow_access.py; 2026-12-18)."""
    __tablename__ = 'ai_workflow'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(_aw.NAME_MAX), nullable=False)
    description = Column(Text, nullable=True)
    is_enabled = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    graph = Column(JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb"))
    version = Column(Integer, nullable=False, default=1, server_default=text('1'))
    trigger_events = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    trigger_condition = Column(JSONB(none_as_null=True), nullable=True)
    manual_enabled = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    schedule = Column(JSONB(none_as_null=True), nullable=True)
    schedule_next_at = Column(DateTime, nullable=True)
    schedule_last_at = Column(DateTime, nullable=True)
    called_enabled = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    runs_per_hour = Column(Integer, nullable=False, default=_aw.RUNS_PER_HOUR_DEFAULT,
                           server_default=text(str(_aw.RUNS_PER_HOUR_DEFAULT)))
    tokens_per_run = Column(Integer, nullable=False, default=_aw.TOKENS_PER_RUN_DEFAULT,
                            server_default=text(str(_aw.TOKENS_PER_RUN_DEFAULT)))
    dedup_minutes = Column(Integer, nullable=False, default=_aw.DEDUP_MINUTES_DEFAULT,
                           server_default=text(str(_aw.DEDUP_MINUTES_DEFAULT)))
    skip_while_active = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    skip_counts = Column(JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb"))
    last_skip_reason = Column(String(32), nullable=True)
    last_skipped_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    category_id = Column(BigInteger, ForeignKey('ai_workflow_category.id', ondelete='SET NULL'), nullable=True)
    owner_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    # whose save last let the graph read the keystore (iris-ng 2026-12-19): a run reads it only while this is the owner,
    # so a workflow handed to somebody reads nothing of theirs until they save it or switch it on
    keystore_owner_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    builders_access = Column(String(8), nullable=False, default=_aw.BUILDERS_ACCESS_DEFAULT,
                             server_default=text("'%s'" % _aw.BUILDERS_ACCESS_DEFAULT))

    category = relationship('AiWorkflowCategory', foreign_keys=[category_id])

    __table_args__ = _ai_workflow_checks('ai_workflow') + _ai_workflow_sharing_checks() + (
        Index('uq_ai_workflow_name', func.lower(name), unique=True),
        Index('ix_ai_workflow_listening', 'id', postgresql_where=text('is_enabled')),
        Index('ix_ai_workflow_schedule_due', 'schedule_next_at',
              postgresql_where=text('is_enabled AND schedule_next_at IS NOT NULL')),
    )


class AiWorkflowShare(db.Model):
    """A group an AI workflow is shared with (iris-ng 2026-12-18): its members who build workflows open and test it,
    and with `can_edit` change it (business/ai_workflow_access.py). Deleting the workflow or the group deletes the row
    (CASCADE)."""
    __tablename__ = 'ai_workflow_share'

    workflow_id = Column(BigInteger, ForeignKey('ai_workflow.id', ondelete='CASCADE'), primary_key=True)
    group_id = Column(BigInteger, ForeignKey('groups.group_id', ondelete='CASCADE'), primary_key=True)
    can_edit = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    shared_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    shared_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


from app.models import keystore_vocab as _ks  # noqa: E402


class AiKeystoreEntry(db.Model):
    """A value AI workflows and webhooks read as `{{ key('NAME') }}` (iris-ng 2026-12-19; models/keystore_vocab.py).

    `value` is sealed (iris_engine/webhooks/secret_box.py) when `is_secret`, plain text otherwise; a secret never
    leaves the server again. A personal entry belongs to `owner_id` (CASCADE: it goes with its user) and only the
    workflows that user owns read it; a shared one (`owner_id` NULL) is a server administrator's, read by every webhook
    and by every workflow (`every_workflow`) or only by the workflows whose owner is in one of its groups
    (`ai_keystore_share`; a deleted group narrows it, never widens it). `allowed_hosts`: the hosts an HTTP request
    carrying it may go to (`*.example.com` = any subdomain; empty = any)."""
    __tablename__ = 'ai_keystore_entry'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(_ks.NAME_MAX), nullable=False)
    value = Column(Text, nullable=False)
    is_secret = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    description = Column(Text, nullable=True)
    scope = Column(String(16), nullable=False, default=_ks.PERSONAL, server_default=text("'%s'" % _ks.PERSONAL))
    owner_id = Column(BigInteger, ForeignKey('user.id', ondelete='CASCADE'), nullable=True)
    every_workflow = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    allowed_hosts = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    last_used_at = Column(DateTime, nullable=True)

    __table_args__ = tuple(CheckConstraint(c, name=n) for n, c in _ks.CHECKS['ai_keystore_entry']) + (
        Index('uq_ai_keystore_entry_personal', 'owner_id', 'name', unique=True,
              postgresql_where=text("scope = 'personal'")),
        Index('uq_ai_keystore_entry_shared', 'name', unique=True, postgresql_where=text("scope = 'shared'")),
    )


class AiKeystoreShare(db.Model):
    """A group whose members' workflows may read a shared keystore entry that is not for every workflow (iris-ng
    2026-12-19). Deleting the entry or the group deletes the row (CASCADE); an entry left with no group is read by no
    workflow (webhooks still read it)."""
    __tablename__ = 'ai_keystore_share'

    entry_id = Column(BigInteger, ForeignKey('ai_keystore_entry.id', ondelete='CASCADE'), primary_key=True)
    group_id = Column(BigInteger, ForeignKey('groups.group_id', ondelete='CASCADE'), primary_key=True)


from app.models import case_timeline_vocab as _ctv  # noqa: E402


class CaseTimeline(db.Model):
    """A named timeline of a case (iris-ng 2026-12-28; models/case_timeline_vocab.py): a set of the case's events,
    shown in the timeline's side bar. The master timeline (MAIN) holds every event and is never stored. Deleting the
    case deletes its timelines, deleting a timeline only its memberships (CASCADE): the events stay in the case."""
    __tablename__ = 'case_timeline'

    id = Column(BigInteger, primary_key=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=False, index=True)
    name = Column(String(_ctv.NAME_MAX), nullable=False)
    color = Column(String(7), nullable=False, default=_ctv.COLOR_DEFAULT,
                   server_default=text("'%s'" % _ctv.COLOR_DEFAULT))
    position = Column(Integer, nullable=False, default=0, server_default=text('0'))
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    created_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = tuple(CheckConstraint(c, name=n) for n, c in _ctv.CHECKS['case_timeline']) + (
        Index('uq_case_timeline_name', 'case_id', func.lower(func.btrim(name)), unique=True),
    )


class CaseTimelineEvent(db.Model):
    """An event of a named timeline (iris-ng 2026-12-28). The event's or the timeline's delete deletes the row in the
    database itself (CASCADE), whatever path deleted it; nothing on CasesEvent points here, so the ORM never touches
    these rows when an event goes."""
    __tablename__ = 'case_timeline_event'

    timeline_id = Column(BigInteger, ForeignKey('case_timeline.id', ondelete='CASCADE'), primary_key=True)
    event_id = Column(BigInteger, ForeignKey('cases_events.event_id', ondelete='CASCADE'), primary_key=True,
                      index=True)
    added_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    added_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


class AiWorkflowLibrary(db.Model):
    """A workflow published to the library (iris-ng 2026-12-18) for every builder to copy: `document` is the portable
    file (format, name, description, limits, graph) without an HTTP request's secrets. Publishing the same workflow
    again replaces its entry (one per `source_workflow_id`); the entry outlives the workflow (SET NULL). Its publisher
    or a server administrator removes it."""
    __tablename__ = 'ai_workflow_library'

    id = Column(BigInteger, primary_key=True)
    name = Column(String(_aw.NAME_MAX), nullable=False)
    description = Column(Text, nullable=True)
    category = Column(String(32), nullable=False, default=_aw.LIBRARY_CATEGORY_DEFAULT,
                      server_default=text("'%s'" % _aw.LIBRARY_CATEGORY_DEFAULT))
    document = Column(JSONB, nullable=False)
    source_workflow_id = Column(BigInteger, ForeignKey('ai_workflow.id', ondelete='SET NULL'), nullable=True)
    published_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    published_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    updated_at = Column(DateTime, nullable=True)
    updated_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    source = relationship('AiWorkflow', foreign_keys=[source_workflow_id])

    __table_args__ = _ai_workflow_checks('ai_workflow_library') + (
        Index('uq_ai_workflow_library_name', func.lower(name), unique=True),
        Index('uq_ai_workflow_library_source', 'source_workflow_id', unique=True,
              postgresql_where=text('source_workflow_id IS NOT NULL')),
    )


class AiWorkflowVersion(db.Model):
    """One saved version of a workflow's graph. The newest VERSIONS_KEPT stay, and any version a run that has not
    ended still walks."""
    __tablename__ = 'ai_workflow_version'

    id = Column(BigInteger, primary_key=True)
    workflow_id = Column(BigInteger, ForeignKey('ai_workflow.id', ondelete='CASCADE'), nullable=False)
    version = Column(Integer, nullable=False)
    name = Column(String(_aw.NAME_MAX), nullable=False)
    description = Column(Text, nullable=True)
    graph = Column(JSONB, nullable=False)
    saved_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    saved_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)

    __table_args__ = (
        Index('uq_ai_workflow_version', 'workflow_id', 'version', unique=True),
    )


class AiWorkflowRun(db.Model):
    """One run of a workflow version on one case or alert. The row is the queue: `queue` = the node ids ready to run,
    `state` = {fired, dead, done} (edge indexes and node ids), `context` = {trigger, entity, nodes: {id: {output}},
    vars}. `entity_id` and `parent_run_id` have no foreign key: a run outlives its case or alert, and is pruned after
    KEEP_RUN_DAYS. `waiting_on` = what a `waiting` run waits for ({kind: 'ai' | 'question' | 'delay', step_id, node},
    a question's `suggestion_id`); `wait_until` = when a question runs out or a Delay ends."""
    __tablename__ = 'ai_workflow_run'

    id = Column(BigInteger, primary_key=True)
    workflow_id = Column(BigInteger, ForeignKey('ai_workflow.id', ondelete='CASCADE'), nullable=False)
    version = Column(Integer, nullable=False)
    trigger = Column(String(16), nullable=False)
    trigger_event = Column(String(64), nullable=True)
    trigger_payload = Column(JSONB(none_as_null=True), nullable=True)
    entity_type = Column(String(16), nullable=False)
    entity_id = Column(BigInteger, nullable=False)
    status = Column(String(16), nullable=False, default='queued', server_default=text("'queued'"))
    queue = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    state = Column(JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb"))
    context = Column(JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb"))
    tokens = Column(Integer, nullable=False, default=0, server_default=text('0'))
    ai_steps = Column(Integer, nullable=False, default=0, server_default=text('0'))
    nodes_run = Column(Integer, nullable=False, default=0, server_default=text('0'))
    suggestions = Column(Integer, nullable=False, default=0, server_default=text('0'))
    chain_depth = Column(Integer, nullable=False, default=0, server_default=text('0'))
    is_test = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    parent_run_id = Column(BigInteger, nullable=True)
    started_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    claimed_at = Column(DateTime, nullable=True)
    waiting_on = Column(JSONB(none_as_null=True), nullable=True)
    wait_until = Column(DateTime, nullable=True)
    work_seconds = Column(Float, nullable=False, default=0.0, server_default=text('0'))
    error = Column(Text, nullable=True)
    error_node = Column(String(_aw.NODE_ID_MAX), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    started_at = Column(DateTime, nullable=True)
    finished_at = Column(DateTime, nullable=True)

    __table_args__ = _ai_workflow_checks('ai_workflow_run') + (
        Index('ix_ai_workflow_run_workflow', 'workflow_id', 'id'),
        Index('ix_ai_workflow_run_recent', 'workflow_id', 'created_at'),
        Index('ix_ai_workflow_run_entity', 'workflow_id', 'entity_type', 'entity_id', 'created_at'),
        Index('ix_ai_workflow_run_created', 'created_at'),
        Index('ix_ai_workflow_run_active', 'status', postgresql_where=text(
            "status IN ('queued', 'running', 'waiting')")),
    )


class AiWorkflowRunStep(db.Model):
    """One node a run executed: what it read, what it gave, how long it took; for an AI step the request and reply
    as sent and received (cut at SNAPSHOT_MAX), the model and the tokens. `port` = the output it left by."""
    __tablename__ = 'ai_workflow_run_step'

    id = Column(BigInteger, primary_key=True)
    run_id = Column(BigInteger, ForeignKey('ai_workflow_run.id', ondelete='CASCADE'), nullable=False)
    seq = Column(Integer, nullable=False)
    node_id = Column(String(_aw.NODE_ID_MAX), nullable=False)
    node_type = Column(String(16), nullable=False)
    status = Column(String(16), nullable=False, default='running', server_default=text("'running'"))
    port = Column(String(16), nullable=True)
    input = Column(JSONB(none_as_null=True), nullable=True)
    output = Column(JSONB(none_as_null=True), nullable=True)
    error = Column(Text, nullable=True)
    ai_request = Column(JSONB(none_as_null=True), nullable=True)
    ai_reply = Column(JSONB(none_as_null=True), nullable=True)
    model = Column(Text, nullable=True)
    prompt_id = Column(Text, nullable=True)
    tokens = Column(Integer, nullable=False, default=0, server_default=text('0'))
    attempts = Column(Integer, nullable=False, default=1, server_default=text('1'))
    started_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))
    finished_at = Column(DateTime, nullable=True)
    duration_ms = Column(Integer, nullable=True)

    __table_args__ = _ai_workflow_checks('ai_workflow_run_step') + (
        Index('ix_ai_workflow_run_step_run', 'run_id', 'seq'),
    )


class AiSuggestion(db.Model):
    """What a workflow run proposes on a case or an alert (exactly one of the two; deleting it deletes this). `action`:
    up to 10 actions `[{type, args}]` an analyst accepts as themselves; `question`: a form an analyst answers.
    `refs` = every object it cites ([{type, id}]): only somebody who can open all of them sees it. `dedup_key`: a
    dismissed one is not offered again for a while."""
    __tablename__ = 'ai_suggestion'

    id = Column(BigInteger, primary_key=True)
    workflow_id = Column(BigInteger, ForeignKey('ai_workflow.id', ondelete='SET NULL'), nullable=True)
    run_id = Column(BigInteger, ForeignKey('ai_workflow_run.id', ondelete='SET NULL'), nullable=True)
    node_id = Column(String(_aw.NODE_ID_MAX), nullable=True)
    case_id = Column(BigInteger, ForeignKey('cases.case_id', ondelete='CASCADE'), nullable=True)
    alert_id = Column(BigInteger, ForeignKey('alerts.alert_id', ondelete='CASCADE'), nullable=True)
    kind = Column(String(16), nullable=False)
    title = Column(Text, nullable=False)
    rationale = Column(Text, nullable=True)
    confidence = Column(Integer, nullable=True)
    severity = Column(String(16), nullable=True)
    actions = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    refs = Column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
    form = Column(JSONB(none_as_null=True), nullable=True)
    answer = Column(JSONB(none_as_null=True), nullable=True)
    status = Column(String(16), nullable=False, default='open', server_default=text("'open'"))
    results = Column(JSONB(none_as_null=True), nullable=True)
    dedup_key = Column(String(64), nullable=True)
    dismiss_reason = Column(Text, nullable=True)
    decided_by_id = Column(BigInteger, ForeignKey('user.id', ondelete='SET NULL'), nullable=True)
    decided_at = Column(DateTime, nullable=True)
    expires_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.datetime.utcnow, server_default=text('now()'))

    __table_args__ = _ai_workflow_checks('ai_suggestion') + (
        Index('ix_ai_suggestion_case', 'case_id', 'status', postgresql_where=text('case_id IS NOT NULL')),
        Index('ix_ai_suggestion_alert', 'alert_id', 'status', postgresql_where=text('alert_id IS NOT NULL')),
        Index('ix_ai_suggestion_dedup', 'dedup_key', postgresql_where=text('dedup_key IS NOT NULL')),
        Index('ix_ai_suggestion_run', 'run_id', postgresql_where=text('run_id IS NOT NULL')),
        Index('ix_ai_suggestion_open', 'created_at', postgresql_where=text("status = 'open'")),
    )
