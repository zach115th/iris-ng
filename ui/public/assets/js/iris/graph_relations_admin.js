/* Settings -> Graph relations (iris-ng 2026-12-03): the relation types analysts draw on the case Graph tab.
 *
 * window.IrisGraphRelations.mountSettings(el) - the list (drag to reorder, or the arrows), the selected type's details,
 * Edit / Delete, and the Add / Edit dialog (label, name, description, direction, colour, line style, STIX relationship,
 * a preview). Reads and writes /api/v2/manage/graph-relations. Every server value reaches markup through esc(); ids
 * through id(); colours and line styles through the allowlists below. POST bodies carry csrf_token.
 */
(function () {
    'use strict';
    if (window.IrisGraphRelations) { return; }
    var R = {};
    var IrisHelp = window.IrisHelp || {icon: function () { return ''; }};
    var API = '/api/v2/manage/graph-relations';
    var COLORS = [['slate', '#64748b'], ['gray', '#6b7280'], ['red', '#ef4444'], ['orange', '#f97316'], ['amber', '#f59e0b'],
        ['yellow', '#eab308'], ['lime', '#84cc16'], ['green', '#22c55e'], ['emerald', '#10b981'], ['teal', '#14b8a6'],
        ['cyan', '#06b6d4'], ['sky', '#0ea5e9'], ['blue', '#3b82f6'], ['indigo', '#6366f1'], ['violet', '#8b5cf6'],
        ['purple', '#a855f7'], ['fuchsia', '#d946ef'], ['pink', '#ec4899'], ['rose', '#f43f5e']];
    var LINES = [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']];

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function id(v) { var s = String(v == null ? '' : v); return /^\d+$/.test(s) ? String(parseInt(s, 10)) : null; }
    function hex(name) {
        for (var i = 0; i < COLORS.length; i++) { if (COLORS[i][0] === name) { return COLORS[i][1]; } }
        return COLORS[0][1];
    }
    function line(name) {
        for (var i = 0; i < LINES.length; i++) { if (LINES[i][0] === name) { return LINES[i][0]; } }
        return 'solid';
    }
    R.sample = function (t, width) {
        var c = hex(t.color), w = width || 40, l = line(t.line_style);
        return '<svg width="' + w + '" height="10" aria-hidden="true"><line x1="1" y1="5" x2="' + (t.directed ? w - 8 : w - 1) + '" y2="5" stroke="' + c +
            '" stroke-width="2"' + (l === 'dashed' ? ' stroke-dasharray="5 3"' : l === 'dotted' ? ' stroke-dasharray="1.5 2.5"' : '') + '/>' +
            (t.directed ? '<path d="M' + (w - 8) + ' 1 L' + (w - 1) + ' 5 L' + (w - 8) + ' 9 Z" fill="' + c + '"/>' : '') + '</svg>';
    };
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

    function nameFromLabel(label) {
        var s = String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (!s || !/^[a-z]/.test(s)) { s = 'r_' + s; }
        return s.slice(0, 64).replace(/_+$/, '');
    }

    R.mountSettings = function (el) {
        var state = {types: [], sel: null, editing: null};
        el.innerHTML =
            '<div class="card mb-3"><div class="card-body d-flex align-items-start justify-content-between flex-wrap" style="gap:10px;">' +
            '<div><h1 class="card-title mb-0" style="font-size:1.15rem;">Graph relations ' + IrisHelp.icon('graph.relation_types') + '</h1>' +
            '<div class="iris-cg-muted">Relation types analysts draw between objects on the case graph, with how they look and how they export to STIX.</div></div>' +
            '<div class="d-flex flex-wrap" style="gap:6px;">' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-gr="refresh">Refresh</button>' +
            '<button type="button" class="btn btn-sm btn-primary" data-gr="new">+ Add relation type</button></div></div>' +
            '<div class="px-3 pb-2 iris-cg-muted" data-gr="msg" role="status"></div></div>' +
            '<div class="iris-gr-wrap"><div class="iris-gr-panel">' +
            '<div class="iris-gr-head"><span>Relation types <span data-gr="count"></span></span><span>Drag to reorder</span></div>' +
            '<ul class="iris-gr-list" data-gr="list" aria-label="Relation types"><li class="p-3 iris-cg-muted">Loading…</li></ul></div>' +
            '<div class="iris-gr-panel" data-gr="detail"></div></div>';
        var q = function (sel) { return el.querySelector(sel); };
        function msg(t) { q('[data-gr="msg"]').textContent = t || ''; }

        function load(keep) {
            return api(API + '?counts=true').then(function (res) {
                if (!res.ok || !Array.isArray(res.j)) {
                    q('[data-gr="list"]').innerHTML = '<li class="p-3 text-danger">' + esc(errText(res)) + '</li>';
                    return;
                }
                state.types = res.j;
                if (!keep || !state.types.some(function (t) { return t.id === state.sel; })) {
                    state.sel = state.types.length ? state.types[0].id : null;
                }
                drawList();
                drawDetail();
            });
        }
        function drawList() {
            q('[data-gr="count"]').textContent = state.types.length;
            q('[data-gr="list"]').innerHTML = state.types.map(function (t) {
                var n = Number(t.in_use_count || 0);
                return '<li class="iris-gr-li' + (t.id === state.sel ? ' active' : '') + '" draggable="true" data-id="' + id(t.id) +
                    '" tabindex="0" role="button" aria-pressed="' + (t.id === state.sel) + '">' +
                    '<span class="iris-gr-handle" aria-hidden="true">&#10303;</span>' + R.sample(t, 40) +
                    '<span class="iris-gr-main"><b>' + esc(t.label) + '</b><span class="iris-gr-name">' + esc(t.name) + '</span></span>' +
                    (t.builtin ? '<span class="iris-gr-builtin" title="Built-in: cannot be deleted">Built-in</span>' : '') +
                    (t.derived ? '<span class="iris-gr-builtin" title="Drawn from the timeline">Timeline</span>' : '') +
                    '<span class="iris-gr-use">' + n + ' relation' + (n === 1 ? '' : 's') + '</span></li>';
            }).join('') || '<li class="p-3 iris-cg-muted">No relation type.</li>';
        }
        function kv(k, v, wide) {
            return '<div' + (wide ? ' style="grid-column:1 / -1;"' : '') + '><div class="k">' + k + '</div><div class="v">' + v + '</div></div>';
        }
        function drawDetail() {
            var d = q('[data-gr="detail"]');
            var t = state.types.filter(function (x) { return x.id === state.sel; })[0];
            if (!t) { d.innerHTML = '<div class="iris-gr-head"><span>Details</span></div><div class="p-3 iris-cg-muted">Select a relation type.</div>'; return; }
            var idx = state.types.indexOf(t);
            var n = Number(t.in_use_count || 0);
            d.innerHTML = '<div class="iris-gr-head"><span>Details <span style="text-transform:none;letter-spacing:0;">' + esc(t.label) + '</span></span>' +
                '<span class="d-flex" style="gap:6px;">' +
                '<button type="button" class="btn btn-sm btn-outline-secondary" data-gr="up"' + (idx === 0 ? ' disabled' : '') + ' aria-label="Move up">&uarr;</button>' +
                '<button type="button" class="btn btn-sm btn-outline-secondary" data-gr="down"' + (idx === state.types.length - 1 ? ' disabled' : '') + ' aria-label="Move down">&darr;</button>' +
                '<button type="button" class="btn btn-sm btn-outline-secondary" data-gr="edit">Edit</button>' +
                '<button type="button" class="btn btn-sm btn-outline-danger" data-gr="del"' + (t.builtin ? ' disabled' : '') + '>Delete</button></span></div>' +
                '<div class="iris-gr-kv">' +
                kv('Label', esc(t.label)) + kv('Name', '<span class="iris-gr-name">' + esc(t.name) + '</span>') +
                kv('Description', t.description ? esc(t.description) : '<span class="iris-cg-muted">—</span>', true) +
                kv('Direction', t.directed ? 'Directed (source → target)' : 'Undirected') +
                kv('Line', R.sample(t, 40) + ' ' + esc(t.line_style) + ', ' + esc(t.color)) +
                kv('STIX relationship ' + IrisHelp.icon('graph.stix'), '<span class="iris-gr-name">' + esc(t.stix_relationship) + '</span>') +
                kv('In use', n + ' relation' + (n === 1 ? '' : 's')) +
                kv('Origin', t.builtin ? 'Built-in' : 'Added here') + kv('Type ID', id(t.id)) + '</div>' +
                (t.builtin ? '<div class="px-3 pb-3 iris-cg-muted small">Cannot be deleted: built-in relation types cannot be deleted.' +
                    (t.derived ? ' Drawn from the timeline (two objects on the same event), never by hand.' : '') + '</div>' :
                    n ? '<div class="px-3 pb-3 iris-cg-muted small">In use: change or delete its relations on the case graphs before deleting it.</div>' : '');
        }
        function reorder(ids) {
            api(API + '/reorder', 'POST', {ids: ids}).then(function (res) {
                if (!res.ok) { msg(errText(res)); return; }
                state.types = res.j;
                drawList();
                drawDetail();
            });
        }
        function move(delta) {
            var ids = state.types.map(function (t) { return t.id; });
            var i = ids.indexOf(state.sel), j = i + delta;
            if (i < 0 || j < 0 || j >= ids.length) { return; }
            ids.splice(j, 0, ids.splice(i, 1)[0]);
            reorder(ids);
        }

        function dialog(t) {
            var m = document.getElementById('iris-gr-modal');
            var cur = t ? Object.assign({}, t) : {label: '', name: '', description: '', directed: true, color: 'slate', line_style: 'solid', stix_relationship: 'related-to'};
            state.editing = t ? t.id : null;
            state.nameTouched = !!t;
            m.querySelector('.modal-title').textContent = t ? 'Edit relation type' : 'Add relation type';
            m.querySelector('#iris-gr-modal-sub').textContent = t ? '' : 'Appended to the end of the list, so last in the relation pickers.';
            m.querySelector('[data-gr="save"]').textContent = t ? 'Save' : 'Create';
            m.querySelector('.modal-body').innerHTML =
                '<label class="iris-cg-lbl" for="iris-gr-label">Label *</label><input id="iris-gr-label" class="form-control form-control-sm" maxlength="64" value="' + esc(cur.label) + '">' +
                '<label class="iris-cg-lbl mt-2" for="iris-gr-name">Name *</label><input id="iris-gr-name" class="form-control form-control-sm" maxlength="64" value="' + esc(cur.name) + '"' + (t && t.builtin ? ' disabled' : '') + ' style="font-family:monospace;">' +
                '<div class="iris-cg-muted small">Identifier used by the API and the exports: lower case letters, digits and underscores.' + (t && t.builtin ? ' A built-in keeps its name.' : '') + '</div>' +
                '<label class="iris-cg-lbl mt-2" for="iris-gr-desc">Description</label><textarea id="iris-gr-desc" class="form-control form-control-sm" rows="2" maxlength="2000" placeholder="When to use this relation">' + esc(cur.description || '') + '</textarea>' +
                '<div class="iris-gr-toggle mt-2"><div><b>Directed</b><div class="iris-cg-muted small">Drawn with an arrow from the source to the target.</div></div>' +
                '<input type="checkbox" class="form-check-input" id="iris-gr-dir" role="switch"' + (cur.directed ? ' checked' : '') + ' aria-label="Directed"></div>' +
                '<div class="iris-cg-lbl mt-2">Colour</div><div class="iris-gr-swatches" role="radiogroup" aria-label="Colour">' +
                COLORS.map(function (c) {
                    return '<button type="button" role="radio" aria-checked="' + (c[0] === cur.color) + '" data-gr="color" data-color="' + c[0] + '" title="' + c[0] + '" style="background:' + c[1] + ';"><span class="visually-hidden">' + c[0] + '</span></button>';
                }).join('') + '</div>' +
                '<div class="iris-cg-lbl mt-2">Line style</div><div class="iris-gr-lines" role="radiogroup" aria-label="Line style">' +
                LINES.map(function (l) {
                    return '<button type="button" role="radio" aria-checked="' + (l[0] === cur.line_style) + '" data-gr="line" data-line="' + l[0] + '">' + R.sample({color: 'slate', line_style: l[0]}, 26) + ' ' + l[1] + '</button>';
                }).join('') + '</div>' +
                '<label class="iris-cg-lbl mt-2" for="iris-gr-stix">STIX relationship</label><input id="iris-gr-stix" class="form-control form-control-sm" maxlength="64" value="' + esc(cur.stix_relationship) + '" style="font-family:monospace;">' +
                '<div class="iris-cg-muted small">relationship_type of the STIX 2.1 export (e.g. communicates-with, uses).</div>' +
                '<div class="iris-gr-preview mt-2"><span class="iris-cg-muted small">Preview</span> <span data-gr="preview"></span></div>' +
                '<div class="text-danger small mt-2" data-gr="err" role="alert"></div>';
            state.draft = cur;
            preview();
            openModal(m);
        }
        function preview() {
            var m = document.getElementById('iris-gr-modal');
            var d = state.draft;
            d.directed = m.querySelector('#iris-gr-dir').checked;
            m.querySelector('[data-gr="preview"]').innerHTML = 'A ' + R.sample(d, 60) + ' B <span class="iris-cg-muted">' + esc(m.querySelector('#iris-gr-label').value || 'Relation') + '</span>';
        }
        function save() {
            var m = document.getElementById('iris-gr-modal');
            var body = {label: m.querySelector('#iris-gr-label').value, description: m.querySelector('#iris-gr-desc').value,
                directed: m.querySelector('#iris-gr-dir').checked, color: state.draft.color, line_style: state.draft.line_style,
                stix_relationship: m.querySelector('#iris-gr-stix').value};
            var nameEl = m.querySelector('#iris-gr-name');
            if (!nameEl.disabled) { body.name = nameEl.value; }
            var req = state.editing ? api(API + '/' + id(state.editing), 'PUT', body) : api(API, 'POST', body);
            var btn = m.querySelector('[data-gr="save"]');
            btn.disabled = true;
            req.then(function (res) {
                btn.disabled = false;
                if (!res.ok) { m.querySelector('[data-gr="err"]').textContent = errText(res); return; }
                closeModal(m);
                state.sel = res.j.id;
                msg(state.editing ? 'Saved.' : 'Added "' + res.j.label + '".');
                load(true);
            });
        }

        el.addEventListener('click', function (ev) {
            var li = ev.target.closest('.iris-gr-li');
            // an action is a button: the list itself carries data-gr="list", so a row's nearest [data-gr] is the list
            var b = ev.target.closest('button[data-gr]');
            if (li && !b) {
                var lid = parseInt(li.getAttribute('data-id'), 10);
                if (state.types.some(function (t) { return t.id === lid; })) { state.sel = lid; drawList(); drawDetail(); }
                return;
            }
            if (!b) { return; }
            var a = b.getAttribute('data-gr');
            var t = state.types.filter(function (x) { return x.id === state.sel; })[0];
            if (a === 'refresh') { load(true); }
            else if (a === 'new') { dialog(null); }
            else if (a === 'edit' && t) { dialog(t); }
            else if (a === 'up') { move(-1); }
            else if (a === 'down') { move(1); }
            else if (a === 'del' && t && !t.builtin) {
                if (!window.confirm('Delete the relation type "' + t.label + '"?')) { return; }
                api(API + '/' + id(t.id), 'DELETE').then(function (res) {
                    if (!res.ok) { msg(errText(res)); return; }
                    msg('Deleted "' + t.label + '".');
                    load(false);
                });
            }
        });
        el.addEventListener('keydown', function (ev) {
            var li = ev.target.closest('.iris-gr-li');
            if (li && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); li.click(); }
        });
        var dragId = null;
        el.addEventListener('dragstart', function (ev) {
            var li = ev.target.closest('.iris-gr-li');
            if (li) { dragId = parseInt(li.getAttribute('data-id'), 10); ev.dataTransfer.effectAllowed = 'move'; }
        });
        el.addEventListener('dragover', function (ev) { if (dragId !== null && ev.target.closest('.iris-gr-li')) { ev.preventDefault(); } });
        el.addEventListener('drop', function (ev) {
            var li = ev.target.closest('.iris-gr-li');
            if (!li || dragId === null) { return; }
            ev.preventDefault();
            var to = parseInt(li.getAttribute('data-id'), 10);
            var ids = state.types.map(function (t) { return t.id; });
            var i = ids.indexOf(dragId), j = ids.indexOf(to);
            dragId = null;
            if (i < 0 || j < 0 || i === j) { return; }
            ids.splice(j, 0, ids.splice(i, 1)[0]);
            reorder(ids);
        });
        var m = document.getElementById('iris-gr-modal');
        m.addEventListener('click', function (ev) {
            var b = ev.target.closest('[data-gr]');
            if (!b) { return; }
            var a = b.getAttribute('data-gr');
            if (a === 'save') { save(); return; }
            if (a === 'color') {
                var c = COLORS.filter(function (x) { return x[0] === b.getAttribute('data-color'); })[0];
                if (c) { state.draft.color = c[0]; }
                m.querySelectorAll('[data-gr="color"]').forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
                preview();
            } else if (a === 'line') {
                state.draft.line_style = line(b.getAttribute('data-line'));
                m.querySelectorAll('[data-gr="line"]').forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
                preview();
            }
        });
        m.addEventListener('input', function (ev) {
            if (ev.target.id === 'iris-gr-label' && !state.nameTouched) {
                m.querySelector('#iris-gr-name').value = nameFromLabel(ev.target.value);
            }
            if (ev.target.id === 'iris-gr-name') { state.nameTouched = true; }
            preview();
        });
        m.addEventListener('change', function (ev) { if (ev.target.id === 'iris-gr-dir') { preview(); } });
        load(false);
    };

    window.IrisGraphRelations = R;
})();
