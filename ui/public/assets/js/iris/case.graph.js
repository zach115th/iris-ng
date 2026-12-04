/* The case Graph tab (iris-ng 2026-12-03): the case's assets and IOCs and the relations between them on a Cytoscape
 * canvas.
 *
 * Data: GET /api/v2/cases/<cid>/graph?layers=... (objects, relations - stored / link / derived -, the timeline events
 * they are seen on, data layers, the relation types). Relations: POST / PUT / DELETE
 * /api/v2/cases/<cid>/graph/relations[/<id>] and POST .../relations/materialise (full access; the payload's
 * can_edit); the event picker reads GET .../graph/events?q=; POST .../graph/tags and .../graph/paste-indicators; a
 * task through POST /api/v2/cases/<cid>/tasks, a flag through PUT /api/v2/cases/<cid>/assets/<aid>/flags/<fid>. What
 * is drawn is decided by IrisGraphCore (graph_core.js); this file draws it and wires the toolbar, the panels and the
 * dialogs.
 *
 * Selection (2026-12-04): a click selects one object or relation and opens its Details; Shift / Ctrl / Cmd + click
 * and a Shift-drag box add to the selection, which then opens the panel for several (Cytoscape's own selection state
 * is off: the selection is S.selection, painted with the class cg-sel).
 *
 * The view (layers, layout, overlays, toggles, objects added or removed by hand, pinned positions) is remembered per
 * case in this browser (localStorage, re-validated when read). Every server value reaches markup through esc(); ids
 * through id() / nodeId(); colours and icons through the allowlists below. POST bodies carry csrf_token (the v2 rule).
 */
(function () {
    'use strict';
    if (window.IrisCaseGraph) { return; }
    var C = window.IrisGraphCore;
    var IrisHelp = window.IrisHelp || {icon: function () { return ''; }};
    var G = {};
    var esc = C.esc, id = C.id;

    /* ------------------------------------------------------------ icons (Lucide, ISC) */
    var ICONS = {
        monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
        server: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
        shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
        router: '<rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6.01 18H6"/><path d="M10.01 18H10"/><path d="M15 10v4"/><path d="M17.84 7.17a4 4 0 0 0-5.66 0"/><path d="M20.66 4.34a8 8 0 0 0-11.31 0"/>',
        network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
        smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
        user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
        lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
        unlock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
        wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
        link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
        globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
        hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
        mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
        file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
        calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
        drive: '<line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/>',
        note: '<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/>',
        bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
        briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
        bug: '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>',
        layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
        search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
        grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
        eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
        plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
        maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
        download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
        panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
        route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
        list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
        map: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
        refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
        chevron: '<path d="m6 9 6 6 6-6"/>',
        pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
        x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
        swap: '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
        info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
    };
    function svg(name, size, extra) {
        return '<svg xmlns="http://www.w3.org/2000/svg" width="' + (size || 14) + '" height="' + (size || 14) +
            '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round" aria-hidden="true"' + (extra || '') + '>' + (ICONS[name] || ICONS.info) + '</svg>';
    }
    G.svg = svg;

    /* ------------------------------------------------------------ colours */
    var PALETTE = {
        slate: '#64748b', gray: '#6b7280', red: '#ef4444', orange: '#f97316', amber: '#f59e0b', yellow: '#eab308',
        lime: '#84cc16', green: '#22c55e', emerald: '#10b981', teal: '#14b8a6', cyan: '#06b6d4', sky: '#0ea5e9',
        blue: '#3b82f6', indigo: '#6366f1', violet: '#8b5cf6', purple: '#a855f7', fuchsia: '#d946ef', pink: '#ec4899',
        rose: '#f43f5e'
    };
    function hex(name) { return Object.prototype.hasOwnProperty.call(PALETTE, name) ? PALETTE[name] : PALETTE.slate; }
    G.hex = hex;
    var COMPROMISE = {compromised: '#ef4444', not_compromised: '#22c55e', to_be_determined: '#94a3b8', unknown: '#6b7280'};
    var COMPROMISE_LABEL = {compromised: 'Compromised', not_compromised: 'Not compromised',
        to_be_determined: 'To be determined', unknown: 'Unknown'};
    var CRITICALITY = {low: '#0ea5e9', medium: '#f59e0b', high: '#f97316', critical: '#ef4444'};
    var TLP = {red: '#ef4444', amber: '#f59e0b', 'amber+strict': '#f59e0b', green: '#22c55e', clear: '#e5e7eb',
        white: '#e5e7eb'};
    var ANALYSIS = {'done': '#22c55e', 'started': '#3b82f6', 'pending': '#f59e0b', 'to be done': '#94a3b8',
        'canceled': '#6b7280'};
    var LAYER_COLOR = {event: '#94a3b8', evidence: '#f4c430', note: '#8b5cf6', alert: '#f43f5e', 'case': '#a855f7',
        vulnerability: '#fb6340', fold: '#3b82f6'};
    var SEVERITY = {critical: '#f5365c', high: '#fb6340', medium: '#f4c430', low: '#36a2eb'};
    var PENDING = '#f59e0b';
    var LAYERS = [['events', 'Timeline events'], ['evidence', 'Evidence'], ['notes', 'Notes'], ['alerts', 'Alerts'],
        ['cases', 'Other cases'], ['vulnerabilities', 'Vulnerabilities']];
    var LAYOUTS = [['force', 'Force-directed'], ['hierarchical', 'Hierarchical'], ['chrono', 'Chronological'],
        ['radial', 'Radial (around the selection)'], ['grid', 'Grid']];
    var GROUPS = [['kind', 'Kind'], ['type', 'Type'], ['compromise', 'Compromise'], ['tlp', 'TLP'], ['tag', 'First tag']];
    var OVERLAYS = [['compromise', 'Compromise'], ['flags', 'Flags'], ['criticality', 'Criticality'],
        ['analysis', 'Analysis status'], ['tlp', 'TLP'], ['crosscase', 'Cross-case']];

    function assetIcon(type) {
        var t = String(type || '').toLowerCase();
        if (/server|dc\b|domain controller/.test(t)) { return 'server'; }
        if (/firewall/.test(t)) { return 'shield'; }
        if (/router/.test(t)) { return 'router'; }
        if (/switch/.test(t)) { return 'network'; }
        if (/phone|mobile|android|ios/.test(t)) { return 'smartphone'; }
        if (/account|user/.test(t)) { return 'user'; }
        if (/vpn/.test(t)) { return 'lock'; }
        if (/wifi|wireless|access point/.test(t)) { return 'wifi'; }
        return 'monitor';
    }
    function iocIcon(type) {
        var t = String(type || '').toLowerCase();
        if (/^(md5|sha|ssdeep|imphash|tlsh|authentihash|pehash|impfuzzy|vhash)/.test(t) || /\|(md5|sha)/.test(t)) { return 'hash'; }
        if (/^(domain|hostname|url|uri|link)/.test(t)) { return 'globe'; }
        if (/^email/.test(t)) { return 'mail'; }
        if (/^(filename|file|regkey|mutex)/.test(t)) { return 'file'; }
        if (/account|user/.test(t)) { return 'user'; }
        return 'link';
    }
    var LAYER_ICON = {event: 'calendar', evidence: 'drive', note: 'note', alert: 'bell', 'case': 'briefcase',
        vulnerability: 'bug', fold: 'layers'};

    /* ------------------------------------------------------------ state */
    var S = {
        cid: null, payload: null, types: {}, typeList: [], cy: null, byId: {}, layerNodes: {}, layerEdges: [],
        edges: [], folds: {}, hidden: {}, query: C.parseQuery(''), selected: null, selection: [], focus: null,
        panel: null, offOpen: false, legendOpen: false, drawFrom: null, loading: false, pathHighlight: null,
        fetchedLayers: '', view: null, pick: null, paste: null
    };
    function defaults() {
        return {layers: {}, layout: 'force', groupBy: null, overlays: {compromise: true, flags: true,
            criticality: true, analysis: false, tlp: false, crosscase: true}, bundle: true, showPending: true,
            showRejected: false, showIsolated: false, foldAbove: 8, minimap: true, locked: false, added: [],
            removed: [], pinned: {}};
    }
    function storeKey() { return 'irisCaseGraph:' + S.cid; }
    /* Re-derive every remembered value (a stored value is page data: closed sets, numbers, node ids). */
    function loadView() {
        var v = defaults(), raw = null;
        try { raw = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (e) { raw = null; }
        if (!raw || typeof raw !== 'object') { return v; }
        LAYERS.forEach(function (l) { if (raw.layers && raw.layers[l[0]] === true) { v.layers[l[0]] = true; } });
        LAYOUTS.forEach(function (l) { if (raw.layout === l[0]) { v.layout = l[0]; } });
        GROUPS.forEach(function (g) { if (raw.groupBy === g[0]) { v.groupBy = g[0]; } });
        OVERLAYS.forEach(function (o) {
            if (raw.overlays && typeof raw.overlays[o[0]] === 'boolean') { v.overlays[o[0]] = raw.overlays[o[0]]; }
        });
        ['bundle', 'showPending', 'showRejected', 'showIsolated', 'minimap', 'locked'].forEach(function (k) {
            if (typeof raw[k] === 'boolean') { v[k] = raw[k]; }
        });
        var f = parseInt(raw.foldAbove, 10);
        if (f >= 0 && f <= 999) { v.foldAbove = f; }
        ['added', 'removed'].forEach(function (k) {
            if (Array.isArray(raw[k])) { v[k] = raw[k].map(C.nodeId).filter(Boolean).slice(0, 5000); }
        });
        if (raw.pinned && typeof raw.pinned === 'object') {
            Object.keys(raw.pinned).slice(0, 5000).forEach(function (k) {
                var nid = C.nodeId(k), p = raw.pinned[k];
                if (nid && p && isFinite(p.x) && isFinite(p.y)) { v.pinned[nid] = {x: Number(p.x), y: Number(p.y)}; }
            });
        }
        return v;
    }
    function saveView() {
        try { localStorage.setItem(storeKey(), JSON.stringify(S.view)); } catch (e) { /* private mode: this session only */ }
    }

    /* ------------------------------------------------------------ requests */
    function csrf() {
        var el = document.getElementById('csrf_token') || document.querySelector('input[name="csrf_token"]');
        return el ? el.value : '';
    }
    function api(path, method, body) {
        var opts = {method: method || 'GET', credentials: 'same-origin', headers: {'Accept': 'application/json'}};
        if (body !== undefined) {
            body = Object.assign({}, body);
            if (opts.method === 'POST') { body.csrf_token = csrf(); }
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        return fetch(path, opts).then(function (r) {
            if (r.status === 204) { return {ok: true, status: 204, j: {}}; }
            return r.json().then(function (j) { return {ok: r.ok, status: r.status, j: j}; },
                function () { return {ok: r.ok, status: r.status, j: {}}; });
        }, function () { return {ok: false, status: 0, j: {}}; });
    }
    function errText(res) {
        var j = (res && res.j) || {};
        return j.message || (j.data && j.data.message) || 'The request failed (HTTP ' + (res ? res.status : '?') + ').';
    }
    function toast(kind, msg) {
        if (kind === 'error' && window.notify_error) { window.notify_error(msg); return; }
        if (kind !== 'error' && window.notify_success) { window.notify_success(msg); return; }
        status(msg);
    }
    function status(msg) {
        var el = document.getElementById('iris-cg-status');
        if (el) { el.textContent = msg || ''; }
    }
    function base() { return '/api/v2/cases/' + id(S.cid) + '/graph'; }

    /* ------------------------------------------------------------ node faces (one SVG per node) */
    var faceCache = {};
    function face(n) {
        var o = S.view.overlays;
        var kind = n.kind, ring = '#64748b', fill = '#15151d', icon, shape = 'circle';
        if (kind === 'asset') {
            icon = assetIcon(n.type);
            ring = o.compromise ? (COMPROMISE[n.compromise] || COMPROMISE.to_be_determined) : '#14b8a6';
            if (o.compromise && n.compromise === 'compromised') { fill = '#3b1219'; }
        } else if (kind === 'ioc') {
            icon = iocIcon(n.type);
            ring = o.tlp && n.tlp ? (TLP[String(n.tlp).toLowerCase()] || '#3b82f6') : '#3b82f6';
        } else {
            icon = LAYER_ICON[kind] || 'info';
            ring = kind === 'vulnerability' ? (SEVERITY[n.severity] || '#9a9aa5') :
                kind === 'alert' ? (SEVERITY[String(n.severity || '').toLowerCase()] || LAYER_COLOR.alert) :
                (LAYER_COLOR[kind] || '#64748b');
            shape = 'square';
        }
        var flags = (o.flags && n.flags) ? n.flags.slice(0, 3).map(function (f) { return hex(f.color); }) : [];
        var more = (o.flags && n.flags && n.flags.length > 3) ? n.flags.length - 3 : 0;
        var crit = o.criticality && n.criticality ? CRITICALITY[n.criticality] || null : null;
        var analysis = o.analysis && n.analysis_status ? ANALYSIS[String(n.analysis_status).toLowerCase()] || null : null;
        var cross = o.crosscase && n.cross_case > 0 ? Math.min(n.cross_case, 99) : 0;
        var pinned = !!S.view.pinned[n.id];
        var count = kind === 'fold' ? Math.min(n.count || 0, 999) : 0;
        var key = [kind, icon, ring, fill, shape, flags.join(','), more, crit, analysis, cross, pinned, count].join('|');
        if (faceCache[key]) { return faceCache[key]; }
        var s = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">';
        if (crit) {
            s += shape === 'circle' ? '<circle cx="32" cy="32" r="30" fill="none" stroke="' + crit + '" stroke-width="3"/>'
                : '<rect x="3" y="3" width="58" height="58" rx="12" fill="none" stroke="' + crit + '" stroke-width="3"/>';
        }
        s += shape === 'circle' ? '<circle cx="32" cy="32" r="25" fill="' + fill + '" stroke="' + ring + '" stroke-width="3.5"/>'
            : '<rect x="8" y="8" width="48" height="48" rx="10" fill="' + fill + '" stroke="' + ring + '" stroke-width="3"/>';
        if (pinned) { s += '<circle cx="32" cy="32" r="21" fill="none" stroke="' + ring + '" stroke-width="1" stroke-dasharray="2 2"/>'; }
        s += '<g transform="translate(20 20)" stroke="#f1f1f5" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<g transform="scale(1)">' + (ICONS[icon] || ICONS.info) + '</g></g>';
        flags.forEach(function (c, i) {
            s += '<circle cx="' + (50 + i * 0) + '" cy="' + (10 + i * 7) + '" r="4" fill="' + c + '" stroke="#0e0e14" stroke-width="1.5"/>';
        });
        if (more) { s += '<text x="57" y="35" font-size="8" fill="#e8e8ee" font-family="sans-serif">+' + more + '</text>'; }
        if (cross) {
            s += '<circle cx="12" cy="12" r="8" fill="#8b5cf6" stroke="#0e0e14" stroke-width="1.5"/>' +
                '<text x="12" y="15" font-size="' + (cross > 9 ? 7 : 9) + '" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="bold">' + cross + '</text>';
        }
        if (analysis) { s += '<circle cx="12" cy="52" r="5" fill="' + analysis + '" stroke="#0e0e14" stroke-width="1.5"/>'; }
        if (count) {
            s += '<circle cx="50" cy="52" r="10" fill="#3b82f6" stroke="#0e0e14" stroke-width="1.5"/>' +
                '<text x="50" y="55.5" font-size="' + (count > 99 ? 7 : 9) + '" text-anchor="middle" fill="#fff" font-family="sans-serif" font-weight="bold">' + count + '</text>';
        }
        s += '</svg>';
        faceCache[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
        return faceCache[key];
    }

    /* ------------------------------------------------------------ building the canvas */
    function typeOf(name) { return S.types[name] || null; }
    function relLabel(r) {
        var t = typeOf(r.type);
        return t ? t.label : String(r.type || '');
    }
    function edgeStyleData(e) {
        var r = e.rels[0];
        if (e.count > 1) {
            return {color: '#a1a1aa', line: 'solid', width: 2.6, arrow: 'none', label: '×' + e.count, opacity: 1};
        }
        var t = typeOf(r.type) || {color: 'slate', line_style: 'dashed', directed: false};
        var d = {color: hex(t.color), line: t.line_style, width: 2, arrow: t.directed ? 'triangle' : 'none',
            label: relLabel(r), opacity: 1};
        if (r.kind === 'derived') { d.width = Math.min(1.5 + (r.events || 1) * 0.5, 6); }
        if (r.status === 'pending') { d.color = PENDING; d.line = 'dotted'; d.label = relLabel(r) + ' (to review)'; }
        if (r.status === 'rejected') { d.line = 'dotted'; d.opacity = 0.35; d.label = relLabel(r) + ' (rejected)'; }
        return d;
    }
    function layerEdgeData(e) {
        var n = S.layerNodes[e.source] || S.layerNodes[e.target];
        return {color: (n && LAYER_COLOR[n.kind]) || '#64748b', line: 'dashed', width: 1, arrow: 'none', label: '',
            opacity: 0.7};
    }

    function compute() {
        var p = S.payload;
        S.byId = {};
        p.objects.forEach(function (o) { S.byId[o.id] = o; });
        S.layerNodes = {};
        S.layerEdges = [];
        LAYERS.forEach(function (l) {
            var data = (p.layers || {})[l[0]];
            if (!S.view.layers[l[0]] || !data || data.unavailable) { return; }
            data.nodes.forEach(function (n) { S.layerNodes[n.id] = n; });
            data.edges.forEach(function (e) {
                if (S.byId[e.source] || S.byId[e.target]) { S.layerEdges.push(e); }
            });
        });
        var rels = C.shownRelations(p, S.view);
        var on = C.canvasIds(p, rels, S.layerEdges, S.view);
        rels = rels.filter(function (r) { return on[r.source] && on[r.target]; });
        var layerEdges = S.layerEdges.filter(function (e) {
            return (on[e.source] || S.layerNodes[e.source]) && (on[e.target] || S.layerNodes[e.target]);
        });
        var edges = C.bundle(rels, S.view.bundle).map(function (e) {
            e.directed = e.count === 1 && !!(typeOf(e.rels[0].type) || {}).directed;
            e.kind = 'rel';
            return e;
        });
        layerEdges.forEach(function (e, i) {
            edges.push({id: 'l:' + i + ':' + e.source + '>' + e.target, source: e.source, target: e.target, rels: [],
                count: 0, kind: 'layer', directed: false, layer: e});
        });
        var kinds = {};
        Object.keys(on).forEach(function (k) { kinds[k] = S.byId[k].kind; });
        var folded = C.fold(edges, kinds, S.view.foldAbove, S.expanded || {});
        S.folds = {};
        folded.folds.forEach(function (f) { S.folds[f.id] = f; });
        S.hidden = folded.hidden;
        S.on = on;
        S.edges = edges;
        return folded;
    }

    function elements() {
        var els = [];
        var groups = {};
        function groupOf(n) {
            if (!S.view.groupBy) { return undefined; }
            var g = 'group:' + C.groupKey(n, S.view.groupBy);
            if (!groups[g]) {
                groups[g] = true;
                els.push({group: 'nodes', data: {id: g, label: g.slice(6), isGroup: true}, classes: 'cg-group'});
            }
            return g;
        }
        Object.keys(S.on).forEach(function (nid) {
            if (S.hidden[nid]) { return; }
            var n = S.byId[nid];
            els.push({group: 'nodes', data: {id: nid, label: n.label, face: face(n), kind: n.kind, parent: groupOf(n)},
                classes: 'cg-obj cg-' + n.kind});
        });
        Object.keys(S.layerNodes).forEach(function (nid) {
            var n = S.layerNodes[nid];
            var linked = S.edges.some(function (e) { return e.kind === 'layer' && (e.source === nid || e.target === nid); });
            if (!linked) { return; }
            els.push({group: 'nodes', data: {id: nid, label: n.label, face: face(n), kind: n.kind, parent: groupOf(n)},
                classes: 'cg-layer cg-' + n.kind});
        });
        Object.keys(S.folds).forEach(function (fid) {
            var f = S.folds[fid];
            var n = {id: fid, kind: 'fold', label: f.members.length + ' IOCs', count: f.members.length};
            els.push({group: 'nodes', data: {id: fid, label: n.label, face: face(n), kind: 'fold',
                parent: groupOf(S.byId[f.hub] || n)}, classes: 'cg-fold'});
        });
        var foldEdges = {};
        S.edges.forEach(function (e) {
            var s = S.hidden[e.source] || e.source, t = S.hidden[e.target] || e.target;
            if (S.hidden[e.source] || S.hidden[e.target]) {
                var k = s + '|' + t;
                if (foldEdges[k]) { return; }
                foldEdges[k] = true;
                els.push({group: 'edges', data: {id: 'fe:' + k, source: s, target: t, color: '#3b82f6', line: 'dashed',
                    width: 1.5, arrow: 'none', label: '', opacity: 0.8}, classes: 'cg-foldedge'});
                return;
            }
            var d = e.kind === 'layer' ? layerEdgeData(e) : edgeStyleData(e);
            d.id = e.id;
            d.source = e.source;
            d.target = e.target;
            els.push({group: 'edges', data: d, classes: e.kind === 'layer' ? 'cg-layeredge' : 'cg-rel'});
        });
        return els;
    }

    var STYLE = [
        {selector: 'node', style: {
            'width': 46, 'height': 46, 'shape': 'ellipse', 'background-opacity': 0, 'background-image': 'data(face)',
            'background-fit': 'contain', 'background-clip': 'none', 'border-width': 0, 'label': 'data(label)',
            'color': '#e8e8ee', 'font-size': 11, 'text-valign': 'bottom', 'text-margin-y': 5, 'text-wrap': 'ellipsis',
            'text-max-width': 150, 'text-outline-color': '#0d0d12', 'text-outline-width': 2, 'min-zoomed-font-size': 7}},
        {selector: 'node.cg-layer', style: {'width': 34, 'height': 34, 'shape': 'round-rectangle', 'font-size': 10,
            'color': '#b8b8c4'}},
        {selector: 'node.cg-fold', style: {'width': 40, 'height': 40}},
        {selector: 'node.cg-group', style: {'shape': 'round-rectangle', 'background-opacity': 0.06,
            'background-color': '#8b5cf6', 'border-width': 1, 'border-color': 'rgba(139,92,246,0.35)',
            'background-image': 'none', 'label': 'data(label)', 'text-valign': 'top', 'text-halign': 'center',
            'text-margin-y': -4, 'color': '#a8a8b8', 'font-size': 11, 'padding': 18}},
        {selector: 'edge', style: {
            'curve-style': 'bezier', 'width': 'data(width)', 'line-color': 'data(color)', 'line-style': 'data(line)',
            'target-arrow-shape': 'data(arrow)', 'target-arrow-color': 'data(color)', 'arrow-scale': 1.1,
            'opacity': 'data(opacity)', 'label': 'data(label)', 'font-size': 10, 'color': '#d4d4dc',
            'text-rotation': 'autorotate', 'text-background-color': '#0d0d12', 'text-background-opacity': 0.85,
            'text-background-padding': 2, 'text-background-shape': 'roundrectangle', 'min-zoomed-font-size': 8}},
        {selector: 'edge.cg-layeredge', style: {'label': '', 'curve-style': 'straight'}},
        {selector: '.cg-sel', style: {'underlay-color': '#8b5cf6', 'underlay-padding': 7, 'underlay-opacity': 0.45}},
        {selector: 'edge.cg-sel', style: {'underlay-padding': 4}},
        {selector: '.cg-faded', style: {'opacity': 0.15}},
        {selector: '.cg-hit', style: {'underlay-color': '#f4c430', 'underlay-padding': 7, 'underlay-opacity': 0.4}},
        {selector: '.cg-path', style: {'underlay-color': '#22d3ee', 'underlay-padding': 6, 'underlay-opacity': 0.5}},
        {selector: '.cg-drawfrom', style: {'underlay-color': '#22c55e', 'underlay-padding': 9, 'underlay-opacity': 0.55}}
    ];

    function draw(runLayout) {
        if (!S.payload) { return; }
        compute();
        var els = elements();
        var host = document.getElementById('iris-cg-canvas');
        var objects = Object.keys(S.on).length;
        var rels = S.edges.filter(function (e) { return e.kind === 'rel'; }).reduce(function (a, e) { return a + e.count; }, 0);
        setText('iris-cg-counts', objects + ' object' + (objects === 1 ? '' : 's') + ' · ' + rels + ' relation' + (rels === 1 ? '' : 's'));
        var offCount = S.payload.objects.length - objects;
        setText('iris-cg-off-count', String(offCount));
        var empty = document.getElementById('iris-cg-empty');
        if (empty) {
            empty.hidden = els.length > 0;
            empty.textContent = S.payload.objects.length ? 'No object has a relation yet: add some from the list of objects off the canvas, or draw a relation.' :
                'This case has no asset and no IOC yet.';
        }
        var prev = {};
        if (S.cy) {
            S.cy.nodes().forEach(function (n) { prev[n.id()] = n.position(); });
            S.cy.destroy();
        }
        // the selection is this page's (S.selection): Cytoscape's own is off, its Shift-drag box only reports what it holds
        S.cy = window.cytoscape({container: host, elements: els, style: STYLE,
            minZoom: 0.08, maxZoom: 3, boxSelectionEnabled: true, autounselectify: true, autolock: S.view.locked});
        bindCy();
        var known = Object.keys(prev).length > 0 && !runLayout;
        if (known) {
            var missing = false;
            S.cy.nodes().forEach(function (n) {
                if (prev[n.id()]) { n.position(prev[n.id()]); } else if (!n.data('isGroup')) { missing = true; }
            });
            if (missing) { layout(); } else { applyPins(); }
        } else {
            layout();
        }
        pruneSelection();
        applySearch();
        drawOffCanvas();
        drawLegend();
        drawPanel();
        minimap();
    }

    function applyPins() {
        Object.keys(S.view.pinned).forEach(function (nid) {
            var n = S.cy.getElementById(nid);
            if (n && n.length) { n.position(S.view.pinned[nid]); }
        });
    }

    function layout() {
        if (!S.cy || !S.cy.nodes().length) { return; }
        var cy = S.cy, v = S.view, opts;
        var pinned = cy.nodes().filter(function (n) { return !!v.pinned[n.id()]; });
        applyPins();
        pinned.lock();
        var flat = cy.nodes().filter(function (n) { return !n.data('isGroup'); });
        if (v.groupBy) {
            opts = {name: 'cose', animate: false, nodeRepulsion: function () { return 9000; }, idealEdgeLength: function () { return 100; },
                nestingFactor: 1.2, gravity: 0.6, numIter: 1500, randomize: true, padding: 40};
        } else if (v.layout === 'hierarchical') {
            var ids = flat.map(function (n) { return n.id(); });
            var es = S.cy.edges().map(function (e) {
                return {source: e.source().id(), target: e.target().id(), directed: e.data('arrow') === 'triangle'};
            });
            opts = {name: 'breadthfirst', directed: true, spacingFactor: 1.15, padding: 40, animate: false,
                roots: C.roots(ids, es).map(function (x) { return cy.getElementById(x); }).reduce(function (a, b) { return a.union(b); }, cy.collection())};
        } else if (v.layout === 'chrono') {
            var all = flat.map(function (n) {
                var src = S.byId[n.id()] || S.layerNodes[n.id()] || {id: n.id(), kind: n.data('kind')};
                return {id: n.id(), kind: src.kind, first_seen: src.first_seen, date: src.date};
            });
            var pos = C.chrono(all);
            opts = {name: 'preset', positions: function (n) { return pos[n.id()] || {x: 0, y: 0}; }, padding: 40, animate: false};
        } else if (v.layout === 'radial') {
            var center = S.selected && cy.getElementById(S.selected).isNode && cy.getElementById(S.selected).length ?
                cy.getElementById(S.selected) : flat.max(function (n) { return n.degree(); }).ele;
            var dist = {};
            if (center) {
                var bfs = cy.elements().bfs({roots: center, directed: false, visit: function (vtx, edge, u, i, depth) { dist[vtx.id()] = depth; }});
                void bfs;
            }
            opts = {name: 'concentric', concentric: function (n) { return dist[n.id()] === undefined ? 0 : 100 - dist[n.id()]; },
                levelWidth: function () { return 1; }, minNodeSpacing: 40, padding: 40, animate: false};
        } else if (v.layout === 'grid') {
            opts = {name: 'grid', avoidOverlap: true, padding: 40, animate: false,
                sort: function (a, b) {
                    var ka = (a.data('kind') || '') + (a.data('label') || ''), kb = (b.data('kind') || '') + (b.data('label') || '');
                    return ka < kb ? -1 : ka > kb ? 1 : 0;
                }};
        } else {
            opts = {name: 'cose', animate: false, nodeRepulsion: function () { return 12000; },
                idealEdgeLength: function () { return 120; }, gravity: 0.5, numIter: 1500, randomize: true, padding: 40};
        }
        var l = cy.layout(opts);
        l.on('layoutstop', function () {
            pinned.unlock();
            if (v.locked) { cy.autolock(true); }
            fitView();
            minimap();
        });
        if (v.locked) { cy.autolock(false); }
        l.run();
    }

    /* A side panel opened or closed: the canvas changes width (Cytoscape measures its box only when told). */
    function resizeSoon() {
        setTimeout(function () { if (S.cy) { S.cy.resize(); minimap(); } }, 0);
    }

    /* Fit the drawing, never closer than 1.1 (a few objects would fill the screen). */
    function fitView() {
        if (!S.cy) { return; }
        S.cy.fit(undefined, 40);
        if (S.cy.zoom() > 1.1) { S.cy.zoom(1.1); S.cy.center(); }
    }

    /* ------------------------------------------------------------ canvas events */
    function bindCy() {
        var cy = S.cy, boxed = [];
        cy.on('tap', 'node', function (ev) {
            var nid = ev.target.id();
            if (S.drawFrom) {
                var from = S.drawFrom;
                cancelDraw();
                if (S.byId[nid] && nid !== from) { relationDialog({source: from, target: nid}); }
                return;
            }
            if (S.folds[nid]) {
                S.expanded = S.expanded || {};
                S.expanded[S.folds[nid].hub] = true;
                draw(false);
                return;
            }
            if (ev.target.data('isGroup')) { if (!additive(ev)) { select(null); } return; }
            pick(nid, additive(ev));
        });
        cy.on('tap', 'edge', function (ev) { pick(ev.target.id(), additive(ev)); });
        cy.on('tap', function (ev) {
            if (ev.target === cy) {
                if (S.drawFrom) { cancelDraw(); }
                if (!additive(ev)) { select(null); }
            }
        });
        // a Shift-drag box: Cytoscape reports each element it holds once ('box'), then the batch joins the selection
        cy.on('box', 'node, edge', function (ev) {
            boxed.push(ev.target.id());
            if (boxed.length === 1) {
                setTimeout(function () {
                    var ids = boxed;
                    boxed = [];
                    setSelection(S.selection.concat(ids));
                }, 0);
            }
        });
        cy.on('cxttap', 'node', function (ev) { contextMenu(ev.target.id(), ev.originalEvent); });
        cy.on('mouseover', 'node, edge', function (ev) { tooltip(ev.target, ev.originalEvent); });
        cy.on('mouseout', 'node, edge', function () { tooltip(null); });
        cy.on('dragfree', 'node', function (ev) {
            var nid = ev.target.id();
            if (S.view.pinned[nid]) { S.view.pinned[nid] = ev.target.position(); saveView(); }
            minimap();
        });
        cy.on('viewport', function () { minimapViewport(); });
    }

    function tooltip(ele, oe) {
        var tip = document.getElementById('iris-cg-tip');
        if (!tip) { return; }
        if (!ele || !oe) { tip.hidden = true; return; }
        var lines = [];
        if (ele.isNode()) {
            var n = S.byId[ele.id()] || S.layerNodes[ele.id()];
            if (S.folds[ele.id()]) { lines = [S.folds[ele.id()].members.length + ' IOCs joined only to this object - click to unfold']; }
            else if (n) {
                lines.push(n.label);
                lines.push(kindLabel(n) + (n.type ? ' · ' + n.type : ''));
                if (n.kind === 'asset' && n.compromise) { lines.push(COMPROMISE_LABEL[n.compromise] || n.compromise); }
                if (n.kind === 'ioc' && n.tlp) { lines.push('TLP:' + String(n.tlp).toUpperCase()); }
                if (n.cross_case) { lines.push('Seen in ' + n.cross_case + ' other case' + (n.cross_case === 1 ? '' : 's')); }
            }
        } else {
            var e = edgeById(ele.id());
            if (e && e.kind === 'rel') {
                lines = e.rels.map(function (r) { return relLabel(r) + ' · ' + originText(r); });
            } else if (e) {
                lines = ['Linked: ' + kindLabel(S.layerNodes[e.source] || S.layerNodes[e.target] || {})];
            }
        }
        if (!lines.length) { tip.hidden = true; return; }
        tip.textContent = lines.join('\n');
        var box = document.getElementById('iris-cg-stage').getBoundingClientRect();
        tip.style.left = Math.min(oe.clientX - box.left + 14, box.width - 260) + 'px';
        tip.style.top = (oe.clientY - box.top + 14) + 'px';
        tip.hidden = false;
    }

    function edgeById(eid) {
        for (var i = 0; i < S.edges.length; i++) { if (S.edges[i].id === eid) { return S.edges[i]; } }
        return null;
    }
    function kindLabel(n) {
        return {asset: 'Asset', ioc: 'IOC', event: 'Timeline event', evidence: 'Evidence', note: 'Note', alert: 'Alert',
            'case': 'Case', vulnerability: 'Vulnerability', fold: 'Folded IOCs'}[n.kind] || 'Object';
    }
    function originText(r) {
        if (r.kind === 'derived') { return 'from the timeline (' + r.events + ' event' + (r.events === 1 ? '' : 's') + ')'; }
        if (r.kind === 'link') { return 'IOC-asset link'; }
        var o = {analyst: 'by an analyst', module: 'by a module', 'import': 'by an import', ai: 'AI suggestion'}[r.origin] || '';
        var st = r.status === 'pending' ? ', to review' : r.status === 'rejected' ? ', rejected' : '';
        return o + st;
    }
    function setText(elId, t) { var el = document.getElementById(elId); if (el) { el.textContent = t; } }

    /* ------------------------------------------------------------ search */
    function applySearch() {
        if (!S.cy) { return; }
        var q = S.query;
        S.cy.elements().removeClass('cg-faded cg-hit');
        var info = document.getElementById('iris-cg-search-info');
        if (C.isEmpty(q)) {
            if (info) { info.textContent = ''; }
        } else {
            var hits = S.cy.nodes().filter(function (n) {
                var d = S.byId[n.id()] || S.layerNodes[n.id()];
                return d ? C.matches(d, q) : false;
            });
            S.cy.elements().addClass('cg-faded');
            hits.removeClass('cg-faded').addClass('cg-hit');
            hits.connectedEdges().filter(function (e) { return hits.contains(e.source()) && hits.contains(e.target()); }).removeClass('cg-faded');
            var off = S.payload.objects.filter(function (o) { return !S.on[o.id] && C.matches(o, q); }).length;
            if (info) {
                info.textContent = hits.length + ' on the canvas' + (off ? ', ' + off + ' off it' : '');
            }
        }
        applyFocus();
    }

    /* ------------------------------------------------------------ focus: one object and what touches it */
    function applyFocus() {
        var bar = document.getElementById('iris-cg-focusbar');
        var f = S.focus && S.cy ? S.cy.getElementById(S.focus) : null;
        if (!f || !f.length) {
            S.focus = null;
            if (bar) { bar.hidden = true; }
            return;
        }
        S.cy.elements().not(f.closedNeighborhood()).addClass('cg-faded');
        if (bar) {
            bar.hidden = false;
            bar.querySelector('span').textContent = 'Focused on ' + endLabel(S.focus) + ' and what touches it.';
        }
    }
    function focusOn(nid) {
        if (!S.cy || !S.cy.getElementById(nid).length) { return; }
        S.focus = nid;
        applySearch();
        S.cy.animate({fit: {eles: S.cy.getElementById(nid).closedNeighborhood(), padding: 80}, duration: 250});
    }
    function unfocus() {
        if (!S.focus) { return; }
        S.focus = null;
        applySearch();
    }

    /* Expand: the objects related to it that were hidden from the canvas come back, and its folded IOCs unfold. */
    function expandFrom(nid) {
        var add = [];
        C.shownRelations(S.payload, S.view).forEach(function (r) {
            var other = r.source === nid ? r.target : r.target === nid ? r.source : null;
            if (other && S.byId[other] && !S.on[other] && add.indexOf(other) < 0) { add.push(other); }
        });
        var folded = Object.keys(S.folds).filter(function (fid) { return S.folds[fid].hub === nid; })
            .reduce(function (n, fid) { return n + S.folds[fid].members.length; }, 0);
        if (!add.length && !folded) {
            toast('info', 'Every object related to ' + endLabel(nid) + ' is on the canvas already.');
            return;
        }
        if (folded) { S.expanded = S.expanded || {}; S.expanded[nid] = true; }
        if (add.length) { addToCanvas(add); } else { draw(false); }
        var n = add.length + folded;
        toast('info', n + ' object' + (n === 1 ? '' : 's') + ' related to ' + endLabel(nid) + ' brought back on the canvas.');
    }

    /* ------------------------------------------------------------ selection and the side panel */
    function selectable(eid) {
        return !!(S.byId[eid] || S.layerNodes[eid] || edgeById(eid));
    }
    /* The selection becomes `list` (what cannot be selected dropped, each once, at most the server's bulk limit);
     * S.selected is its only member, else null. */
    function setSelection(list) {
        var seen = {}, max = (S.payload && S.payload.limits && S.payload.limits.bulk_objects) || 500;
        S.selection = (list || []).filter(function (x) {
            if (!x || seen[x] || !selectable(x)) { return false; }
            seen[x] = true;
            return true;
        }).slice(0, max);
        S.selected = S.selection.length === 1 ? S.selection[0] : null;
        paintSelection();
        if (S.selection.length && S.panel !== 'paths') { S.panel = 'info'; }
        drawPanel();
        syncButtons();
    }
    function select(eid) { setSelection(eid ? [eid] : []); }
    /* A click: this one alone, or (Shift / Ctrl / Cmd) in or out of the selection. */
    function pick(eid, add) {
        if (!add) { select(eid); return; }
        var next = S.selection.slice(), i = next.indexOf(eid);
        if (i >= 0) { next.splice(i, 1); } else { next.push(eid); }
        setSelection(next);
    }
    function additive(ev) {
        var o = ev && ev.originalEvent;
        return !!(o && (o.shiftKey || o.ctrlKey || o.metaKey));
    }
    function paintSelection() {
        if (!S.cy) { return; }
        S.cy.elements('.cg-sel').removeClass('cg-sel');
        S.selection.forEach(function (x) { S.cy.getElementById(x).addClass('cg-sel'); });
    }
    /* After a redraw, what is no longer drawn (an object hidden, a relation deleted) leaves the selection. */
    function pruneSelection() {
        S.selection = S.selection.filter(function (x) { return S.cy && S.cy.getElementById(x).length > 0 && selectable(x); });
        S.selected = S.selection.length === 1 ? S.selection[0] : null;
        paintSelection();
    }
    function centerOn(eid) {
        if (S.cy && S.cy.getElementById(eid).length) { S.cy.animate({center: {eles: S.cy.getElementById(eid)}, duration: 200}); }
    }

    function panelHtml() {
        var tabs = '<div class="iris-cg-ptabs" role="tablist">' +
            '<button type="button" role="tab" data-cg="ptab" data-tab="info" aria-selected="' + (S.panel === 'info') + '">' + svg('info', 13) + ' Details</button>' +
            '<button type="button" role="tab" data-cg="ptab" data-tab="paths" aria-selected="' + (S.panel === 'paths') + '">' + svg('route', 13) + ' Paths</button>' +
            '<button type="button" class="iris-cg-x" data-cg="pclose" aria-label="Close the panel">' + svg('x', 14) + '</button></div>';
        return tabs + '<div class="iris-cg-pbody">' + (S.panel === 'paths' ? pathsHtml() : infoHtml()) + '</div>';
    }

    function drawPanel() {
        var el = document.getElementById('iris-cg-panel');
        if (!el) { return; }
        if (el.hidden === !!S.panel) { el.hidden = !S.panel; resizeSoon(); }
        if (!S.panel) { return; }
        el.innerHTML = panelHtml();
        if (S.panel === 'paths') { fillPathSelects(); }
    }

    function link(href, text) { return '<a href="' + esc(href) + '">' + esc(text) + '</a>'; }
    function pageOf(n) {
        var cid = id(S.cid), ref = id(n.ref_id);
        if (!ref) { return null; }
        switch (n.kind) {
        case 'asset': return '/case/assets?cid=' + cid + '&shared=' + ref;
        case 'ioc': return '/case/ioc?cid=' + cid + '&shared=' + ref;
        case 'event': return '/case/timeline?cid=' + cid + '&shared=' + ref;
        case 'evidence': return '/case/evidences?cid=' + cid + '&shared=' + ref;
        case 'note': return '/case/notes?cid=' + cid + '&shared=' + ref;
        case 'alert': return '/alerts?alert_ids=' + ref;
        case 'case': return '/case?cid=' + ref;
        case 'vulnerability': return '/vulnerabilities/' + ref;
        }
        return null;
    }

    function infoHtml() {
        if (S.selection.length > 1) { return multiHtml(); }
        var eid = S.selected;
        if (!eid) {
            return '<div class="iris-cg-muted">Select an object or a relation on the canvas. Shift (or Ctrl) and a click ' +
                'adds one to the selection; Shift and a drag selects what a box holds.</div>';
        }
        var n = S.byId[eid] || S.layerNodes[eid];
        if (n) { return nodeInfo(n); }
        var e = edgeById(eid);
        if (e) { return edgeInfo(e); }
        return '<div class="iris-cg-muted">Nothing selected.</div>';
    }

    function chip(text, color) {
        return '<span class="iris-cg-chip" style="color:' + color + ';border-color:' + color + ';">' + esc(text) + '</span>';
    }

    function nodeInfo(n) {
        var h = '<div class="iris-cg-ititle">' + svg(n.kind === 'asset' ? assetIcon(n.type) : n.kind === 'ioc' ? iocIcon(n.type) : (LAYER_ICON[n.kind] || 'info'), 16) +
            ' <span>' + esc(n.label) + '</span></div>';
        h += '<div class="iris-cg-isub">' + esc(kindLabel(n)) + (n.type ? ' · ' + esc(n.type) : '') + '</div>';
        var chips = [];
        if (n.kind === 'asset' && n.compromise) { chips.push(chip(COMPROMISE_LABEL[n.compromise] || n.compromise, COMPROMISE[n.compromise] || '#94a3b8')); }
        if (n.criticality) { chips.push(chip('Criticality: ' + n.criticality, CRITICALITY[n.criticality] || '#94a3b8')); }
        if (n.analysis_status) { chips.push(chip(n.analysis_status, ANALYSIS[String(n.analysis_status).toLowerCase()] || '#94a3b8')); }
        if (n.kind === 'ioc' && n.tlp) { chips.push(chip('TLP:' + String(n.tlp).toUpperCase(), TLP[String(n.tlp).toLowerCase()] || '#94a3b8')); }
        if (n.cross_case) { chips.push(chip('Seen in ' + n.cross_case + ' other case' + (n.cross_case === 1 ? '' : 's'), '#a78bfa')); }
        (n.flags || []).forEach(function (f) { chips.push(chip(f.name, hex(f.color))); });
        if (n.severity) { chips.push(chip(String(n.severity), SEVERITY[String(n.severity).toLowerCase()] || '#94a3b8')); }
        if (chips.length) { h += '<div class="iris-cg-chips">' + chips.join('') + '</div>'; }
        if (n.tags && n.tags.length) {
            h += '<div class="iris-cg-kv"><div class="k">Tags</div><div class="v">' + n.tags.map(esc).join(', ') + '</div></div>';
        }
        if (n.ip) { h += '<div class="iris-cg-kv"><div class="k">IP</div><div class="v">' + esc(n.ip) + '</div></div>'; }
        if (n.domain) { h += '<div class="iris-cg-kv"><div class="k">Domain</div><div class="v">' + esc(n.domain) + '</div></div>'; }
        var obj = !!S.byId[n.id];
        if (obj && n.first_seen) {
            h += kv('First seen', utc(n.first_seen));
            if (n.last_seen && n.last_seen !== n.first_seen) { h += kv('Last seen', utc(n.last_seen)); }
        } else if (!obj && n.date) {
            h += kv('Date', utc(n.date));
        }
        if (n.title) { h += kv('Title', n.title); }
        if (n.client) { h += kv('Customer', n.client); }
        if (n.description) { h += '<div class="iris-cg-desc">' + esc(n.description) + '</div>'; }
        var acts = [actBtn('focus', 'eye', 'Focus', n.id, 'Dim everything but it and what touches it')];
        if (obj) {
            acts.push(actBtn('expand', 'maximize', 'Expand', n.id, 'Bring back the related objects hidden from the canvas, unfold its IOCs'));
            acts.push(actBtn('pin', 'pin', S.view.pinned[n.id] ? 'Unpin' : 'Pin', n.id, 'Keep it where it is when the layout runs'));
            acts.push(actBtn('remove', 'x', 'Hide', n.id, 'Take it off the canvas (it waits in the list off the canvas)'));
            acts.push(actBtn('pathsfrom', 'route', 'Paths', n.id, 'The chains of relations from it to another object'));
            if (S.payload.can_edit) {
                acts.push(actBtn('draw', 'link', 'Connect', n.id, 'Draw a relation: click the object it goes to'));
                acts.push(actBtn('addrel', 'plus', 'Relation', n.id, 'Add a relation from it'));
            }
        }
        h += '<div class="iris-cg-agrid">' + acts.join('') + '</div>';
        var href = pageOf(n);
        if (href) { h += '<a class="btn btn-sm btn-outline-secondary w-100" href="' + esc(href) + '">Open its page</a>'; }
        if (obj && n.kind === 'asset' && S.payload.can_edit) {
            h += '<button type="button" class="btn btn-sm btn-outline-primary w-100 mt-1" data-cg="paste" data-node="' + esc(n.id) + '">' +
                svg('download', 12) + ' Paste indicators linked to it</button>';
        }
        if (obj) {
            h += eventsHtml(n.event_ids, n.events, 'It is on no timeline event included in the graph.');
            var rels = (S.payload.relations || []).filter(function (r) { return r.source === n.id || r.target === n.id; });
            h += '<div class="iris-cg-sec">Relations (' + rels.length + ')</div>';
            h += rels.length ? rels.map(function (r) { return relRow(r, n.id); }).join('') :
                '<div class="iris-cg-muted">No relation yet.</div>';
        }
        return h;
    }
    function kv(k, v) {
        return '<div class="iris-cg-kv"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>';
    }
    function actBtn(action, icon, label, nid, title) {
        return '<button type="button" class="iris-cg-act" data-cg="' + action + '"' + (nid ? ' data-node="' + esc(nid) + '"' : '') +
            (title ? ' title="' + esc(title) + '"' : '') + '>' + svg(icon, 15) + '<span>' + esc(label) + '</span></button>';
    }

    /* ------------------------------------------------------------ timeline events (supporting a relation, naming an object) */
    function utc(iso) {
        return iso ? String(iso).replace('T', ' ').replace(/\.\d+Z$/, 'Z').replace(/Z$/, ' UTC') : '';
    }
    function eventOf(e) {
        var k = String(e);
        return (S.payload && S.payload.events && S.payload.events[k]) || (S.pick && S.pick.extra[k]) ||
            {id: e, title: 'Event #' + k};
    }
    /* Event ids in time order (undated last), each once. */
    function byTime(ids) {
        var seen = {};
        return (ids || []).map(id).filter(function (x) {
            if (!x || seen[x]) { return false; }
            seen[x] = true;
            return true;
        }).map(Number).sort(function (a, b) {
            var da = eventOf(a).date || '', db = eventOf(b).date || '';
            if (da !== db) { return !da ? 1 : !db ? -1 : (da < db ? -1 : 1); }
            return a - b;
        });
    }
    /* The case timeline showing these events: one through ?shared=, several through its search (event_id:1 AND
     * event_id:2 reads as "any of these" there). */
    function timelineHref(ids) {
        var clean = (ids || []).map(id).filter(Boolean);
        var cid = id(S.cid);
        if (clean.length === 1) { return '/case/timeline?cid=' + cid + '&shared=' + clean[0]; }
        return '/case/timeline?cid=' + cid + '&filter=' + encodeURIComponent(clean.map(function (x) { return 'event_id:' + x; }).join(' AND '));
    }
    function eventsHtml(ids, total, none) {
        ids = byTime(ids);
        total = Math.max(parseInt(total, 10) || 0, ids.length);
        var h = '<div class="iris-cg-sec">On the timeline (' + total + ') ' + IrisHelp.icon('graph.events') + '</div>';
        if (!ids.length) { return h + '<div class="iris-cg-muted">' + esc(none) + '</div>'; }
        h += '<a class="iris-cg-evall" href="' + esc(timelineHref(ids)) + '">' + svg('calendar', 13) + ' Open the ' + ids.length +
            ' event' + (ids.length === 1 ? '' : 's') + ' in the timeline</a>';
        if (total > ids.length) { h += '<div class="iris-cg-muted small">The first ' + ids.length + ' of ' + total + ', in time order.</div>'; }
        return h + '<ul class="iris-cg-evlist">' + ids.map(function (e) {
            var ev = eventOf(e);
            return '<li><a href="' + esc(timelineHref([e])) + '"><span class="iris-cg-evdate">' + esc(utc(ev.date) || 'No date') + '</span>' +
                '<span class="iris-cg-evtitle">' + esc(ev.title || 'Event #' + e) + '</span></a>' +
                (ev.category ? '<span class="iris-cg-evcat">' + esc(ev.category) + '</span>' : '') + '</li>';
        }).join('') + '</ul>';
    }

    function endLabel(nid) {
        var o = S.byId[nid] || S.layerNodes[nid];
        return o ? o.label : nid;
    }

    function relRow(r, from) {
        var t = typeOf(r.type) || {};
        var other = r.source === from ? r.target : r.source;
        var dir = t.directed ? (r.source === from ? '→ ' : '← ') : '— ';
        var color = r.status === 'pending' ? PENDING : hex(t.color);
        var h = '<div class="iris-cg-rel" data-rel="' + esc(r.id) + '">' +
            '<div><span class="iris-cg-swatch" style="background:' + color + ';"></span><button type="button" class="iris-cg-linkbtn" ' +
            'data-cg="selrel" data-rel="' + esc(r.id) + '" title="Select this relation">' + esc(relLabel(r)) + '</button> ' +
            esc(dir) + '<a href="#" data-cg="goto" data-node="' + esc(other) + '">' + esc(endLabel(other)) + '</a></div>' +
            '<div class="iris-cg-muted">' + esc(originText(r)) + (r.created_by ? ' · ' + esc(r.created_by.name) : '') + '</div>';
        if (r.kind !== 'link' && r.events > 0) {
            h += '<div class="iris-cg-muted">' + esc(r.events + ' event' + (r.events === 1 ? '' : 's') + seenSpan(r)) + ' · ' +
                '<a href="' + esc(timelineHref(r.event_ids)) + '">timeline</a></div>';
        }
        if (r.note) { h += '<div class="iris-cg-note">' + esc(r.note) + '</div>'; }
        if (r.kind === 'link') { h += '<div class="iris-cg-muted">Changed on the IOC page (its linked assets).</div>'; }
        return h + relActs(r) + '</div>';
    }
    /* ", 2026-01-02 to 2026-01-05" (days, UTC) from a row's first and last seen. */
    function seenSpan(r) {
        var a = r.first_seen ? String(r.first_seen).slice(0, 10) : '', b = r.last_seen ? String(r.last_seen).slice(0, 10) : '';
        return a ? ', ' + a + (b && b !== a ? ' to ' + b : '') : '';
    }
    function relActs(r) {
        if (!S.payload.can_edit) { return ''; }
        var t = typeOf(r.type) || {};
        var rid = esc(r.id), h = '';
        if (r.kind === 'stored') {
            if (r.status !== 'accepted') { h += '<button type="button" class="btn btn-xs btn-outline-success" data-cg="relstatus" data-status="accepted" data-rel="' + rid + '">Accept</button>'; }
            if (r.status !== 'rejected') { h += '<button type="button" class="btn btn-xs btn-outline-warning" data-cg="relstatus" data-status="rejected" data-rel="' + rid + '">Reject</button>'; }
            h += '<button type="button" class="btn btn-xs btn-outline-secondary" data-cg="reledit" data-rel="' + rid + '">Edit</button>';
            if (t.directed) { h += '<button type="button" class="btn btn-xs btn-outline-secondary" data-cg="relswap" data-rel="' + rid + '" title="Reverse: turn it around">' + svg('swap', 11) + ' Reverse</button>'; }
            h += '<button type="button" class="btn btn-xs btn-outline-danger" data-cg="reldel" data-rel="' + rid + '">Delete</button>';
        } else if (r.kind === 'derived') {
            h += '<button type="button" class="btn btn-xs btn-outline-primary" data-cg="materialise" data-rel="' + rid + '" ' +
                'title="Store this pair as a relation that keeps its events, whatever the timeline does afterwards">Materialise</button>';
        }
        return h ? '<div class="iris-cg-acts">' + h + '</div>' : '';
    }

    var STATUS_CHIP = {accepted: ['Accepted', '#22c55e'], pending: ['To review', PENDING], rejected: ['Rejected', '#6b7280']};
    var ORIGIN_CHIP = {analyst: 'By an analyst', module: 'By a module', 'import': 'By an import', ai: 'AI suggestion',
        timeline: 'From the timeline', link: 'IOC-asset link'};

    /* The relation panel: its ends, its type, who and when, its events; several when the line bundles them. */
    function edgeInfo(e) {
        if (e.kind === 'layer') {
            var n = S.layerNodes[e.source] || S.layerNodes[e.target];
            return '<div class="iris-cg-ititle">' + esc(n ? kindLabel(n) : 'Link') + '</div><div class="iris-cg-muted">' +
                esc(endLabel(e.source)) + ' — ' + esc(endLabel(e.target)) + '</div>';
        }
        var many = e.count > 1;
        var h = many ? '<div class="iris-cg-ititle">' + esc(e.count + ' relations') + '</div>' + endsCard(e.source, e.target, false) : '';
        return h + e.rels.map(function (r) { return relCard(r, many); }).join('');
    }
    function endsCard(a, b, directed) {
        function end(nid) {
            var o = S.byId[nid] || S.layerNodes[nid] || {};
            var icon = o.kind === 'asset' ? assetIcon(o.type) : o.kind === 'ioc' ? iocIcon(o.type) : (LAYER_ICON[o.kind] || 'info');
            return '<a href="#" class="iris-cg-end" data-cg="goto" data-node="' + esc(nid) + '">' + svg(icon, 15) +
                '<span><b>' + esc(endLabel(nid)) + '</b><small>' + esc(kindLabel(o) + (o.type ? ' · ' + o.type : '')) + '</small></span></a>';
        }
        return '<div class="iris-cg-ends">' + end(a) + '<div class="iris-cg-endsep" aria-hidden="true">' + (directed ? '↓' : '|') + '</div>' +
            end(b) + '</div>';
    }
    function relCard(r, many) {
        var t = typeOf(r.type) || {};
        var color = r.status === 'pending' ? PENDING : hex(t.color);
        var h = '<div class="iris-cg-rcard" data-rel="' + esc(r.id) + '"><div class="iris-cg-rhead"><span class="iris-cg-swatch" style="background:' + color + ';"></span>' +
            '<b>' + esc(relLabel(r)) + '</b>' + (t.directed ? ' <span class="iris-cg-muted">(directed)</span>' : '') + '</div>';
        if (!many) { h += endsCard(r.source, r.target, !!t.directed); }
        else if (t.directed) { h += '<div class="iris-cg-isub">' + esc(endLabel(r.source)) + ' → ' + esc(endLabel(r.target)) + '</div>'; }
        if (t.description) { h += '<div class="iris-cg-muted small mb-1">' + esc(t.description) + '</div>'; }
        // a status only where someone reviews it: a stored relation (a timeline pair or an IOC-asset link has none)
        var st = r.kind === 'stored' ? (STATUS_CHIP[r.status] || STATUS_CHIP.accepted) : null;
        h += '<div class="iris-cg-chips">' + (st ? chip(st[0], st[1]) : '') + chip(ORIGIN_CHIP[r.origin] || ORIGIN_CHIP[r.kind] || 'Relation', '#94a3b8') + '</div>';
        if (r.created_at) { h += kv('Added', utc(r.created_at) + (r.created_by ? ' by ' + r.created_by.name : '')); }
        if (r.reviewed_at) { h += kv('Reviewed', utc(r.reviewed_at) + (r.reviewed_by ? ' by ' + r.reviewed_by.name : '')); }
        if (r.confidence != null) { h += kv('Confidence', r.confidence + '%'); }
        if (r.first_seen) {
            h += kv('First seen', utc(r.first_seen));
            if (r.last_seen && r.last_seen !== r.first_seen) { h += kv('Last seen', utc(r.last_seen)); }
        }
        if (r.note) { h += '<div class="iris-cg-note">' + esc(r.note) + '</div>'; }
        if (r.kind === 'link') { h += '<div class="iris-cg-muted mt-1">An IOC-asset link: changed on the IOC page (its linked assets).</div>'; }
        h += relActs(r);
        if (r.kind === 'stored') {
            h += eventsHtml(r.event_ids, r.events, 'No supporting event recorded' + (S.payload.can_edit ? ': Edit adds some.' : '.'));
        } else if (r.kind === 'derived') {
            h += eventsHtml(r.event_ids, r.events, '');
        }
        return h + '</div>';
    }
    function edgeOfRel(rid) {
        for (var i = 0; i < S.edges.length; i++) {
            if (S.edges[i].kind === 'rel' && S.edges[i].rels.some(function (r) { return r.id === rid; })) { return S.edges[i]; }
        }
        return null;
    }

    /* ------------------------------------------------------------ several selected */
    function selectionParts() {
        var p = {objs: [], assets: [], iocs: [], others: [], rels: [], stored: [], edges: 0};
        S.selection.forEach(function (x) {
            if (S.byId[x]) {
                p.objs.push(x);
                (S.byId[x].kind === 'asset' ? p.assets : p.iocs).push(x);
            } else if (S.layerNodes[x]) {
                p.others.push(x);
            } else {
                var e = edgeById(x);
                if (e && e.kind === 'rel') { p.edges += 1; p.rels = p.rels.concat(e.rels); }
            }
        });
        p.stored = p.rels.filter(function (r) { return r.kind === 'stored'; });
        p.nodes = p.objs.concat(p.others);
        return p;
    }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
    function multiHtml() {
        var p = selectionParts();
        var parts = [];
        if (p.assets.length) { parts.push(plural(p.assets.length, 'asset')); }
        if (p.iocs.length) { parts.push(plural(p.iocs.length, 'IOC')); }
        if (p.rels.length) { parts.push(plural(p.rels.length, 'relation')); }
        if (p.others.length) { parts.push(plural(p.others.length, 'other object')); }
        var h = '<div class="iris-cg-ititle">' + svg('layers', 16) + ' <span>' + S.selection.length + ' selected</span></div>' +
            '<div class="iris-cg-isub">' + esc(parts.join(' · ')) + '</div>';
        var acts = [actBtn('mzoom', 'search', 'Zoom to', null, 'Fit the selection in the view')];
        if (p.nodes.length) {
            var allPinned = p.nodes.every(function (x) { return !!S.view.pinned[x]; });
            acts.push(actBtn('mpin', 'pin', allPinned ? 'Unpin' : 'Pin', null, allPinned ? 'Unpin them all' : 'Pin them where they are'));
        }
        if (p.objs.length) { acts.push(actBtn('mhide', 'x', 'Hide', null, 'Take the selected assets and IOCs off the canvas')); }
        acts.push(actBtn('selclear', 'refresh', 'Clear', null, 'Clear the selection'));
        h += '<div class="iris-cg-agrid">' + acts.join('') + '</div>';
        if (S.payload.can_edit && (p.objs.length || p.stored.length)) {
            h += '<div class="iris-cg-sec">Act on them</div><div class="iris-cg-mlist">';
            if (p.objs.length) {
                h += '<button type="button" class="btn btn-sm btn-outline-secondary" data-cg="mtask">Create a task about ' + esc(plural(p.objs.length, 'object')) + '</button>';
                h += '<button type="button" class="btn btn-sm btn-outline-secondary" data-cg="mtag">Add a tag to ' + esc(plural(p.objs.length, 'object')) + '</button>';
            }
            if (p.assets.length) { h += '<button type="button" class="btn btn-sm btn-outline-secondary" data-cg="mflag">Flag ' + esc(plural(p.assets.length, 'asset')) + '</button>'; }
            if (p.stored.length) { h += '<button type="button" class="btn btn-sm btn-outline-danger" data-cg="mdelrels">Delete ' + esc(plural(p.stored.length, 'stored relation')) + '</button>'; }
            h += '</div>';
        }
        var evs = [];
        p.objs.forEach(function (x) { evs = evs.concat(S.byId[x].event_ids || []); });
        p.rels.forEach(function (r) { evs = evs.concat(r.event_ids || []); });
        evs = byTime(evs);
        var cap = (S.payload.limits && S.payload.limits.relation_events) || 100;
        h += eventsHtml(evs.slice(0, cap), evs.length, 'None of them is on a timeline event included in the graph.');
        h += '<div class="iris-cg-sec">Selected</div><ul class="iris-cg-sellist">' + S.selection.map(function (x) {
            var o = S.byId[x] || S.layerNodes[x], e = o ? null : edgeById(x);
            var icon = o ? (o.kind === 'asset' ? assetIcon(o.type) : o.kind === 'ioc' ? iocIcon(o.type) : (LAYER_ICON[o.kind] || 'info')) : 'link';
            var label = o ? o.label : e && e.kind === 'rel' ? (e.count > 1 ? e.count + ' relations' : relLabel(e.rels[0])) : 'Link';
            var sub = o ? kindLabel(o) + (o.type ? ' · ' + o.type : '') : e ? endLabel(e.source) + ' — ' + endLabel(e.target) : '';
            return '<li><button type="button" class="iris-cg-selrow" data-cg="selonly" data-sel="' + esc(x) + '" title="Select only this one">' + svg(icon, 14) +
                '<span><b>' + esc(label) + '</b><small>' + esc(sub) + '</small></span></button>' +
                '<button type="button" class="iris-cg-x" data-cg="seldrop" data-sel="' + esc(x) + '" aria-label="Take it out of the selection">' + svg('x', 12) + '</button></li>';
        }).join('') + '</ul>';
        return h;
    }
    function selectionCollection() {
        var eles = S.cy.collection();
        S.selection.forEach(function (x) { eles = eles.union(S.cy.getElementById(x)); });
        return eles;
    }
    function hideObjects(ids) {
        var v = S.view;
        ids.forEach(function (nid) {
            if (v.removed.indexOf(nid) < 0) { v.removed.push(nid); }
            var i = v.added.indexOf(nid);
            if (i >= 0) { v.added.splice(i, 1); }
        });
        saveView();
        draw(false);
    }
    function pinNodes(ids) {
        if (!S.cy) { return; }
        var all = ids.every(function (x) { return !!S.view.pinned[x]; });
        ids.forEach(function (x) {
            if (all) { delete S.view.pinned[x]; } else if (S.cy.getElementById(x).length) { S.view.pinned[x] = S.cy.getElementById(x).position(); }
        });
        saveView();
        draw(false);
    }

    function relById(rid) {
        var rows = (S.payload && S.payload.relations) || [];
        for (var i = 0; i < rows.length; i++) { if (rows[i].id === rid) { return rows[i]; } }
        return null;
    }

    /* ------------------------------------------------------------ paths */
    function pathsHtml() {
        return '<div class="iris-cg-sec">' + svg('route', 13) + ' Path finder ' + IrisHelp.icon('graph.paths') + '</div>' +
            '<label class="iris-cg-lbl" for="iris-cg-pfrom">From</label><select id="iris-cg-pfrom" class="form-select form-select-sm"></select>' +
            '<div class="text-center"><button type="button" class="btn btn-xs btn-link" data-cg="pswap" aria-label="Swap the two">' + svg('swap', 13) + '</button></div>' +
            '<label class="iris-cg-lbl" for="iris-cg-pto">To</label><select id="iris-cg-pto" class="form-select form-select-sm"></select>' +
            '<div class="d-flex align-items-center mt-2" style="gap:10px;"><label class="iris-cg-check"><input type="checkbox" id="iris-cg-pdir"> Follow directions</label>' +
            '<label class="iris-cg-lbl mb-0 ms-auto" for="iris-cg-phops">Max hops</label><input id="iris-cg-phops" type="number" min="1" max="12" value="8" class="form-control form-control-sm" style="width:64px;"></div>' +
            '<button type="button" class="btn btn-primary btn-sm w-100 mt-2" data-cg="pfind">Find paths</button>' +
            '<div id="iris-cg-presults" class="mt-2" role="status"></div>';
    }
    function fillPathSelects() {
        var opts = Object.keys(S.on).filter(function (k) { return !S.hidden[k]; }).map(function (k) { return S.byId[k]; })
            .sort(function (a, b) { return a.label < b.label ? -1 : 1; });
        var html = '<option value="">Choose…</option>' + opts.map(function (o) {
            return '<option value="' + esc(o.id) + '">' + esc(o.label) + ' (' + esc(kindLabel(o)) + ')</option>';
        }).join('');
        ['iris-cg-pfrom', 'iris-cg-pto'].forEach(function (x) { var el = document.getElementById(x); if (el) { el.innerHTML = html; } });
        if (S.selected && S.byId[S.selected]) { document.getElementById('iris-cg-pfrom').value = S.selected; }
    }
    function findPaths() {
        var from = C.nodeId(document.getElementById('iris-cg-pfrom').value);
        var to = C.nodeId(document.getElementById('iris-cg-pto').value);
        var out = document.getElementById('iris-cg-presults');
        if (!from || !to || from === to) { out.textContent = 'Choose two different objects.'; return; }
        var edges = S.edges.filter(function (e) { return e.kind === 'rel'; }).map(function (e) {
            return {id: e.id, source: e.source, target: e.target, directed: e.directed};
        });
        var paths = C.findPaths(edges, from, to, {directed: document.getElementById('iris-cg-pdir').checked,
            maxHops: document.getElementById('iris-cg-phops').value, limit: 20});
        S.paths = paths;
        if (!paths.length) { out.textContent = 'No path within that many hops.'; highlightPath(null); return; }
        out.innerHTML = '<div class="iris-cg-muted">' + paths.length + ' path' + (paths.length === 1 ? '' : 's') + ', shortest first</div>' +
            paths.map(function (p, i) {
                return '<button type="button" class="iris-cg-path" data-cg="path" data-i="' + i + '">' +
                    '<b>' + (p.edges.length) + ' hop' + (p.edges.length === 1 ? '' : 's') + '</b> ' +
                    p.nodes.map(function (x) { return esc(endLabel(x)); }).join(' → ') + '</button>';
            }).join('');
        highlightPath(0);
    }
    function highlightPath(i) {
        if (!S.cy) { return; }
        S.cy.elements().removeClass('cg-path');
        var p = (S.paths || [])[i];
        if (!p) { return; }
        p.nodes.concat(p.edges).forEach(function (x) { S.cy.getElementById(x).addClass('cg-path'); });
        S.cy.animate({fit: {eles: S.cy.elements('.cg-path'), padding: 80}, duration: 250});
    }

    /* ------------------------------------------------------------ off canvas */
    function drawOffCanvas() {
        var el = document.getElementById('iris-cg-off');
        if (!el) { return; }
        if (el.hidden === S.offOpen) { el.hidden = !S.offOpen; resizeSoon(); }
        var btn = document.querySelector('[data-cg="offtoggle"]');
        if (btn) { btn.setAttribute('aria-pressed', String(!!S.offOpen)); }
        if (!S.offOpen) { return; }
        var f = (document.getElementById('iris-cg-off-filter') || {}).value || '';
        var tab = S.offTab || 'all';
        var q = C.parseQuery(f);
        var rows = S.payload.objects.filter(function (o) {
            return !S.on[o.id] && (tab === 'all' || o.kind === tab) && C.matches(o, q);
        }).sort(function (a, b) { return a.kind === b.kind ? (a.label < b.label ? -1 : 1) : (a.kind < b.kind ? -1 : 1); });
        var list = document.getElementById('iris-cg-off-list');
        document.querySelectorAll('[data-cg="offtab"]').forEach(function (b) {
            b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab));
        });
        var addAll = document.getElementById('iris-cg-off-addall');
        if (addAll) {
            addAll.hidden = !rows.length;
            addAll.textContent = 'Add the ' + rows.length + ' listed to the canvas';
        }
        list.innerHTML = rows.length ? rows.slice(0, 500).map(function (o) {
            return '<li><button type="button" data-cg="offadd" data-node="' + esc(o.id) + '">' +
                svg(o.kind === 'asset' ? assetIcon(o.type) : iocIcon(o.type), 14) +
                '<span><b>' + esc(o.label) + '</b><small>' + esc(o.type || kindLabel(o)) + '</small></span></button></li>';
        }).join('') + (rows.length > 500 ? '<li class="iris-cg-muted p-2">' + (rows.length - 500) + ' more: narrow the filter.</li>' : '') :
            '<li class="iris-cg-muted p-2">' + (S.payload.objects.length ? 'Every object is on the canvas.' : 'No asset or IOC in this case.') + '</li>';
    }

    function addToCanvas(ids) {
        ids.forEach(function (nid) {
            if (S.view.added.indexOf(nid) < 0) { S.view.added.push(nid); }
            var i = S.view.removed.indexOf(nid);
            if (i >= 0) { S.view.removed.splice(i, 1); }
        });
        saveView();
        draw(false);
    }

    /* ------------------------------------------------------------ legend */
    function drawLegend() {
        var el = document.getElementById('iris-cg-legend');
        if (!el) { return; }
        el.hidden = !S.legendOpen;
        var btn = document.querySelector('[data-cg="legendtoggle"]');
        if (btn) { btn.setAttribute('aria-pressed', String(!!S.legendOpen)); }
        if (!S.legendOpen) { return; }
        function line(style, color, label, extra) {
            return '<div class="iris-cg-lrow"><svg width="34" height="10" aria-hidden="true"><line x1="1" y1="5" x2="' + (extra ? 26 : 33) + '" y2="5" stroke="' + color + '" stroke-width="' + (style === 'thick' ? 4 : 2) + '"' +
                (style === 'dashed' ? ' stroke-dasharray="5 3"' : style === 'dotted' ? ' stroke-dasharray="1.5 2.5"' : '') + '/>' +
                (extra ? '<path d="M26 1 L33 5 L26 9 Z" fill="' + color + '"/>' : '') + '</svg>' + esc(label) + '</div>';
        }
        var used = {};
        S.edges.forEach(function (e) { e.rels.forEach(function (r) { used[r.type] = true; }); });
        var types = S.typeList.filter(function (t) { return used[t.name]; });
        el.innerHTML = '<div class="iris-cg-lhead">Legend <button type="button" class="iris-cg-x" data-cg="legendtoggle" aria-label="Close the legend">' + svg('x', 13) + '</button></div>' +
            '<div class="iris-cg-sec">Objects</div><div class="iris-cg-lrow">' + svg('monitor', 13) + ' Asset</div><div class="iris-cg-lrow">' + svg('link', 13) + ' IOC</div>' +
            '<div class="iris-cg-sec">Relations ' + IrisHelp.icon('graph.relations') + '</div>' +
            line('solid', '#cbd5e1', 'Stored (analyst, module, import): the type\'s line') +
            line('dashed', '#94a3b8', 'Seen together (from the timeline)') +
            line('dotted', PENDING, 'To review (a suggestion)') +
            line('thick', '#94a3b8', 'Thicker = more events') +
            '<div class="iris-cg-lrow"><span class="iris-cg-x3">×3</span> Parallel relations bundled</div>' +
            types.map(function (t) { return line(t.line_style, hex(t.color), t.label + (t.directed ? ' →' : ''), t.directed); }).join('') +
            '<div class="iris-cg-sec">Overlays</div>' +
            '<div class="iris-cg-lrow"><span class="iris-cg-dot" style="border-color:#ef4444;"></span> Compromised asset (ring)</div>' +
            '<div class="iris-cg-lrow"><span class="iris-cg-dot" style="background:#f97316;border-color:#f97316;width:8px;height:8px;"></span> Asset flags (top right)</div>' +
            '<div class="iris-cg-lrow"><span class="iris-cg-dot" style="border-color:#f59e0b;border-width:3px;"></span> Criticality (outer ring, from the registry)</div>' +
            '<div class="iris-cg-lrow"><span class="iris-cg-badge">2</span> Seen in other cases</div>' +
            '<div class="iris-cg-lrow"><span class="iris-cg-dot" style="border-style:dashed;"></span> Pinned</div>';
    }

    /* ------------------------------------------------------------ minimap */
    function minimap() {
        var cv = document.getElementById('iris-cg-minimap');
        if (!cv) { return; }
        cv.hidden = !S.view.minimap || !S.cy || !S.cy.nodes().length;
        if (cv.hidden) { return; }
        var ctx = cv.getContext('2d');
        var bb = S.cy.elements().boundingBox();
        var W = cv.width, H = cv.height;
        var sc = Math.min((W - 12) / Math.max(bb.w, 1), (H - 12) / Math.max(bb.h, 1));
        S.mini = {bb: bb, sc: sc, ox: (W - bb.w * sc) / 2, oy: (H - bb.h * sc) / 2};
        ctx.clearRect(0, 0, W, H);
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.lineWidth = 1;
        S.cy.edges().forEach(function (e) {
            var a = mp(e.source().position()), b = mp(e.target().position());
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        });
        S.cy.nodes().forEach(function (n) {
            if (n.data('isGroup')) { return; }
            var d = S.byId[n.id()], p = mp(n.position());
            ctx.fillStyle = d ? (d.kind === 'asset' ? (COMPROMISE[d.compromise] || '#14b8a6') : '#3b82f6') : '#94a3b8';
            ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2); ctx.fill();
        });
        minimapViewport();
    }
    function mp(pos) {
        var m = S.mini;
        return {x: m.ox + (pos.x - m.bb.x1) * m.sc, y: m.oy + (pos.y - m.bb.y1) * m.sc};
    }
    function minimapViewport() {
        var vp = document.getElementById('iris-cg-minivp');
        if (!vp || !S.mini || !S.cy) { return; }
        var ext = S.cy.extent();
        var a = mp({x: ext.x1, y: ext.y1}), b = mp({x: ext.x2, y: ext.y2});
        vp.style.left = Math.max(0, a.x) + 'px';
        vp.style.top = Math.max(0, a.y) + 'px';
        vp.style.width = Math.max(4, Math.min(b.x, 220) - Math.max(0, a.x)) + 'px';
        vp.style.height = Math.max(4, Math.min(b.y, 140) - Math.max(0, a.y)) + 'px';
        vp.hidden = document.getElementById('iris-cg-minimap').hidden;
    }
    function minimapPan(ev) {
        if (!S.mini || !S.cy) { return; }
        var r = ev.currentTarget.getBoundingClientRect();
        var mx = (ev.clientX - r.left) * (ev.currentTarget.width / r.width), my = (ev.clientY - r.top) * (ev.currentTarget.height / r.height);
        var m = S.mini;
        var x = m.bb.x1 + (mx - m.ox) / m.sc, y = m.bb.y1 + (my - m.oy) / m.sc;
        var z = S.cy.zoom();
        S.cy.pan({x: S.cy.width() / 2 - x * z, y: S.cy.height() / 2 - y * z});
    }

    /* ------------------------------------------------------------ menus */
    function menuItems(which) {
        var v = S.view, h = '';
        function item(attr, checked, label, extra) {
            return '<button type="button" class="dropdown-item iris-cg-mi" role="menuitemcheckbox" aria-checked="' + !!checked + '" ' + attr + '>' +
                '<span class="iris-cg-check-mark">' + (checked ? '✓' : '') + '</span>' + esc(label) + (extra || '') + '</button>';
        }
        if (which === 'data') {
            h += '<div class="dropdown-header">Always shown: assets and IOCs ' + IrisHelp.icon('graph.data') + '</div>';
            LAYERS.forEach(function (l) {
                var un = S.payload && S.payload.layers && S.payload.layers[l[0]] && S.payload.layers[l[0]].unavailable;
                h += item('data-cg="layer" data-layer="' + l[0] + '"', v.layers[l[0]], l[1], un ? ' <small class="iris-cg-muted">(' + esc(un) + ')</small>' : '');
            });
        } else if (which === 'layout') {
            LAYOUTS.forEach(function (l) { h += item('data-cg="layout" data-layout="' + l[0] + '"', !v.groupBy && v.layout === l[0], l[1]); });
            h += '<div class="dropdown-header">Grouped by</div>';
            GROUPS.forEach(function (g) { h += item('data-cg="group" data-group="' + g[0] + '"', v.groupBy === g[0], g[1]); });
            h += '<div class="dropdown-divider"></div><button type="button" class="dropdown-item" data-cg="relayout">' + svg('refresh', 12) + ' Re-run the layout</button>';
        } else if (which === 'view') {
            h += '<div class="dropdown-header">Overlays</div>';
            OVERLAYS.forEach(function (o) { h += item('data-cg="overlay" data-overlay="' + o[0] + '"', v.overlays[o[0]], o[1]); });
            h += '<div class="dropdown-header">Relations</div>';
            h += item('data-cg="toggle" data-key="bundle"', v.bundle, 'Bundle parallel relations');
            h += item('data-cg="toggle" data-key="showPending"', v.showPending, 'Show the ones to review');
            h += item('data-cg="toggle" data-key="showRejected"', v.showRejected, 'Show rejected');
            h += '<div class="dropdown-header">Objects</div>';
            h += item('data-cg="toggle" data-key="showIsolated"', v.showIsolated, 'Show assets / IOCs without relations');
            h += '<div class="iris-cg-mi-row"><label for="iris-cg-fold">Fold IOC fan-outs above</label><input id="iris-cg-fold" type="number" min="0" max="999" value="' + Number(v.foldAbove) + '" class="form-control form-control-sm"></div>';
            h += '<div class="dropdown-divider"></div>' + item('data-cg="toggle" data-key="minimap"', v.minimap, 'Minimap');
            h += '<button type="button" class="dropdown-item" data-cg="resetview">' + svg('refresh', 12) + ' Reset the view</button>';
        } else if (which === 'add') {
            h += '<button type="button" class="dropdown-item" data-cg="addexisting">Existing asset / IOC…</button>';
            if (S.payload && S.payload.can_edit) {
                h += '<button type="button" class="dropdown-item" data-cg="newasset">New asset…</button>';
                h += '<button type="button" class="dropdown-item" data-cg="newioc">New IOC…</button>';
                h += '<div class="dropdown-divider"></div><button type="button" class="dropdown-item" data-cg="addrel">Relation…</button>';
            }
        } else if (which === 'export') {
            h += '<button type="button" class="dropdown-item" data-cg="export" data-fmt="png">Image (PNG)</button>';
            h += '<button type="button" class="dropdown-item" data-cg="export" data-fmt="json">Graph as shown (JSON)</button>';
            h += '<button type="button" class="dropdown-item" data-cg="export" data-fmt="csv">Relations (CSV)</button>';
            h += '<div class="d-flex align-items-center"><button type="button" class="dropdown-item" data-cg="export" data-fmt="stix">STIX 2.1 bundle</button>' +
                IrisHelp.icon('graph.stix') + '<span class="me-2"></span></div>';
        }
        return h;
    }
    function openMenu(which, btn) {
        var m = document.getElementById('iris-cg-menu');
        if (S.menu === which && !m.hidden) { closeMenu(); return; }
        S.menu = which;
        m.innerHTML = menuItems(which);
        m.hidden = false;
        var r = btn.getBoundingClientRect(), box = document.getElementById('iris-cg-root').getBoundingClientRect();
        m.style.left = Math.max(0, Math.min(r.left - box.left, box.width - 300)) + 'px';
        m.style.top = (r.bottom - box.top + 4) + 'px';
        document.querySelectorAll('[data-cg-menu]').forEach(function (b) { b.setAttribute('aria-expanded', String(b === btn)); });
        var first = m.querySelector('button, input');
        if (first) { first.focus(); }
    }
    function closeMenu() {
        var m = document.getElementById('iris-cg-menu');
        if (m) { m.hidden = true; }
        S.menu = null;
        document.querySelectorAll('[data-cg-menu]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    }
    function refreshMenu() {
        var m = document.getElementById('iris-cg-menu');
        if (S.menu && m && !m.hidden) { m.innerHTML = menuItems(S.menu); }
    }

    function contextMenu(nid, oe) {
        var n = S.byId[nid];
        if (!n || !oe) { return; }
        if (S.selection.indexOf(nid) < 0) { select(nid); }   // a right-click inside a selection keeps it
        var m = document.getElementById('iris-cg-menu');
        S.menu = 'context';
        var h = '<div class="dropdown-header">' + esc(n.label) + '</div>';
        var node = ' data-node="' + esc(nid) + '"';
        h += '<button type="button" class="dropdown-item" data-cg="focus"' + node + '>Focus on it</button>';
        h += '<button type="button" class="dropdown-item" data-cg="expand"' + node + '>Expand</button>';
        h += '<button type="button" class="dropdown-item" data-cg="pathsfrom"' + node + '>Paths from here…</button>';
        if (S.payload.can_edit) {
            h += '<div class="dropdown-divider"></div>';
            h += '<button type="button" class="dropdown-item" data-cg="draw"' + node + '>Connect: draw a relation from here</button>';
            h += '<button type="button" class="dropdown-item" data-cg="addrel"' + node + '>Add relation…</button>';
            if (n.kind === 'asset') { h += '<button type="button" class="dropdown-item" data-cg="paste"' + node + '>Paste indicators linked to it…</button>'; }
        }
        h += '<div class="dropdown-divider"></div>';
        h += '<button type="button" class="dropdown-item" data-cg="pin"' + node + '>' + (S.view.pinned[nid] ? 'Unpin' : 'Pin here') + '</button>';
        h += '<button type="button" class="dropdown-item" data-cg="remove"' + node + '>Hide from the canvas</button>';
        var href = pageOf(n);
        if (href) { h += '<a class="dropdown-item" href="' + esc(href) + '">Open its page</a>'; }
        m.innerHTML = h;
        m.hidden = false;
        var box = document.getElementById('iris-cg-root').getBoundingClientRect();
        m.style.left = Math.min(oe.clientX - box.left, box.width - 260) + 'px';
        m.style.top = (oe.clientY - box.top) + 'px';
    }

    /* ------------------------------------------------------------ drawing a relation */
    function startDraw(nid) {
        if (!S.byId[nid] || !S.payload.can_edit) { return; }
        S.drawFrom = nid;
        if (S.cy) { S.cy.getElementById(nid).addClass('cg-drawfrom'); }
        var b = document.getElementById('iris-cg-drawbar');
        if (b) {
            b.hidden = false;
            b.querySelector('span').textContent = 'Click the object the relation goes to, from ' + endLabel(nid) + ' (Esc to cancel).';
        }
    }
    function cancelDraw() {
        if (S.cy && S.drawFrom) { S.cy.getElementById(S.drawFrom).removeClass('cg-drawfrom'); }
        S.drawFrom = null;
        var b = document.getElementById('iris-cg-drawbar');
        if (b) { b.hidden = true; }
    }

    /* ------------------------------------------------------------ dialogs */
    /* Bootstrap ignores hide() while a dialog is still opening (lesson 285): a fast submit closes it once it is open. */
    function openModal(el) {
        if (el.classList.contains('show')) { el._irisOpen = true; return; }   // already open: nothing to wait for
        el._irisOpen = false;
        el.addEventListener('shown.bs.modal', function () {
            el._irisOpen = true;
            if (el._irisClose) { el._irisClose = false; window.bootstrap.Modal.getOrCreateInstance(el).hide(); }
        }, {once: true});
        window.bootstrap.Modal.getOrCreateInstance(el).show();
    }
    function closeModal(el) {
        if (el._irisOpen === false) { el._irisClose = true; return; }
        window.bootstrap.Modal.getOrCreateInstance(el).hide();
    }
    function modal(title, body, okLabel, onOk, wide) {
        var el = document.getElementById('iris-cg-modal');
        el.querySelector('.modal-title').textContent = title;
        el.querySelector('.modal-dialog').classList.toggle('modal-lg', !!wide);
        step(el, body, okLabel, onOk);
        openModal(el);
        return el;
    }
    /* The dialog's body, OK label and OK action (a dialog in several steps calls it again for the next one). */
    function step(el, body, okLabel, onOk) {
        el.querySelector('.modal-body').innerHTML = body + '<div class="iris-cg-merr text-danger small mt-2" role="alert"></div>';
        var ok = el.querySelector('[data-cg="mok"]');
        ok.textContent = okLabel;
        ok.disabled = false;
        S.onOk = function () {
            ok.disabled = true;
            Promise.resolve(onOk(el)).then(function (done) {
                ok.disabled = false;
                if (done) { closeModal(el); }
            }, function () { ok.disabled = false; });
        };
    }
    function modalError(el, msg) { el.querySelector('.iris-cg-merr').textContent = msg || ''; }

    function objectOptions(selected) {
        var groups = [['asset', 'Assets'], ['ioc', 'IOCs']];
        return '<option value="">Choose…</option>' + groups.map(function (g) {
            var rows = S.payload.objects.filter(function (o) { return o.kind === g[0]; })
                .sort(function (a, b) { return a.label < b.label ? -1 : 1; });
            if (!rows.length) { return ''; }
            return '<optgroup label="' + g[1] + '">' + rows.map(function (o) {
                return '<option value="' + esc(o.id) + '"' + (o.id === selected ? ' selected' : '') + '>' + esc(o.label) +
                    (o.type ? ' (' + esc(o.type) + ')' : '') + '</option>';
            }).join('') + '</optgroup>';
        }).join('');
    }
    /* The types one can draw; `keepCurrent` also lists the selected one when it is drawn from the timeline (a
     * materialised Seen together keeps its type on Save unless another is chosen). */
    function typeOptions(selected, keepCurrent) {
        return S.typeList.filter(function (t) { return !t.derived || (keepCurrent && t.name === selected); }).map(function (t) {
            return '<option value="' + esc(t.name) + '"' + (t.name === selected ? ' selected' : '') + '>' + esc(t.label) +
                (t.directed ? ' →' : '') + '</option>';
        }).join('');
    }

    function relationDialog(o) {
        o = o || {};
        var body = '<label class="iris-cg-lbl" for="iris-cg-rsrc">From</label><select id="iris-cg-rsrc" class="form-select form-select-sm">' + objectOptions(o.source) + '</select>' +
            '<div class="text-center"><button type="button" class="btn btn-xs btn-link" data-cg="rswap" aria-label="Swap the two">' + svg('swap', 13) + '</button></div>' +
            '<div class="d-flex align-items-center" style="gap:4px;"><label class="iris-cg-lbl" for="iris-cg-rtype">Relation</label>' + IrisHelp.icon('graph.relation_types') + '</div><select id="iris-cg-rtype" class="form-select form-select-sm">' + typeOptions(o.type || 'related_to') + '</select>' +
            '<div class="iris-cg-muted small" id="iris-cg-rtypedesc"></div>' +
            '<label class="iris-cg-lbl mt-2" for="iris-cg-rdst">To</label><select id="iris-cg-rdst" class="form-select form-select-sm">' + objectOptions(o.target) + '</select>' +
            '<label class="iris-cg-lbl mt-2" for="iris-cg-rnote">Note</label><textarea id="iris-cg-rnote" class="form-control form-control-sm" rows="2" maxlength="4000" placeholder="Why the two are related (optional)"></textarea>' +
            pickerHtml();
        pickerStart([], null);
        var el = modal('Add a relation', body, 'Add', function (m) {
            var s = C.nodeId(m.querySelector('#iris-cg-rsrc').value), t = C.nodeId(m.querySelector('#iris-cg-rdst').value);
            if (!s || !t) { modalError(m, 'Choose both objects.'); return false; }
            if (s === t) { modalError(m, 'A relation joins two different objects.'); return false; }
            var events = pickedEvents(m);
            if (!events) { return false; }
            var ps = s.split(':'), pt = t.split(':');
            return api(base() + '/relations', 'POST', {
                type: m.querySelector('#iris-cg-rtype').value,
                source: {kind: ps[0], id: parseInt(ps[1], 10)}, target: {kind: pt[0], id: parseInt(pt[1], 10)},
                note: m.querySelector('#iris-cg-rnote').value, events: events
            }).then(function (res) {
                if (!res.ok) { modalError(m, errText(res)); return false; }
                toast('success', 'Relation added.');
                reload().then(function () { select(s); });
                return true;
            });
        }, true);
        describeType(el);
        drawPicker(el);
    }

    /* ------------------------------------------------------------ the supporting events picker (Add / Edit relation):
     * the events of the two ends (from the graph), the ones the relation has, and any found by a search of the case
     * timeline (GET .../graph/events?q=) */
    function pickerHtml() {
        return '<div class="d-flex align-items-center mt-3" style="gap:4px;"><span class="iris-cg-lbl mb-0">Supporting events</span>' +
            IrisHelp.icon('graph.events') + '<span id="iris-cg-evcount" class="iris-cg-muted small ms-auto" role="status"></span></div>' +
            '<div id="iris-cg-evpick" class="iris-cg-evpick" role="group" aria-label="Supporting events"></div>' +
            '<div class="input-group input-group-sm mt-1"><input id="iris-cg-evq" type="search" class="form-control" maxlength="200" ' +
            'autocomplete="off" placeholder="Find another event: words of its title, or #id" aria-label="Find another event of the timeline">' +
            '<button type="button" class="btn btn-outline-secondary" data-cg="evsearch">Find</button></div>' +
            '<div id="iris-cg-evfound" class="iris-cg-evpick mt-1" role="group" aria-label="Events found" hidden></div>';
    }
    function pickerStart(checked, ends) {
        S.pick = {checked: {}, extra: {}, ends: ends || null};
        (checked || []).forEach(function (e) { var x = id(e); if (x) { S.pick.checked[x] = true; } });
    }
    function pickerEnds(m) {
        var s = m.querySelector('#iris-cg-rsrc'), t = m.querySelector('#iris-cg-rdst');
        var ends = s && t ? [C.nodeId(s.value), C.nodeId(t.value)] : (S.pick.ends || []);
        return ends.filter(Boolean);
    }
    function evRow(e, on) {
        var ev = eventOf(e);
        return '<label class="iris-cg-evrow"><input type="checkbox" data-ev="' + id(e) + '"' + (on ? ' checked' : '') + '>' +
            '<span class="iris-cg-evdate">' + esc(utc(ev.date) || 'No date') + '</span><span class="iris-cg-evtitle">' +
            esc(ev.title || 'Event #' + e) + '</span></label>';
    }
    function drawPicker(m) {
        var box = m.querySelector('#iris-cg-evpick');
        if (!box || !S.pick) { return; }
        var ids = Object.keys(S.pick.checked);
        pickerEnds(m).forEach(function (nid) { ids = ids.concat((S.byId[nid] || {}).event_ids || []); });
        var list = byTime(ids);
        box.innerHTML = list.length ? list.map(function (e) { return evRow(e, !!S.pick.checked[String(e)]); }).join('') :
            '<div class="iris-cg-muted small p-1">' + (pickerEnds(m).length === 2 ? 'Neither object is on a timeline event included in the graph: find one below.' :
                'Choose the two objects: the events they are on are listed here.') + '</div>';
        pickerCount(m);
    }
    function pickerCount(m) {
        var n = Object.keys(S.pick.checked).length;
        var out = m.querySelector('#iris-cg-evcount');
        if (out) { out.textContent = n ? n + ' chosen' : 'None chosen'; }
    }
    /* A box ticked or unticked: in the found list, the event joins the list above; both lists show the same state. */
    function pickerToggle(m, box) {
        var x = id(box.getAttribute('data-ev'));
        if (!x || !S.pick) { return; }
        if (box.checked) { S.pick.checked[x] = true; } else { delete S.pick.checked[x]; }
        if (box.closest('#iris-cg-evfound')) { drawPicker(m); } else { pickerCount(m); }
        m.querySelectorAll('input[data-ev]').forEach(function (cb) {
            if (cb !== box && id(cb.getAttribute('data-ev')) === x) { cb.checked = box.checked; }
        });
    }
    function pickerSearch(m) {
        var q = ((m.querySelector('#iris-cg-evq') || {}).value || '').trim();
        var out = m.querySelector('#iris-cg-evfound');
        if (!out || !S.pick) { return; }
        out.hidden = false;
        out.textContent = 'Searching…';
        api(base() + '/events?q=' + encodeURIComponent(q)).then(function (res) {
            if (!res.ok) { out.textContent = errText(res); return; }
            var rows = (res.j && res.j.events) || [];
            rows.forEach(function (ev) { var x = id(ev.id); if (x) { S.pick.extra[x] = ev; } });
            out.innerHTML = rows.length ? '<div class="iris-cg-muted small px-1">' + (res.j.truncated ? 'The newest ' + rows.length +
                ' that match (narrow the search for others):' : plural(rows.length, 'event') + ' found:') + '</div>' +
                rows.map(function (ev) { return evRow(ev.id, !!S.pick.checked[id(ev.id)]); }).join('') :
                '<div class="iris-cg-muted small p-1">No event of this case matches.</div>';
        });
    }
    /* The ticked events as ids, or null (with the dialog's error) over the server's limit. */
    function pickedEvents(m) {
        var ids = Object.keys(S.pick ? S.pick.checked : {}).map(id).filter(Boolean).map(Number);
        var max = (S.payload.limits && S.payload.limits.relation_events) || 100;
        if (ids.length > max) { modalError(m, 'At most ' + max + ' supporting events.'); return null; }
        return byTime(ids);
    }
    function describeType(el) {
        var sel = el.querySelector('#iris-cg-rtype');
        var out = el.querySelector('#iris-cg-rtypedesc');
        if (!sel || !out) { return; }
        var t = typeOf(sel.value);
        out.textContent = t ? (t.description || '') + (t.directed ? ' Directed: from the first object to the second.' : '') : '';
    }

    function editRelationDialog(r) {
        var body = '<div class="iris-cg-isub mb-2">' + esc(endLabel(r.source)) + ' — ' + esc(endLabel(r.target)) + '</div>' +
            '<label class="iris-cg-lbl" for="iris-cg-rtype">Relation</label><select id="iris-cg-rtype" class="form-select form-select-sm">' + typeOptions(r.type, true) + '</select>' +
            '<div class="iris-cg-muted small" id="iris-cg-rtypedesc"></div>' +
            '<label class="iris-cg-lbl mt-2" for="iris-cg-rnote">Note</label><textarea id="iris-cg-rnote" class="form-control form-control-sm" rows="3" maxlength="4000"></textarea>' +
            pickerHtml();
        pickerStart(r.event_ids, [r.source, r.target]);
        var el = modal('Edit the relation', body, 'Save', function (m) {
            var events = pickedEvents(m);
            if (!events) { return false; }
            return api(base() + '/relations/' + id(r.rel_id), 'PUT', {type: m.querySelector('#iris-cg-rtype').value,
                note: m.querySelector('#iris-cg-rnote').value, events: events}).then(function (res) {
                if (!res.ok) { modalError(m, errText(res)); return false; }
                toast('success', 'Relation saved.');
                reload();
                return true;
            });
        }, true);
        el.querySelector('#iris-cg-rnote').value = r.note || '';
        describeType(el);
        drawPicker(el);
    }

    var lookups = {};
    function lookup(url) {
        if (!lookups[url]) {
            lookups[url] = fetch(url, {credentials: 'same-origin', headers: {'Accept': 'application/json'}})
                .then(function (r) { return r.json(); }).then(function (j) { return (j && j.data) || []; },
                    function () { delete lookups[url]; return []; });
        }
        return lookups[url];
    }

    function newAssetDialog() {
        lookup('/manage/asset-type/list').then(function (types) {
            var body = '<label class="iris-cg-lbl" for="iris-cg-aname">Name *</label><input id="iris-cg-aname" class="form-control form-control-sm" maxlength="255">' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-atype">Type *</label><select id="iris-cg-atype" class="form-select form-select-sm">' +
                types.map(function (t) { return '<option value="' + id(t.asset_id) + '">' + esc(t.asset_name) + '</option>'; }).join('') + '</select>' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-acomp">Compromise status</label><select id="iris-cg-acomp" class="form-select form-select-sm">' +
                '<option value="0">To be determined</option><option value="1">Compromised</option><option value="2">Not compromised</option><option value="3">Unknown</option></select>' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-aip">IP</label><input id="iris-cg-aip" class="form-control form-control-sm">' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-adesc">Description</label><textarea id="iris-cg-adesc" class="form-control form-control-sm" rows="2"></textarea>' +
                relateFields();
            modal('New asset', body, 'Create', function (m) {
                var name = m.querySelector('#iris-cg-aname').value.trim();
                if (!name) { modalError(m, 'Give the asset a name.'); return false; }
                return api('/api/v2/cases/' + id(S.cid) + '/assets', 'POST', {asset_name: name,
                    asset_type_id: parseInt(m.querySelector('#iris-cg-atype').value, 10),
                    asset_compromise_status_id: parseInt(m.querySelector('#iris-cg-acomp').value, 10),
                    asset_ip: m.querySelector('#iris-cg-aip').value, asset_description: m.querySelector('#iris-cg-adesc').value
                }).then(function (res) {
                    if (!res.ok) { modalError(m, errText(res)); return false; }
                    return afterCreate(m, 'asset:' + id(res.j.asset_id));
                });
            });
        });
    }

    function newIocDialog() {
        Promise.all([lookup('/manage/ioc-types/list'), lookup('/manage/tlp/list')]).then(function (lists) {
            var types = lists[0], tlps = lists[1];
            var body = '<label class="iris-cg-lbl" for="iris-cg-ival">Value *</label><input id="iris-cg-ival" class="form-control form-control-sm">' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-itype">Type *</label><select id="iris-cg-itype" class="form-select form-select-sm">' +
                types.map(function (t) { return '<option value="' + id(t.type_id) + '">' + esc(t.type_name) + '</option>'; }).join('') + '</select>' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-itlp">TLP</label><select id="iris-cg-itlp" class="form-select form-select-sm">' +
                tlps.map(function (t) { return '<option value="' + id(t.tlp_id) + '"' + (String(t.tlp_name).toLowerCase() === 'amber' ? ' selected' : '') + '>' + esc(t.tlp_name) + '</option>'; }).join('') + '</select>' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-idesc">Description</label><textarea id="iris-cg-idesc" class="form-control form-control-sm" rows="2"></textarea>' +
                relateFields();
            modal('New IOC', body, 'Create', function (m) {
                var value = m.querySelector('#iris-cg-ival').value.trim();
                if (!value) { modalError(m, 'Give the IOC a value.'); return false; }
                return api('/api/v2/cases/' + id(S.cid) + '/iocs', 'POST', {ioc_value: value,
                    ioc_type_id: parseInt(m.querySelector('#iris-cg-itype').value, 10),
                    ioc_tlp_id: parseInt(m.querySelector('#iris-cg-itlp').value, 10),
                    ioc_description: m.querySelector('#iris-cg-idesc').value
                }).then(function (res) {
                    if (!res.ok) { modalError(m, errText(res)); return false; }
                    return afterCreate(m, 'ioc:' + id(res.j.ioc_id));
                });
            });
        });
    }

    function relateFields() {
        var sel = S.selected && S.byId[S.selected] ? S.byId[S.selected] : null;
        if (!sel) { return ''; }
        return '<div class="iris-cg-sec mt-3">Relate it to ' + esc(sel.label) + '</div>' +
            '<select id="iris-cg-ctype" class="form-select form-select-sm"><option value="">No relation</option>' + typeOptions('') + '</select>' +
            '<input type="hidden" id="iris-cg-cto" value="' + esc(sel.id) + '">';
    }

    function afterCreate(m, nid) {
        var newId = C.nodeId(nid);
        var ctype = m.querySelector('#iris-cg-ctype'), cto = m.querySelector('#iris-cg-cto');
        var other = cto ? C.nodeId(cto.value) : null;
        var next = Promise.resolve(true);
        if (newId && ctype && ctype.value && other) {
            var a = newId.split(':'), b = other.split(':');
            next = api(base() + '/relations', 'POST', {type: ctype.value, source: {kind: a[0], id: parseInt(a[1], 10)},
                target: {kind: b[0], id: parseInt(b[1], 10)}}).then(function (res) {
                if (!res.ok) { toast('error', 'Created, but the relation was refused: ' + errText(res)); }
                return true;
            });
        }
        return next.then(function () {
            if (newId) { S.view.added.push(newId); saveView(); }
            toast('success', 'Created.');
            reload().then(function () { if (newId) { select(newId); } });
            return true;
        });
    }

    /* ------------------------------------------------------------ paste indicators linked to an asset: the text, then
     * the indicators found (each checked before anything is added), then what happened */
    function pasteDialog(nid) {
        var asset = S.byId[nid];
        if (!asset || asset.kind !== 'asset' || !S.payload.can_edit) { return; }
        var lim = S.payload.limits || {};
        S.paste = {asset: nid, items: []};
        var body = '<div class="iris-cg-isub mb-2">' + svg(assetIcon(asset.type), 13) + ' ' + esc(asset.label) + '</div>' +
            '<label class="iris-cg-lbl" for="iris-cg-ptext">Text holding indicators</label>' +
            '<textarea id="iris-cg-ptext" class="form-control form-control-sm" rows="9" spellcheck="false" maxlength="' + (parseInt(lim.paste_text, 10) || 200000) + '" ' +
            'placeholder="A report, an e-mail, a log, a list…"></textarea>' +
            '<div class="iris-cg-muted small mt-1">IP addresses, domains, URLs, e-mail addresses and MD5 / SHA-1 / SHA-256 / SHA-512 ' +
            'hashes are found, defanged ones too (hxxp, [.], [at]). Nothing is added before you check the list. ' + IrisHelp.icon('graph.paste') + '</div>';
        modal('Paste indicators linked to it', body, 'Find the indicators', pasteFind, true);
    }
    function pasteFind(m) {
        var text = m.querySelector('#iris-cg-ptext').value;
        if (!text.trim()) { modalError(m, 'Paste some text first.'); return false; }
        return Promise.all([api(base() + '/paste-indicators', 'POST', {asset: S.paste.asset, text: text, dry_run: true}),
            lookup('/manage/ioc-types/list'), lookup('/manage/tlp/list')]).then(function (r) {
            var res = r[0];
            if (!res.ok) { modalError(m, errText(res)); return false; }
            S.paste.items = ((res.j && res.j.items) || []).map(function (it) {
                return {value: String(it.value || ''), type_id: id(it.type_id), existing: id(it.existing_ioc_id), linked: it.linked === true};
            });
            S.paste.found = parseInt(res.j.found, 10) || S.paste.items.length;
            if (!S.paste.items.length) { modalError(m, 'No indicator found in this text.'); return false; }
            pasteReview(m, r[1] || [], r[2] || []);
            return false;
        });
    }
    function pasteReview(m, types, tlps) {
        function typeOpts(sel) {
            return '<option value="">Choose…</option>' + types.map(function (t) {
                var tid = id(t.type_id);
                return '<option value="' + tid + '"' + (tid === sel ? ' selected' : '') + '>' + esc(t.type_name) + '</option>';
            }).join('');
        }
        var rows = S.paste.items.map(function (it, i) {
            var state = it.linked ? 'Linked already' : it.existing ? 'In the case (IOC #' + it.existing + ')' : 'New';
            return '<tr><td><input type="checkbox" data-pi="' + i + '"' + (!it.linked && it.type_id ? ' checked' : '') + ' aria-label="Add ' + esc(it.value) + '"></td>' +
                '<td class="iris-cg-pval">' + esc(it.value) + '</td>' +
                '<td><select class="form-select form-select-sm" data-pt="' + i + '" aria-label="IOC type of ' + esc(it.value) + '">' + typeOpts(it.type_id) + '</select></td>' +
                '<td class="iris-cg-muted small">' + esc(state) + '</td></tr>';
        }).join('');
        var rels = '<option value="related_to" selected>Related to (an IOC-asset link)</option>' + S.typeList.filter(function (t) {
            return !t.derived && t.name !== 'related_to';
        }).map(function (t) { return '<option value="' + esc(t.name) + '">' + esc(t.label) + (t.directed ? ' →' : '') + '</option>'; }).join('');
        var found = S.paste.found > S.paste.items.length ? 'The first ' + S.paste.items.length + ' of ' + S.paste.found + ' found' :
            plural(S.paste.items.length, 'indicator') + ' found';
        var body = '<div class="iris-cg-muted small mb-2">' + esc(found) + ' in the text. Uncheck what should not be added; an IOC already in the case is linked, not created again.</div>' +
            '<div class="iris-cg-ptable-wrap"><table class="iris-cg-ptable"><thead><tr><th><input type="checkbox" id="iris-cg-pall" aria-label="Check them all"></th>' +
            '<th>Indicator</th><th>IOC type</th><th>In the case</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
            '<div class="iris-cg-pgrid mt-2"><div><label class="iris-cg-lbl" for="iris-cg-ptlp">TLP of the new IOCs</label><select id="iris-cg-ptlp" class="form-select form-select-sm">' +
            tlps.map(function (t) { return '<option value="' + id(t.tlp_id) + '"' + (String(t.tlp_name).toLowerCase() === 'amber' ? ' selected' : '') + '>' + esc(t.tlp_name) + '</option>'; }).join('') +
            '</select></div><div><label class="iris-cg-lbl" for="iris-cg-prel">Relation to the asset</label><select id="iris-cg-prel" class="form-select form-select-sm">' + rels + '</select></div>' +
            '<div id="iris-cg-pastedirbox" hidden><label class="iris-cg-lbl" for="iris-cg-pastedir">Direction</label><select id="iris-cg-pastedir" class="form-select form-select-sm">' +
            '<option value="from_asset">The asset → the IOC</option><option value="to_asset">The IOC → the asset</option></select></div></div>';
        step(m, body, 'Add', pasteCommit);
        pasteCount(m);
    }
    function pasteCount(m) {
        var boxes = m.querySelectorAll('input[data-pi]');
        var n = Array.prototype.filter.call(boxes, function (cb) { return cb.checked; }).length;
        var all = m.querySelector('#iris-cg-pall');
        if (all) { all.checked = n === boxes.length; all.indeterminate = n > 0 && n < boxes.length; }
        m.querySelector('[data-cg="mok"]').textContent = 'Add ' + plural(n, 'indicator');
    }
    function pasteDirection(m) {
        var t = typeOf(m.querySelector('#iris-cg-prel').value);
        m.querySelector('#iris-cg-pastedirbox').hidden = !(t && t.directed && t.name !== 'related_to');
    }
    function pasteCommit(m) {
        var items = [], missing = 0;
        m.querySelectorAll('input[data-pi]').forEach(function (cb) {
            if (!cb.checked) { return; }
            var i = parseInt(cb.getAttribute('data-pi'), 10);
            var it = i >= 0 ? S.paste.items[i] : null;
            if (!it) { return; }
            var sel = m.querySelector('select[data-pt="' + i + '"]');
            var tid = sel ? id(sel.value) : null;
            if (!tid) { missing += 1; return; }
            items.push({value: it.value, type_id: parseInt(tid, 10)});
        });
        if (missing) { modalError(m, plural(missing, 'checked indicator has', 'checked indicators have') + ' no IOC type: choose one or uncheck them.'); return false; }
        if (!items.length) { modalError(m, 'Check the indicators to add.'); return false; }
        var rname = m.querySelector('#iris-cg-prel').value;
        var t = rname === 'related_to' ? null : typeOf(rname);
        if (rname !== 'related_to' && !t) { modalError(m, 'Choose the relation.'); return false; }
        var body = {asset: S.paste.asset, items: items, tlp_id: parseInt(id(m.querySelector('#iris-cg-ptlp').value), 10),
            relation_type: t ? t.name : 'related_to'};
        if (t && t.directed) { body.direction = m.querySelector('#iris-cg-pastedir').value === 'to_asset' ? 'to_asset' : 'from_asset'; }
        return api(base() + '/paste-indicators', 'POST', body).then(function (res) {
            if (!res.ok) { modalError(m, errText(res)); return false; }
            pasteResults(m, res.j || {});
            reload();
            return false;
        });
    }
    function pasteResults(m, j) {
        var results = j.results || [];
        var exists = results.filter(function (r) { return r.link === 'exists'; }).length;
        var lines = [plural(parseInt(j.created, 10) || 0, 'IOC') + ' created', (parseInt(j.linked, 10) || 0) + ' newly related to the asset'];
        if (exists) { lines.push(exists + ' related to it already'); }
        if (j.failed) { lines.push(j.failed + ' refused'); }
        var fails = results.filter(function (r) { return r.error; }).map(function (r) {
            return '<li><b>' + esc(r.value) + '</b>: ' + esc(r.error) + '</li>';
        }).join('');
        step(m, '<div class="iris-cg-presult" role="status">' + esc(lines.join(', ')) + '.</div>' +
            (fails ? '<div class="iris-cg-sec">Refused</div><ul class="iris-cg-pfail">' + fails + '</ul>' : ''), 'Done', function () { return true; });
    }

    /* ------------------------------------------------------------ acting on the selection */
    function taskDialog(objIds) {
        Promise.all([lookup('/manage/task-status/list'), lookup('/case/users/list?cid=' + id(S.cid))]).then(function (lists) {
            var statuses = lists[0] || [];
            var users = (lists[1] || []).filter(function (u) {
                return u.user_active !== false && ((parseInt(u.user_access_level, 10) || 0) & 4);
            }).sort(function (a, b) { return String(a.user_name).toLowerCase() < String(b.user_name).toLowerCase() ? -1 : 1; });
            var todo = statuses.filter(function (s) { return /^to ?do$/i.test(String(s.status_name || '').trim()); })[0] || statuses[0] || {};
            var objs = objIds.map(function (x) { return S.byId[x]; }).filter(Boolean);
            var title = objs.length === 1 ? 'Investigate ' + objs[0].label : 'Investigate ' + objs.length + ' objects from the case graph';
            var desc = 'From the case graph:\n' + objs.map(function (o) {
                return '- ' + kindLabel(o) + ': ' + o.label + (o.type ? ' (' + o.type + ')' : '');
            }).join('\n');
            var body = '<label class="iris-cg-lbl" for="iris-cg-ttitle">Title *</label><input id="iris-cg-ttitle" class="form-control form-control-sm" maxlength="255">' +
                '<label class="iris-cg-lbl mt-2" for="iris-cg-tdesc">Description</label><textarea id="iris-cg-tdesc" class="form-control form-control-sm" rows="6"></textarea>' +
                '<div class="iris-cg-pgrid mt-2"><div><label class="iris-cg-lbl" for="iris-cg-tstatus">Status</label><select id="iris-cg-tstatus" class="form-select form-select-sm">' +
                statuses.map(function (s) { return '<option value="' + id(s.id) + '"' + (s === todo ? ' selected' : '') + '>' + esc(s.status_name) + '</option>'; }).join('') +
                '</select></div><div><label class="iris-cg-lbl" for="iris-cg-tuser">Assignee</label><select id="iris-cg-tuser" class="form-select form-select-sm">' +
                '<option value="">Nobody yet</option>' + users.map(function (u) { return '<option value="' + id(u.user_id) + '">' + esc(u.user_name) + '</option>'; }).join('') +
                '</select></div></div>';
            var el = modal('Create a task', body, 'Create', function (m) {
                var t = m.querySelector('#iris-cg-ttitle').value.trim();
                if (t.length < 2) { modalError(m, 'Give the task a title (2 characters at least).'); return false; }
                var st = id(m.querySelector('#iris-cg-tstatus').value), uid = id(m.querySelector('#iris-cg-tuser').value);
                if (!st) { modalError(m, 'Choose a status.'); return false; }
                return api('/api/v2/cases/' + id(S.cid) + '/tasks', 'POST', {task_title: t, task_description: m.querySelector('#iris-cg-tdesc').value,
                    task_status_id: parseInt(st, 10), task_assignees_id: uid ? [parseInt(uid, 10)] : [], task_tags: ''}).then(function (res) {
                    if (!res.ok) { modalError(m, errText(res)); return false; }
                    toast('success', 'Task created: ' + t + '.');
                    return true;
                });
            });
            el.querySelector('#iris-cg-ttitle').value = title.slice(0, 255);
            el.querySelector('#iris-cg-tdesc').value = desc;
        });
    }

    function tagDialog(objIds) {
        var known = {};
        S.payload.objects.forEach(function (o) { (o.tags || []).forEach(function (t) { known[t] = true; }); });
        var max = parseInt((S.payload.limits || {}).tag_max, 10) || 64;
        var body = '<label class="iris-cg-lbl" for="iris-cg-tag">Tag *</label><input id="iris-cg-tag" class="form-control form-control-sm" maxlength="' + max + '" list="iris-cg-taglist" autocomplete="off">' +
            '<datalist id="iris-cg-taglist">' + Object.keys(known).sort().slice(0, 300).map(function (t) { return '<option value="' + esc(t) + '"></option>'; }).join('') + '</datalist>' +
            '<div class="iris-cg-muted small mt-2">Added to each of the ' + esc(plural(objIds.length, 'selected asset or IOC', 'selected assets and IOCs')) +
            ' that lacks it, as an edit on its page would.</div>';
        modal('Add a tag', body, 'Add the tag', function (m) {
            var tag = m.querySelector('#iris-cg-tag').value.trim();
            if (!tag) { modalError(m, 'Type the tag.'); return false; }
            if (tag.indexOf(',') >= 0) { modalError(m, 'One tag at a time: no comma.'); return false; }
            return api(base() + '/tags', 'POST', {objects: objIds, tag: tag}).then(function (res) {
                if (!res.ok) { modalError(m, errText(res)); return false; }
                var changed = ((res.j && res.j.changed) || []).length, same = parseInt(res.j && res.j.unchanged, 10) || 0;
                toast('success', 'Tag "' + tag + '" added to ' + plural(changed, 'object') + (same ? '; ' + same + ' had it already.' : '.'));
                reload();
                return true;
            });
        });
    }

    function flagDialog(assetIds) {
        var refs = assetIds.map(function (x) { return id((S.byId[x] || {}).ref_id); }).filter(Boolean);
        if (!refs.length) { return; }
        api('/api/v2/manage/asset-flags').then(function (res) {
            var flags = res.ok && Array.isArray(res.j) ? res.j : [];
            if (!flags.length) { toast('error', res.ok ? 'No asset flag is defined yet (Settings -> Asset flags).' : errText(res)); return; }
            var needDecision = flags.some(function (f) { return f.requires_decision; });
            var cands = needDecision ? Promise.all(refs.slice(0, 100).map(function (aid) {
                return api('/api/v2/cases/' + id(S.cid) + '/assets/' + aid + '/flag-decisions').then(function (r) { return r.ok && Array.isArray(r.j) ? r.j : []; });
            })) : Promise.resolve([]);
            cands.then(function (lists) {
                // a decision every selected asset may cite
                var common = (lists[0] || []).filter(function (d) {
                    return lists.every(function (l) { return l.some(function (x) { return x.decision_id === d.decision_id; }); });
                });
                S.flagState = {flags: flags, decisions: common};
                var body = '<label class="iris-cg-lbl" for="iris-cg-mflag">Flag</label><select id="iris-cg-mflag" class="form-select form-select-sm">' +
                    flags.map(function (f) { return '<option value="' + id(f.id) + '">' + esc(f.name) + '</option>'; }).join('') + '</select>' +
                    '<div id="iris-cg-mflagdesc" class="iris-cg-muted small mt-1"></div>' +
                    '<label class="iris-cg-lbl mt-2" for="iris-cg-mreason" id="iris-cg-mreasonlbl">Reason</label><textarea id="iris-cg-mreason" class="form-control form-control-sm" rows="2" maxlength="2000"></textarea>' +
                    '<div id="iris-cg-mdecbox" hidden><label class="iris-cg-lbl mt-2" for="iris-cg-mdec">Approved decision it rests on</label>' +
                    '<select id="iris-cg-mdec" class="form-select form-select-sm">' + (common.length ? common.map(function (d) {
                        return '<option value="' + id(d.decision_id) + '">' + esc(d.ref + ' ' + d.title + (d.room_name ? ' (' + d.room_name + ')' : '')) + '</option>';
                    }).join('') : '<option value="">No approved decision covers every selected asset</option>') + '</select></div>' +
                    '<div class="iris-cg-muted small mt-2">Set on each of the ' + esc(plural(refs.length, 'selected asset')) + '; one that has it already keeps it, with this reason.</div>';
                var el = modal('Flag ' + plural(refs.length, 'asset'), body, 'Flag them', function (m) {
                    var f = flagById(m.querySelector('#iris-cg-mflag').value);
                    if (!f) { modalError(m, 'Choose a flag.'); return false; }
                    var reason = m.querySelector('#iris-cg-mreason').value.trim();
                    if (f.requires_reason && !reason) { modalError(m, '"' + f.name + '" needs a reason.'); return false; }
                    var dec = f.requires_decision ? id(m.querySelector('#iris-cg-mdec').value) : null;
                    if (f.requires_decision && !dec) { modalError(m, '"' + f.name + '" needs an approved decision.'); return false; }
                    var body2 = {reason: reason || null};
                    if (dec) { body2.decision_id = parseInt(dec, 10); }
                    return sequence(refs, function (aid) {
                        return api('/api/v2/cases/' + id(S.cid) + '/assets/' + aid + '/flags/' + id(f.id), 'PUT', body2);
                    }).then(function (out) {
                        if (!out.ok) { modalError(m, 'Refused for every asset: ' + out.firstError); return false; }
                        toast(out.failed ? 'error' : 'success', '"' + f.name + '" set on ' + plural(out.ok, 'asset') +
                            (out.failed ? '; refused for ' + out.failed + ': ' + out.firstError : '.'));
                        reload();
                        return true;
                    });
                });
                flagFields(el);
            });
        });
    }
    function flagById(v) {
        var x = id(v);
        return ((S.flagState && S.flagState.flags) || []).filter(function (f) { return id(f.id) === x; })[0] || null;
    }
    function flagFields(m) {
        var f = flagById(m.querySelector('#iris-cg-mflag').value) || {};
        m.querySelector('#iris-cg-mflagdesc').textContent = f.description || '';
        m.querySelector('#iris-cg-mreasonlbl').textContent = f.requires_reason ? 'Reason *' : 'Reason (optional)';
        m.querySelector('#iris-cg-mdecbox').hidden = !f.requires_decision;
    }
    /* One request after the other; {ok: count, failed: count, firstError}. */
    function sequence(items, send) {
        var out = {ok: 0, failed: 0, firstError: ''};
        return items.reduce(function (p, item) {
            return p.then(function () {
                return send(item).then(function (res) {
                    if (res.ok) { out.ok += 1; } else { out.failed += 1; out.firstError = out.firstError || errText(res); }
                });
            });
        }, Promise.resolve()).then(function () { return out; });
    }

    function deleteRelations(rels) {
        if (!rels.length) { return; }
        if (!window.confirm('Delete the ' + plural(rels.length, 'stored relation') + ' selected? Seen together lines and IOC-asset links are not touched.')) { return; }
        sequence(rels, function (r) { return api(base() + '/relations/' + id(r.rel_id), 'DELETE'); }).then(function (out) {
            toast(out.failed ? 'error' : 'success', plural(out.ok, 'relation') + ' deleted' + (out.failed ? '; ' + out.failed + ' refused: ' + out.firstError : '.'));
            reload();
        });
    }

    /* A derived "Seen together" pair stored as a relation keeping its events. */
    function materialise(r) {
        var a = C.nodeId(r.source), b = C.nodeId(r.target);
        if (!a || !b) { return; }
        var pa = a.split(':'), pb = b.split(':');
        api(base() + '/relations/materialise', 'POST', {source: {kind: pa[0], id: parseInt(pa[1], 10)},
            target: {kind: pb[0], id: parseInt(pb[1], 10)}}).then(function (res) {
            if (!res.ok) { toast('error', errText(res)); return; }
            toast('success', 'Stored as a relation with its ' + plural(parseInt(res.j.events, 10) || 0, 'event') + '.');
            var rid = 'rel:' + id(res.j.rel_id);
            reload().then(function () { var e = edgeOfRel(rid); if (e) { select(e.id); } });
        });
    }

    /* ------------------------------------------------------------ export */
    function download(name, mime, text) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], {type: mime}));
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    function csvCell(v) {
        var s = String(v == null ? '' : v);
        if (/^[=+\-@\t\r]/.test(s)) { s = "'" + s; }
        return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    function exportAs(fmt) {
        var stem = 'case-' + id(S.cid) + '-graph';
        if (fmt === 'png') {
            var blob = S.cy.png({output: 'blob', full: true, bg: '#0d0d12', scale: 2, maxWidth: 8000, maxHeight: 8000});
            var a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = stem + '.png';
            document.body.appendChild(a);
            a.click();
            setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        } else if (fmt === 'json') {
            var shown = {case_id: S.cid, exported_at: new Date().toISOString(),
                objects: Object.keys(S.on).map(function (k) { return S.byId[k]; }),
                relations: S.edges.filter(function (e) { return e.kind === 'rel'; }).reduce(function (a, e) { return a.concat(e.rels); }, []),
                layer_nodes: Object.keys(S.layerNodes).map(function (k) { return S.layerNodes[k]; })};
            download(stem + '.json', 'application/json', JSON.stringify(shown, null, 2));
        } else if (fmt === 'csv') {
            var rows = [['source', 'source_kind', 'relation', 'target', 'target_kind', 'directed', 'kind', 'origin', 'status', 'note']];
            (S.payload.relations || []).forEach(function (r) {
                var t = typeOf(r.type) || {};
                var s = S.byId[r.source] || {}, d = S.byId[r.target] || {};
                rows.push([s.label, s.kind, t.label || r.type, d.label, d.kind, t.directed ? 'yes' : 'no', r.kind, r.origin, r.status, r.note || '']);
            });
            download(stem + '-relations.csv', 'text/csv', rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n');
        } else if (fmt === 'stix') {
            fetch(base() + '/stix', {credentials: 'same-origin'}).then(function (r) {
                if (!r.ok) { toast('error', 'The STIX export failed (HTTP ' + r.status + ').'); return null; }
                var wi = parseInt(r.headers.get('X-IRIS-TLP-Withheld') || '0', 10) || 0;
                var wr = parseInt(r.headers.get('X-IRIS-Relations-Withheld') || '0', 10) || 0;
                return r.text().then(function (t) {
                    download(stem + '-stix21.json', 'application/json', t);
                    toast('success', 'STIX bundle exported' + (wi || wr ? ': ' + wi + ' IOC' + (wi === 1 ? '' : 's') + ' left out by TLP, ' + wr +
                        ' relation' + (wr === 1 ? '' : 's') + ' left out (an asset or a withheld IOC at one end).' : '.'));
                });
            });
        }
    }

    /* ------------------------------------------------------------ actions */
    function relationAction(kind, rid, extra) {
        var r = relById(rid);
        if (!r || r.kind !== 'stored') { return; }
        var url = base() + '/relations/' + id(r.rel_id);
        if (kind === 'reldel') {
            if (!window.confirm('Delete the relation "' + relLabel(r) + '" between ' + endLabel(r.source) + ' and ' + endLabel(r.target) + '?')) { return; }
            api(url, 'DELETE').then(function (res) {
                if (!res.ok) { toast('error', errText(res)); return; }
                toast('success', 'Relation deleted.');
                reload();
            });
        } else if (kind === 'relswap') {
            api(url, 'PUT', {swap: true}).then(function (res) { if (!res.ok) { toast('error', errText(res)); return; } reload(); });
        } else if (kind === 'relstatus') {
            var st = ['accepted', 'pending', 'rejected'].indexOf(extra) >= 0 ? extra : null;
            if (!st) { return; }
            api(url, 'PUT', {status: st}).then(function (res) { if (!res.ok) { toast('error', errText(res)); return; } reload(); });
        } else if (kind === 'reledit') {
            editRelationDialog(r);
        }
    }

    function onClick(ev) {
        var t = ev.target.closest('[data-cg], [data-cg-menu]');
        if (!t) {
            if (!ev.target.closest('#iris-cg-menu')) { closeMenu(); }
            return;
        }
        if (t.hasAttribute('data-cg-menu')) {
            ev.preventDefault();
            openMenu(['data', 'layout', 'view', 'add', 'export'].indexOf(t.getAttribute('data-cg-menu')) >= 0 ? t.getAttribute('data-cg-menu') : 'view', t);
            return;
        }
        var a = t.getAttribute('data-cg');
        var nid = C.nodeId(t.getAttribute('data-node'));
        var v = S.view;
        if (t.tagName === 'A' && a !== 'goto') { return; }
        ev.preventDefault();
        switch (a) {
        case 'layer': {
            var l = LAYERS.map(function (x) { return x[0]; }).filter(function (x) { return x === t.getAttribute('data-layer'); })[0];
            if (l) { v.layers[l] = !v.layers[l]; saveView(); reload(true).then(refreshMenu); }
            return;
        }
        case 'layout': {
            var lay = LAYOUTS.map(function (x) { return x[0]; }).filter(function (x) { return x === t.getAttribute('data-layout'); })[0];
            if (lay) { v.layout = lay; v.groupBy = null; saveView(); setText('iris-cg-layout-label', layoutLabel()); draw(true); refreshMenu(); }
            return;
        }
        case 'group': {
            var g = GROUPS.map(function (x) { return x[0]; }).filter(function (x) { return x === t.getAttribute('data-group'); })[0];
            if (g) { v.groupBy = v.groupBy === g ? null : g; saveView(); setText('iris-cg-layout-label', layoutLabel()); draw(true); refreshMenu(); }
            return;
        }
        case 'relayout': closeMenu(); layout(); return;
        case 'overlay': {
            var o = OVERLAYS.map(function (x) { return x[0]; }).filter(function (x) { return x === t.getAttribute('data-overlay'); })[0];
            if (o) { v.overlays[o] = !v.overlays[o]; saveView(); draw(false); refreshMenu(); }
            return;
        }
        case 'toggle': {
            var k = ['bundle', 'showPending', 'showRejected', 'showIsolated', 'minimap'].filter(function (x) { return x === t.getAttribute('data-key'); })[0];
            if (k) { v[k] = !v[k]; saveView(); if (k === 'minimap') { minimap(); minimapViewport(); syncButtons(); } else { draw(k === 'showIsolated'); } refreshMenu(); }
            return;
        }
        case 'resetview':
            S.view = defaults();
            S.expanded = {};
            saveView();
            closeMenu();
            setText('iris-cg-layout-label', layoutLabel());
            reload(true);
            return;
        case 'lock':
            v.locked = !v.locked;
            saveView();
            if (S.cy) { S.cy.autolock(v.locked); }
            syncButtons();
            return;
        case 'fullscreen': {
            var root = document.getElementById('iris-cg-root');
            if (document.fullscreenElement) { document.exitFullscreen(); } else if (root.requestFullscreen) { root.requestFullscreen(); }
            return;
        }
        case 'offtoggle': S.offOpen = !S.offOpen; drawOffCanvas(); return;
        case 'offtab': S.offTab = ['all', 'asset', 'ioc'].indexOf(t.getAttribute('data-tab')) >= 0 ? t.getAttribute('data-tab') : 'all'; drawOffCanvas(); return;
        case 'offadd': if (nid && S.byId[nid]) { addToCanvas([nid]); select(nid); } return;
        case 'offaddall': {
            var f = C.parseQuery((document.getElementById('iris-cg-off-filter') || {}).value || '');
            var tab = S.offTab || 'all';
            addToCanvas(S.payload.objects.filter(function (o) { return !S.on[o.id] && (tab === 'all' || o.kind === tab) && C.matches(o, f); })
                .map(function (o) { return o.id; }));
            return;
        }
        case 'legendtoggle': S.legendOpen = !S.legendOpen; drawLegend(); return;
        case 'pathstoggle': S.panel = S.panel === 'paths' ? null : 'paths'; drawPanel(); syncButtons(); return;
        case 'ptab': S.panel = t.getAttribute('data-tab') === 'paths' ? 'paths' : 'info'; drawPanel(); syncButtons(); return;
        case 'pclose': S.panel = null; drawPanel(); syncButtons(); return;
        case 'pswap': {
            var f1 = document.getElementById('iris-cg-pfrom'), f2 = document.getElementById('iris-cg-pto');
            var tmp = f1.value; f1.value = f2.value; f2.value = tmp;
            return;
        }
        case 'pfind': findPaths(); return;
        case 'path': highlightPath(parseInt(t.getAttribute('data-i'), 10)); return;
        case 'goto': if (nid && S.cy && S.cy.getElementById(nid).length) { select(nid); centerOn(nid); } return;
        case 'focus': closeMenu(); if (nid) { focusOn(nid); } return;
        case 'unfocus': unfocus(); return;
        case 'expand': closeMenu(); if (nid && S.byId[nid]) { expandFrom(nid); } return;
        case 'pathsfrom': closeMenu(); if (nid && S.byId[nid]) { select(nid); S.panel = 'paths'; drawPanel(); syncButtons(); } return;
        case 'paste': closeMenu(); if (nid) { pasteDialog(nid); } return;
        case 'selrel': {
            var sr = relById(String(t.getAttribute('data-rel') || ''));
            var se = sr ? edgeOfRel(sr.id) : null;
            if (se) { select(se.id); centerOn(se.id); } else if (sr) { toast('info', 'That relation is not drawn: an end is off the canvas.'); }
            return;
        }
        case 'selonly': case 'seldrop': {
            var si = S.selection.indexOf(String(t.getAttribute('data-sel') || ''));
            if (si < 0) { return; }
            if (a === 'selonly') { var sx = S.selection[si]; select(sx); centerOn(sx); } else {
                var rest = S.selection.slice();
                rest.splice(si, 1);
                setSelection(rest);
            }
            return;
        }
        case 'selclear': select(null); return;
        case 'mzoom': if (S.cy && S.selection.length) { S.cy.animate({fit: {eles: selectionCollection(), padding: 80}, duration: 250}); } return;
        case 'mhide': hideObjects(selectionParts().objs); return;
        case 'mpin': pinNodes(selectionParts().nodes); return;
        case 'mtask': if (S.payload.can_edit) { taskDialog(selectionParts().objs); } return;
        case 'mtag': if (S.payload.can_edit) { tagDialog(selectionParts().objs); } return;
        case 'mflag': if (S.payload.can_edit) { flagDialog(selectionParts().assets); } return;
        case 'mdelrels': if (S.payload.can_edit) { deleteRelations(selectionParts().stored); } return;
        case 'materialise': {
            var dr = relById(String(t.getAttribute('data-rel') || ''));
            if (dr && dr.kind === 'derived' && S.payload.can_edit) { materialise(dr); }
            return;
        }
        case 'evsearch': pickerSearch(document.getElementById('iris-cg-modal')); return;
        case 'addrel': closeMenu(); relationDialog({source: nid || (S.byId[S.selected] ? S.selected : null)}); return;
        case 'draw': closeMenu(); if (nid) { startDraw(nid); } return;
        case 'canceldraw': cancelDraw(); return;
        case 'pin':
            closeMenu();
            if (nid && S.cy) {
                if (v.pinned[nid]) { delete v.pinned[nid]; } else { v.pinned[nid] = S.cy.getElementById(nid).position(); }
                saveView();
                draw(false);
            }
            return;
        case 'remove': closeMenu(); if (nid && S.byId[nid]) { hideObjects([nid]); } return;
        case 'addexisting': closeMenu(); S.offOpen = true; drawOffCanvas(); var fi = document.getElementById('iris-cg-off-filter'); if (fi) { fi.focus(); } return;
        case 'newasset': closeMenu(); newAssetDialog(); return;
        case 'newioc': closeMenu(); newIocDialog(); return;
        case 'export': closeMenu(); exportAs(['png', 'json', 'csv', 'stix'].indexOf(t.getAttribute('data-fmt')) >= 0 ? t.getAttribute('data-fmt') : 'json'); return;
        case 'refresh': reload(true); return;
        case 'minimaptoggle': v.minimap = !v.minimap; saveView(); minimap(); minimapViewport(); syncButtons(); return;
        case 'mok': if (S.onOk) { S.onOk(); } return;
        case 'rswap': {
            var s1 = document.getElementById('iris-cg-rsrc'), s2 = document.getElementById('iris-cg-rdst');
            var x = s1.value; s1.value = s2.value; s2.value = x;
            return;
        }
        case 'reldel': case 'relswap': case 'relstatus': case 'reledit': {
            var rid = String(t.getAttribute('data-rel') || '');
            if (/^rel:\d+$/.test(rid)) { relationAction(a, 'rel:' + parseInt(rid.slice(4), 10), t.getAttribute('data-status')); }
            return;
        }
        }
    }

    function layoutLabel() {
        var v = S.view;
        if (v.groupBy) { return 'Grouped by ' + (GROUPS.filter(function (g) { return g[0] === v.groupBy; })[0] || ['', ''])[1].toLowerCase(); }
        return (LAYOUTS.filter(function (l) { return l[0] === v.layout; })[0] || LAYOUTS[0])[1].replace(' (around the selection)', '');
    }
    function syncButtons() {
        var v = S.view;
        var lock = document.querySelector('[data-cg="lock"]');
        if (lock) {
            lock.setAttribute('aria-pressed', String(v.locked));
            lock.innerHTML = svg(v.locked ? 'lock' : 'unlock', 15) + '<span class="visually-hidden">' + (v.locked ? 'Unlock the positions' : 'Lock the positions') + '</span>';
            lock.title = v.locked ? 'Positions locked' : 'Lock the positions';
        }
        var mm = document.querySelector('[data-cg="minimaptoggle"]');
        if (mm) { mm.setAttribute('aria-pressed', String(v.minimap)); }
        var pt = document.querySelector('[data-cg="pathstoggle"]');
        if (pt) { pt.setAttribute('aria-pressed', String(S.panel === 'paths')); }
        var add = document.querySelector('[data-cg-menu="add"]');
        if (add) { add.hidden = false; }
    }

    /* ------------------------------------------------------------ loading */
    function layersParam() {
        return LAYERS.map(function (l) { return l[0]; }).filter(function (l) { return S.view.layers[l]; }).join(',');
    }
    function reload(relayout) {
        if (S.loading) { return S.loading; }
        var layers = layersParam();
        status('Loading…');
        S.loading = api(base() + (layers ? '?layers=' + encodeURIComponent(layers) : '')).then(function (res) {
            S.loading = false;
            if (!res.ok || !res.j || !Array.isArray(res.j.objects)) {
                status('');
                var empty = document.getElementById('iris-cg-empty');
                if (empty) { empty.hidden = false; empty.textContent = 'The graph could not be loaded: ' + errText(res); }
                return;
            }
            S.payload = res.j;
            S.types = {};
            S.typeList = (res.j.types || []).slice();
            S.typeList.forEach(function (t) { S.types[t.name] = t; });
            status('');
            draw(relayout === true || S.fetchedLayers === null);
            S.fetchedLayers = layers;
            syncButtons();
        });
        return S.loading;
    }

    function focusFromUrl() {
        var m = /[?&]focus=([a-z]+(?:%3A|:)\d+)/i.exec(location.search);
        if (!m) { return; }
        var nid = C.nodeId(decodeURIComponent(m[1]));
        if (!nid || !S.byId[nid]) { return; }
        if (!S.on[nid]) { addToCanvas([nid]); }
        select(nid);
        setTimeout(function () { if (S.cy && S.cy.getElementById(nid).length) { S.cy.animate({center: {eles: S.cy.getElementById(nid)}, zoom: 1.2, duration: 300}); } }, 50);
    }

    G.mount = function (root) {
        if (!root || !window.cytoscape || !C) { return; }
        S.cid = id(root.getAttribute('data-case-id'));
        if (!S.cid) { return; }
        S.view = loadView();
        S.fetchedLayers = null;
        root.addEventListener('click', onClick);
        root.addEventListener('contextmenu', function (ev) { if (ev.target.closest('#iris-cg-canvas')) { ev.preventDefault(); } });
        // outside the workspace closes the menu; the event's path, not its target - a toggle redraws the menu, so the
        // clicked item is no longer in the page when this runs
        document.addEventListener('click', function (ev) { if (ev.composedPath().indexOf(root) < 0) { closeMenu(); } });
        var dlg = document.getElementById('iris-cg-modal');
        dlg.addEventListener('click', onClick);
        dlg.addEventListener('change', function (ev) {
            var tg = ev.target;
            if (tg.id === 'iris-cg-rtype') { describeType(dlg); }
            else if (tg.id === 'iris-cg-rsrc' || tg.id === 'iris-cg-rdst') { drawPicker(dlg); }
            else if (tg.hasAttribute('data-ev')) { pickerToggle(dlg, tg); }
            else if (tg.id === 'iris-cg-pall') {
                dlg.querySelectorAll('input[data-pi]').forEach(function (cb) { cb.checked = tg.checked; });
                pasteCount(dlg);
            }
            else if (tg.hasAttribute('data-pi')) { pasteCount(dlg); }
            else if (tg.id === 'iris-cg-prel') { pasteDirection(dlg); }
            else if (tg.id === 'iris-cg-mflag') { flagFields(dlg); }
        });
        dlg.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' && ev.target.id === 'iris-cg-evq') { ev.preventDefault(); pickerSearch(dlg); }
        });
        root.addEventListener('change', function (ev) {
            if (ev.target.id === 'iris-cg-fold') {
                var n = parseInt(ev.target.value, 10);
                S.view.foldAbove = n >= 0 && n <= 999 ? n : 8;
                saveView();
                draw(false);
            }
        });
        var search = document.getElementById('iris-cg-search');
        var timer = null;
        search.addEventListener('input', function () {
            clearTimeout(timer);
            timer = setTimeout(function () { S.query = C.parseQuery(search.value); applySearch(); }, 150);
        });
        search.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' && S.cy) {
                S.query = C.parseQuery(search.value);
                applySearch();
                var hits = S.cy.nodes('.cg-hit');
                if (hits.length) { S.cy.animate({fit: {eles: hits, padding: 80}, duration: 250}); }
            }
        });
        var off = document.getElementById('iris-cg-off-filter');
        if (off) { off.addEventListener('input', drawOffCanvas); }
        var mm = document.getElementById('iris-cg-minimap');
        if (mm) {
            var dragging = false;
            mm.addEventListener('mousedown', function (ev) { dragging = true; minimapPan(ev); });
            window.addEventListener('mouseup', function () { dragging = false; });
            mm.addEventListener('mousemove', function (ev) { if (dragging) { minimapPan(ev); } });
        }
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape') { if (S.drawFrom) { cancelDraw(); } closeMenu(); unfocus(); }
        });
        window.addEventListener('resize', function () { if (S.cy) { S.cy.resize(); minimap(); } });
        document.addEventListener('fullscreenchange', function () { setTimeout(function () { if (S.cy) { S.cy.resize(); fitView(); minimap(); } }, 60); });
        setText('iris-cg-layout-label', layoutLabel());
        fitHeight(root);
        window.addEventListener('resize', function () { fitHeight(root); });
        reload(true).then(focusFromUrl);
    };

    /* The workspace fills the window below where it starts (measured: the case shell above it varies). */
    function fitHeight(root) {
        var top = root.getBoundingClientRect().top + window.scrollY;
        root.style.setProperty('--iris-cg-top', Math.max(120, Math.round(top + 24)) + 'px');
        if (S.cy) { S.cy.resize(); }
    }

    G._state = S;
    window.IrisCaseGraph = G;
    document.addEventListener('DOMContentLoaded', function () {
        G.mount(document.getElementById('iris-cg-root'));
    });
})();
