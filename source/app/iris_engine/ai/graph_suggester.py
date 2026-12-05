#  IRIS Source Code
#
#  AI relation suggester of the case Graph tab (iris-ng 2026-12-05). Reads one
#  case - its assets, IOCs, the relations stored between them and the newest
#  timeline events that name them - and proposes typed relations between two of
#  its assets / IOCs. ADVISORY: every suggestion is stored as a PENDING relation
#  of origin `ai` that an analyst accepts or rejects on the Graph tab (Insights,
#  the relation panel). Nothing is ever accepted by the model.
#
#  Split of responsibilities:
#    model   - which two objects, the relation type (a name from the list it is
#              given), a confidence, a one-sentence reason and the timeline
#              events that support it.
#    server  - which suggestions survive: both ends must be objects of the case
#              the model was shown, the type a drawable one, the events the
#              case's own; a repeat of a stored relation (whatever its status:
#              a rejected one is never suggested again) or of an earlier item of
#              the same reply is dropped; at most SUGGESTIONS_PER_RUN_MAX.
#
#  A reply that is not the expected JSON is an ERROR and stores nothing; an
#  empty list is an answer. Each run is recorded in case_ai_artifact (kind
#  'graph_suggestions': what was stored and what was dropped, and why).

from __future__ import annotations

import json
import re
from typing import Any

from sqlalchemy.exc import IntegrityError

from app import app
from app import db
from app.iris_engine.ai.case_summary import _hash_inputs
from app.iris_engine.ai.json_reply import ask_json
from app.iris_engine.ai.json_reply import truncation_hint
from app.iris_engine.ai.openai_client import AIClientError
from app.iris_engine.ai.openai_client import build_default_client
from app.iris_engine.ai.prompt_store import load_prompt
from app.iris_engine.ai.prompt_store import prompt_stamp
from app.models import graph_relation_vocab as gv
from app.models.cases import Cases
from app.models.models import CaseAiArtifact
from app.models.models import CaseGraphRelation

GRAPH_SUGGESTER_PROMPT_ID = "GraphSuggesterSystemPrompt-v1"
GRAPH_SUGGESTIONS_KIND = "graph_suggestions"
FEATURE = "graph_suggester"

# A reasoning model thinks before it answers; the model stops when the object
# closes, so the ceiling costs nothing on a model that needs less.
MAX_TOKENS = 12000
COMPACT_RETRY_SUFFIX = (
    "\n\nYour previous reply was cut off by the output limit before the JSON closed. "
    "Answer first and think less: return at most 10 suggestions, each reason one short "
    "sentence, and nothing but the JSON object."
)
CASE_DESCRIPTION_MAX = 2000
OBJECT_DESCRIPTION_MAX = 300
DROP_REASONS = ('malformed', 'unknown_object', 'same_object', 'unknown_type', 'duplicate', 'repeat', 'limit')

_REF_RE = re.compile(r'(asset|ioc):([1-9][0-9]{0,17})')


class GraphSuggesterError(Exception):
    """Raised when the suggester cannot produce a usable result (nothing stored)."""


def load_system_prompt() -> str:
    return load_prompt(FEATURE)


def _extract_json_block(content: str) -> str:
    stripped = content.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```[a-zA-Z0-9]*\n?", "", stripped)
        if stripped.endswith("```"):
            stripped = stripped[:-3]
    return stripped.strip()


def _short(text: Any, limit: int) -> str | None:
    if not isinstance(text, str):
        return None
    text = ' '.join(text.split())
    if not text:
        return None
    return text if len(text) <= limit else text[:limit - 1] + '…'


def _iso(value) -> str | None:
    return value.isoformat() + 'Z' if value is not None else None


# --- payload -----------------------------------------------------------------

def build_payload(case: Cases) -> dict[str, Any]:
    """What the model reads. No wall-clock value (the run is recorded by its input hash)."""
    from app.business.case_graph import _compromise
    from app.business.case_graph import _tags
    from app.business.case_graph import node_id
    from app.datamgmt.case import case_graph_relations_db as gdb
    case_id = case.case_id
    events, named = gdb.suggester_events(case_id, gv.SUGGESTER_EVENTS_MAX)
    assets = gdb.graph_assets(case_id)
    iocs = gdb.graph_iocs(case_id)

    # The objects the newest events name come first, then the rest by kind and id; at most SUGGESTER_OBJECTS_MAX.
    order = []
    for e in reversed(events):
        for kind, ref in named.get(e.event_id, []):
            if (kind, ref) not in order:
                order.append((kind, ref))
    for a in assets:
        if ('asset', a.asset_id) not in order:
            order.append(('asset', a.asset_id))
    for i in iocs:
        if ('ioc', i.ioc_id) not in order:
            order.append(('ioc', i.ioc_id))
    kept = set(order[:gv.SUGGESTER_OBJECTS_MAX])

    objects = []
    for a in assets:
        if ('asset', a.asset_id) not in kept:
            continue
        objects.append({'ref': node_id('asset', a.asset_id), 'kind': 'asset', 'name': a.asset_name or '',
                        'type': a.type_name, 'compromise': _compromise(a.asset_compromise_status_id),
                        'ip': a.asset_ip or None, 'domain': a.asset_domain or None,
                        'description': _short(a.asset_description, OBJECT_DESCRIPTION_MAX),
                        'tags': _tags(a.asset_tags)})
    for i in iocs:
        if ('ioc', i.ioc_id) not in kept:
            continue
        objects.append({'ref': node_id('ioc', i.ioc_id), 'kind': 'ioc', 'value': i.ioc_value or '',
                        'type': i.type_name, 'description': _short(i.ioc_description, OBJECT_DESCRIPTION_MAX),
                        'tags': _tags(i.ioc_tags)})

    relations = []
    for r in gdb.stored_relations(case_id):
        source, target = gdb.relation_ends(r)
        if source not in kept or target not in kept:
            continue
        relations.append({'source': node_id(*source), 'target': node_id(*target),
                          'type': r.relation_type.name if r.relation_type else None, 'status': r.status})
    for ioc_id, asset_id in gdb.ioc_asset_links(case_id):
        if ('ioc', ioc_id) in kept and ('asset', asset_id) in kept:
            relations.append({'source': node_id('ioc', ioc_id), 'target': node_id('asset', asset_id),
                              'type': gv.LINK_TYPE, 'status': 'accepted'})

    timeline = []
    for e in events:
        refs = [node_id(k, r) for k, r in named.get(e.event_id, []) if (k, r) in kept]
        if refs:
            timeline.append({'id': e.event_id, 'date': _iso(e.event_date), 'title': e.event_title or '',
                             'category': e.category, 'objects': refs})

    from app.business.graph_relation_types import list_types
    types = [{'name': t['name'], 'label': t['label'], 'directed': t['directed'], 'description': t['description']}
             for t in list_types() if not t['derived']]
    return {
        'case': {'id': case_id, 'name': case.name, 'description': _short(case.description, CASE_DESCRIPTION_MAX)},
        'relation_types': types,
        'objects': objects,
        'objects_left_out': max(0, len(order) - len(kept)),
        'relations': relations,
        'timeline': timeline,
        'limits': {'suggestions': gv.SUGGESTIONS_PER_RUN_MAX, 'events_per_suggestion': gv.RELATION_EVENTS_MAX},
    }


# --- validation ----------------------------------------------------------------

def _confidence(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = int(round(value))
    return value if gv.CONFIDENCE_MIN <= value <= gv.CONFIDENCE_MAX else None


def validate_suggestions(parsed: Any, payload: dict[str, Any], case_id: int) -> tuple[list[dict], dict[str, int]]:
    """(kept suggestions, {drop reason: count}). Each kept one: {type (ORM row), source, target ((kind, id) pairs,
    stored order), confidence, reason, events}. Raises GraphSuggesterError when the reply is not the contract."""
    from app.business.graph_relation_types import type_by_ref
    from app.datamgmt.case import case_graph_relations_db as gdb
    if not isinstance(parsed, dict) or not isinstance(parsed.get('suggestions'), list):
        raise GraphSuggesterError('AI backend did not return a "suggestions" list.')
    refs = {o['ref'] for o in payload['objects']}
    drawable = {t['name'] for t in payload['relation_types']}
    dropped = {k: 0 for k in DROP_REASONS}
    kept, seen = [], set()
    wanted_events = []
    for item in parsed['suggestions']:
        if isinstance(item, dict) and isinstance(item.get('events'), list):
            wanted_events += [e for e in item['events'] if isinstance(e, int) and not isinstance(e, bool)]
    case_events = gdb.case_event_ids(case_id, wanted_events)
    for item in parsed['suggestions']:
        if not isinstance(item, dict):
            dropped['malformed'] += 1
            continue
        s, t = item.get('source'), item.get('target')
        ms = _REF_RE.fullmatch(s) if isinstance(s, str) else None
        mt = _REF_RE.fullmatch(t) if isinstance(t, str) else None
        if ms is None or mt is None or s not in refs or t not in refs:
            dropped['unknown_object'] += 1
            continue
        if s == t:
            dropped['same_object'] += 1
            continue
        name = item.get('type')
        rtype = type_by_ref(name) if isinstance(name, str) and name in drawable else None
        if rtype is None:
            dropped['unknown_type'] += 1
            continue
        source, target = gdb.normalise_ends(bool(rtype.directed), (ms.group(1), int(ms.group(2))),
                                            (mt.group(1), int(mt.group(2))))
        key = (rtype.id, source, target)
        if key in seen:
            dropped['repeat'] += 1
            continue
        seen.add(key)
        if gdb.find_relation(case_id, rtype.id, source, target) is not None:
            dropped['duplicate'] += 1
            continue
        if len(kept) >= gv.SUGGESTIONS_PER_RUN_MAX:
            dropped['limit'] += 1
            continue
        events = []
        for e in item.get('events') if isinstance(item.get('events'), list) else []:
            if isinstance(e, int) and not isinstance(e, bool) and e in case_events and e not in events:
                events.append(e)
        kept.append({'type': rtype, 'source': source, 'target': target,
                     'confidence': _confidence(item.get('confidence')),
                     'reason': _short(item.get('reason'), gv.REASON_MAX),
                     'events': events[:gv.RELATION_EVENTS_MAX]})
    return kept, {k: v for k, v in dropped.items() if v}


# --- the run -------------------------------------------------------------------

def _store(case_id: int, kept: list[dict], actor_id: int | None, dropped: dict[str, int]) -> list[int]:
    """Stores the kept suggestions as pending relations of origin `ai`. A relation another request stored meanwhile
    counts as a duplicate; the case's relation limit stops the run. Session only."""
    from app.datamgmt.case import case_graph_relations_db as gdb
    ids = []
    room = gv.RELATIONS_PER_CASE_MAX - gdb.count_case_relations(case_id)
    for s in kept:
        if room <= 0:
            dropped['limit'] = dropped.get('limit', 0) + 1
            continue
        rel = CaseGraphRelation(case_id=case_id, type_id=s['type'].id, origin='ai', status='pending',
                                note=s['reason'], confidence=s['confidence'], created_by_id=actor_id)
        gdb.set_relation_ends(rel, s['source'], s['target'])
        rel.relation_type = s['type']
        try:
            with db.session.begin_nested():
                db.session.add(rel)
                db.session.flush()
        except IntegrityError:
            dropped['duplicate'] = dropped.get('duplicate', 0) + 1
            continue
        if s['events']:
            gdb.set_relation_events(rel.id, s['events'])
        ids.append(rel.id)
        room -= 1
    return ids


def _log_activity(case_id: int, actor_id: int | None, stored: int) -> None:
    """The case's activity line, attributed to who asked (the AI worker has no signed-in user). Never raises."""
    from datetime import datetime
    from app.models.models import UserActivity
    try:
        db.session.add(UserActivity(user_id=actor_id, case_id=case_id, activity_date=datetime.utcnow(),
                                    activity_desc=('graph relations suggested by the AI: %d stored as pending'
                                                   % stored).capitalize(),
                                    user_input=False, display_in_ui=True, is_from_api=False))
        db.session.commit()
    except Exception:
        db.session.rollback()
        app.logger.exception(f"GraphSuggester: case #{case_id} activity line not written")


def suggest_relations(case_id: int, actor_id: int | None = None) -> dict[str, Any]:
    """One run: asks the model, stores what survives as pending relations, records the run. Returns {stored,
    relation_ids, received, dropped, objects_left_out, model, prompt_id, artifact_id}."""
    case = db.session.get(Cases, case_id)
    if case is None:
        raise GraphSuggesterError(f"Case #{case_id} not found")
    client = build_default_client(timeout=600.0, default_max_tokens=MAX_TOKENS, feature=FEATURE)
    if client is None:
        raise GraphSuggesterError(
            "AI backend is not configured (set AI_BACKEND_URL and AI_BACKEND_MODEL "
            "or configure it in Server Settings)")
    system_prompt = load_system_prompt()
    payload = build_payload(case)
    if len(payload['objects']) < 2:
        raise GraphSuggesterError("The case needs at least two assets or IOCs to relate.")
    input_hash = _hash_inputs(client.model, system_prompt, payload)
    user_prompt = (
        "Propose typed relations between this case's assets and IOCs. Return only the JSON object "
        "described in your instructions.\n\n"
        f"```json\n{json.dumps(payload, ensure_ascii=False, default=str)}\n```"
    )
    app.logger.info(f"GraphSuggester: case #{case_id} requesting suggestions (model={client.model}, "
                    f"objects={len(payload['objects'])}, events={len(payload['timeline'])})")
    try:
        reply = ask_json(
            client,
            [{"role": "system", "content": system_prompt},
             {"role": "user", "content": user_prompt}],
            max_tokens=MAX_TOKENS, compact_suffix=COMPACT_RETRY_SUFFIX,
            parse=lambda text: json.loads(_extract_json_block(text)),
            log=app.logger, label=f"GraphSuggester: case #{case_id}")
    except AIClientError as exc:
        raise GraphSuggesterError(f"AI backend call failed: {exc}") from exc
    raw, finish, parsed = reply.raw, reply.finish, reply.parsed
    if not raw:
        raise GraphSuggesterError(f"AI backend returned an empty response (finish_reason={finish})")
    if parsed is None:
        detail = ' '.join(raw.split())[:200]
        raise GraphSuggesterError(
            f"AI backend did not return JSON{truncation_hint('graph suggester', reply)}. Backend said: {detail}")

    received = len(parsed.get('suggestions')) if isinstance(parsed, dict) and \
        isinstance(parsed.get('suggestions'), list) else 0
    try:
        kept, dropped = validate_suggestions(parsed, payload, case_id)
        ids = _store(case_id, kept, actor_id, dropped)
        prompt_id = prompt_stamp(GRAPH_SUGGESTER_PROMPT_ID, system_prompt, FEATURE)
        artifact = CaseAiArtifact(
            case_id=case_id, kind=GRAPH_SUGGESTIONS_KIND, prompt_id=prompt_id, model=client.model,
            input_hash=input_hash, confidence=None,
            content=json.dumps({'relation_ids': ids, 'received': received, 'dropped': dropped,
                                'objects_left_out': payload['objects_left_out']}, ensure_ascii=False))
        db.session.add(artifact)
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    app.logger.info(f"GraphSuggester: case #{case_id} stored {len(ids)} suggestion(s) of {received} "
                    f"(dropped {dropped}, artifact_id={artifact.id})")
    _log_activity(case_id, actor_id, len(ids))
    return {'stored': len(ids), 'relation_ids': ids, 'received': received, 'dropped': dropped,
            'objects_left_out': payload['objects_left_out'], 'model': client.model, 'prompt_id': prompt_id,
            'artifact_id': artifact.id}
