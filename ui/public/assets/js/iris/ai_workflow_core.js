/* Settings -> AI workflows: the editor's logic without a page (iris-ng 2026-12-16).
 *
 * window.IrisWorkflowCore - import-free (ui/public: Vite never tree-shakes it), no DOM, so a suite runs it in node.
 * ai_workflow_editor.js draws what these functions decide; every function that needs the node types takes the page's
 * vocabulary (GET /api/v2/manage/ai-workflows/vocab, embedded in the page) as `V`.
 *
 *   types(V)                          {name: {label, ports, executed}}
 *   check(graph, V)                   the graph's STRUCTURAL problems, each {level, node, field, message}, worded and
 *                                     ordered as the server's check words them (a shared fixture holds both to it);
 *                                     what a node's settings hold (templates, conditions, fields) only the server judges
 *   canConnect(graph, from, port, to, V)   null, or why that connection is refused
 *   wouldCycle(graph, from, to)       would an edge from -> to close a circle
 *   newId / defaults / addNode / removeNodes / moveNode / connect / disconnect / copy / paste   changes, in place
 *   history(max)                      undo / redo of whole-graph snapshots (text)
 *   layout(graph, V[, direction]) / needsLayout    positions by depth from the trigger (left to right or top to
 *                                  bottom), for an import without them and for Arrange
 *   directionOf(graph)             'LR' or 'TB' (only 'TB' is ever stored: left to right is the absence)
 *   groups(V)                      the palette's groups, every node type in one
 *   exportDoc(workflow) / importText(text, V)   the portable file (format iris-ng-ai-workflow/1; secrets left out, a
 *                                  keystore reference kept - withoutSecrets / secretsLeftOut / isKeyRef)
 *   summary(node, V)                  one line about a node's settings, for its box
 *   contextFields(graph, nodeId, V)   what a Condition or "only when" can name at that node
 *   blurb(type) / guide(V, example) / guideMarkdown(sections)   the JSON guide: how to write the file, from the
 *                                  vocabulary, as sections (the page draws them) or Markdown (Copy)
 *
 * A graph is {nodes: [{id, type, x, y, label, config}], edges: [{from, port, to}]}.
 */
(function (root) {
    'use strict';
    var C = {};
    C.FORMAT = 'iris-ng-ai-workflow/1';
    C.GRID = 8;
    var ID_MAX = 32, LABEL_MAX = 80, COORD_MAX = 100000;
    var PORT_LABELS = {next: 'next', ok: 'ok', error: 'error', yes: 'yes', no: 'no', answered: 'answered', timed_out: 'timed out',
        failed: 'failed'};

    function has(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
    function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
    function isNum(v) { return typeof v === 'number' && isFinite(v); }
    /* A map keyed by node ids: no prototype, so a node named "constructor" finds nothing it did not put there. */
    function dict() { return Object.create(null); }
    C.dict = dict;
    /* What the server can write as UTF-8: no surrogate without its pair, in a value or a key. */
    function wellFormed(s) {
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c >= 0xd800 && c <= 0xdbff) {
                var d = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
                if (d >= 0xdc00 && d <= 0xdfff) { i += 1; continue; }
                return false;
            }
            if (c >= 0xdc00 && c <= 0xdfff) { return false; }
        }
        return true;
    }
    function plainJson(v) {
        if (typeof v === 'string') { return wellFormed(v); }
        if (Array.isArray(v)) { return v.every(plainJson); }
        if (isObj(v)) { return Object.keys(v).every(function (k) { return wellFormed(k) && plainJson(v[k]); }); }
        return true;
    }
    /* Python's truth: what `x or {}` replaces */
    function falsy(v) {
        return v === null || v === undefined || v === false || v === 0 || v === '' ||
            (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
    }
    function chars(s) { return Array.from(s).length; }     // a length in code points, as Python counts
    C.isIdentifier = function (v, limit) {
        limit = limit || ID_MAX;
        return typeof v === 'string' && v.length > 0 && v.length <= limit && /^[a-z][a-z0-9_]*$/.test(v);
    };
    /* Python's repr of a float that is not a whole number: the same shortest digits, written with an exponent below
       1e-4 (JavaScript: below 1e-6) and two exponent digits at least. A whole number is written as JavaScript writes it:
       once parsed, 1 and 1.0 are one number here, so a graph this page writes never holds a 1.0. */
    function pyNumber(v) {
        if (!isFinite(v)) { return v > 0 ? 'Infinity' : (v < 0 ? '-Infinity' : 'NaN'); }
        if (Number.isInteger(v) || Math.abs(v) >= 1e-4) { return String(v); }
        var m = v.toExponential().split('e'), exp = parseInt(m[1], 10);
        return m[0] + 'e' + (exp < 0 ? '-' : '+') + ('0' + Math.abs(exp)).slice(-Math.max(2, String(Math.abs(exp)).length));
    }
    C.pyNumber = pyNumber;
    /* json.dumps(value) with Python's defaults (ASCII only, ", " and ": "): the server quotes a bad value this way */
    function pyDumps(v, ascii) {
        if (v === null || v === undefined) { return 'null'; }
        if (v === true) { return 'true'; }
        if (v === false) { return 'false'; }
        if (typeof v === 'number') { return pyNumber(v); }
        if (typeof v === 'string') {
            var s = JSON.stringify(v);
            return ascii === false ? s : s.replace(/[\u007f-\uffff]/g, function (c) {
                return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
            });
        }
        if (Array.isArray(v)) { return '[' + v.map(function (x) { return pyDumps(x, ascii); }).join(', ') + ']'; }
        return '{' + Object.keys(v).map(function (k) { return pyDumps(k, ascii) + ': ' + pyDumps(v[k], ascii); }).join(', ') + '}';
    }
    C.pyDumps = pyDumps;
    function utf8Length(s) {
        var n = 0;
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c < 0x80) { n += 1; } else if (c < 0x800) { n += 2; }
            else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { n += 4; i += 1; } else { n += 3; }
        }
        return n;
    }

    C.types = function (V) {
        var out = dict();
        ((V && V.node_types) || []).forEach(function (t) { out[t.name] = {label: t.label, ports: t.ports.slice(), executed: !!t.executed}; });
        return out;
    };
    C.portLabel = function (port) { return has(PORT_LABELS, port) ? PORT_LABELS[port] : String(port); };
    /* The palette: the vocabulary's groups in their order, each with its node types; a type no group names goes in a
       last group of its own, so the palette always offers every type. */
    C.groups = function (V) {
        var byName = dict(), placed = dict(), out = [];
        ((V && V.node_types) || []).forEach(function (t) { byName[t.name] = t; });
        ((V && V.node_groups) || []).forEach(function (g) {
            if (!isObj(g) || !Array.isArray(g.types)) { return; }
            var types = g.types.filter(function (k) {                  // each type once, in the first group that names it
                if (typeof k !== 'string' || !has(byName, k) || has(placed, k)) { return false; }
                placed[k] = true;
                return true;
            });
            if (types.length) { out.push({key: String(g.key), label: String(g.label), types: types.map(function (k) { return byName[k]; })}); }
        });
        var rest = ((V && V.node_types) || []).filter(function (t) { return !has(placed, t.name); });
        if (rest.length) { out.push({key: 'other', label: 'Other', types: rest}); }
        return out;
    };
    C.DIRECTIONS = ['LR', 'TB'];
    C.directionOf = function (graph) { return isObj(graph) && graph.direction === 'TB' ? 'TB' : 'LR'; };
    function limit(V, key, fallback) { return V && V.limits && isNum(V.limits[key]) ? V.limits[key] : fallback; }

    /* ------------------------------------------------------------------ the structural check */
    C.check = function (graph, V) {
        var T = C.types(V), problems = [];
        function add(level, message, node, field) {
            problems.push({level: level, node: node === undefined ? null : node, field: field === undefined ? null : field, message: message});
        }
        if (!isObj(graph) || (has(graph, 'nodes') && !Array.isArray(graph.nodes)) || (has(graph, 'edges') && !Array.isArray(graph.edges))) {
            add('error', 'A workflow graph is an object with a list of nodes and a list of edges.');
            return problems;
        }
        if (!plainJson(graph)) { add('error', 'The graph is not plain JSON.'); return problems; }
        var bytesMax = limit(V, 'graph_bytes', 1024 * 1024);
        if (utf8Length(pyDumps(graph, false)) > bytesMax) { add('error', 'The graph is larger than ' + Math.floor(bytesMax / 1024) + ' KB.'); }
        var rawNodes = falsy(graph.nodes) ? [] : graph.nodes, rawEdges = falsy(graph.edges) ? [] : graph.edges;
        var nodesMax = limit(V, 'nodes', 200), edgesMax = limit(V, 'edges', 400), idMax = limit(V, 'node_id', ID_MAX);
        var labelMax = limit(V, 'label', LABEL_MAX);
        if (rawNodes.length > nodesMax) { add('error', 'At most ' + nodesMax + ' nodes.'); rawNodes = rawNodes.slice(0, nodesMax); }
        if (rawEdges.length > edgesMax) { add('error', 'At most ' + edgesMax + ' connections.'); rawEdges = rawEdges.slice(0, edgesMax); }

        var nodes = [], byId = dict();
        rawNodes.forEach(function (node, i) {
            if (!isObj(node)) { add('error', 'Node ' + (i + 1) + ' is not an object.'); return; }
            var id = node.id;
            if (!C.isIdentifier(id, idMax)) {
                add('error', 'Node ' + (i + 1) + ': an id is a-z first, then a-z, 0-9 and _ (at most ' + idMax + ').');
                return;
            }
            if (has(byId, id)) { add('error', 'Two nodes have the id ' + id + '.', id); return; }
            var kind = node.type;
            if (typeof kind !== 'string' || !has(T, kind)) { add('error', 'Unknown node type ' + pyDumps(kind).slice(0, 40) + '.', id, 'type'); return; }
            var x = has(node, 'x') ? node.x : 0, y = has(node, 'y') ? node.y : 0;
            if (!isNum(x) || !isNum(y) || Math.abs(x) > COORD_MAX || Math.abs(y) > COORD_MAX) {
                add('error', 'A node position is a number within ' + COORD_MAX + '.', id, 'position');
            }
            var label = node.label;
            if (label !== null && label !== undefined) {
                if (typeof label !== 'string') { add('error', 'The label must be text.', id, 'label'); }
                else if (chars(label) > labelMax) { add('error', 'The label is longer than ' + labelMax + ' characters.', id, 'label'); }
            }
            if (!falsy(node.config) && !isObj(node.config)) { add('error', 'The settings of a node are an object.', id, 'config'); }
            var clean = {id: id, type: kind};
            nodes.push(clean);
            byId[id] = clean;
        });

        var triggers = nodes.filter(function (n) { return n.type === 'trigger'; }).map(function (n) { return n.id; });
        if (triggers.length > 1) { add('error', 'A workflow has one trigger.', triggers[1]); }
        else if (!triggers.length) { add('incomplete', 'A workflow needs a trigger.'); }

        var edges = [], seen = dict();
        rawEdges.forEach(function (edge, i) {
            if (!isObj(edge)) { add('error', 'Connection ' + (i + 1) + ' is not an object.'); return; }
            var source = edge.from, port = edge.port, target = edge.to;
            var a = typeof source === 'string' && has(byId, source) ? byId[source] : null;
            var b = typeof target === 'string' && has(byId, target) ? byId[target] : null;
            if (!a || !b) { add('error', 'Connection ' + (i + 1) + ' joins a node that does not exist.'); return; }
            if (typeof port !== 'string' || T[a.type].ports.indexOf(port) < 0) {
                add('error', 'A ' + T[a.type].label + ' has no output ' + pyDumps(port).slice(0, 40) + '.', source, 'edges');
                return;
            }
            if (!T[b.type].executed || b.type === 'trigger') {
                add('error', 'Nothing can be connected into a ' + T[b.type].label + '.', target, 'edges');
                return;
            }
            if (source === target) { add('error', 'A node cannot be connected to itself.', source, 'edges'); return; }
            var key = JSON.stringify([source, port, target]);
            if (has(seen, key)) { return; }
            seen[key] = true;
            edges.push({from: source, port: port, to: target});
        });

        var out = dict();
        edges.forEach(function (e, i) { (out[e.from] = out[e.from] || []).push(i); });
        var executed = nodes.filter(function (n) { return T[n.type].executed; }).map(function (n) { return n.id; });
        if (hasCycle(executed, out, edges)) { add('error', 'The connections go round in a circle: a run would never end.'); }
        if (triggers.length === 1) {
            var reached = reachable(triggers[0], out, edges);
            executed.forEach(function (n) { if (!has(reached, n)) { add('warning', 'Nothing leads to this node: it never runs.', n); } });
            if (!out[triggers[0]] || !out[triggers[0]].length) { add('incomplete', 'The trigger is connected to nothing.', triggers[0]); }
        }
        return problems;
    };
    function reachable(start, out, edges) {
        var seenNodes = dict(), stack = start ? [start] : [];
        while (stack.length) {
            var n = stack.pop();
            if (has(seenNodes, n)) { continue; }
            seenNodes[n] = true;
            (out[n] || []).forEach(function (i) { stack.push(edges[i].to); });
        }
        return seenNodes;
    }
    /* Kahn's walk: what is left once every node without an incoming edge is taken away lies on a circle. */
    function hasCycle(ids, out, edges) {
        var incoming = dict(), ready = [], taken = 0;
        ids.forEach(function (n) { incoming[n] = 0; });
        edges.forEach(function (e) { incoming[e.to] = (incoming[e.to] || 0) + 1; });
        Object.keys(incoming).forEach(function (n) { if (incoming[n] === 0) { ready.push(n); } });
        while (ready.length) {
            var n = ready.pop();
            taken += 1;
            (out[n] || []).forEach(function (i) {
                var t = edges[i].to;
                incoming[t] -= 1;
                if (incoming[t] === 0) { ready.push(t); }
            });
        }
        return taken !== Object.keys(incoming).length;
    }
    C.levelRank = function (level) { return level === 'error' ? 0 : (level === 'incomplete' ? 1 : 2); };

    /* ------------------------------------------------------------------ connections */
    function node(graph, id) {
        for (var i = 0; i < graph.nodes.length; i++) { if (graph.nodes[i].id === id) { return graph.nodes[i]; } }
        return null;
    }
    C.node = node;
    C.wouldCycle = function (graph, from, to) {
        if (from === to) { return true; }
        var out = dict();
        graph.edges.forEach(function (e) { (out[e.from] = out[e.from] || []).push(e.to); });
        var seenNodes = dict(), stack = [to];
        while (stack.length) {
            var n = stack.pop();
            if (n === from) { return true; }
            if (has(seenNodes, n)) { continue; }
            seenNodes[n] = true;
            (out[n] || []).forEach(function (t) { stack.push(t); });
        }
        return false;
    };
    C.canConnect = function (graph, from, port, to, V) {
        var T = C.types(V), a = node(graph, from), b = node(graph, to);
        if (!a || !b || !has(T, a.type) || !has(T, b.type)) { return 'One of the two nodes is gone.'; }
        if (T[a.type].ports.indexOf(port) < 0) { return 'A ' + T[a.type].label + ' has no output ' + C.portLabel(port) + '.'; }
        if (!T[b.type].executed || b.type === 'trigger') { return 'Nothing can be connected into a ' + T[b.type].label + '.'; }
        if (from === to) { return 'A node cannot be connected to itself.'; }
        for (var i = 0; i < graph.edges.length; i++) {
            var e = graph.edges[i];
            if (e.from === from && e.port === port && e.to === to) { return 'These two are connected that way already.'; }
        }
        if (graph.edges.length >= limit(V, 'edges', 400)) { return 'At most ' + limit(V, 'edges', 400) + ' connections.'; }
        if (C.wouldCycle(graph, from, to)) { return 'That connection would close a circle: a run would never end.'; }
        return null;
    };
    C.connect = function (graph, from, port, to, V) {
        var why = C.canConnect(graph, from, port, to, V);
        if (why) { return why; }
        graph.edges.push({from: from, port: port, to: to});
        return null;
    };
    C.disconnect = function (graph, edge) {
        var before = graph.edges.length;
        graph.edges = graph.edges.filter(function (e) { return !(e.from === edge.from && e.port === edge.port && e.to === edge.to); });
        return before - graph.edges.length;
    };

    /* ------------------------------------------------------------------ nodes */
    C.snap = function (v) { return (Math.round((isNum(v) ? v : 0) / C.GRID) * C.GRID) || 0; };   // || 0: never -0
    function clampCoord(v) { return Math.max(-COORD_MAX, Math.min(COORD_MAX, C.snap(v))); }
    C.newId = function (graph, type, taken) {
        var ids = dict();
        graph.nodes.forEach(function (n) { ids[n.id] = true; });
        Object.keys(taken || {}).forEach(function (k) { ids[k] = true; });
        var base = C.isIdentifier(type) ? type.slice(0, 24) : 'node';
        if (base === 'trigger' && !ids.trigger) { return 'trigger'; }
        for (var i = 1; i < 100000; i++) { if (!ids[base + '_' + i]) { return base + '_' + i; } }
        return null;
    };
    C.defaults = function (type, V) {
        var L = (V && V.limits) || {};
        var notify = (V && V.notify_default) || 'owner';
        switch (type) {
        case 'trigger': return {events: [], condition: null, manual: false, manual_label: null,
            manual_menus: ((V && V.menus_default) || ['case', 'alert']).slice(), schedule: null, called: false};
        case 'gather': return {domains: ['details'], leave_out_red: true};
        case 'find_related':
            var R = (V && V.related) || {};
            return {look_for: ['cases', 'alerts'], match: ['iocs', 'assets'], same_customer: true, include_closed: false,
                alert_days: (R.alert_days && R.alert_days[1]) || 30, limit: (R.limit && R.limit[1]) || 10, leave_out_red: true};
        case 'http':
            var H = (V && V.http) || {};
            return {method: 'GET', url: '', headers: [], body: '', content_type: H.content_type || 'application/json',
                auth: 'none', username: null, password: '', timeout: (H.timeout && H.timeout[1]) || 15, verify_tls: true,
                use_proxy: true};
        case 'notify': return {to: notify === 'nobody' ? 'owner' : notify, users: [], title: '', body: ''};
        case 'delay': return {amount: 1, unit: 'hours'};
        case 'run_workflow': return {workflow: null, pass_vars: true};
        case 'ai': return {instructions: '', fields: [{name: 'summary', type: 'text', required: true, description: null}],
            data_from: null, max_tokens: (L.ai_tokens && L.ai_tokens[1]) || 6000};
        case 'condition': return {condition: null};
        case 'set': return {values: []};
        case 'suggest': return {title: '', rationale: '', confidence: '', severity: null, actions: [], only_when: null, notify: notify};
        case 'ask': return {title: '', rationale: '', fields: [], timeout_hours: (L.question_hours && L.question_hours[1]) || 24, notify: notify};
        case 'stop': return {outcome: 'succeeded', reason: ''};
        case 'note': return {text: ''};
        }
        return {};
    };
    C.addNode = function (graph, type, x, y, V) {
        var T = C.types(V);
        if (!has(T, type)) { return {error: 'Unknown node type.'}; }
        if (graph.nodes.length >= limit(V, 'nodes', 200)) { return {error: 'At most ' + limit(V, 'nodes', 200) + ' nodes.'}; }
        if (type === 'trigger' && graph.nodes.some(function (n) { return n.type === 'trigger'; })) {
            return {error: 'A workflow has one trigger.'};
        }
        var n = {id: C.newId(graph, type), type: type, x: clampCoord(x), y: clampCoord(y), label: null, config: C.defaults(type, V)};
        graph.nodes.push(n);
        return {node: n};
    };
    C.removeNodes = function (graph, ids) {
        var gone = dict();
        ids.forEach(function (id) { gone[id] = true; });
        var before = graph.nodes.length;
        graph.nodes = graph.nodes.filter(function (n) { return !gone[n.id]; });
        graph.edges = graph.edges.filter(function (e) { return !gone[e.from] && !gone[e.to]; });
        graph.nodes.forEach(function (n) {            // an AI step's "data from" no longer names a Gather node removed
            if (n.type === 'ai' && n.config && Array.isArray(n.config.data_from)) {
                n.config.data_from = n.config.data_from.filter(function (r) { return !gone[r]; });
            }
        });
        return before - graph.nodes.length;
    };
    C.moveNode = function (graph, id, x, y) {
        var n = node(graph, id);
        if (!n) { return false; }
        var nx = clampCoord(x), ny = clampCoord(y);
        if (n.x === nx && n.y === ny) { return false; }
        n.x = nx;
        n.y = ny;
        return true;
    };
    function clone(v) { return JSON.parse(JSON.stringify(v)); }
    C.clone = clone;
    /* The chosen nodes and the connections between them. */
    C.copy = function (graph, ids) {
        var keep = dict();
        ids.forEach(function (id) { keep[id] = true; });
        return {format: C.FORMAT, nodes: clone(graph.nodes.filter(function (n) { return keep[n.id]; })),
            edges: clone(graph.edges.filter(function (e) { return keep[e.from] && keep[e.to]; }))};
    };
    /* New ids for what is pasted; a second trigger is left out (with its connections). Returns {ids, skipped, error}. */
    C.paste = function (graph, clip, V, dx, dy) {
        var T = C.types(V);
        if (!clip || !Array.isArray(clip.nodes) || !Array.isArray(clip.edges)) { return {ids: [], skipped: 0, error: 'Nothing to paste.'}; }
        var hasTrigger = graph.nodes.some(function (n) { return n.type === 'trigger'; });
        var room = limit(V, 'nodes', 200) - graph.nodes.length;
        var map = dict(), ids = [], skipped = 0, taken = dict();
        clip.nodes.forEach(function (n) {
            if (!isObj(n) || !has(T, n.type)) { skipped += 1; return; }
            if (n.type === 'trigger' && hasTrigger) { skipped += 1; return; }
            if (ids.length >= room) { skipped += 1; return; }
            if (n.type === 'trigger') { hasTrigger = true; }
            var id = C.newId(graph, n.type, taken);
            taken[id] = true;
            map[n.id] = id;
            ids.push(id);
        });
        clip.nodes.forEach(function (n) {
            if (!isObj(n) || !has(map, n.id)) { return; }
            var copy = {id: map[n.id], type: n.type, x: clampCoord((isNum(n.x) ? n.x : 0) + (dx || 0)),
                y: clampCoord((isNum(n.y) ? n.y : 0) + (dy || 0)), label: typeof n.label === 'string' ? n.label : null,
                config: isObj(n.config) ? clone(n.config) : C.defaults(n.type, V)};
            if (copy.type === 'ai' && Array.isArray(copy.config.data_from)) {
                copy.config.data_from = copy.config.data_from.map(function (r) { return has(map, r) ? map[r] : r; });
            }
            graph.nodes.push(copy);
        });
        clip.edges.forEach(function (e) {
            if (isObj(e) && has(map, e.from) && has(map, e.to)) { C.connect(graph, map[e.from], e.port, map[e.to], V); }
        });
        return {ids: ids, skipped: skipped, error: null};
    };

    /* ------------------------------------------------------------------ undo / redo: whole-graph snapshots */
    C.history = function (max) {
        var h = {undo: [], redo: [], max: Math.max(1, parseInt(max, 10) || 100), key: null};
        function cap() { while (h.undo.length > h.max) { h.undo.shift(); } }
        /* `before` = the graph's text before a change. A run of changes with the same key (typing in one field, one
           drag) is one step: only the first records. */
        h.record = function (before, key) {
            if (key && key === h.key) { return false; }
            h.key = key || null;
            if (h.undo.length && h.undo[h.undo.length - 1] === before) { return false; }
            h.undo.push(before);
            cap();
            h.redo = [];
            return true;
        };
        h.seal = function () { h.key = null; };
        h.back = function (current) {
            h.key = null;
            if (!h.undo.length) { return null; }
            h.redo.push(current);
            return h.undo.pop();
        };
        h.forward = function (current) {
            h.key = null;
            if (!h.redo.length) { return null; }
            h.undo.push(current);
            cap();
            return h.redo.pop();
        };
        h.canUndo = function () { return h.undo.length > 0; };
        h.canRedo = function () { return h.redo.length > 0; };
        h.clear = function () { h.undo = []; h.redo = []; h.key = null; };
        return h;
    };

    /* ------------------------------------------------------------------ layout */
    C.needsLayout = function (graph) {
        if (!graph.nodes.length) { return false; }
        var spots = dict();
        for (var i = 0; i < graph.nodes.length; i++) {
            var n = graph.nodes[i];
            if (!isNum(n.x) || !isNum(n.y)) { return true; }
            var k = n.x + ',' + n.y;
            if (spots[k]) { return true; }
            spots[k] = true;
        }
        return false;
    };
    /* Steps by the longest path from a node nothing leads to (the trigger first), siblings in the graph's order; notes
       in a step of their own at the end. Left to right: a step is a column 312 px on, a sibling a row 176 px down;
       top to bottom: a step is a row 208 px down, a sibling a column 296 px on (room for a card and its curves). */
    C.LAYOUT = {LR: {step: 312, sibling: 176}, TB: {step: 208, sibling: 296}};
    C.layout = function (graph, V, direction) {
        var T = C.types(V), depth = dict(), incoming = dict(), out = dict();
        var dir = direction === 'TB' || direction === 'LR' ? direction : C.directionOf(graph), G = C.LAYOUT[dir];
        function put(n, step, sibling) {
            if (dir === 'TB') { n.x = 40 + sibling * G.sibling; n.y = 40 + step * G.step; }
            else { n.x = 40 + step * G.step; n.y = 40 + sibling * G.sibling; }
        }
        graph.nodes.forEach(function (n) { incoming[n.id] = 0; });
        graph.edges.forEach(function (e) {
            if (has(incoming, e.to) && has(incoming, e.from)) {
                incoming[e.to] += 1;
                (out[e.from] = out[e.from] || []).push(e.to);
            }
        });
        var ready = graph.nodes.filter(function (n) { return incoming[n.id] === 0; }).map(function (n) { return n.id; });
        ready.sort(function (a, b) { return (node(graph, a).type === 'trigger' ? 0 : 1) - (node(graph, b).type === 'trigger' ? 0 : 1); });
        ready.forEach(function (id) { depth[id] = 0; });
        var left = dict();
        Object.keys(incoming).forEach(function (k) { left[k] = incoming[k]; });
        while (ready.length) {
            var id = ready.shift();
            (out[id] || []).forEach(function (t) {
                depth[t] = Math.max(has(depth, t) ? depth[t] : 0, depth[id] + 1);
                left[t] -= 1;
                if (left[t] === 0) { ready.push(t); }
            });
        }
        var rows = {}, maxDepth = 0;
        graph.nodes.forEach(function (n) {
            if (T[n.type] && !T[n.type].executed) { return; }
            var d = has(depth, n.id) ? depth[n.id] : 0;          // on a circle: the first column
            maxDepth = Math.max(maxDepth, d);
            rows[d] = (rows[d] || 0) + 1;
            put(n, d, rows[d] - 1);
        });
        var notes = 0;
        graph.nodes.forEach(function (n) {
            if (T[n.type] && !T[n.type].executed) {
                put(n, maxDepth + 1, notes);
                notes += 1;
            }
        });
        return graph;
    };

    /* ------------------------------------------------------------------ the portable file */
    /* {{ key('NAME') }} alone, white space around it allowed: a keystore entry a secret field names instead of holding
       the secret - the server's keystore.ref_name case for case (one list of cases holds the two to it): the
       length limit is NAME_MAX + 40 on the value as given, the white space Python's str.isspace() (it strips
       \u001c-\u001f and \u0085, never \ufeff), the NAME A-Z, 0-9 and _. It names an entry, never holds a value. */
    var KEY_NAME_MAX = 64;
    var PY_SPACE = '[\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
    var PY_STRIP = new RegExp('^' + PY_SPACE + '+|' + PY_SPACE + '+$', 'g');
    function pyStrip(s) { return s.replace(PY_STRIP, ''); }
    C.isKeyRef = function (v) {
        if (typeof v !== 'string' || v.length > KEY_NAME_MAX + 40) { return false; }
        var s = pyStrip(v);
        if (s.length < 4 || s.slice(0, 2) !== '{{' || s.slice(-2) !== '}}') { return false; }
        s = pyStrip(s.slice(2, -2));
        if (s.slice(0, 4) !== 'key(' || s.slice(-1) !== ')') { return false; }
        s = pyStrip(s.slice(4, -1));
        if (s.length < 3 || (s[0] !== "'" && s[0] !== '"') || s[s.length - 1] !== s[0]) { return false; }
        return /^[A-Z0-9_]{1,64}$/.test(s.slice(1, -1));
    };
    /* An HTTP request's password and secret header values never leave in a file or a copy: whoever imports it enters
       them. A keystore reference stays (the server's ai_workflow_library.without_secrets does the same for the
       library). */
    C.withoutSecrets = function (nodes) {
        (nodes || []).forEach(function (n) {
            if (!isObj(n) || n.type !== 'http' || !isObj(n.config)) { return; }
            if (has(n.config, 'password') && !C.isKeyRef(n.config.password)) { n.config.password = ''; }
            if (Array.isArray(n.config.headers)) {
                n.config.headers.forEach(function (h) { if (isObj(h) && h.secret === true && !C.isKeyRef(h.value)) { h.value = ''; } });
            }
        });
        return nodes;
    };
    /* Whether withoutSecrets would empty a value of these nodes (a typed secret, or the mask that stands for a saved
       one): what Duplicate says is not copied. */
    C.secretsLeftOut = function (nodes) {
        return (nodes || []).some(function (n) {
            if (!isObj(n) || n.type !== 'http' || !isObj(n.config)) { return false; }
            var c = n.config;
            if (has(c, 'password') && c.password && !C.isKeyRef(c.password)) { return true; }
            return Array.isArray(c.headers) && c.headers.some(function (h) { return isObj(h) && h.secret === true && !!h.value && !C.isKeyRef(h.value); });
        });
    };
    C.exportDoc = function (w) {
        var g = w.graph || {};
        var graph = {nodes: C.withoutSecrets(clone(g.nodes || [])), edges: clone(g.edges || [])};
        if (C.directionOf(g) === 'TB') { graph.direction = 'TB'; }
        return {format: C.FORMAT, name: w.name, description: w.description || null,
            runs_per_hour: w.runs_per_hour, tokens_per_run: w.tokens_per_run, dedup_minutes: w.dedup_minutes,
            skip_while_active: w.skip_while_active, graph: graph};
    };
    /* A file written by exportDoc, or a bare graph. Returns {name, description, settings, graph, laidOut} or {error}. */
    C.importText = function (text, V) {
        var doc;
        try { doc = JSON.parse(text); } catch (e) { return {error: 'The file is not JSON.'}; }
        if (!isObj(doc)) { return {error: 'The file is not an AI workflow.'}; }
        if (has(doc, 'format') && doc.format !== C.FORMAT) { return {error: 'The file is not an AI workflow (format ' + C.FORMAT + ').'}; }
        var g = isObj(doc.graph) ? doc.graph : doc;
        if (!Array.isArray(g.nodes) || (has(g, 'edges') && !Array.isArray(g.edges))) { return {error: 'The file holds no workflow graph.'}; }
        var graph = {nodes: clone(g.nodes), edges: clone(g.edges || [])};
        if (C.directionOf(g) === 'TB') { graph.direction = 'TB'; }
        var laidOut = false;
        if (graph.nodes.every(isObj) && C.needsLayout(graph)) { C.layout(graph, V); laidOut = true; }
        var settings = {};
        ['runs_per_hour', 'tokens_per_run', 'dedup_minutes'].forEach(function (k) {
            if (isNum(doc[k]) && Math.floor(doc[k]) === doc[k]) { settings[k] = doc[k]; }
        });
        if (typeof doc.skip_while_active === 'boolean') { settings.skip_while_active = doc.skip_while_active; }
        return {name: typeof doc.name === 'string' ? doc.name : '', description: typeof doc.description === 'string' ? doc.description : '',
            settings: settings, graph: graph, laidOut: laidOut};
    };

    /* ------------------------------------------------------------------ words about a node */
    function labelOf(list, key, field) {
        for (var i = 0; i < (list || []).length; i++) {
            var it = list[i];
            if (it && (it.key === key || it.name === key)) { return it[field || 'label']; }
        }
        return key;
    }
    function eventLabel(V, name) {
        var groups = (V && V.event_groups) || [];
        for (var i = 0; i < groups.length; i++) {
            for (var j = 0; j < groups[i].events.length; j++) {
                if (groups[i].events[j].name === name) { return groups[i].events[j].label; }
            }
        }
        return name;
    }
    function cut(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
    function conditionWords(tree) {
        if (falsy(tree)) { return ''; }
        if (isObj(tree) && typeof tree.field === 'string') { return tree.field + ' ' + tree.operator + (tree.operator === 'exists' ? '' : ' ' + pyDumps(tree.value, false)); }
        var comb = isObj(tree) && Array.isArray(tree.and) ? 'and' : (isObj(tree) && Array.isArray(tree.or) ? 'or' : null);
        if (comb) { return tree[comb].length + ' conditions (' + (comb === 'and' ? 'all' : 'any') + ')'; }
        return 'a condition';
    }
    C.conditionWords = conditionWords;
    /* "every 2 hours on open cases", "daily at 08:00 UTC on open alerts" */
    C.scheduleWords = function (sch) {
        if (!isObj(sch)) { return ''; }
        var on = sch.targets === 'alerts' ? 'open alerts' : 'open cases', when;
        if (sch.every === 'daily') { when = 'daily at ' + (typeof sch.at === 'string' ? sch.at : '08:00') + ' UTC'; }
        else {
            var m = isNum(sch.minutes) ? sch.minutes : 60;
            when = m % 60 === 0 ? (m === 60 ? 'every hour' : 'every ' + (m / 60) + ' hours') : 'every ' + m + ' minutes';
        }
        return when + ' on ' + on;
    };
    /* a label inside a sentence: "Same IOC values" -> "same IOC values" */
    function nameOfList(list, key) { var s = String(labelOf(list, key)); return s.charAt(0).toLowerCase() + s.slice(1); }
    C.summary = function (n, V) {
        var c = isObj(n && n.config) ? n.config : {};
        switch (n && n.type) {
        case 'trigger':
            var ev = Array.isArray(c.events) ? c.events : [];
            var parts = [];
            if (ev.length) { parts.push(ev.length === 1 ? eventLabel(V, ev[0]) : ev.length + ' events'); }
            if (isObj(c.schedule)) { parts.push(C.scheduleWords(c.schedule)); }
            if (c.manual) { parts.push('by hand'); }
            if (c.called) { parts.push('by another workflow'); }
            return parts.length ? cut(parts.join(', '), 90) + (falsy(c.condition) ? '' : ', when ' + cut(conditionWords(c.condition), 50)) : 'Listens to nothing yet';
        case 'find_related':
            var lf = Array.isArray(c.look_for) ? c.look_for : [], mt = Array.isArray(c.match) ? c.match : [];
            if (!lf.length || !mt.length) { return 'Looks for nothing yet'; }
            return cut('Finds ' + lf.map(function (k) { return nameOfList(V && V.related && V.related.look_for, k); }).join(' and ')
                + ' with the ' + mt.map(function (k) { return nameOfList(V && V.related && V.related.match, k); }).join(' or '), 90);
        case 'http':
            return c.url ? cut((typeof c.method === 'string' ? c.method : 'GET') + ' ' + c.url, 90) : 'No address yet';
        case 'notify':
            var us = Array.isArray(c.users) ? c.users.length : 0;
            var who = c.to === 'nobody' ? '' : nameOfList(V && V.notify_choices, c.to);
            if (us) { who = (who ? who + ' and ' : '') + us + (us === 1 ? ' person' : ' people'); }
            return c.title ? cut('Tells ' + (who || 'nobody') + ': ' + c.title, 90) : 'No message yet';
        case 'delay':
            var a = isNum(c.amount) ? c.amount : 1, u = typeof c.unit === 'string' ? c.unit : 'hours';
            return 'Waits ' + a + ' ' + (a === 1 ? u.replace(/s$/, '') : u);
        case 'run_workflow':
            if (!isNum(c.workflow)) { return 'No workflow chosen yet'; }
            var names = (V && V.workflow_names) || {};
            return cut('Runs ' + (has(names, String(c.workflow)) ? '"' + names[String(c.workflow)] + '"' : 'workflow #' + c.workflow), 90);
        case 'gather':
            var ds = Array.isArray(c.domains) ? c.domains : [];
            var all = ((V && V.domains && V.domains.case) || []).concat((V && V.domains && V.domains.alert) || []);
            return ds.length ? cut(ds.map(function (d) { return labelOf(all, d); }).join(', '), 90) : 'Reads nothing yet';
        case 'ai':
            var fs = Array.isArray(c.fields) ? c.fields : [];
            return fs.length ? cut('Replies with ' + fs.map(function (f) { return f && f.name; }).join(', '), 90) : 'No reply fields yet';
        case 'condition': return falsy(c.condition) ? 'No condition yet' : cut(conditionWords(c.condition), 90);
        case 'set':
            var vs = Array.isArray(c.values) ? c.values : [];
            return vs.length ? cut(vs.map(function (v) { return 'vars.' + (v && v.name); }).join(', '), 90) : 'No variables yet';
        case 'suggest':
            var acts = Array.isArray(c.actions) ? c.actions : [];
            var head = c.title ? cut(c.title, 60) : 'No title yet';
            return head + (acts.length ? ' — ' + cut(acts.map(function (a) { return labelOf(V && V.action_types, a && a.type); }).join(', '), 60) : '');
        case 'ask': return c.title ? cut(c.title, 90) : 'No question yet';
        case 'stop': return 'Ends the run as ' + (c.outcome === 'failed' ? 'failed' : 'succeeded');
        case 'note': return cut(c.text || '', 140);
        }
        return '';
    };
    /* What a Condition node (or a Suggest node's "only when") can name: the run's own fields, every variable a Set
       node names and every reply field of an AI step or an Ask node. Fields of nodes that cannot have run before this
       one are left in: a node may sit on another branch and still name them (a missing value does not match). */
    C.contextFields = function (graph, nodeId, V) {
        /* the vocabulary's prefixes ("vars.", "trigger.record.") are spelled out from the graph below */
        var out = ((V && V.context_fields) || []).filter(function (f) { return f.charAt(f.length - 1) !== '.'; });
        graph.nodes.forEach(function (n) {
            var c = isObj(n.config) ? n.config : {};
            if (n.type === 'trigger' && isObj(c.schedule)) {
                var sf = (V && V.schedule && V.schedule.fields && V.schedule.fields[c.schedule.targets === 'alerts' ? 'alerts' : 'cases']) || [];
                sf.forEach(function (f) { out.push('trigger.record.' + f); });
            }
            if (n.id === nodeId) { return; }
            var o = 'nodes.' + n.id + '.output.';
            if (n.type === 'http') { ['ok', 'status', 'error', 'json'].forEach(function (f) { out.push(o + f); }); }
            if (n.type === 'find_related') { ['cases', 'alerts', 'matched_on'].forEach(function (f) { out.push(o + f); }); }
            if (n.type === 'run_workflow') { ['started', 'reason'].forEach(function (f) { out.push(o + f); }); }
            if (n.type === 'notify') { ['sent', 'told'].forEach(function (f) { out.push(o + f); }); }
            if (n.type === 'set' && Array.isArray(c.values)) {
                c.values.forEach(function (v) { if (v && C.isIdentifier(v.name)) { out.push('vars.' + v.name); } });
            }
            if (n.type === 'ai' && Array.isArray(c.fields)) {
                c.fields.forEach(function (f) { if (f && C.isIdentifier(f.name)) { out.push('nodes.' + n.id + '.output.' + f.name); } });
            }
            if (n.type === 'ask' && Array.isArray(c.fields)) {
                c.fields.forEach(function (f) { if (f && C.isIdentifier(f.name)) { out.push('nodes.' + n.id + '.output.answer.' + f.name); } });
            }
        });
        var seenF = dict();
        return out.filter(function (f) { if (seenF[f]) { return false; } seenF[f] = true; return true; });
    };

    /* ------------------------------------------------------------------ the JSON guide */
    /* what each node does, in a few words (the palette's line under each type, the guide's) */
    C.BLURBS = {trigger: 'What starts the workflow', gather: 'Read the case or the alert', find_related: 'Cases and alerts sharing its IOCs or assets',
        ai: 'Ask the AI; it answers in fields', condition: 'Go one way or the other', set: 'Keep values for the nodes after it',
        suggest: 'Propose actions an analyst accepts', ask: 'A question for an analyst', http: 'Call a service you set up',
        notify: 'A bell message and an email', delay: 'Wait before going on', run_workflow: 'Start another workflow',
        stop: 'End the run', note: 'A comment on the canvas'};
    C.blurb = function (type) { return has(C.BLURBS, type) ? C.BLURBS[type] : ''; };
    /* what a node leaves for the nodes after it, as `nodes.<id>.output` (the run's context; contextFields() names them) */
    var OUTPUTS = {trigger: 'nothing of its own: the run carries what started it as `trigger.*` and `entity.*`.',
        gather: 'one key per domain it read (`details`, `iocs`, ...), with `<domain>_left_out` where a list was cut.',
        find_related: '`cases`, `alerts` and `matched_on`.', ai: 'one key per reply field it asks for.',
        condition: 'nothing: it leaves by `yes` or `no`.', set: 'its values, read as `vars.<name>`.',
        suggest: 'nothing the next node reads: the suggestion waits for an analyst.', ask: '`answer.<field>` once somebody answers.',
        http: '`ok`, `status`, `error` and `json` (the reply, when it is JSON).', notify: '`sent` and `told`.', delay: 'nothing.',
        run_workflow: '`started` and `reason`.', stop: 'nothing: the run ends there.', note: 'nothing: a note never runs.'};
    function words(list, key) { return (list || []).map(function (x) { return isObj(x) ? String(x[key || 'key']) : String(x); }); }
    function codes(list) { return list.map(function (k) { return '`' + k + '`'; }).join(', '); }
    function whole(v) { return isNum(v) && Math.floor(v) === v ? String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : null; }
    /* [lowest, default, highest] in words, or null */
    function span(v) {
        return Array.isArray(v) && v.length === 3 && v.every(function (x) { return whole(x) !== null; }) ?
            whole(v[0]) + ' to ' + whole(v[2]) + ' (default ' + whole(v[1]) + ')' : null;
    }
    /* the parts that are not null, joined: a clause whose number the vocabulary lacks is left out */
    function say() { return Array.prototype.filter.call(arguments, function (x) { return x !== null && x !== ''; }).join(''); }
    function opt(v, before, after) { return v === null || v === undefined ? null : before + v + (after || ''); }
    /* The guide to the file this page imports and exports, for a person or for an AI writing one: its sections, each
       {key, title, text: [paragraphs], items: [[term, what]], code, details: [{title, items}]}, every fact from the
       vocabulary `V` (what the server checks) and the core's own defaults. `example` = a document as exportDoc writes it
       (a built-in template's), shown whole at the end; null = none. Text is plain: `x` marks code, and the renderers
       escape everything. */
    C.guide = function (V, example) {
        V = isObj(V) ? V : {};
        var L = isObj(V.limits) ? V.limits : {}, T = C.types(V), out = [];
        var nodeTypes = (V.node_types || []).map(function (t) { return t.name; });
        var sched = isObj(V.schedule) ? V.schedule : {};
        out.push({key: 'file', title: 'The file', text: [
            'A workflow is one JSON object. Import reads it (or a bare graph, `{"nodes": [...], "edges": [...]}`); Export, the library and the JSON view write it. ' +
            'Nothing is saved, and nothing runs, until somebody saves it in the editor; an imported workflow starts switched off.',
            'HTTP passwords and secret header values are never in a file: enter them again after an import. A keystore reference ' +
            '(`{{ key(\'NAME\') }}`) is: it names an entry, never holds its value.'],
            code: JSON.stringify({format: C.FORMAT, name: 'Alert triage', description: 'What it does, for the people who read the list.',
                runs_per_hour: (L.runs_per_hour || [])[1], tokens_per_run: (L.tokens_per_run || [])[1], dedup_minutes: (L.dedup_minutes || [])[1],
                skip_while_active: true, graph: {nodes: ['...'], edges: ['...']}}, null, 2),
            items: [['format', 'Always `' + C.FORMAT + '`.'],
                ['name', say('Required; ', opt(whole(L.name), 'at most ', ' characters; '), 'two workflows never share a name.')],
                ['description', say('Optional', opt(whole(L.description), '; at most ', ' characters'), '.')],
                ['runs_per_hour', say('How many runs may start in an hour; more are skipped.', opt(span(L.runs_per_hour), ' ', '.'))],
                ['tokens_per_run', say('The AI tokens one run may spend; a run that needs more fails.', opt(span(L.tokens_per_run), ' ', '.'))],
                ['dedup_minutes', say('An event on the same case or alert within this window starts nothing; 0 = off.', opt(span(L.dedup_minutes), ' ', '.'))],
                ['skip_while_active', '`true`: an event is skipped while a run on the same case or alert has not ended.'],
                ['graph', 'The nodes and the edges between them; `"direction": "TB"` draws it top to bottom (left to right otherwise).']]});
        out.push({key: 'graph', title: 'Nodes and edges', text: [
            'A node is `{"id", "type", "x", "y", "label", "config"}`. `id` starts with a lower-case letter, then lower-case letters, digits or `_`, ' +
            'at most ' + (whole(L.node_id) || ID_MAX) + ' characters, unique in the workflow. `x` and `y` place it on the canvas (Import arranges nodes ' +
            'that have none); `label` (at most ' + (whole(L.label) || LABEL_MAX) + ' characters, or null) replaces the type\'s name on its box.',
            'An edge is `{"from": <node id>, "port": <one of that node\'s ports>, "to": <node id>}`. A run starts at the trigger and follows the ' +
            'edges; a port with no edge ends that branch, except an AI step\'s `error` and an HTTP request\'s `failed`: with no edge there the run fails. ' +
            'Edges never form a circle, and nothing leads into the trigger or a note.',
            say('A workflow has exactly one trigger', opt(whole(L.nodes), ', at most ', ' nodes'), opt(whole(L.edges), ', at most ', ' edges'),
                opt(whole(L.graph_bytes), ', and its graph at most ', ' bytes'), '.')]});
        var groups = C.groups(V).map(function (g) {
            return {title: g.label, items: g.types.map(function (t) {
                var ports = (T[t.name] || {}).ports || [];
                return [t.name, t.label + ': ' + say(C.blurb(t.name), '.') + ' Leaves by ' + (ports.length ? codes(ports) : 'no port') +
                    '. Its output: ' + (has(OUTPUTS, t.name) ? OUTPUTS[t.name] : 'nothing.') + ' Its config, as a new node has it: `' +
                    JSON.stringify(C.defaults(t.name, V)) + '`.'];
            })};
        });
        out.push({key: 'nodes', title: 'The node types', text: ['`type` is one of ' + codes(nodeTypes) +
            '. Each type below with what it does, its ports, what it leaves for the nodes after it and its config; the editor\'s panel for the node ' +
            'shows the same fields with their help.'], details: groups});
        var events = (V.event_groups || []).filter(isObj).map(function (g) {
            return {title: String(g.label), items: (g.events || []).filter(isObj).map(function (e) { return [String(e.name), String(e.label)]; })};
        });
        var every = words(sched.every), targets = words(sched.targets);
        var menuKeys = Array.isArray(V.menus) ? V.menus.map(function (m) { return m && m.key; }).filter(function (k) {
            return typeof k === 'string' && /^[a-z_]{1,40}$/.test(k);
        }) : [];
        out.push({key: 'trigger', title: 'The trigger', text: [
            'The trigger\'s config says what starts a run, in any mix: `events` (names from the lists below; the run is about the event\'s case or ' +
            'alert) with `condition` (a condition over the event, or null); `manual` (`true`: somebody can run it by hand, under ' +
            '`manual_label`) with `manual_menus` (the Run menus that offer it' +
            say(opt(menuKeys.length ? menuKeys.map(function (k) { return '"' + k + '"'; }).join(', ') : null, ', any of ', '')) +
            '; run on an item of a case it runs on that case, the item as `trigger.object_type`, `trigger.object_id`, ' +
            '`trigger.object_name` and `trigger.data`); `schedule`; `called` (`true`: another workflow\'s Run workflow node may start it' +
            say(opt(whole(V.chain_depth_max), ', ', ' deep at most')) + ').',
            say('`schedule` is null or `{"every", "minutes", "at", "targets", "condition", "max_targets"}`',
                opt(every.length ? every.map(function (k) { return '"' + k + '"'; }).join(' or ') : null, ': `every` is ', ''),
                opt(Array.isArray(sched.minutes) && sched.minutes.length ? sched.minutes.join(', ') : null, '; `minutes` one of ', ''),
                '; `at` a time of day "HH:MM" (UTC) for a daily one',
                opt(targets.length ? targets.map(function (k) { return '"' + k + '"'; }).join(' or ') : null, '; `targets` ', ' (open ones)'),
                opt(span(sched.max_targets), '; `max_targets`, the runs started each time it fires, ', ''), '.')],
            details: events});
        var actions = (V.action_types || []).filter(isObj).map(function (a) {
            return [String(a.name), a.label + ' (on ' + (a.entity === 'case' ? 'a case' : a.entity === 'alert' ? 'an alert' : String(a.entity)) + '). Arguments: ' +
                ((a.args || []).length ? a.args.map(function (g) { return '`' + g.name + '` (' + g.kind + (g.required ? ', required' : '') + ')'; }).join(', ') : 'none') + '.'];
        });
        out.push({key: 'suggest', title: 'What a Suggest node can propose', text: [
            say('A Suggest node\'s `actions` is a list of ', opt(whole(L.actions), 'at most ', ' '), '`{"type", "args"}`; an analyst sees them, may edit them, ' +
                'and accepts or dismisses them. Nothing happens before somebody accepts, and then it happens as that person, with their access. An ' +
                'argument\'s value may be a template.')], items: actions});
        out.push({key: 'templates', title: 'Templates and conditions', text: [
            'Text in a node\'s config (an AI step\'s instructions, a suggestion\'s title, an HTTP body...) is a template: `{{ ... }}` reads the run, ' +
            '`{% if ... %}` decides. A template cannot reach anything else.',
            'A Condition node, a Suggest node\'s `only_when` and a schedule\'s condition name these fields; the trigger\'s condition names the event\'s.'],
            items: (V.context_fields || []).filter(function (f) { return typeof f === 'string'; }).map(function (f) {
                return [f + (f.charAt(f.length - 1) === '.' ? '...' : ''), f === 'nodes.' ? 'An earlier node\'s output: `nodes.<id>.output.<field>`.' :
                    f === 'vars.' ? 'A value a Set variables node kept: `vars.<name>`.' : f === 'trigger.record.' ? 'A scheduled run\'s case or alert, its fields.' :
                    f === 'trigger.vars.' ? 'What the calling workflow passed on.' : 'What started the run, or the run itself.'];
            })});
        var limitItems = [
            ['A run', say('At most', opt(whole(L.run_nodes), ' ', ' nodes executed'), opt(whole(L.run_ai_steps), ', ', ' AI steps'),
                opt(whole(L.run_suggestions), ', ', ' suggestions and questions'), '; its tokens within `tokens_per_run`.')],
            ['An AI step', say(opt(whole(L.fields), 'At most ', ' reply fields; '), opt(whole(L.instructions), 'instructions of at most ', ' characters; '),
                opt(span(L.ai_tokens), '`max_tokens` ', '; '), 'field types ' + codes(words(V.field_types)) + '.')],
            ['A question', say(opt(whole(L.form_fields), 'At most ', ' fields; '), 'field types ' + codes(words(V.form_field_types)),
                opt(span(L.question_hours), '; it waits ', ' hours'), '.')],
            ['A Delay', say(opt(whole(L.delay_minutes), 'At most ', ' minutes; '), 'units ' + codes(words(V.delay_units)) + '.')],
            ['Set variables', say(opt(whole(L.vars), 'At most ', ' values.'))],
            ['Versions', say('Each save keeps a version', opt(whole(L.versions_kept), '; the newest ', ' are kept'), '.')]];
        out.push({key: 'limits', title: 'Limits', items: limitItems.filter(function (it) { return it[1] && it[1] !== 'At most; its tokens within `tokens_per_run`.'; })});
        if (isObj(example)) {
            out.push({key: 'example', title: 'An example', text: ['The built-in workflow "' + String(example.name || '') + '" as Export writes it.'],
                code: JSON.stringify(example, null, 2)});
        }
        return out;
    };
    /* the guide as Markdown (what Copy puts on the clipboard, for an AI to read) */
    C.guideMarkdown = function (sections) {
        var md = ['# Writing an IRIS-NG workflow as JSON', ''];
        function items(list) { (list || []).forEach(function (it) { md.push('- `' + it[0] + '`: ' + it[1]); }); }
        (sections || []).forEach(function (s) {
            md.push('## ' + s.title, '');
            (s.text || []).forEach(function (p) { md.push(p, ''); });
            if (s.code) { md.push('```json', s.code, '```', ''); }
            if (s.items && s.items.length) { items(s.items); md.push(''); }
            (s.details || []).forEach(function (d) { md.push('### ' + d.title, ''); items(d.items); md.push(''); });
        });
        return md.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    };

    root.IrisWorkflowCore = C;
    if (typeof module !== 'undefined' && module.exports) { module.exports = C; }
})(typeof window !== 'undefined' ? window : this);
