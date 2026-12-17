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

"""The Find related node (iris-ng 2026-12-16): the cases and recent alerts that hold one of the run's IOC values or
asset names.

The run's values are its case's IOCs and assets, or its alert's; compared trimmed and in any case, as the alert
page's similar alerts and the IOC deduplication's exact pass compare them. With "Leave out TLP:RED IOCs" (on unless
switched off) a TLP:RED IOC of the run is not looked for, so its value never reaches what the run keeps. Cases are open
ones unless "Closed cases too"; alerts are those created in the last `alert_days`, in any status. Both of the run's
customer unless "Same customer only" is off. A run reads with the server's access, as a Gather node does: who may see
what a workflow leaves is decided when an analyst reads it.

`cases` / `alerts` are None when the node did not look for them, a list (perhaps empty) when it did.
"""

import datetime

from sqlalchemy import text as sa_text

from app import db
from app.iris_engine.ai_workflows import steps as st
from app.models import ai_workflow_vocab as aw

_CASE_VALUES = {
    'iocs': sa_text("""
        SELECT DISTINCT lower(btrim(i.ioc_value)), lower(COALESCE(t.tlp_name, '')) = 'red'
          FROM ioc i LEFT JOIN tlp t ON t.tlp_id = i.ioc_tlp_id
         WHERE i.case_id = :id AND btrim(COALESCE(i.ioc_value, '')) <> ''"""),
    'assets': sa_text("""
        SELECT DISTINCT lower(btrim(a.asset_name)) FROM case_assets a
         WHERE a.case_id = :id AND btrim(COALESCE(a.asset_name, '')) <> ''"""),
}
_ALERT_VALUES = {
    'iocs': sa_text("""
        SELECT DISTINCT lower(btrim(i.ioc_value)), lower(COALESCE(t.tlp_name, '')) = 'red'
          FROM alert_iocs_association x JOIN ioc i ON i.ioc_id = x.ioc_id LEFT JOIN tlp t ON t.tlp_id = i.ioc_tlp_id
         WHERE x.alert_id = :id AND btrim(COALESCE(i.ioc_value, '')) <> ''"""),
    'assets': sa_text("""
        SELECT DISTINCT lower(btrim(a.asset_name)) FROM alert_assets_association y
          JOIN case_assets a ON a.asset_id = y.asset_id
         WHERE y.alert_id = :id AND btrim(COALESCE(a.asset_name, '')) <> ''"""),
}
_CUSTOMER = {
    'case': sa_text('SELECT client_id FROM cases WHERE case_id = :id'),
    'alert': sa_text('SELECT alert_customer_id FROM alerts WHERE alert_id = :id'),
}

# one part per kind of value; the hits of each are (id, kind, value)
_CASE_HITS = {
    'iocs': """SELECT i.case_id AS id, 'ioc' AS kind, lower(btrim(i.ioc_value)) AS v FROM ioc i
                WHERE i.case_id IS NOT NULL AND lower(btrim(i.ioc_value)) = ANY(:iocs)""",
    'assets': """SELECT a.case_id AS id, 'asset' AS kind, lower(btrim(a.asset_name)) AS v FROM case_assets a
                  WHERE a.case_id IS NOT NULL AND lower(btrim(a.asset_name)) = ANY(:assets)""",
}
_ALERT_HITS = {
    'iocs': """SELECT x.alert_id AS id, 'ioc' AS kind, lower(btrim(i.ioc_value)) AS v
                 FROM alert_iocs_association x JOIN ioc i ON i.ioc_id = x.ioc_id
                WHERE lower(btrim(i.ioc_value)) = ANY(:iocs)""",
    'assets': """SELECT y.alert_id AS id, 'asset' AS kind, lower(btrim(a.asset_name)) AS v
                   FROM alert_assets_association y JOIN case_assets a ON a.asset_id = y.asset_id
                  WHERE lower(btrim(a.asset_name)) = ANY(:assets)""",
}

_CASES = """
    WITH hits AS (%s)
    SELECT h.id, count(*) AS n,
           array_agg(h.v ORDER BY h.v) FILTER (WHERE h.kind = 'ioc') AS iocs,
           array_agg(h.v ORDER BY h.v) FILTER (WHERE h.kind = 'asset') AS assets,
           c.name, cl.name AS customer, s.state_name, c.close_date
      FROM hits h JOIN cases c ON c.case_id = h.id
      LEFT JOIN client cl ON cl.client_id = c.client_id
      LEFT JOIN case_state s ON s.state_id = c.state_id
     WHERE h.id <> :self AND (:any_customer OR c.client_id = :customer) AND (:closed OR c.close_date IS NULL)
     GROUP BY h.id, c.name, cl.name, s.state_name, c.close_date
     ORDER BY n DESC, h.id DESC LIMIT :limit"""

_ALERTS = """
    WITH hits AS (%s)
    SELECT h.id, count(*) AS n,
           array_agg(h.v ORDER BY h.v) FILTER (WHERE h.kind = 'ioc') AS iocs,
           array_agg(h.v ORDER BY h.v) FILTER (WHERE h.kind = 'asset') AS assets,
           al.alert_title, cl.name AS customer, st.status_name, sv.severity_name, al.alert_creation_time
      FROM hits h JOIN alerts al ON al.alert_id = h.id
      LEFT JOIN client cl ON cl.client_id = al.alert_customer_id
      LEFT JOIN alert_status st ON st.status_id = al.alert_status_id
      LEFT JOIN severities sv ON sv.severity_id = al.alert_severity_id
     WHERE h.id <> :self AND al.alert_creation_time >= :since
       AND (:any_customer OR al.alert_customer_id = :customer)
     GROUP BY h.id, al.alert_title, cl.name, st.status_name, sv.severity_name, al.alert_creation_time
     ORDER BY n DESC, h.id DESC LIMIT :limit"""

_LINKS = sa_text('SELECT alert_id, case_id FROM alert_case_association WHERE alert_id = ANY(:alerts) '
                 'OR case_id = ANY(:cases)')


def _iso(value):
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        return value.replace(microsecond=0).isoformat() + 'Z'
    return value.isoformat()


def own_values(entity_type, entity_id, match, leave_out_red):
    """({'iocs': [...], 'assets': [...]}, TLP:RED IOCs left out, values over the cap left out). Sorted, capped."""
    queries = _CASE_VALUES if entity_type == 'case' else _ALERT_VALUES
    values, withheld = {}, 0
    if 'iocs' in match:
        kept, red = set(), set()
        for value, is_red in db.session.execute(queries['iocs'], {'id': entity_id}).all():
            (red if is_red and leave_out_red else kept).add(value)
        withheld = len(red - kept)
        values['iocs'] = sorted(kept)
    if 'assets' in match:
        values['assets'] = sorted(v for (v,) in db.session.execute(queries['assets'], {'id': entity_id}).all())
    over = 0
    for kind in values:
        over += max(0, len(values[kind]) - aw.RELATED_VALUES_MAX)
        values[kind] = values[kind][:aw.RELATED_VALUES_MAX]
    return values, withheld, over


def _hits(parts, values):
    chosen = [parts[k] for k in ('iocs', 'assets') if values.get(k)]
    return ' UNION '.join(chosen) if chosen else None


def _shared(row):
    iocs, assets = list(row.iocs or []), list(row.assets or [])
    return {'shared': len(iocs) + len(assets), 'shared_iocs': iocs[:aw.RELATED_SHOWN_MAX],
            'shared_assets': assets[:aw.RELATED_SHOWN_MAX]}


def find(entity_type, entity_id, config, now=None):
    """The output of a Find related node."""
    now = now or datetime.datetime.utcnow()
    customer = db.session.execute(_CUSTOMER[entity_type], {'id': entity_id}).scalar()
    if customer is None:
        raise st.StepError('The %s #%s no longer exists.' % (entity_type, entity_id))
    match = config.get('match') or list(aw.RELATED_MATCH_NAMES)
    look_for = config.get('look_for') or list(aw.RELATED_LOOK_FOR_NAMES)
    values, withheld, over = own_values(entity_type, entity_id, match, config.get('leave_out_red', True))
    params = {'iocs': values.get('iocs') or [], 'assets': values.get('assets') or [], 'customer': customer,
              'any_customer': config.get('same_customer', True) is False,
              'limit': config.get('limit') or aw.RELATED_LIMIT_DEFAULT}
    out = {'cases': None, 'alerts': None,
           'matched_on': {k: len(v) for k, v in values.items()}, 'values_left_out': over}
    if 'iocs' in match:
        out['iocs_withheld_red'] = withheld
    if 'cases' in look_for:
        hits = _hits(_CASE_HITS, values)
        rows = [] if hits is None else db.session.execute(sa_text(_CASES % hits), dict(
            params, self=entity_id if entity_type == 'case' else 0,
            closed=config.get('include_closed', False) is True)).all()
        out['cases'] = [dict({'id': r.id, 'name': r.name, 'customer': r.customer, 'state': r.state_name,
                              'closed': r.close_date is not None}, **_shared(r)) for r in rows]
    if 'alerts' in look_for:
        hits = _hits(_ALERT_HITS, values)
        days = config.get('alert_days') or aw.RELATED_ALERT_DAYS_DEFAULT
        rows = [] if hits is None else db.session.execute(sa_text(_ALERTS % hits), dict(
            params, self=entity_id if entity_type == 'alert' else 0,
            since=now - datetime.timedelta(days=days))).all()
        out['alerts'] = [dict({'id': r.id, 'title': r.alert_title, 'customer': r.customer, 'status': r.status_name,
                               'severity': r.severity_name, 'created': _iso(r.alert_creation_time)}, **_shared(r))
                         for r in rows]
    _mark_links(entity_type, entity_id, out)
    return out


def _mark_links(entity_type, entity_id, out):
    """Each case found: `linked` = the run's alert is merged into it. Each alert found: `cases` = the cases it is in,
    and `linked` = one of them is the run's case."""
    alert_ids = [a['id'] for a in out['alerts'] or []]
    case_ids = [c['id'] for c in out['cases'] or []]
    if entity_type == 'alert':
        alert_ids.append(entity_id)
    if not alert_ids and not case_ids:
        return
    links = db.session.execute(_LINKS, {'alerts': alert_ids, 'cases': case_ids}).all()
    for c in out['cases'] or []:
        c['linked'] = entity_type == 'alert' and any(a == entity_id and k == c['id'] for a, k in links)
    for a in out['alerts'] or []:
        a['cases'] = sorted({k for x, k in links if x == a['id']})
        a['linked'] = entity_type == 'case' and entity_id in a['cases']


def run_find_related(node, run, context):
    return 'next', find(run.entity_type, run.entity_id, node['config'])
