/* Settings -> AI -> AI workflows (iris-ng 2026-12-16): the list, the editor (Graph, Settings, Versions, Runs), the test
 * run and the run inspector.
 *
 * window.IrisAiWorkflows.mount(el). Reads and writes /api/v2/manage/ai-workflows (payload-direct; errors {message,
 * data: {field, problems}}; a POST carries csrf_token in its JSON body). The page embeds the vocabulary and the global
 * settings (#iris-awf-data). `?workflow=<id>|new&tab=<tab>&run=<id>` opens the editor where it was. The graph is
 * IrisWorkflowEditor's; after each change the server checks it (POST /check, a moment later): what it finds is what
 * the editor marks. New (blank or from a built-in template, GET /templates), Import and Duplicate open an unsaved editor:
 * nothing is stored, and nothing runs, until Save, and a workflow starts switched off; a copy or an export never carries
 * an HTTP request's secrets. The editor offers the people GET /users lists and the other workflows of the list.
 * Everything reaches markup through esc(); ids through num(); choices through tables.
 */
(function () {
    'use strict';
    if (window.IrisAiWorkflows) { return; }
    var C = window.IrisWorkflowCore;
    var API = '/api/v2/manage/ai-workflows';
    var TABS = [['graph', 'Graph'], ['settings', 'Settings'], ['versions', 'Versions'], ['runs', 'Runs']];
    var SETTINGS_FIELDS = ['name', 'description', 'runs_per_hour', 'tokens_per_run', 'dedup_minutes', 'skip_while_active', 'is_enabled'];
    var RUN_STATUS = {queued: ['wait', 'Queued'], running: ['wait', 'Running'], waiting: ['wait', 'Waiting'], succeeded: ['ok', 'Succeeded'],
        failed: ['bad', 'Failed'], cancelled: ['', 'Cancelled'], skipped: ['', 'Skipped']};
    var STEP_STATUS = {running: ['wait', 'Running'], succeeded: ['ok', 'Done'], failed: ['bad', 'Failed'], interrupted: ['bad', 'Interrupted']};
    var RUN_TRIGGER = {manual: 'By hand', schedule: 'On a schedule', workflow: 'Another workflow', test: 'Test run'};
    var ACTIVE = {queued: true, running: true, waiting: true};
    var S = {el: null, V: null, byEvent: {}, skipLabel: {}, settings: null, canAdmin: false, rows: [], view: 'list', w: null, form: null,
        saved: null, tab: 'graph', ed: null, needFit: false, problems: [], check: {seq: 0, timer: null, state: 'idle'}, notice: null,
        busy: false, versions: {rows: null, view: null, ed: null}, runs: {status: '', rows: null, more: false, open: null, detail: null, timer: null, seq: 0},
        test: null, people: null, templates: null, pick: null, wfKey: ''};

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

    function api(method, path, body) {
        var opts = {method: method, credentials: 'same-origin', headers: {'Accept': 'application/json'}};
        if (body !== undefined || method === 'POST') {
            var sent = Object.assign({}, body || {});
            if (method === 'POST') { sent.csrf_token = csrf(); }
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(sent);
        }
        return fetch(API + path, opts).then(function (r) {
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

    /* ------------------------------------------------------------------ where we are, in the address */
    function setAddress() {
        var p = new URLSearchParams(location.search);
        ['workflow', 'tab', 'run'].forEach(function (k) { p.delete(k); });
        if (S.view === 'edit') {
            p.set('workflow', S.w ? String(num(S.w.id)) : 'new');
            p.set('tab', S.tab);
            if (S.tab === 'runs' && S.runs.open) { p.set('run', String(num(S.runs.open))); }
        }
        var s = p.toString();
        history.replaceState(history.state, '', location.href.split(/[?#]/)[0] + (s ? '?' + s : ''));
    }

    /* ------------------------------------------------------------------ the list */
    function startsOn(w) {
        var parts = w.trigger_events.slice(0, 2).map(eventLabel), rest = w.trigger_events.length - parts.length;
        var t = parts.join(', ') + (rest > 0 ? ' and ' + rest + ' more' : '');
        if (w.schedule_text) { t += (t ? '; ' : '') + w.schedule_text; }
        if (w.manual_enabled) { t += (t ? '; ' : '') + 'by hand'; }
        if (w.called_enabled) { t += (t ? '; ' : '') + 'by another workflow'; }
        var next = w.is_enabled && w.schedule_next_at ? '<div class="iris-awf-small iris-awf-muted">Next: ' + esc(when(w.schedule_next_at)) + '</div>' : '';
        return t ? '<span title="' + esc(w.trigger_events.map(eventLabel).join(', ')) + '">' + esc(t) + '</span>' + next : '<span class="iris-awf-muted">Nothing yet</span>';
    }
    function lastRun(w) {
        var r = w.last_run;
        if (!r) { return '<span class="iris-awf-muted">Never</span>'; }
        return chip(RUN_STATUS, r.status) + ' <span class="iris-awf-small">' + esc(when(r.created_at)) + (r.is_test ? ' (test)' : '') + '</span>';
    }
    function skipped(w) {
        var counts = w.skip_counts || {}, total = 0, lines = [];
        Object.keys(counts).forEach(function (k) {
            var n = num(counts[k]) || 0;
            total += n;
            if (n) { lines.push((S.skipLabel[k] || k) + ': ' + n); }
        });
        if (!total) { return '<span class="iris-awf-muted">None</span>'; }
        return '<span title="' + esc(lines.join('\n')) + '">' + esc(thousands(total)) + '</span>' + (w.last_skip_reason ?
            '<div class="iris-awf-small iris-awf-muted">Last: ' + esc(S.skipLabel[w.last_skip_reason] || w.last_skip_reason) +
            (w.last_skipped_at ? ', ' + esc(when(w.last_skipped_at)) : '') + '</div>' : '');
    }
    function globalStrip() {
        var st = S.settings || {enabled: true, daily_tokens: 0, tokens_today: 0};
        var dt = limits('daily_tokens') || [0, 1000000, 100000000];
        return '<div class="iris-awf-panel iris-awf-global' + (st.enabled ? '' : ' off') + '">' +
            '<label class="iris-awf-gl" for="awf-global-on"><input type="checkbox" role="switch" class="iris-awf-switch" id="awf-global-on"' +
            (st.enabled ? ' checked' : '') + (S.canAdmin ? '' : ' disabled title="Server administrators switch this"') + '> AI workflows ' +
            (st.enabled ? 'run' : '<strong>are paused</strong>: no workflow starts') + '</label>' +
            (window.IrisHelp ? IrisHelp.icon('ai_workflows.budget') : '') + '<span class="iris-awf-small">AI tokens today: <strong>' + esc(thousands(st.tokens_today)) + '</strong> of ' +
            (st.daily_tokens ? esc(thousands(st.daily_tokens)) : 'no budget (0: nothing runs AI steps)') + '</span>' +
            (S.canAdmin ? '<span class="iris-awf-gl2"><label for="awf-daily" class="iris-awf-small">Daily budget</label>' +
                '<input type="number" class="form-control form-control-sm iris-awf-num" id="awf-daily" min="' + dt[0] + '" max="' + dt[2] + '" step="1000" value="' +
                esc(st.daily_tokens) + '"><button type="button" class="btn btn-xs btn-outline-secondary" data-act="budget">Save</button></span>' : '') + '</div>';
    }
    function drawList() {
        var rows = S.rows || [];
        var html = '<div class="iris-awf-top"><div><h1 class="iris-awf-h">AI workflows' + (window.IrisHelp ? IrisHelp.icon('ai_workflows.workflow') : '') + '</h1><p class="iris-awf-muted iris-awf-lead">Workflows run on IRIS events or by hand, ' +
            'read a case or an alert, ask the AI and leave suggestions an analyst accepts or dismisses. Nothing changes until somebody accepts.</p></div>' +
            '<div class="iris-awf-acts"><button type="button" class="btn btn-sm btn-primary" data-act="new">New workflow</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-act="import">Import…</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-act="refresh">Refresh</button>' +
            '<input type="file" accept=".json,application/json" id="awf-import" hidden aria-label="A workflow file to import"></div></div>' + globalStrip();
        if (!rows.length) {
            html += '<div class="iris-awf-panel iris-awf-none"><p>No AI workflow yet.</p><p class="iris-awf-muted">New workflow starts one; Import reads a file exported here.</p></div>';
        } else {
            html += '<div class="iris-awf-panel"><table class="iris-awf-table"><thead><tr><th scope="col">On</th><th scope="col">Name</th><th scope="col">Starts on</th>' +
                '<th scope="col">Last run</th><th scope="col">Last 24 hours</th><th scope="col">Open suggestions</th><th scope="col">Skipped</th>' +
                '<th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>';
            rows.forEach(function (w) {
                var id = num(w.id);
                html += '<tr class="iris-awf-row" data-wf="' + id + '">' +
                    '<td><input type="checkbox" role="switch" class="iris-awf-switch" data-switch="' + id + '"' + (w.is_enabled ? ' checked' : '') +
                    ' aria-label="' + esc((w.is_enabled ? 'Switch off ' : 'Switch on ') + w.name) + '"></td>' +
                    '<td><button type="button" class="iris-awf-name" data-open="' + id + '">' + esc(w.name) + '</button>' +
                    (w.description ? '<div class="iris-awf-small iris-awf-muted">' + esc(String(w.description).slice(0, 160)) + '</div>' : '') +
                    '<div class="iris-awf-small iris-awf-muted">Version ' + esc(num(w.version)) + '</div></td>' +
                    '<td>' + startsOn(w) + '</td><td>' + lastRun(w) + '</td>' +
                    '<td>' + esc(plural(num(w.runs_24h) || 0, 'run', 'runs')) + (w.failed_24h ? ' <span class="iris-awf-chip bad">' + esc(num(w.failed_24h)) + ' failed</span>' : '') + '</td>' +
                    '<td>' + (w.suggestions_open ? '<a href="/suggestions" class="iris-awf-link">' + esc(thousands(w.suggestions_open)) + '</a>' : '<span class="iris-awf-muted">0</span>') + '</td>' +
                    '<td>' + skipped(w) + '</td>' +
                    '<td class="iris-awf-rowacts"><button type="button" class="btn btn-xs btn-outline-secondary" data-open="' + id + '">Edit</button>' +
                    '<button type="button" class="btn btn-xs btn-outline-secondary" data-dup="' + id + '">Duplicate</button>' +
                    '<button type="button" class="btn btn-xs btn-outline-secondary" data-export="' + id + '">Export</button>' +
                    '<button type="button" class="btn btn-xs btn-outline-danger" data-del="' + id + '" aria-label="' + esc('Delete ' + w.name) + '">Delete</button></td></tr>';
            });
            html += '</tbody></table></div>';
        }
        S.el.innerHTML = html;
    }
    function loadList() {
        return api('GET', '').then(function (res) {
            if (!res.ok) { if (S.view === 'list') { S.el.innerHTML = '<div class="iris-awf-panel iris-awf-none text-danger">' + esc(errText(res)) + '</div>'; } return; }
            S.rows = res.j.workflows || [];
            S.settings = res.j.settings || S.settings;
            var names = {};
            S.rows.forEach(function (w) { if (num(w.id) !== null) { names[String(num(w.id))] = String(w.name); } });
            S.V.workflow_names = names;
            var key = JSON.stringify(otherWorkflows());
            if (key !== S.wfKey) { S.wfKey = key; if (S.ed) { S.ed.refresh(); } }
            if (S.view === 'list') { drawList(); }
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

    /* ------------------------------------------------------------------ the editor */
    function defaultsForm() {
        return {name: '', description: '', runs_per_hour: (limits('runs_per_hour') || [1, 60])[1], tokens_per_run: (limits('tokens_per_run') || [1, 50000])[1],
            dedup_minutes: (limits('dedup_minutes') || [0, 10])[1], skip_while_active: true, is_enabled: false};
    }
    function formOf(w) {
        return {name: w.name || '', description: w.description || '', runs_per_hour: w.runs_per_hour, tokens_per_run: w.tokens_per_run,
            dedup_minutes: w.dedup_minutes, skip_while_active: w.skip_while_active !== false, is_enabled: !!w.is_enabled};
    }
    function snapshot() { return JSON.stringify({form: S.form, graph: S.ed ? S.ed.graph() : null}); }
    function dirty() { return S.view === 'edit' && (S.saved === null || snapshot() !== S.saved); }
    function leave() { return dirty() ? confirmBox('Leave without saving?', 'Your changes to this workflow are not saved.', 'Leave', true) : Promise.resolve(true); }

    function openEditor(id, tab, runId, prefill) {
        stopRunTimer();
        S.view = 'edit';
        S.tab = TABS.some(function (t) { return t[0] === tab; }) ? tab : 'graph';
        S.runs = {status: '', rows: null, more: false, open: num(runId), detail: null, timer: null, seq: S.runs.seq + 1};
        S.versions = {rows: null, view: null, ed: null};
        S.notice = prefill ? prefill.notice : null;
        if (id === null) {
            S.w = null;
            S.form = prefill ? prefill.form : defaultsForm();
            var graph = prefill ? prefill.graph : {nodes: [{id: 'trigger', type: 'trigger', x: 40, y: 40, label: null, config: C.defaults('trigger', S.V)}], edges: []};
            drawEditor(graph, null);
            S.saved = prefill ? null : snapshot();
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
                toast(false, res.status === 404 ? 'That AI workflow no longer exists.' : errText(res));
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
    function drawHead() {
        var box = q('.iris-awf-edhead');
        if (!box) { return; }
        var w = S.w, d = dirty();
        box.innerHTML = '<div class="iris-awf-title"><button type="button" class="btn btn-xs btn-outline-secondary" data-act="back">← All workflows</button>' +
            '<h1 class="iris-awf-h">' + esc(S.form.name || (w ? w.name : 'New workflow') || 'New workflow') + '</h1>' +
            (w ? (w.is_enabled ? '<span class="iris-awf-chip ok">On</span>' : '<span class="iris-awf-chip">Off</span>') +
                '<span class="iris-awf-chip">Version ' + esc(num(w.version)) + '</span>' : '<span class="iris-awf-chip wait">Not saved yet</span>') +
            (d && w ? '<span class="iris-awf-chip wait" data-unsaved>Unsaved changes</span>' : '') + '</div>' +
            '<div class="iris-awf-acts"><button type="button" class="btn btn-sm btn-primary" data-act="save"' + (S.busy ? ' disabled' : '') + '>Save</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-act="validate">Validate</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-act="test"' + (w ? '' : ' disabled title="Save the workflow first"') + '>Test run…</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-act="export-current">Export</button>' +
            (w ? '<button type="button" class="btn btn-sm btn-outline-danger" data-act="delete">Delete</button>' : '') + '</div>' +
            (S.notice ? '<div class="iris-awf-note" role="status">' + esc(S.notice) + '</div>' : '');
    }
    function drawEditor(graph, problems) {
        if (S.ed) { S.ed.destroy(); S.ed = null; }
        S.el.innerHTML = '<div class="iris-awf-edhead"></div>' +
            '<div class="iris-awf-tabs" role="tablist" aria-label="Workflow">' + TABS.map(function (t) {
                return '<button type="button" role="tab" id="awf-tab-' + t[0] + '" aria-controls="awf-pane-' + t[0] + '" data-tab="' + t[0] + '" aria-selected="' +
                    (S.tab === t[0]) + '" tabindex="' + (S.tab === t[0] ? '0' : '-1') + '">' + esc(t[1]) + '</button>';
            }).join('') + '</div>' +
            '<div role="tabpanel" id="awf-pane-graph" aria-labelledby="awf-tab-graph" class="iris-awf-pane"' + (S.tab === 'graph' ? '' : ' hidden') + '>' +
            '<div class="iris-awf-problems" aria-live="polite"></div><div class="iris-awf-edhost"></div></div>' +
            '<div role="tabpanel" id="awf-pane-settings" aria-labelledby="awf-tab-settings" class="iris-awf-pane"' + (S.tab === 'settings' ? '' : ' hidden') + '></div>' +
            '<div role="tabpanel" id="awf-pane-versions" aria-labelledby="awf-tab-versions" class="iris-awf-pane"' + (S.tab === 'versions' ? '' : ' hidden') + '></div>' +
            '<div role="tabpanel" id="awf-pane-runs" aria-labelledby="awf-tab-runs" class="iris-awf-pane"' + (S.tab === 'runs' ? '' : ' hidden') + '></div>';
        S.ed = window.IrisWorkflowEditor.create(q('.iris-awf-edhost'), {vocab: S.V, graph: graph, onChange: graphChanged, onMessage: function (t) { toast(false, t); },
            people: function () { return S.people; }, workflows: otherWorkflows, selfId: function () { return S.w ? num(S.w.id) : null; }});
        loadPeople();
        S.problems = problems === null ? C.check(S.ed.graph(), S.V) : problems;
        S.check.state = problems === null ? 'local' : 'server';
        S.ed.setProblems(S.problems);
        drawProblems();
        drawHead();
        drawSettings();
        S.needFit = true;
        showTab(S.tab);
        if (problems === null) { scheduleCheck(0); }
    }
    function showTab(tab) {
        S.tab = tab;
        all('[role="tab"]').forEach(function (b) {
            var on = b.getAttribute('data-tab') === tab;
            b.setAttribute('aria-selected', String(on));
            b.tabIndex = on ? 0 : -1;
        });
        TABS.forEach(function (t) { var p = q('#awf-pane-' + t[0]); if (p) { p.hidden = t[0] !== tab; } });
        if (tab === 'graph' && S.needFit && S.ed) { S.needFit = false; S.ed.fit(); }
        if (tab === 'versions') { loadVersions(); }
        if (tab === 'runs') { loadRuns(); } else { stopRunTimer(); }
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

    /* ------------------------------------------------------------------ Settings */
    function drawSettings() {
        var box = q('#awf-pane-settings');
        if (!box) { return; }
        var f = S.form, r = limits('runs_per_hour') || [1, 60, 1000], t = limits('tokens_per_run') || [1000, 50000, 1000000],
            d = limits('dedup_minutes') || [0, 10, 10080];
        box.innerHTML = '<div class="iris-awf-panel iris-awf-form">' +
            '<div class="iris-awf-fld"><label for="awf-s-name">Name</label><input type="text" class="form-control form-control-sm" id="awf-s-name" data-s="name" maxlength="' +
            (limits('name') || 128) + '" value="' + esc(f.name) + '" required></div>' +
            '<div class="iris-awf-fld"><label for="awf-s-description">Description</label><textarea class="form-control form-control-sm" id="awf-s-description" data-s="description" rows="3" maxlength="' +
            (limits('description') || 2000) + '">' + esc(f.description) + '</textarea></div>' +
            '<div class="iris-awf-fld"><label class="iris-awf-check" for="awf-s-is_enabled"><input type="checkbox" role="switch" class="iris-awf-switch" id="awf-s-is_enabled" data-s="is_enabled"' +
            (f.is_enabled ? ' checked' : '') + '> Switched on</label><div class="iris-awf-hint2">Applied when you save. A workflow with something left to finish cannot be switched on.</div></div>' +
            '<div class="iris-awf-lbl">Limits' + (window.IrisHelp ? IrisHelp.icon('ai_workflows.limits') : '') + '</div><div class="iris-awf-cols3">' +
            '<div class="iris-awf-fld"><label for="awf-s-runs_per_hour">Runs per hour</label><input type="number" class="form-control form-control-sm" id="awf-s-runs_per_hour" data-s="runs_per_hour" min="' +
            r[0] + '" max="' + r[2] + '" step="1" value="' + esc(f.runs_per_hour) + '"><div class="iris-awf-hint2">More are skipped. ' + r[0] + ' to ' + r[2] + '.</div></div>' +
            '<div class="iris-awf-fld"><label for="awf-s-tokens_per_run">AI tokens per run</label><input type="number" class="form-control form-control-sm" id="awf-s-tokens_per_run" data-s="tokens_per_run" min="' +
            t[0] + '" max="' + t[2] + '" step="1000" value="' + esc(f.tokens_per_run) + '"><div class="iris-awf-hint2">A run that needs more fails. ' + thousands(t[0]) + ' to ' + thousands(t[2]) + '.</div></div>' +
            '<div class="iris-awf-fld"><label for="awf-s-dedup_minutes">Dedup window (minutes)</label><input type="number" class="form-control form-control-sm" id="awf-s-dedup_minutes" data-s="dedup_minutes" min="' +
            d[0] + '" max="' + d[2] + '" step="1" value="' + esc(f.dedup_minutes) + '"><div class="iris-awf-hint2">An event on the same case or alert within it starts nothing. 0 = off.</div></div></div>' +
            '<div class="iris-awf-fld"><label class="iris-awf-check" for="awf-s-skip_while_active"><input type="checkbox" id="awf-s-skip_while_active" data-s="skip_while_active"' +
            (f.skip_while_active ? ' checked' : '') + '> Skip while a run on the same case or alert has not ended</label></div></div>';
    }
    function settingValue(el) {
        var key = el.getAttribute('data-s');
        if (key === 'is_enabled' || key === 'skip_while_active') { return el.checked; }
        if (key === 'runs_per_hour' || key === 'tokens_per_run' || key === 'dedup_minutes') {
            var s = String(el.value).trim();
            return /^\d{1,12}$/.test(s) ? parseInt(s, 10) : s;
        }
        return el.value;
    }

    /* ------------------------------------------------------------------ save, delete, export */
    function body() {
        var f = S.form;
        return {name: String(f.name || '').trim(), description: String(f.description || '').trim() || null, runs_per_hour: f.runs_per_hour,
            tokens_per_run: f.tokens_per_run, dedup_minutes: f.dedup_minutes, skip_while_active: !!f.skip_while_active, is_enabled: !!f.is_enabled,
            graph: S.ed.graph()};
    }
    function markField(field) {
        all('[data-s].is-invalid').forEach(function (x) { x.classList.remove('is-invalid'); });
        all('[role="tab"].has-error').forEach(function (x) { x.classList.remove('has-error'); });
        if (!field) { return; }
        if (SETTINGS_FIELDS.indexOf(field) >= 0) {
            var el = q('[data-s="' + field + '"]');
            if (el) { el.classList.add('is-invalid'); }
            var tab = q('#awf-tab-settings');
            if (tab) { tab.classList.add('has-error'); }
            showTab('settings');
            if (el) { el.focus(); }
        } else if (field === 'graph') {
            var g = q('#awf-tab-graph');
            if (g) { g.classList.add('has-error'); }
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
            drawSettings();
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
        return confirmBox('Delete "' + name + '"?', 'Its versions and runs go with it. Suggestions it left on cases and alerts stay.', 'Delete', true).then(function (yes) {
            if (!yes) { return false; }
            return api('DELETE', '/' + id).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return false; }
                toast(true, 'Workflow deleted.');
                return true;
            });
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
        box.innerHTML = '<div class="iris-awf-panel"><table class="iris-awf-table"><thead><tr><th scope="col">Version</th><th scope="col">Name</th><th scope="col">Saved</th>' +
            '<th scope="col">By</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' + rows.map(function (v) {
                var n = num(v.version);
                return '<tr data-version="' + n + '"><td>' + esc(n) + (v.current ? ' <span class="iris-awf-chip ok">Current</span>' : '') + '</td><td>' + esc(v.name) + '</td>' +
                    '<td>' + esc(when(v.saved_at)) + '</td><td>' + esc(v.saved_by || (v.saved_by_id ? 'User #' + num(v.saved_by_id) : '')) + '</td>' +
                    '<td class="iris-awf-rowacts"><button type="button" class="btn btn-xs btn-outline-secondary" data-vview="' + n + '">View</button>' +
                    (v.current ? '' : '<button type="button" class="btn btn-xs btn-outline-secondary" data-vrestore="' + n + '">Restore</button>') + '</td></tr>';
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
                (v.current ? '' : ' <button type="button" class="btn btn-xs btn-outline-secondary" data-vrestore="' + num(v.version) + '">Restore this version</button>') +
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

    /* ------------------------------------------------------------------ Runs */
    function stopRunTimer() { if (S.runs && S.runs.timer) { clearTimeout(S.runs.timer); S.runs.timer = null; } }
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
    function loadRuns(more) {
        var box = q('#awf-pane-runs');
        if (!box) { return; }
        if (!S.w) { box.innerHTML = '<div class="iris-awf-panel iris-awf-none iris-awf-muted">Save the workflow first; then Test run tries it on a case or an alert.</div>'; return; }
        var seq = ++S.runs.seq;
        var before = more && S.runs.rows && S.runs.rows.length ? '&before=' + num(S.runs.rows[S.runs.rows.length - 1].id) : '';
        if (!S.runs.rows || !more) { drawRuns(true); }
        api('GET', '/' + num(S.w.id) + '/runs?limit=25' + (S.runs.status ? '&status=' + encodeURIComponent(S.runs.status) : '') + before).then(function (res) {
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
            if (S.view !== 'edit' || S.tab !== 'runs') { return; }
            loadRuns(false);
            if (S.runs.open) { openRun(S.runs.open, true); }
        }, 3000);
    }
    function drawRuns(loading) {
        var box = q('#awf-pane-runs');
        var statuses = [['', 'All']].concat(((S.V.run_statuses) || []).map(function (s) { return [s, RUN_STATUS[s] ? RUN_STATUS[s][1] : s]; }));
        if (!q('.iris-awf-runlist')) {
            box.innerHTML = '<div class="iris-awf-runbar"><label for="awf-run-status" class="iris-awf-small">Status</label> <select id="awf-run-status" class="form-control form-control-sm iris-awf-inline">' +
                statuses.map(function (s) { return '<option value="' + esc(s[0]) + '"' + (s[0] === S.runs.status ? ' selected' : '') + '>' + esc(s[1]) + '</option>'; }).join('') +
                '</select> <button type="button" class="btn btn-xs btn-outline-secondary" data-act="runs-refresh">Refresh</button> ' +
                '<button type="button" class="btn btn-xs btn-outline-secondary" data-act="test">Test run…</button></div>' +
                '<div class="iris-awf-runs"><div class="iris-awf-panel iris-awf-runlist"></div><div class="iris-awf-panel iris-awf-inspector" aria-live="polite"></div></div>';
            drawInspector();
        }
        var list = q('.iris-awf-runlist');
        if (loading && !S.runs.rows) { list.innerHTML = '<p class="iris-awf-muted p-3">Loading&hellip;</p>'; return; }
        var rows = S.runs.rows || [];
        list.innerHTML = rows.length ? '<table class="iris-awf-table iris-awf-runtable"><thead><tr><th scope="col">Run</th><th scope="col">Status</th><th scope="col">How</th>' +
            '<th scope="col">On</th></tr></thead><tbody>' + rows.map(function (r) {
                var id = num(r.id);
                return '<tr class="iris-awf-row' + (S.runs.open === id ? ' is-open' : '') + '" data-run="' + id + '"><td><button type="button" class="iris-awf-name" data-run-open="' + id + '">#' + id +
                    '</button><div class="iris-awf-small iris-awf-muted">' + esc(when(r.created_at)) + '</div></td>' +
                    '<td>' + chip(RUN_STATUS, r.status) + (r.is_test ? ' <span class="iris-awf-chip">Test</span>' : '') + '</td>' +
                    '<td>' + esc(triggerText(r)) + (r.started_by ? '<div class="iris-awf-small iris-awf-muted">' + esc(r.started_by) + '</div>' : '') + '</td>' +
                    '<td class="iris-awf-small">' + (r.visible ? esc(entityText(r)) : esc((r.entity_type === 'case' ? 'Case #' : 'Alert #') + num(r.entity_id))) + '</td></tr>';
            }).join('') + '</tbody></table>' + (S.runs.more ? '<div class="iris-awf-pad"><button type="button" class="btn btn-xs btn-outline-secondary" data-act="runs-more">Older runs</button></div>' : '')
            : '<p class="iris-awf-muted p-3">' + (S.runs.status ? 'No run with this status.' : 'No run yet. Test run tries the saved workflow on a case or an alert.') + '</p>';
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
        var n = S.ed ? C.node(S.ed.graph(), id) : null;
        var T = C.types(S.V);
        var label = n && n.label ? n.label : ((T[type] || {}).label || type);
        return label + ' (' + id + ')';
    }
    function section(title, value) {
        if (value === null || value === undefined) { return ''; }
        return '<div class="iris-awf-sec"><div class="iris-awf-lbl">' + esc(title) + '</div><pre class="iris-awf-pre">' + esc(typeof value === 'string' ? value : pretty(value)) + '</pre></div>';
    }
    function drawInspector() {
        var box = q('.iris-awf-inspector');
        if (!box) { return; }
        var r = S.runs.detail;
        if (!r) { box.innerHTML = '<p class="iris-awf-muted p-3">Choose a run to see what each node read, sent and gave back.</p>'; return; }
        var open = {};
        all('details[data-step][open]', box).forEach(function (d) { open[d.getAttribute('data-step')] = true; });
        var html = '<div class="iris-awf-insphead"><h2 class="iris-awf-h2">Run #' + esc(num(r.id)) + '</h2> ' + chip(RUN_STATUS, r.status) +
            (r.is_test ? ' <span class="iris-awf-chip">Test</span>' : '') +
            (ACTIVE[r.status] ? ' <button type="button" class="btn btn-xs btn-outline-danger" data-act="run-cancel">Cancel the run</button>' : '') + '</div>' +
            '<dl class="iris-awf-dl"><dt>Started</dt><dd>' + esc(when(r.created_at)) + (r.started_by ? ' by ' + esc(r.started_by) : '') + '</dd>' +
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

    /* ------------------------------------------------------------------ the test run */
    function openTest(opener) {
        if (!S.w) { return; }
        closeTest();
        var wrap = document.createElement('div');
        wrap.className = 'iris-awf-modal';
        wrap.innerHTML = '<div class="iris-awf-dialog" role="dialog" aria-modal="true" aria-labelledby="awf-test-h">' +
            '<h2 class="iris-awf-h2" id="awf-test-h">Test run' + (window.IrisHelp ? IrisHelp.icon('ai_workflows.test_run') : '') + '</h2>' +
            '<p class="iris-awf-small">Runs the saved version on a case or an alert you can open, switched off or not. What it suggests stays with the run as a dry run, also listed under Dry runs on the Suggestions page; ' +
            'nobody is told and nothing changes. A Delay does not wait. Its AI steps count against the day\'s budget.</p>' +
            testOptions() +
            (dirty() ? '<p class="iris-awf-note">You have unsaved changes: Start saves them first.</p>' : '') +
            '<div class="iris-awf-fld" role="radiogroup" aria-label="Run it on"><label class="iris-awf-check"><input type="radio" name="awf-test-kind" value="case" checked> A case</label> ' +
            '<label class="iris-awf-check"><input type="radio" name="awf-test-kind" value="alert"> An alert</label></div>' +
            '<div class="iris-awf-fld"><label for="awf-test-q">Find it by name or number</label><input type="search" class="form-control form-control-sm" id="awf-test-q" autocomplete="off"></div>' +
            '<div class="iris-awf-targets" role="listbox" aria-label="Cases and alerts found"></div>' +
            '<p class="iris-awf-small" data-chosen>Nothing chosen.</p><p class="iris-awf-err" role="alert" hidden></p>' +
            '<div class="iris-awf-acts"><button type="button" class="btn btn-sm btn-primary" data-test-start disabled>Start</button>' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-test-close>Cancel</button></div></div>';
        document.body.appendChild(wrap);
        S.test = {el: wrap, opener: opener || null, kind: 'case', chosen: null, seq: 0, timer: null};
        wrap.addEventListener('click', onTestClick);
        wrap.addEventListener('input', onTestInput);
        wrap.addEventListener('change', onTestInput);
        wrap.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape') { ev.preventDefault(); closeTest(); return; }
            if (ev.key === 'Tab') {                                         // the focus stays in the dialog
                var f = Array.prototype.slice.call(wrap.querySelectorAll('input, button:not([disabled])')).filter(function (x) { return !x.closest('[hidden]'); });
                if (!f.length) { return; }
                if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
                else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
            }
        });
        wrap.querySelector('#awf-test-q').focus();
        findTargets();
    }
    function testOptions() {
        var nodes = S.ed ? S.ed.graph().nodes : [];
        var has = function (type) { return nodes.some(function (n) { return n.type === type; }); };
        var html = '';
        if (has('http')) {
            html += '<label class="iris-awf-check"><input type="checkbox" data-allow="http"> Send the HTTP requests (otherwise each is only built and shown)</label>';
        }
        if (has('notify')) {
            html += '<label class="iris-awf-check"><input type="checkbox" data-allow="notify"> Send the Notify messages (otherwise nobody is told)</label>';
        }
        return html ? '<div class="iris-awf-fld">' + html + '</div>' : '';
    }
    function closeTest() {
        if (!S.test) { return; }
        clearTimeout(S.test.timer);
        var t = S.test;
        S.test = null;
        if (t.el.parentNode) { t.el.parentNode.removeChild(t.el); }
        if (t.opener && t.opener.isConnected) { t.opener.focus(); }
    }
    function onTestInput(ev) {
        var t = S.test;
        if (!t) { return; }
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
            if (!S.test || seq !== S.test.seq) { return; }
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
        if (ev.target === t.el || ev.target.closest('[data-test-close]')) { closeTest(); return; }
        var pick = ev.target.closest('[data-target]');
        if (pick) { t.chosen = {id: num(pick.getAttribute('data-target')), name: pick.getAttribute('data-name')}; chosenLine(); return; }
        var start = ev.target.closest('[data-test-start]');
        if (!start || !t.chosen) { return; }
        start.disabled = true;
        var err = t.el.querySelector('.iris-awf-err');
        err.hidden = true;
        /* a disabled button loses the focus: it goes back to Start, inside the dialog, so Escape and Tab still work */
        function refused(text) { start.disabled = false; err.textContent = text; err.hidden = false; start.focus(); }
        (dirty() ? save() : Promise.resolve(true)).then(function (ok) {
            if (!ok || !S.test) { if (S.test) { refused('The workflow could not be saved: see the message.'); } return null; }
            var allow = function (k) { var x = t.el.querySelector('[data-allow="' + k + '"]'); return !!(x && x.checked); };
            return api('POST', '/' + num(S.w.id) + '/test', {entity_type: t.kind, entity_id: t.chosen.id, allow_http: allow('http'), allow_notify: allow('notify')});
        }).then(function (res) {
            if (!res || !S.test) { return; }
            if (!res.ok) { refused(errText(res)); return; }
            var runId = num(res.j.run_id);
            closeTest();
            S.runs.rows = null;
            S.runs.status = '';
            S.runs.open = runId;
            S.runs.detail = null;
            if (q('#awf-pane-runs')) { q('#awf-pane-runs').innerHTML = ''; }
            showTab('runs');
            toast(true, 'Test run #' + runId + ' started.');
        });
    }

    /* ------------------------------------------------------------------ New: blank or from a template */
    function openNew(opener) {
        closePick();
        var wrap = document.createElement('div');
        wrap.className = 'iris-awf-modal';
        wrap.innerHTML = '<div class="iris-awf-dialog" role="dialog" aria-modal="true" aria-labelledby="awf-new-h">' +
            '<h2 class="iris-awf-h2" id="awf-new-h">New workflow' + (window.IrisHelp ? IrisHelp.icon('ai_workflows.templates') : '') + '</h2>' +
            '<p class="iris-awf-small">Start from nothing or from a built-in template. Either opens in the editor, not saved and switched off until you choose.</p>' +
            '<div class="iris-awf-tpls" role="list"><button type="button" class="iris-awf-tpl" data-tpl="" role="listitem"><strong>Blank</strong>' +
            '<span class="iris-awf-small iris-awf-muted">A trigger and nothing else.</span></button>' +
            '<div class="iris-awf-muted iris-awf-small" data-tpl-loading>Loading the templates&hellip;</div></div>' +
            '<div class="iris-awf-acts"><button type="button" class="btn btn-sm btn-outline-secondary" data-pick-close>Cancel</button></div></div>';
        document.body.appendChild(wrap);
        S.pick = {el: wrap, opener: opener || null};
        wrap.addEventListener('click', onPickClick);
        wrap.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape') { ev.preventDefault(); closePick(); return; }
            if (ev.key === 'Tab') {
                var f = Array.prototype.slice.call(wrap.querySelectorAll('button:not([disabled])'));
                if (!f.length) { return; }
                if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
                else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
            }
        });
        wrap.querySelector('[data-tpl=""]').focus();
        (S.templates ? Promise.resolve({ok: true, j: {templates: S.templates}}) : api('GET', '/templates')).then(function (res) {
            if (!S.pick || S.pick.el !== wrap) { return; }
            var holder = wrap.querySelector('[data-tpl-loading]');
            if (!res.ok) { holder.textContent = 'The templates could not be read: ' + errText(res); return; }
            S.templates = Array.isArray(res.j.templates) ? res.j.templates : [];
            holder.outerHTML = S.templates.map(function (t, i) {
                var open = (t.problems || []).filter(function (p) { return p.level !== 'warning'; }).length;
                return '<button type="button" class="iris-awf-tpl" data-tpl="' + i + '" role="listitem"><strong>' + esc(t.name) + '</strong>' +
                    '<span class="iris-awf-small iris-awf-muted">' + esc(t.description || '') + '</span>' +
                    (open ? '<span class="iris-awf-small iris-awf-warn">Needs ' + esc(plural(open, 'setting', 'settings')) + ' before it can be switched on.</span>' : '') + '</button>';
            }).join('');
        });
    }
    function closePick() {
        if (!S.pick) { return; }
        var p = S.pick;
        S.pick = null;
        if (p.el.parentNode) { p.el.parentNode.removeChild(p.el); }
        if (p.opener && p.opener.isConnected) { p.opener.focus(); }
    }
    function onPickClick(ev) {
        if (!S.pick) { return; }
        if (ev.target === S.pick.el || ev.target.closest('[data-pick-close]')) { closePick(); return; }
        var b = ev.target.closest('[data-tpl]');
        if (!b) { return; }
        var key = b.getAttribute('data-tpl');
        var t = key === '' ? null : (S.templates || [])[num(key)];
        S.pick.opener = null;
        closePick();
        if (!t) { openEditor(null, 'graph'); return; }
        openPrefilled({name: String(t.name || ''), description: String(t.description || ''), settings: t.settings || {},
            graph: {nodes: C.clone((t.graph || {}).nodes || []), edges: C.clone((t.graph || {}).edges || [])}},
            'From the template "' + t.name + '", not saved yet. Read each node, then Save: it stays switched off until you switch it on.');
    }

    /* ------------------------------------------------------------------ import, duplicate */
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
            openPrefilled(res, 'Imported from ' + file.name + (res.laidOut ? ' (its nodes were placed in columns)' : '') +
                '. Review it, then Save: it stays switched off until you switch it on.');
        };
        reader.onerror = function () { toast(false, 'The file could not be read.'); };
        reader.readAsText(file);
    }
    function duplicate(id) {
        api('GET', '/' + id).then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return; }
            var w = res.j, g = w.graph || {nodes: [], edges: []};
            var secrets = (g.nodes || []).some(function (n) {
                return n && n.type === 'http' && n.config && (n.config.password || (n.config.headers || []).some(function (h) { return h && h.secret && h.value; }));
            });
            openPrefilled({name: ('Copy of ' + w.name).slice(0, limits('name') || 128), description: w.description || '',
                settings: {runs_per_hour: w.runs_per_hour, tokens_per_run: w.tokens_per_run, dedup_minutes: w.dedup_minutes, skip_while_active: w.skip_while_active},
                graph: {nodes: C.withoutSecrets(C.clone(g.nodes || [])), edges: C.clone(g.edges || [])}},
                'A copy of "' + w.name + '", not saved yet. Save keeps it, switched off.' + (secrets ? ' Its HTTP passwords, tokens and secret headers are not copied: enter them again.' : ''));
        });
    }

    /* ------------------------------------------------------------------ wiring */
    function backToList() {
        leave().then(function (yes) {
            if (!yes) { return; }
            stopRunTimer();
            closeTest();
            closePick();
            if (S.ed) { S.ed.destroy(); S.ed = null; }
            if (S.versions.ed) { S.versions.ed.destroy(); S.versions.ed = null; }
            S.view = 'list';
            S.w = null;
            S.saved = null;
            setAddress();
            drawList();
            loadList();
        });
    }
    function onClick(ev) {
        var b = ev.target.closest('button, a[data-act]');
        if (!b || !S.el.contains(b)) { return; }
        var act = b.getAttribute('data-act');
        if (act === 'new') { openNew(b); return; }
        if (act === 'import') { var inp = q('#awf-import'); if (inp) { inp.value = ''; inp.click(); } return; }
        if (act === 'refresh') { loadList(); return; }
        if (act === 'budget') {
            var v = q('#awf-daily'), n = /^\d{1,12}$/.test(String(v.value).trim()) ? parseInt(v.value, 10) : String(v.value);
            api('PUT', '/settings', {daily_tokens: n}).then(function (res) {
                if (!res.ok) { v.classList.add('is-invalid'); toast(false, errText(res)); return; }
                S.settings = res.j;
                toast(true, 'Daily budget saved.');
                if (S.view === 'list') { drawList(); }
            });
            return;
        }
        if (act === 'back') { backToList(); return; }
        if (act === 'save') { save(); return; }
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
        if (act === 'test') { openTest(b); return; }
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
        if (tab) { showTab(tab); return; }
        var id;
        if ((id = num(b.getAttribute('data-open'))) !== null) {
            openEditor(id, 'graph');
            return;
        }
        if ((id = num(b.getAttribute('data-dup'))) !== null) { duplicate(id); return; }
        if ((id = num(b.getAttribute('data-export'))) !== null) {
            api('GET', '/' + id).then(function (res) { if (res.ok) { exportWorkflow(res.j); } else { toast(false, errText(res)); } });
            return;
        }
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
        if (el.id === 'awf-global-on' && S.canAdmin) {
            var want = el.checked;
            el.disabled = true;
            api('PUT', '/settings', {enabled: want}).then(function (res) {
                el.disabled = false;
                if (!res.ok) { el.checked = !want; toast(false, errText(res)); return; }
                S.settings = res.j;
                toast(true, want ? 'AI workflows run again.' : 'AI workflows are paused: no workflow starts.');
                if (S.view === 'list') { drawList(); }
            });
            return;
        }
        var sw = num(el.getAttribute('data-switch'));
        if (sw !== null) {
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
        if (el.hasAttribute('data-s')) { onSetting(ev); }
    }
    function onSetting(ev) {
        var el = ev.target, key = el.getAttribute('data-s');
        if (!key || !S.form) { return; }
        var value = settingValue(el);
        el.classList.remove('is-invalid');
        /* the change event a field sends when it loses the focus brings nothing new after its input events: drawing the
           head again then would replace the Save button between the press and the release of the click that moved the
           focus, and that click would be lost */
        if (S.form[key] === value) { return; }
        S.form[key] = value;
        drawHead();
    }
    function onKey(ev) {
        var tab = ev.target.closest && ev.target.closest('[role="tab"]');
        if (!tab || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) { return; }
        var i = TABS.map(function (t) { return t[0]; }).indexOf(tab.getAttribute('data-tab'));
        var next = TABS[(i + (ev.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
        ev.preventDefault();
        showTab(next);
        q('#awf-tab-' + next).focus();
    }

    function mount(el) {
        if (!el || !C || !window.IrisWorkflowEditor) { return; }
        S.el = el;
        var data = {};
        try { data = JSON.parse((document.getElementById('iris-awf-data') || {}).textContent || '{}'); } catch (e) { data = {}; }
        S.V = data.vocab || {};
        S.settings = data.settings || null;
        S.canAdmin = data.can_admin === true;
        (S.V.event_groups || []).forEach(function (g) { g.events.forEach(function (e) { S.byEvent[e.name] = e.label; }); });
        (S.V.skip_reasons || []).forEach(function (r) { S.skipLabel[r.key] = r.label; });
        el.addEventListener('click', onClick);
        el.addEventListener('change', onChange);
        el.addEventListener('input', function (ev) { if (ev.target.hasAttribute && ev.target.hasAttribute('data-s')) { onSetting(ev); } });
        el.addEventListener('keydown', onKey);
        window.addEventListener('beforeunload', function (ev) { if (dirty()) { ev.preventDefault(); ev.returnValue = ''; } });
        var p = new URLSearchParams(location.search);
        var wf = p.get('workflow'), tab = p.get('tab'), run = p.get('run');
        if (wf === 'new') { S.view = 'list'; loadList().then(function () { openEditor(null, 'graph'); }); return; }
        if (num(wf) !== null) { loadList(); openEditor(num(wf), tab, run); return; }
        drawList();
        loadList();
    }

    window.IrisAiWorkflows = {mount: mount, state: function () { return S; }};
})();
