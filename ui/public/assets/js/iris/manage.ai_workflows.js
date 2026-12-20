/* Settings -> AI -> Workflows (iris-ng 2026-12-16; the categories, the library, the Runs page, the editor's top bar,
 * settings drawer and JSON 2026-12-18; the owner and sharing, the Run dialog and the JSON guide 2026-12-18): the list,
 * the editor (the canvas, Versions, Runs), the Run dialog and the run inspector.
 *
 * window.IrisAiWorkflows.mount(el). Reads and writes /api/v2/manage/ai-workflows (payload-direct; errors {message,
 * data: {field, problems}}; a POST carries csrf_token in its JSON body); a run for real goes to
 * /api/v2/ai-workflows/<id>/run. The page embeds the vocabulary and the global settings (#iris-awf-data): the switch and
 * the day's budget are Server settings -> AI's, and this page only says when they keep every workflow from starting.
 * The address says where we are: `?workflow=<id>|new&tab=graph|settings|versions|runs&run=<id>` the editor (settings =
 * the canvas with its settings drawer open), `?view=runs[&run=<id>]` the page of every run, `?view=library` the list
 * with the library open. The graph is IrisWorkflowEditor's; after each change the server checks it (POST /check, a
 * moment later): what it finds is what the editor marks.
 *
 * The list: the shared categories on the left (All, Uncategorised, each category; a builder adds, renames and deletes
 * them; a workflow goes into one by dragging its row onto it or by its Move menu), a search, the table. New opens an
 * empty editor; the Library (the built-in templates and what builders published) adds an unsaved copy; Import reads a
 * file; Duplicate copies one; the JSON guide says how a file is written. Nothing is stored, and nothing runs, until
 * Save, and a workflow starts switched off; a copy, an export or a published entry never carries an HTTP request's
 * secrets, while a keystore reference ({{ key('NAME') }}: it names an entry) goes with all three. Publish puts a
 * saved workflow in the library for every builder; its publisher or an administrator takes it out.
 *
 * Who may do what with a workflow is the server's word, each one's `access`: `view` (open it, run it as a test, export
 * or copy it), `edit` (change its graph, name and description too) or `manage` (its owner, an administrator: switch it,
 * file it, set its limits, share it, publish it, delete it). What the user may not do is not offered: a row's button
 * becomes a gap, the editor opens read-only or with those fields locked. Run tries a workflow on a case or an alert: a
 * test run by default, a run for real only when the workflow can be run by hand and is switched on.
 *
 * Everything reaches markup through esc(); ids through num(); choices through tables; icons are the editor's constant
 * markup (IrisWorkflowEditor.icon).
 */
(function () {
    'use strict';
    if (window.IrisAiWorkflows) { return; }
    var C = window.IrisWorkflowCore;
    var API = '/api/v2/manage/ai-workflows';
    var VIEWS = [['graph', 'Canvas', 'workflow'], ['versions', 'Versions', 'versions'], ['runs', 'Runs', 'runs']];
    var HEAD_FIELDS = ['name', 'is_enabled'];
    var DRAWER_FIELDS = ['description', 'category_id', 'runs_per_hour', 'tokens_per_run', 'dedup_minutes', 'skip_while_active'];
    var RUN_STATUS = {queued: ['wait', 'Queued'], running: ['wait', 'Running'], waiting: ['wait', 'Waiting'], succeeded: ['ok', 'Succeeded'],
        failed: ['bad', 'Failed'], cancelled: ['', 'Cancelled'], skipped: ['', 'Skipped']};
    var STEP_STATUS = {running: ['wait', 'Running'], succeeded: ['ok', 'Done'], failed: ['bad', 'Failed'], interrupted: ['bad', 'Interrupted']};
    var RUN_TRIGGER = {manual: 'By hand', schedule: 'On a schedule', workflow: 'Another workflow', test: 'Test run'};
    var ACTIVE = {queued: true, running: true, waiting: true};
    var DRAWER_KEY = 'iris-ng.ai-workflows.settings-open';
    var DRAG_PREFIX = 'iris-ng-ai-workflow:';
    var FIRST_ZOOM = 0.6;              // a workflow opens no smaller than this: a large one from its start (the minimap shows the rest)
    var LEVEL = {view: 1, edit: 2, manage: 3};
    /* a workflow's ways to start, as the list's Trigger column names them */
    var STARTS = [['event', 'Event'], ['schedule', 'Schedule'], ['manual', 'Manual'], ['workflow', 'Workflow']];
    var SETTINGS_URL = '/manage/settings?tab=ai';
    var S = {el: null, V: null, byEvent: {}, skipLabel: {}, settings: null, canAdmin: false, rows: [], cats: [], cat: 'all', find: '',
        view: 'list', w: null, form: null, saved: null, tab: 'graph', drawer: false, drawerPref: false, ed: null, needFit: false, problems: [],
        check: {seq: 0, timer: null, state: 'idle'}, notice: null, busy: false, versions: {rows: null, view: null, ed: null},
        runs: {status: '', wf: '', etype: '', eid: '', rows: null, more: false, open: null, detail: null, timer: null, seq: 0},
        test: null, people: null, templates: null, lib: null, menu: null, modal: null, dragWf: null, wfKey: ''};

    /* ------------------------------------------------------------------ small things */
    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function num(v) { var s = String(v == null ? '' : v); return /^\d{1,15}$/.test(s) ? parseInt(s, 10) : null; }
    function when(iso) { return iso ? String(iso).slice(0, 16).replace('T', ' ') + ' UTC' : ''; }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    function thousands(n) { return String(Math.max(0, Math.floor(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
    function q(sel, root) { return (root || S.el).querySelector(sel); }
    function all(sel, root) { return Array.prototype.slice.call((root || S.el).querySelectorAll(sel)); }
    function csrf() { var el = document.getElementById('csrf_token'); return el ? el.value : ''; }
    function chip(table, status) {
        var s = table.hasOwnProperty(status) ? table[status] : ['', status];
        return '<span class="iris-awf-chip ' + s[0] + '">' + esc(s[1]) + '</span>';
    }
    function pretty(v) { try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); } }
    function ico(name) { return window.IrisWorkflowEditor && window.IrisWorkflowEditor.icon ? window.IrisWorkflowEditor.icon(name) : ''; }
    var IrisHelp = window.IrisHelp || {icon: function () { return ''; }};
    /* what the user may do with a workflow (the server's `access`: view, edit or manage); a row not found may do nothing */
    function can(w, at) { return !!w && LEVEL.hasOwnProperty(w.access) && LEVEL[w.access] >= LEVEL[at]; }
    /* the editor's: a workflow not saved yet is the user's own */
    function edLevel() { return S.w ? (LEVEL.hasOwnProperty(S.w.access) ? S.w.access : 'view') : 'manage'; }
    function edCan(at) { return LEVEL[edLevel()] >= LEVEL[at]; }
    /* where an action the user may not take would be: the same width, nothing to press */
    function gap() { return '<span class="iris-awf-ib is-gap" aria-hidden="true"></span>'; }
    function copyText(text, done) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { toast(true, done); }, function () { toast(false, 'The browser refused the copy.'); });
        } else {
            toast(false, 'This browser offers no copy here.');
        }
    }
    /* a button with an icon; `label` is its text (shown, or only read out with `iconOnly`) */
    function ibtn(iconName, label, attrs, cls, iconOnly) {
        return '<button type="button" class="' + (cls || 'btn btn-sm btn-outline-secondary iris-awf-btn') + '" ' + attrs +
            (iconOnly ? ' title="' + esc(label) + '" aria-label="' + esc(label) + '">' + ico(iconName) : '>' + ico(iconName) + '<span>' + esc(label) + '</span>') + '</button>';
    }

    function api(method, path, body) {
        var opts = {method: method, credentials: 'same-origin', headers: {'Accept': 'application/json'}};
        if (body !== undefined || method === 'POST') {
            var sent = Object.assign({}, body || {});
            if (method === 'POST') { sent.csrf_token = csrf(); }
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(sent);
        }
        return fetch((path.indexOf('/api/') === 0 ? '' : API) + path, opts).then(function (r) {
            if (r.status === 204) { return {ok: true, status: 204, j: {}}; }
            return r.json().then(function (j) { return {ok: r.ok, status: r.status, j: j}; },
                function () { return {ok: false, status: r.status, j: {}}; });
        }, function () { return {ok: false, status: 0, j: {}}; });
    }
    function errText(res) {
        var j = (res && res.j) || {};
        if (j.message) { return String(j.message); }
        return res && res.status ? 'The request failed (HTTP ' + res.status + ').' : 'IRIS did not answer.';
    }
    function errData(res) { var d = res && res.j && res.j.data; return d && typeof d === 'object' ? d : {}; }
    function toast(ok, text) {
        var f = ok ? window.notify_success : window.notify_error;
        if (typeof f === 'function') { f(text); }
    }
    function confirmBox(title, text, button, danger) {
        if (typeof window.swal !== 'function') { return Promise.resolve(window.confirm(title + '\n\n' + text)); }
        return window.swal({title: title, text: text, icon: 'warning', buttons: {cancel: 'Cancel', confirm: button}, dangerMode: !!danger})
            .then(function (yes) { return yes === true; });
    }
    function eventLabel(name) { return S.byEvent.hasOwnProperty(name) ? S.byEvent[name] : name; }
    /* A limit of the vocabulary (a range as [lowest, default, highest]) as whole numbers. The vocabulary is JSON the page
       carries in a script element, and its limits are written into markup (maxlength, min, max, the hints): each one is
       read back through num() first, and a limit that is not whole numbers counts as absent (null, or a range left out),
       so the caller's own default applies whatever the page held. */
    function limits(key) {
        var v = (S.V.limits || {})[key];
        if (Array.isArray(v)) {
            var w = v.map(function (x) { return num(x); });
            return w.length && w.every(function (x) { return x !== null; }) ? w : undefined;
        }
        return v == null ? undefined : num(v);
    }
    function download(name, text) {
        var url = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.parentNode.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
    function fileName(name) {
        var slug = String(name || 'workflow').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');
        return 'ai-workflow-' + (slug || 'workflow') + '.json';
    }
    /* the library's categories: the vocabulary's keys, their labels as text */
    function libCats() { return (S.V.library_categories || []).filter(function (c) { return c && typeof c.key === 'string'; }); }
    function libCatLabel(key) { var c = libCats().filter(function (x) { return x.key === key; })[0]; return c ? String(c.label) : String(key || ''); }

    /* ------------------------------------------------------------------ a dialog: the focus stays inside, Escape and the backdrop close it */
    function openModal(labelId, inner, opts) {
        opts = opts || {};
        closeModal();
        var wrap = document.createElement('div');
        wrap.className = 'iris-awf-modal';
        wrap.innerHTML = '<div class="iris-awf-dialog' + (opts.wide ? ' is-wide' : '') + '" role="dialog" aria-modal="true" tabindex="-1" aria-labelledby="' + labelId + '">' + inner + '</div>';
        document.body.appendChild(wrap);
        var m = {el: wrap, opener: opts.opener || null, closed: false, downOnBackdrop: false};
        m.close = function () {
            if (m.closed) { return; }
            m.closed = true;
            document.removeEventListener('keydown', outside);
            if (S.modal === m) { S.modal = null; }
            if (wrap.parentNode) { wrap.parentNode.removeChild(wrap); }
            if (opts.onClose) { opts.onClose(); }
            if (m.opener && m.opener.isConnected) { m.opener.focus(); }
        };
        wrap.addEventListener('mousedown', function (ev) { m.downOnBackdrop = ev.target === wrap; });
        wrap.addEventListener('click', function (ev) {
            if ((ev.target === wrap && m.downOnBackdrop) || (ev.target.closest && ev.target.closest('[data-close]'))) { m.close(); return; }
            if (opts.onClick) { opts.onClick(ev, m); }
        });
        if (opts.onInput) {
            wrap.addEventListener('input', function (ev) { opts.onInput(ev, m); });
            wrap.addEventListener('change', function (ev) { opts.onInput(ev, m); });
        }
        /* Tab stays in the dialog: from its last control to its first and back, and from the dialog itself or from
           outside it (its text clicked, a control that went away) to its first control (Shift: its last) */
        function tabInto(ev) {
            var f = Array.prototype.slice.call(wrap.querySelectorAll('input, select, textarea, a[href], button:not([disabled])'))
                .filter(function (x) { return !x.closest('[hidden]') && !x.disabled; });
            var a = document.activeElement;
            if (!f.length) { return; }
            if (!wrap.contains(a) || a === wrap.firstChild) { ev.preventDefault(); (ev.shiftKey ? f[f.length - 1] : f[0]).focus(); }
            else if (ev.shiftKey && a === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
            else if (!ev.shiftKey && a === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
        }
        wrap.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape') { ev.preventDefault(); m.close(); return; }
            if (opts.onKey && opts.onKey(ev, m)) { return; }
            if (ev.key === 'Tab') { tabInto(ev); }
        });
        /* the dialog is modal: the keyboard still reaches it when the focus is outside it, unless another dialog has it */
        function outside(ev) {
            var t = ev.target;
            if (S.modal !== m || wrap.contains(t) || (t && t.closest && t.closest('.swal2-container, .swal-overlay, [role="dialog"], [role="alertdialog"]'))) { return; }
            if (ev.key === 'Escape') { ev.preventDefault(); m.close(); }
            else if (ev.key === 'Tab') { tabInto(ev); }
        }
        document.addEventListener('keydown', outside);
        S.modal = m;
        var first = wrap.querySelector(opts.focus || 'input, textarea, select, button:not([disabled])');
        if (first) { first.focus(); }
        return m;
    }
    function closeModal() { if (S.modal) { S.modal.close(); } }
    /* a name asked for (a category's): `submit(value)` answers {ok} or {message}; a refusal keeps the dialog open */
    function askName(title, value, button, submit, opener) {
        var max = limits('category_name') || 64;
        var m = openModal('awf-ask-h', '<h2 class="iris-awf-h2" id="awf-ask-h">' + esc(title) + '</h2>' +
            '<div class="iris-awf-fld"><label for="awf-ask-in">Name</label><input type="text" class="form-control form-control-sm" id="awf-ask-in" maxlength="' + max +
            '" value="' + esc(value) + '" autocomplete="off"></div><p class="iris-awf-err" role="alert" hidden></p>' +
            '<div class="iris-awf-acts iris-awf-dlgacts"><button type="button" class="btn btn-sm btn-primary" data-ask-go>' + esc(button) + '</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-close>Cancel</button></div>', {opener: opener, focus: '#awf-ask-in',
            onClick: function (ev, mm) { if (ev.target.closest('[data-ask-go]')) { go(mm); } },
            onKey: function (ev, mm) { if (ev.key === 'Enter' && ev.target.id === 'awf-ask-in') { ev.preventDefault(); go(mm); return true; } return false; }});
        var input = m.el.querySelector('#awf-ask-in');
        input.select();
        function go(mm) {
            var btn = mm.el.querySelector('[data-ask-go]'), err = mm.el.querySelector('.iris-awf-err');
            if (btn.disabled) { return; }
            btn.disabled = true;
            err.hidden = true;
            submit(input.value).then(function (r) {
                btn.disabled = false;
                if (r && r.ok) { mm.close(); return; }
                err.textContent = (r && r.message) || 'That did not work.';
                err.hidden = false;
                input.classList.add('is-invalid');
                input.focus();
            });
        }
        return m;
    }

    /* ------------------------------------------------------------------ where we are, in the address */
    function setAddress() {
        var p = new URLSearchParams(location.search);
        ['workflow', 'tab', 'run', 'view'].forEach(function (k) { p.delete(k); });
        if (S.view === 'edit') {
            p.set('workflow', S.w ? String(num(S.w.id)) : 'new');
            p.set('tab', S.tab === 'graph' && S.drawer ? 'settings' : S.tab);
            if (S.tab === 'runs' && S.runs.open) { p.set('run', String(num(S.runs.open))); }
        } else if (S.view === 'runs') {
            p.set('view', 'runs');
            if (S.runs.open) { p.set('run', String(num(S.runs.open))); }
        } else if (S.lib) {
            p.set('view', 'library');
        }
        var s = p.toString();
        history.replaceState(history.state, '', location.href.split(/[?#]/)[0] + (s ? '?' + s : ''));
    }

    /* ------------------------------------------------------------------ the list */
    /* how a workflow starts: the Trigger column's badges, each with what it means on hover */
    function startsOf(w) {
        var events = (w.trigger_events || []).map(eventLabel);
        var on = {event: events.length > 0, schedule: !!w.schedule_text, manual: w.manual_enabled === true, workflow: w.called_enabled === true};
        var why = {event: events.join(', '),
            schedule: String(w.schedule_text || '') + (w.is_enabled && w.schedule_next_at ? '. Next: ' + when(w.schedule_next_at) : ''),
            manual: 'Somebody runs it on a case or an alert', workflow: 'Another workflow\'s Run workflow node starts it'};
        return STARTS.filter(function (x) { return on[x[0]]; }).map(function (x) { return {key: x[0], label: x[1], why: why[x[0]]}; });
    }
    function triggerBadges(w) {
        var list = startsOf(w);
        return list.length ? '<div class="iris-awf-trigs">' + list.map(function (x) {
            return '<span class="iris-awf-trig is-' + x.key + '" title="' + esc(x.why) + '">' + esc(x.label) + '</span>';
        }).join('') + '</div>' : '<span class="iris-awf-muted">None yet</span>';
    }
    /* the 24h runs column: how many, how many failed; then what was skipped (since it was made) and the last run */
    function runsCell(w) {
        var html = '<span class="iris-awf-num24">' + esc(thousands(w.runs_24h)) + '</span>' +
            (w.failed_24h ? ' <span class="iris-awf-chip bad">' + esc(thousands(w.failed_24h)) + ' failed</span>' : '');
        var counts = w.skip_counts || {}, total = 0, lines = [];
        Object.keys(counts).forEach(function (k) {
            var n = num(counts[k]) || 0;
            total += n;
            if (n) { lines.push((S.skipLabel[k] || k) + ': ' + n); }
        });
        if (total) {
            html += '<div class="iris-awf-small iris-awf-muted" title="' + esc(lines.join('\n')) + '">Skipped ' + esc(thousands(total)) + ' in all' +
                (w.last_skip_reason ? ', last: ' + esc(S.skipLabel[w.last_skip_reason] || w.last_skip_reason) : '') + '</div>';
        }
        var r = w.last_run;
        if (r) { html += '<div class="iris-awf-small iris-awf-muted">Last ' + chip(RUN_STATUS, r.status) + ' ' + esc(when(r.created_at)) + (r.is_test ? ' (test)' : '') + '</div>'; }
        return html;
    }
    function ownerName(w) { return w.owner ? String(w.owner) : (num(w.owner_id) !== null ? 'User #' + num(w.owner_id) : ''); }
    /* whom it is shared with, in words */
    function sharedWith(w) {
        var parts = [];
        if (w.builders_access === 'view') { parts.push('every builder may view and test it'); }
        if (w.builders_access === 'edit') { parts.push('every builder may edit it'); }
        (Array.isArray(w.shares) ? w.shares : []).forEach(function (g) {
            if (g && typeof g.name === 'string') { parts.push(g.name + (g.can_edit === true ? ' may edit it' : ' may view and test it')); }
        });
        return parts;
    }
    /* the Owner column: whose it is, whether it is shared, and what the viewer may do when that is less than everything */
    function ownerCell(w) {
        var name = ownerName(w), parts = sharedWith(w);
        return '<div class="iris-awf-owner">' + (name ? '<span>' + esc(name) + '</span>' : '<span class="iris-awf-muted">No owner</span>') +
            (parts.length ? '<span class="iris-awf-chip is-shared" title="' + esc('Shared: ' + parts.join('; ')) + '">' + ico('users') + 'Shared</span>' : '') + '</div>' +
            (can(w, 'manage') ? '' : '<div class="iris-awf-small iris-awf-muted">' + (can(w, 'edit') ? 'You may edit it' : 'You may view and test it') + '</div>');
    }
    /* the one line that says why no workflow starts: switched off, or the day's AI budget gone (Server settings -> AI) */
    function noticeLine() {
        var st = S.settings;
        if (!st) { return ''; }
        var daily = num(st.daily_tokens), used = num(st.tokens_today) || 0, text = '';
        if (st.enabled === false) { text = 'Workflows are switched off: none starts, by an event, a schedule, by hand or as a test run.'; }
        else if (daily === 0) { text = 'The daily AI token budget is 0: no workflow starts, test runs included.'; }
        else if (daily !== null && used >= daily) { text = 'Today\'s AI token budget (' + thousands(daily) + ' tokens) is used up: no workflow starts, test runs included, until 00:00 UTC.'; }
        if (!text) { return ''; }
        return '<div class="iris-awf-notice" role="status">' + ico('lock') + '<span>' + esc(text) + ' ' + (S.canAdmin ? '<a href="' + SETTINGS_URL +
            '" class="iris-awf-link">Server settings → AI</a> changes this.' : 'A server administrator changes this in Server settings → AI.') + '</span></div>';
    }
    function catOf(id) { return S.cats.filter(function (c) { return num(c.id) === id; })[0] || null; }
    function currentCat() { return num(S.cat); }
    function catButton(key, label, count, iconName) {
        var on = S.cat === key;
        return '<button type="button" class="iris-awf-cat' + (on ? ' is-on' : '') + '" data-cat="' + esc(key) + '" aria-pressed="' + on + '"' +
            (key === 'all' ? '' : ' data-drop="' + esc(key) + '"') + '>' + ico(iconName) + '<span class="iris-awf-catn">' + esc(label) +
            '</span><span class="iris-awf-catc">' + esc(count) + '</span></button>';
    }
    function catsHtml() {
        var rows = S.rows || [], counts = {}, none = 0;
        rows.forEach(function (w) { var c = num(w.category_id); if (c === null) { none += 1; } else { counts[c] = (counts[c] || 0) + 1; } });
        var html = '<nav class="iris-awf-panel iris-awf-cats" aria-label="Categories"><div class="iris-awf-catsh"><span>Categories' + IrisHelp.icon('ai_workflows.categories') +
            '</span>' + ibtn('new', 'New category', 'data-act="cat-add"', 'iris-awf-ib', true) + '</div>' +
            catButton('all', 'All', rows.length, 'workflow') + catButton('none', 'Uncategorised', none, 'folder');
        S.cats.forEach(function (c) {
            var id = num(c.id);
            if (id === null) { return; }
            html += '<div class="iris-awf-catrow">' + catButton(String(id), c.name, counts[id] || 0, 'folder') + '<span class="iris-awf-catacts">' +
                ibtn('edit', 'Rename ' + c.name, 'data-cat-rename="' + id + '"', 'iris-awf-ib', true) +
                ibtn('delete', 'Delete ' + c.name, 'data-cat-del="' + id + '"', 'iris-awf-ib is-danger', true) + '</span></div>';
        });
        return html + '<p class="iris-awf-small iris-awf-muted iris-awf-cathint">Create categories to file workflows, then drag a workflow onto one or use its Move menu.</p></nav>';
    }
    function shownRows() {
        var words = S.find.toLowerCase().split(/\s+/).filter(Boolean);
        return (S.rows || []).filter(function (w) {
            var c = num(w.category_id);
            if (S.cat === 'none' && c !== null) { return false; }
            if (S.cat !== 'all' && S.cat !== 'none' && c !== num(S.cat)) { return false; }
            if (!words.length) { return true; }
            var cat = c !== null && catOf(c) ? catOf(c).name : '';
            var hay = [w.name, w.description || '', cat, ownerName(w), startsOf(w).map(function (x) { return x.label + ' ' + x.why; }).join(' ')].join(' ').toLowerCase();
            return words.every(function (x) { return hay.indexOf(x) >= 0; });
        });
    }
    function drawList() {
        closeMenu();
        var html = '<div class="iris-awf-top"><div class="iris-awf-tt"><span class="iris-awf-tile" aria-hidden="true">' + ico('workflow') + '</span><div>' +
            '<h1 class="iris-awf-h">Workflows' + IrisHelp.icon('ai_workflows.workflow') + '</h1><p class="iris-awf-muted iris-awf-lead">Graphs of AI steps, HTTP calls, ' +
            'conditions and analyst questions, fired by events, a schedule or by hand. They suggest; an analyst decides.</p></div></div>' +
            '<div class="iris-awf-acts">' + ibtn('runs', 'Runs', 'data-act="runs-page"') + ibtn('book', 'JSON guide', 'data-act="guide"') +
            ibtn('library', 'Library', 'data-act="library"') + ibtn('refresh', 'Refresh', 'data-act="refresh"') + ibtn('import', 'Import', 'data-act="import"') + IrisHelp.icon('ai_workflows.export') +
            ibtn('new', 'New workflow', 'data-act="new"', 'btn btn-sm btn-primary iris-awf-btn') +
            '<input type="file" accept=".json,application/json" id="awf-import" hidden aria-label="A workflow file to import"></div></div>' + noticeLine() +
            '<div class="iris-awf-listwrap">' + catsHtml() + '<div class="iris-awf-listmain"><div class="iris-awf-listbar"><div class="iris-awf-find">' + ico('search') +
            '<input type="search" class="form-control form-control-sm" id="awf-find" placeholder="Search by name, description, owner, trigger…" aria-label="Search the workflows" value="' +
            esc(S.find) + '" autocomplete="off"></div></div><div class="iris-awf-tablebox"></div></div></div>';
        S.el.innerHTML = html;
        drawTable();
    }
    /* a row's action, or a gap where the user may not take it */
    function rowAct(allowed, iconName, label, attrs, cls) { return allowed ? ibtn(iconName, label, attrs, cls || 'iris-awf-ib', true) : gap(); }
    function drawTable() {
        var holder = q('.iris-awf-tablebox');
        if (!holder) { return; }
        var all_ = S.rows || [], rows = shownRows();
        if (!all_.length) {
            holder.innerHTML = '<div class="iris-awf-panel iris-awf-none"><p>No workflow yet.</p><p class="iris-awf-muted">New workflow starts an empty one; ' +
                'the Library holds ready-made ones; Import reads a file exported here. A workflow another builder made shows here once it is shared with you.</p></div>';
            return;
        }
        if (!rows.length) {
            holder.innerHTML = '<div class="iris-awf-panel iris-awf-none iris-awf-muted">' + (S.find ? 'No workflow matches the search.' : 'No workflow in this category.') + '</div>';
            return;
        }
        var html = '<div class="iris-awf-panel"><table class="iris-awf-table iris-awf-wftable"><thead><tr><th scope="col">Active</th><th scope="col">Name</th>' +
            '<th scope="col">Trigger</th><th scope="col">Owner</th><th scope="col">Version</th><th scope="col">24h runs</th>' +
            '<th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>';
        rows.forEach(function (w) {
            var id = num(w.id), cid = num(w.category_id), cat = cid !== null ? catOf(cid) : null, mine = can(w, 'manage');
            html += '<tr class="iris-awf-row" data-wf="' + id + '"' + (mine ? ' draggable="true"' : '') + '>' +
                '<td><input type="checkbox" role="switch" class="iris-awf-switch" data-switch="' + id + '"' + (w.is_enabled ? ' checked' : '') +
                (mine ? ' aria-label="' + esc((w.is_enabled ? 'Switch off ' : 'Switch on ') + w.name) + '"'
                    : ' disabled title="Its owner or an administrator switches it" aria-label="' + esc(w.name + (w.is_enabled ? ' is on' : ' is off')) + '"') + '></td>' +
                '<td><div class="iris-awf-namecell"><div>' +
                '<button type="button" class="iris-awf-name" data-open="' + id + '">' + esc(w.name) + '</button>' +
                (w.description ? '<div class="iris-awf-small iris-awf-muted">' + esc(String(w.description).slice(0, 160)) + '</div>' : '') +
                '<div class="iris-awf-meta">' + (cat ? '<span class="iris-awf-chip is-cat">' + ico('folder') + esc(cat.name) + '</span>' : '') +
                '<span>' + esc(plural(num(w.node_count) || 0, 'node', 'nodes')) + '</span>' +
                (w.has_ai ? '<span class="iris-awf-chip is-ai">' + ico('ai') + 'AI</span>' : '') +
                (num(w.published_id) !== null ? '<span class="iris-awf-chip is-pub" title="In the library">' + ico('library') + 'Published</span>' : '') +
                (w.suggestions_open ? '<a href="/suggestions" class="iris-awf-chip is-sg">' + esc(thousands(w.suggestions_open)) + ' open ' +
                    (num(w.suggestions_open) === 1 ? 'suggestion' : 'suggestions') + '</a>' : '') + '</div></div></div></td>' +
                '<td>' + triggerBadges(w) + '</td><td>' + ownerCell(w) + '</td><td><span class="iris-awf-ver">v' + esc(num(w.version)) + '</span></td>' +
                '<td>' + runsCell(w) + '</td>' +
                '<td class="iris-awf-rowacts"><div class="iris-awf-rowbtns">' + rowAct(true, 'play', 'Run ' + w.name, 'data-run-wf="' + id + '"') +
                (can(w, 'edit') ? rowAct(true, 'edit', 'Edit ' + w.name, 'data-open="' + id + '"') : rowAct(true, 'view', 'View ' + w.name, 'data-open="' + id + '"')) +
                rowAct(true, 'export', 'Export ' + w.name, 'data-export="' + id + '"') +
                rowAct(true, 'duplicate', 'Duplicate ' + w.name, 'data-dup="' + id + '"') +
                rowAct(mine, 'users', 'Share ' + w.name, 'data-share="' + id + '"') +
                rowAct(mine, 'move', 'Move ' + w.name + ' to a category', 'data-move="' + id + '" aria-haspopup="menu"') +
                rowAct(mine, 'publish', (num(w.published_id) !== null ? 'Library entry of ' : 'Publish ') + w.name, 'data-publish="' + id + '"') +
                rowAct(mine, 'delete', 'Delete ' + w.name, 'data-del="' + id + '"', 'iris-awf-ib is-danger') + '</div></td></tr>';
        });
        holder.innerHTML = html + '</tbody></table></div>';
        fitTable();
    }
    /* a list narrower than its columns (the sidebar open): the row's icons in two rows of four; past that the panel
       scrolls sideways (ai_workflows.css) - measured, as the names, owners and triggers set the columns' widths */
    function fitTable() {
        var box = q('.iris-awf-tablebox'), t = box && box.querySelector('.iris-awf-wftable');
        if (!t) { return; }
        box.classList.remove('is-narrow');
        if (t.offsetWidth > box.clientWidth + 1) { box.classList.add('is-narrow'); }
    }
    function loadList() {
        return api('GET', '').then(function (res) {
            if (!res.ok) { if (S.view === 'list') { S.el.innerHTML = '<div class="iris-awf-panel iris-awf-none text-danger">' + esc(errText(res)) + '</div>'; } return; }
            S.rows = res.j.workflows || [];
            S.cats = Array.isArray(res.j.categories) ? res.j.categories.filter(function (c) { return c && num(c.id) !== null; }) : S.cats;
            S.settings = res.j.settings || S.settings;
            if (S.cat !== 'all' && S.cat !== 'none' && !catOf(num(S.cat))) { S.cat = 'all'; }
            var names = {};
            S.rows.forEach(function (w) { if (num(w.id) !== null) { names[String(num(w.id))] = String(w.name); } });
            S.V.workflow_names = names;
            var key = JSON.stringify(otherWorkflows());
            if (key !== S.wfKey) { S.wfKey = key; if (S.ed) { S.ed.refresh(); } }
            if (S.view === 'list') { drawList(); }
            if (S.view === 'edit') { drawCategoryChoice(); }
            if (S.view === 'runs') { drawRunFilters(); if (S.runs.detail) { drawInspector(); } }     // the inspector names the workflow
        });
    }
    function rowOf(id) { return (S.rows || []).filter(function (w) { return num(w.id) === id; })[0] || null; }
    function otherWorkflows() {
        return (S.rows || []).filter(function (w) { return num(w.id) !== null; }).map(function (w) {
            return {id: num(w.id), name: String(w.name), called_enabled: w.called_enabled === true, is_enabled: w.is_enabled === true};
        });
    }
    function loadPeople() {
        if (S.people !== null) { return; }
        api('GET', '/users').then(function (res) {
            S.people = res.ok && Array.isArray(res.j.users) ? res.j.users.filter(function (u) { return u && num(u.id) !== null; }).map(function (u) {
                return {id: num(u.id), name: String(u.name || ''), login: String(u.login || '')};
            }) : [];
            if (S.ed) { S.ed.refresh(); }
        });
    }

    /* ------------------------------------------------------------------ categories */
    function addCategory(opener) {
        askName('New category', '', 'Create', function (name) {
            return api('POST', '/categories', {name: name}).then(function (res) {
                if (!res.ok) { return {message: errText(res)}; }
                toast(true, 'Category "' + res.j.name + '" created.');
                loadList();
                return {ok: true};
            });
        }, opener);
    }
    function renameCategory(id, opener) {
        var c = catOf(id);
        if (!c) { return; }
        askName('Rename "' + c.name + '"', c.name, 'Rename', function (name) {
            return api('PUT', '/categories/' + id, {name: name}).then(function (res) {
                if (!res.ok) { return {message: errText(res)}; }
                toast(true, 'Category renamed "' + res.j.name + '".');
                loadList();
                return {ok: true};
            });
        }, opener);
    }
    function deleteCategory(id) {
        var c = catOf(id);
        if (!c) { return; }
        var n = (S.rows || []).filter(function (w) { return num(w.category_id) === id; }).length;
        confirmBox('Delete the category "' + c.name + '"?', (n ? plural(n, 'workflow', 'workflows') + ' in it become Uncategorised. ' : '') +
            'No workflow is deleted.', 'Delete', true).then(function (yes) {
            if (!yes) { return; }
            api('DELETE', '/categories/' + id).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                if (S.cat === String(id)) { S.cat = 'all'; }
                toast(true, 'Category deleted.');
                loadList();
            });
        });
    }
    function moveTo(wid, key) {
        var row = rowOf(wid), target = key === 'none' ? null : num(key);
        if (!row || (key !== 'none' && target === null)) { return; }
        if (num(row.category_id) === target) { return; }
        api('PUT', '/' + wid + '/category', {category_id: target}).then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return; }
            row.category_id = res.j.category_id;
            var c = target === null ? null : catOf(target);
            toast(true, '"' + row.name + '" moved to ' + (c ? '"' + c.name + '"' : 'Uncategorised') + '.');
            loadList();
        });
    }
    /* the Move menu under a row's button: Uncategorised and each category */
    function openMenu(wid, opener) {
        closeMenu();
        var row = rowOf(wid);
        if (!row) { return; }
        var cur = num(row.category_id);
        var items = [['none', 'Uncategorised', cur === null]].concat(S.cats.map(function (c) { return [String(num(c.id)), c.name, cur === num(c.id)]; }));
        var el = document.createElement('div');
        el.className = 'iris-awf-menu';
        el.setAttribute('role', 'menu');
        el.setAttribute('aria-label', 'Move to');
        el.innerHTML = '<div class="iris-awf-menuh">Move to</div>' + items.map(function (it) {
            return '<button type="button" role="menuitem" class="iris-awf-menui' + (it[2] ? ' is-on' : '') + '" data-moveto="' + esc(it[0]) + '"' +
                (it[2] ? ' aria-current="true"' : '') + '>' + ico('folder') + '<span>' + esc(it[1]) + '</span></button>';
        }).join('') + (S.cats.length ? '' : '<p class="iris-awf-small iris-awf-muted iris-awf-pad">No category yet: + beside Categories makes one.</p>');
        document.body.appendChild(el);
        var r = opener.getBoundingClientRect();
        el.style.top = Math.round(r.bottom + 4) + 'px';
        el.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.right - el.offsetWidth))) + 'px';
        S.menu = {el: el, wf: wid, opener: opener};
        opener.setAttribute('aria-expanded', 'true');
        el.addEventListener('click', function (ev) {
            var b = ev.target.closest('[data-moveto]');
            if (!b) { return; }
            var k = b.getAttribute('data-moveto');
            closeMenu(true);
            moveTo(wid, k === 'none' ? 'none' : String(num(k)));
        });
        el.addEventListener('keydown', function (ev) {
            var list = Array.prototype.slice.call(el.querySelectorAll('[data-moveto]')), i = list.indexOf(document.activeElement);
            if (ev.key === 'Escape') { ev.preventDefault(); closeMenu(true); }
            else if (ev.key === 'ArrowDown') { ev.preventDefault(); list[(i + 1) % list.length].focus(); }
            else if (ev.key === 'ArrowUp') { ev.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
            else if (ev.key === 'Tab') { closeMenu(false); }
        });
        var first = el.querySelector('[data-moveto]');
        if (first) { first.focus(); }
    }
    function closeMenu(refocus) {
        if (!S.menu) { return; }
        var m = S.menu;
        S.menu = null;
        if (m.el.parentNode) { m.el.parentNode.removeChild(m.el); }
        if (m.opener) { m.opener.setAttribute('aria-expanded', 'false'); if (refocus && m.opener.isConnected) { m.opener.focus(); } }
    }

    /* ------------------------------------------------------------------ the library */
    function libItems() {
        var L = S.lib, words = L.q.toLowerCase().split(/\s+/).filter(Boolean);
        return (L.items || []).filter(function (it) {
            if (L.cat && it.category !== L.cat) { return false; }
            var hay = (String(it.name) + ' ' + String(it.description || '') + ' ' + libCatLabel(it.category) + ' ' + (it.starts || []).join(' ')).toLowerCase();
            return words.every(function (x) { return hay.indexOf(x) >= 0; });
        });
    }
    function openLibrary(opener) {
        closeMenu();
        var m = openModal('awf-lib-h', '<div class="iris-awf-dlghead"><h2 class="iris-awf-h2" id="awf-lib-h"><span class="iris-awf-tile is-small" aria-hidden="true">' + ico('library') +
            '</span>Workflow library' + IrisHelp.icon('ai_workflows.library') + '</h2>' + ibtn('close', 'Close', 'data-close', 'iris-awf-ib', true) + '</div>' +
            '<p class="iris-awf-small iris-awf-muted">The built-in templates' + IrisHelp.icon('ai_workflows.templates') + ' and the workflows builders published. Add to my workflows opens a copy in the editor, not saved and ' +
            'switched off: nothing runs until you save it and switch it on. A published workflow never carries its HTTP passwords or secret headers.</p>' +
            '<div class="iris-awf-libbar"><div class="iris-awf-find">' + ico('search') + '<input type="search" class="form-control form-control-sm" id="awf-lib-q" ' +
            'placeholder="Search the library" aria-label="Search the library" autocomplete="off"></div><div class="iris-awf-libcats" role="group" aria-label="Category"></div></div>' +
            '<div class="iris-awf-lib" aria-live="polite"><p class="iris-awf-muted">Loading&hellip;</p></div>', {wide: true, opener: opener, focus: '#awf-lib-q',
            onClose: function () { S.lib = null; setAddress(); },
            onClick: onLibClick,
            onInput: function (ev) { if (ev.target.id === 'awf-lib-q' && S.lib) { S.lib.q = ev.target.value; drawLibItems(); } }});
        S.lib = {m: m, items: null, cat: '', q: '', docs: {}, shown: {}};
        setAddress();
        loadLibrary();
    }
    function loadLibrary() {
        var L = S.lib;
        if (!L) { return; }
        var tpl = S.templates ? Promise.resolve({ok: true, j: {templates: S.templates}}) : api('GET', '/templates');
        Promise.all([api('GET', '/library'), tpl]).then(function (got) {
            if (S.lib !== L) { return; }
            var res = got[0], t = got[1];
            if (t.ok) { S.templates = Array.isArray(t.j.templates) ? t.j.templates : []; }
            if (!res.ok) { L.m.el.querySelector('.iris-awf-lib').innerHTML = '<p class="text-danger">' + esc(errText(res)) + '</p>'; return; }
            L.items = Array.isArray(res.j.items) ? res.j.items : [];
            drawLibCats();
            drawLibItems();
        });
    }
    function drawLibCats() {
        var L = S.lib, box = L.m.el.querySelector('.iris-awf-libcats'), counts = {};
        (L.items || []).forEach(function (it) { counts[it.category] = (counts[it.category] || 0) + 1; });
        box.innerHTML = [['', 'All', (L.items || []).length]].concat(libCats().filter(function (c) { return counts[c.key]; }).map(function (c) {
            return [c.key, c.label, counts[c.key]];
        })).map(function (c) {
            return '<button type="button" class="iris-awf-pill' + (L.cat === c[0] ? ' is-on' : '') + '" data-libcat="' + esc(c[0]) + '" aria-pressed="' + (L.cat === c[0]) + '">' +
                esc(c[1]) + ' <span>' + esc(c[2]) + '</span></button>';
        }).join('');
    }
    function drawLibItems() {
        var L = S.lib, box = L.m.el.querySelector('.iris-awf-lib'), items = libItems();
        /* a card's button that holds the focus keeps it across the redraw (View JSON's document arrives a moment later) */
        var f = document.activeElement, keep = null;
        if (f && box.contains(f)) {
            ['data-lib-json', 'data-lib-add', 'data-lib-remove'].forEach(function (a) {
                if (!keep && f.hasAttribute(a) && num(f.getAttribute(a)) !== null) { keep = '[' + a + '="' + num(f.getAttribute(a)) + '"]'; }
            });
        }
        if (!items.length) { box.innerHTML = '<p class="iris-awf-muted">' + (L.items && L.items.length ? 'Nothing in the library matches.' : 'The library is empty.') + '</p>'; return; }
        var html = '';
        libCats().concat([{key: null, label: 'Other'}]).forEach(function (c) {
            var mine = items.filter(function (it) { return c.key === null ? !libCats().some(function (x) { return x.key === it.category; }) : it.category === c.key; });
            if (!mine.length) { return; }
            html += '<section class="iris-awf-libsec"><h3 class="iris-awf-h3">' + esc(c.label) + ' <span class="iris-awf-muted">' + mine.length + '</span></h3><div class="iris-awf-libgrid">' +
                mine.map(function (it) {
                    var i = L.items.indexOf(it), open = L.shown[i] === true;
                    return '<article class="iris-awf-libcard" data-lib-i="' + i + '"><div class="iris-awf-libhead"><span class="iris-awf-tile" aria-hidden="true">' + ico('workflow') +
                        '</span><div><h4 class="iris-awf-libname">' + esc(it.name) + '</h4><div class="iris-awf-small iris-awf-muted">' +
                        (it.kind === 'builtin' ? 'Built in' : 'Published' + (it.published_by ? ' by ' + esc(it.published_by) : '') + (it.updated_at || it.published_at ? ', ' + esc(when(it.updated_at || it.published_at)) : '')) +
                        '</div></div></div>' + (it.description ? '<p class="iris-awf-libdesc">' + esc(it.description) + '</p>' : '') +
                        '<div class="iris-awf-meta">' + (it.starts || []).map(function (s) { return '<span class="iris-awf-chip">' + ico('trigger') + esc(s) + '</span>'; }).join('') +
                        (it.has_ai ? '<span class="iris-awf-chip is-ai">' + ico('ai') + 'AI</span>' : '') + '<span>' + esc(plural(num(it.nodes) || 0, 'node', 'nodes')) + '</span></div>' +
                        '<div class="iris-awf-libacts">' + ibtn('json', open ? 'Hide JSON' : 'View JSON', 'data-lib-json="' + i + '" aria-expanded="' + open + '"', 'btn btn-xs btn-outline-secondary iris-awf-btn') +
                        (it.can_remove ? ibtn('delete', 'Remove from the library', 'data-lib-remove="' + i + '"', 'btn btn-xs btn-outline-danger iris-awf-btn') : '') +
                        ibtn('new', 'Add to my workflows', 'data-lib-add="' + i + '"', 'btn btn-xs btn-primary iris-awf-btn') + '</div>' +
                        (open ? '<pre class="iris-awf-pre" data-lib-pre>' + esc(L.docs[i] ? pretty(L.docs[i]) : 'Loading…') + '</pre>' : '') + '</article>';
                }).join('') + '</div></section>';
        });
        box.innerHTML = html;
        if (keep) { var again = box.querySelector(keep); if (again) { again.focus(); } }
    }
    /* the document of an item: a built-in's from the templates, a published one's from the server */
    function libDoc(i) {
        var L = S.lib, it = L.items[i];
        if (L.docs[i]) { return Promise.resolve(L.docs[i]); }
        if (it.kind === 'builtin') {
            var t = (S.templates || []).filter(function (x) { return x.key === it.key; })[0];
            if (!t) { return Promise.resolve(null); }
            var st = t.settings || {};
            L.docs[i] = C.exportDoc({name: t.name, description: t.description, runs_per_hour: st.runs_per_hour, tokens_per_run: st.tokens_per_run,
                dedup_minutes: st.dedup_minutes, skip_while_active: st.skip_while_active, graph: t.graph || {}});
            return Promise.resolve(L.docs[i]);
        }
        var pid = num(it.id);
        if (pid === null) { return Promise.resolve(null); }
        return api('GET', '/library/' + pid).then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return null; }
            if (S.lib === L) { L.docs[i] = res.j.document || null; }
            return res.j.document || null;
        });
    }
    function onLibClick(ev) {
        var L = S.lib;
        if (!L) { return; }
        var b = ev.target.closest('button');
        if (!b) { return; }
        if (b.hasAttribute('data-libcat')) {
            var k = b.getAttribute('data-libcat');
            L.cat = k === '' || libCats().some(function (c) { return c.key === k; }) ? k : '';
            drawLibCats();
            drawLibItems();
            return;
        }
        var i;
        if ((i = num(b.getAttribute('data-lib-json'))) !== null && L.items[i]) {
            L.shown[i] = !L.shown[i];
            drawLibItems();
            if (L.shown[i] && !L.docs[i]) { libDoc(i).then(function () { if (S.lib === L) { drawLibItems(); } }); }
            var again = L.m.el.querySelector('[data-lib-json="' + i + '"]');
            if (again) { again.focus(); }
            return;
        }
        if ((i = num(b.getAttribute('data-lib-add'))) !== null && L.items[i]) {
            var it = L.items[i];
            b.disabled = true;
            libDoc(i).then(function (doc) {
                b.disabled = false;
                if (!doc) { if (it.kind === 'builtin') { toast(false, 'That template could not be read.'); } return; }
                var res = C.importText(JSON.stringify(doc), S.V);
                if (res.error) { toast(false, res.error); return; }
                L.m.opener = null;
                closeModal();
                openPrefilled(res, 'From the library: "' + it.name + '", not saved yet. Read each node, then Save: it stays switched off until you switch it on.' +
                    (it.kind === 'builtin' ? '' : ' Its HTTP passwords and secret headers are not in the library (a keystore reference is): enter them again.'));
            });
            return;
        }
        if ((i = num(b.getAttribute('data-lib-remove'))) !== null && L.items[i] && num(L.items[i].id) !== null) {
            var entry = L.items[i];
            confirmBox('Remove "' + entry.name + '" from the library?', 'Builders no longer find it there. The workflow it came from, and the copies made of it, stay.', 'Remove', true)
                .then(function (yes) {
                    if (!yes) { return; }
                    api('DELETE', '/library/' + num(entry.id)).then(function (res) {
                        if (!res.ok) { toast(false, errText(res)); return; }
                        toast(true, '"' + entry.name + '" removed from the library.');
                        if (S.lib === L) { L.docs = {}; L.shown = {}; loadLibrary(); }
                        loadList();
                    });
                });
        }
    }
    /* Publish: a saved workflow (as saved) into the library; again = its entry replaced */
    function openPublish(wid, opener) {
        closeMenu();
        var w = rowOf(wid);
        if (!w) { return; }
        var pid = num(w.published_id);
        (pid !== null ? api('GET', '/library/' + pid) : Promise.resolve(null)).then(function (res) {
            var entry = res && res.ok ? res.j : null;
            var name = entry ? entry.name : w.name, desc = entry ? (entry.description || '') : (w.description || ''), cat = entry ? entry.category : 'other';
            var max = limits('name') || 128, dmax = limits('description') || 2000;
            openModal('awf-pub-h', '<h2 class="iris-awf-h2" id="awf-pub-h">' + ico('publish') + (entry ? 'In the library' : 'Publish to the library') + IrisHelp.icon('ai_workflows.library') + '</h2>' +
                '<p class="iris-awf-small">' + (entry ? 'Every builder finds this workflow in the library. Publish again to replace the entry with the workflow as saved now.'
                    : 'Every builder will find "' + esc(w.name) + '" in the library and can add a copy of it, as saved now.') +
                ' Its HTTP passwords and secret header values are left out.' + (entry && entry.published_by ? ' Published by ' + esc(entry.published_by) + '.' : '') + '</p>' +
                '<div class="iris-awf-fld"><label for="awf-pub-name">Name in the library</label><input type="text" class="form-control form-control-sm" id="awf-pub-name" maxlength="' + max +
                '" value="' + esc(name) + '"></div>' +
                '<div class="iris-awf-fld"><label for="awf-pub-desc">Description</label><textarea class="form-control form-control-sm" id="awf-pub-desc" rows="3" maxlength="' + dmax + '">' +
                esc(desc) + '</textarea></div>' +
                '<div class="iris-awf-fld"><label for="awf-pub-cat">Category</label><select class="form-control form-control-sm" id="awf-pub-cat">' + libCats().map(function (c) {
                    return '<option value="' + esc(c.key) + '"' + (c.key === cat ? ' selected' : '') + '>' + esc(c.label) + '</option>';
                }).join('') + '</select></div><p class="iris-awf-err" role="alert" hidden></p>' +
                '<div class="iris-awf-acts iris-awf-dlgacts"><button type="button" class="btn btn-sm btn-primary" data-pub-go>' + (entry ? 'Publish again' : 'Publish') + '</button>' +
                (entry && entry.can_remove ? '<button type="button" class="btn btn-sm btn-outline-danger" data-pub-remove>Unpublish</button>' : '') +
                '<button type="button" class="btn btn-sm btn-outline-secondary" data-close>Cancel</button></div>', {opener: opener, focus: '#awf-pub-name',
                onClick: function (ev, m) {
                    var err = m.el.querySelector('.iris-awf-err');
                    if (ev.target.closest('[data-pub-go]')) {
                        var go = m.el.querySelector('[data-pub-go]');
                        go.disabled = true;
                        err.hidden = true;
                        all('.is-invalid', m.el).forEach(function (x) { x.classList.remove('is-invalid'); });
                        api('POST', '/' + wid + '/publish', {name: m.el.querySelector('#awf-pub-name').value, description: m.el.querySelector('#awf-pub-desc').value || null,
                            category: m.el.querySelector('#awf-pub-cat').value}).then(function (r) {
                            go.disabled = false;
                            if (!r.ok) {
                                var f = errData(r).field, el = f === 'name' ? '#awf-pub-name' : f === 'description' ? '#awf-pub-desc' : f === 'category' ? '#awf-pub-cat' : null;
                                err.textContent = errText(r);
                                err.hidden = false;
                                if (el) { m.el.querySelector(el).classList.add('is-invalid'); m.el.querySelector(el).focus(); } else { go.focus(); }
                                return;
                            }
                            m.close();
                            toast(true, r.status === 201 ? '"' + r.j.name + '" is in the library.' : 'The library entry "' + r.j.name + '" was replaced.');
                            loadList();
                        });
                        return;
                    }
                    if (ev.target.closest('[data-pub-remove]') && entry) {
                        confirmBox('Unpublish "' + entry.name + '"?', 'Builders no longer find it in the library. Your workflow and the copies made of it stay.', 'Unpublish', true)
                            .then(function (yes) {
                                if (!yes) { return; }
                                api('DELETE', '/library/' + num(entry.id)).then(function (r) {
                                    if (!r.ok) { err.textContent = errText(r); err.hidden = false; return; }
                                    m.close();
                                    toast(true, '"' + entry.name + '" is no longer in the library.');
                                    loadList();
                                });
                            });
                    }
                }});
        });
    }

    /* ------------------------------------------------------------------ the editor */
    function defaultsForm() {
        return {name: '', description: '', category_id: currentCat(), runs_per_hour: (limits('runs_per_hour') || [1, 60])[1],
            tokens_per_run: (limits('tokens_per_run') || [1, 50000])[1], dedup_minutes: (limits('dedup_minutes') || [0, 10])[1], skip_while_active: true, is_enabled: false};
    }
    function formOf(w) {
        return {name: w.name || '', description: w.description || '', category_id: num(w.category_id), runs_per_hour: w.runs_per_hour, tokens_per_run: w.tokens_per_run,
            dedup_minutes: w.dedup_minutes, skip_while_active: w.skip_while_active !== false, is_enabled: !!w.is_enabled};
    }
    function snapshot() { return JSON.stringify({form: S.form, graph: S.ed ? S.ed.graph() : null}); }
    function dirty() { return S.view === 'edit' && (S.saved === null || snapshot() !== S.saved); }
    function leave() { return dirty() ? confirmBox('Leave without saving?', 'Your changes to this workflow are not saved.', 'Leave', true) : Promise.resolve(true); }

    function openEditor(id, tab, runId, prefill) {
        stopRunTimer();
        closeMenu();
        S.view = 'edit';
        S.drawer = tab === 'settings' || S.drawerPref;
        S.tab = VIEWS.some(function (t) { return t[0] === tab; }) ? tab : 'graph';
        S.runs = {status: '', wf: '', etype: '', eid: '', rows: null, more: false, open: num(runId), detail: null, timer: null, seq: S.runs.seq + 1};
        S.versions = {rows: null, view: null, ed: null};
        S.notice = prefill ? prefill.notice : null;
        if (id === null) {
            S.w = null;
            S.form = prefill ? prefill.form : defaultsForm();
            var graph = prefill ? prefill.graph : {nodes: [{id: 'trigger', type: 'trigger', x: 40, y: 40, label: null, config: C.defaults('trigger', S.V)}], edges: []};
            drawEditor(graph, null);
            S.saved = prefill ? null : snapshot();
            drawHead();
            setAddress();
            return Promise.resolve();
        }
        S.el.innerHTML = '<div class="iris-awf-muted p-3">Loading&hellip;</div>';
        return api('GET', '/' + id).then(function (res) {
            if (S.view !== 'edit') { return; }
            if (!res.ok) {
                S.view = 'list';
                setAddress();
                drawList();
                toast(false, res.status === 404 ? 'That workflow no longer exists, or it is not shared with you.' : errText(res));
                return;
            }
            loadDetail(res.j);
        });
    }
    function loadDetail(w) {
        S.w = w;
        S.form = formOf(w);
        drawEditor(w.graph || {nodes: [], edges: []}, w.problems || []);
        S.saved = snapshot();
        drawHead();
        setAddress();
    }
    /* the top bar, drawn once per editor; drawHead() then changes only what moves (the chips, the buttons' states) */
    function headHtml() {
        var f = S.form;
        return '<div class="iris-awf-bar"><button type="button" class="iris-awf-ib iris-awf-back" data-act="back" title="All workflows" aria-label="All workflows">' + ico('back') + '</button>' +
            '<span class="iris-awf-tile" aria-hidden="true">' + ico('workflow') + '</span><h1 class="sr-only" data-edtitle></h1>' +
            '<input type="text" class="iris-awf-namein" id="awf-s-name" data-s="name" maxlength="' + (limits('name') || 128) + '" value="' + esc(f.name) +
            '" placeholder="Name this workflow" aria-label="Name" required autocomplete="off">' +
            '<span class="iris-awf-edstate"></span>' +
            '<label class="iris-awf-active" for="awf-s-is_enabled" title="Applied when you save. A workflow with something left to finish cannot be switched on.">' +
            '<input type="checkbox" role="switch" class="iris-awf-switch" id="awf-s-is_enabled" data-s="is_enabled"' + (f.is_enabled ? ' checked' : '') + '> Active</label>' +
            '<span class="iris-awf-grow"></span><div class="iris-awf-barbtns" role="toolbar" aria-label="Workflow">' +
            ibtn('settings', 'Settings', 'id="awf-tab-settings" data-tab="settings" aria-pressed="false" aria-controls="awf-pane-settings"') +
            '<span class="iris-awf-seg" role="group" aria-label="Show">' + VIEWS.map(function (v) {
                return ibtn(v[2], v[1], 'id="awf-tab-' + v[0] + '" data-tab="' + v[0] + '" aria-pressed="false" aria-controls="awf-pane-' + v[0] + '"');
            }).join('') + '</span>' +
            ibtn('json', 'JSON', 'data-act="json"') + ibtn('validate', 'Validate', 'data-act="validate"') + ibtn('play', 'Run', 'data-act="test"') +
            ibtn('export', 'Export', 'data-act="export-current"') + ibtn('users', 'Share', 'data-act="share"') +
            ibtn('delete', 'Delete this workflow', 'data-act="delete"', 'iris-awf-ib is-danger', true) +
            ibtn('save', 'Save', 'data-act="save"', 'btn btn-sm btn-primary iris-awf-btn') + '</div></div><div class="iris-awf-ednotice"></div>';
    }
    function drawHead() {
        if (!q('.iris-awf-edhead')) { return; }
        var w = S.w, d = dirty(), lv = edLevel();
        q('.iris-awf-edstate').innerHTML = (w ? '<span class="iris-awf-chip">Version ' + esc(num(w.version)) + '</span>' : '<span class="iris-awf-chip wait">Not saved yet</span>') +
            (d && w ? '<span class="iris-awf-chip wait" data-unsaved>Unsaved changes</span>' : '') +
            (lv === 'view' ? '<span class="iris-awf-chip" data-readonly>' + ico('lock') + 'Read only</span>' : '');
        q('[data-edtitle]').textContent = 'Workflow: ' + (S.form.name || (w ? w.name : '') || 'New workflow');
        var save = q('[data-act="save"]');
        save.disabled = S.busy;
        save.hidden = lv === 'view';
        var test = q('.iris-awf-edhead [data-act="test"]');
        test.disabled = !w;
        test.title = w ? 'Run the saved workflow on a case or an alert: as a test, or for real' : 'Save the workflow first';
        q('.iris-awf-edhead [data-act="delete"]').hidden = !w || lv !== 'manage';
        q('.iris-awf-edhead [data-act="share"]').hidden = !w || lv !== 'manage';
        var name = q('#awf-s-name'), on = q('#awf-s-is_enabled');
        name.readOnly = lv === 'view';
        on.disabled = lv !== 'manage';
        on.parentNode.title = lv === 'manage' ? 'Applied when you save. A workflow with something left to finish cannot be switched on.'
            : 'Its owner or an administrator switches it on and off.';
        q('#awf-tab-settings').setAttribute('aria-pressed', String(S.drawer && S.tab === 'graph'));
        VIEWS.forEach(function (v) { q('#awf-tab-' + v[0]).setAttribute('aria-pressed', String(S.tab === v[0])); });
        q('.iris-awf-ednotice').innerHTML = (S.notice ? '<div class="iris-awf-note" role="status">' + esc(S.notice) + '</div>' : '') + accessNote();
    }
    /* what a builder it is shared with may not do, and whose it is */
    function accessNote() {
        var w = S.w, lv = edLevel();
        if (!w || lv === 'manage') { return ''; }
        var who = ownerName(w), whose = who ? 'It belongs to ' + who + '.' : 'It has no owner: administrators manage it.';
        var text = lv === 'edit' ? 'Shared with you to edit: you change its graph, name and description. ' + whose +
            ' Its owner or an administrator switches it on and off, files it, sets its limits, shares, publishes and deletes it.'
            : 'Shared with you to view and test: you cannot change it. ' + whose + ' Duplicate it from the list for a copy of your own.';
        return '<div class="iris-awf-note is-access" role="status">' + ico('lock') + '<span>' + esc(text) + '</span></div>';
    }
    /* the fields of the top bar and the drawer, from the form (after a load, a save, a restore, the JSON dialog) */
    function syncForm() {
        var n = q('#awf-s-name'), on = q('#awf-s-is_enabled');
        if (n && n.value !== S.form.name) { n.value = S.form.name; }
        if (on) { on.checked = !!S.form.is_enabled; }
        drawSettings();
    }
    function drawEditor(graph, problems) {
        if (S.ed) { S.ed.destroy(); S.ed = null; }
        S.el.innerHTML = '<div class="iris-awf-edhead">' + headHtml() + '</div>' +
            '<div class="iris-awf-edbody">' +
            '<aside class="iris-awf-panel iris-awf-drawer" id="awf-pane-settings" aria-label="Settings of the workflow" hidden></aside>' +
            '<div class="iris-awf-pane iris-awf-graphpane" id="awf-pane-graph" role="region" aria-label="Canvas"><div class="iris-awf-problems" aria-live="polite"></div>' +
            '<div class="iris-awf-edhost"></div></div>' +
            '<div class="iris-awf-pane" id="awf-pane-versions" role="region" aria-label="Versions" hidden></div>' +
            '<div class="iris-awf-pane" id="awf-pane-runs" role="region" aria-label="Runs" hidden></div></div>';
        S.ed = window.IrisWorkflowEditor.create(q('.iris-awf-edhost'), {vocab: S.V, graph: graph, readOnly: edLevel() === 'view', onChange: graphChanged,
            onMessage: function (t, ok) { toast(!!ok, t); },
            people: function () { return S.people; }, workflows: otherWorkflows, selfId: function () { return S.w ? num(S.w.id) : null; }});
        loadPeople();
        S.problems = problems === null ? C.check(S.ed.graph(), S.V) : problems;
        S.check.state = problems === null ? 'local' : 'server';
        S.ed.setProblems(S.problems);
        drawProblems();
        drawSettings();
        S.needFit = true;
        showTab(S.tab);
        if (problems === null) { scheduleCheck(0); }
    }
    function storeDrawer() { try { window.localStorage.setItem(DRAWER_KEY, S.drawer ? '1' : '0'); } catch (e) { /* storage off: the page forgets */ } }
    /* the canvas, Versions or Runs; `settings` opens or closes the drawer beside the canvas */
    function showTab(tab) {
        if (tab === 'settings') {
            S.drawer = S.tab === 'graph' ? !S.drawer : true;
            S.drawerPref = S.drawer;
            storeDrawer();
            tab = 'graph';
        }
        S.tab = VIEWS.some(function (v) { return v[0] === tab; }) ? tab : 'graph';
        VIEWS.forEach(function (v) { var p = q('#awf-pane-' + v[0]); if (p) { p.hidden = v[0] !== S.tab; } });
        var drawer = q('#awf-pane-settings');
        if (drawer) { drawer.hidden = !(S.drawer && S.tab === 'graph'); }
        var body = q('.iris-awf-edbody');
        if (body) { body.classList.toggle('has-drawer', S.drawer && S.tab === 'graph'); }
        if (S.tab === 'graph' && S.needFit && S.ed) { S.needFit = false; S.ed.fit(FIRST_ZOOM); }
        if (S.tab === 'versions') { loadVersions(); }
        if (S.tab === 'runs') { loadRuns(); } else { stopRunTimer(); }
        drawHead();
        setAddress();
    }

    /* the graph changed: the head says so, the server checks it a moment later */
    function graphChanged() {
        S.notice = S.notice && S.saved !== null ? null : S.notice;
        S.problems = C.check(S.ed.graph(), S.V).concat(S.problems.filter(function (p) {   // the server's word on settings stays until its next
            return p.node && p.field && ['position', 'label', 'type', 'config', 'edges'].indexOf(p.field) < 0 && S.ed.graph().nodes.some(function (n) { return n.id === p.node; });
        }));
        S.check.state = 'local';
        drawProblems();
        drawHead();
        scheduleCheck(500);
    }
    function checkBody() { return {graph: S.ed.graph(), workflow_id: S.w ? num(S.w.id) : null}; }
    function scheduleCheck(delay) {
        clearTimeout(S.check.timer);
        var seq = ++S.check.seq;
        S.check.timer = setTimeout(function () {
            if (!S.ed) { return; }
            api('POST', '/check', checkBody()).then(function (res) {
                if (seq !== S.check.seq || !S.ed) { return; }
                if (!res.ok) { S.check.state = 'failed'; drawProblems(); return; }
                S.problems = res.j.problems || [];
                S.check.state = 'server';
                S.ed.setProblems(S.problems);
                drawProblems();
            });
        }, delay);
    }
    function drawProblems() {
        var box = q('.iris-awf-problems');
        if (!box) { return; }
        var list = S.problems.slice().sort(function (a, b) { return C.levelRank(a.level) - C.levelRank(b.level); });
        var count = {error: 0, incomplete: 0, warning: 0};
        list.forEach(function (p) { if (count.hasOwnProperty(p.level)) { count[p.level] += 1; } });
        var head = [];
        if (count.error) { head.push('<span class="iris-awf-chip bad">' + esc(plural(count.error, 'error', 'errors')) + '</span>'); }
        if (count.incomplete) { head.push('<span class="iris-awf-chip wait">' + esc(count.incomplete) + ' to finish before it can run</span>'); }
        if (count.warning) { head.push('<span class="iris-awf-chip">' + esc(plural(count.warning, 'warning', 'warnings')) + '</span>'); }
        var state = S.check.state === 'local' ? 'Checking…' : (S.check.state === 'failed' ? 'IRIS did not answer the check; this is what the page sees.' : '');
        var names = {};
        (S.ed ? S.ed.graph().nodes : []).forEach(function (n) { names[n.id] = n.label || (C.types(S.V)[n.type] || {}).label || n.type; });
        box.classList.toggle('is-clear', !list.length);
        box.innerHTML = '<div class="iris-awf-probhead">' + (head.length ? head.join(' ') : '<span class="iris-awf-chip ok">No problems found</span>') +
            (count.error ? ' <span class="iris-awf-small iris-awf-muted">A workflow with errors cannot be saved.</span>' : '') +
            (state ? ' <span class="iris-awf-small iris-awf-muted" data-check-state>' + esc(state) + '</span>' : '') + '</div>' +
            (list.length ? '<ul class="iris-awf-problist">' + list.map(function (p, i) {
                var where = p.node ? (names.hasOwnProperty(p.node) ? names[p.node] + ' (' + p.node + ')' : p.node) : 'The workflow';
                return '<li class="' + esc(p.level) + '"><button type="button" class="iris-awf-goto" data-goto="' + i + '"' + (p.node ? '' : ' disabled') + '>' +
                    '<span class="iris-awf-where">' + esc(where) + '</span> ' + esc(p.message) + '</button></li>';
            }).join('') + '</ul>' : '');
        box._list = list;
    }

    /* ------------------------------------------------------------------ Settings: the drawer */
    function categoryOptions(chosen) {
        return '<option value=""' + (chosen === null ? ' selected' : '') + '>Uncategorised</option>' + S.cats.map(function (c) {
            var id = num(c.id);
            return id === null ? '' : '<option value="' + id + '"' + (chosen === id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
        }).join('');
    }
    function drawCategoryChoice() {
        var sel = q('#awf-s-category_id');
        if (sel && document.activeElement !== sel) { sel.innerHTML = categoryOptions(S.form.category_id); }
    }
    function drawSettings() {
        var box = q('#awf-pane-settings');
        if (!box) { return; }
        var f = S.form, r = limits('runs_per_hour') || [1, 60, 1000], t = limits('tokens_per_run') || [1000, 50000, 1000000],
            d = limits('dedup_minutes') || [0, 10, 10080];
        /* view: nothing changes; edit: the description only (the rest is its owner's) */
        var lv = edLevel(), ro = lv === 'view' ? ' readonly' : '', lock = lv === 'manage' ? '' : ' disabled';
        box.innerHTML = '<div class="iris-awf-drawh"><h2 class="iris-awf-h2">Settings</h2>' + ibtn('close', 'Close the settings', 'data-tab="settings"', 'iris-awf-ib', true) + '</div>' +
            (lv === 'manage' ? '' : '<p class="iris-awf-hint2 iris-awf-lockhint">' + ico('lock') + '<span>' + esc(lv === 'view' ? 'Shared with you to view: nothing here can be changed.'
                : 'Its category, limits and switch are its owner\'s or an administrator\'s: you change the description.') + '</span></p>') +
            '<div class="iris-awf-fld"><label for="awf-s-description">Description</label><textarea class="form-control form-control-sm" id="awf-s-description" data-s="description" rows="4" maxlength="' +
            (limits('description') || 2000) + '"' + ro + '>' + esc(f.description) + '</textarea></div>' +
            '<div class="iris-awf-fld"><label for="awf-s-category_id">Category</label><select class="form-control form-control-sm" id="awf-s-category_id" data-s="category_id"' + lock + '>' +
            categoryOptions(f.category_id) + '</select><div class="iris-awf-hint2">Where the list files it. Saved with the workflow; it makes no new version.</div></div>' +
            '<div class="iris-awf-lbl">Limits' + IrisHelp.icon('ai_workflows.limits') + '</div>' +
            '<div class="iris-awf-fld"><label for="awf-s-runs_per_hour">Runs per hour</label><input type="number" class="form-control form-control-sm" id="awf-s-runs_per_hour" data-s="runs_per_hour" min="' +
            r[0] + '" max="' + r[2] + '" step="1" value="' + esc(f.runs_per_hour) + '"' + lock + '><div class="iris-awf-hint2">More are skipped. ' + r[0] + ' to ' + r[2] + '.</div></div>' +
            '<div class="iris-awf-fld"><label for="awf-s-tokens_per_run">AI tokens per run</label><input type="number" class="form-control form-control-sm" id="awf-s-tokens_per_run" data-s="tokens_per_run" min="' +
            t[0] + '" max="' + t[2] + '" step="1000" value="' + esc(f.tokens_per_run) + '"' + lock + '><div class="iris-awf-hint2">A run that needs more fails. ' + thousands(t[0]) + ' to ' + thousands(t[2]) + '.</div></div>' +
            '<div class="iris-awf-fld"><label for="awf-s-dedup_minutes">Dedup window (minutes)</label><input type="number" class="form-control form-control-sm" id="awf-s-dedup_minutes" data-s="dedup_minutes" min="' +
            d[0] + '" max="' + d[2] + '" step="1" value="' + esc(f.dedup_minutes) + '"' + lock + '><div class="iris-awf-hint2">An event on the same case or alert within it starts nothing. 0 = off.</div></div>' +
            '<div class="iris-awf-fld"><label class="iris-awf-check" for="awf-s-skip_while_active"><input type="checkbox" id="awf-s-skip_while_active" data-s="skip_while_active"' +
            (f.skip_while_active ? ' checked' : '') + lock + '> Skip while a run on the same case or alert has not ended</label></div>';
    }
    function settingValue(el) {
        var key = el.getAttribute('data-s');
        if (key === 'is_enabled' || key === 'skip_while_active') { return el.checked; }
        if (key === 'category_id') { return el.value === '' ? null : num(el.value); }
        if (key === 'runs_per_hour' || key === 'tokens_per_run' || key === 'dedup_minutes') {
            var s = String(el.value).trim();
            return /^\d{1,12}$/.test(s) ? parseInt(s, 10) : s;
        }
        return el.value;
    }

    /* ------------------------------------------------------------------ save, delete, export */
    function body() {
        var f = S.form;
        return {name: String(f.name || '').trim(), description: String(f.description || '').trim() || null, category_id: f.category_id === null ? null : num(f.category_id),
            runs_per_hour: f.runs_per_hour, tokens_per_run: f.tokens_per_run, dedup_minutes: f.dedup_minutes, skip_while_active: !!f.skip_while_active,
            is_enabled: !!f.is_enabled, graph: S.ed.graph()};
    }
    function markField(field) {
        all('[data-s].is-invalid').forEach(function (x) { x.classList.remove('is-invalid'); });
        all('.iris-awf-barbtns .has-error').forEach(function (x) { x.classList.remove('has-error'); });
        if (!field) { return; }
        var el;
        if (HEAD_FIELDS.indexOf(field) >= 0) {
            if (S.tab !== 'graph') { showTab('graph'); }
            el = q('[data-s="' + field + '"]');
            if (el) { el.classList.add('is-invalid'); el.focus(); }
        } else if (DRAWER_FIELDS.indexOf(field) >= 0) {
            if (!(S.drawer && S.tab === 'graph')) { S.drawer = true; showTab('graph'); }
            el = q('[data-s="' + field + '"]');
            if (el) { el.classList.add('is-invalid'); }
            q('#awf-tab-settings').classList.add('has-error');
            if (el) { el.focus(); }
        } else if (field === 'graph') {
            q('#awf-tab-graph').classList.add('has-error');
            showTab('graph');
        }
    }
    function save() {
        if (S.busy || !S.ed) { return Promise.resolve(false); }
        S.busy = true;
        drawHead();
        var b = body(), isNew = !S.w;
        return api(isNew ? 'POST' : 'PUT', isNew ? '' : '/' + num(S.w.id), b).then(function (res) {
            S.busy = false;
            if (!res.ok) {
                var d = errData(res);
                if (Array.isArray(d.problems)) {
                    S.problems = d.problems;
                    S.check.state = 'server';
                    S.ed.setProblems(S.problems);
                    drawProblems();
                }
                drawHead();
                markField(d.field || null);
                toast(false, errText(res));
                return false;
            }
            markField(null);
            var keepGraph = S.ed.graph(), keepTab = S.tab;
            S.w = res.j;
            S.form = formOf(res.j);
            S.notice = null;
            S.problems = res.j.problems || [];
            S.check.state = 'server';
            S.ed.setProblems(S.problems);
            /* the server's cleaned graph only fills defaults: the editor keeps its own copy and its undo history */
            S.saved = JSON.stringify({form: S.form, graph: keepGraph});
            syncForm();
            drawHead();
            drawProblems();
            S.versions.rows = null;
            if (keepTab === 'versions') { loadVersions(); }
            setAddress();
            toast(true, isNew ? 'Workflow saved. It is switched off until you switch it on.' : 'Workflow saved (version ' + num(S.w.version) + ').');
            loadList();
            return true;
        });
    }
    function exportWorkflow(w) {
        download(fileName(w.name), JSON.stringify(C.exportDoc(w), null, 2) + '\n');
    }
    function removeWorkflow(id, name) {
        return confirmBox('Delete "' + name + '"?', 'Its versions and runs go with it. Suggestions it left on cases and alerts stay; its library entry, if any, stays.', 'Delete', true).then(function (yes) {
            if (!yes) { return false; }
            return api('DELETE', '/' + id).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return false; }
                toast(true, 'Workflow deleted.');
                return true;
            });
        });
    }

    /* ------------------------------------------------------------------ JSON: the workflow as text, checked before it applies */
    function currentDoc() {
        var f = S.form;
        return {format: C.FORMAT, name: f.name, description: f.description || null, runs_per_hour: f.runs_per_hour, tokens_per_run: f.tokens_per_run,
            dedup_minutes: f.dedup_minutes, skip_while_active: !!f.skip_while_active, graph: S.ed.graph()};
    }
    function openJson(opener) {
        if (!S.ed) { return; }
        openModal('awf-json-h', '<div class="iris-awf-dlghead"><h2 class="iris-awf-h2" id="awf-json-h">' + ico('json') + 'JSON' + IrisHelp.icon('ai_workflows.json') + '</h2>' +
            ibtn('close', 'Close', 'data-close', 'iris-awf-ib', true) + '</div>' +
            '<p class="iris-awf-small">' + esc(edLevel() === 'view' ? 'The workflow as text: its name, settings and graph. It is shared with you to view: copy it, or ' +
                'export it; Apply is not offered.' : 'The workflow as text: its name, settings and graph. Change it and Apply: IRIS checks it first, and an Apply is ' +
                'one change that Undo takes back. ' + (edLevel() === 'edit' ? 'Its limits are its owner\'s: an Apply leaves them as they are. ' : '') +
                'Nothing is saved until Save. A saved secret shows as its mask, which keeps it; a secret typed since the last save shows as typed.') + '</p>' +
            '<textarea class="form-control iris-awf-mono iris-awf-jsonta" id="awf-json-text" rows="22" spellcheck="false" aria-label="The workflow as JSON"' +
            (edLevel() === 'view' ? ' readonly' : '') + '>' +
            esc(JSON.stringify(currentDoc(), null, 2)) + '</textarea>' +
            '<p class="iris-awf-err" role="alert" hidden></p><ul class="iris-awf-probs iris-awf-jsonprobs" hidden></ul>' +
            '<div class="iris-awf-acts iris-awf-dlgacts">' + (edLevel() === 'view' ? '' : '<button type="button" class="btn btn-sm btn-primary" data-json-apply>Apply</button>') +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-json-copy>Copy</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-close>Close</button></div>', {wide: true, opener: opener, focus: '#awf-json-text',
            onClick: onJsonClick});
    }
    function onJsonClick(ev, m) {
        var ta = m.el.querySelector('#awf-json-text'), err = m.el.querySelector('.iris-awf-err'), list = m.el.querySelector('.iris-awf-jsonprobs');
        if (ev.target.closest('[data-json-copy]')) {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(ta.value).then(function () { toast(true, 'The JSON is on the clipboard.'); }, function () { ta.select(); });
            } else { ta.select(); }
            return;
        }
        var go = ev.target.closest('[data-json-apply]');
        if (!go || go.disabled || !edCan('edit')) { return; }
        err.hidden = true;
        list.hidden = true;
        function refuse(text, problems) {
            go.disabled = false;
            err.textContent = text;
            err.hidden = false;
            if (problems && problems.length) {
                list.innerHTML = problems.map(function (p) { return '<li class="' + esc(p.level) + '">' + (p.node ? '<strong>' + esc(p.node) + ':</strong> ' : '') + esc(p.message) + '</li>'; }).join('');
                list.hidden = false;
            }
            ta.focus();
        }
        var text = ta.value, doc;
        try { doc = JSON.parse(text); } catch (e) { refuse('The text is not JSON: ' + String(e.message || e).slice(0, 200)); return; }
        var res = C.importText(text, S.V);
        if (res.error) { refuse(res.error); return; }
        var local = C.check(res.graph, S.V).filter(function (p) { return p.level === 'error'; });
        if (local.length) { refuse('The graph has errors: nothing was applied.', local); return; }
        go.disabled = true;
        api('POST', '/check', {graph: res.graph, workflow_id: S.w ? num(S.w.id) : null}).then(function (r) {
            if (!r.ok) { refuse(errText(r)); return; }
            var errors = (r.j.problems || []).filter(function (p) { return p.level === 'error'; });
            if (errors.length) { refuse('IRIS found errors: nothing was applied.', errors); return; }
            if (!S.ed || S.modal !== m) { return; }
            if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
                if (typeof doc.name === 'string') { S.form.name = doc.name.slice(0, limits('name') || 128); }
                if (typeof doc.description === 'string' || doc.description === null) { S.form.description = doc.description || ''; }
            }
            if (edLevel() === 'manage') {                           // the limits are the owner's
                Object.keys(res.settings || {}).forEach(function (k) { if (S.form.hasOwnProperty(k)) { S.form[k] = res.settings[k]; } });
            }
            m.close();
            S.ed.replace(res.graph);
            syncForm();
            drawHead();
            toast(true, 'Applied: Undo takes the graph back. Save to keep it.');
        });
    }

    /* ------------------------------------------------------------------ Versions */
    function loadVersions() {
        var box = q('#awf-pane-versions');
        if (!box) { return; }
        if (!S.w) { box.innerHTML = '<div class="iris-awf-panel iris-awf-none iris-awf-muted">Every save is kept as a version. Save the workflow first.</div>'; return; }
        if (S.versions.rows) { drawVersions(); return; }
        box.innerHTML = '<div class="iris-awf-muted p-3">Loading&hellip;</div>';
        api('GET', '/' + num(S.w.id) + '/versions').then(function (res) {
            if (!q('#awf-pane-versions')) { return; }
            if (!res.ok) { box.innerHTML = '<div class="iris-awf-panel iris-awf-none text-danger">' + esc(errText(res)) + '</div>'; return; }
            S.versions.rows = res.j.versions || [];
            drawVersions();
        });
    }
    function drawVersions() {
        var box = q('#awf-pane-versions');
        if (S.versions.ed) { S.versions.ed.destroy(); S.versions.ed = null; }
        var rows = S.versions.rows || [];
        box.innerHTML = '<div class="iris-awf-panel"><table class="iris-awf-table"><thead><tr><th scope="col">Version' + IrisHelp.icon('ai_workflows.versions') + '</th><th scope="col">Name</th><th scope="col">Saved</th>' +
            '<th scope="col">By</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' + rows.map(function (v) {
                var n = num(v.version);
                return '<tr data-version="' + n + '"><td>' + esc(n) + (v.current ? ' <span class="iris-awf-chip ok">Current</span>' : '') + '</td><td>' + esc(v.name) + '</td>' +
                    '<td>' + esc(when(v.saved_at)) + '</td><td>' + esc(v.saved_by || (v.saved_by_id ? 'User #' + num(v.saved_by_id) : '')) + '</td>' +
                    '<td class="iris-awf-rowacts"><button type="button" class="btn btn-xs btn-outline-secondary" data-vview="' + n + '">View</button>' +
                    (v.current || !edCan('edit') ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-vrestore="' + n + '">Restore</button>') + '</td></tr>';
            }).join('') + '</tbody></table><p class="iris-awf-small iris-awf-muted iris-awf-pad">The newest ' + esc(limits('versions_kept') || 50) +
            ' are kept. Restoring saves the old version as a new one.</p></div><div class="iris-awf-verview"></div>';
    }
    function viewVersion(n) {
        var box = q('.iris-awf-verview');
        if (!box) { return; }
        box.innerHTML = '<div class="iris-awf-muted p-3">Loading&hellip;</div>';
        api('GET', '/' + num(S.w.id) + '/versions/' + n).then(function (res) {
            if (!q('.iris-awf-verview')) { return; }
            if (!res.ok) { box.innerHTML = '<div class="text-danger p-3">' + esc(errText(res)) + '</div>'; return; }
            var v = res.j;
            if (S.versions.ed) { S.versions.ed.destroy(); }
            box.innerHTML = '<div class="iris-awf-panel iris-awf-verhead"><strong>Version ' + esc(num(v.version)) + '</strong> — ' + esc(v.name) + ' <span class="iris-awf-muted iris-awf-small">' +
                esc(when(v.saved_at)) + (v.saved_by ? ', ' + esc(v.saved_by) : '') + '</span>' +
                (v.current || !edCan('edit') ? '' : ' <button type="button" class="btn btn-xs btn-outline-secondary" data-vrestore="' + num(v.version) + '">Restore this version</button>') +
                ' <button type="button" class="btn btn-xs btn-outline-secondary" data-vclose>Close</button></div><div class="iris-awf-verhost"></div>';
            S.versions.view = num(v.version);
            S.versions.ed = window.IrisWorkflowEditor.create(q('.iris-awf-verhost'), {vocab: S.V, graph: v.graph || {}, readOnly: true});
            S.versions.ed.fit();
            box.scrollIntoView({block: 'nearest'});
        });
    }
    function restoreVersion(n) {
        var text = 'Its graph, name and description are saved as a new version.' + (dirty() ? ' Your unsaved changes are lost.' : '');
        confirmBox('Restore version ' + n + '?', text, 'Restore', false).then(function (yes) {
            if (!yes) { return; }
            api('POST', '/' + num(S.w.id) + '/versions/' + n + '/restore').then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                S.tab = 'graph';
                loadDetail(res.j);
                toast(true, 'Version ' + n + ' restored as version ' + num(res.j.version) + '.');
                loadList();
            });
        });
    }

    /* ------------------------------------------------------------------ Runs: one workflow's (the editor) or every workflow's (the Runs page) */
    function stopRunTimer() { if (S.runs && S.runs.timer) { clearTimeout(S.runs.timer); S.runs.timer = null; } }
    function runsShown() { return (S.view === 'edit' && S.tab === 'runs') || S.view === 'runs'; }
    function triggerText(r) {
        if (r.trigger === 'event') { return r.trigger_event ? eventLabel(r.trigger_event) : 'An event'; }
        return RUN_TRIGGER[r.trigger] || r.trigger;
    }
    function entityText(r) {
        var label = (r.entity_type === 'case' ? 'Case #' : 'Alert #') + num(r.entity_id);
        var name = r.entity_name ? String(r.entity_name) : '';
        if (r.entity_type === 'case' && /^#\d+ - /.test(name)) { return name; }
        return name ? label + ' - ' + name : label;
    }
    function entityHref(r) { return r.entity_type === 'case' ? '/case?cid=' + num(r.entity_id) : '/alerts?alert_ids=' + num(r.entity_id); }
    function seconds(ms) { return ms == null ? '' : (ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'); }
    /* the Runs page's filters, as the query: a workflow, a status, a case or an alert and its number (digits only) */
    function runQuery() {
        var parts = ['limit=25'];
        if (S.runs.status) { parts.push('status=' + encodeURIComponent(S.runs.status)); }
        if (S.view === 'runs') {
            if (num(S.runs.wf) !== null) { parts.push('workflow_id=' + num(S.runs.wf)); }
            if (S.runs.etype === 'case' || S.runs.etype === 'alert') {
                parts.push('entity_type=' + S.runs.etype);
                if (num(S.runs.eid) !== null) { parts.push('entity_id=' + num(S.runs.eid)); }
            }
        }
        return parts.join('&');
    }
    function loadRuns(more) {
        var box = q('#awf-pane-runs');
        if (!box) { return; }
        if (S.view === 'edit' && !S.w) { box.innerHTML = '<div class="iris-awf-panel iris-awf-none iris-awf-muted">Save the workflow first; then Run tries it on a case or an alert.</div>'; return; }
        var seq = ++S.runs.seq;
        var before = more && S.runs.rows && S.runs.rows.length ? '&before=' + num(S.runs.rows[S.runs.rows.length - 1].id) : '';
        if (!S.runs.rows || !more) { drawRuns(true); }
        var path = (S.view === 'runs' ? '/runs?' : '/' + num(S.w.id) + '/runs?') + runQuery() + before;
        api('GET', path).then(function (res) {
            if (seq !== S.runs.seq || !q('#awf-pane-runs')) { return; }
            if (!res.ok) { q('.iris-awf-runlist').innerHTML = '<p class="text-danger p-3">' + esc(errText(res)) + '</p>'; return; }
            var got = res.j.runs || [];
            S.runs.rows = more ? (S.runs.rows || []).concat(got) : got;
            S.runs.more = got.length === 25;
            drawRuns(false);
            if (S.runs.open && (!S.runs.detail || num(S.runs.detail.id) !== S.runs.open)) { openRun(S.runs.open); }
            if (S.runs.rows.some(function (r) { return ACTIVE[r.status]; }) && !S.runs.timer) { pollRuns(); }
        });
    }
    function pollRuns() {
        stopRunTimer();
        S.runs.timer = setTimeout(function () {
            S.runs.timer = null;
            if (!runsShown()) { return; }
            loadRuns(false);
            if (S.runs.open) { openRun(S.runs.open, true); }
        }, 3000);
    }
    function options(list, chosen) {
        return list.map(function (s) { return '<option value="' + esc(s[0]) + '"' + (s[0] === chosen ? ' selected' : '') + '>' + esc(s[1]) + '</option>'; }).join('');
    }
    function drawRunFilters() {
        var sel = q('#awf-run-wf');
        if (!sel || document.activeElement === sel) { return; }
        sel.innerHTML = options([['', 'Every workflow']].concat((S.rows || []).filter(function (w) { return num(w.id) !== null; }).map(function (w) {
            return [String(num(w.id)), w.name];
        })), S.runs.wf);
    }
    function drawRuns(loading) {
        var box = q('#awf-pane-runs');
        var page = S.view === 'runs';
        var statuses = [['', 'All']].concat(((S.V.run_statuses) || []).map(function (s) { return [s, RUN_STATUS[s] ? RUN_STATUS[s][1] : s]; }));
        if (!q('.iris-awf-runlist')) {
            box.innerHTML = '<div class="iris-awf-runbar">' + (page ? '<label for="awf-run-wf" class="iris-awf-small">Workflow</label> <select id="awf-run-wf" class="form-control form-control-sm iris-awf-inline"></select> ' : '') +
                '<label for="awf-run-status" class="iris-awf-small">Status</label> <select id="awf-run-status" class="form-control form-control-sm iris-awf-inline">' +
                options(statuses, S.runs.status) + '</select> ' +
                (page ? '<label for="awf-run-etype" class="iris-awf-small">On</label> <select id="awf-run-etype" class="form-control form-control-sm iris-awf-inline">' +
                    options([['', 'Cases and alerts'], ['case', 'A case'], ['alert', 'An alert']], S.runs.etype) + '</select> ' +
                    '<label for="awf-run-eid" class="sr-only">Its number</label><input type="text" inputmode="numeric" id="awf-run-eid" class="form-control form-control-sm iris-awf-inline iris-awf-eid" ' +
                    'placeholder="Number" maxlength="15" value="' + esc(num(S.runs.eid) === null ? '' : num(S.runs.eid)) + '"' + (S.runs.etype ? '' : ' disabled') + '> ' : '') +
                ibtn('refresh', 'Refresh', 'data-act="runs-refresh"', 'btn btn-xs btn-outline-secondary iris-awf-btn') + ' ' +
                (page ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-act="test">Run…</button>') + '</div>' +
                '<div class="iris-awf-runs"><div class="iris-awf-panel iris-awf-runlist"></div><div class="iris-awf-panel iris-awf-inspector" aria-live="polite"></div></div>';
            drawRunFilters();
            drawInspector();
        }
        var list = q('.iris-awf-runlist');
        if (loading && !S.runs.rows) { list.innerHTML = '<p class="iris-awf-muted p-3">Loading&hellip;</p>'; return; }
        var rows = S.runs.rows || [];
        var filtered = S.runs.status || (page && (S.runs.wf || S.runs.etype));
        list.innerHTML = rows.length ? '<table class="iris-awf-table iris-awf-runtable"><thead><tr><th scope="col">Run</th>' + (page ? '<th scope="col">Workflow</th>' : '') +
            '<th scope="col">Status</th><th scope="col">How</th><th scope="col">On</th></tr></thead><tbody>' + rows.map(function (r) {
                var id = num(r.id);
                return '<tr class="iris-awf-row' + (S.runs.open === id ? ' is-open' : '') + '" data-run="' + id + '"><td><button type="button" class="iris-awf-name" data-run-open="' + id + '">#' + id +
                    '</button><div class="iris-awf-small iris-awf-muted">' + esc(when(r.created_at)) + '</div></td>' +
                    (page ? '<td class="iris-awf-small">' + (r.workflow_name ? esc(r.workflow_name) : '<span class="iris-awf-muted">Workflow #' + esc(num(r.workflow_id)) + '</span>') + '</td>' : '') +
                    '<td>' + chip(RUN_STATUS, r.status) + (r.is_test ? ' <span class="iris-awf-chip">Test</span>' : '') + '</td>' +
                    '<td>' + esc(triggerText(r)) + (r.started_by ? '<div class="iris-awf-small iris-awf-muted">' + esc(r.started_by) + '</div>' : '') + '</td>' +
                    '<td class="iris-awf-small">' + (r.visible ? esc(entityText(r)) : esc((r.entity_type === 'case' ? 'Case #' : 'Alert #') + num(r.entity_id))) + '</td></tr>';
            }).join('') + '</tbody></table>' + (S.runs.more ? '<div class="iris-awf-pad"><button type="button" class="btn btn-xs btn-outline-secondary" data-act="runs-more">Older runs</button></div>' : '')
            : '<p class="iris-awf-muted p-3">' + (filtered ? 'No run matches.' : page ? 'No run yet.' : 'No run yet. Run tries the saved workflow on a case or an alert, as a test or for real.') + '</p>';
    }
    function openRun(id, quiet) {
        S.runs.open = id;
        setAddress();
        all('.iris-awf-runtable tr[data-run]').forEach(function (tr) { tr.classList.toggle('is-open', num(tr.getAttribute('data-run')) === id); });
        if (!quiet) { var b = q('.iris-awf-inspector'); if (b) { b.innerHTML = '<p class="iris-awf-muted p-3">Loading&hellip;</p>'; } }
        api('GET', '/runs/' + id).then(function (res) {
            if (S.runs.open !== id || !q('.iris-awf-inspector')) { return; }
            if (!res.ok) { S.runs.detail = null; q('.iris-awf-inspector').innerHTML = '<p class="text-danger p-3">' + esc(errText(res)) + '</p>'; return; }
            var before = S.runs.detail && num(S.runs.detail.id) === id ? JSON.stringify(S.runs.detail) : null;
            S.runs.detail = res.j;
            if (before !== JSON.stringify(res.j)) { drawInspector(); }
            if (ACTIVE[res.j.status] && !S.runs.timer) { pollRuns(); }
        });
    }
    function nodeName(id, type) {
        var n = S.view === 'edit' && S.ed ? C.node(S.ed.graph(), id) : null;
        var T = C.types(S.V);
        var label = n && n.label ? n.label : ((T[type] || {}).label || type);
        return (label || 'Node') + ' (' + id + ')';
    }
    function section(title, value) {
        if (value === null || value === undefined) { return ''; }
        return '<div class="iris-awf-sec"><div class="iris-awf-lbl">' + esc(title) + '</div><pre class="iris-awf-pre">' + esc(typeof value === 'string' ? value : pretty(value)) + '</pre></div>';
    }
    /* cancelling a run is for who may edit its workflow */
    function mayCancel(r) { return S.view === 'edit' ? edCan('edit') : can(rowOf(num(r.workflow_id)), 'edit'); }
    function drawInspector() {
        var box = q('.iris-awf-inspector');
        if (!box) { return; }
        var r = S.runs.detail;
        if (!r) { box.innerHTML = '<p class="iris-awf-muted p-3">Choose a run to see what each node read, sent and gave back.</p>'; return; }
        var open = {};
        all('details[data-step][open]', box).forEach(function (d) { open[d.getAttribute('data-step')] = true; });
        var wfName = S.view === 'runs' ? (rowOf(num(r.workflow_id)) || {}).name : null;
        var html = '<div class="iris-awf-insphead"><h2 class="iris-awf-h2">Run #' + esc(num(r.id)) + '</h2> ' + chip(RUN_STATUS, r.status) +
            (r.is_test ? ' <span class="iris-awf-chip">Test</span>' : '') +
            (ACTIVE[r.status] && mayCancel(r) ? ' <button type="button" class="btn btn-xs btn-outline-danger" data-act="run-cancel">Cancel the run</button>' : '') + '</div>' +
            '<dl class="iris-awf-dl">' + (S.view === 'runs' ? '<dt>Workflow</dt><dd>' + (wfName ? '<button type="button" class="iris-awf-name iris-awf-inl" data-open="' + num(r.workflow_id) + '">' +
                esc(wfName) + '</button>' : 'Workflow #' + esc(num(r.workflow_id))) + '</dd>' : '') +
            '<dt>Started</dt><dd>' + esc(when(r.created_at)) + (r.started_by ? ' by ' + esc(r.started_by) : '') + '</dd>' +
            '<dt>How</dt><dd>' + esc(triggerText(r)) + '</dd>' +
            '<dt>On</dt><dd>' + (r.visible ? '<a href="' + esc(entityHref(r)) + '" class="iris-awf-link">' + esc(entityText(r)) + '</a>' : esc((r.entity_type === 'case' ? 'Case #' : 'Alert #') + num(r.entity_id))) + '</dd>' +
            '<dt>Version</dt><dd>' + esc(num(r.version)) + '</dd>' +
            '<dt>Work</dt><dd>' + esc(plural(num(r.nodes_run) || 0, 'node', 'nodes')) + ', ' + esc(plural(num(r.ai_steps) || 0, 'AI step', 'AI steps')) + ', ' +
            esc(thousands(r.tokens)) + ' tokens, ' + esc(Number(r.work_seconds || 0).toFixed(1)) + ' s</dd>' +
            (r.finished_at ? '<dt>Ended</dt><dd>' + esc(when(r.finished_at)) + '</dd>' : '') + '</dl>' +
            (r.error ? '<div class="iris-awf-err" role="alert">' + (r.error_node ? '<strong>' + esc(nodeName(r.error_node, '')) + ':</strong> ' : '') + esc(r.error) + '</div>' : '') +
            (r.waiting_on ? '<p class="iris-awf-small iris-awf-muted">Waiting: ' + esc(r.waiting_on.kind === 'question' ? 'for an analyst to answer' : 'for an AI step') + '.</p>' : '') +
            (r.visible ? '' : '<p class="iris-awf-note">You cannot open this ' + (r.entity_type === 'case' ? 'case' : 'alert') + ': what the nodes read, sent and said is left out.</p>');
        var steps = r.steps || [];
        html += '<h3 class="iris-awf-h3">Steps</h3>' + (steps.length ? '<ol class="iris-awf-steps">' + steps.map(function (s) {
            var key = String(num(s.id));
            return '<li><details data-step="' + key + '"' + (open[key] ? ' open' : '') + '><summary><span class="iris-awf-where">' + esc(nodeName(s.node_id, s.node_type)) + '</span> ' +
                chip(STEP_STATUS, s.status) + (s.port ? ' <span class="iris-awf-mono iris-awf-small">→ ' + esc(C.portLabel(s.port)) + '</span>' : '') +
                ' <span class="iris-awf-small iris-awf-muted">' + esc([seconds(s.duration_ms), s.tokens ? thousands(s.tokens) + ' tokens' : '', s.model || '',
                    s.attempts > 1 ? s.attempts + ' attempts' : ''].filter(Boolean).join(' · ')) + '</span></summary>' +
                (s.error ? '<div class="iris-awf-err">' + esc(s.error) + '</div>' : '') +
                section('Input', s.input) + section('Output', s.output) + section('AI request', s.ai_request) + section('AI reply', s.ai_reply) +
                (s.prompt_id ? '<p class="iris-awf-small iris-awf-muted">Prompt ' + esc(s.prompt_id) + '</p>' : '') + '</details></li>';
        }).join('') + '</ol>' : '<p class="iris-awf-muted">No step yet.</p>');
        html += '<h3 class="iris-awf-h3">What it left</h3><div class="iris-awf-sgs"></div>' +
            (r.visible && r.vars && Object.keys(r.vars).length ? section('Variables', r.vars) : '') +
            (r.visible && r.trigger_payload ? '<details class="iris-awf-sec"><summary class="iris-awf-lbl">The event</summary><pre class="iris-awf-pre">' + esc(pretty(r.trigger_payload)) + '</pre></details>' : '');
        box.innerHTML = html;
        var sgs = q('.iris-awf-sgs', box), left = r.suggestions || [];
        if (left.length && window.IrisSuggestions && window.IrisSuggestions.card) {
            left.forEach(function (row) { sgs.appendChild(window.IrisSuggestions.card(row, {showEntity: true, expanded: true})); });
        } else {
            sgs.innerHTML = '<p class="iris-awf-muted">' + (r.suggestions_hidden ? esc(plural(r.suggestions_hidden, 'suggestion', 'suggestions')) +
                ' you cannot see.' : 'No suggestion or question.') + '</p>';
        }
    }
    /* the page of every run */
    function openRunsPage(runId) {
        stopRunTimer();
        closeMenu();
        S.view = 'runs';
        S.w = null;
        S.runs = {status: '', wf: '', etype: '', eid: '', rows: null, more: false, open: num(runId), detail: null, timer: null, seq: S.runs.seq + 1};
        S.el.innerHTML = '<div class="iris-awf-top"><div class="iris-awf-tt">' + ibtn('back', 'All workflows', 'data-act="back"', 'iris-awf-ib iris-awf-back', true) +
            '<span class="iris-awf-tile" aria-hidden="true">' + ico('runs') + '</span><div><h1 class="iris-awf-h">Runs' + IrisHelp.icon('ai_workflows.runs') + '</h1>' +
            '<p class="iris-awf-muted iris-awf-lead">Every workflow\'s runs, newest first: what started each, on which case or alert, and what each node read, sent and gave back.</p></div></div></div>' +
            '<div class="iris-awf-pane" id="awf-pane-runs" role="region" aria-label="Runs"></div>';
        setAddress();
        loadRuns(false);
    }

    /* ------------------------------------------------------------------ Run: a test run (the default) or a run for real */
    var RUN_TEXT = {
        test: 'A test run: the saved version runs on the case or alert you choose, switched off or not. What it suggests stays with the run as a dry run ' +
            '(also listed under Dry runs on the Suggestions page); nobody is told and nothing changes. A Delay does not wait. Its AI steps count against the day\'s budget.',
        real: 'A run for real, as when somebody runs it from the case or the alert: its suggestions and questions reach the people who can open it, its ' +
            'Notify messages and HTTP requests are sent, and it counts against its limits.'};
    /* what the dialog needs to know of the workflow: for the one in the editor its unsaved state (Start saves it first), the list's row otherwise */
    function runFacts(w) {
        if (S.view === 'edit' && S.ed && S.w && num(S.w.id) === num(w.id)) {
            var nodes = S.ed.graph().nodes, t = nodes.filter(function (n) { return n.type === 'trigger'; })[0];
            var has = function (type) { return nodes.some(function (n) { return n.type === type; }); };
            return {enabled: !!S.form.is_enabled, manual: !!(t && t.config && t.config.manual === true), http: has('http'), notify: has('notify')};
        }
        return {enabled: w.is_enabled === true, manual: w.manual_enabled === true, http: w.has_http === true, notify: w.has_notify === true};
    }
    /* why a run for real is not offered, or '' */
    function realRefusal(f) {
        if (S.settings && S.settings.enabled === false) { return 'Workflows are switched off on this server: nothing starts.'; }
        if (!f.manual) { return 'Its trigger does not let anybody run it by hand (Run by hand, in the trigger\'s panel).'; }
        if (!f.enabled) { return 'It is switched off: switch it on to run it for real.'; }
        return '';
    }
    function testOptions(f) {
        var html = '';
        if (f.http) { html += '<label class="iris-awf-check"><input type="checkbox" data-allow="http"> Send the HTTP requests (otherwise each is only built and shown)</label>'; }
        if (f.notify) { html += '<label class="iris-awf-check"><input type="checkbox" data-allow="notify"> Send the Notify messages (otherwise nobody is told)</label>'; }
        return html ? '<div class="iris-awf-fld" data-test-opts>' + html + '</div>' : '';
    }
    function openRunDialog(opener, w) {
        closeMenu();
        if (!w || num(w.id) === null) { return; }
        var f = runFacts(w), refusal = realRefusal(f);
        var m = openModal('awf-test-h', '<h2 class="iris-awf-h2" id="awf-test-h">' + ico('play') + 'Run "' + esc(w.name) + '"' + IrisHelp.icon('ai_workflows.run') + '</h2>' +
            '<div class="iris-awf-runmode"><label class="iris-awf-active" for="awf-run-test"><input type="checkbox" role="switch" class="iris-awf-switch" id="awf-run-test" checked' +
            (refusal ? ' disabled aria-describedby="awf-run-why"' : '') + '> Test run</label>' + IrisHelp.icon('ai_workflows.test_run') +
            (refusal ? '<span class="iris-awf-small iris-awf-muted" id="awf-run-why">A run for real is not offered. ' + esc(refusal) + '</span>' : '') + '</div>' +
            '<p class="iris-awf-small" data-run-text>' + esc(RUN_TEXT.test) + '</p>' + testOptions(f) +
            (S.view === 'edit' && dirty() ? '<p class="iris-awf-note">You have unsaved changes: Start saves them first.</p>' : '') +
            '<div class="iris-awf-fld" role="radiogroup" aria-label="Run it on"><label class="iris-awf-check"><input type="radio" name="awf-test-kind" value="case" checked> A case</label> ' +
            '<label class="iris-awf-check"><input type="radio" name="awf-test-kind" value="alert"> An alert</label></div>' +
            '<div class="iris-awf-fld"><label for="awf-test-q">Find it by name or number</label><input type="search" class="form-control form-control-sm" id="awf-test-q" autocomplete="off"></div>' +
            '<div class="iris-awf-targets" role="listbox" aria-label="Cases and alerts found"></div>' +
            '<p class="iris-awf-small" data-chosen>Nothing chosen.</p><p class="iris-awf-err" role="alert" hidden></p>' +
            '<div class="iris-awf-acts iris-awf-dlgacts"><button type="button" class="btn btn-sm btn-primary" data-test-start disabled>Start the test run</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-test-close data-close>Cancel</button></div>', {opener: opener, focus: '#awf-test-q',
            onClick: onTestClick, onInput: onTestInput,
            onClose: function () { if (S.test && S.test.m === m) { clearTimeout(S.test.timer); S.test = null; } }});
        S.test = {m: m, el: m.el, w: w, kind: 'case', chosen: null, seq: 0, timer: null, real: false};
        findTargets();
    }
    function closeTest() { if (S.test && S.test.m) { S.test.m.close(); } }
    function onTestInput(ev) {
        var t = S.test;
        if (!t) { return; }
        if (ev.target.id === 'awf-run-test') {
            if (ev.type !== 'change') { return; }
            t.real = !ev.target.checked && !realRefusal(runFacts(t.w));
            ev.target.checked = !t.real;
            t.el.querySelector('[data-run-text]').textContent = t.real ? RUN_TEXT.real : RUN_TEXT.test;
            var opts = t.el.querySelector('[data-test-opts]');
            if (opts) { opts.hidden = t.real; }
            t.el.querySelector('[data-test-start]').textContent = t.real ? 'Start the run' : 'Start the test run';
            return;
        }
        if (ev.target.name === 'awf-test-kind') {
            t.kind = ev.target.value === 'alert' ? 'alert' : 'case';
            t.chosen = null;
            chosenLine();
            findTargets();
            return;
        }
        if (ev.target.id === 'awf-test-q' && ev.type === 'input') {
            clearTimeout(t.timer);
            t.timer = setTimeout(findTargets, 250);
        }
    }
    function findTargets() {
        var t = S.test;
        if (!t) { return; }
        var seq = ++t.seq, text = t.el.querySelector('#awf-test-q').value.trim();
        api('GET', '/targets?entity_type=' + t.kind + '&q=' + encodeURIComponent(text)).then(function (res) {
            if (S.test !== t || seq !== t.seq) { return; }
            var box = t.el.querySelector('.iris-awf-targets');
            if (!res.ok) { box.innerHTML = '<p class="text-danger">' + esc(errText(res)) + '</p>'; return; }
            var rows = res.j.targets || [];
            box.innerHTML = rows.length ? rows.map(function (r) {
                var id = num(r.id), on = t.chosen && t.chosen.id === id;
                return '<button type="button" role="option" class="iris-awf-target' + (on ? ' is-on' : '') + '" aria-selected="' + !!on + '" data-target="' + id + '" data-name="' +
                    esc(r.name) + '">' + esc((t.kind === 'case' ? 'Case #' : 'Alert #') + id) + ' <span class="iris-awf-muted">' + esc(r.name) + '</span></button>';
            }).join('') : '<p class="iris-awf-muted iris-awf-small">' + (text ? 'Nothing found that you can open.' : 'None you can open.') + '</p>';
        });
    }
    function chosenLine() {
        var t = S.test;
        t.el.querySelector('[data-chosen]').textContent = t.chosen ? 'Runs on ' + (t.kind === 'case' ? 'case #' : 'alert #') + t.chosen.id + ' - ' + t.chosen.name + '.' : 'Nothing chosen.';
        t.el.querySelector('[data-test-start]').disabled = !t.chosen;
        Array.prototype.forEach.call(t.el.querySelectorAll('[data-target]'), function (b) {
            var on = !!t.chosen && num(b.getAttribute('data-target')) === t.chosen.id;
            b.classList.toggle('is-on', on);
            b.setAttribute('aria-selected', String(on));
        });
    }
    function onTestClick(ev) {
        var t = S.test;
        if (!t) { return; }
        var pick = ev.target.closest('[data-target]');
        if (pick) { t.chosen = {id: num(pick.getAttribute('data-target')), name: pick.getAttribute('data-name')}; chosenLine(); return; }
        var start = ev.target.closest('[data-test-start]');
        if (!start || start.disabled || !t.chosen) { return; }
        start.disabled = true;
        var err = t.el.querySelector('.iris-awf-err');
        err.hidden = true;
        /* a disabled button loses the focus: it goes back to Start, inside the dialog, so Escape and Tab still work */
        function refused(text) { start.disabled = false; err.textContent = text; err.hidden = false; start.focus(); }
        var real = t.real, wid = num(t.w.id), here = S.view === 'edit' && S.w && num(S.w.id) === wid;
        (here && dirty() ? save() : Promise.resolve(true)).then(function (ok) {
            if (!ok || S.test !== t) { if (S.test === t) { refused('The workflow could not be saved: see the message.'); } return null; }
            if (real) { return api('POST', '/api/v2/ai-workflows/' + wid + '/run', {entity_type: t.kind, entity_id: t.chosen.id}); }
            var allow = function (k) { var x = t.el.querySelector('[data-allow="' + k + '"]'); return !!(x && x.checked); };
            return api('POST', '/' + wid + '/test', {entity_type: t.kind, entity_id: t.chosen.id, allow_http: allow('http'), allow_notify: allow('notify')});
        }).then(function (res) {
            if (!res || S.test !== t) { return; }
            if (!res.ok) { refused(errText(res)); return; }
            var runId = num(res.j.run_id);
            closeTest();
            toast(true, (real ? 'Run #' : 'Test run #') + runId + ' started.');
            if (S.view === 'edit' && S.w && num(S.w.id) === wid) {
                S.runs.rows = null;
                S.runs.status = '';
                S.runs.open = runId;
                S.runs.detail = null;
                if (q('#awf-pane-runs')) { q('#awf-pane-runs').innerHTML = ''; }
                showTab('runs');
            } else {
                openRunsPage(runId);
            }
        });
    }

    /* ------------------------------------------------------------------ Share: the owner, every builder, groups */
    function openShare(wid, opener) {
        closeMenu();
        var w = rowOf(wid) || (S.w && num(S.w.id) === wid ? S.w : null);
        if (!w) { return; }
        api('GET', '/' + wid + '/sharing').then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return; }
            var d = res.j, owner = num(d.owner_id), max = limits('share_groups') || 50, shared = {};
            (Array.isArray(d.groups) ? d.groups : []).forEach(function (g) { if (g && num(g.id) !== null) { shared[num(g.id)] = g.can_edit === true; } });
            var groups = (Array.isArray(d.all_groups) ? d.all_groups : []).filter(function (g) { return g && num(g.id) !== null; });
            var owners = Array.isArray(d.owners) ? d.owners.filter(function (u) { return u && num(u.id) !== null; }) : null;
            var levels = (S.V.builders_access || []).filter(function (b) { return b && typeof b.key === 'string'; });
            var ownerHtml;
            if (d.can_change_owner === true && owners) {
                var listed = owners.some(function (u) { return num(u.id) === owner; });
                ownerHtml = '<div class="iris-awf-fld"><label for="awf-sh-owner">Owner</label><select class="form-control form-control-sm" id="awf-sh-owner">' +
                    (owner === null ? '<option value="" selected>Nobody</option>' : '') +
                    (owner !== null && !listed ? '<option value="' + owner + '" selected>' + esc((d.owner || 'User #' + owner) + ' (may no longer build workflows)') + '</option>' : '') +
                    owners.map(function (u) {
                        var id = num(u.id), label = String(u.name || '') + (u.login && u.login !== u.name ? ' (' + u.login + ')' : '');
                        return '<option value="' + id + '"' + (id === owner ? ' selected' : '') + '>' + esc(label) + '</option>';
                    }).join('') + '</select><div class="iris-awf-hint2">Hand it on: the new owner may do everything with it. Only somebody who may build workflows can own one.</div></div>';
            } else {
                ownerHtml = '<div class="iris-awf-fld"><div class="iris-awf-lbl">Owner</div><div class="iris-awf-ro">' + esc(d.owner || (owner !== null ? 'User #' + owner : 'Nobody')) +
                    '</div><div class="iris-awf-hint2">An administrator can hand it on to another builder.</div></div>';
            }
            openModal('awf-share-h', '<h2 class="iris-awf-h2" id="awf-share-h">' + ico('users') + 'Share "' + esc(w.name) + '"' + IrisHelp.icon('ai_workflows.sharing') + '</h2>' +
                '<p class="iris-awf-small">Its owner and the administrators may do everything with it. Who else may open it: every builder, or the groups ' +
                'below. Runs on cases and alerts, and what they leave there, do not change.</p>' + ownerHtml +
                '<div class="iris-awf-fld"><label for="awf-sh-builders">Every builder</label><select class="form-control form-control-sm" id="awf-sh-builders">' +
                levels.map(function (b) { return '<option value="' + esc(b.key) + '"' + (b.key === d.builders ? ' selected' : '') + '>' + esc(b.label) + '</option>'; }).join('') +
                '</select><div class="iris-awf-hint2">Everybody who may build workflows (the AI workflows manage permission).</div></div>' +
                '<div class="iris-awf-lbl">Groups</div>' + (groups.length ? '<table class="iris-awf-table iris-awf-sharetable"><thead><tr><th scope="col">Group</th>' +
                    '<th scope="col">Shared</th><th scope="col">May edit</th></tr></thead><tbody>' + groups.map(function (g) {
                        var id = num(g.id), on = shared.hasOwnProperty(id);
                        return '<tr><td>' + esc(g.name) + '</td><td><input type="checkbox" data-sh-on="' + id + '" aria-label="' + esc('Share with ' + g.name) + '"' + (on ? ' checked' : '') + '></td>' +
                            '<td><input type="checkbox" data-sh-edit="' + id + '" aria-label="' + esc(g.name + ' may edit it') + '"' + (on && shared[id] ? ' checked' : '') + (on ? '' : ' disabled') + '></td></tr>';
                    }).join('') + '</tbody></table>' : '<p class="iris-awf-muted iris-awf-small">No group.</p>') +
                '<p class="iris-awf-small iris-awf-muted">Only a group\'s members who may build workflows gain anything. At most ' + max + ' groups.</p>' +
                '<p class="iris-awf-err" role="alert" hidden></p><div class="iris-awf-acts iris-awf-dlgacts"><button type="button" class="btn btn-sm btn-primary" data-sh-save>Save</button>' +
                '<button type="button" class="btn btn-sm btn-outline-secondary" data-close>Cancel</button></div>', {opener: opener, focus: '#awf-sh-owner, #awf-sh-builders',
                onInput: function (ev, m) {
                    var id = num(ev.target.getAttribute('data-sh-on'));
                    if (id === null) { return; }
                    var e = m.el.querySelector('[data-sh-edit="' + id + '"]');
                    e.disabled = !ev.target.checked;
                    if (!ev.target.checked) { e.checked = false; }
                },
                onClick: function (ev, m) {
                    var go = ev.target.closest('[data-sh-save]');
                    if (!go || go.disabled) { return; }
                    var err = m.el.querySelector('.iris-awf-err'), body = {builders: m.el.querySelector('#awf-sh-builders').value, groups: []};
                    all('[data-sh-on]', m.el).forEach(function (x) {
                        var id = num(x.getAttribute('data-sh-on'));
                        if (x.checked && id !== null) { body.groups.push({id: id, can_edit: m.el.querySelector('[data-sh-edit="' + id + '"]').checked === true}); }
                    });
                    var os = m.el.querySelector('#awf-sh-owner');
                    if (os && num(os.value) !== null && num(os.value) !== owner) { body.owner_id = num(os.value); }
                    go.disabled = true;
                    err.hidden = true;
                    all('.is-invalid', m.el).forEach(function (x) { x.classList.remove('is-invalid'); });
                    api('PUT', '/' + wid + '/sharing', body).then(function (r) {
                        go.disabled = false;
                        if (!r.ok) {
                            var f = errData(r).field, el = f === 'builders' ? '#awf-sh-builders' : f === 'owner_id' ? '#awf-sh-owner' : null;
                            err.textContent = errText(r);
                            err.hidden = false;
                            if (el && m.el.querySelector(el)) { m.el.querySelector(el).classList.add('is-invalid'); m.el.querySelector(el).focus(); } else { go.focus(); }
                            return;
                        }
                        m.close();
                        toast(true, body.owner_id !== undefined ? '"' + w.name + '" now belongs to ' + (r.j.owner || 'its new owner') + '.' : 'Who may open "' + w.name + '" is saved.');
                        if (S.w && num(S.w.id) === wid) {
                            ['owner', 'owner_id', 'builders_access'].forEach(function (k) { S.w[k] = k === 'builders_access' ? r.j.builders : r.j[k]; });
                            drawHead();
                        }
                        loadList();
                    });
                }});
        });
    }

    /* ------------------------------------------------------------------ the JSON guide: how a file is written, from the vocabulary */
    /* plain text with `x` as code, escaped first */
    function guideText(text) { return esc(text).replace(/`([^`]+)`/g, function (_m, c) { return '<code>' + c + '</code>'; }); }
    function guideTerm(t) { t = String(t); return /^[A-Za-z_][\w.]*$/.test(t) ? '<code>' + esc(t) + '</code>' : esc(t); }
    function guideItems(list) {
        return list && list.length ? '<dl class="iris-awf-gdl">' + list.map(function (it) { return '<dt>' + guideTerm(it[0]) + '</dt><dd>' + guideText(it[1]) + '</dd>'; }).join('') + '</dl>' : '';
    }
    /* the example: the built-in template with the fewest nodes, as Export writes it */
    function guideExample() {
        var t = (S.templates || []).filter(function (x) { return x && x.graph && Array.isArray(x.graph.nodes); }).sort(function (a, b) {
            return a.graph.nodes.length - b.graph.nodes.length || String(a.name).localeCompare(String(b.name));
        })[0];
        if (!t) { return null; }
        var st = t.settings || {};
        return C.exportDoc({name: t.name, description: t.description, runs_per_hour: st.runs_per_hour, tokens_per_run: st.tokens_per_run,
            dedup_minutes: st.dedup_minutes, skip_while_active: st.skip_while_active, graph: t.graph || {}});
    }
    function drawGuide(m) {
        var secs = m.sections || [];
        m.el.querySelector('.iris-awf-guide').innerHTML = '<nav class="iris-awf-gnav" aria-label="Sections">' + secs.map(function (x, i) {
            return '<button type="button" class="iris-awf-pill" data-gto="' + i + '">' + esc(x.title) + '</button>';
        }).join('') + '</nav>' + secs.map(function (x, i) {
            return '<section class="iris-awf-gsec" data-gsec="' + i + '" aria-labelledby="awf-g-' + i + '"><h3 class="iris-awf-h3" id="awf-g-' + i + '" tabindex="-1">' + esc(x.title) + '</h3>' +
                (x.text || []).map(function (p) { return '<p>' + guideText(p) + '</p>'; }).join('') +
                (x.code ? '<pre class="iris-awf-pre">' + esc(x.code) + '</pre>' : '') + guideItems(x.items) +
                (x.details || []).map(function (dd) {
                    return '<details class="iris-awf-gdet"><summary>' + esc(dd.title) + ' <span class="iris-awf-muted">' + (dd.items || []).length + '</span></summary>' + guideItems(dd.items) + '</details>';
                }).join('') + '</section>';
        }).join('');
    }
    function openGuide(opener) {
        closeMenu();
        var m = openModal('awf-guide-h', '<div class="iris-awf-dlghead"><h2 class="iris-awf-h2" id="awf-guide-h">' + ico('book') + 'JSON guide' + IrisHelp.icon('ai_workflows.guide') + '</h2>' +
            ibtn('close', 'Close', 'data-close', 'iris-awf-ib', true) + '</div>' +
            '<p class="iris-awf-small iris-awf-muted">How a workflow is written as a file, for Import or for an AI asked to write one. Every name and limit below is what ' +
            'this IRIS checks. Copy puts the whole guide on the clipboard as Markdown.</p>' +
            '<div class="iris-awf-guide"><p class="iris-awf-muted">Loading&hellip;</p></div>' +
            '<div class="iris-awf-acts iris-awf-dlgacts"><button type="button" class="btn btn-sm btn-primary" data-guide-copy disabled>Copy as Markdown</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-close>Close</button></div>', {wide: true, opener: opener, focus: '[data-close]',
            onClick: function (ev, mm) {
                var go = ev.target.closest('[data-gto]');
                if (go) {
                    var sec = mm.el.querySelector('[data-gsec="' + num(go.getAttribute('data-gto')) + '"]');
                    if (sec) { sec.scrollIntoView({block: 'start'}); sec.querySelector('h3').focus({preventScroll: true}); }
                    return;
                }
                if (ev.target.closest('[data-guide-copy]') && mm.sections) { copyText(C.guideMarkdown(mm.sections), 'The guide is on the clipboard.'); }
            }});
        (S.templates ? Promise.resolve({ok: true, j: {templates: S.templates}}) : api('GET', '/templates')).then(function (t) {
            if (t.ok && !S.templates) { S.templates = Array.isArray(t.j.templates) ? t.j.templates : []; }
            if (S.modal !== m) { return; }
            m.sections = C.guide(S.V, guideExample());
            drawGuide(m);
            m.el.querySelector('[data-guide-copy]').disabled = false;
        });
    }

    /* ------------------------------------------------------------------ an unsaved editor: the library, import, duplicate */
    function openPrefilled(doc, notice) {
        var f = defaultsForm();
        f.name = String(doc.name || '').slice(0, limits('name') || 128);
        f.description = String(doc.description || '');
        Object.keys(doc.settings || {}).forEach(function (k) { if (f.hasOwnProperty(k)) { f[k] = doc.settings[k]; } });
        f.is_enabled = false;
        return openEditor(null, 'graph', null, {form: f, graph: doc.graph, notice: notice});
    }
    function importFile(file) {
        var reader = new FileReader();
        reader.onload = function () {
            var res = C.importText(String(reader.result || ''), S.V);
            if (res.error) { toast(false, res.error); return; }
            if (!res.name) { res.name = 'Imported workflow'; }
            openPrefilled(res, 'Imported from ' + file.name + (res.laidOut ? ' (its nodes were placed in steps)' : '') +
                '. Review it, then Save: it stays switched off until you switch it on.');
        };
        reader.onerror = function () { toast(false, 'The file could not be read.'); };
        reader.readAsText(file);
    }
    function duplicate(id) {
        api('GET', '/' + id).then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return; }
            var w = res.j, g = w.graph || {nodes: [], edges: []};
            var secrets = C.secretsLeftOut(g.nodes);             // a keystore reference is copied: it names an entry
            var graph = {nodes: C.withoutSecrets(C.clone(g.nodes || [])), edges: C.clone(g.edges || [])};
            if (C.directionOf(g) === 'TB') { graph.direction = 'TB'; }
            S.cat = num(w.category_id) === null ? S.cat : String(num(w.category_id));
            openPrefilled({name: ('Copy of ' + w.name).slice(0, limits('name') || 128), description: w.description || '',
                settings: {runs_per_hour: w.runs_per_hour, tokens_per_run: w.tokens_per_run, dedup_minutes: w.dedup_minutes, skip_while_active: w.skip_while_active},
                graph: graph},
                'A copy of "' + w.name + '", not saved yet. Save keeps it, switched off.' + (secrets ? ' Its HTTP passwords, tokens and secret headers are not copied (a keystore reference is): enter them again.' : ''));
        });
    }

    /* ------------------------------------------------------------------ wiring */
    function backToList() {
        var from = S.view;
        (from === 'edit' ? leave() : Promise.resolve(true)).then(function (yes) {
            if (!yes) { return; }
            stopRunTimer();
            closeTest();
            closeModal();
            if (S.ed) { S.ed.destroy(); S.ed = null; }
            if (S.versions.ed) { S.versions.ed.destroy(); S.versions.ed = null; }
            S.view = 'list';
            S.w = null;
            S.saved = null;
            S.runs.open = null;
            setAddress();
            drawList();
            loadList();
        });
    }
    function onClick(ev) {
        var b = ev.target.closest('button, a[data-act]');
        if (!b || !S.el.contains(b)) { return; }
        var act = b.getAttribute('data-act');
        if (act === 'new') { openEditor(null, 'graph'); return; }
        if (act === 'library') { openLibrary(b); return; }
        if (act === 'guide') { openGuide(b); return; }
        if (act === 'runs-page') { openRunsPage(null); return; }
        if (act === 'import') { var inp = q('#awf-import'); if (inp) { inp.value = ''; inp.click(); } return; }
        if (act === 'refresh') { loadList(); return; }
        if (act === 'cat-add') { addCategory(b); return; }
        if (act === 'back') { backToList(); return; }
        if (act === 'save') { save(); return; }
        if (act === 'json') { openJson(b); return; }
        if (act === 'validate') {
            api('POST', '/check', checkBody()).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                S.problems = res.j.problems || [];
                S.check.state = 'server';
                S.ed.setProblems(S.problems);
                drawProblems();
                showTab('graph');
                var bad = S.problems.filter(function (p) { return p.level !== 'warning'; }).length;
                toast(!bad, bad ? plural(bad, 'problem', 'problems') + ' to fix or finish.' : 'No problems found' + (S.problems.length ? ' (only warnings).' : '.'));
            });
            return;
        }
        if (act === 'test') { if (S.w) { openRunDialog(b, S.w); } return; }
        if (act === 'share') { if (S.w) { openShare(num(S.w.id), b); } return; }
        if (act === 'export-current') {
            exportWorkflow({name: S.form.name || 'workflow', description: S.form.description, runs_per_hour: S.form.runs_per_hour, tokens_per_run: S.form.tokens_per_run,
                dedup_minutes: S.form.dedup_minutes, skip_while_active: S.form.skip_while_active, graph: S.ed.graph()});
            return;
        }
        if (act === 'delete' && S.w) {
            removeWorkflow(num(S.w.id), S.w.name).then(function (gone) {
                if (!gone) { return; }
                S.saved = snapshot();
                S.view = 'list';
                backToList();
            });
            return;
        }
        if (act === 'runs-refresh') { loadRuns(false); if (S.runs.open) { openRun(S.runs.open, true); } return; }
        if (act === 'runs-more') { loadRuns(true); return; }
        if (act === 'run-cancel' && S.runs.detail) {
            var rid = num(S.runs.detail.id);
            api('POST', '/runs/' + rid + '/cancel').then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                S.runs.detail = res.j;
                drawInspector();
                loadRuns(false);
            });
            return;
        }
        var tab = b.getAttribute('data-tab');
        if (tab) {
            /* a view's button pressed again goes back to the canvas */
            showTab(tab !== 'settings' && tab !== 'graph' && S.tab === tab ? 'graph' : tab);
            return;
        }
        var cat = b.getAttribute('data-cat');
        if (cat !== null) {
            S.cat = cat === 'all' || cat === 'none' ? cat : (num(cat) !== null && catOf(num(cat)) ? String(num(cat)) : 'all');
            drawList();
            var again = q('[data-cat="' + (S.cat === 'all' || S.cat === 'none' ? S.cat : String(num(S.cat))) + '"]');
            if (again) { again.focus(); }
            return;
        }
        var id;
        if ((id = num(b.getAttribute('data-cat-rename'))) !== null) { renameCategory(id, b); return; }
        if ((id = num(b.getAttribute('data-cat-del'))) !== null) { deleteCategory(id); return; }
        if ((id = num(b.getAttribute('data-open'))) !== null) {
            if (S.view === 'runs') { stopRunTimer(); }
            openEditor(id, 'graph');
            return;
        }
        if ((id = num(b.getAttribute('data-run-wf'))) !== null) { openRunDialog(b, rowOf(id)); return; }
        if ((id = num(b.getAttribute('data-share'))) !== null) { openShare(id, b); return; }
        if ((id = num(b.getAttribute('data-dup'))) !== null) { duplicate(id); return; }
        if ((id = num(b.getAttribute('data-export'))) !== null) {
            api('GET', '/' + id).then(function (res) { if (res.ok) { exportWorkflow(res.j); } else { toast(false, errText(res)); } });
            return;
        }
        if ((id = num(b.getAttribute('data-move'))) !== null) {
            if (S.menu && S.menu.wf === id) { closeMenu(true); } else { openMenu(id, b); }
            return;
        }
        if ((id = num(b.getAttribute('data-publish'))) !== null) { openPublish(id, b); return; }
        if ((id = num(b.getAttribute('data-del'))) !== null) {
            var row = rowOf(id);
            removeWorkflow(id, row ? row.name : 'this workflow').then(function (gone) { if (gone) { loadList(); } });
            return;
        }
        if (b.hasAttribute('data-goto')) {
            var list = (q('.iris-awf-problems') || {})._list || [], p = list[num(b.getAttribute('data-goto'))];
            if (p && p.node && S.ed) { S.ed.focusField(p.node, p.field); }
            return;
        }
        if ((id = num(b.getAttribute('data-vview'))) !== null) { viewVersion(id); return; }
        if ((id = num(b.getAttribute('data-vrestore'))) !== null) { restoreVersion(id); return; }
        if (b.hasAttribute('data-vclose')) {
            if (S.versions.ed) { S.versions.ed.destroy(); S.versions.ed = null; }
            q('.iris-awf-verview').innerHTML = '';
            return;
        }
        if ((id = num(b.getAttribute('data-run-open'))) !== null) { openRun(id); }
    }
    function onChange(ev) {
        var el = ev.target;
        if (el.id === 'awf-import' && el.files && el.files[0]) { importFile(el.files[0]); return; }
        var sw = num(el.getAttribute('data-switch'));
        if (sw !== null) {
            if (!can(rowOf(sw), 'manage')) { return; }
            var on = el.checked;
            el.disabled = true;
            api('PUT', '/' + sw + '/switch', {is_enabled: on}).then(function (res) {
                el.disabled = false;
                if (!res.ok) { el.checked = !on; toast(false, errText(res)); return; }
                var row = rowOf(sw);
                if (row) { row.is_enabled = res.j.is_enabled; }
                el.setAttribute('aria-label', (res.j.is_enabled ? 'Switch off ' : 'Switch on ') + res.j.name);
                toast(true, '"' + res.j.name + '" is ' + (res.j.is_enabled ? 'on' : 'off') + '.');
            });
            return;
        }
        if (el.id === 'awf-run-status') { S.runs.status = el.value; S.runs.rows = null; loadRuns(false); return; }
        if (el.id === 'awf-run-wf') { S.runs.wf = num(el.value) === null ? '' : String(num(el.value)); S.runs.rows = null; loadRuns(false); return; }
        if (el.id === 'awf-run-etype') {
            S.runs.etype = el.value === 'case' || el.value === 'alert' ? el.value : '';
            var eid = q('#awf-run-eid');
            if (eid) { eid.disabled = !S.runs.etype; if (!S.runs.etype) { eid.value = ''; S.runs.eid = ''; eid.classList.remove('is-invalid'); } }
            S.runs.rows = null;
            loadRuns(false);
            return;
        }
        if (el.id === 'awf-run-eid') {
            var t = String(el.value).trim();
            if (t !== '' && num(t) === null) { el.classList.add('is-invalid'); return; }
            el.classList.remove('is-invalid');
            S.runs.eid = t;
            S.runs.rows = null;
            loadRuns(false);
            return;
        }
        if (el.hasAttribute('data-s')) { onSetting(ev); }
    }
    function onSetting(ev) {
        var el = ev.target, key = el.getAttribute('data-s');
        if (!key || !S.form) { return; }
        var value = settingValue(el);
        el.classList.remove('is-invalid');
        /* the change event a field sends when it loses the focus brings nothing new after its input events: nothing is
           drawn again then, so the click that moved the focus (Save) is never lost */
        if (S.form[key] === value) { return; }
        S.form[key] = value;
        drawHead();
    }
    function onInput(ev) {
        var t = ev.target;
        if (t.id === 'awf-find') { S.find = t.value; drawTable(); return; }
        if (t.hasAttribute && t.hasAttribute('data-s')) { onSetting(ev); }
    }
    /* a row dragged onto a category files it there */
    function dropKey(el) {
        var d = el && el.closest ? el.closest('[data-drop]') : null;
        if (!d || !S.el.contains(d)) { return null; }
        var k = d.getAttribute('data-drop');
        return k === 'none' ? 'none' : (num(k) !== null && catOf(num(k)) ? String(num(k)) : null);
    }
    function onDragStart(ev) {
        var tr = ev.target.closest && ev.target.closest('tr[data-wf]');
        if (!tr || S.view !== 'list') { return; }
        var id = num(tr.getAttribute('data-wf'));
        if (id === null || !can(rowOf(id), 'manage')) { return; }
        S.dragWf = id;
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', DRAG_PREFIX + id); }
        tr.classList.add('is-dragging');
    }
    function onDragOver(ev) {
        if (S.dragWf === null || dropKey(ev.target) === null) { return; }
        ev.preventDefault();
        if (ev.dataTransfer) { ev.dataTransfer.dropEffect = 'move'; }
        all('.iris-awf-cat.is-drop').forEach(function (x) { x.classList.remove('is-drop'); });
        ev.target.closest('[data-drop]').classList.add('is-drop');
    }
    function onDrop(ev) {
        var key = dropKey(ev.target);
        all('.iris-awf-cat.is-drop').forEach(function (x) { x.classList.remove('is-drop'); });
        if (key === null) { return; }
        ev.preventDefault();
        var text = ev.dataTransfer ? String(ev.dataTransfer.getData('text/plain') || '') : '';
        var id = text.indexOf(DRAG_PREFIX) === 0 ? num(text.slice(DRAG_PREFIX.length)) : S.dragWf;
        S.dragWf = null;
        if (id !== null) { moveTo(id, key); }
    }
    function onDragEnd() {
        S.dragWf = null;
        all('.is-dragging, .iris-awf-cat.is-drop').forEach(function (x) { x.classList.remove('is-dragging', 'is-drop'); });
    }

    function mount(el) {
        if (!el || !C || !window.IrisWorkflowEditor) { return; }
        S.el = el;
        var data = {};
        try { data = JSON.parse((document.getElementById('iris-awf-data') || {}).textContent || '{}'); } catch (e) { data = {}; }
        S.V = data.vocab || {};
        S.settings = data.settings || null;
        S.canAdmin = data.can_admin === true;
        try { S.drawerPref = window.localStorage.getItem(DRAWER_KEY) === '1'; } catch (e) { S.drawerPref = false; }
        (S.V.event_groups || []).forEach(function (g) { g.events.forEach(function (e) { S.byEvent[e.name] = e.label; }); });
        (S.V.skip_reasons || []).forEach(function (r) { S.skipLabel[r.key] = r.label; });
        el.addEventListener('click', onClick);
        el.addEventListener('change', onChange);
        el.addEventListener('input', onInput);
        el.addEventListener('dragstart', onDragStart);
        el.addEventListener('dragover', onDragOver);
        el.addEventListener('drop', onDrop);
        el.addEventListener('dragend', onDragEnd);
        document.addEventListener('mousedown', function (ev) {
            if (S.menu && !S.menu.el.contains(ev.target) && !S.menu.opener.contains(ev.target)) { closeMenu(false); }
        });
        window.addEventListener('beforeunload', function (ev) { if (dirty()) { ev.preventDefault(); ev.returnValue = ''; } });
        /* the page's width changes with the window and with the sidebar: the list measured again (its width only) */
        if (window.ResizeObserver) {
            var lastWidth = -1;
            new ResizeObserver(function (entries) {
                var w = Math.round(entries[0].contentRect.width);
                if (w === lastWidth) { return; }
                lastWidth = w;
                if (S.view === 'list') { fitTable(); }
            }).observe(el);
        }
        var p = new URLSearchParams(location.search);
        var wf = p.get('workflow'), tab = p.get('tab'), run = p.get('run'), view = p.get('view');
        if (wf === 'new') { S.view = 'list'; loadList().then(function () { openEditor(null, tab === 'settings' ? 'settings' : 'graph'); }); return; }
        if (num(wf) !== null) { loadList(); openEditor(num(wf), tab, run); return; }
        if (view === 'runs') { loadList(); openRunsPage(run); return; }
        drawList();
        loadList().then(function () { if (view === 'library' && S.view === 'list') { openLibrary(q('[data-act="library"]')); } });
    }

    window.IrisAiWorkflows = {mount: mount, state: function () { return S; }};
})();
