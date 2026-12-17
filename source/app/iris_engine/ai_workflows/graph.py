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

"""A workflow's graph: its check, its cleaned form, and how a run walks it (iris-ng 2026-12-16).

`check(graph)` returns the graph as it is stored (unknown keys dropped, defaults filled) and the problems, each
`{level, node, field, message}`:

    error        the graph cannot be saved (malformed, over a limit, a cycle, an edge to nowhere)
    incomplete   it can be saved but not switched on (a trigger that listens to nothing, an AI step without fields)
    warning      shown, nothing refused (a node no edge reaches)

A run walks a `Plan` (`plan(graph)`): `settle()` says which nodes are ready once a node has left by one of its ports.
Plain string tests and a bounded walk only: nothing here is a pattern over user text (code scanning #59).
"""

import json
from collections import namedtuple

from app.business.condition_eval import validate_tree
from app.models import ai_workflow_vocab as aw
from app.models import webhook_vocab as wv

_ID_FIRST = frozenset('abcdefghijklmnopqrstuvwxyz')
_ID_REST = frozenset('abcdefghijklmnopqrstuvwxyz0123456789_')


class GraphError(Exception):
    """The graph cannot be read at all (not an object with node and edge lists)."""


def is_identifier(value, limit=aw.NODE_ID_MAX):
    """`a`-`z` first, then `a`-`z`, `0`-`9` and `_`: usable as `nodes.<id>` and `vars.<name>` in a template."""
    return (isinstance(value, str) and 0 < len(value) <= limit and value[0] in _ID_FIRST
            and all(c in _ID_REST for c in value))


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


class _Problems:
    def __init__(self):
        self.items = []

    def add(self, level, message, node=None, field=None):
        self.items.append({'level': level, 'node': node, 'field': field, 'message': message})

    def error(self, message, node=None, field=None):
        self.add('error', message, node, field)

    def incomplete(self, message, node=None, field=None):
        self.add('incomplete', message, node, field)

    def warning(self, message, node=None, field=None):
        self.add('warning', message, node, field)


def _template(problems, value, node, field, limit, label, required=False):
    """A template field: text within `limit` whose syntax parses. Returns the cleaned text."""
    from app.iris_engine.webhooks.render import RenderError
    from app.iris_engine.webhooks.render import check_syntax
    if value is None:
        value = ''
    if not isinstance(value, str):
        problems.error('%s must be text.' % label, node, field)
        return ''
    if len(value) > limit:
        problems.error('%s is longer than %d characters.' % (label, limit), node, field)
        return value[:limit]
    if not value.strip():
        if required:
            problems.incomplete('%s is empty.' % label, node, field)
        return value
    try:
        check_syntax(value, label.lower())
    except RenderError as e:
        problems.error(str(e), node, field)
    return value


def _text(problems, value, node, field, limit, label):
    if value is None:
        return None
    if not isinstance(value, str):
        problems.error('%s must be text.' % label, node, field)
        return None
    if len(value) > limit:
        problems.error('%s is longer than %d characters.' % (label, limit), node, field)
        return value[:limit]
    return value.strip() or None


# ------------------------------------------------------------------------------ one node's settings

def _trigger(problems, node_id, config):
    events = config.get('events') or []
    if not isinstance(events, list):
        problems.error('The events must be a list.', node_id, 'events')
        events = []
    kept = []
    for name in events:
        if not isinstance(name, str) or name not in wv.EVENT_BY_NAME:
            problems.error('Unknown event %s.' % json.dumps(name)[:80], node_id, 'events')
        elif name in wv.NOT_WORKFLOW_TRIGGERS:
            problems.error('%s cannot start a workflow: it is what workflows do.' % wv.EVENT_BY_NAME[name].label,
                           node_id, 'events')
        elif name not in kept:
            kept.append(name)
    condition = config.get('condition') or None
    if condition is not None:
        for message in validate_tree(condition):
            problems.error('The condition: %s' % message, node_id, 'condition')
    manual = config.get('manual', False)
    if not isinstance(manual, bool):
        problems.error('"Run by hand" must be true or false.', node_id, 'manual')
        manual = False
    label = _text(problems, config.get('manual_label'), node_id, 'manual_label', wv.LABEL_MAX, 'The menu label')
    if not kept and not manual:
        problems.incomplete('The trigger listens to no event and cannot be run by hand.', node_id, 'events')
    return {'events': kept, 'condition': condition, 'manual': manual, 'manual_label': label}


def _gather(problems, node_id, config):
    domains = config.get('domains')
    if domains is None:
        domains = ['details']
    if not isinstance(domains, list):
        problems.error('The data to read must be a list.', node_id, 'domains')
        domains = []
    kept = []
    for name in domains:
        if not isinstance(name, str) or name not in aw.ALL_DOMAINS:
            problems.error('Unknown data %s.' % json.dumps(name)[:80], node_id, 'domains')
        elif name not in kept:
            kept.append(name)
    if not kept:
        problems.incomplete('Choose the data to read.', node_id, 'domains')
    leave_out_red = config.get('leave_out_red', True)
    if not isinstance(leave_out_red, bool):
        problems.error('"Leave out TLP:RED IOCs" must be true or false.', node_id, 'leave_out_red')
        leave_out_red = True
    return {'domains': kept, 'leave_out_red': leave_out_red}


def _fields(problems, node_id, fields):
    if fields is None:
        fields = []
    if not isinstance(fields, list):
        problems.error('The reply fields must be a list.', node_id, 'fields')
        return []
    if len(fields) > aw.FIELDS_MAX:
        problems.error('At most %d reply fields.' % aw.FIELDS_MAX, node_id, 'fields')
        fields = fields[:aw.FIELDS_MAX]
    kept, names = [], set()
    for i, field in enumerate(fields):
        where = 'fields.%d' % i
        if not isinstance(field, dict):
            problems.error('A reply field must be an object.', node_id, where)
            continue
        name = field.get('name')
        if not is_identifier(name):
            problems.error('A reply field name is a-z first, then a-z, 0-9 and _ (at most %d).' % aw.NODE_ID_MAX,
                           node_id, where + '.name')
            continue
        if name in names:
            problems.error('Two reply fields are named %s.' % name, node_id, where + '.name')
            continue
        names.add(name)
        kind = field.get('type', 'text')
        if kind not in aw.FIELD_TYPE_NAMES:
            problems.error('Unknown reply field type %s.' % json.dumps(kind)[:40], node_id, where + '.type')
            kind = 'text'
        required = field.get('required', True)
        if not isinstance(required, bool):
            problems.error('"Required" must be true or false.', node_id, where + '.required')
            required = True
        out = {'name': name, 'type': kind, 'required': required,
               'description': _text(problems, field.get('description'), node_id, where + '.description',
                                    aw.FIELD_DESCRIPTION_MAX, 'A field description')}
        if kind == 'choice':
            choices = field.get('choices')
            if not isinstance(choices, list) or not choices:
                problems.error('A "one of a list" field needs its choices.', node_id, where + '.choices')
                choices = []
            if len(choices) > aw.CHOICES_MAX:
                problems.error('At most %d choices.' % aw.CHOICES_MAX, node_id, where + '.choices')
                choices = choices[:aw.CHOICES_MAX]
            clean = []
            for c in choices:
                if not isinstance(c, str) or not c.strip() or len(c) > aw.CHOICE_MAX:
                    problems.error('A choice is text of 1 to %d characters.' % aw.CHOICE_MAX, node_id,
                                   where + '.choices')
                elif c.strip().lower() not in [x.lower() for x in clean]:
                    clean.append(c.strip())
            out['choices'] = clean
        kept.append(out)
    return kept


def _ai(problems, node_id, config, gather_ids):
    instructions = _template(problems, config.get('instructions'), node_id, 'instructions', aw.INSTRUCTIONS_MAX,
                             'The instruction text', required=True)
    fields = _fields(problems, node_id, config.get('fields'))
    if not fields:
        problems.incomplete('Name at least one field the reply must hold.', node_id, 'fields')
    data_from = config.get('data_from')
    if data_from is not None:
        if not isinstance(data_from, list):
            problems.error('"Data from" must be a list of Gather nodes.', node_id, 'data_from')
            data_from = None
        else:
            clean = []
            for ref in data_from:
                if ref not in gather_ids:
                    problems.error('"Data from" names %s, which is no Gather node.' % json.dumps(ref)[:60],
                                   node_id, 'data_from')
                elif ref not in clean:
                    clean.append(ref)
            data_from = clean
    max_tokens = config.get('max_tokens', aw.AI_TOKENS_DEFAULT)
    if not isinstance(max_tokens, int) or isinstance(max_tokens, bool) \
            or not aw.AI_TOKENS_MIN <= max_tokens <= aw.AI_TOKENS_MAX:
        problems.error('The reply budget is a whole number from %d to %d.' % (aw.AI_TOKENS_MIN, aw.AI_TOKENS_MAX),
                       node_id, 'max_tokens')
        max_tokens = aw.AI_TOKENS_DEFAULT
    return {'instructions': instructions, 'fields': fields, 'data_from': data_from, 'max_tokens': max_tokens}


def _condition(problems, node_id, config):
    condition = config.get('condition') or None
    if condition is None:
        problems.incomplete('The condition is empty.', node_id, 'condition')
    else:
        for message in validate_tree(condition):
            problems.error('The condition: %s' % message, node_id, 'condition')
    return {'condition': condition}


def _set(problems, node_id, config):
    values = config.get('values') or []
    if not isinstance(values, list):
        problems.error('The variables must be a list.', node_id, 'values')
        values = []
    if len(values) > aw.VARS_MAX:
        problems.error('At most %d variables.' % aw.VARS_MAX, node_id, 'values')
        values = values[:aw.VARS_MAX]
    kept, names = [], set()
    for i, item in enumerate(values):
        where = 'values.%d' % i
        if not isinstance(item, dict) or not is_identifier(item.get('name')):
            problems.error('A variable name is a-z first, then a-z, 0-9 and _ (at most %d).' % aw.NODE_ID_MAX,
                           node_id, where + '.name')
            continue
        if item['name'] in names:
            problems.error('Two variables are named %s.' % item['name'], node_id, where + '.name')
            continue
        names.add(item['name'])
        kind = item.get('type', 'text')
        if kind not in aw.VAR_TYPE_NAMES:
            problems.error('Unknown variable type %s.' % json.dumps(kind)[:40], node_id, where + '.type')
            kind = 'text'
        value = _template(problems, item.get('value'), node_id, where + '.value', aw.VALUE_TEMPLATE_MAX,
                          'A variable value')
        kept.append({'name': item['name'], 'type': kind, 'value': value})
    if not kept:
        problems.incomplete('Name at least one variable.', node_id, 'values')
    return {'values': kept}


def _choices(problems, node_id, where, choices):
    if not isinstance(choices, list) or not choices:
        problems.error('A "one of a list" field needs its choices.', node_id, where + '.choices')
        return []
    if len(choices) > aw.CHOICES_MAX:
        problems.error('At most %d choices.' % aw.CHOICES_MAX, node_id, where + '.choices')
        choices = choices[:aw.CHOICES_MAX]
    clean = []
    for c in choices:
        if not isinstance(c, str) or not c.strip() or len(c) > aw.CHOICE_MAX:
            problems.error('A choice is text of 1 to %d characters.' % aw.CHOICE_MAX, node_id, where + '.choices')
        elif c.strip().lower() not in [x.lower() for x in clean]:
            clean.append(c.strip())
    return clean


def _condition_or_none(problems, node_id, value, field, label):
    if not value:
        return None
    for message in validate_tree(value):
        problems.error('%s: %s' % (label, message), node_id, field)
    return value


def _suggest(problems, node_id, config):
    title = _template(problems, config.get('title'), node_id, 'title', aw.VALUE_TEMPLATE_MAX, 'The title',
                      required=True)
    rationale = _template(problems, config.get('rationale'), node_id, 'rationale', aw.INSTRUCTIONS_MAX,
                          'The rationale')
    confidence = _template(problems, config.get('confidence'), node_id, 'confidence', aw.VALUE_TEMPLATE_MAX,
                           'The confidence')
    severity = config.get('severity') or None
    if severity is not None and severity not in aw.SUGGESTION_SEVERITIES:
        problems.error('The severity is one of %s.' % ', '.join(aw.SUGGESTION_SEVERITIES), node_id, 'severity')
        severity = None
    actions = config.get('actions') or []
    if not isinstance(actions, list):
        problems.error('The actions must be a list.', node_id, 'actions')
        actions = []
    if len(actions) > aw.ACTIONS_MAX:
        problems.error('At most %d actions in one suggestion.' % aw.ACTIONS_MAX, node_id, 'actions')
        actions = actions[:aw.ACTIONS_MAX]
    kept = []
    entities = set()
    for i, action in enumerate(actions):
        where = 'actions.%d' % i
        if not isinstance(action, dict):
            problems.error('An action must be an object.', node_id, where)
            continue
        spec = aw.ACTION_BY_NAME.get(action.get('type'))
        if spec is None:
            problems.error('Unknown action %s.' % json.dumps(action.get('type'))[:60], node_id, where + '.type')
            continue
        entities.add(spec.entity)
        args = action.get('args') or {}
        if not isinstance(args, dict):
            problems.error('The arguments of an action are an object.', node_id, where + '.args')
            args = {}
        names = {a.name for a in spec.args}
        for name in args:
            if name not in names:
                problems.error('%s takes no argument %s.' % (spec.label, json.dumps(name)[:40]), node_id,
                               where + '.args')
        clean_args = {}
        for arg in spec.args:
            value = _template(problems, args.get(arg.name), node_id, '%s.args.%s' % (where, arg.name),
                              aw.INSTRUCTIONS_MAX, '%s: %s' % (spec.label, arg.label), required=arg.required)
            if value.strip():
                clean_args[arg.name] = value
        if spec.name in aw.ONE_ARG_NEEDED and not clean_args:
            problems.incomplete('%s: fill in at least one change.' % spec.label, node_id, where + '.args')
        kept.append({'type': spec.name, 'args': clean_args})
    if not kept:
        problems.incomplete('Choose at least one action.', node_id, 'actions')
    if len(entities) > 1:
        problems.error('One suggestion holds actions on a case or actions on an alert, not both.', node_id, 'actions')
    only_when = _condition_or_none(problems, node_id, config.get('only_when'), 'only_when', '"Only when"')
    return {'title': title, 'rationale': rationale, 'confidence': confidence, 'severity': severity, 'actions': kept,
            'only_when': only_when, 'notify': _notify(problems, node_id, config)}


def _notify(problems, node_id, config):
    who = config.get('notify', aw.NOTIFY_DEFAULT)
    if who not in aw.NOTIFY_NAMES:
        problems.error('Who is told is one of %s.' % ', '.join(aw.NOTIFY_NAMES), node_id, 'notify')
        return aw.NOTIFY_DEFAULT
    return who


def _form(problems, node_id, fields):
    if fields is None:
        fields = []
    if not isinstance(fields, list):
        problems.error('The form fields must be a list.', node_id, 'fields')
        return []
    if len(fields) > aw.FORM_FIELDS_MAX:
        problems.error('At most %d form fields.' % aw.FORM_FIELDS_MAX, node_id, 'fields')
        fields = fields[:aw.FORM_FIELDS_MAX]
    kept, names = [], set()
    for i, field in enumerate(fields):
        where = 'fields.%d' % i
        if not isinstance(field, dict):
            problems.error('A form field must be an object.', node_id, where)
            continue
        name = field.get('name')
        if not is_identifier(name):
            problems.error('A form field name is a-z first, then a-z, 0-9 and _ (at most %d).' % aw.NODE_ID_MAX,
                           node_id, where + '.name')
            continue
        if name in names:
            problems.error('Two form fields are named %s.' % name, node_id, where + '.name')
            continue
        names.add(name)
        kind = field.get('type', 'text')
        if kind not in aw.FORM_FIELD_TYPE_NAMES:
            problems.error('Unknown form field type %s.' % json.dumps(kind)[:40], node_id, where + '.type')
            kind = 'text'
        required = field.get('required', True)
        if not isinstance(required, bool):
            problems.error('"Required" must be true or false.', node_id, where + '.required')
            required = True
        label = _text(problems, field.get('label'), node_id, where + '.label', aw.FORM_LABEL_MAX, 'A field label')
        out = {'name': name, 'type': kind, 'required': required, 'label': label or name,
               'description': _text(problems, field.get('description'), node_id, where + '.description',
                                    aw.FIELD_DESCRIPTION_MAX, 'A field description')}
        if kind == 'choice':
            out['choices'] = _choices(problems, node_id, where, field.get('choices'))
        kept.append(out)
    return kept


def _ask(problems, node_id, config):
    title = _template(problems, config.get('title'), node_id, 'title', aw.VALUE_TEMPLATE_MAX, 'The question',
                      required=True)
    rationale = _template(problems, config.get('rationale'), node_id, 'rationale', aw.INSTRUCTIONS_MAX,
                          'The rationale')
    fields = _form(problems, node_id, config.get('fields'))
    if not fields:
        problems.incomplete('Add at least one field the analyst answers.', node_id, 'fields')
    hours = config.get('timeout_hours', aw.QUESTION_HOURS_DEFAULT)
    if not isinstance(hours, int) or isinstance(hours, bool) \
            or not aw.QUESTION_HOURS_MIN <= hours <= aw.QUESTION_HOURS_MAX:
        problems.error('The wait is a whole number of hours from %d to %d.' % (aw.QUESTION_HOURS_MIN,
                                                                                aw.QUESTION_HOURS_MAX),
                       node_id, 'timeout_hours')
        hours = aw.QUESTION_HOURS_DEFAULT
    return {'title': title, 'rationale': rationale, 'fields': fields, 'timeout_hours': hours,
            'notify': _notify(problems, node_id, config)}


def _stop(problems, node_id, config):
    outcome = config.get('outcome', 'succeeded')
    if outcome not in aw.STOP_OUTCOMES:
        problems.error('A stop ends the run as succeeded or failed.', node_id, 'outcome')
        outcome = 'succeeded'
    reason = _template(problems, config.get('reason'), node_id, 'reason', wv.LABEL_MAX * 5, 'The reason')
    return {'outcome': outcome, 'reason': reason}


def _note(problems, node_id, config):
    return {'text': _text(problems, config.get('text'), node_id, 'text', aw.NOTE_TEXT_MAX, 'The note') or ''}


# ------------------------------------------------------------------------------ the whole graph

def _reachable(start, out_edges, edges):
    seen, stack = set(), [start] if start else []
    while stack:
        n = stack.pop()
        if n in seen:
            continue
        seen.add(n)
        stack.extend(edges[i]['to'] for i in out_edges.get(n, ()))
    return seen


def _has_cycle(ids, out_edges, edges):
    """Kahn's walk: what is left once every node without an incoming edge is taken away lies on a cycle."""
    incoming = {n: 0 for n in ids}
    for e in edges:
        incoming[e['to']] += 1
    ready = [n for n, k in incoming.items() if k == 0]
    taken = 0
    while ready:
        n = ready.pop()
        taken += 1
        for i in out_edges.get(n, ()):
            t = edges[i]['to']
            incoming[t] -= 1
            if incoming[t] == 0:
                ready.append(t)
    return taken != len(ids)


def check(graph):
    """(the graph as stored, problems). Raises GraphError when it is not a graph at all."""
    if not isinstance(graph, dict) or not isinstance(graph.get('nodes', []), list) \
            or not isinstance(graph.get('edges', []), list):
        raise GraphError('A workflow graph is an object with a list of nodes and a list of edges.')
    problems = _Problems()
    try:            # allow_nan=False: NaN and Infinity are no JSON, and the database refuses them
        size = len(json.dumps(graph, ensure_ascii=False, allow_nan=False).encode('utf-8'))
    except (TypeError, ValueError) as e:
        raise GraphError('The graph is not plain JSON.') from e
    if size > aw.GRAPH_BYTES_MAX:
        problems.error('The graph is larger than %d KB.' % (aw.GRAPH_BYTES_MAX // 1024))
    raw_nodes, raw_edges = graph.get('nodes') or [], graph.get('edges') or []
    if len(raw_nodes) > aw.GRAPH_NODES_MAX:
        problems.error('At most %d nodes.' % aw.GRAPH_NODES_MAX)
        raw_nodes = raw_nodes[:aw.GRAPH_NODES_MAX]
    if len(raw_edges) > aw.GRAPH_EDGES_MAX:
        problems.error('At most %d connections.' % aw.GRAPH_EDGES_MAX)
        raw_edges = raw_edges[:aw.GRAPH_EDGES_MAX]

    nodes, by_id = [], {}
    for i, node in enumerate(raw_nodes):
        if not isinstance(node, dict):
            problems.error('Node %d is not an object.' % (i + 1))
            continue
        node_id = node.get('id')
        if not is_identifier(node_id):
            problems.error('Node %d: an id is a-z first, then a-z, 0-9 and _ (at most %d).'
                           % (i + 1, aw.NODE_ID_MAX))
            continue
        if node_id in by_id:
            problems.error('Two nodes have the id %s.' % node_id, node_id)
            continue
        kind = node.get('type')
        if kind not in aw.NODE_TYPE_NAMES:
            problems.error('Unknown node type %s.' % json.dumps(kind)[:40], node_id, 'type')
            continue
        x, y = node.get('x', 0), node.get('y', 0)
        if not _number(x) or not _number(y) or abs(x) > aw.COORD_MAX or abs(y) > aw.COORD_MAX:
            problems.error('A node position is a number within %d.' % aw.COORD_MAX, node_id, 'position')
            x, y = 0, 0
        label = _text(problems, node.get('label'), node_id, 'label', aw.LABEL_MAX, 'The label')
        config = node.get('config') or {}
        if not isinstance(config, dict):
            problems.error('The settings of a node are an object.', node_id, 'config')
            config = {}
        clean = {'id': node_id, 'type': kind, 'x': x, 'y': y, 'label': label, 'config': config}
        nodes.append(clean)
        by_id[node_id] = clean

    triggers = [n['id'] for n in nodes if n['type'] == 'trigger']
    if len(triggers) > 1:
        problems.error('A workflow has one trigger.', triggers[1])
    elif not triggers:
        problems.incomplete('A workflow needs a trigger.')
    gather_ids = {n['id'] for n in nodes if n['type'] == 'gather'}
    for node in nodes:
        handler = _CONFIG[node['type']]
        node['config'] = handler(problems, node['id'], node['config'], gather_ids) \
            if node['type'] == 'ai' else handler(problems, node['id'], node['config'])

    edges, seen = [], set()
    for i, edge in enumerate(raw_edges):
        if not isinstance(edge, dict):
            problems.error('Connection %d is not an object.' % (i + 1))
            continue
        source, port, target = edge.get('from'), edge.get('port'), edge.get('to')
        a, b = by_id.get(source) if isinstance(source, str) else None, \
            by_id.get(target) if isinstance(target, str) else None
        if a is None or b is None:
            problems.error('Connection %d joins a node that does not exist.' % (i + 1))
            continue
        if port not in aw.NODE_BY_NAME[a['type']].ports:
            problems.error('A %s has no output %s.' % (aw.NODE_BY_NAME[a['type']].label,
                                                         json.dumps(port)[:40]), source, 'edges')
            continue
        if not aw.NODE_BY_NAME[b['type']].executed or b['type'] == 'trigger':
            problems.error('Nothing can be connected into a %s.' % aw.NODE_BY_NAME[b['type']].label, target, 'edges')
            continue
        if source == target:
            problems.error('A node cannot be connected to itself.', source, 'edges')
            continue
        if (source, port, target) in seen:
            continue
        seen.add((source, port, target))
        edges.append({'from': source, 'port': port, 'to': target})

    out_edges = {}
    for i, e in enumerate(edges):
        out_edges.setdefault(e['from'], []).append(i)
    executed = [n['id'] for n in nodes if aw.NODE_BY_NAME[n['type']].executed]
    if _has_cycle(executed, out_edges, edges):
        problems.error('The connections go round in a circle: a run would never end.')
    if len(triggers) == 1:
        reached = _reachable(triggers[0], out_edges, edges)
        for n in executed:
            if n not in reached:
                problems.warning('Nothing leads to this node: it never runs.', n)
        if not out_edges.get(triggers[0]):
            problems.incomplete('The trigger is connected to nothing.', triggers[0])
    return {'format': aw.FORMAT, 'nodes': nodes, 'edges': edges}, problems.items


_CONFIG = {'trigger': _trigger, 'gather': _gather, 'ai': _ai, 'condition': _condition, 'set': _set,
           'suggest': _suggest, 'ask': _ask, 'stop': _stop, 'note': _note}


def blocking(problems, level='error'):
    """The problems that refuse a save (`error`) or a switch on (`incomplete` too)."""
    levels = ('error',) if level == 'error' else ('error', 'incomplete')
    return [p for p in problems if p['level'] in levels]


def trigger_of(graph):
    """(events, condition, manual, manual_label) of a checked graph's trigger, or ([], None, False, None)."""
    for node in graph.get('nodes') or []:
        if node.get('type') == 'trigger':
            c = node.get('config') or {}
            return list(c.get('events') or []), c.get('condition'), bool(c.get('manual')), c.get('manual_label')
    return [], None, False, None


# ------------------------------------------------------------------------------ walking it

Plan = namedtuple('Plan', 'nodes edges out_edges in_edges trigger reachable')


def plan(graph):
    """The walkable form of a CHECKED graph."""
    nodes = {n['id']: n for n in graph.get('nodes') or []}
    edges = graph.get('edges') or []
    out_edges, in_edges = {}, {}
    for i, e in enumerate(edges):
        out_edges.setdefault(e['from'], []).append(i)
        in_edges.setdefault(e['to'], []).append(i)
    trigger = next((n for n, node in nodes.items() if node['type'] == 'trigger'), None)
    return Plan(nodes, edges, out_edges, in_edges, trigger, _reachable(trigger, out_edges, edges))


def start_state(p):
    """A run's first state: the edges out of nodes no path reaches are settled already, or what they lead to would
    wait for them for ever."""
    dead = [i for i, e in enumerate(p.edges) if e['from'] not in p.reachable]
    return {'fired': [], 'dead': dead, 'done': []}


def settle(p, state, node_id, port, queued=()):
    """`node_id` ended, leaving by `port` (None: by none of them). Returns the nodes that became ready, in edge order,
    and updates `state` ({fired, dead, done}: lists, as stored); `queued` = the nodes already waiting their turn. A node
    whose incoming edges all settled runs when one of them fired; when none did it is settled too, and so is
    everything only it leads to."""
    fired, dead, done = set(state['fired']), set(state['dead']), set(state['done'])
    queued = set(queued)
    ready, stack = [], [(node_id, port)]
    while stack:
        current, leaving = stack.pop(0)
        done.add(current)
        for i in p.out_edges.get(current, ()):
            (fired if p.edges[i]['port'] == leaving else dead).add(i)
        for i in p.out_edges.get(current, ()):
            target = p.edges[i]['to']
            if target in done or target in queued or target in ready:
                continue
            incoming = p.in_edges.get(target, ())
            if not all(j in fired or j in dead for j in incoming):
                continue
            if any(j in fired for j in incoming):
                ready.append(target)
            else:
                stack.append((target, None))
    state['fired'], state['dead'], state['done'] = sorted(fired), sorted(dead), sorted(done)
    return ready
