/* Settings -> AI workflows: the canvas and the panel of the selected node (iris-ng 2026-12-16; the cards, the
 * direction, the minimap and the grouped palette 2026-12-18).
 *
 * window.IrisWorkflowEditor.create(host, {vocab, graph, readOnly, onChange, onMessage}) -> editor
 *   editor.graph()                 a copy of the graph as it stands (with direction 'TB' when it runs top to bottom)
 *   editor.load(graph)             replace it (the undo history starts again)
 *   editor.replace(graph)          replace it as one change (Undo brings the old one back): the JSON dialog
 *   editor.direction(d)            'LR' / 'TB': the cards placed again in that direction
 *   editor.setProblems(list)       the server's problems: a mark on each node, and the panel's list and fields
 *   editor.focusField(node, field) select the node, open the panel on the field the problem names
 *   editor.addNode(type) / undo() / redo() / fit() / zoomBy(f) / layout() / select(ids) / destroy()
 *
 * window.IrisWorkflowEditor.icon(name)  one of the editor's icons as SVG markup (the page's buttons use them too)
 *
 * Nodes are cards placed absolutely in a layer moved by a CSS transform (pan and zoom); connections are SVG curves with
 * an arrow in the same layer, drawn left to right or top to bottom (the graph's `direction`). Drag a card to move it (an
 * 8 px grid), drag the background to pan, the wheel zooms, drag from an output onto another card to connect; drag a
 * palette entry onto the canvas (or click it) to add a node. The minimap shows the whole graph and the view; a click or a
 * drag on it moves the view. Keyboard: Tab goes through the cards, arrows move the chosen ones, Enter opens the panel,
 * Delete removes, Ctrl+Z / Ctrl+Y, Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+D, Ctrl+A, Escape. The panel's Connections part
 * connects without a mouse. All text reaches markup through esc(); what the graph decides is IrisWorkflowCore's. The
 * icons are Lucide's (ISC licence, https://lucide.dev): constant markup, never data. A secret field holding a keystore
 * entry, {{ key('NAME') }} alone, comes back as written and is shown as text (isRef(), since 2026-12-19).
 */
(function () {
    'use strict';
    if (window.IrisWorkflowEditor) { return; }
    var C = window.IrisWorkflowCore;
    var NODE_W = 248, ZMIN = 0.25, ZMAX = 2, READABLE = 0.6, MINI_W = 184, MINI_H = 120, ARROW = 7;
    /* Lucide 1.92.0 (ISC licence, Copyright (c) 2026 Lucide Icons and Contributors): each icon's inner markup */
    var ICONS = {
        trigger: "<path d=\"M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z\" />",
        gather: "<ellipse cx=\"12\" cy=\"5\" rx=\"9\" ry=\"3\" /><path d=\"M3 5v14a9 3 0 0 0 18 0V5\" /><path d=\"M3 12a9 3 0 0 0 18 0\" />",
        find_related: "<path d=\"m10.586 5.414-5.172 5.172\" /><path d=\"m18.586 13.414-5.172 5.172\" /><path d=\"M6 12h12\" /><circle cx=\"12\" cy=\"20\" r=\"2\" /><circle cx=\"12\" cy=\"4\" r=\"2\" /><circle cx=\"20\" cy=\"12\" r=\"2\" /><circle cx=\"4\" cy=\"12\" r=\"2\" />",
        ai: "<path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z\" /><path d=\"M20 2v4\" /><path d=\"M22 4h-4\" /><circle cx=\"4\" cy=\"20\" r=\"2\" />",
        condition: "<path d=\"M15 6a9 9 0 0 0-9 9V3\" /><circle cx=\"18\" cy=\"6\" r=\"3\" /><circle cx=\"6\" cy=\"18\" r=\"3\" />",
        set: "<path d=\"M8 21s-4-3-4-9 4-9 4-9\" /><path d=\"M16 3s4 3 4 9-4 9-4 9\" /><line x1=\"15\" x2=\"9\" y1=\"9\" y2=\"15\" /><line x1=\"9\" x2=\"15\" y1=\"9\" y2=\"15\" />",
        suggest: "<path d=\"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5\" /><path d=\"M9 18h6\" /><path d=\"M10 22h4\" />",
        ask: "<path d=\"M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719\" /><path d=\"M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5\" /><path d=\"M12 17h.01\" />",
        http: "<circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20\" /><path d=\"M2 12h20\" />",
        notify: "<path d=\"M10.268 21a2 2 0 0 0 3.464 0\" /><path d=\"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326\" />",
        delay: "<line x1=\"10\" x2=\"14\" y1=\"2\" y2=\"2\" /><line x1=\"12\" x2=\"15\" y1=\"14\" y2=\"11\" /><circle cx=\"12\" cy=\"14\" r=\"8\" />",
        run_workflow: "<rect width=\"8\" height=\"8\" x=\"3\" y=\"3\" rx=\"2\" /><path d=\"M7 11v4a2 2 0 0 0 2 2h4\" /><rect width=\"8\" height=\"8\" x=\"13\" y=\"13\" rx=\"2\" />",
        stop: "<path d=\"m15 9-6 6\" /><path d=\"M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z\" /><path d=\"m9 9 6 6\" />",
        note: "<path d=\"M21 9a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2z\" /><path d=\"M15 3v5a1 1 0 0 0 1 1h5\" />",
        undo: "<path d=\"M9 14 4 9l5-5\" /><path d=\"M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11\" />",
        redo: "<path d=\"m15 14 5-5-5-5\" /><path d=\"M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13\" />",
        copy: "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\" /><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\" />",
        cut: "<circle cx=\"6\" cy=\"6\" r=\"3\" /><path d=\"M8.12 8.12 12 12\" /><path d=\"M20 4 8.12 15.88\" /><circle cx=\"6\" cy=\"18\" r=\"3\" /><path d=\"M14.8 14.8 20 20\" />",
        duplicate: "<line x1=\"15\" x2=\"15\" y1=\"12\" y2=\"18\" /><line x1=\"12\" x2=\"18\" y1=\"15\" y2=\"15\" /><rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\" /><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\" />",
        paste: "<path d=\"M12 14h8\" /><path d=\"M16 4h2a2 2 0 0 1 2 2v2.37\" /><path d=\"m17 17 3-3-3-3\" /><path d=\"M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-.37\" /><rect x=\"8\" y=\"2\" width=\"8\" height=\"4\" rx=\"1\" />",
        delete: "<path d=\"M10 11v6\" /><path d=\"M14 11v6\" /><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\" /><path d=\"M3 6h18\" /><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\" />",
        layout: "<rect x=\"16\" y=\"16\" width=\"6\" height=\"6\" rx=\"1\" /><rect x=\"2\" y=\"16\" width=\"6\" height=\"6\" rx=\"1\" /><rect x=\"9\" y=\"2\" width=\"6\" height=\"6\" rx=\"1\" /><path d=\"M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3\" /><path d=\"M12 12V8\" />",
        "in": "<circle cx=\"11\" cy=\"11\" r=\"8\" /><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\" /><line x1=\"11\" x2=\"11\" y1=\"8\" y2=\"14\" /><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\" />",
        out: "<circle cx=\"11\" cy=\"11\" r=\"8\" /><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\" /><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\" />",
        fit: "<path d=\"M3 7V5a2 2 0 0 1 2-2h2\" /><path d=\"M17 3h2a2 2 0 0 1 2 2v2\" /><path d=\"M21 17v2a2 2 0 0 1-2 2h-2\" /><path d=\"M7 21H5a2 2 0 0 1-2-2v-2\" />",
        lr: "<path d=\"M5 12h14\" /><path d=\"m12 5 7 7-7 7\" />",
        tb: "<path d=\"M12 5v14\" /><path d=\"m19 12-7 7-7-7\" />",
        settings: "<path d=\"M10 5H3\" /><path d=\"M12 19H3\" /><path d=\"M14 3v4\" /><path d=\"M16 17v4\" /><path d=\"M21 12h-9\" /><path d=\"M21 19h-5\" /><path d=\"M21 5h-7\" /><path d=\"M8 10v4\" /><path d=\"M8 12H3\" />",
        json: "<path d=\"M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1\" /><path d=\"M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1\" />",
        validate: "<circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"m16 9-5.5 5.5L8 12\" />",
        test: "<path d=\"M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z\" />",
        export: "<path d=\"M12 15V3\" /><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /><path d=\"m7 10 5 5 5-5\" />",
        save: "<path d=\"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\" /><path d=\"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7\" /><path d=\"M7 3v4a1 1 0 0 0 1 1h7\" />",
        versions: "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\" /><path d=\"M3 3v5h5\" /><path d=\"M12 7v5l4 2\" />",
        runs: "<path d=\"M13 5h8\" /><path d=\"M13 12h8\" /><path d=\"M13 19h8\" /><path d=\"m3 17 2 2 4-4\" /><path d=\"m3 7 2 2 4-4\" />",
        library: "<rect width=\"8\" height=\"18\" x=\"3\" y=\"3\" rx=\"1\" /><path d=\"M7 3v18\" /><path d=\"M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z\" />",
        new: "<path d=\"M5 12h14\" /><path d=\"M12 5v14\" />",
        import: "<path d=\"M12 3v12\" /><path d=\"m17 8-5-5-5 5\" /><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" />",
        refresh: "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\" /><path d=\"M21 3v5h-5\" /><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\" /><path d=\"M8 16H3v5\" />",
        folder: "<path d=\"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z\" />",
        edit: "<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\" /><path d=\"m15 5 4 4\" />",
        move: "<path d=\"M2 13h8\" /><path d=\"M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1\" /><path d=\"m7 16 3-3-3-3\" />",
        publish: "<path d=\"M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z\" /><path d=\"M20.7 3.3 9.34 14.66\" />",
        back: "<path d=\"m12 19-7-7 7-7\" /><path d=\"M19 12H5\" />",
        search: "<path d=\"m21 21-4.34-4.34\" /><circle cx=\"11\" cy=\"11\" r=\"8\" />",
        workflow: "<rect width=\"8\" height=\"8\" x=\"3\" y=\"3\" rx=\"2\" /><path d=\"M7 11v4a2 2 0 0 0 2 2h4\" /><rect width=\"8\" height=\"8\" x=\"13\" y=\"13\" rx=\"2\" />",
        close: "<path d=\"M18 6 6 18\" /><path d=\"m6 6 12 12\" />",
        more: "<circle cx=\"12\" cy=\"12\" r=\"1\" /><circle cx=\"19\" cy=\"12\" r=\"1\" /><circle cx=\"5\" cy=\"12\" r=\"1\" />",
        chevron: "<path d=\"m6 9 6 6 6-6\" />",
        view: "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\" /><circle cx=\"12\" cy=\"12\" r=\"3\" />",
        minimap: "<path d=\"M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z\" /><path d=\"M15 5.764v15\" /><path d=\"M9 3.236v15\" />",
        play: "<path d=\"M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z\" />",
        users: "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\" /><path d=\"M16 3.128a4 4 0 0 1 0 7.744\" /><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\" /><circle cx=\"9\" cy=\"7\" r=\"4\" />",
        book: "<path d=\"M12 5v16\" /><path d=\"M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z\" />",
        lock: "<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\" /><path d=\"M7 11V7a5 5 0 0 1 10 0v4\" />"
    };
    function icon(name) {
        if (!Object.prototype.hasOwnProperty.call(ICONS, name)) { return ''; }
        return '<svg class="iris-awf-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round" aria-hidden="true" focusable="false">' + ICONS[name] + '</svg>';
    }
    /* what each node does, in the palette (each type written out) */
    function blurb(type) { return C.blurb(type); }
    var BAD_PORT = /^(error|no|timed_out|failed)$/, GOOD_PORT = /^(yes|ok|answered)$/;
    var DATA_TYPES = {gather: true, find_related: true, http: true};    // what an AI step's "data from" can name
    /* a node's help term (each key written out: the glossary check reads them) */
    function nodeHelp(type) {
        if (!window.IrisHelp) { return ''; }
        switch (type) {
        case 'trigger': return IrisHelp.icon('ai_workflows.trigger');
        case 'gather': return IrisHelp.icon('ai_workflows.gather');
        case 'find_related': return IrisHelp.icon('ai_workflows.find_related');
        case 'ai': return IrisHelp.icon('ai_workflows.ai_step');
        case 'condition': return IrisHelp.icon('ai_workflows.condition');
        case 'suggest': return IrisHelp.icon('ai_workflows.suggest');
        case 'ask': return IrisHelp.icon('ai_workflows.ask');
        case 'http': return IrisHelp.icon('ai_workflows.http');
        case 'notify': return IrisHelp.icon('ai_workflows.notify');
        case 'delay': return IrisHelp.icon('ai_workflows.delay');
        case 'run_workflow': return IrisHelp.icon('ai_workflows.run_workflow');
        }
        return '';
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    /* A number written into an attribute (maxlength, min, max). The limits come from the vocabulary, JSON the page carries
       in a script element: each one is read back as digits through parseInt before it reaches markup, and anything else
       counts as absent (the fallback), so what is written is a whole number or the fallback, whatever the page held. */
    function whole(v, fallback) {
        var s = String(v == null ? '' : v);
        return /^\d{1,15}$/.test(s) ? parseInt(s, 10) : fallback;
    }

    /* Each editor on the page numbers its element ids from its own base (the Versions tab shows a second editor beside
       the first): a count, never a random number, so two editors can never share an id. */
    var editorCount = 0;
    function create(host, opts) {
        opts = opts || {};
        var V = opts.vocab || {}, T = C.types(V), L = V.limits || {};
        var ro = !!opts.readOnly;
        function people() { var p = typeof opts.people === 'function' ? opts.people() : opts.people; return Array.isArray(p) ? p : null; }
        function workflows() { var w = typeof opts.workflows === 'function' ? opts.workflows() : opts.workflows; return Array.isArray(w) ? w : []; }
        function selfId() { return typeof opts.selfId === 'function' ? opts.selfId() : (opts.selfId || null); }
        var E = {graph: {nodes: [], edges: []}, sel: [], edge: null, problems: [], z: 1, px: 0, py: 0,
            hist: C.history(100), clip: null, drag: null, els: {}, panelFor: null, destroyed: false};
        editorCount += 1;
        var idBase = 'awfe' + editorCount;

        function toolBtn(tool, label, keys) {
            return '<button type="button" class="iris-awf-tb" data-tool="' + esc(tool) + '" title="' + esc(label + (keys ? ' (' + keys + ')' : '')) +
                '" aria-label="' + esc(label) + '">' + icon(tool) + '</button>';
        }
        function paletteHtml() {
            return '<div class="iris-awf-palette" role="toolbar" aria-orientation="vertical" aria-label="Add a node">' +
                '<div class="iris-awf-palette-h">Nodes</div>' +
                '<div class="iris-awf-palfind">' + icon('search') + '<input type="search" class="form-control form-control-sm" id="' + idBase +
                '-palfind" placeholder="Search nodes" aria-label="Search the nodes" autocomplete="off"></div>' +
                C.groups(V).map(function (g) {
                    return '<div class="iris-awf-palg" data-group="' + esc(g.key) + '"><div class="iris-awf-palgh">' + esc(g.label) + '</div>' +
                        g.types.map(function (t) {
                            return '<button type="button" class="iris-awf-pal" data-add="' + esc(t.name) + '" data-search="' +
                                esc((t.label + ' ' + t.name + ' ' + blurb(t.name) + ' ' + g.label).toLowerCase()) + '" title="' +
                                esc('Add ' + t.label + (t.name === 'trigger' ? ' (one per workflow)' : '') + ': click, or drag onto the canvas') + '">' +
                                '<span class="iris-awf-ico t-' + esc(t.name) + '" aria-hidden="true">' + icon(t.name) + '</span>' +
                                '<span class="iris-awf-pall"><span class="iris-awf-paln">' + esc(t.label) + '</span><span class="iris-awf-palb">' +
                                esc(blurb(t.name)) + '</span></span></button>';
                        }).join('') + '</div>';
                }).join('') + '<p class="iris-awf-palnone" hidden>No node matches.</p></div>';
        }
        function marker(id, cls) {
            return '<marker id="' + id + '" class="' + cls + '" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="' + ARROW + '" markerHeight="' + ARROW +
                '" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z"></path></marker>';
        }
        host.innerHTML =
            '<div class="iris-awf-ed' + (ro ? ' iris-awf-ro' : '') + '">' +
            (ro ? '' : paletteHtml()) +
            '<div class="iris-awf-main">' +
            '<div class="iris-awf-canvas" tabindex="-1" aria-label="Workflow canvas" id="' + idBase + '-canvas">' +
            '<div class="iris-awf-layer"><svg class="iris-awf-edges" aria-hidden="true"><defs>' + marker(idBase + '-arr', 'm-plain') +
            marker(idBase + '-arr-ok', 'm-ok') + marker(idBase + '-arr-bad', 'm-bad') + marker(idBase + '-arr-sel', 'm-sel') + '</defs>' +
            '<g class="iris-awf-eg"></g></svg><div class="iris-awf-nodes" role="list" aria-label="Nodes"></div></div>' +
            '<svg class="iris-awf-wire" aria-hidden="true"><path></path></svg>' +
            '<div class="iris-awf-empty" hidden>' + (ro ? 'This version holds no nodes.' : 'Add a Trigger from the list on the left to start: click it, or drag it here.') + '</div>' +
            (ro ? '' : '<div class="iris-awf-tools iris-awf-tools-edit" role="toolbar" aria-label="Edit">' +
                toolBtn('undo', 'Undo', 'Ctrl+Z') + toolBtn('redo', 'Redo', 'Ctrl+Y') + '<span class="iris-awf-sep"></span>' +
                toolBtn('copy', 'Copy', 'Ctrl+C') + toolBtn('cut', 'Cut', 'Ctrl+X') + toolBtn('duplicate', 'Duplicate', 'Ctrl+D') +
                toolBtn('paste', 'Paste', 'Ctrl+V') + toolBtn('delete', 'Delete what is chosen', 'Delete') + '<span class="iris-awf-sep"></span>' +
                toolBtn('layout', 'Arrange: place every node in steps from the trigger') + '</div>' +
                '<div class="iris-awf-tools iris-awf-tools-dir" role="group" aria-label="Direction">' +
                '<button type="button" class="iris-awf-tb iris-awf-tbt" data-tool="lr" aria-pressed="true" title="Left to right: the cards placed again">' + icon('lr') + '<span>Left to right</span></button>' +
                '<button type="button" class="iris-awf-tb iris-awf-tbt" data-tool="tb" aria-pressed="false" title="Top to bottom: the cards placed again">' + icon('tb') + '<span>Top to bottom</span></button></div>') +
            '<div class="iris-awf-tools iris-awf-tools-zoom" role="toolbar" aria-label="Zoom">' + toolBtn('out', 'Zoom out') +
            '<span class="iris-awf-zoom" aria-live="polite">100%</span>' + toolBtn('in', 'Zoom in') + toolBtn('fit', 'Show the whole workflow') +
            '<button type="button" class="iris-awf-tb" data-tool="minimap" aria-pressed="true" title="The minimap" aria-label="The minimap">' + icon('minimap') + '</button></div>' +
            '<div class="iris-awf-minimap" title="The whole workflow: click or drag to move the view"><svg width="' + MINI_W + '" height="' + MINI_H +
            '" aria-hidden="true"></svg></div>' +
            '</div></div>' +
            '<aside class="iris-awf-panel" aria-label="The chosen node" aria-live="polite"></aside></div>';
        var root = host.querySelector('.iris-awf-ed');
        var canvas = root.querySelector('.iris-awf-canvas');
        var layer = root.querySelector('.iris-awf-layer');
        var svg = root.querySelector('.iris-awf-edges .iris-awf-eg');
        var box = root.querySelector('.iris-awf-nodes');
        var wire = root.querySelector('.iris-awf-wire');
        var panel = root.querySelector('.iris-awf-panel');
        var mini = root.querySelector('.iris-awf-minimap');
        var miniSvg = mini.querySelector('svg');

        /* ------------------------------------------------------------------ the model */
        function text() { return JSON.stringify(E.graph); }
        function before(key) { if (!ro) { E.hist.record(text(), key); } }
        function changed(kind) {
            tools();
            if (opts.onChange) { opts.onChange(kind || 'graph'); }
        }
        function message(t, ok) { if (opts.onMessage) { opts.onMessage(t, !!ok); } }
        function dir() { return C.directionOf(E.graph); }
        function nodeOf(id) { return C.node(E.graph, id); }
        function typeLabel(t) { return T[t] ? T[t].label : t; }
        function nodeName(n) { return n ? (n.label || typeLabel(n.type)) : ''; }
        function problemsOf(id) { return E.problems.filter(function (p) { return p.node === id; }); }
        function worst(list) {
            var w = null;
            list.forEach(function (p) { if (w === null || C.levelRank(p.level) < C.levelRank(w)) { w = p.level; } });
            return w;
        }

        /* ------------------------------------------------------------------ drawing */
        function nodeHtml(n) {
            var t = T[n.type] || {label: n.type, ports: [], executed: true};
            var probs = problemsOf(n.id), lvl = worst(probs);
            var chosen = E.sel.indexOf(n.id) >= 0;
            var ports = t.ports.map(function (p) {
                return '<div class="iris-awf-out p-' + esc(p) + '"><span class="iris-awf-outl">' + esc(C.portLabel(p)) + '</span><button type="button" class="iris-awf-port p-' + esc(p) +
                    '" data-port="' + esc(p) + '" tabindex="-1" aria-label="' + esc('Output ' + C.portLabel(p) + ' of ' + nodeName(n)) +
                    '" title="' + esc('Drag onto a node to connect "' + C.portLabel(p) + '"') + '"></button></div>';
            }).join('');
            return '<div class="iris-awf-node t-' + esc(n.type) + (chosen ? ' is-sel' : '') + (lvl ? ' has-' + esc(lvl) : '') +
                '" role="listitem" tabindex="0" data-node="' + esc(n.id) + '" style="left:' + (Number(n.x) || 0) + 'px;top:' + (Number(n.y) || 0) +
                'px" aria-label="' + esc(typeLabel(n.type) + (n.label ? ': ' + n.label : '') + ' (' + n.id + ')' +
                    (probs.length ? ', ' + probs.length + ' problem' + (probs.length === 1 ? '' : 's') : '')) + '" aria-selected="' + chosen + '">' +
                (t.executed && n.type !== 'trigger' ? '<span class="iris-awf-in" aria-hidden="true"></span>' : '') +
                '<div class="iris-awf-nh"><span class="iris-awf-ico t-' + esc(n.type) + '" aria-hidden="true">' + icon(n.type) + '</span>' +
                '<span class="iris-awf-ntt"><span class="iris-awf-nk">' + esc(typeLabel(n.type)) + '</span><span class="iris-awf-nt">' + esc(nodeName(n)) + '</span></span>' +
                (lvl ? '<span class="iris-awf-mark ' + esc(lvl) + '" title="' + esc(probs.map(function (p) { return p.message; }).join('\n')) + '">' +
                    (lvl === 'warning' ? '!' : '●') + '</span>' : '') + '</div>' +
                '<div class="iris-awf-ns">' + esc(C.summary(n, V)) + '</div>' +
                '<div class="iris-awf-nid">' + esc(n.type === 'note' ? '' : n.id) + '</div>' +
                (ports ? '<div class="iris-awf-outs">' + ports + '</div>' : '') + '</div>';
        }
        function draw() {
            var keep = document.activeElement && box.contains(document.activeElement) ? document.activeElement.getAttribute('data-node') : null;
            root.classList.toggle('dir-tb', dir() === 'TB');               // before the cards: where their ports sit is the stylesheet's
            box.innerHTML = E.graph.nodes.map(nodeHtml).join('');
            E.els = Object.create(null);
            Array.prototype.forEach.call(box.querySelectorAll('[data-node]'), function (el) { E.els[el.getAttribute('data-node')] = el; });
            root.querySelector('.iris-awf-empty').hidden = E.graph.nodes.length > 0;
            edges();
            if (keep && E.els[keep]) { E.els[keep].focus({preventScroll: true}); }
            tools();
        }
        /* where an element sits inside its card, in the layer's pixels (offsets ignore the zoom's transform) */
        function offsetIn(el, card) {
            var x = 0, y = 0, e = el;
            while (e && e !== card) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
            return e === card ? {x: x, y: y} : null;
        }
        function portEl(el, port) {
            var hit = null;
            Array.prototype.forEach.call(el.querySelectorAll('.iris-awf-port'), function (b) { if (!hit && b.getAttribute('data-port') === port) { hit = b; } });
            return hit;
        }
        function outPoint(id, port) {
            var el = E.els[id], n = nodeOf(id);
            if (!el || !n) { return null; }
            var b = portEl(el, port), o = b ? offsetIn(b, el) : null;
            if (!o) { return null; }
            return {x: n.x + o.x + b.offsetWidth / 2, y: n.y + o.y + b.offsetHeight / 2};
        }
        function inPoint(id) {
            var el = E.els[id], n = nodeOf(id);
            if (!n) { return null; }
            var dot = el ? el.querySelector('.iris-awf-in') : null, o = dot ? offsetIn(dot, el) : null;
            if (o) { return {x: n.x + o.x + dot.offsetWidth / 2, y: n.y + o.y + dot.offsetHeight / 2}; }
            return dir() === 'TB' ? {x: n.x + (el ? el.offsetWidth : NODE_W) / 2, y: n.y} : {x: n.x, y: n.y + 24};
        }
        /* a curve leaving down (top to bottom) or right (left to right) and arriving the same way */
        function curve(a, b) {
            if (dir() === 'TB') {
                var dy = Math.max(40, Math.abs(b.y - a.y) / 2);
                return 'M' + a.x + ' ' + a.y + ' C' + a.x + ' ' + (a.y + dy) + ' ' + b.x + ' ' + (b.y - dy) + ' ' + b.x + ' ' + b.y;
            }
            var dx = Math.max(40, Math.abs(b.x - a.x) / 2);
            return 'M' + a.x + ' ' + a.y + ' C' + (a.x + dx) + ' ' + a.y + ' ' + (b.x - dx) + ' ' + b.y + ' ' + b.x + ' ' + b.y;
        }
        /* the line stops short of the input so its arrow shows beside it */
        function short(b) { return dir() === 'TB' ? {x: b.x, y: b.y - ARROW - 6} : {x: b.x - ARROW - 6, y: b.y}; }
        function markerOf(port, on) {
            if (on) { return idBase + '-arr-sel'; }
            return idBase + (BAD_PORT.test(port) ? '-arr-bad' : GOOD_PORT.test(port) ? '-arr-ok' : '-arr');
        }
        function edges() {
            var out = '';
            E.graph.edges.forEach(function (e, i) {
                var a = outPoint(e.from, e.port), b = inPoint(e.to);
                if (!a || !b) { return; }
                var d = curve(a, short(b)), on = E.edge !== null && E.edge === i;
                out += '<g class="iris-awf-edge p-' + esc(e.port) + (on ? ' is-sel' : '') + '" data-edge="' + i + '">' +
                    '<path class="hit" d="' + d + '"></path><path class="line" d="' + d + '" marker-end="url(#' + markerOf(e.port, on) + ')"></path></g>';
            });
            svg.innerHTML = out;
            miniSoon();
        }
        function place() {
            layer.style.transform = 'translate(' + E.px + 'px,' + E.py + 'px) scale(' + E.z + ')';
            root.querySelector('.iris-awf-zoom').textContent = Math.round(E.z * 100) + '%';
            miniSoon();
        }
        /* ------------------------------------------------------------------ the minimap */
        function bounds() {
            var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            E.graph.nodes.forEach(function (n) {
                var el = E.els[n.id];
                x0 = Math.min(x0, n.x);
                y0 = Math.min(y0, n.y);
                x1 = Math.max(x1, n.x + (el ? el.offsetWidth : NODE_W));
                y1 = Math.max(y1, n.y + (el ? el.offsetHeight : 110));
            });
            return {x0: x0, y0: y0, x1: x1, y1: y1};
        }
        function miniSoon() {
            if (E.miniRaf || E.destroyed) { return; }
            var later = function () { E.miniRaf = 0; if (!E.destroyed) { drawMini(); } };
            E.miniRaf = window.requestAnimationFrame ? window.requestAnimationFrame(later) : setTimeout(later, 16);   // called on window
        }
        function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
        function drawMini() {
            var r = canvas.getBoundingClientRect();
            mini.hidden = E.miniOff || !E.graph.nodes.length;
            if (mini.hidden || !r.width) { E.mini = null; return; }
            var b = bounds();
            var v = {x0: -E.px / E.z, y0: -E.py / E.z, x1: (r.width - E.px) / E.z, y1: (r.height - E.py) / E.z};
            var x0 = Math.min(b.x0, v.x0) - 40, y0 = Math.min(b.y0, v.y0) - 40, x1 = Math.max(b.x1, v.x1) + 40, y1 = Math.max(b.y1, v.y1) + 40;
            var sc = Math.min(MINI_W / Math.max(1, x1 - x0), MINI_H / Math.max(1, y1 - y0));
            var ox = (MINI_W - (x1 - x0) * sc) / 2 - x0 * sc, oy = (MINI_H - (y1 - y0) * sc) / 2 - y0 * sc;
            E.mini = {sc: sc, ox: ox, oy: oy};
            var out = E.graph.nodes.map(function (n) {
                var el = E.els[n.id], w = (el ? el.offsetWidth : NODE_W) * sc, h = (el ? el.offsetHeight : 110) * sc;
                return '<rect class="t-' + esc(n.type) + (E.sel.indexOf(n.id) >= 0 ? ' is-sel' : '') + '" x="' + f1(n.x * sc + ox) + '" y="' + f1(n.y * sc + oy) +
                    '" width="' + f1(Math.max(2, w)) + '" height="' + f1(Math.max(2, h)) + '" rx="2"></rect>';
            }).join('');
            out += '<rect class="iris-awf-mview" x="' + f1(v.x0 * sc + ox) + '" y="' + f1(v.y0 * sc + oy) + '" width="' + f1((v.x1 - v.x0) * sc) +
                '" height="' + f1((v.y1 - v.y0) * sc) + '"></rect>';
            miniSvg.innerHTML = out;
        }
        /* a point of the minimap becomes the middle of the view */
        function miniTo(ev) {
            if (!E.mini) { return; }
            var mr = miniSvg.getBoundingClientRect(), r = canvas.getBoundingClientRect();
            var lx = (ev.clientX - mr.left - E.mini.ox) / E.mini.sc, ly = (ev.clientY - mr.top - E.mini.oy) / E.mini.sc;
            E.px = r.width / 2 - lx * E.z;
            E.py = r.height / 2 - ly * E.z;
            place();
        }
        function onMiniDown(ev) {
            if (ev.button !== 0) { return; }
            ev.preventDefault();
            ev.stopPropagation();
            E.miniDrag = true;
            try { mini.setPointerCapture(ev.pointerId); } catch (e) { /* no capture: the move still works over the minimap */ }
            miniTo(ev);
        }
        function onMiniMove(ev) { if (E.miniDrag) { miniTo(ev); } }
        function onMiniUp(ev) {
            E.miniDrag = false;
            try { mini.releasePointerCapture(ev.pointerId); } catch (e) { /* released already */ }
        }
        function tools() {
            var m = root.querySelector('[data-tool="minimap"]');
            if (m) { m.setAttribute('aria-pressed', String(!E.miniOff)); }
            if (ro) { return; }
            var none = !E.sel.length;
            [['undo', !E.hist.canUndo()], ['redo', !E.hist.canRedo()], ['delete', none && E.edge === null], ['copy', none], ['cut', none],
                ['duplicate', none], ['paste', !E.clip]].forEach(function (x) {
                var b = root.querySelector('.iris-awf-tools [data-tool="' + x[0] + '"]');
                if (b) { b.disabled = x[1]; }
            });
            ['lr', 'tb'].forEach(function (k) {
                var b = root.querySelector('[data-tool="' + k + '"]');
                if (b) { b.setAttribute('aria-pressed', String(dir() === k.toUpperCase())); }
            });
            Array.prototype.forEach.call(root.querySelectorAll('[data-add="trigger"]'), function (b) {
                b.disabled = E.graph.nodes.some(function (n) { return n.type === 'trigger'; });
            });
        }
        function redrawNode(id) {
            var n = nodeOf(id), el = E.els[id];
            if (!n || !el) { draw(); return; }
            var focused = document.activeElement === el;
            var tmp = document.createElement('div');
            tmp.innerHTML = nodeHtml(n);
            var fresh = tmp.firstChild;
            el.parentNode.replaceChild(fresh, el);
            E.els[id] = fresh;
            if (focused) { fresh.focus({preventScroll: true}); }
            edges();
        }

        /* ------------------------------------------------------------------ choosing */
        function select(ids, keepPanel) {
            E.sel = ids.filter(function (id) { return !!nodeOf(id); });
            E.edge = null;
            Array.prototype.forEach.call(box.querySelectorAll('[data-node]'), function (el) {
                var on = E.sel.indexOf(el.getAttribute('data-node')) >= 0;
                el.classList.toggle('is-sel', on);
                el.setAttribute('aria-selected', String(on));
            });
            edges();
            tools();
            if (!keepPanel) { drawPanel(); }
        }
        function primary() { return E.sel.length ? nodeOf(E.sel[E.sel.length - 1]) : null; }

        /* ------------------------------------------------------------------ changes */
        function addNode(type, x, y) {
            if (ro) { return null; }
            if (x === undefined) {                                   // where the eye is: the canvas's middle, moved on
                var r = canvas.getBoundingClientRect();
                x = (r.width / 2 - E.px) / E.z - NODE_W / 2 + (E.graph.nodes.length % 5) * 16;
                y = (r.height / 3 - E.py) / E.z + (E.graph.nodes.length % 5) * 16;
            }
            var snap = text();
            var res = C.addNode(E.graph, type, x, y, V);
            if (res.error) { message(res.error); return null; }
            E.hist.record(snap);
            draw();
            select([res.node.id]);
            changed();
            if (E.els[res.node.id]) { E.els[res.node.id].focus({preventScroll: true}); }
            return res.node.id;
        }
        function remove() {
            if (ro) { return; }
            if (E.edge !== null && E.graph.edges[E.edge]) {
                before();
                C.disconnect(E.graph, E.graph.edges[E.edge]);
                E.edge = null;
                draw();
                drawPanel();
                changed();
                return;
            }
            if (!E.sel.length) { return; }
            before();
            C.removeNodes(E.graph, E.sel);
            E.sel = [];
            draw();
            drawPanel();
            changed();
            canvas.focus({preventScroll: true});
        }
        function moveBy(dx, dy) {
            if (ro || !E.sel.length) { return; }
            before('keys:' + E.sel.join(','));
            var moved = false;
            E.sel.forEach(function (id) { var n = nodeOf(id); if (n && C.moveNode(E.graph, id, n.x + dx, n.y + dy)) { moved = true; } });
            if (!moved) { return; }
            E.sel.forEach(function (id) {
                var n = nodeOf(id), el = E.els[id];
                if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
            });
            edges();
            changed('move');
        }
        function connect(from, port, to) {
            if (ro) { return false; }
            var why = C.canConnect(E.graph, from, port, to, V);
            if (why) { message(why); return false; }
            before();
            C.connect(E.graph, from, port, to, V);
            edges();
            redrawNode(from);
            if (E.panelFor) { drawPanel(); }
            changed();
            return true;
        }
        function copy() {
            if (!E.sel.length) { return; }
            E.clip = C.copy(E.graph, E.sel);
            tools();
            message(E.sel.length === 1 ? 'Copied 1 node.' : 'Copied ' + E.sel.length + ' nodes.', true);
        }
        function cut() {
            if (ro || !E.sel.length) { return; }
            var count = E.sel.length;
            E.clip = C.copy(E.graph, E.sel);
            remove();
            message(count === 1 ? 'Cut 1 node: Paste puts it back.' : 'Cut ' + count + ' nodes: Paste puts them back.', true);
        }
        /* a copy of what is chosen beside it; the clipboard is left as it was */
        function duplicate() {
            if (ro || !E.sel.length) { return; }
            var snap = text();
            var res = C.paste(E.graph, C.copy(E.graph, E.sel), V, 32, 32);
            if (!res.ids.length) { message(res.error === 'Nothing to paste.' || !res.error ? 'Nothing could be duplicated (a workflow has one trigger).' : res.error); return; }
            E.hist.record(snap);
            draw();
            select(res.ids);
            changed();
            if (res.skipped) { message(res.skipped + ' node' + (res.skipped === 1 ? ' was' : 's were') + ' left out (a workflow has one trigger).'); }
        }
        function setDirection(d) {
            if (ro || (d !== 'LR' && d !== 'TB') || dir() === d) { return; }
            before();
            if (d === 'TB') { E.graph.direction = 'TB'; } else { delete E.graph.direction; }
            C.layout(E.graph, V, d);
            draw();
            drawPanel();
            fit(READABLE);
            changed();
        }
        function paste() {
            if (ro || !E.clip) { return; }
            var snap = text();
            var res = C.paste(E.graph, E.clip, V, 32, 32);
            if (!res.ids.length) { message(res.error || 'Nothing could be pasted (a workflow has one trigger).'); return; }
            E.hist.record(snap);
            E.clip = C.copy(E.graph, res.ids);                       // a second paste lands below the first
            draw();
            select(res.ids);
            changed();
            if (res.skipped) { message(res.skipped + ' node' + (res.skipped === 1 ? ' was' : 's were') + ' left out (a workflow has one trigger).'); }
        }
        function restore(snapshot) {
            if (snapshot === null) { return; }
            E.graph = JSON.parse(snapshot);
            E.sel = E.sel.filter(function (id) { return !!nodeOf(id); });
            E.edge = null;
            draw();
            drawPanel();
            changed();
        }
        function undo() { if (!ro) { restore(E.hist.back(text())); } }
        function redo() { if (!ro) { restore(E.hist.forward(text())); } }

        /* ------------------------------------------------------------------ view */
        function zoomAt(f, cx, cy) {
            var nz = clamp(E.z * f, ZMIN, ZMAX);
            if (nz === E.z) { return; }
            var r = canvas.getBoundingClientRect();
            if (cx === undefined) { cx = r.width / 2; cy = r.height / 2; }
            E.px = cx - (cx - E.px) * nz / E.z;
            E.py = cy - (cy - E.py) * nz / E.z;
            E.z = nz;
            place();
        }
        /* the whole graph in view; with `min`, no smaller than that zoom: a graph larger than the view then shows from its
           start (its left, or its top) */
        function fit(min) {
            var r = canvas.getBoundingClientRect();
            if (!E.graph.nodes.length || !r.width) { E.z = 1; E.px = 0; E.py = 0; place(); return; }
            var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            E.graph.nodes.forEach(function (n) {
                var el = E.els[n.id];
                x0 = Math.min(x0, n.x);
                y0 = Math.min(y0, n.y);
                x1 = Math.max(x1, n.x + (el ? el.offsetWidth : NODE_W));
                y1 = Math.max(y1, n.y + (el ? el.offsetHeight : 110));
            });
            var pad = 56, low = typeof min === 'number' ? clamp(min, ZMIN, 1) : ZMIN;
            E.z = clamp(Math.min((r.width - 2 * pad) / Math.max(1, x1 - x0), (r.height - 2 * pad) / Math.max(1, y1 - y0), 1), low, ZMAX);
            E.px = (x1 - x0) * E.z <= r.width - 2 * pad ? (r.width - (x1 - x0) * E.z) / 2 - x0 * E.z : pad - x0 * E.z;
            E.py = (y1 - y0) * E.z <= r.height - 2 * pad ? (r.height - (y1 - y0) * E.z) / 2 - y0 * E.z : pad - y0 * E.z;
            place();
        }
        function toLayer(ev) {
            var r = canvas.getBoundingClientRect();
            return {x: (ev.clientX - r.left - E.px) / E.z, y: (ev.clientY - r.top - E.py) / E.z};
        }
        function reveal(id) {                                        // a box the keyboard reached is brought into view
            var n = nodeOf(id), el = E.els[id], r = canvas.getBoundingClientRect();
            if (!n || !el || !r.width) { return; }
            var x = n.x * E.z + E.px, y = n.y * E.z + E.py, w = el.offsetWidth * E.z, h = el.offsetHeight * E.z;
            if (x < 10) { E.px += 10 - x; } else if (x + w > r.width - 10) { E.px -= x + w - r.width + 10; }
            if (y < 10) { E.py += 10 - y; } else if (y + h > r.height - 10) { E.py -= y + h - r.height + 10; }
            place();
        }

        /* ------------------------------------------------------------------ the mouse */
        function onDown(ev) {
            if (ev.button !== 0) { return; }
            if (ev.target.closest('.iris-awf-tools, .iris-awf-minimap')) { return; }    // their own buttons and drags
            E.downAt = Date.now();                                   // the focus a click gives a box is not a keyboard move
            var port = ev.target.closest('.iris-awf-port');
            var el = ev.target.closest('[data-node]');
            var edge = ev.target.closest('[data-edge]');
            if (port && el && !ro) {
                ev.preventDefault();
                var from = el.getAttribute('data-node'), p = port.getAttribute('data-port');
                E.drag = {kind: 'wire', from: from, port: p, start: outPoint(from, p)};
                canvas.setPointerCapture(ev.pointerId);
                return;
            }
            if (el) {
                var id = el.getAttribute('data-node');
                if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
                    var at = E.sel.indexOf(id);
                    select(at >= 0 ? E.sel.filter(function (x) { return x !== id; }) : E.sel.concat([id]));
                    return;
                }
                if (E.sel.indexOf(id) < 0) { select([id]); } else if (E.sel[E.sel.length - 1] !== id) {
                    E.sel = E.sel.filter(function (x) { return x !== id; }).concat([id]);
                    drawPanel();
                }
                if (ro) { return; }
                var p0 = toLayer(ev);
                E.drag = {kind: 'move', x: p0.x, y: p0.y, moved: false, snap: text(), start: E.sel.map(function (x) {
                    var n = nodeOf(x);
                    return {id: x, x: n.x, y: n.y};
                })};
                canvas.setPointerCapture(ev.pointerId);
                return;
            }
            if (edge) {
                E.sel = [];
                select([], true);
                E.edge = parseInt(edge.getAttribute('data-edge'), 10);
                edges();
                tools();
                drawPanel();
                canvas.focus({preventScroll: true});
                return;
            }
            if (ev.target.closest('.iris-awf-canvas')) {
                if (E.sel.length || E.edge !== null) { select([]); }
                E.drag = {kind: 'pan', cx: ev.clientX, cy: ev.clientY, px: E.px, py: E.py};
                canvas.setPointerCapture(ev.pointerId);
                canvas.focus({preventScroll: true});
            }
        }
        function onMove(ev) {
            var d = E.drag;
            if (!d) { return; }
            if (d.kind === 'pan') {
                E.px = d.px + ev.clientX - d.cx;
                E.py = d.py + ev.clientY - d.cy;
                place();
            } else if (d.kind === 'move') {
                var p = toLayer(ev), dx = p.x - d.x, dy = p.y - d.y;
                if (!d.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) { return; }
                if (!d.moved) { E.hist.record(d.snap); E.hist.seal(); d.moved = true; }
                d.start.forEach(function (s) {
                    var n = nodeOf(s.id), el = E.els[s.id];
                    if (!n || !el) { return; }
                    C.moveNode(E.graph, s.id, s.x + dx, s.y + dy);
                    el.style.left = n.x + 'px';
                    el.style.top = n.y + 'px';
                });
                edges();
            } else if (d.kind === 'wire' && d.start) {
                var q = toLayer(ev), path = wire.querySelector('path');
                wire.style.transform = layer.style.transform;
                path.setAttribute('d', curve(d.start, q));
                wire.classList.add('on');
                var over = document.elementFromPoint(ev.clientX, ev.clientY);
                var target = over && over.closest ? over.closest('[data-node]') : null;
                Array.prototype.forEach.call(box.querySelectorAll('.is-target, .is-refused'), function (x) { x.classList.remove('is-target', 'is-refused'); });
                if (target && box.contains(target)) {
                    var ok = !C.canConnect(E.graph, d.from, d.port, target.getAttribute('data-node'), V);
                    target.classList.add(ok ? 'is-target' : 'is-refused');
                }
            }
        }
        function onUp(ev) {
            var d = E.drag;
            E.drag = null;
            if (!d) { return; }
            try { canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* released already */ }
            if (d.kind === 'move' && d.moved) { changed('move'); }
            if (d.kind === 'wire') {
                wire.classList.remove('on');
                Array.prototype.forEach.call(box.querySelectorAll('.is-target, .is-refused'), function (x) { x.classList.remove('is-target', 'is-refused'); });
                var over = document.elementFromPoint(ev.clientX, ev.clientY);
                var target = over && over.closest ? over.closest('[data-node]') : null;
                if (target && box.contains(target)) { connect(d.from, d.port, target.getAttribute('data-node')); }
            }
        }
        /* a palette entry dragged onto the canvas lands where it is dropped; a click (no drag) adds it in the view */
        function overCanvas(ev) {
            var r = canvas.getBoundingClientRect();
            return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
        }
        function onPalDown(ev) {
            var b = ev.target.closest('[data-add]');
            if (!b || ro || b.disabled || ev.button !== 0) { return; }
            E.pal = {type: b.getAttribute('data-add'), x: ev.clientX, y: ev.clientY, moved: false, btn: b, ghost: null};
            try { b.setPointerCapture(ev.pointerId); } catch (e) { /* no capture: a drag outside the button is not seen */ }
        }
        function onPalMove(ev) {
            var d = E.pal;
            if (!d) { return; }
            if (!d.moved && Math.abs(ev.clientX - d.x) < 5 && Math.abs(ev.clientY - d.y) < 5) { return; }
            if (!d.moved) {
                d.moved = true;
                d.ghost = document.createElement('div');
                d.ghost.className = 'iris-awf-ghost';
                d.ghost.innerHTML = '<span class="iris-awf-ico t-' + esc(d.type) + '" aria-hidden="true">' + icon(d.type) + '</span>' + esc(typeLabel(d.type));
                document.body.appendChild(d.ghost);
            }
            d.ghost.style.left = (ev.clientX + 10) + 'px';
            d.ghost.style.top = (ev.clientY + 6) + 'px';
            canvas.classList.toggle('is-drop', overCanvas(ev));
        }
        function onPalUp(ev) {
            var d = E.pal;
            E.pal = null;
            if (!d) { return; }
            try { d.btn.releasePointerCapture(ev.pointerId); } catch (e) { /* released already */ }
            if (d.ghost && d.ghost.parentNode) { d.ghost.parentNode.removeChild(d.ghost); }
            canvas.classList.remove('is-drop');
            if (!d.moved) { return; }                                   // a click: the click handler adds it
            E.palDragged = true;                                         // the click that follows the drag adds nothing
            setTimeout(function () { E.palDragged = false; }, 0);
            if (ev.type === 'pointerup' && overCanvas(ev)) {
                var p = toLayer(ev);
                addNode(d.type, p.x - NODE_W / 2, p.y - 24);
            }
        }
        function onPalFind(ev) {
            if (!ev.target.matches || !ev.target.matches('.iris-awf-palfind input')) { return; }
            var words = String(ev.target.value || '').toLowerCase().split(/\s+/).filter(Boolean), shown = 0;
            Array.prototype.forEach.call(root.querySelectorAll('.iris-awf-palg'), function (g) {
                var any = false;
                Array.prototype.forEach.call(g.querySelectorAll('[data-add]'), function (b) {
                    var hay = b.getAttribute('data-search') || '';
                    var ok = words.every(function (w) { return hay.indexOf(w) >= 0; });
                    b.hidden = !ok;
                    if (ok) { any = true; shown += 1; }
                });
                g.hidden = !any;
            });
            var none = root.querySelector('.iris-awf-palnone');
            if (none) { none.hidden = shown > 0; }
        }
        function onWheel(ev) {
            ev.preventDefault();
            var r = canvas.getBoundingClientRect();
            zoomAt(ev.deltaY < 0 ? 1.1 : 1 / 1.1, ev.clientX - r.left, ev.clientY - r.top);
        }

        /* ------------------------------------------------------------------ the keyboard */
        function onKey(ev) {
            var t = ev.target;
            if (t.closest && t.closest('input, textarea, select')) { return; }
            var mod = ev.ctrlKey || ev.metaKey, k = ev.key;
            if (mod && (k === 'z' || k === 'Z') && !ev.shiftKey) { ev.preventDefault(); undo(); return; }
            if (mod && (k === 'y' || k === 'Y' || ((k === 'z' || k === 'Z') && ev.shiftKey))) { ev.preventDefault(); redo(); return; }
            if (mod && (k === 'c' || k === 'C')) { ev.preventDefault(); copy(); return; }
            if (mod && (k === 'x' || k === 'X')) { ev.preventDefault(); cut(); return; }
            if (mod && (k === 'd' || k === 'D')) { ev.preventDefault(); duplicate(); return; }
            if (mod && (k === 'v' || k === 'V')) { ev.preventDefault(); paste(); return; }
            if (mod && (k === 'a' || k === 'A')) { ev.preventDefault(); select(E.graph.nodes.map(function (n) { return n.id; })); return; }
            if (k === 'Delete' || k === 'Backspace') { if (!ro) { ev.preventDefault(); remove(); } return; }
            if (k === 'Escape') {
                if (E.drag && E.drag.kind === 'wire') { E.drag = null; wire.classList.remove('on'); return; }
                select([]);
                canvas.focus({preventScroll: true});
                return;
            }
            var arrows = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
            if (arrows.hasOwnProperty(k) && E.sel.length && !mod) {
                ev.preventDefault();
                var step = C.GRID * (ev.shiftKey ? 5 : 1);
                moveBy(arrows[k][0] * step, arrows[k][1] * step);
                reveal(E.sel[E.sel.length - 1]);
                return;
            }
            if (k === 'Enter' && t.closest && t.closest('[data-node]')) {
                ev.preventDefault();
                var first = panel.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])');
                if (first) { first.focus(); }
            }
        }
        function onFocus(ev) {
            var el = ev.target.closest && ev.target.closest('[data-node]');
            if (!el || !box.contains(el)) { return; }
            if (E.drag || Date.now() - (E.downAt || 0) < 600) { return; }
            var id = el.getAttribute('data-node');
            if (E.sel.length !== 1 || E.sel[0] !== id) { select([id]); }
            reveal(id);
        }

        /* ------------------------------------------------------------------ the panel */
        function opt(value, label, chosen) {
            return '<option value="' + esc(value) + '"' + (chosen ? ' selected' : '') + '>' + esc(label) + '</option>';
        }
        function dis() { return ro ? ' disabled' : ''; }
        function inputHtml(id, f, p, value, extra) {
            return '<input type="text" class="form-control form-control-sm" id="' + id + '" data-f="' + esc(f) + '" data-p="' + esc(p) + '" value="' +
                esc(value == null ? '' : value) + '"' + (extra || '') + dis() + '>';
        }
        function areaHtml(id, f, p, value, rows, extra) {
            return '<textarea class="form-control form-control-sm iris-awf-mono" id="' + id + '" rows="' + (rows || 3) + '" data-f="' + esc(f) +
                '" data-p="' + esc(p) + '"' + (extra || '') + dis() + '>' + esc(value == null ? '' : value) + '</textarea>';
        }
        function numHtml(id, f, p, value, lo, hi) {
            return '<input type="number" class="form-control form-control-sm iris-awf-num" id="' + id + '" data-f="' + esc(f) + '" data-p="' + esc(p) +
                '" data-kind="int" min="' + whole(lo, '') + '" max="' + whole(hi, '') + '" step="1" value="' + esc(value == null ? '' : value) + '"' + dis() + '>';
        }
        function checkHtml(id, f, p, on, label, extra) {
            return '<label class="iris-awf-check" for="' + id + '"><input type="checkbox" id="' + id + '" data-f="' + esc(f) + '" data-p="' + esc(p) +
                '" data-kind="bool"' + (on ? ' checked' : '') + (extra || '') + dis() + '> ' + esc(label) + '</label>';
        }
        function selectHtml(id, f, p, value, choices, extra) {
            return '<select class="form-control form-control-sm" id="' + id + '" data-f="' + esc(f) + '" data-p="' + esc(p) + '"' + (extra || '') + dis() + '>' +
                choices.map(function (c) { return opt(c[0], c[1], c[0] === value); }).join('') + '</select>';
        }
        function row(label, forId, control, hint) {
            return '<div class="iris-awf-fld"><label for="' + forId + '">' + esc(label) + '</label>' + control +
                (hint ? '<div class="iris-awf-hint2">' + esc(hint) + '</div>' : '') + '</div>';
        }
        var TEMPLATE_HINT = 'A template: {{ entity.name }}, {{ nodes.<id>.output.<field> }}, {{ vars.<name> }}, {{ trigger.event }}, ' +
            '{{ key(\'NAME\') }} (a plain keystore entry).';
        var KEY_HINT = 'Or {{ key(\'NAME\') }} alone: an entry of the keystore (Settings \u2192 AI \u2192 Keystore), read when the request is sent.';

        function triggerForm(n, c, pid) {
            var chosen = Array.isArray(c.events) ? c.events : [];
            var html = '<div class="iris-awf-fld" data-p="events"><div class="iris-awf-lbl">Events <span class="iris-awf-count">' + chosen.length + ' chosen</span></div>' +
                '<input type="search" class="form-control form-control-sm iris-awf-evfilter" aria-label="Find an event" placeholder="Find an event"' + dis() + '>' +
                '<div class="iris-awf-events" role="group" aria-label="Events that start the workflow">';
            (V.event_groups || []).forEach(function (g) {
                html += '<div class="iris-awf-evg" data-group="' + esc(g.key) + '"><div class="iris-awf-evgh">' + esc(g.label) + '</div>';
                g.events.forEach(function (e, i) {
                    var id = pid + '-ev-' + esc(g.key) + '-' + i;
                    html += '<label class="iris-awf-check iris-awf-ev" for="' + id + '" data-search="' + esc((e.label + ' ' + e.name).toLowerCase()) + '">' +
                        '<input type="checkbox" id="' + id + '" data-event="' + esc(e.name) + '"' + (chosen.indexOf(e.name) >= 0 ? ' checked' : '') + dis() + '> ' +
                        esc(e.label) + ' <span class="iris-awf-mono iris-awf-muted">' + esc(e.name) + '</span></label>';
                });
                html += '</div>';
            });
            html += '</div></div>';
            html += '<div class="iris-awf-fld" data-p="condition"><div class="iris-awf-lbl">Only when the event matches</div><div class="iris-awf-cond" data-cond="condition"></div></div>';
            html += '<div class="iris-awf-fld" data-p="manual">' + checkHtml(pid + '-manual', 'config.manual', 'manual', !!c.manual,
                'Somebody can run it by hand (the Run menus ticked below, and the Suggestions panel of a case or an alert)') + '</div>';
            html += row('Menu label', pid + '-ml', inputHtml(pid + '-ml', 'config.manual_label', 'manual_label', c.manual_label, ' maxlength="80" placeholder="' +
                esc(n.label || 'The workflow\'s name') + '"'), 'What the Run menus show.');
            html += menusHtml(c, pid);
            html += scheduleHtml(c, pid);
            html += '<div class="iris-awf-fld" data-p="called">' + checkHtml(pid + '-called', 'config.called', 'called', !!c.called,
                'Another workflow can run it (its Run workflow node)') + '</div>';
            return html;
        }
        // The Run menus that offer it by hand (`manual_menus`; a trigger saved before them: a case's and an alert's).
        function menusHtml(c, pid) {
            var on = Array.isArray(c.manual_menus) ? c.manual_menus : (V.menus_default || ['case', 'alert']);
            return '<div class="iris-awf-fld" data-p="manual_menus"><div class="iris-awf-lbl">Run menus ' +
                (window.IrisHelp ? IrisHelp.icon('ai_workflows.menus') : '') + '</div>' +
                '<div class="iris-awf-menus" role="group" aria-label="The Run menus that offer it">' + (V.menus || []).map(function (x) {
                    var id = pid + '-mm-' + esc(x.key);
                    return '<label class="iris-awf-check" for="' + id + '"><input type="checkbox" id="' + id + '" data-listf="manual_menus" data-item="' +
                        esc(x.key) + '"' + (on.indexOf(x.key) >= 0 ? ' checked' : '') + dis() + '> ' + esc(x.label) + '</label>';
                }).join('') + '</div><div class="iris-awf-hint2">Run on an item of a case (an asset, an IOC, a note...), it runs on that case: ' +
                'the item is trigger.object_type, trigger.object_id, trigger.object_name and trigger.data.&lt;field&gt;.</div></div>';
        }
        function scheduleHtml(c, pid) {
            var sch = isObj(c.schedule) ? c.schedule : null, SV = V.schedule || {};
            var html = '<div class="iris-awf-fld" data-p="schedule">' +
                '<label class="iris-awf-check" for="' + pid + '-sch"><input type="checkbox" id="' + pid + '-sch" data-sched="1"' + (sch ? ' checked' : '') + dis() +
                '> Runs on a schedule, on the open cases or alerts that match</label>' + (window.IrisHelp ? IrisHelp.icon('ai_workflows.schedule') : '');
            if (!sch) { return html + '</div>'; }
            var mins = (SV.minutes || [15, 30, 60, 120, 180, 240, 360, 480, 720]).map(function (m) {
                return [m, m % 60 === 0 ? (m === 60 ? 'Every hour' : 'Every ' + (m / 60) + ' hours') : 'Every ' + m + ' minutes'];
            });
            var mt = SV.max_targets || [1, 10, 50];
            html += '<div class="iris-awf-indent">' +
                row('How often', pid + '-se', selectHtml(pid + '-se', 'config.schedule.every', 'schedule.every', sch.every || 'minutes',
                    (SV.every || [{key: 'minutes', label: 'Every few minutes or hours'}, {key: 'daily', label: 'Every day at a time (UTC)'}]).map(function (x) { return [x.key, x.label]; }),
                    ' data-redraw="1"')) +
                (sch.every === 'daily'
                    ? row('At (UTC)', pid + '-sa', '<input type="time" class="form-control form-control-sm iris-awf-num" id="' + pid + '-sa" data-f="config.schedule.at" data-p="schedule.at" step="60" value="' +
                        esc(typeof sch.at === 'string' ? sch.at : (SV.at_default || '08:00')) + '"' + dis() + '>', 'Hours and minutes, UTC.')
                    : row('Interval', pid + '-sm', selectHtml(pid + '-sm', 'config.schedule.minutes', 'schedule.minutes', typeof sch.minutes === 'number' ? sch.minutes : (SV.minutes_default || 60),
                        mins, ' data-kind="int"'), 'Counted from midnight UTC.')) +
                row('On', pid + '-st', selectHtml(pid + '-st', 'config.schedule.targets', 'schedule.targets', sch.targets || 'cases',
                    (SV.targets || [{key: 'cases', label: 'Open cases'}, {key: 'alerts', label: 'Open alerts'}]).map(function (x) { return [x.key, x.label]; }),
                    ' data-redraw="1"')) +
                '<div class="iris-awf-fld" data-p="schedule.condition"><div class="iris-awf-lbl">That match</div><div class="iris-awf-cond" data-cond="schedule.condition"></div>' +
                '<div class="iris-awf-hint2">Fields: ' + esc(((SV.fields || {})[sch.targets === 'alerts' ? 'alerts' : 'cases'] || []).join(', ')) +
                '. A run reads them as trigger.record.&lt;field&gt;.</div></div>' +
                row('At most this many runs each time', pid + '-sx', numHtml(pid + '-sx', 'config.schedule.max_targets', 'schedule.max_targets',
                    typeof sch.max_targets === 'number' ? sch.max_targets : mt[1], mt[0], mt[2]),
                    'Cases idle longest (or alerts oldest) first. ' + mt[0] + ' to ' + mt[2] + '.') + '</div>';
            return html + '</div>';
        }
        function listChecks(c, pid, key, choices, label) {
            var on = Array.isArray(c[key]) ? c[key] : [];
            return '<div class="iris-awf-fld" data-p="' + esc(key) + '"><div class="iris-awf-lbl">' + esc(label) + '</div>' + choices.map(function (x) {
                var id = pid + '-' + esc(key) + '-' + esc(x.key);
                return '<label class="iris-awf-check" for="' + id + '"><input type="checkbox" id="' + id + '" data-listf="' + esc(key) + '" data-item="' + esc(x.key) + '"' +
                    (on.indexOf(x.key) >= 0 ? ' checked' : '') + dis() + '> ' + esc(x.label) + '</label>';
            }).join('') + '</div>';
        }
        function relatedForm(n, c, pid) {
            var R = V.related || {}, lim = R.limit || [1, 10, 20], days = R.alert_days || [1, 30, 365];
            var html = listChecks(c, pid, 'look_for', R.look_for || [{key: 'cases', label: 'Cases'}, {key: 'alerts', label: 'Alerts'}], 'Look for');
            html += listChecks(c, pid, 'match', R.match || [{key: 'iocs', label: 'Same IOC values'}, {key: 'assets', label: 'Same asset names'}], 'That share');
            html += '<div class="iris-awf-fld" data-p="same_customer">' + checkHtml(pid + '-sc', 'config.same_customer', 'same_customer', c.same_customer !== false,
                'The same customer only') + '</div>';
            html += '<div class="iris-awf-fld" data-p="include_closed">' + checkHtml(pid + '-ic', 'config.include_closed', 'include_closed', !!c.include_closed,
                'Closed cases too') + '</div>';
            html += '<div class="iris-awf-cols">' +
                row('At most (of each)', pid + '-li', numHtml(pid + '-li', 'config.limit', 'limit', c.limit, lim[0], lim[2])) +
                row('Alerts of the last (days)', pid + '-ad', numHtml(pid + '-ad', 'config.alert_days', 'alert_days', c.alert_days, days[0], days[2])) + '</div>';
            html += '<div class="iris-awf-fld" data-p="leave_out_red">' + checkHtml(pid + '-red', 'config.leave_out_red', 'leave_out_red', c.leave_out_red !== false,
                'Do not match on TLP:RED IOCs') + '</div>';
            html += '<div class="iris-awf-hint2">The run\'s own case or alert is left out; the rest are ranked by what they share. An AI step reads the result as data.</div>';
            return html;
        }
        /* {{ key('NAME') }} alone: a keystore entry in a secret field, stored as written (the core's isKeyRef = the
           server's keystore.ref_name; one test for the field, the export and the copy since 2026-12-20). */
        function isRef(v) { return C.isKeyRef(v); }
        function secretInput(id, f, p, value, label) {
            var MASK = (V.http || {}).mask || '';
            var kept = !!value && value === MASK;
            return '<input type="' + (isRef(value) ? 'text' : 'password') + '" class="form-control form-control-sm" id="' + id + '" data-f="' + esc(f) + '" data-p="' + esc(p) + '" autocomplete="new-password" value="' +
                esc(value == null ? '' : value) + '" aria-label="' + esc(label) + '"' + (kept ? ' placeholder="Saved"' : ' placeholder="Not set"') + dis() + '>';
        }
        function httpForm(n, c, pid) {
            var H = V.http || {}, t = H.timeout || [1, 15, 30];
            var bodyless = (H.bodyless_methods || ['GET', 'DELETE']).indexOf(c.method || 'GET') >= 0;
            var html = '<div class="iris-awf-cols">' +
                row('Method', pid + '-me', selectHtml(pid + '-me', 'config.method', 'method', c.method || 'GET',
                    (H.methods || ['POST', 'PUT', 'PATCH', 'GET', 'DELETE']).map(function (m) { return [m, m]; }), ' data-redraw="1"')) +
                row('Wait (seconds)', pid + '-to', numHtml(pid + '-to', 'config.timeout', 'timeout', c.timeout, t[0], t[2])) + '</div>';
            html += row('Address', pid + '-url', inputHtml(pid + '-url', 'config.url', 'url', c.url, ' maxlength="' + whole(H.url, 2048) + '" placeholder="https://lookup.example.org/api/{{ trigger.object_name }}"'),
                'A template. Redirects are not followed; link-local and cloud metadata addresses are refused.');
            var hs = Array.isArray(c.headers) ? c.headers : [];
            html += '<div class="iris-awf-fld" data-p="headers"><div class="iris-awf-lbl">Headers</div><div class="iris-awf-rows">';
            hs.forEach(function (h, i) {
                h = isObj(h) ? h : {};
                var b = 'config.headers.' + i + '.', p = 'headers.' + i, id = pid + '-h' + i;
                html += '<div class="iris-awf-rowbox" data-p="' + p + '"><div class="iris-awf-rowline">' +
                    inputHtml(id + 'n', b + 'name', p + '.name', h.name, ' aria-label="' + esc('Header ' + (i + 1) + ' name') + '" placeholder="Name" maxlength="128"') +
                    checkHtml(id + 's', b + 'secret', p + '.secret', !!h.secret, 'Secret', ' data-redraw="1"') +
                    (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-danger" data-rm="config.headers" data-i="' + i + '" aria-label="' +
                        esc('Remove header ' + (i + 1)) + '">×</button>') + '</div>' +
                    (h.secret ? secretInput(id + 'v', b + 'value', p + '.value', h.value, 'Header ' + (i + 1) + ' value')
                        : inputHtml(id + 'v', b + 'value', p + '.value', h.value, ' aria-label="' + esc('Header ' + (i + 1) + ' value') + '" placeholder="Value (a template)"')) + '</div>';
            });
            html += '</div>' + (ro || hs.length >= (H.headers || 20) ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-add-row="config.headers">+ Header</button>') +
                '<div class="iris-awf-hint2">A secret value is stored sealed and never shown again; left as it is, the saved value is kept. ' + esc(KEY_HINT) + '</div></div>';
            if (!bodyless) {
                html += row('Body', pid + '-bo', areaHtml(pid + '-bo', 'config.body', 'body', c.body, 5, ' maxlength="' + whole(H.body, 65536) + '"'), TEMPLATE_HINT);
                html += row('Content type', pid + '-ct', inputHtml(pid + '-ct', 'config.content_type', 'content_type', c.content_type, ' maxlength="200" placeholder="' + esc(H.content_type || 'application/json') + '"'));
            }
            html += row('Sign-in', pid + '-au', selectHtml(pid + '-au', 'config.auth', 'auth', c.auth || 'none',
                [['none', 'None'], ['basic', 'User name and password'], ['bearer', 'Token (Bearer)']], ' data-redraw="1"'));
            if (c.auth === 'basic') {
                html += row('User name', pid + '-un', inputHtml(pid + '-un', 'config.username', 'username', c.username, ' maxlength="2048" data-kind="nullable"'));
            }
            if (c.auth === 'basic' || c.auth === 'bearer') {
                html += row(c.auth === 'basic' ? 'Password' : 'Token', pid + '-pw', secretInput(pid + '-pw', 'config.password', 'password', c.password,
                    c.auth === 'basic' ? 'Password' : 'Token'), 'Stored sealed; left as it is, the saved value is kept. ' + KEY_HINT);
            }
            html += '<div class="iris-awf-fld" data-p="verify_tls">' + checkHtml(pid + '-tls', 'config.verify_tls', 'verify_tls', c.verify_tls !== false,
                'Check the receiver\'s certificate') + '</div>';
            html += '<div class="iris-awf-fld" data-p="use_proxy">' + checkHtml(pid + '-px', 'config.use_proxy', 'use_proxy', c.use_proxy !== false,
                'Use the server\'s proxy settings') + '</div>';
            html += '<div class="iris-awf-hint2">It leaves by "ok" on a 2xx answer, by "failed" otherwise (nothing connected there fails the run). ' +
                'Later nodes read nodes.' + esc(n.id) + '.output.status, .json and .reply. A test run only builds the request unless its dialog allows sending.</div>';
            return html;
        }
        function personName(uid) {
            var p = (people() || []).filter(function (x) { return x && x.id === uid; })[0];
            return p ? p.name + (p.login ? ' (' + p.login + ')' : '') : 'User #' + uid;
        }
        function notifyForm(n, c, pid) {
            var us = Array.isArray(c.users) ? c.users : [], list = people();
            var html = row('Tell', pid + '-to', selectHtml(pid + '-to', 'config.to', 'to', c.to || 'owner',
                (V.notify_choices || []).map(function (x) { return [x.key, x.label]; })));
            html += '<div class="iris-awf-fld" data-p="users"><div class="iris-awf-lbl">And these people</div><ul class="iris-awf-people">' + us.map(function (uid, i) {
                return '<li>' + esc(personName(uid)) + (ro ? '' : ' <button type="button" class="btn btn-xs btn-outline-danger" data-rm="config.users" data-i="' + i + '" aria-label="' +
                    esc('Remove ' + personName(uid)) + '">×</button>') + '</li>';
            }).join('') + '</ul>' + (ro || us.length >= (L.notify_users || 20) ? '' : (list === null ? '<span class="iris-awf-muted">Loading the people&hellip;</span>' :
                '<select class="form-control form-control-sm" id="' + pid + '-addu" data-adduser="1" aria-label="Add a person">' + opt('', 'Add a person…', true) +
                list.filter(function (p) { return us.indexOf(p.id) < 0; }).map(function (p) { return opt(p.id, p.name + (p.login ? ' (' + p.login + ')' : ''), false); }).join('') +
                '</select>')) + '<div class="iris-awf-hint2">Only people who can open the run\'s case or alert are told: on the bell, and by email as each chose.</div></div>';
            html += row('Title', pid + '-ti', inputHtml(pid + '-ti', 'config.title', 'title', c.title, ' maxlength="4000"'), TEMPLATE_HINT);
            html += row('Message', pid + '-bo', areaHtml(pid + '-bo', 'config.body', 'body', c.body, 4, ' maxlength="' + whole(L.instructions, 20000) + '"'),
                'A template. At most ' + (L.message_body || 2000) + ' characters reach the message.');
            return html;
        }
        function delayForm(n, c, pid) {
            var units = V.delay_units || [{key: 'minutes', label: 'Minutes'}, {key: 'hours', label: 'Hours'}, {key: 'days', label: 'Days'}];
            return '<div class="iris-awf-cols">' +
                row('Wait', pid + '-am', numHtml(pid + '-am', 'config.amount', 'amount', c.amount, 1, L.delay_minutes || 10080)) +
                row('Unit', pid + '-un', selectHtml(pid + '-un', 'config.unit', 'unit', c.unit || 'hours', units.map(function (u) { return [u.key, u.label]; }))) + '</div>' +
                '<div class="iris-awf-hint2">At most ' + Math.floor((L.delay_minutes || 10080) / 1440) + ' days. The run waits, then goes on; a test run does not wait.</div>';
        }
        function runWorkflowForm(n, c, pid) {
            var me = selfId(), list = workflows().filter(function (w) { return w && w.id !== me; });
            var chosen = list.filter(function (w) { return w.id === c.workflow; })[0];
            var html = row('Workflow', pid + '-wf', selectHtml(pid + '-wf', 'config.workflow', 'workflow', typeof c.workflow === 'number' ? c.workflow : '',
                [['', 'Choose a workflow']].concat(list.map(function (w) { return [w.id, w.name + (w.called_enabled ? '' : ' (not runnable by a workflow)')]; }))
                    .concat(typeof c.workflow === 'number' && !chosen && c.workflow !== me ? [[c.workflow, 'Workflow #' + c.workflow]] : []),
                ' data-kind="int" data-redraw="1"'), 'It runs on the same case or alert, at most ' + (V.chain_depth_max || 2) + ' workflows deep.');
            if (chosen && !chosen.called_enabled) {
                html += '<div class="iris-awf-hint2 iris-awf-warn">That workflow does not let another workflow run it: tick "Another workflow can run it" in its trigger.</div>';
            }
            html += '<div class="iris-awf-fld" data-p="pass_vars">' + checkHtml(pid + '-pv', 'config.pass_vars', 'pass_vars', c.pass_vars !== false,
                'Pass the variables (it reads them as trigger.vars.<name>)') + '</div>';
            return html;
        }
        function gatherForm(n, c, pid) {
            var ds = Array.isArray(c.domains) ? c.domains : [];
            var html = '<div class="iris-awf-fld" data-p="domains"><div class="iris-awf-lbl">What it reads</div><div class="iris-awf-cols">';
            [['case', 'On a case'], ['alert', 'On an alert']].forEach(function (k) {
                html += '<div><div class="iris-awf-evgh">' + esc(k[1]) + '</div>';
                ((V.domains || {})[k[0]] || []).forEach(function (d) {
                    var id = pid + '-d-' + k[0] + '-' + esc(d.key);
                    html += '<label class="iris-awf-check" for="' + id + '"><input type="checkbox" id="' + id + '" data-domain="' + esc(d.key) + '"' +
                        (ds.indexOf(d.key) >= 0 ? ' checked' : '') + dis() + '> ' + esc(d.label) + '</label>';
                });
                html += '</div>';
            });
            html += '</div><div class="iris-awf-hint2">A run reads what fits its case or alert; the rest is left out.</div></div>';
            html += '<div class="iris-awf-fld" data-p="leave_out_red">' + checkHtml(pid + '-red', 'config.leave_out_red', 'leave_out_red', c.leave_out_red !== false,
                'Leave out TLP:RED IOCs') + '</div>';
            return html;
        }
        function choicesValue(f) { return Array.isArray(f.choices) ? f.choices.join(', ') : ''; }
        function fieldRows(c, pid, form) {
            var fields = Array.isArray(c.fields) ? c.fields : [];
            var types = form ? (V.form_field_types || []) : (V.field_types || []);
            var html = '<div class="iris-awf-fld" data-p="fields"><div class="iris-awf-lbl">' + (form ? 'The form the analyst fills in' : 'The reply must hold') +
                '</div><div class="iris-awf-rows">';
            fields.forEach(function (f, i) {
                f = isObj(f) ? f : {};
                var b = 'config.fields.' + i + '.', p = 'fields.' + i, id = pid + '-f' + i;
                html += '<div class="iris-awf-rowbox" data-p="' + p + '">' +
                    '<div class="iris-awf-rowline">' +
                    inputHtml(id + 'n', b + 'name', p + '.name', f.name, ' aria-label="' + esc('Field ' + (i + 1) + ' name') + '" placeholder="name" maxlength="32"') +
                    selectHtml(id + 't', b + 'type', p + '.type', f.type || 'text', types.map(function (t) { return [t.key, t.label]; }),
                        ' aria-label="' + esc('Field ' + (i + 1) + ' type') + '" data-redraw="1"') +
                    checkHtml(id + 'r', b + 'required', p + '.required', f.required !== false, 'Required') +
                    (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-danger" data-rm="config.fields" data-i="' + i + '" aria-label="' +
                        esc('Remove field ' + (i + 1)) + '">×</button>') + '</div>' +
                    (form ? inputHtml(id + 'l', b + 'label', p + '.label', f.label, ' aria-label="' + esc('Field ' + (i + 1) + ' label') + '" placeholder="Label the analyst sees" maxlength="200"') : '') +
                    inputHtml(id + 'd', b + 'description', p + '.description', f.description, ' aria-label="' + esc('Field ' + (i + 1) + ' description') +
                        '" placeholder="' + (form ? 'Help text' : 'What the model puts there') + '" maxlength="300" data-kind="nullable"') +
                    (f.type === 'choice' ? inputHtml(id + 'c', b + 'choices', p + '.choices', choicesValue(f), ' aria-label="' + esc('Field ' + (i + 1) + ' choices') +
                        '" placeholder="Choices, separated by commas" data-kind="csv"') : '') + '</div>';
            });
            html += '</div>' + (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-add-row="config.fields">+ Field</button>') + '</div>';
            return html;
        }
        function aiForm(n, c, pid) {
            var gathers = E.graph.nodes.filter(function (x) { return DATA_TYPES[x.type] === true; });
            var from = Array.isArray(c.data_from) ? c.data_from : null;
            var html = row('Instructions', pid + '-ins', areaHtml(pid + '-ins', 'config.instructions', 'instructions', c.instructions, 6,
                ' maxlength="' + whole(L.instructions, 20000) + '"'), TEMPLATE_HINT + ' What Gather, Find related and HTTP request nodes read is sent with them.');
            html += fieldRows(c, pid, false);
            html += '<div class="iris-awf-fld" data-p="data_from"><div class="iris-awf-lbl">Data sent with it</div>' +
                '<label class="iris-awf-check"><input type="radio" name="' + pid + '-df" data-df="all"' + (from === null ? ' checked' : '') + dis() + '> Everything the nodes that read data read</label>' +
                '<label class="iris-awf-check"><input type="radio" name="' + pid + '-df" data-df="some"' + (from !== null ? ' checked' : '') + dis() + '> Only from:</label>' +
                '<div class="iris-awf-indent">' + (gathers.length ? gathers.map(function (g) {
                    var id = pid + '-dfn-' + esc(g.id);
                    return '<label class="iris-awf-check" for="' + id + '"><input type="checkbox" id="' + id + '" data-dfnode="' + esc(g.id) + '"' +
                        (from !== null && from.indexOf(g.id) >= 0 ? ' checked' : '') + (from === null || ro ? ' disabled' : '') + '> ' + esc(nodeName(g)) +
                        ' <span class="iris-awf-mono iris-awf-muted">' + esc(g.id) + '</span></label>';
                }).join('') : '<span class="iris-awf-muted">No Gather, Find related or HTTP request node yet.</span>') + '</div></div>';
            var t = L.ai_tokens || [500, 6000, 16000];
            html += row('Reply budget (tokens)', pid + '-mt', numHtml(pid + '-mt', 'config.max_tokens', 'max_tokens', c.max_tokens, t[0], t[2]),
                'Thinking counts against it. ' + t[0] + ' to ' + t[2] + '.');
            return html;
        }
        function condForm() {
            return '<div class="iris-awf-fld" data-p="condition"><div class="iris-awf-lbl">Leaves by "yes" when</div><div class="iris-awf-cond" data-cond="condition"></div>' +
                '<div class="iris-awf-hint2">Otherwise by "no". Fields: vars.&lt;name&gt;, nodes.&lt;id&gt;.output.&lt;field&gt;, entity.*, trigger.*.</div></div>';
        }
        function setForm(n, c, pid) {
            var vals = Array.isArray(c.values) ? c.values : [];
            var html = '<div class="iris-awf-fld" data-p="values"><div class="iris-awf-lbl">Variables</div><div class="iris-awf-rows">';
            vals.forEach(function (v, i) {
                v = isObj(v) ? v : {};
                var b = 'config.values.' + i + '.', p = 'values.' + i, id = pid + '-v' + i;
                html += '<div class="iris-awf-rowbox" data-p="' + p + '"><div class="iris-awf-rowline">' +
                    inputHtml(id + 'n', b + 'name', p + '.name', v.name, ' aria-label="' + esc('Variable ' + (i + 1) + ' name') + '" placeholder="name" maxlength="32"') +
                    selectHtml(id + 't', b + 'type', p + '.type', v.type || 'text', (V.var_types || []).map(function (x) { return [x.key, x.label]; }),
                        ' aria-label="' + esc('Variable ' + (i + 1) + ' type') + '"') +
                    (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-danger" data-rm="config.values" data-i="' + i + '" aria-label="' +
                        esc('Remove variable ' + (i + 1)) + '">×</button>') + '</div>' +
                    inputHtml(id + 'v', b + 'value', p + '.value', v.value, ' aria-label="' + esc('Variable ' + (i + 1) + ' value') + '" placeholder="Value (a template)"') + '</div>';
            });
            html += '</div>' + (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-add-row="config.values">+ Variable</button>') +
                '<div class="iris-awf-hint2">Later nodes read them as vars.&lt;name&gt;.</div></div>';
            return html;
        }
        function actionChoices(entityOnly) {
            var groups = {case: [], alert: []};
            (V.action_types || []).forEach(function (a) { if (groups[a.entity] && (!entityOnly || entityOnly === a.entity)) { groups[a.entity].push(a); } });
            return groups;
        }
        var KIND_HINT = {texts: 'Comma-separated', user: 'owner, accepter, or a user number', boolean: 'true or false',
            case: 'A case number the suggestion cites', asset: 'An asset number the suggestion cites', war_room: 'A war room number'};
        function suggestForm(n, c, pid) {
            var acts = Array.isArray(c.actions) ? c.actions : [];
            var entity = null;
            acts.forEach(function (a) {
                var spec = (V.action_types || []).filter(function (x) { return a && x.name === a.type; })[0];
                if (spec) { entity = entity || spec.entity; }
            });
            var html = row('Title', pid + '-ti', inputHtml(pid + '-ti', 'config.title', 'title', c.title, ' maxlength="4000"'), TEMPLATE_HINT);
            html += row('Rationale', pid + '-ra', areaHtml(pid + '-ra', 'config.rationale', 'rationale', c.rationale, 3), 'Why: shown with the suggestion.');
            html += '<div class="iris-awf-cols">' +
                row('Confidence (0-100)', pid + '-co', inputHtml(pid + '-co', 'config.confidence', 'confidence', c.confidence, ' placeholder="{{ nodes.ai_1.output.confidence }}"')) +
                row('Severity', pid + '-se', selectHtml(pid + '-se', 'config.severity', 'severity', c.severity || '',
                    [['', 'None']].concat((V.suggestion_severities || []).map(function (s) { return [s, s.charAt(0).toUpperCase() + s.slice(1)]; })),
                    ' data-kind="nullable"')) + '</div>';
            html += '<div class="iris-awf-fld" data-p="actions"><div class="iris-awf-lbl">Actions (done in order when accepted)</div><div class="iris-awf-rows">';
            acts.forEach(function (a, i) {
                a = isObj(a) ? a : {};
                var spec = (V.action_types || []).filter(function (x) { return x.name === a.type; })[0];
                var args = isObj(a.args) ? a.args : {};
                var p = 'actions.' + i, id = pid + '-a' + i, groups = actionChoices(null);
                html += '<div class="iris-awf-rowbox" data-p="' + p + '"><div class="iris-awf-rowline">' +
                    '<select class="form-control form-control-sm" id="' + id + 't" data-f="config.actions.' + i + '.type" data-p="' + p + '.type" data-redraw="1" aria-label="' +
                    esc('Action ' + (i + 1)) + '"' + dis() + '>' +
                    (spec ? '' : opt('', 'Choose an action', true)) +
                    ['case', 'alert'].map(function (k) {
                        return '<optgroup label="' + (k === 'case' ? 'On a case' : 'On an alert') + '">' + groups[k].map(function (x) {
                            return opt(x.name, x.label, spec && x.name === spec.name);
                        }).join('') + '</optgroup>';
                    }).join('') + '</select>' +
                    (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-up="config.actions" data-i="' + i + '" aria-label="' + esc('Move action ' + (i + 1) + ' up') + '"' +
                        (i === 0 ? ' disabled' : '') + '>↑</button>' +
                        '<button type="button" class="btn btn-xs btn-outline-danger" data-rm="config.actions" data-i="' + i + '" aria-label="' + esc('Remove action ' + (i + 1)) + '">×</button>') +
                    '</div>';
                if (spec) {
                    spec.args.forEach(function (arg) {
                        var aid = id + '-' + esc(arg.name), f = 'config.actions.' + i + '.args.' + arg.name;
                        var long = arg.kind === 'long_text' || arg.kind === 'text';
                        html += '<div class="iris-awf-arg"><label for="' + aid + '">' + esc(arg.label) + (arg.required ? ' *' : '') + '</label>' +
                            (long ? areaHtml(aid, f, p + '.args.' + arg.name, args[arg.name], 2, ' data-kind="arg"')
                                : inputHtml(aid, f, p + '.args.' + arg.name, args[arg.name], ' data-kind="arg" placeholder="' + esc(KIND_HINT[arg.kind] || '') + '"')) + '</div>';
                    });
                }
                html += '</div>';
            });
            html += '</div>' + (ro || acts.length >= (L.actions || 10) ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-add-row="config.actions">+ Action</button>') +
                '<div class="iris-awf-hint2">Every value is a template. ' + (entity ? 'These act on ' + (entity === 'case' ? 'a case' : 'an alert') + '; one suggestion holds one kind.' :
                    'One suggestion holds actions on a case or on an alert, not both.') + '</div></div>';
            html += '<div class="iris-awf-fld" data-p="only_when"><div class="iris-awf-lbl">Only when</div><div class="iris-awf-cond" data-cond="only_when"></div></div>';
            html += row('Tell', pid + '-no', selectHtml(pid + '-no', 'config.notify', 'notify', c.notify || V.notify_default,
                (V.notify_choices || []).map(function (x) { return [x.key, x.label]; })));
            return html;
        }
        function askForm(n, c, pid) {
            var h = L.question_hours || [1, 24, 168];
            var html = row('The question', pid + '-ti', inputHtml(pid + '-ti', 'config.title', 'title', c.title, ' maxlength="4000"'), TEMPLATE_HINT);
            html += row('Rationale', pid + '-ra', areaHtml(pid + '-ra', 'config.rationale', 'rationale', c.rationale, 3));
            html += fieldRows(c, pid, true);
            html += row('Wait for an answer (hours)', pid + '-wh', numHtml(pid + '-wh', 'config.timeout_hours', 'timeout_hours', c.timeout_hours, h[0], h[2]),
                'Then it leaves by "timed out".');
            html += row('Tell', pid + '-no', selectHtml(pid + '-no', 'config.notify', 'notify', c.notify || V.notify_default,
                (V.notify_choices || []).map(function (x) { return [x.key, x.label]; })));
            return html;
        }
        function stopForm(n, c, pid) {
            return row('The run ends as', pid + '-oc', selectHtml(pid + '-oc', 'config.outcome', 'outcome', c.outcome || 'succeeded',
                [['succeeded', 'Succeeded'], ['failed', 'Failed']])) +
                row('Reason', pid + '-re', inputHtml(pid + '-re', 'config.reason', 'reason', c.reason, ' maxlength="400"'), 'A template, shown with the run.');
        }
        function noteForm(n, c, pid) {
            return row('Note', pid + '-tx', areaHtml(pid + '-tx', 'config.text', 'text', c.text, 6, ' maxlength="' + whole(L.note, 2000) + '"'),
                'A comment on the canvas; it never runs.');
        }
        var FORMS = {trigger: triggerForm, gather: gatherForm, find_related: relatedForm, ai: aiForm, condition: condForm, set: setForm,
            suggest: suggestForm, ask: askForm, http: httpForm, notify: notifyForm, delay: delayForm, run_workflow: runWorkflowForm,
            stop: stopForm, note: noteForm};

        function connectionsHtml(n, pid) {
            var t = T[n.type];
            if (!t) { return ''; }
            var html = '<div class="iris-awf-fld" data-p="edges"><div class="iris-awf-lbl">Connections</div>';
            t.ports.forEach(function (p) {
                var outs = E.graph.edges.filter(function (e) { return e.from === n.id && e.port === p; });
                var can = E.graph.nodes.filter(function (x) { return !C.canConnect(E.graph, n.id, p, x.id, V); });
                html += '<div class="iris-awf-conn"><span class="iris-awf-portname p-' + esc(p) + '">' + esc(C.portLabel(p)) + '</span> → ' +
                    (outs.length ? outs.map(function (e) {
                        var to = nodeOf(e.to);
                        return '<span class="iris-awf-tag">' + esc(nodeName(to)) + ' <span class="iris-awf-mono">' + esc(e.to) + '</span>' +
                            (ro ? '' : '<button type="button" class="iris-awf-x" data-unlink="' + esc(e.from) + '" data-port="' + esc(e.port) + '" data-to="' + esc(e.to) +
                                '" aria-label="' + esc('Disconnect ' + C.portLabel(p) + ' from ' + nodeName(to)) + '">×</button>') + '</span>';
                    }).join(' ') : '<span class="iris-awf-muted">nothing</span>') +
                    (ro || !can.length ? '' : ' <select class="form-control form-control-sm iris-awf-connsel" data-connect="' + esc(p) + '" aria-label="' +
                        esc('Connect ' + C.portLabel(p) + ' to') + '">' + opt('', 'Connect to…', true) +
                        can.map(function (x) { return opt(x.id, nodeName(x) + ' (' + x.id + ')', false); }).join('') + '</select>') + '</div>';
            });
            if (t.executed && n.type !== 'trigger') {
                var ins = E.graph.edges.filter(function (e) { return e.to === n.id; });
                html += '<div class="iris-awf-conn"><span class="iris-awf-portname">in</span> ← ' + (ins.length ? ins.map(function (e) {
                    var from = nodeOf(e.from);
                    return '<span class="iris-awf-tag">' + esc(nodeName(from)) + ' <span class="iris-awf-mono">' + esc(e.from + ' · ' + C.portLabel(e.port)) + '</span>' +
                        (ro ? '' : '<button type="button" class="iris-awf-x" data-unlink="' + esc(e.from) + '" data-port="' + esc(e.port) + '" data-to="' + esc(e.to) +
                            '" aria-label="' + esc('Disconnect ' + nodeName(from)) + '">×</button>') + '</span>';
                }).join(' ') : '<span class="iris-awf-muted">nothing yet</span>') + '</div>';
            }
            return html + '</div>';
        }
        function drawPanel() {
            var n = primary();
            var ae = document.activeElement, keep = null;
            if (ae && panel.contains(ae)) {                               // the same control in the new panel gets the focus back
                var q = function (s) { return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'); };
                keep = ae.getAttribute('data-f') ? '[data-f="' + q(ae.getAttribute('data-f')) + '"]'
                    : ae.getAttribute('data-connect') ? '[data-connect="' + q(ae.getAttribute('data-connect')) + '"]'
                        : ae.id ? '#' + q(ae.id) : null;
            }
            E.panelFor = n ? n.id : null;
            if (E.edge !== null && E.graph.edges[E.edge]) {
                var e = E.graph.edges[E.edge];
                panel.innerHTML = '<h4 class="iris-awf-ph">Connection</h4><p>' + esc(nodeName(nodeOf(e.from))) + ' <span class="iris-awf-portname p-' + esc(e.port) + '">' +
                    esc(C.portLabel(e.port)) + '</span> → ' + esc(nodeName(nodeOf(e.to))) + '</p>' +
                    (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-danger" data-tool="delete">Disconnect</button>');
                return;
            }
            if (!n) {
                panel.innerHTML = '<h4 class="iris-awf-ph">' + (E.sel.length ? E.sel.length + ' nodes chosen' : 'Nothing chosen') + '</h4>' +
                    '<p class="iris-awf-muted">' + (ro ? 'Choose a node to read its settings.' : 'Choose a node to change its settings. Shift-click chooses more than one.') + '</p>' +
                    (ro ? '' : '<ul class="iris-awf-keys"><li>Drag an output dot onto a card to connect.</li><li>Drag a node from the left onto the canvas, or click it.</li>' +
                        '<li><kbd>Tab</kbd> goes through the cards; the arrows move them.</li><li><kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd> / <kbd>D</kbd> copy, cut, paste, duplicate.</li>' +
                        '<li><kbd>Delete</kbd> removes what is chosen; <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes.</li></ul>');
                return;
            }
            var pid = idBase + '-' + n.id, c = isObj(n.config) ? n.config : {};
            var probs = problemsOf(n.id).slice().sort(function (a, b) { return C.levelRank(a.level) - C.levelRank(b.level); });
            var html = '<h4 class="iris-awf-ph"><span class="iris-awf-ico t-' + esc(n.type) + '" aria-hidden="true">' + icon(n.type) + '</span>' +
                esc(typeLabel(n.type)) + ' <span class="iris-awf-mono iris-awf-muted">' + esc(n.id) + '</span>' +
                nodeHelp(n.type) + '</h4>' +
                (E.sel.length > 1 ? '<p class="iris-awf-muted iris-awf-small">' + E.sel.length + ' nodes chosen; this is the last one.</p>' : '') +
                (probs.length ? '<ul class="iris-awf-probs">' + probs.map(function (p) {
                    return '<li class="' + esc(p.level) + '">' + esc(p.message) + '</li>';
                }).join('') + '</ul>' : '') +
                row('Label', pid + '-label', inputHtml(pid + '-label', 'label', 'label', n.label, ' maxlength="' + whole(L.label, 80) + '" placeholder="' +
                    esc(typeLabel(n.type)) + '" data-kind="nullable"')) +
                (FORMS[n.type] ? FORMS[n.type](n, c, pid) : '') + connectionsHtml(n, pid);
            panel.innerHTML = html;
            Array.prototype.forEach.call(panel.querySelectorAll('[data-cond]'), function (box2) {
                var key = box2.getAttribute('data-cond');
                var sched = key === 'schedule.condition', tg = sched && isObj(c.schedule) && c.schedule.targets === 'alerts' ? 'alerts' : 'cases';
                var fields = sched ? (((V.schedule || {}).fields || {})[tg] || []) : n.type === 'trigger' ? (V.trigger_condition_fields || []) : C.contextFields(E.graph, n.id, V);
                if (window.IrisConditionBuilder && window.jQuery) {
                    var listKey = 'awf-' + (sched ? 'sched-' + tg : n.type === 'trigger' ? 'trigger' : 'run');
                    var old = document.getElementById('icb-fields-datalist-' + listKey);  // the builder keeps a list once made: this node's fields
                    if (old) { old.parentNode.removeChild(old); }
                    var tree = getPath(c, key);
                    window.IrisConditionBuilder.mount(box2, isObj(tree) ? tree : {}, {key: listKey, fields: fields,
                        placeholder: sched ? 'field (e.g. idle_days)' : n.type === 'trigger' ? 'field (e.g. case.name)' : 'field (e.g. nodes.ai_1.output.verdict)',
                        none: n.type === 'condition' ? 'No condition yet: the node cannot run.' : 'No conditions = always.'});
                    if (ro) { Array.prototype.forEach.call(box2.querySelectorAll('input, select, textarea, button'), function (x) { x.disabled = true; }); }
                }
            });
            marks();
            if (keep) {
                var back = null;
                try { back = panel.querySelector(keep); } catch (e) { back = null; }
                if (back) { back.focus({preventScroll: true}); }
            }
        }
        /* the fields a problem names, marked */
        function marks() {
            var n = primary();
            Array.prototype.forEach.call(panel.querySelectorAll('.is-invalid'), function (x) { x.classList.remove('is-invalid'); });
            if (!n) { return; }
            problemsOf(n.id).forEach(function (p) {
                if (!p.field || p.level === 'warning') { return; }
                Array.prototype.forEach.call(panel.querySelectorAll('[data-p]'), function (x) {
                    var at = x.getAttribute('data-p');
                    if (at === p.field) { x.classList.add('is-invalid'); }
                });
            });
        }

        /* the panel's values -> the node. The panel builds every path (names, list positions, the catalogue's argument
           names); a path naming __proto__ or constructor would reach a prototype, so it writes nothing. Each key is
           checked again where it is used: the form code scanning's prototype-pollution rule reads as the guard. */
        function setPath(obj, path, value) {
            var parts = path.split('.');
            if (parts.some(function (p) { return p === '__proto__' || p === 'constructor'; })) { return; }
            var o = obj;
            for (var i = 0; i < parts.length - 1; i++) {
                var k = /^\d+$/.test(parts[i]) ? parseInt(parts[i], 10) : parts[i];
                if (k === '__proto__' || k === 'constructor') { return; }
                if (o[k] === null || o[k] === undefined || typeof o[k] !== 'object') { o[k] = /^\d+$/.test(parts[i + 1]) ? [] : {}; }
                o = o[k];
            }
            var last = /^\d+$/.test(parts[parts.length - 1]) ? parseInt(parts[parts.length - 1], 10) : parts[parts.length - 1];
            if (last === '__proto__' || last === 'constructor') { return; }
            if (value === undefined) { delete o[last]; } else { o[last] = value; }
        }
        function getPath(obj, path) {
            return path.split('.').reduce(function (o, k) { return o === null || o === undefined ? undefined : o[/^\d+$/.test(k) ? parseInt(k, 10) : k]; }, obj);
        }
        function valueOf(el) {
            var kind = el.getAttribute('data-kind');
            if (kind === 'bool') { return el.checked; }
            if (kind === 'int') {
                var s = String(el.value).trim();
                return /^-?\d+$/.test(s) ? parseInt(s, 10) : (s === '' ? null : s);
            }
            if (kind === 'csv') { return String(el.value).split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x; }); }
            if (kind === 'nullable') { return String(el.value).trim() ? el.value : null; }
            return el.value;
        }
        function nodeChanged(n, key, redrawPanel) {
            redrawNode(n.id);
            if (redrawPanel) { drawPanel(); }
            changed();
        }
        function onPanelInput(ev) {
            if (ro) { return; }
            var n = primary(), el = ev.target;
            if (!n) { return; }
            if (el.classList.contains('iris-awf-evfilter')) {
                var q = el.value.trim().toLowerCase();
                Array.prototype.forEach.call(panel.querySelectorAll('.iris-awf-ev'), function (x) {
                    x.hidden = !!q && x.getAttribute('data-search').indexOf(q) < 0;
                });
                Array.prototype.forEach.call(panel.querySelectorAll('.iris-awf-evg'), function (g) {
                    g.hidden = !g.querySelector('.iris-awf-ev:not([hidden])');
                });
                return;
            }
            if (el.closest('[data-cond]')) { readCondition(n, el.closest('[data-cond]')); return; }
            var f = el.getAttribute('data-f');
            if (!f) { return; }
            if (ev.type === 'input' && (el.type === 'checkbox' || el.tagName === 'SELECT')) { return; }
            before('panel:' + n.id + ':' + f);
            if (f === 'label') { n.label = valueOf(el); }
            else {
                if (!isObj(n.config)) { n.config = {}; }
                var path = f.replace(/^config\./, ''), v = valueOf(el);
                if (el.getAttribute('data-kind') === 'arg' && !String(v).length) { v = undefined; }
                if (/\.type$/.test(path) && /^actions\.\d+\.type$/.test(path)) {     // another action: its arguments start empty
                    setPath(n.config, path.replace(/\.type$/, '.args'), {});
                }
                if (/^headers\.\d+\.secret$/.test(path) && v === false && getPath(n.config, path.replace(/secret$/, 'value')) === (V.http || {}).mask) {
                    setPath(n.config, path.replace(/secret$/, 'value'), '');   // the mask is no value a plain header sends
                }
                setPath(n.config, path, v);
            }
            nodeChanged(n, f, el.getAttribute('data-redraw') === '1');
        }
        function onPanelChange(ev) {
            if (ro) { return; }
            var n = primary(), el = ev.target;
            if (!n) { return; }
            var c = isObj(n.config) ? n.config : (n.config = {});
            if (el.closest('[data-cond]')) { readCondition(n, el.closest('[data-cond]')); return; }
            if (el.hasAttribute('data-event')) {
                before();
                var evs = Array.isArray(c.events) ? c.events.slice() : [];
                var name = el.getAttribute('data-event');
                evs = evs.filter(function (x) { return x !== name; });
                if (el.checked) { evs.push(name); }
                c.events = evs;
                var cnt = panel.querySelector('.iris-awf-count');
                if (cnt) { cnt.textContent = evs.length + ' chosen'; }
                nodeChanged(n);
                return;
            }
            if (el.hasAttribute('data-domain')) {
                before();
                var key = el.getAttribute('data-domain');
                var ds = (Array.isArray(c.domains) ? c.domains : []).filter(function (x) { return x !== key; });
                if (el.checked) { ds.push(key); }
                c.domains = ds;
                Array.prototype.forEach.call(panel.querySelectorAll('[data-domain]'), function (x) {
                    if (x.getAttribute('data-domain') === key) { x.checked = el.checked; }
                });
                nodeChanged(n);
                return;
            }
            if (el.hasAttribute('data-sched')) {
                before();
                var SV = V.schedule || {}, mt = SV.max_targets || [1, 10, 50];
                c.schedule = el.checked ? {every: 'minutes', minutes: SV.minutes_default || 60, at: SV.at_default || '08:00', targets: 'cases',
                    condition: null, max_targets: mt[1]} : null;
                nodeChanged(n, null, true);
                return;
            }
            if (el.hasAttribute('data-listf')) {
                before();
                var lkey = el.getAttribute('data-listf'), item = el.getAttribute('data-item');
                var order = Array.prototype.map.call(panel.querySelectorAll('[data-listf="' + lkey + '"]'), function (x) { return x.getAttribute('data-item'); });
                // a trigger saved before its Run menus offers them in a case's and an alert's
                var was = Array.isArray(c[lkey]) ? c[lkey] : (lkey === 'manual_menus' ? (V.menus_default || ['case', 'alert']) : []);
                var cur = was.filter(function (x) { return x !== item; });
                if (el.checked) { cur.push(item); }
                c[lkey] = order.filter(function (x) { return cur.indexOf(x) >= 0; });
                nodeChanged(n);
                return;
            }
            if (el.hasAttribute('data-adduser')) {
                var uid = parseInt(el.value, 10);
                if (!(uid > 0)) { return; }
                before();
                var us = Array.isArray(c.users) ? c.users.filter(function (x) { return x !== uid; }) : [];
                us.push(uid);
                c.users = us;
                nodeChanged(n, null, true);
                var again = panel.querySelector('[data-adduser]');
                if (again) { again.focus(); }
                return;
            }
            if (el.hasAttribute('data-df')) {
                before();
                c.data_from = el.getAttribute('data-df') === 'all' ? null : [];
                nodeChanged(n, null, true);
                return;
            }
            if (el.hasAttribute('data-dfnode')) {
                before();
                var g = el.getAttribute('data-dfnode');
                var list = (Array.isArray(c.data_from) ? c.data_from : []).filter(function (x) { return x !== g; });
                if (el.checked) { list.push(g); }
                c.data_from = list;
                nodeChanged(n);
                return;
            }
            if (el.hasAttribute('data-connect')) {
                var to = el.value;
                if (to) { connect(n.id, el.getAttribute('data-connect'), to); }
                return;
            }
            if ((el.type === 'checkbox' || el.tagName === 'SELECT') && el.getAttribute('data-f')) { onPanelInput({type: 'change', target: el}); }
        }
        var condTimer = null;
        function readCondition(n, holder) {
            clearTimeout(condTimer);
            condTimer = setTimeout(function () {                          // after the builder's own handler ran
                if (!holder.isConnected || primary() !== n || !window.IrisConditionBuilder) { return; }
                var res = window.IrisConditionBuilder.read(holder);
                if (res.error) { return; }
                var tree = isObj(res.tree) && Object.keys(res.tree).length ? res.tree : null;
                var key = holder.getAttribute('data-cond');
                if (JSON.stringify(getPath(n.config, key) || null) === JSON.stringify(tree)) { return; }
                before('cond:' + n.id + ':' + key);
                setPath(n.config, key, tree);
                nodeChanged(n);
            }, 0);
        }
        function onPanelClick(ev) {
            var b = ev.target.closest('button');
            if (!b || ro) {
                if (b && b.getAttribute('data-tool') === 'delete') { remove(); }
                return;
            }
            var n = primary();
            if (b.getAttribute('data-tool') === 'delete') { remove(); return; }
            if (b.closest('[data-cond]') && n) { readCondition(n, b.closest('[data-cond]')); return; }
            if (!n) { return; }
            var c = isObj(n.config) ? n.config : (n.config = {});
            if (b.hasAttribute('data-unlink')) {
                before();
                C.disconnect(E.graph, {from: b.getAttribute('data-unlink'), port: b.getAttribute('data-port'), to: b.getAttribute('data-to')});
                edges();
                redrawNode(b.getAttribute('data-unlink'));
                drawPanel();
                changed();
                return;
            }
            var addRow = b.getAttribute('data-add-row'), rm = b.getAttribute('data-rm'), up = b.getAttribute('data-up');
            if (addRow) {
                var key = addRow.replace(/^config\./, '');
                var list = Array.isArray(c[key]) ? c[key] : [];
                before();
                if (key === 'fields') {
                    var names = list.map(function (f) { return f && f.name; }), k = list.length + 1;
                    while (names.indexOf('field_' + k) >= 0) { k += 1; }
                    list.push(n.type === 'ask' ? {name: 'field_' + k, type: 'text', required: true, label: '', description: null}
                        : {name: 'field_' + k, type: 'text', required: true, description: null});
                } else if (key === 'values') {
                    var vn = list.map(function (f) { return f && f.name; }), j = list.length + 1;
                    while (vn.indexOf('value_' + j) >= 0) { j += 1; }
                    list.push({name: 'value_' + j, type: 'text', value: ''});
                } else if (key === 'actions') {
                    list.push({type: '', args: {}});
                } else if (key === 'headers') {
                    list.push({name: '', value: '', secret: false});
                }
                c[key] = list;
                nodeChanged(n, null, true);
                var added = panel.querySelector('[data-p="' + key + '.' + (list.length - 1) + '"]');
                var tgt = added ? added.querySelector('input, select') : null;
                if (tgt) { tgt.focus(); }
                return;
            }
            if (rm || up) {
                var lk = (rm || up).replace(/^config\./, ''), i = parseInt(b.getAttribute('data-i'), 10);
                var arr = Array.isArray(c[lk]) ? c[lk] : [];
                if (!(i >= 0 && i < arr.length)) { return; }
                before();
                if (rm) { arr.splice(i, 1); } else if (i > 0) { arr.splice(i - 1, 0, arr.splice(i, 1)[0]); }
                nodeChanged(n, null, true);
            }
        }

        /* ------------------------------------------------------------------ wiring */
        root.addEventListener('click', function (ev) {
            var add = ev.target.closest('[data-add]');
            if (add && !ro) { if (!E.palDragged) { addNode(add.getAttribute('data-add')); } return; }
            var tool = ev.target.closest('.iris-awf-tools [data-tool]');
            if (!tool) { return; }
            var t = tool.getAttribute('data-tool');
            if (t === 'undo') { undo(); } else if (t === 'redo') { redo(); } else if (t === 'in') { zoomAt(1.2); } else if (t === 'out') { zoomAt(1 / 1.2); }
            else if (t === 'fit') { fit(); } else if (t === 'delete') { remove(); } else if (t === 'layout') { layout(); }
            else if (t === 'copy') { copy(); } else if (t === 'cut') { cut(); } else if (t === 'duplicate') { duplicate(); } else if (t === 'paste') { paste(); }
            else if (t === 'lr') { setDirection('LR'); } else if (t === 'tb') { setDirection('TB'); }
            else if (t === 'minimap') { E.miniOff = !E.miniOff; tools(); drawMini(); }
        });
        var pal = root.querySelector('.iris-awf-palette');
        if (pal) {
            pal.addEventListener('pointerdown', onPalDown);
            pal.addEventListener('pointermove', onPalMove);
            pal.addEventListener('pointerup', onPalUp);
            pal.addEventListener('pointercancel', onPalUp);
            pal.addEventListener('input', onPalFind);
        }
        mini.addEventListener('pointerdown', onMiniDown);
        mini.addEventListener('pointermove', onMiniMove);
        mini.addEventListener('pointerup', onMiniUp);
        mini.addEventListener('pointercancel', onMiniUp);
        canvas.addEventListener('pointerdown', onDown);
        canvas.addEventListener('pointermove', onMove);
        canvas.addEventListener('pointerup', onUp);
        canvas.addEventListener('pointercancel', onUp);
        canvas.addEventListener('wheel', onWheel, {passive: false});
        root.addEventListener('keydown', function (ev) { if (!panel.contains(ev.target)) { onKey(ev); } });
        box.addEventListener('focusin', onFocus);
        panel.addEventListener('input', onPanelInput);
        panel.addEventListener('change', onPanelChange);
        panel.addEventListener('click', onPanelClick);
        panel.addEventListener('focusout', function () { E.hist.seal(); });
        /* the minimap's viewport follows the canvas's size (a window resized, the panel below it at a narrow width) */
        E.resize = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(function () { miniSoon(); }) : null;
        if (E.resize) { E.resize.observe(canvas); }

        function layout() {
            if (ro) { return; }
            before();
            C.layout(E.graph, V);
            draw();
            fit(READABLE);
            changed();
        }
        function normal(graph) {
            var g = isObj(graph) ? C.clone(graph) : {};
            var out = {nodes: Array.isArray(g.nodes) ? g.nodes.filter(isObj) : [], edges: Array.isArray(g.edges) ? g.edges.filter(isObj) : []};
            if (C.directionOf(g) === 'TB') { out.direction = 'TB'; }
            out.nodes.forEach(function (n) { if (!isObj(n.config)) { n.config = C.defaults(n.type, V); } });
            return out;
        }
        function load(graph) {
            E.graph = normal(graph);
            E.sel = [];
            E.edge = null;
            E.hist.clear();
            draw();
            drawPanel();
            fit(ro ? undefined : READABLE);
        }
        function replace(graph) {
            if (ro) { return; }
            var snap = text();
            E.graph = normal(graph);
            E.hist.record(snap);
            E.sel = [];
            E.edge = null;
            draw();
            drawPanel();
            fit(READABLE);
            changed();
        }
        load(opts.graph);

        return {
            el: root,
            graph: function () {
                var g = {nodes: C.clone(E.graph.nodes), edges: C.clone(E.graph.edges)};
                if (dir() === 'TB') { g.direction = 'TB'; }
                return g;
            },
            load: load, replace: replace, direction: setDirection,
            setProblems: function (list) {
                E.problems = Array.isArray(list) ? list : [];
                draw();
                var n = primary();
                if (n) {                                                  // the panel keeps its focus; only its list and marks move
                    var ul = panel.querySelector('.iris-awf-probs');
                    var probs = problemsOf(n.id).slice().sort(function (a, b) { return C.levelRank(a.level) - C.levelRank(b.level); });
                    var html = probs.map(function (p) { return '<li class="' + esc(p.level) + '">' + esc(p.message) + '</li>'; }).join('');
                    if (ul && probs.length) { ul.innerHTML = html; } else if (ul) { ul.remove(); } else if (probs.length) {
                        var head = panel.querySelector('.iris-awf-ph');
                        if (head) { head.insertAdjacentHTML('afterend', '<ul class="iris-awf-probs">' + html + '</ul>'); }
                    }
                    marks();
                }
            },
            focusField: function (id, field) {
                if (!nodeOf(id)) { return false; }
                select([id]);
                reveal(id);
                var target = null;
                if (field) {
                    Array.prototype.forEach.call(panel.querySelectorAll('[data-p]'), function (x) {
                        if (!target && (x.getAttribute('data-p') === field || field.indexOf(x.getAttribute('data-p') + '.') === 0)) { target = x; }
                    });
                }
                var f = target ? (target.matches('input, select, textarea') ? target : target.querySelector('input, select, textarea, button')) : null;
                if (f) { f.focus(); if (f.scrollIntoView) { f.scrollIntoView({block: 'nearest'}); } } else if (E.els[id]) { E.els[id].focus(); }
                return true;
            },
            select: function (ids) { select(ids); },
            refresh: function () { draw(); drawPanel(); },
            selected: function () { return E.sel.slice(); },
            addNode: addNode, undo: undo, redo: redo, fit: function (min) { fit(min); }, layout: layout, zoomBy: function (f) { zoomAt(f); },
            connect: connect, remove: remove, copy: copy, cut: cut, duplicate: duplicate, paste: paste,
            view: function () { return {z: E.z, px: E.px, py: E.py}; },
            canUndo: function () { return E.hist.canUndo(); },
            destroy: function () { E.destroyed = true; if (E.resize) { E.resize.disconnect(); E.resize = null; } host.innerHTML = ''; }
        };
    }

    window.IrisWorkflowEditor = {create: create, icon: icon};
})();
