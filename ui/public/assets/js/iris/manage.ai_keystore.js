/* Settings -> AI -> Keystore (iris-ng 2026-12-19): values workflows and webhooks read as {{ key('NAME') }}.
 *
 * window.IrisKeystore.mount(el) - the list (name and description, the value or "secret", the scope, the allowed hosts,
 * when it was last used) and the New / Edit dialog of manage_ai_keystore.html. The first rows come embedded in the page
 * (#iris-ks-data); every change goes through /api/v2/manage/ai-keystore (payload-direct; errors {message, data:{field}};
 * a POST carries csrf_token in its JSON body) and the list is read again. A secret's value never comes from the server:
 * an empty value keeps the stored one. Every server value reaches markup through esc(); ids through id(); what the page
 * embeds is read back as text, so its numbers go through id() too.
 */
(function () {
    'use strict';
    if (window.IrisKeystore) { return; }
    var IrisHelp = window.IrisHelp || {icon: function () { return ''; }};
    var API = '/api/v2/manage/ai-keystore';
    var LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
    var FIELDS = {name: 'iris-ks-name', is_secret: 'iris-ks-secret', description: 'iris-ks-desc', scope: 'iris-ks-scope',
        groups: 'iris-ks-groups', allowed_hosts: 'iris-ks-hosts'};
    var S = {el: null, rows: [], canShare: false, groups: [], editing: null, busy: false};

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function id(v) { var s = String(v == null ? '' : v); return /^\d{1,18}$/.test(s) ? String(parseInt(s, 10)) : null; }
    function when(iso) { return iso ? String(iso).slice(0, 16).replace('T', ' ') + ' UTC' : ''; }
    function $(sel) { return document.querySelector(sel); }
    function ref(name) { return "{{ key('" + name + "') }}"; }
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
        return j.message || 'The request failed (HTTP ' + (res ? res.status : '?') + ').';
    }
    function toast(ok, text) {
        var f = ok ? window.notify_success : window.notify_error;
        if (typeof f === 'function') { f(text); }
    }
    /* Bootstrap ignores hide() while a dialog is still opening (lesson 285): a fast save closes it once it is open. */
    function openModal(el) {
        if (el.classList.contains('show')) { el._irisOpen = true; return; }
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

    /* ------------------------------------------------------------------ the list */
    function take(data) {
        S.rows = Array.isArray(data.entries) ? data.entries : [];
        S.canShare = data.can_share === true;
        S.groups = (Array.isArray(data.groups) ? data.groups : []).filter(function (g) { return id(g.id) !== null; });
    }
    function scopeCell(r) {
        if (r.scope === 'shared') {
            var who = r.every_workflow ? '<span class="iris-ks-chip">every workflow</span>' :
                (r.groups || []).length ? r.groups.map(function (g) { return '<span class="iris-ks-chip">' + esc(g.name) + '</span>'; }).join('') :
                    '<span class="iris-ks-chip bad" title="No workflow may use it; webhooks may">no workflow</span>';
            return '<span class="iris-ks-chip shared">Shared</span>' + who + (r.shadowed ?
                '<div class="iris-ks-muted" data-ks-shadowed>Your workflows read your personal entry of this name first.</div>' : '');
        }
        return '<span class="iris-ks-chip">Personal</span>' + (S.canShare && r.owner ? '<span class="iris-ks-muted">' + esc(r.owner) + '</span>' : '');
    }
    function hostsCell(r) {
        var hs = r.allowed_hosts || [];
        if (!hs.length) { return '<span class="iris-ks-muted">any</span>'; }
        return hs.slice(0, 4).map(function (h) { return '<span class="iris-ks-chip iris-ks-mono">' + esc(h) + '</span>'; }).join('') +
            (hs.length > 4 ? '<span class="iris-ks-muted">+' + (hs.length - 4) + '</span>' : '');
    }
    function rowHtml(r) {
        var rid = id(r.id);
        if (rid === null) { return ''; }
        var value = r.is_secret ? '<span class="iris-ks-lock">' + LOCK + 'secret</span>' :
            '<span class="iris-ks-value iris-ks-mono" title="' + esc(r.value) + '">' + esc(r.value) + '</span>';
        var acts = '<button type="button" class="btn btn-xs btn-outline-secondary" data-ks="copy" data-id="' + rid + '" aria-label="' +
            esc('Copy ' + ref(r.name)) + '" title="' + esc('Copy ' + ref(r.name)) + '">Copy key()</button>';
        if (r.can_edit) {
            acts += '<button type="button" class="btn btn-xs btn-outline-secondary" data-ks="edit" data-id="' + rid + '" aria-label="' +
                esc('Edit ' + r.name) + '">Edit</button>' +
                '<button type="button" class="btn btn-xs btn-outline-danger" data-ks="delete" data-id="' + rid + '" aria-label="' +
                esc('Delete ' + r.name) + '">Delete</button>';
        }
        return '<tr data-row="' + rid + '"><td><div class="iris-ks-name iris-ks-mono">' + esc(r.name) + '</div>' +
            (r.description ? '<div class="iris-ks-desc">' + esc(r.description) + '</div>' : '') + '</td>' +
            '<td>' + value + '</td><td>' + scopeCell(r) + '</td><td>' + hostsCell(r) + '</td>' +
            '<td>' + (r.last_used_at ? esc(when(r.last_used_at)) : '<span class="iris-ks-muted">never</span>') + '</td>' +
            '<td class="iris-ks-acts">' + acts + '</td></tr>';
    }
    function draw() {
        var rows = S.rows.map(rowHtml).join('');
        S.el.innerHTML =
            '<div class="card mb-3"><div class="card-body d-flex align-items-start justify-content-between flex-wrap" style="gap:10px;">' +
            '<div><h1 class="card-title mb-0" style="font-size:1.15rem;">Keystore ' + IrisHelp.icon('ai_workflows.keystore') + '</h1>' +
            '<div class="iris-ks-muted">API keys and other values workflows and webhooks use, referenced as <code>' + esc(ref('NAME')) +
            '</code>. Secret values are never shown again.</div></div>' +
            '<div class="d-flex flex-wrap" style="gap:6px;"><button type="button" class="btn btn-sm btn-outline-secondary" data-ks="refresh">Refresh</button>' +
            '<button type="button" class="btn btn-sm btn-primary" data-ks="new">+ New entry</button></div></div></div>' +
            '<div class="iris-ks-panel">' + (rows ? '<div class="table-responsive"><table class="iris-ks-table"><thead><tr><th>Name</th><th>Value</th>' +
            '<th>Scope</th><th>Allowed hosts</th><th>Last used</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>' + rows +
            '</tbody></table></div>' : '<div class="iris-ks-none"><p class="mb-1">No keystore entries yet.</p><p class="iris-ks-muted mb-0">Add an API key ' +
            'here once, then write <code>' + esc(ref('NAME')) + '</code> in a workflow\'s HTTP request or a webhook instead of the key itself.</p></div>') + '</div>';
    }
    function refresh() {
        return api(API).then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return; }
            take(res.j);
            draw();
        });
    }
    function rowById(v) {
        var rid = id(v);
        for (var i = 0; i < S.rows.length; i++) { if (id(S.rows[i].id) === rid) { return S.rows[i]; } }
        return null;
    }

    /* ------------------------------------------------------------------ the dialog */
    function secretOn() { return $('#iris-ks-secret').checked; }
    function showValue() {
        var secret = secretOn(), e = S.editing, pw = $('#iris-ks-value'), plain = $('#iris-ks-value-plain');
        pw.hidden = !secret;
        plain.hidden = secret;
        var hint = '';
        if (secret && e && e.is_secret) {
            pw.placeholder = 'Stored. Type to replace it';
            hint = 'Left empty, the stored value is kept.';
        } else if (secret && e && !e.is_secret) {
            pw.placeholder = 'Left empty, the current value is kept, now secret';
            hint = 'A secret entry stays secret: it cannot be made plain again.';
        } else {
            pw.placeholder = '';
        }
        $('#iris-ks-value-hint').textContent = hint;
        $('#iris-ks-value-label').setAttribute('for', secret ? 'iris-ks-value' : 'iris-ks-value-plain');
    }
    function showScope() {
        var shared = $('#iris-ks-scope').value === 'shared';
        $('#iris-ks-shared').hidden = !shared;
        var every = $('#iris-ks-every').checked, box = $('#iris-ks-groups');
        box.setAttribute('aria-disabled', every ? 'true' : 'false');
        Array.prototype.forEach.call(box.querySelectorAll('input'), function (c) { c.disabled = every; });
        $('#iris-ks-scope-hint').textContent = shared ? 'Webhooks use every shared entry; a shared secret names its allowed hosts.' :
            'Only workflows you own can use it; a server administrator sees its name, never a secret value.';
    }
    function clearErrors() {
        Array.prototype.forEach.call(document.querySelectorAll('#iris-ks-modal [data-err]'), function (e) { e.textContent = ''; });
        Array.prototype.forEach.call(document.querySelectorAll('#iris-ks-modal .iris-ks-bad'), function (e) { e.classList.remove('iris-ks-bad'); });
    }
    function showError(field, message) {
        var known = !!FIELDS[field] || field === 'value';
        var slot = document.querySelector('#iris-ks-modal [data-err="' + (known ? field : '') + '"]') ||
            document.querySelector('#iris-ks-modal [data-err=""]');
        slot.textContent = message;
        var target = field === 'value' ? (secretOn() ? 'iris-ks-value' : 'iris-ks-value-plain') : FIELDS[field];
        var el = target ? document.getElementById(target) : null;
        if (el) { el.classList.add('iris-ks-bad'); if (el.focus) { el.focus(); } }
    }
    function groupsHtml(chosen) {
        if (!S.groups.length) { return '<span class="iris-ks-muted">No groups.</span>'; }
        return S.groups.map(function (g) {
            var gid = id(g.id);
            return '<div class="iris-check"><input type="checkbox" class="form-check-input" id="iris-ks-g' + gid + '" data-group="' + gid + '"' +
                (chosen.indexOf(gid) >= 0 ? ' checked' : '') + '><label class="form-check-label" for="iris-ks-g' + gid + '">' + esc(g.name) + '</label></div>';
        }).join('');
    }
    function openDialog(row) {
        S.editing = row || null;
        clearErrors();
        var e = S.editing;
        $('#iris-ks-modal-title').textContent = e ? 'Edit ' + e.name : 'New entry';
        var name = $('#iris-ks-name');
        name.value = e ? e.name : '';
        name.disabled = !!e;
        var secret = $('#iris-ks-secret');
        secret.checked = e ? !!e.is_secret : true;
        secret.disabled = !!(e && e.is_secret);
        $('#iris-ks-value').value = '';
        $('#iris-ks-value-plain').value = e && !e.is_secret ? (e.value || '') : '';
        $('#iris-ks-desc').value = e ? (e.description || '') : '';
        var scope = $('#iris-ks-scope'), sharedOpt = scope.querySelector('option[value="shared"]');
        sharedOpt.hidden = !S.canShare && !(e && e.scope === 'shared');
        sharedOpt.disabled = !S.canShare;
        scope.value = e ? (e.scope === 'shared' ? 'shared' : 'personal') : 'personal';
        scope.disabled = !!e || !S.canShare;
        var every = !!(e && e.every_workflow);
        $('#iris-ks-every').checked = every;
        $('#iris-ks-some').checked = !every;
        $('#iris-ks-groups').innerHTML = groupsHtml(e ? (e.groups || []).map(function (g) { return id(g.id); }) : []);
        $('#iris-ks-hosts').value = e ? (e.allowed_hosts || []).join('\n') : '';
        showValue();
        showScope();
        openModal($('#iris-ks-modal'));
    }
    function bodyOf() {
        var secret = secretOn(), shared = $('#iris-ks-scope').value === 'shared';
        var body = {is_secret: secret, description: $('#iris-ks-desc').value,
            allowed_hosts: $('#iris-ks-hosts').value.split('\n').map(function (h) { return h.trim(); }).filter(Boolean)};
        var value = secret ? $('#iris-ks-value').value : $('#iris-ks-value-plain').value;
        if (value !== '' || !S.editing || !secret) { body.value = value; }
        if (!S.editing) {
            body.name = $('#iris-ks-name').value.trim();
            body.scope = shared ? 'shared' : 'personal';
        }
        if (shared) {
            body.every_workflow = $('#iris-ks-every').checked;
            body.groups = body.every_workflow ? [] : Array.prototype.map.call(
                document.querySelectorAll('#iris-ks-groups input[data-group]:checked'), function (c) { return parseInt(id(c.getAttribute('data-group')), 10); })
                .filter(function (n) { return !isNaN(n); });
        }
        return body;
    }
    function save() {
        if (S.busy) { return; }
        clearErrors();
        var e = S.editing, body = bodyOf();
        S.busy = true;
        api(e ? API + '/' + id(e.id) : API, e ? 'PUT' : 'POST', body).then(function (res) {
            S.busy = false;
            if (!res.ok) {
                showError(((res.j || {}).data || {}).field || '', errText(res));
                return;
            }
            closeModal($('#iris-ks-modal'));
            toast(true, (e ? 'Saved ' : 'Added ') + (res.j.name || ''));
            refresh();
        });
    }
    function remove(row) {
        var ask = window.swal ? window.swal({title: 'Delete ' + row.name + '?', text: 'Workflows and webhooks that read ' + ref(row.name) +
            ' stop working until it is added again.', icon: 'warning', buttons: {cancel: 'Cancel', confirm: 'Delete'}, dangerMode: true})
            .then(function (yes) { return yes === true; }) : Promise.resolve(false);
        ask.then(function (yes) {
            if (!yes) { return; }
            api(API + '/' + id(row.id), 'DELETE').then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                toast(true, 'Deleted ' + row.name);
                refresh();
            });
        });
    }
    function copy(row) {
        var text = ref(row.name);
        var done = function () { toast(true, 'Copied ' + text); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function () { toast(false, 'Copy failed: ' + text); });
        } else {
            toast(false, 'Copy it by hand: ' + text);
        }
    }

    /* ------------------------------------------------------------------ wiring */
    window.IrisKeystore = {
        mount: function (el) {
            S.el = el;
            var data = {};
            try { data = JSON.parse(($('#iris-ks-data') || {}).textContent || '{}') || {}; } catch (e) { data = {}; }
            take(data);
            draw();
            el.addEventListener('click', function (ev) {
                var b = ev.target.closest('button[data-ks]');
                if (!b) { return; }
                var what = b.getAttribute('data-ks');
                if (what === 'new') { openDialog(null); }
                else if (what === 'refresh') { refresh(); }
                else {
                    var row = rowById(b.getAttribute('data-id'));
                    if (!row) { return; }
                    if (what === 'edit') { openDialog(row); }
                    else if (what === 'delete') { remove(row); }
                    else if (what === 'copy') { copy(row); }
                }
            });
            var modal = $('#iris-ks-modal');
            modal.addEventListener('click', function (ev) {
                if (ev.target.closest('button[data-ks="save"]')) { save(); }
            });
            $('#iris-ks-secret').addEventListener('change', showValue);
            $('#iris-ks-scope').addEventListener('change', showScope);
            $('#iris-ks-every').addEventListener('change', showScope);
            $('#iris-ks-some').addEventListener('change', showScope);
            $('#iris-ks-name').addEventListener('input', function () {
                var n = this, at = n.selectionStart;
                var up = n.value.toUpperCase().replace(/[\s-]/g, '_');
                if (up !== n.value) { n.value = up; try { n.setSelectionRange(at, at); } catch (e) { /* not a text input any more */ } }
            });
            modal.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' && ev.target.tagName === 'INPUT' && ev.target.type !== 'checkbox' && ev.target.type !== 'radio') {
                    ev.preventDefault();
                    save();
                }
            });
        }
    };
}());
