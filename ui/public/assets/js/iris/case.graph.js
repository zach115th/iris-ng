/* The case Graph tab (iris-ng 2026-12-03): the case's assets and IOCs and the relations between them on a Cytoscape
 * canvas.
 *
 * Data: GET /api/v2/cases/<cid>/graph?layers=... (objects, relations - stored / link / derived -, data layers, the
 * relation types). Relations: POST / PUT / DELETE /api/v2/cases/<cid>/graph/relations[/<id>] (full access; the
 * payload's can_edit). What is drawn is decided by IrisGraphCore (graph_core.js); this file draws it and wires the
 * toolbar, the panels and the dialogs.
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
        edges: [], folds: {}, hidden: {}, query: C.parseQuery(''), selected: null, panel: null, offOpen: false,
        legendOpen: false, drawFrom: null, loading: false, pathHighlight: null, fetchedLayers: '',
        view: null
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
        {selector: ':selected', style: {'underlay-color': '#8b5cf6', 'underlay-padding': 7, 'underlay-opacity': 0.45}},
        {selector: 'edge:selected', style: {'underlay-padding': 4}},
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
        S.cy = window.cytoscape({container: host, elements: els, style: STYLE,
            minZoom: 0.08, maxZoom: 3, boxSelectionEnabled: false, autolock: S.view.locked});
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
        var cy = S.cy;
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
            select(nid);
        });
        cy.on('tap', 'edge', function (ev) { select(ev.target.id()); });
        cy.on('tap', function (ev) {
            if (ev.target === cy) {
                if (S.drawFrom) { cancelDraw(); }
                select(null);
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
        if (C.isEmpty(q)) { if (info) { info.textContent = ''; } return; }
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

    /* ------------------------------------------------------------ selection and the side panel */
    function select(eid) {
        S.selected = eid;
        if (S.cy) {
            S.cy.elements().unselect();
            if (eid) { S.cy.getElementById(eid).select(); }
        }
        if (eid && S.panel !== 'paths') { S.panel = 'info'; }
        drawPanel();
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
        var eid = S.selected;
        if (!eid) {
            return '<div class="iris-cg-muted">Select an object or a relation on the canvas.</div>';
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
        if (n.first_seen || n.date) {
            h += '<div class="iris-cg-kv"><div class="k">' + (n.first_seen ? 'First on the timeline' : 'Date') + '</div><div class="v">' +
                esc(String(n.first_seen || n.date).replace('T', ' ').replace(/\.\d+Z$/, 'Z').replace('Z', ' UTC')) + '</div></div>';
        }
        if (n.title) { h += '<div class="iris-cg-kv"><div class="k">Title</div><div class="v">' + esc(n.title) + '</div></div>'; }
        if (n.client) { h += '<div class="iris-cg-kv"><div class="k">Customer</div><div class="v">' + esc(n.client) + '</div></div>'; }
        if (n.description) { h += '<div class="iris-cg-desc">' + esc(n.description) + '</div>'; }
        var href = pageOf(n);
        var acts = [];
        if (href) { acts.push('<a class="btn btn-sm btn-outline-secondary" href="' + esc(href) + '">Open</a>'); }
        if (S.byId[n.id]) {
            if (S.payload.can_edit) {
                acts.push('<button type="button" class="btn btn-sm btn-primary" data-cg="addrel" data-node="' + esc(n.id) + '">' + svg('plus', 12) + ' Add relation</button>');
                acts.push('<button type="button" class="btn btn-sm btn-outline-secondary" data-cg="draw" data-node="' + esc(n.id) + '">Draw from here</button>');
            }
            acts.push('<button type="button" class="btn btn-sm btn-outline-secondary" data-cg="pin" data-node="' + esc(n.id) + '">' +
                (S.view.pinned[n.id] ? 'Unpin' : 'Pin') + '</button>');
            acts.push('<button type="button" class="btn btn-sm btn-outline-secondary" data-cg="remove" data-node="' + esc(n.id) + '">Remove from canvas</button>');
        }
        if (acts.length) { h += '<div class="iris-cg-acts">' + acts.join('') + '</div>'; }
        if (S.byId[n.id]) {
            var rels = (S.payload.relations || []).filter(function (r) { return r.source === n.id || r.target === n.id; });
            h += '<div class="iris-cg-sec">Relations (' + rels.length + ')</div>';
            h += rels.length ? rels.map(function (r) { return relRow(r, n.id); }).join('') :
                '<div class="iris-cg-muted">No relation yet.</div>';
        }
        return h;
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
            '<div><span class="iris-cg-swatch" style="background:' + color + ';"></span><b>' + esc(relLabel(r)) + '</b> ' +
            esc(dir) + '<a href="#" data-cg="goto" data-node="' + esc(other) + '">' + esc(endLabel(other)) + '</a></div>' +
            '<div class="iris-cg-muted">' + esc(originText(r)) + (r.created_by ? ' · ' + esc(r.created_by.name) : '') + '</div>';
        if (r.note) { h += '<div class="iris-cg-note">' + esc(r.note) + '</div>'; }
        if (r.kind === 'stored' && S.payload.can_edit) {
            h += '<div class="iris-cg-acts">';
            if (r.status !== 'accepted') { h += '<button type="button" class="btn btn-xs btn-outline-success" data-cg="relstatus" data-status="accepted" data-rel="' + esc(r.id) + '">Accept</button>'; }
            if (r.status !== 'rejected') { h += '<button type="button" class="btn btn-xs btn-outline-warning" data-cg="relstatus" data-status="rejected" data-rel="' + esc(r.id) + '">Reject</button>'; }
            h += '<button type="button" class="btn btn-xs btn-outline-secondary" data-cg="reledit" data-rel="' + esc(r.id) + '">Edit</button>';
            if (t.directed) { h += '<button type="button" class="btn btn-xs btn-outline-secondary" data-cg="relswap" data-rel="' + esc(r.id) + '" title="Turn around">' + svg('swap', 11) + '</button>'; }
            h += '<button type="button" class="btn btn-xs btn-outline-danger" data-cg="reldel" data-rel="' + esc(r.id) + '">Delete</button></div>';
        } else if (r.kind === 'derived') {
            var evs = (r.event_ids || []).map(function (e) {
                return '<a href="/case/timeline?cid=' + id(S.cid) + '&amp;shared=' + id(e) + '">#' + id(e) + '</a>';
            });
            h += '<div class="iris-cg-muted">Events: ' + evs.join(', ') + (r.events > evs.length ? ' …' : '') + '</div>';
        } else if (r.kind === 'link') {
            h += '<div class="iris-cg-muted">Changed on the IOC page (its linked assets).</div>';
        }
        return h + '</div>';
    }

    function edgeInfo(e) {
        if (e.kind === 'layer') {
            var n = S.layerNodes[e.source] || S.layerNodes[e.target];
            return '<div class="iris-cg-ititle">' + esc(n ? kindLabel(n) : 'Link') + '</div><div class="iris-cg-muted">' +
                esc(endLabel(e.source)) + ' — ' + esc(endLabel(e.target)) + '</div>';
        }
        var h = '<div class="iris-cg-ititle">' + (e.count > 1 ? esc(e.count + ' relations') : esc(relLabel(e.rels[0]))) + '</div>' +
            '<div class="iris-cg-isub">' + esc(endLabel(e.source)) + ' — ' + esc(endLabel(e.target)) + '</div>';
        return h + e.rels.map(function (r) { return relRow(r, r.source); }).join('');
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
        select(nid);
        var m = document.getElementById('iris-cg-menu');
        S.menu = 'context';
        var h = '<div class="dropdown-header">' + esc(n.label) + '</div>';
        if (S.payload.can_edit) {
            h += '<button type="button" class="dropdown-item" data-cg="draw" data-node="' + esc(nid) + '">Draw a relation from here</button>';
            h += '<button type="button" class="dropdown-item" data-cg="addrel" data-node="' + esc(nid) + '">Add relation…</button>';
        }
        h += '<button type="button" class="dropdown-item" data-cg="pin" data-node="' + esc(nid) + '">' + (S.view.pinned[nid] ? 'Unpin' : 'Pin here') + '</button>';
        h += '<button type="button" class="dropdown-item" data-cg="remove" data-node="' + esc(nid) + '">Remove from canvas</button>';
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
    function modal(title, body, okLabel, onOk) {
        var el = document.getElementById('iris-cg-modal');
        el.querySelector('.modal-title').textContent = title;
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
        openModal(el);
        return el;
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
    function typeOptions(selected) {
        return S.typeList.filter(function (t) { return !t.derived; }).map(function (t) {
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
            '<label class="iris-cg-lbl mt-2" for="iris-cg-rnote">Note</label><textarea id="iris-cg-rnote" class="form-control form-control-sm" rows="2" maxlength="4000" placeholder="Why the two are related (optional)"></textarea>';
        var el = modal('Add a relation', body, 'Add', function (m) {
            var s = C.nodeId(m.querySelector('#iris-cg-rsrc').value), t = C.nodeId(m.querySelector('#iris-cg-rdst').value);
            if (!s || !t) { modalError(m, 'Choose both objects.'); return false; }
            if (s === t) { modalError(m, 'A relation joins two different objects.'); return false; }
            var ps = s.split(':'), pt = t.split(':');
            return api(base() + '/relations', 'POST', {
                type: m.querySelector('#iris-cg-rtype').value,
                source: {kind: ps[0], id: parseInt(ps[1], 10)}, target: {kind: pt[0], id: parseInt(pt[1], 10)},
                note: m.querySelector('#iris-cg-rnote').value
            }).then(function (res) {
                if (!res.ok) { modalError(m, errText(res)); return false; }
                toast('success', 'Relation added.');
                reload().then(function () { select(s); });
                return true;
            });
        });
        describeType(el);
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
            '<label class="iris-cg-lbl" for="iris-cg-rtype">Relation</label><select id="iris-cg-rtype" class="form-select form-select-sm">' + typeOptions(r.type) + '</select>' +
            '<div class="iris-cg-muted small" id="iris-cg-rtypedesc"></div>' +
            '<label class="iris-cg-lbl mt-2" for="iris-cg-rnote">Note</label><textarea id="iris-cg-rnote" class="form-control form-control-sm" rows="3" maxlength="4000"></textarea>';
        var el = modal('Edit the relation', body, 'Save', function (m) {
            return api(base() + '/relations/' + id(r.rel_id), 'PUT', {type: m.querySelector('#iris-cg-rtype').value,
                note: m.querySelector('#iris-cg-rnote').value}).then(function (res) {
                if (!res.ok) { modalError(m, errText(res)); return false; }
                toast('success', 'Relation saved.');
                reload();
                return true;
            });
        });
        el.querySelector('#iris-cg-rnote').value = r.note || '';
        describeType(el);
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
        case 'goto': if (nid && S.cy && S.cy.getElementById(nid).length) { select(nid); S.cy.animate({center: {eles: S.cy.getElementById(nid)}, duration: 200}); } return;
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
        case 'remove':
            closeMenu();
            if (nid) {
                if (v.removed.indexOf(nid) < 0) { v.removed.push(nid); }
                var ai = v.added.indexOf(nid);
                if (ai >= 0) { v.added.splice(ai, 1); }
                saveView();
                if (S.selected === nid) { S.selected = null; }
                draw(false);
            }
            return;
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
        document.getElementById('iris-cg-modal').addEventListener('click', onClick);
        document.getElementById('iris-cg-modal').addEventListener('change', function (ev) {
            if (ev.target.id === 'iris-cg-rtype') { describeType(document.getElementById('iris-cg-modal')); }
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
            if (ev.key === 'Escape') { if (S.drawFrom) { cancelDraw(); } closeMenu(); }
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
