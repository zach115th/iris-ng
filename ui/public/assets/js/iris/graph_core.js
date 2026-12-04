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
 * Node ids are 'asset:12', 'ioc:7', 'event:3', ...; a relation is the payload's row.
 */
(function (root) {
    'use strict';
    var C = {};

    C.KEYS = ['kind', 'type', 'tag', 'flag', 'tlp', 'status', 'criticality', 'analysis'];
    C.KIND_ALIASES = {asset: 'asset', assets: 'asset', ioc: 'ioc', iocs: 'ioc', indicator: 'ioc', event: 'event',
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
    C.LANES = ['asset', 'ioc', 'event', 'evidence', 'note', 'alert', 'case', 'vulnerability', 'fold'];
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
    /* A node id re-derived from its parts ('asset:12'), else null. */
    C.nodeId = function (v) {
        var m = /^(asset|ioc|event|evidence|note|alert|case|vulnerability|fold):(\d+|asset:\d+|ioc:\d+)$/.exec(String(v == null ? '' : v));
        if (!m) { return null; }
        if (m[1] === 'fold') {
            var inner = /^(asset|ioc):(\d+)$/.exec(m[2]);
            return inner ? 'fold:' + inner[1] + ':' + parseInt(inner[2], 10) : null;
        }
        return /^\d+$/.test(m[2]) ? m[1] + ':' + parseInt(m[2], 10) : null;
    };

    root.IrisGraphCore = C;
    if (typeof module !== 'undefined' && module.exports) { module.exports = C; }
})(typeof window !== 'undefined' ? window : this);
