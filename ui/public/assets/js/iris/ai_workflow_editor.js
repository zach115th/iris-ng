/* Settings -> AI workflows: the canvas and the panel of the selected node (iris-ng 2026-12-16).
 *
 * window.IrisWorkflowEditor.create(host, {vocab, graph, readOnly, onChange, onMessage}) -> editor
 *   editor.graph()                 a copy of the graph as it stands
 *   editor.load(graph)             replace it (the undo history starts again)
 *   editor.setProblems(list)       the server's problems: a mark on each node, and the panel's list and fields
 *   editor.focusField(node, field) select the node, open the panel on the field the problem names
 *   editor.addNode(type) / undo() / redo() / fit() / zoomBy(f) / layout() / select(ids) / destroy()
 *
 * Nodes are HTML boxes placed absolutely in a layer moved by a CSS transform (pan and zoom); connections are SVG curves
 * in the same layer. Drag a box to move it (an 8 px grid), drag the background to pan, the wheel zooms, drag from an
 * output (right side) onto another box to connect. Keyboard: Tab goes through the boxes, arrows move the chosen ones,
 * Enter opens the panel, Delete removes, Ctrl+Z / Ctrl+Y, Ctrl+C / Ctrl+V, Ctrl+A, Escape. The panel's Connections part
 * connects without a mouse. All text reaches markup through esc(); what the graph decides is IrisWorkflowCore's.
 */
(function () {
    'use strict';
    if (window.IrisWorkflowEditor) { return; }
    var C = window.IrisWorkflowCore;
    var NODE_W = 216, IN_Y = 17, ZMIN = 0.25, ZMAX = 2;
    var ICONS = {trigger: 'T', gather: 'G', find_related: 'R', ai: 'AI', condition: 'IF', set: '=', suggest: 'S', ask: 'Q',
        http: 'H', notify: '!', delay: 'W', run_workflow: 'WF', stop: '■', note: 'N'};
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

        host.innerHTML =
            '<div class="iris-awf-ed' + (ro ? ' iris-awf-ro' : '') + '">' +
            (ro ? '' : '<div class="iris-awf-palette" role="toolbar" aria-label="Add a node">' +
                '<div class="iris-awf-palette-h">Add</div>' +
                (V.node_types || []).map(function (t) {
                    return '<button type="button" class="iris-awf-pal" data-add="' + esc(t.name) + '" title="' +
                        esc('Add ' + t.label + (t.name === 'trigger' ? ' (one per workflow)' : '')) + '"><span class="iris-awf-ico t-' +
                        esc(t.name) + '" aria-hidden="true">' + esc(ICONS[t.name] || '') + '</span>' + esc(t.label) + '</button>';
                }).join('') + '</div>') +
            '<div class="iris-awf-main">' +
            '<div class="iris-awf-tools" role="toolbar" aria-label="Canvas">' +
            (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-tool="undo" title="Undo (Ctrl+Z)">Undo</button>' +
                '<button type="button" class="btn btn-xs btn-outline-secondary" data-tool="redo" title="Redo (Ctrl+Y)">Redo</button>' +
                '<span class="iris-awf-sep"></span>') +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-tool="out" title="Zoom out" aria-label="Zoom out">−</button>' +
            '<span class="iris-awf-zoom" aria-live="polite">100%</span>' +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-tool="in" title="Zoom in" aria-label="Zoom in">+</button>' +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-tool="fit" title="Show the whole workflow">Fit</button>' +
            (ro ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-tool="layout" title="Place every node in columns from the trigger">Arrange</button>' +
                '<span class="iris-awf-sep"></span>' +
                '<button type="button" class="btn btn-xs btn-outline-danger" data-tool="delete" title="Delete what is chosen (Delete)">Delete</button>') +
            '<span class="iris-awf-hint">' + (ro ? 'Read only.' : 'Drag an output onto a node to connect. Tab and the arrows work too.') + '</span></div>' +
            '<div class="iris-awf-canvas" tabindex="-1" aria-label="Workflow canvas" id="' + idBase + '-canvas">' +
            '<div class="iris-awf-layer"><svg class="iris-awf-edges" aria-hidden="true"></svg><div class="iris-awf-nodes" role="list" aria-label="Nodes"></div></div>' +
            '<svg class="iris-awf-wire" aria-hidden="true"><path></path></svg>' +
            '<div class="iris-awf-empty" hidden>' + (ro ? 'This version holds no nodes.' : 'Add a Trigger from the list on the left to start.') + '</div>' +
            '</div></div>' +
            '<aside class="iris-awf-panel" aria-label="The chosen node" aria-live="polite"></aside></div>';
        var root = host.querySelector('.iris-awf-ed');
        var canvas = root.querySelector('.iris-awf-canvas');
        var layer = root.querySelector('.iris-awf-layer');
        var svg = root.querySelector('.iris-awf-edges');
        var box = root.querySelector('.iris-awf-nodes');
        var wire = root.querySelector('.iris-awf-wire');
        var panel = root.querySelector('.iris-awf-panel');

        /* ------------------------------------------------------------------ the model */
        function text() { return JSON.stringify(E.graph); }
        function before(key) { if (!ro) { E.hist.record(text(), key); } }
        function changed(kind) {
            tools();
            if (opts.onChange) { opts.onChange(kind || 'graph'); }
        }
        function message(t) { if (opts.onMessage) { opts.onMessage(t); } }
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
                return '<div class="iris-awf-out"><span>' + esc(C.portLabel(p)) + '</span><button type="button" class="iris-awf-port p-' + esc(p) +
                    '" data-port="' + esc(p) + '" tabindex="-1" aria-label="' + esc('Output ' + C.portLabel(p) + ' of ' + nodeName(n)) +
                    '" title="' + esc('Drag onto a node to connect "' + C.portLabel(p) + '"') + '"></button></div>';
            }).join('');
            return '<div class="iris-awf-node t-' + esc(n.type) + (chosen ? ' is-sel' : '') + (lvl ? ' has-' + esc(lvl) : '') +
                '" role="listitem" tabindex="0" data-node="' + esc(n.id) + '" style="left:' + (Number(n.x) || 0) + 'px;top:' + (Number(n.y) || 0) +
                'px" aria-label="' + esc(typeLabel(n.type) + (n.label ? ': ' + n.label : '') + ' (' + n.id + ')' +
                    (probs.length ? ', ' + probs.length + ' problem' + (probs.length === 1 ? '' : 's') : '')) + '" aria-selected="' + chosen + '">' +
                (t.executed && n.type !== 'trigger' ? '<span class="iris-awf-in" aria-hidden="true"></span>' : '') +
                '<div class="iris-awf-nh"><span class="iris-awf-ico t-' + esc(n.type) + '" aria-hidden="true">' + esc(ICONS[n.type] || '') + '</span>' +
                '<span class="iris-awf-nt">' + esc(nodeName(n)) + '</span>' +
                (lvl ? '<span class="iris-awf-mark ' + esc(lvl) + '" title="' + esc(probs.map(function (p) { return p.message; }).join('\n')) + '">' +
                    (lvl === 'warning' ? '!' : '●') + '</span>' : '') + '</div>' +
                '<div class="iris-awf-ns">' + esc(C.summary(n, V)) + '</div>' +
                '<div class="iris-awf-nid">' + esc(n.type === 'note' ? '' : n.id) + '</div>' +
                (ports ? '<div class="iris-awf-outs">' + ports + '</div>' : '') + '</div>';
        }
        function draw() {
            var keep = document.activeElement && box.contains(document.activeElement) ? document.activeElement.getAttribute('data-node') : null;
            box.innerHTML = E.graph.nodes.map(nodeHtml).join('');
            E.els = Object.create(null);
            Array.prototype.forEach.call(box.querySelectorAll('[data-node]'), function (el) { E.els[el.getAttribute('data-node')] = el; });
            root.querySelector('.iris-awf-empty').hidden = E.graph.nodes.length > 0;
            edges();
            if (keep && E.els[keep]) { E.els[keep].focus({preventScroll: true}); }
            tools();
        }
        function outPoint(id, port) {
            var el = E.els[id], n = nodeOf(id);
            if (!el || !n) { return null; }
            var b = el.querySelector('.iris-awf-port[data-port="' + port + '"]');
            if (!b) { return null; }
            return {x: n.x + el.offsetWidth, y: n.y + b.parentNode.offsetTop + b.parentNode.offsetHeight / 2};
        }
        function inPoint(id) {
            var n = nodeOf(id);
            return n ? {x: n.x, y: n.y + IN_Y} : null;
        }
        function curve(a, b) {
            var dx = Math.max(40, Math.abs(b.x - a.x) / 2);
            return 'M' + a.x + ' ' + a.y + ' C' + (a.x + dx) + ' ' + a.y + ' ' + (b.x - dx) + ' ' + b.y + ' ' + b.x + ' ' + b.y;
        }
        function edges() {
            var out = '';
            E.graph.edges.forEach(function (e, i) {
                var a = outPoint(e.from, e.port), b = inPoint(e.to);
                if (!a || !b) { return; }
                var d = curve(a, b), on = E.edge !== null && E.edge === i;
                out += '<g class="iris-awf-edge p-' + esc(e.port) + (on ? ' is-sel' : '') + '" data-edge="' + i + '">' +
                    '<path class="hit" d="' + d + '"></path><path class="line" d="' + d + '"></path></g>';
            });
            svg.innerHTML = out;
        }
        function place() {
            layer.style.transform = 'translate(' + E.px + 'px,' + E.py + 'px) scale(' + E.z + ')';
            root.querySelector('.iris-awf-zoom').textContent = Math.round(E.z * 100) + '%';
        }
        function tools() {
            if (ro) { return; }
            var u = root.querySelector('[data-tool="undo"]'), r = root.querySelector('[data-tool="redo"]'), d = root.querySelector('[data-tool="delete"]');
            if (u) { u.disabled = !E.hist.canUndo(); }
            if (r) { r.disabled = !E.hist.canRedo(); }
            if (d) { d.disabled = !E.sel.length && E.edge === null; }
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
            message(E.sel.length === 1 ? 'Copied 1 node.' : 'Copied ' + E.sel.length + ' nodes.');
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
        function fit() {
            var r = canvas.getBoundingClientRect();
            if (!E.graph.nodes.length || !r.width) { E.z = 1; E.px = 0; E.py = 0; place(); return; }
            var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            E.graph.nodes.forEach(function (n) {
                var el = E.els[n.id];
                x0 = Math.min(x0, n.x);
                y0 = Math.min(y0, n.y);
                x1 = Math.max(x1, n.x + (el ? el.offsetWidth : NODE_W));
                y1 = Math.max(y1, n.y + (el ? el.offsetHeight : 90));
            });
            var pad = 40;
            E.z = clamp(Math.min((r.width - 2 * pad) / Math.max(1, x1 - x0), (r.height - 2 * pad) / Math.max(1, y1 - y0), 1), ZMIN, ZMAX);
            E.px = (r.width - (x1 - x0) * E.z) / 2 - x0 * E.z;
            E.py = (r.height - (y1 - y0) * E.z) / 2 - y0 * E.z;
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
        var TEMPLATE_HINT = 'A template: {{ entity.name }}, {{ nodes.<id>.output.<field> }}, {{ vars.<name> }}, {{ trigger.event }}.';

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
                'Somebody can run it on a case or an alert (the Suggestions panel and the item menus)') + '</div>';
            html += row('Menu label', pid + '-ml', inputHtml(pid + '-ml', 'config.manual_label', 'manual_label', c.manual_label, ' maxlength="80" placeholder="' +
                esc(n.label || 'The workflow\'s name') + '"'), 'What the item menus show.');
            html += scheduleHtml(c, pid);
            html += '<div class="iris-awf-fld" data-p="called">' + checkHtml(pid + '-called', 'config.called', 'called', !!c.called,
                'Another workflow can run it (its Run workflow node)') + '</div>';
            return html;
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
        function secretInput(id, f, p, value, label) {
            var MASK = (V.http || {}).mask || '';
            var kept = !!value && value === MASK;
            return '<input type="password" class="form-control form-control-sm" id="' + id + '" data-f="' + esc(f) + '" data-p="' + esc(p) + '" autocomplete="new-password" value="' +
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
                '<div class="iris-awf-hint2">A secret value is stored sealed and never shown again; left as it is, the saved value is kept.</div></div>';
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
                    c.auth === 'basic' ? 'Password' : 'Token'), 'Stored sealed; left as it is, the saved value is kept.');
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
                    '<p class="iris-awf-muted">' + (ro ? 'Choose a node to read its settings.' : 'Choose a node to change its settings. Shift-click chooses more than one.') + '</p>';
                return;
            }
            var pid = idBase + '-' + n.id, c = isObj(n.config) ? n.config : {};
            var probs = problemsOf(n.id).slice().sort(function (a, b) { return C.levelRank(a.level) - C.levelRank(b.level); });
            var html = '<h4 class="iris-awf-ph"><span class="iris-awf-ico t-' + esc(n.type) + '" aria-hidden="true">' + esc(ICONS[n.type] || '') + '</span>' +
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
                var cur = Array.isArray(c[lkey]) ? c[lkey].filter(function (x) { return x !== item; }) : [];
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
            if (add && !ro) { addNode(add.getAttribute('data-add')); return; }
            var tool = ev.target.closest('.iris-awf-tools [data-tool]');
            if (!tool) { return; }
            var t = tool.getAttribute('data-tool');
            if (t === 'undo') { undo(); } else if (t === 'redo') { redo(); } else if (t === 'in') { zoomAt(1.2); } else if (t === 'out') { zoomAt(1 / 1.2); }
            else if (t === 'fit') { fit(); } else if (t === 'delete') { remove(); } else if (t === 'layout') { layout(); }
        });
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

        function layout() {
            if (ro) { return; }
            before();
            C.layout(E.graph, V);
            draw();
            fit();
            changed();
        }
        function load(graph) {
            var g = isObj(graph) ? C.clone(graph) : {};
            E.graph = {nodes: Array.isArray(g.nodes) ? g.nodes.filter(isObj) : [], edges: Array.isArray(g.edges) ? g.edges.filter(isObj) : []};
            E.graph.nodes.forEach(function (n) { if (!isObj(n.config)) { n.config = C.defaults(n.type, V); } });
            E.sel = [];
            E.edge = null;
            E.hist.clear();
            draw();
            drawPanel();
            fit();
        }
        load(opts.graph);

        return {
            el: root,
            graph: function () { return {nodes: C.clone(E.graph.nodes), edges: C.clone(E.graph.edges)}; },
            load: load,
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
            addNode: addNode, undo: undo, redo: redo, fit: fit, layout: layout, zoomBy: function (f) { zoomAt(f); },
            connect: connect, remove: remove,
            view: function () { return {z: E.z, px: E.px, py: E.py}; },
            canUndo: function () { return E.hist.canUndo(); },
            destroy: function () { E.destroyed = true; host.innerHTML = ''; }
        };
    }

    window.IrisWorkflowEditor = {create: create};
})();
