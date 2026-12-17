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
 *   layout(graph, V) / needsLayout    positions by depth from the trigger, for an import without them
 *   exportDoc(workflow) / importText(text, V)   the portable file (format iris-ng-ai-workflow/1; secrets left out)
 *   summary(node, V)                  one line about a node's settings, for its box
 *   contextFields(graph, nodeId, V)   what a Condition or "only when" can name at that node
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
        case 'trigger': return {events: [], condition: null, manual: false, manual_label: null, schedule: null, called: false};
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
    /* Columns by the longest path from a node nothing leads to (the trigger first), rows in the graph's order; notes
       in a column of their own on the right. */
    C.layout = function (graph, V) {
        var T = C.types(V), depth = dict(), incoming = dict(), out = dict();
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
            n.x = 40 + d * 256;
            n.y = 40 + (rows[d] - 1) * 128;
        });
        var notes = 0;
        graph.nodes.forEach(function (n) {
            if (T[n.type] && !T[n.type].executed) {
                n.x = 40 + (maxDepth + 1) * 256;
                n.y = 40 + notes * 128;
                notes += 1;
            }
        });
        return graph;
    };

    /* ------------------------------------------------------------------ the portable file */
    /* An HTTP request's password and secret header values never leave in a file: whoever imports it enters them. */
    C.withoutSecrets = function (nodes) {
        (nodes || []).forEach(function (n) {
            if (!isObj(n) || n.type !== 'http' || !isObj(n.config)) { return; }
            if (has(n.config, 'password')) { n.config.password = ''; }
            if (Array.isArray(n.config.headers)) {
                n.config.headers.forEach(function (h) { if (isObj(h) && h.secret === true) { h.value = ''; } });
            }
        });
        return nodes;
    };
    C.exportDoc = function (w) {
        var g = w.graph || {};
        return {format: C.FORMAT, name: w.name, description: w.description || null,
            runs_per_hour: w.runs_per_hour, tokens_per_run: w.tokens_per_run, dedup_minutes: w.dedup_minutes,
            skip_while_active: w.skip_while_active,
            graph: {nodes: C.withoutSecrets(clone(g.nodes || [])), edges: clone(g.edges || [])}};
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

    root.IrisWorkflowCore = C;
    if (typeof module !== 'undefined' && module.exports) { module.exports = C; }
})(typeof window !== 'undefined' ? window : this);
