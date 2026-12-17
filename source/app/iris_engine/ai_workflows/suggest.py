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

"""What a run leaves for an analyst: a suggestion (Suggest) or a question (Ask an analyst) (iris-ng 2026-12-16).

An action's arguments are read in one place, `clean_args()`, from a Suggest node's rendered templates and from an
analyst's edits when accepting alike: the same kinds, the same limits. `refs_of()` lists what a suggestion cites -
the run's case or alert and every case, asset or war room an argument names; only those ids are taken when it is
accepted, so neither the model nor an edited request can point an action at anything else.

A Suggest node that cannot form its suggestion from what the run found (an empty title, an id that does not exist, a
name IRIS does not know) leaves none and says why in its output (`skipped: invalid`); the run goes on. A template that
does not render is the workflow's own error and fails the run.

Plain string tests and parsing only: nothing here is a pattern over user text (code scanning #59).
"""

import datetime
import hashlib
import json

from sqlalchemy import func
from sqlalchemy import select

from app import db
from app.business.condition_eval import as_number
from app.business.condition_eval import evaluate_tree
from app.iris_engine.ai_workflows import steps as st
from app.models import ai_workflow_vocab as aw
from app.models.models import AiSuggestion

_LIMITS = {'title': aw.ARG_TITLE_MAX, 'text': aw.ARG_TEXT_MAX, 'long_text': aw.ARG_LONG_TEXT_MAX}


class ArgError(ValueError):
    """An argument's value is not one its kind takes."""


def utcnow():
    return datetime.datetime.utcnow()


# ------------------------------------------------------------------------------ one argument

def _whole(value):
    """A positive whole number from a JSON number or its digits, else None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if 0 < value < 2 ** 62 else None
    if isinstance(value, float) and value.is_integer():
        return _whole(int(value))
    if isinstance(value, str) and value.isdecimal() and len(value) <= 18:
        return _whole(int(value))
    return None


def _texts(value):
    if isinstance(value, str):
        items = None
        if value.startswith('['):
            try:
                items = json.loads(value)
            except ValueError:
                items = None
        if not isinstance(items, list):
            items = value.replace('\n', ',').split(',')
    elif isinstance(value, list):
        items = value
    else:
        raise ArgError('a list of texts')
    clean = []
    for item in items:
        if isinstance(item, (int, float)) and not isinstance(item, bool):
            item = str(item)
        if not isinstance(item, str):
            raise ArgError('a list of texts')
        item = item.strip()
        if not item:
            continue
        if len(item) > aw.ARG_TEXT_ITEM_MAX:
            raise ArgError('texts of at most %d characters' % aw.ARG_TEXT_ITEM_MAX)
        if item.lower() not in [c.lower() for c in clean]:
            clean.append(item)
    if len(clean) > aw.ARG_TEXTS_MAX:
        raise ArgError('at most %d texts' % aw.ARG_TEXTS_MAX)
    return clean or None


def coerce(spec, value):
    """One argument's value as stored, from a rendered template (text) or an edit (JSON). None = left out."""
    kind = spec.kind
    if value is None:
        return None
    if isinstance(value, str):
        value = value.strip()
        if not value:
            return None
    if kind in _LIMITS:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value = str(value)
        if not isinstance(value, str):
            raise ArgError('text')
        if kind == 'title':
            value = ' '.join(value.split())
        if len(value) > _LIMITS[kind]:
            raise ArgError('at most %d characters' % _LIMITS[kind])
        return value
    if kind == 'texts':
        return _texts(value)
    if kind == 'boolean':
        if isinstance(value, bool):
            return value
        if isinstance(value, str) and value.lower() in ('true', 'yes', '1'):
            return True
        if isinstance(value, str) and value.lower() in ('false', 'no', '0'):
            return False
        raise ArgError('true or false')
    if kind == 'user':
        if isinstance(value, str) and value.lower() in aw.USER_KEYWORDS:
            return value.lower()
        number = _whole(value)
        if number is None:
            raise ArgError('a user id, "owner" or "accepter"')
        return number
    if kind in aw.REF_ARG_KINDS:
        number = _whole(value)
        if number is None:
            raise ArgError('a %s id' % kind.replace('_', ' '))
        return number
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = str(value)
    if not isinstance(value, str) or len(value) > aw.ARG_NAME_MAX:
        raise ArgError('a name of at most %d characters' % aw.ARG_NAME_MAX)
    return value


def clean_args(action, raw, edit=False):
    """The arguments of an action as stored; raises ArgError naming the argument. `edit`: an analyst's values, where
    an argument the action does not take is refused (a node's were checked when it was saved)."""
    if not isinstance(raw, dict):
        raise ArgError('%s: the arguments are an object.' % action.label)
    names = {a.name for a in action.args}
    for name in raw:
        if name not in names and edit:
            raise ArgError('%s takes no argument %s.' % (action.label, json.dumps(name)[:40]))
    out = {}
    for spec in action.args:
        try:
            value = coerce(spec, raw.get(spec.name))
        except ArgError as e:
            raise ArgError('%s: %s must be %s.' % (action.label, spec.label, e)) from e
        if value is None:
            if spec.required:
                raise ArgError('%s: %s is required.' % (action.label, spec.label))
            continue
        out[spec.name] = value
    if action.name in aw.ONE_ARG_NEEDED and not out:
        raise ArgError('%s: nothing to change.' % action.label)
    return out


# ------------------------------------------------------------------------------ names and ids IRIS must know

def _named(model, column, value, key):
    row = db.session.execute(select(model).where(func.lower(column) == value.strip().lower())).scalars().first()
    return (getattr(row, key), getattr(row, column.key)) if row is not None else None


def resolve_name(kind, value):
    """(id, name as IRIS spells it) of a name argument; raises ArgError when IRIS has no such one."""
    from app.business.case_header import OUTCOMES
    from app.models.alerts import AlertStatus
    from app.models.alerts import Severity
    from app.models.cases import CaseState
    from app.models.models import AssetFlag
    from app.models.models import AssetsType
    from app.models.models import IocType
    from app.models.models import Tlp

    found = None
    if kind == 'outcome':
        for number, label in OUTCOMES:
            if label.lower() == value.strip().lower():
                found = (number, label)
    else:
        model, column, key = {
            'ioc_type': (IocType, IocType.type_name, 'type_id'),
            'tlp': (Tlp, Tlp.tlp_name, 'tlp_id'),
            'asset_type': (AssetsType, AssetsType.asset_name, 'asset_id'),
            'case_state': (CaseState, CaseState.state_name, 'state_id'),
            'alert_status': (AlertStatus, AlertStatus.status_name, 'status_id'),
            'severity': (Severity, Severity.severity_name, 'severity_id'),
            'asset_flag': (AssetFlag, AssetFlag.name, 'id'),
        }[kind]
        found = _named(model, column, value, key)
    if found is None:
        raise ArgError('IRIS has no %s named %s.' % (kind.replace('_', ' '), json.dumps(value)[:80]))
    return found


def ref_row(ref_type, ref_id):
    """The row a ref names, or None."""
    from app.models.alerts import Alert
    from app.models.cases import Cases
    from app.models.models import CaseAssets
    from app.models.models import Ioc
    from app.models.models import WarRoom
    model = {'case': Cases, 'alert': Alert, 'asset': CaseAssets, 'ioc': Ioc, 'war_room': WarRoom}.get(ref_type)
    return db.session.get(model, ref_id) if model is not None else None


def check_known(action, args, entity_type, entity_id):
    """Every name and id an action names exists (and an asset is one of the run's case); raises ArgError."""
    for spec in action.args:
        value = args.get(spec.name)
        if value is None:
            continue
        if spec.kind in aw.NAME_ARG_KINDS:
            number, args[spec.name] = resolve_name(spec.kind, value)
            if spec.kind == 'asset_flag':
                from app.models.models import AssetFlag
                if db.session.get(AssetFlag, number).requires_decision:
                    raise ArgError('%s: the flag "%s" needs a war-room decision, which a suggestion cannot cite.'
                                   % (action.label, args[spec.name]))
        elif spec.kind in aw.REF_ARG_KINDS:
            row = ref_row(spec.kind, value)
            if row is None:
                raise ArgError('%s: there is no %s #%d.' % (action.label, spec.kind.replace('_', ' '), value))
            if spec.kind == 'asset' and (entity_type != 'case' or row.case_id != entity_id):
                raise ArgError('%s: the asset #%d is not one of this case.' % (action.label, value))
    return args


def refs_of(entity_type, entity_id, actions):
    """What a suggestion cites: its case or alert, then every case, asset and war room its actions name."""
    refs, seen = [{'type': entity_type, 'id': entity_id}], {(entity_type, entity_id)}
    for action in actions:
        spec = aw.ACTION_BY_NAME[action['type']]
        for arg in spec.args:
            value = action['args'].get(arg.name)
            if arg.kind in aw.REF_ARG_KINDS and value is not None and (arg.kind, value) not in seen:
                seen.add((arg.kind, value))
                refs.append({'type': arg.kind, 'id': value})
    return refs


def dedup_key(workflow_id, entity_type, entity_id, actions):
    """The same actions on the same case or alert from the same workflow: one suggestion."""
    def plain(value):
        return sorted(v.lower() for v in value) if isinstance(value, list) else value

    body = [workflow_id, entity_type, entity_id,
            [[a['type'], sorted((k, plain(v)) for k, v in a['args'].items())] for a in actions]]
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=str).encode('utf-8')).hexdigest()[:64]


# ------------------------------------------------------------------------------ the Suggest node

def _confidence(text):
    """0 - 100 from a rendered template; a fraction (0.85) is read as a share. None when it is no such number."""
    number = as_number(text)
    if number is None or number < 0 or number > 100:
        return None
    if 0 < number < 1:
        number *= 100
    return int(round(number))


def _clip(text, limit):
    text = (text or '').strip()
    return text if len(text) <= limit else text[:limit - 1] + '…'


def _skipped(reason, message=None, suggestion_id=None):
    return {'suggestion_id': suggestion_id, 'skipped': reason, 'error': message}


def mine(run_id, node_id):
    """What this node of this run left already (a worker that stopped after it left one, then ran it again)."""
    return db.session.execute(select(AiSuggestion).where(AiSuggestion.run_id == run_id,
                                                         AiSuggestion.node_id == node_id)).scalars().first()


def run_suggest(node, run, context):
    """Everything but the row: the engine writes it once it knows the run was not cancelled meanwhile
    (`store_suggestion`). Returns ('next', output)."""
    config = node['config']
    left = mine(run.id, node['id'])
    if left is not None:
        return 'next', {'suggestion_id': left.id, 'status': left.status, 'skipped': None}
    if config.get('only_when') and not evaluate_tree(config['only_when'], st.template_values(context)):
        return 'next', _skipped('only_when')
    title = _clip(st.render(config.get('title'), context, 'title'), aw.TITLE_MAX)
    rationale = _clip(st.render(config.get('rationale'), context, 'rationale'), aw.RATIONALE_MAX) or None
    confidence_text = st.render(config.get('confidence'), context, 'confidence').strip()
    confidence = _confidence(confidence_text) if confidence_text else None
    rendered = []
    for i, action in enumerate(config.get('actions') or []):
        spec = aw.ACTION_BY_NAME[action['type']]
        rendered.append((spec, {name: st.render(template, context, '%s: %s' % (spec.label, name),
                                                limit=aw.ARG_LONG_TEXT_MAX + 1)
                                for name, template in (action.get('args') or {}).items()}))
    if not title:
        return 'next', _skipped('invalid', 'The title is empty.')
    actions = []
    try:
        for spec, raw in rendered:
            if spec.entity != run.entity_type:
                raise ArgError('%s works on %s; this run is on %s.' % (spec.label, 'a case' if spec.entity == 'case'
                                                                     else 'an alert', 'a case' if run.entity_type ==
                                                                     'case' else 'an alert'))
            args = check_known(spec, clean_args(spec, raw), run.entity_type, run.entity_id)
            actions.append({'type': spec.name, 'args': args})
    except ArgError as e:
        return 'next', _skipped('invalid', str(e))
    if not actions:
        return 'next', _skipped('invalid', 'No action.')
    key = dedup_key(run.workflow_id, run.entity_type, run.entity_id, actions)
    if not run.is_test:
        open_one = db.session.scalar(select(AiSuggestion.id).where(
            AiSuggestion.dedup_key == key, AiSuggestion.status == 'open').limit(1))
        if open_one is not None:
            return 'next', _skipped('open', 'The same suggestion is open already.', open_one)
        dismissed = db.session.scalar(select(AiSuggestion.id).where(
            AiSuggestion.dedup_key == key, AiSuggestion.status == 'dismissed',
            AiSuggestion.decided_at >= utcnow() - datetime.timedelta(days=aw.DISMISSED_DAYS)).limit(1))
        if dismissed is not None:
            return 'next', _skipped('dismissed', 'The same suggestion was dismissed within %d days.'
                                    % aw.DISMISSED_DAYS, dismissed)
    if run.suggestions >= aw.RUN_SUGGESTIONS_MAX:
        raise st.StepError('The run left %d suggestions and questions already.' % aw.RUN_SUGGESTIONS_MAX)
    return 'next', {'suggestion': {
        'kind': 'action', 'title': title, 'rationale': rationale, 'confidence': confidence,
        'severity': config.get('severity'), 'actions': actions,
        'refs': refs_of(run.entity_type, run.entity_id, actions), 'dedup_key': key}}


def _row(run, node_id, values):
    return AiSuggestion(
        workflow_id=run.workflow_id, run_id=run.id, node_id=node_id,
        case_id=run.entity_id if run.entity_type == 'case' else None,
        alert_id=run.entity_id if run.entity_type == 'alert' else None,
        status='test' if run.is_test else 'open', created_at=utcnow(), **values)


def store_suggestion(run, node_id, output):
    """Write the suggestion a Suggest node formed (in the caller's transaction). Returns the node's output."""
    values = output.pop('suggestion', None) if isinstance(output, dict) else None
    if values is None:
        return output
    row = _row(run, node_id, values)
    db.session.add(row)
    db.session.flush()
    run.suggestions = (run.suggestions or 0) + 1
    return {'suggestion_id': row.id, 'status': row.status, 'skipped': None, 'actions': len(values['actions'])}


# ------------------------------------------------------------------------------ the Ask node

def ask(node, run, context):
    """The question of an Ask node, written in the caller's transaction (the engine then makes the run wait).
    Returns the row; raises StepError when it cannot be asked."""
    left = mine(run.id, node['id'])
    if left is not None:
        if left.decided_at is not None:
            raise st.StepError('The question of this node was answered or expired already.')
        return left
    if run.suggestions >= aw.RUN_SUGGESTIONS_MAX:
        raise st.StepError('The run left %d suggestions and questions already.' % aw.RUN_SUGGESTIONS_MAX)
    config = node['config']
    title = _clip(st.render(config.get('title'), context, 'question'), aw.TITLE_MAX)
    if not title:
        raise st.StepError('The question is empty.')
    rationale = _clip(st.render(config.get('rationale'), context, 'rationale'), aw.RATIONALE_MAX) or None
    fields = config.get('fields') or []
    if not fields:
        raise st.StepError('The question has no field to answer.')
    hours = config.get('timeout_hours') or aw.QUESTION_HOURS_DEFAULT
    row = _row(run, node['id'], {'kind': 'question', 'title': title, 'rationale': rationale, 'actions': [],
                                 'refs': [{'type': run.entity_type, 'id': run.entity_id}], 'form': {'fields': fields},
                                 'expires_at': utcnow() + datetime.timedelta(hours=hours)})
    db.session.add(row)
    db.session.flush()
    run.suggestions = (run.suggestions or 0) + 1
    return row


def check_answer(form, answer):
    """The answer as stored, field by field; raises ArgError naming what is wrong."""
    if not isinstance(answer, dict):
        raise ArgError('The answer is an object of the form\'s fields.')
    fields = (form or {}).get('fields') or []
    names = {f['name'] for f in fields}
    for name in answer:
        if name not in names:
            raise ArgError('The form has no field %s.' % json.dumps(name)[:40])
    out = {}
    for f in fields:
        value = answer.get(f['name'])
        if isinstance(value, str):
            value = value.strip()
        if value is None or value == '':
            if f.get('required', True):
                raise ArgError('"%s" is required.' % (f.get('label') or f['name']))
            out[f['name']] = None
            continue
        kind = f.get('type', 'text')
        if kind == 'text':
            if not isinstance(value, str):
                raise ArgError('"%s" is text.' % f.get('label'))
            if len(value) > aw.ANSWER_TEXT_MAX:
                raise ArgError('"%s" is at most %d characters.' % (f.get('label'), aw.ANSWER_TEXT_MAX))
        elif kind == 'choice':
            match = [c for c in f.get('choices') or [] if isinstance(value, str) and c.lower() == value.lower()]
            if not match:
                raise ArgError('"%s" is one of %s.' % (f.get('label'), ', '.join(f.get('choices') or [])))
            value = match[0]
        elif kind == 'boolean':
            if not isinstance(value, bool):
                raise ArgError('"%s" is true or false.' % f.get('label'))
        else:
            number = as_number(value) if not isinstance(value, bool) else None
            if number is None:
                raise ArgError('"%s" is a number.' % f.get('label'))
            value = int(number) if float(number).is_integer() and abs(number) < 2 ** 53 else number
        out[f['name']] = value
    return out
