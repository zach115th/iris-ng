/* The case Graph tab's logic without a page (iris-ng 2026-12-03).
 *
 * window.IrisGraphCore - import-free (ui/public: Vite never tree-shakes it), no DOM and no Cytoscape, so a suite runs
 * it in node's vm. case.graph.js draws what these functions decide.
 *
 *   parseQuery(text)                 the search language -> {terms: [{key, value, neg}], words: [{value, neg}]}
 *   matches(node, query)             does an object / layer node match the parsed search
 *   shownRelations(payload, view)    the relations drawn (pending / rejected only when the View says so)
 *   canvasIds(payload, rels, layerEdges, view)   the objects on the canvas: those a drawn line touches, the ones
 *                                    added by hand, every object when "Show assets / IOCs without relations" is on;
 *                                    never one removed by hand
 *   bundle(rels, on)                 parallel relations between the same two objects -> one edge (on) or one each
 *   fold(edges, kinds, threshold, expanded)   IOC fan-outs above the threshold folded into one node per hub
 *   findPaths(edges, from, to, o)    simple paths, shortest first ({directed, maxHops, limit})
 *   chrono(nodes)                    positions by first seen on the timeline, one lane per kind
 *   groupKey(node, by)               the group a node goes in for "Grouped by"
 *
 * Slice 2 (2026-12-05):
 *   defaultView() / cleanView(raw)   the view, every stored value re-derived (closed sets, numbers, node ids) - the
 *                                    browser's copy and a saved view of the case alike
 *   parseUtc(text)                   a UTC date typed or stored -> 'YYYY-MM-DDTHH:MM:SSZ', else null
 *   timeStatus / timeFilter / timeRange   the time window: an item is 'in' when one of its events falls inside,
 *                                    'out' when they all fall outside, 'undated' when it has none
 *   sortRows(rows, key, dir)         the Table view's order; relationMatches(rel, query, byId) its relations filter
 *   history(max)                     the undo / redo stacks (the steps themselves are the page's)
 *
 * Node ids are 'asset:12', 'ioc:7', 'node:4' (a free node), 'event:3', ...; a relation is the payload's row.
 */
(function (root) {
    'use strict';
    var C = {};

    C.KEYS = ['kind', 'type', 'tag', 'flag', 'tlp', 'status', 'criticality', 'analysis'];
    C.KIND_ALIASES = {asset: 'asset', assets: 'asset', ioc: 'ioc', iocs: 'ioc', indicator: 'ioc', node: 'node',
        nodes: 'node', event: 'event',
        events: 'event', evidence: 'evidence', note: 'note', notes: 'note', alert: 'alert', alerts: 'alert',
        case: 'case', cases: 'case', vulnerability: 'vulnerability', vuln: 'vulnerability', cve: 'vulnerability'};

    function lc(s) { return String(s == null ? '' : s).toLowerCase(); }

    /* Search language: words match the label, type, description, IP / domain; `key:value` narrows (kind, type, tag,
     * flag, tlp, status = compromise, criticality, analysis); a leading '-' negates; "double quotes" keep spaces. */
    C.parseQuery = function (text) {
        var out = {terms: [], words: []};
        var re = /(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi;
        var s = String(text == null ? '' : text);
        var m;
        while ((m = re.exec(s)) !== null) {
            var neg = m[1] === '-';
            var key = m[2] ? m[2].toLowerCase() : null;
            var value = m[3] !== undefined ? m[3] : m[4];
            if (value === undefined) { continue; }
            if (key && C.KEYS.indexOf(key) >= 0) {
                value = lc(value).trim();
                if (key === 'kind' && C.KIND_ALIASES[value]) { value = C.KIND_ALIASES[value]; }
                if (value) { out.terms.push({key: key, value: value, neg: neg}); }
            } else {
                var w = lc(key ? key + ':' + value : value).trim();
                if (w) { out.words.push({value: w, neg: neg}); }
            }
        }
        return out;
    };

    C.isEmpty = function (q) { return !q || (!q.terms.length && !q.words.length); };

    function termHit(node, t) {
        var v = t.value;
        switch (t.key) {
        case 'kind': return lc(node.kind) === v;
        case 'type': return lc(node.type).indexOf(v) >= 0;
        case 'tag': return (node.tags || []).some(function (x) { return lc(x) === v || lc(x).indexOf(v) >= 0; });
        case 'flag': return (node.flags || []).some(function (f) { return lc(f.name).indexOf(v) >= 0; });
        case 'tlp': return lc(node.tlp) === v || lc(node.tlp) === 'tlp:' + v || 'tlp:' + lc(node.tlp) === v;
        case 'status': return lc(node.compromise).replace(/_/g, ' ').indexOf(v.replace(/_/g, ' ')) >= 0;
        case 'criticality': return lc(node.criticality) === v;
        case 'analysis': return lc(node.analysis_status).indexOf(v) >= 0;
        }
        return false;
    }

    function wordHit(node, w) {
        var hay = [node.label, node.type, node.description, node.ip, node.domain, node.title, node.client]
            .map(lc).join('\n');
        return hay.indexOf(w) >= 0;
    }

    C.matches = function (node, q) {
        if (C.isEmpty(q)) { return true; }
        var i;
        for (i = 0; i < q.terms.length; i++) {
            if (termHit(node, q.terms[i]) === q.terms[i].neg) { return false; }
        }
        for (i = 0; i < q.words.length; i++) {
            if (wordHit(node, q.words[i].value) === q.words[i].neg) { return false; }
        }
        return true;
    };

    /* ------------------------------------------------------------ what is drawn */

    C.shownRelations = function (payload, view) {
        view = view || {};
        return ((payload && payload.relations) || []).filter(function (r) {
            if (r.status === 'pending') { return view.showPending !== false; }
            if (r.status === 'rejected') { return view.showRejected === true; }
            return true;
        });
    };

    C.canvasIds = function (payload, rels, layerEdges, view) {
        view = view || {};
        var objects = {}, on = {};
        ((payload && payload.objects) || []).forEach(function (o) { objects[o.id] = true; });
        function mark(id) { if (objects[id]) { on[id] = true; } }
        (rels || []).forEach(function (r) { mark(r.source); mark(r.target); });
        (layerEdges || []).forEach(function (e) { mark(e.source); mark(e.target); });
        (view.added || []).forEach(mark);
        if (view.showIsolated) { Object.keys(objects).forEach(mark); }
        (view.removed || []).forEach(function (id) { delete on[id]; });
        return on;
    };

    function pairKey(a, b) { return a < b ? a + '|' + b : b + '|' + a; }

    C.bundle = function (rels, on) {
        var out = [], byPair = {};
        (rels || []).forEach(function (r) {
            if (!on) {
                out.push({id: 'e:' + r.id, source: r.source, target: r.target, rels: [r], count: 1});
                return;
            }
            var k = pairKey(r.source, r.target);
            if (!byPair[k]) {
                byPair[k] = {id: 'e:' + k, source: r.source, target: r.target, rels: [], count: 0};
                out.push(byPair[k]);
            }
            byPair[k].rels.push(r);
            byPair[k].count += 1;
        });
        return out;
    };

    /* IOC fan-outs: an object joined to more than `threshold` IOCs that touch nothing else has them folded into one
     * node ('fold:<hub id>') until it is expanded. Returns {hidden: {id: fold id}, folds: [{id, hub, members}]}. */
    C.fold = function (edges, kinds, threshold, expanded) {
        var out = {hidden: {}, folds: []};
        var n = parseInt(threshold, 10);
        if (!(n > 0)) { return out; }
        var adj = {};
        (edges || []).forEach(function (e) {
            (adj[e.source] = adj[e.source] || {})[e.target] = true;
            (adj[e.target] = adj[e.target] || {})[e.source] = true;
        });
        Object.keys(adj).sort().forEach(function (hub) {
            if (expanded && expanded[hub]) { return; }
            var leaves = Object.keys(adj[hub]).filter(function (x) {
                return kinds[x] === 'ioc' && Object.keys(adj[x] || {}).length === 1 && !out.hidden[x] && !out.hidden[hub];
            }).sort();
            if (leaves.length > n) {
                var fid = 'fold:' + hub;
                leaves.forEach(function (x) { out.hidden[x] = fid; });
                out.folds.push({id: fid, hub: hub, members: leaves});
            }
        });
        return out;
    };

    /* Simple paths from `from` to `to`, shortest first, at most `limit` of at most `maxHops` lines. `directed`: follow
     * a directed relation only from its source to its target (undirected and derived ones both ways). */
    C.findPaths = function (edges, from, to, o) {
        o = o || {};
        var maxHops = Math.max(1, Math.min(parseInt(o.maxHops, 10) || 8, 12));
        var limit = Math.max(1, Math.min(parseInt(o.limit, 10) || 20, 100));
        var adj = {};
        function add(a, b, e) { (adj[a] = adj[a] || []).push({to: b, edge: e}); }
        (edges || []).forEach(function (e) {
            add(e.source, e.target, e);
            if (!o.directed || !e.directed) { add(e.target, e.source, e); }
        });
        if (from === to || !adj[from]) { return []; }
        var found = [];
        // breadth first over partial paths: shortest paths come out first
        var queue = [{node: from, nodes: [from], edges: []}];
        var guard = 0;
        while (queue.length && found.length < limit && guard < 200000) {
            guard += 1;
            var p = queue.shift();
            if (p.edges.length >= maxHops) { continue; }
            (adj[p.node] || []).forEach(function (step) {
                if (p.nodes.indexOf(step.to) >= 0) { return; }
                var q = {node: step.to, nodes: p.nodes.concat([step.to]), edges: p.edges.concat([step.edge])};
                if (step.to === to) {
                    if (found.length < limit) { found.push(q); }
                } else {
                    queue.push(q);
                }
            });
        }
        return found.map(function (p) { return {nodes: p.nodes, edges: p.edges.map(function (e) { return e.id; })}; });
    };

    /* Chronological: x by the order of first seen (undated last), one lane per kind. */
    C.LANES = ['asset', 'ioc', 'node', 'event', 'evidence', 'note', 'alert', 'case', 'vulnerability', 'fold'];
    C.chrono = function (nodes, o) {
        o = o || {};
        var dx = o.dx || 150, dy = o.dy || 130;
        var dated = [], undated = [];
        (nodes || []).forEach(function (n) {
            var t = n.first_seen || n.date || null;
            (t ? dated : undated).push({n: n, t: t});
        });
        dated.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : (a.n.id < b.n.id ? -1 : 1); });
        undated.sort(function (a, b) { return a.n.id < b.n.id ? -1 : 1; });
        var pos = {}, col = 0, last = null;
        dated.forEach(function (x) {
            if (last !== null && x.t !== last) { col += 1; }
            last = x.t;
            var lane = C.LANES.indexOf(x.n.kind);
            pos[x.n.id] = {x: col * dx, y: (lane < 0 ? C.LANES.length : lane) * dy};
        });
        var start = dated.length ? col + 2 : 0;
        var perLane = {};
        undated.forEach(function (x) {
            var lane = C.LANES.indexOf(x.n.kind);
            lane = lane < 0 ? C.LANES.length : lane;
            perLane[lane] = (perLane[lane] || 0) + 1;
            pos[x.n.id] = {x: (start + perLane[lane] - 1) * dx, y: lane * dy};
        });
        return pos;
    };

    C.GROUPS = ['kind', 'type', 'compromise', 'tlp', 'tag'];
    C.groupKey = function (n, by) {
        switch (by) {
        case 'type': return n.type ? lc(n.kind) + ': ' + n.type : lc(n.kind);
        case 'compromise': return n.kind === 'asset' ? (n.compromise || 'to_be_determined') : 'not an asset';
        case 'tlp': return n.kind === 'ioc' ? (n.tlp || 'no TLP') : 'not an IOC';
        case 'tag': return (n.tags && n.tags.length) ? n.tags[0] : 'no tag';
        default: return n.kind || 'other';
        }
    };

    /* Roots for the hierarchical layout: nodes no directed line points at (all of them when every one is). */
    C.roots = function (ids, edges) {
        var pointed = {};
        (edges || []).forEach(function (e) { if (e.directed) { pointed[e.target] = true; } });
        var r = (ids || []).filter(function (id) { return !pointed[id]; });
        return r.length ? r : (ids || []).slice();
    };

    C.esc = function (s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    /* A positive integer as text, else null (ids from the page are re-derived before they reach a URL). */
    C.id = function (v) {
        var s = String(v == null ? '' : v);
        return /^\d+$/.test(s) ? String(parseInt(s, 10)) : null;
    };
    /* A node id re-derived from its parts ('asset:12'), else null. A fold names its hub: an asset, an IOC or a free
     * node. */
    C.nodeId = function (v) {
        var m = /^(asset|ioc|node|event|evidence|note|alert|case|vulnerability|fold):(\d+|asset:\d+|ioc:\d+|node:\d+)$/.exec(String(v == null ? '' : v));
        if (!m) { return null; }
        if (m[1] === 'fold') {
            var inner = /^(asset|ioc|node):(\d+)$/.exec(m[2]);
            return inner ? 'fold:' + inner[1] + ':' + parseInt(inner[2], 10) : null;
        }
        return /^\d+$/.test(m[2]) ? m[1] + ':' + parseInt(m[2], 10) : null;
    };

    /* ------------------------------------------------------------ the view (slice 2) */

    // the closed sets a view takes (the server's models/graph_relation_vocab.py VIEW_* re-checks them)
    C.VIEW_LAYERS = ['events', 'evidence', 'notes', 'alerts', 'cases', 'vulnerabilities'];
    C.VIEW_LAYOUTS = ['force', 'hierarchical', 'chrono', 'radial', 'grid'];
    C.VIEW_OVERLAYS = ['compromise', 'flags', 'criticality', 'analysis', 'tlp', 'crosscase'];
    C.VIEW_FLAGS = ['bundle', 'showPending', 'showRejected', 'showIsolated', 'minimap', 'locked'];
    C.VIEW_MODES = ['canvas', 'table'];
    C.VIEW_NODES_MAX = 5000;
    C.VIEW_SEARCH_MAX = 500;
    C.POSITION_MAX = 1e7;

    C.defaultView = function () {
        return {layers: {}, layout: 'force', groupBy: null, overlays: {compromise: true, flags: true,
            criticality: true, analysis: false, tlp: false, crosscase: true}, bundle: true, showPending: true,
            showRejected: false, showIsolated: false, foldAbove: 8, minimap: true, locked: false, added: [],
            removed: [], pinned: {}, search: '', mode: 'canvas', time: {from: null, to: null, hideUndated: false}};
    };

    function objectIds(list) {
        var seen = {}, out = [];
        (Array.isArray(list) ? list : []).forEach(function (x) {
            var nid = C.nodeId(x);
            if (nid && nid.indexOf('fold:') !== 0 && !seen[nid] && out.length < C.VIEW_NODES_MAX) {
                seen[nid] = true;
                out.push(nid);
            }
        });
        return out;
    }
    function position(v) {
        if (typeof v !== 'number' && typeof v !== 'string') { return null; }
        var n = Number(v);
        return isFinite(n) && Math.abs(n) <= C.POSITION_MAX ? n : null;
    }

    /* A view as the page uses it: what `raw` holds of each part re-derived, every other part the default. */
    C.cleanView = function (raw) {
        var v = C.defaultView();
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return v; }
        var layers = raw.layers && typeof raw.layers === 'object' ? raw.layers : {};
        C.VIEW_LAYERS.forEach(function (l) { if (layers[l] === true) { v.layers[l] = true; } });
        if (C.VIEW_LAYOUTS.indexOf(raw.layout) >= 0) { v.layout = raw.layout; }
        if (C.GROUPS.indexOf(raw.groupBy) >= 0) { v.groupBy = raw.groupBy; }
        var overlays = raw.overlays && typeof raw.overlays === 'object' ? raw.overlays : {};
        C.VIEW_OVERLAYS.forEach(function (o) { if (typeof overlays[o] === 'boolean') { v.overlays[o] = overlays[o]; } });
        C.VIEW_FLAGS.forEach(function (k) { if (typeof raw[k] === 'boolean') { v[k] = raw[k]; } });
        var f = parseInt(raw.foldAbove, 10);
        if (f >= 0 && f <= 999) { v.foldAbove = f; }
        v.added = objectIds(raw.added);
        v.removed = objectIds(raw.removed);
        if (raw.pinned && typeof raw.pinned === 'object' && !Array.isArray(raw.pinned)) {
            Object.keys(raw.pinned).slice(0, C.VIEW_NODES_MAX).forEach(function (k) {
                var nid = C.nodeId(k), p = raw.pinned[k];
                var x = p ? position(p.x) : null, y = p ? position(p.y) : null;
                if (nid && nid.indexOf('fold:') !== 0 && x !== null && y !== null) { v.pinned[nid] = {x: x, y: y}; }
            });
        }
        if (typeof raw.search === 'string') { v.search = raw.search.split(/\s+/).filter(Boolean).join(' ').slice(0, C.VIEW_SEARCH_MAX); }
        if (C.VIEW_MODES.indexOf(raw.mode) >= 0) { v.mode = raw.mode; }
        var t = raw.time && typeof raw.time === 'object' ? raw.time : {};
        v.time = {from: C.parseUtc(t.from), to: C.parseUtc(t.to), hideUndated: t.hideUndated === true};
        if (v.time.from && v.time.to && v.time.from > v.time.to) {
            var x0 = v.time.from;
            v.time.from = v.time.to;
            v.time.to = x0;
        }
        return v;
    };

    /* ------------------------------------------------------------ the time window (slice 2) */

    /* A date typed or stored, read as UTC: 'YYYY-MM-DD', 'YYYY-MM-DD HH:MM', 'YYYY-MM-DDTHH:MM:SS(.f)Z', a trailing
     * 'UTC' - as 'YYYY-MM-DDTHH:MM:SSZ'; anything else (a date that does not exist too) null. */
    C.parseUtc = function (text) {
        var m = /^\s*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(?:Z|UTC)?\s*$/i.exec(String(text == null ? '' : text));
        if (!m) { return null; }
        var y = +m[1], mo = +m[2], d = +m[3], h = +(m[4] || 0), mi = +(m[5] || 0), s = +(m[6] || 0);
        if (y < 1000 || h > 23 || mi > 59 || s > 59) { return null; }
        var back = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
        if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) { return null; }
        return back.toISOString().replace(/\.\d{3}Z$/, 'Z');
    };
    /* Milliseconds of an ISO date of the payload (naive ones are UTC), else null. */
    C.ms = function (iso) {
        if (iso === null || iso === undefined || iso === '') { return null; }
        var s = String(iso).replace(/(\.\d{3})\d+/, '$1');
        if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) { s += 'Z'; }
        var t = Date.parse(s);
        return isNaN(t) ? null : t;
    };
    C.isoOf = function (ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z'); };
    C.timeActive = function (win) { return !!(win && (C.ms(win.from) !== null || C.ms(win.to) !== null)); };

    /* 'in' (one of its events falls inside the window), 'out' (they all fall outside) or 'undated' (none has a date).
     * `dates` = its listed events' dates; `span` = {first, last, more}: more = it has events not listed (the payload
     * lists the first ones in time order), then a window over its first to last seen counts as inside. */
    C.timeStatus = function (dates, win, span) {
        var from = C.ms(win && win.from), to = C.ms(win && win.to);
        var known = (dates || []).map(C.ms).filter(function (t) { return t !== null; });
        var more = !!(span && span.more && C.ms(span.first) !== null);
        if (!known.length && !more) { return 'undated'; }
        function inside(t) { return (from === null || t >= from) && (to === null || t <= to); }
        if (known.some(inside)) { return 'in'; }
        if (more) {
            var a = C.ms(span.first), b = C.ms(span.last);
            if ((to === null || a <= to) && (from === null || b === null || b >= from)) { return 'in'; }
        }
        return 'out';
    };

    /* Each object's and relation's status in the window {active, objects: {id: status}, relations: {id: status}};
     * nothing when no window is set. */
    C.timeFilter = function (payload, win) {
        var out = {active: C.timeActive(win), objects: {}, relations: {}};
        if (!out.active || !payload) { return out; }
        var ev = payload.events || {};
        function dates(ids) {
            return (ids || []).map(function (e) { var x = ev[String(e)]; return x ? x.date : null; });
        }
        function status(row) {
            var ids = row.event_ids || [];
            return C.timeStatus(dates(ids), win, {first: row.first_seen, last: row.last_seen,
                more: (parseInt(row.events, 10) || 0) > ids.length});
        }
        (payload.objects || []).forEach(function (o) { out.objects[o.id] = status(o); });
        (payload.relations || []).forEach(function (r) { out.relations[r.id] = status(r); });
        return out;
    };
    /* Shown in the window: inside it, or undated while undated items are kept. */
    C.timeShown = function (status, hideUndated) {
        return !status || status === 'in' || (status === 'undated' && !hideUndated);
    };

    /* The first and last dates the payload knows (events, first / last seen) in ms, or null. */
    C.timeRange = function (payload) {
        var lo = null, hi = null;
        function see(iso) {
            var t = C.ms(iso);
            if (t === null) { return; }
            if (lo === null || t < lo) { lo = t; }
            if (hi === null || t > hi) { hi = t; }
        }
        var ev = (payload && payload.events) || {};
        Object.keys(ev).forEach(function (k) { see(ev[k] && ev[k].date); });
        ((payload && payload.objects) || []).forEach(function (o) { see(o.first_seen); see(o.last_seen); });
        ((payload && payload.relations) || []).forEach(function (r) { see(r.first_seen); see(r.last_seen); });
        return lo === null ? null : {min: lo, max: hi};
    };

    /* ------------------------------------------------------------ the Table view (slice 2) */

    /* Rows in the order of one column: numbers as numbers, text ignoring case, empty values last either way, ties in
     * their first order. */
    C.sortRows = function (rows, key, dir) {
        var sign = dir === 'desc' ? -1 : 1;
        function empty(x) { return x === null || x === undefined || x === ''; }
        return (rows || []).map(function (r, i) { return {r: r, i: i}; }).sort(function (a, b) {
            var x = a.r[key], y = b.r[key];
            if (empty(x) || empty(y)) { return empty(x) === empty(y) ? a.i - b.i : (empty(x) ? 1 : -1); }
            var c;
            if (typeof x === 'number' && typeof y === 'number') { c = x - y; } else {
                x = lc(x);
                y = lc(y);
                c = x < y ? -1 : x > y ? 1 : 0;
            }
            return c ? c * sign : a.i - b.i;
        }).map(function (o) { return o.r; });
    };
    /* A relation is listed when one of its two objects matches the search (every relation for an empty one). */
    C.relationMatches = function (rel, q, byId) {
        if (C.isEmpty(q)) { return true; }
        var s = byId && byId[rel.source], t = byId && byId[rel.target];
        return !!((s && C.matches(s, q)) || (t && C.matches(t, q)));
    };

    /* ------------------------------------------------------------ undo / redo (slice 2) */

    /* Two stacks of the page's steps. A new step clears what could be redone; at most `max` steps are kept. The
     * page takes a step, runs it and hands it back when it worked (undone / redone); a step that failed is dropped. */
    C.history = function (max) {
        var h = {undo: [], redo: [], max: Math.max(1, parseInt(max, 10) || 50)};
        function cap() { while (h.undo.length > h.max) { h.undo.shift(); } }
        h.push = function (step) { h.undo.push(step); cap(); h.redo = []; };
        h.canUndo = function () { return h.undo.length > 0; };
        h.canRedo = function () { return h.redo.length > 0; };
        h.peekUndo = function () { return h.undo.length ? h.undo[h.undo.length - 1] : null; };
        h.peekRedo = function () { return h.redo.length ? h.redo[h.redo.length - 1] : null; };
        h.takeUndo = function () { return h.undo.pop() || null; };
        h.takeRedo = function () { return h.redo.pop() || null; };
        h.undone = function (step) { h.redo.push(step); };
        h.redone = function (step) { h.undo.push(step); cap(); };
        h.clear = function () { h.undo = []; h.redo = []; };
        return h;
    };
    /* A relation (or node) id after the undo brought it back as a new row: `map` old -> new, followed to its end. */
    C.follow = function (map, key) {
        var seen = {};
        while (map && Object.prototype.hasOwnProperty.call(map, key) && !seen[key]) {
            seen[key] = true;
            key = map[key];
        }
        return key;
    };

    root.IrisGraphCore = C;
    if (typeof module !== 'undefined' && module.exports) { module.exports = C; }
})(typeof window !== 'undefined' ? window : this);
