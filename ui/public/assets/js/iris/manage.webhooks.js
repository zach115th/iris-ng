/* Settings -> Webhooks (iris-ng 2026-12-14): the list, the editor with its live preview, and the log of deliveries.
 *
 * window.IrisWebhooks.mount(el). Reads and writes /api/v2/manage/webhooks (payload-direct; errors {message, data:{field}};
 * a POST carries csrf_token in its JSON body). `?webhook=<id>|new&tab=<tab>` opens the editor, as the failure
 * notification's link does. The editor works on S.form; every change goes through changed(), which marks it unsaved and
 * asks for a new preview. A secret never comes back from the server: an empty secret field keeps the stored one. A secret
 * field may hold a keystore entry instead, {{ key('NAME') }} alone (since 2026-12-19): that comes back as written and is
 * shown as text (isRef()).
 * Everything reaches markup through esc(); ids through num(); tabs, statuses and choices through the tables below.
 */
(function () {
    'use strict';
    if (window.IrisWebhooks) { return; }
    var IrisHelp = window.IrisHelp || {icon: function () { return ''; }};
    var API = '/api/v2/manage/webhooks';
    var EXAMPLE_URL = 'https://receiver.example.org/';
    var TABS = [['general', 'General'], ['events', 'Events'], ['request', 'Request'], ['body', 'Body'], ['deliveries', 'Deliveries']];
    var FIELD_TAB = {name: 'general', description: 'general', timeout_seconds: 'general', retry_for: 'general', events: 'events',
        manual_types: 'events', manual_label: 'events', conditions: 'events', method: 'request', url: 'request', query: 'request',
        headers: 'request', auth_type: 'request', auth_username: 'request', auth_secret: 'request', signing_secret: 'request',
        verify_tls: 'request', use_proxy: 'request', body_mode: 'body', body_template: 'body', content_type: 'body'};
    var STATUS = {delivered: ['ok', 'Delivered'], failed: ['bad', 'Failed'], pending: ['wait', 'Waiting'], sending: ['wait', 'Sending'],
        retrying: ['wait', 'Will retry'], skipped: ['', 'Skipped']};
    var FILTERS = [['', 'All'], ['delivered', 'Delivered'], ['failed', 'Failed'], ['waiting', 'Waiting'], ['skipped', 'Skipped']];
    var KINDS = {test: 'test', resend: 'sent again', manual: 'by hand'};
    var AUTH = [['none', 'None'], ['basic', 'User name and password'], ['bearer', 'Bearer token']];
    var BODY = [['event', 'The event', 'The whole event as JSON: what happened, who did it, the case, and the object itself.'],
        ['template', 'A template of your own', 'Text you write, with values of the event filled in.'],
        ['none', 'No body', 'Only the address, the query values and the headers.']];
    var S = {el: null, vocab: null, rows: [], instance: null, module: null, imported: null, view: 'list', w: null, form: null, saved: '', tab: 'general',
        preview: {seq: 0, timer: null, event: '', data: null, error: null}, result: null, busy: false, eventFilter: '',
        log: {seq: 0, status: '', rows: [], more: false, open: null, detail: null, timer: null, error: null}};

    /* ------------------------------------------------------------------ small things */
    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function num(v) { var s = String(v == null ? '' : v); return /^\d{1,15}$/.test(s) ? parseInt(s, 10) : null; }
    function pick(table, value) {                                   // a value of a closed set, taken from the set
        for (var i = 0; i < table.length; i++) { if (table[i][0] === value) { return table[i][0]; } }
        return table[0][0];
    }
    function when(iso) { return iso ? String(iso).slice(0, 16).replace('T', ' ') + ' UTC' : ''; }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    function q(sel, root) { return (root || S.el).querySelector(sel); }
    function all(sel, root) { return Array.prototype.slice.call((root || S.el).querySelectorAll(sel)); }
    function pretty(text) {
        try { return JSON.stringify(JSON.parse(text), null, 2); } catch (e) { return text; }
    }
    function chip(status) {
        var s = STATUS.hasOwnProperty(status) ? STATUS[status] : ['', status];
        return '<span class="iris-wh-chip ' + s[0] + '">' + esc(s[1]) + '</span>';
    }
    /* A list drawn anew keeps the keyboard's focus on the same control of the same row. */
    function mark(e) {
        var row = e.closest('tr, [data-pair]');
        return [e, row].map(function (x) {
            return ['data-wh', 'data-p', 'data-i', 'data-id', 'data-d', 'data-event', 'data-group'].map(function (a) { return x && x.getAttribute(a); }).join();
        }).join('|');
    }
    function draw(box, html, at) {                                  // `at` = a mark() taken before, for a control that is gone or off by now
        var now = document.activeElement;
        at = at || (now && now !== box && box.contains(now) ? mark(now) : null);
        box.innerHTML = html;
        now = at && all('button, input', box).filter(function (e) { return mark(e) === at; })[0];
        if (now) { now.focus({preventScroll: true}); }
    }
    function csrf() { var el = document.getElementById('csrf_token'); return el ? el.value : ''; }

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
    function errField(res) {
        var d = res && res.j && res.j.data;
        return d && FIELD_TAB.hasOwnProperty(d.field) ? d.field : null;
    }
    function toast(ok, text) {
        var f = ok ? window.notify_success : window.notify_error;
        if (typeof f === 'function') { f(text); }
    }
    function confirmBox(title, text, button, danger) {
        return window.swal({title: title, text: text, icon: 'warning', buttons: {cancel: 'Cancel', confirm: button}, dangerMode: !!danger})
            .then(function (yes) { return yes === true; });
    }

    /* ------------------------------------------------------------------ where we are, in the address */
    function setAddress() {
        var p = new URLSearchParams(location.search);
        p.delete('webhook');
        p.delete('tab');
        if (S.view === 'edit') {
            p.set('webhook', S.w ? String(S.w.id) : 'new');
            p.set('tab', S.tab);
        }
        var s = p.toString();
        history.replaceState(history.state, '', location.href.split(/[?#]/)[0] + (s ? '?' + s : ''));
    }

    /* ------------------------------------------------------------------ the list */
    function loadList(at) {
        return Promise.all([api('GET', ''), api('GET', '/module')]).then(function (both) {
            var res = both[0];
            S.module = both[1].ok ? both[1].j : null;
            if (!res.ok) { S.el.innerHTML = '<div class="iris-wh-panel iris-wh-none text-danger">' + esc(errText(res)) + '</div>'; return; }
            S.rows = res.j.webhooks;
            S.instance = res.j.instance_url;
            if (S.view === 'list') { drawList(at); }
        });
    }
    function eventLabel(name) {
        var e = S.vocab.byName[name];
        return e ? e.label : name;
    }
    function eventsCell(w) {
        var parts = w.events.slice(0, 2).map(eventLabel), rest = w.events.length - parts.length;
        var text = parts.join(', ') + (rest > 0 ? ' and ' + rest + ' more' : '');
        if (w.manual_types.length) { text += (text ? '; ' : '') + 'item menus'; }
        return '<span title="' + esc(w.events.map(eventLabel).join(', ')) + '">' + (text ? esc(text) : '<span class="iris-wh-muted">None chosen</span>') +
            '</span>' + (w.has_conditions ? ' <span class="iris-wh-chip">with conditions</span>' : '');
    }
    function stateChips(w) {
        var out = '';
        if (w.is_enabled && w.failing_since) {
            out += '<span class="iris-wh-chip bad" title="' + esc('Since ' + when(w.failing_since)) + '">Failing</span> ';
        }
        if (w.lost_secrets.length) {
            out += '<span class="iris-wh-chip bad" title="' + esc('IRIS can no longer read ' + w.lost_secrets.join(', ') +
                ' because its SECRET_KEY changed. Enter it again.') + '">Secret to enter again</span> ';
        }
        if (w.imported) { out += '<span class="iris-wh-chip">Imported</span> '; }
        return out;
    }
    function lastCell(w) {
        if (!w.last) { return '<span class="iris-wh-muted">Nothing sent yet</span>'; }
        return chip(w.last.status) + ' <span class="iris-wh-muted iris-wh-small">' + esc(when(w.last.at)) + '</span>' +
            (w.last.status !== 'delivered' && w.last.error ? '<div class="iris-wh-muted iris-wh-small">' + esc(w.last.error) + '</div>' : '');
    }
    function instanceNote() {
        if (S.instance) { return ''; }
        return '<div class="iris-wh-note"><label for="iris-wh-instance" class="mb-0">IRIS does not know its own address yet, so webhooks and ' +
            'notification e-mails cannot link to it.' + IrisHelp.icon('settings.instance_url') + '</label>' +
            '<input type="url" class="form-control form-control-sm" id="iris-wh-instance" value="' + esc(location.origin) + '">' +
            '<button type="button" class="btn btn-sm btn-primary" data-wh="instance">Save this address</button></div>';
    }
    /* The IrisWebHooks module does part of the same: its webhooks are copied here, then the copies take over. */
    function moduleNote() {
        var m = S.module;
        if (!m || !m.present || (!m.webhooks.length && !m.problem)) { return ''; }
        var copied = m.webhooks.length - m.to_import, text = '', button = '';
        var box = function (cls) {
            return '<div class="iris-wh-note iris-wh-module' + cls + '" data-wh="module"><div><b>The IrisWebHooks module</b>' +
                IrisHelp.icon('webhooks.import') + '<div>' + text + '</div></div><div class="iris-wh-acts">' + button + '</div></div>';
        };
        var importButton = '<button type="button" class="btn btn-sm ' + (copied ? 'btn-outline-secondary' : 'btn-primary') + '" data-wh="import">Import ' +
            plural(m.to_import, 'copy', 'copies') + '</button>';
        if (!m.active) {                                            // after the switch there is nothing left to say
            if (m.problem || copied) { return ''; }
            text = 'It is switched off and holds ' + plural(m.webhooks.length, 'webhook', 'webhooks') + '. You can copy ' +
                (m.webhooks.length === 1 ? 'it' : 'them') + ' here; a copy starts switched off.';
            button = importButton;
            return box(' calm');
        }
        if (m.problem) { text = 'It is active, but its webhooks cannot be copied. ' + esc(m.problem); return box(''); }
        if (m.both) {
            text = 'It is still active and so are its copies here: their events go out twice. Switch over to stop the module.';
        } else if (!copied) {
            text = 'It is active with ' + plural(m.webhooks.length, 'webhook', 'webhooks') + '. Copies of them here start switched off, so nothing is sent twice.';
        } else {
            text = plural(copied, 'webhook is', 'webhooks are') + ' copied here, and the module still sends. Check each copy with its preview and a test, then switch over.' +
                (m.to_import ? ' ' + plural(m.to_import, 'webhook has', 'webhooks have') + ' no copy yet.' : '');
        }
        button = (m.to_import ? importButton : '') + (copied ? '<button type="button" class="btn btn-sm btn-primary" data-wh="switch-over">Switch over</button>' : '');
        return box(m.both ? ' bad' : '');
    }
    function notesMarkup(notes) {
        return notes.length ? '<ul class="iris-wh-notes">' + notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '';
    }
    function importResult() {
        var r = S.imported;
        if (!r) { return ''; }
        return '<div class="iris-wh-panel iris-wh-imported mb-3" data-wh="imported" role="status"><div class="iris-wh-top"><b>' +
            (r.created.length ? plural(r.created.length, 'copy was', 'copies were') + ' made, switched off' : 'Nothing was copied') + '</b>' +
            '<button type="button" class="btn btn-link btn-sm p-0" data-wh="imported-close">Close</button></div>' + notesMarkup(r.notes) +
            r.created.map(function (w) {
                return '<div class="mt-2"><button type="button" class="iris-wh-name" data-wh="open-copy" data-i="' + num(w.id) + '">' + esc(w.name) + '</button>' +
                    (w.was_active ? '' : ' <span class="iris-wh-chip">inactive in the module</span>') + notesMarkup(w.notes) + '</div>';
            }).join('') + r.skipped.map(function (w) {
                return '<div class="mt-2"><b>' + esc(w.name) + '</b> <span class="iris-wh-chip bad">not copied</span>' + notesMarkup([w.reason]) + '</div>';
            }).join('') + '</div>';
    }
    function runImport(button) {
        button.disabled = true;
        return api('POST', '/module/import').then(function (res) {
            if (!res.ok) { toast(false, errText(res)); } else {
                S.imported = res.j;
                toast(res.j.created.length > 0, res.j.created.length ? plural(res.j.created.length, 'copy', 'copies') + ' made' : 'Nothing was copied');
            }
            return loadList();
        });
    }
    function switchOver() {
        var m = S.module, names = function (rows) { return rows.map(function (w) { return '"' + w.name + '"'; }).join(', '); };
        var on = m.webhooks.filter(function (w) { return w.active && w.copy_id && !w.copy_on; });
        var left = m.webhooks.filter(function (w) { return w.active && !w.copy_id; });
        return confirmBox('Switch over?', 'The IrisWebHooks module is switched off' + (on.length ? ', and these copies are switched on: ' + names(on) : '') + '.' +
            (left.length ? '\n\nWithout a copy, and so without sending from then on: ' + names(left) + '.' : '') +
            '\n\nTo go back, switch the copies off and enable the module again under Modules.', 'Switch over', left.length > 0).then(function (yes) {
            if (!yes) { return; }
            return api('POST', '/module/switch-over').then(function (res) {
                if (!res.ok) { toast(false, errText(res)); } else {
                    S.imported = null;
                    toast(true, 'The module is off. ' + plural(res.j.switched_on.length, 'webhook', 'webhooks') + ' switched on.');
                    if (res.j.left_off.length) { toast(false, 'These send nothing now: ' + res.j.left_off.join(', ')); }
                }
                return loadList();
            });
        });
    }
    function drawList(at) {
        var rows = S.rows.map(function (w) {
            var i = num(w.id);
            return '<tr class="iris-wh-row" data-id="' + i + '">' +
                '<td><input type="checkbox" role="switch" class="iris-wh-switch" data-wh="switch" aria-label="' + esc('Switch ' + w.name + ' on or off') +
                '"' + (w.is_enabled ? ' checked' : '') + '></td>' +
                '<td><button type="button" class="iris-wh-name" data-wh="edit">' + esc(w.name) + '</button> ' + stateChips(w) +
                (w.description ? '<div class="iris-wh-muted iris-wh-small">' + esc(w.description) + '</div>' : '') + '</td>' +
                '<td>' + eventsCell(w) + '</td><td class="iris-wh-mono">' + esc(w.host) + '</td><td>' + lastCell(w) + '</td>' +
                '<td class="text-nowrap">' + plural(w.delivered_24h, 'delivered', 'delivered') + ', ' + (w.failed_24h ? '<span class="text-danger">' +
                w.failed_24h + ' failed</span>' : '0 failed') + (w.waiting ? '<div class="iris-wh-muted iris-wh-small">' + w.waiting + ' waiting</div>' : '') + '</td>' +
                '<td class="text-nowrap text-end"><button type="button" class="btn btn-xs btn-outline-secondary" data-wh="edit">Edit</button> ' +
                '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="duplicate">Duplicate</button> ' +
                '<button type="button" class="btn btn-xs btn-outline-danger" data-wh="delete">Delete</button></td></tr>';
        }).join('');
        draw(S.el, instanceNote() + moduleNote() + importResult() +
            '<div class="card mb-3"><div class="card-body iris-wh-top"><div><h1 class="card-title mb-0" style="font-size:1.15rem;">Webhooks ' +
            IrisHelp.icon('webhooks.webhook') + '</h1><div class="iris-wh-muted">IRIS calls an address of yours when something happens: a case changes, ' +
            'an alert arrives, time is logged.</div></div><div class="iris-wh-acts">' +
            '<button type="button" class="btn btn-sm btn-outline-secondary" data-wh="refresh">Refresh</button>' +
            '<button type="button" class="btn btn-sm btn-primary" data-wh="new">+ Add webhook</button></div></div></div>' +
            '<div class="iris-wh-panel">' + (rows ? '<div class="table-responsive"><table class="iris-wh-table"><thead><tr><th>On</th><th>Webhook</th>' +
            '<th>Events</th><th>Sends to</th><th>Last delivery</th><th>Last 24 hours</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>' +
            rows + '</tbody></table></div>' : '<div class="iris-wh-none"><p class="mb-1">No webhooks yet.</p><p class="iris-wh-muted mb-3">Add one to tell ' +
            'Slack, Teams, Jira, n8n or any other service what happens in IRIS.</p></div>') + '</div>', at);
    }

    /* {{ key('NAME') }} alone: a keystore entry in a secret field, stored as written (the server's keystore.ref_name). */
    function isRef(v) {
        var s = String(v == null ? '' : v).trim();
        if (s.length > 110 || s.slice(0, 2) !== '{{' || s.slice(-2) !== '}}') { return false; }
        s = s.slice(2, -2).trim();
        if (s.slice(0, 4) !== 'key(' || s.slice(-1) !== ')') { return false; }
        s = s.slice(4, -1).trim();
        return s.length > 2 && (s[0] === "'" || s[0] === '"') && s[s.length - 1] === s[0] && /^[A-Z0-9_]{1,64}$/.test(s.slice(1, -1));
    }
    var KEY_HINT = 'Or a keystore entry: <code>{{ key(\'NAME\') }}</code> (Settings &rarr; AI &rarr; Keystore).';

    /* ------------------------------------------------------------------ the editor's data */
    function blank() {
        var d = S.vocab.defaults;
        return {name: '', description: '', is_enabled: false, events: [], manual_types: [], manual_label: '', method: d.method, url: '', query: [],
            headers: [], auth_type: 'none', auth_username: '', auth_secret: '', auth_secret_set: false, signing_secret: '', signing_secret_set: false,
            clear_signing_secret: false, body_mode: 'event', body_template: '', content_type: d.content_type, conditions: null, verify_tls: true,
            use_proxy: true, timeout_seconds: d.timeout_seconds, retry_for: d.retry_for};
    }
    function formOf(w) {
        var f = blank();
        Object.keys(f).forEach(function (k) { if (w[k] !== undefined && w[k] !== null) { f[k] = w[k]; } });
        ['query', 'headers'].forEach(function (k) {
            f[k] = (w[k] || []).map(function (p) {
                return {name: p.name, value: p.value || '', secret: !!p.secret, set: !!p.set, readable: p.readable !== false};
            });
        });
        f.events = (w.events || []).slice();
        f.manual_types = (w.manual_types || []).slice();
        return f;
    }
    /* What the API takes. An empty secret keeps the stored one. */
    function bodyOf(f) {
        var pair = function (p) { return {name: p.name, value: p.value, secret: p.secret}; };
        return {name: f.name, description: f.description, is_enabled: f.is_enabled, events: S.vocab.names.filter(function (n) { return f.events.indexOf(n) !== -1; }),
            manual_types: f.manual_types, manual_label: f.manual_label, method: f.method, url: f.url, query: f.query.map(pair),
            headers: f.headers.map(pair), auth_type: f.auth_type, auth_username: f.auth_username, auth_secret: f.auth_secret, signing_secret: f.signing_secret,
            clear_signing_secret: f.clear_signing_secret, body_mode: f.body_mode, body_template: f.body_template, content_type: f.content_type,
            conditions: f.conditions, verify_tls: f.verify_tls, use_proxy: f.use_proxy, timeout_seconds: f.timeout_seconds, retry_for: f.retry_for};
    }
    function dirty() { return S.view === 'edit' && (!!S.condBad || JSON.stringify(bodyOf(S.form)) !== S.saved); }
    function take(w) {                                              // the server's answer becomes the editor's content
        S.w = w;
        S.form = w ? formOf(w) : blank();
        S.saved = JSON.stringify(bodyOf(S.form));
    }

    /* ------------------------------------------------------------------ the editor's markup */
    function field(key, label, control, hint, help) {               // `help` = an icon's markup
        return '<div class="iris-wh-field"><label for="iris-wh-' + key + '">' + esc(label) + '</label>' + (help || '') + control +
            (hint ? '<div class="iris-wh-hint">' + hint + '</div>' : '') + '<div class="iris-wh-err" data-err="' + key + '" role="alert"></div></div>';
    }
    function input(key, value, attrs) {
        return '<input class="form-control form-control-sm" id="iris-wh-' + key + '" data-f="' + key + '" value="' + esc(value) + '" ' + (attrs || 'type="text"') + '>';
    }
    function select(key, options, value) {
        return '<select class="form-control form-control-sm" id="iris-wh-' + key + '" data-f="' + key + '">' + options.map(function (o) {
            return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
        }).join('') + '</select>';
    }
    function check(key, on, label, small) {
        return '<label class="iris-wh-check"><input type="checkbox" data-f="' + key + '"' + (on ? ' checked' : '') + '><span>' + esc(label) +
            (small ? '<small>' + esc(small) + '</small>' : '') + '</span></label>';
    }

    function generalPane() {
        var f = S.form, v = S.vocab;
        return field('name', 'Name', input('name', f.name, 'type="text" maxlength="' + v.limits.name + '" autocomplete="off"'), '') +
            field('description', 'Description', '<textarea class="form-control form-control-sm" id="iris-wh-description" data-f="description" rows="2" maxlength="2000">' +
                esc(f.description) + '</textarea>', 'What it is for and who looks after the receiver.') +
            '<div class="iris-wh-grid2">' +
            field('retry_for', 'If the receiver does not answer, keep trying', select('retry_for', v.retry_policies.map(function (p) { return [p.key, p.label]; }), f.retry_for),
                'A failure is tried again after 1 minute, 5 minutes, 15 minutes, then less often.', IrisHelp.icon('webhooks.retry')) +
            field('timeout_seconds', 'Wait for an answer, in seconds', input('timeout_seconds', f.timeout_seconds, 'type="number" min="' + v.limits.timeout_min +
                '" max="' + v.limits.timeout_max + '"'), v.limits.timeout_min + ' to ' + v.limits.timeout_max + ' seconds.') + '</div>' +
            '<div class="iris-wh-hint">When three deliveries in a row fail, administrators get a notification; another one says when it works again.</div>';
    }
    function eventsPane() {
        var f = S.form;
        return '<div class="iris-wh-top mb-2"><div><span class="iris-wh-lab">Send when this happens' + IrisHelp.icon('webhooks.events') + '</span> <span class="iris-wh-muted iris-wh-small" data-wh="chosen"></span></div>' +
            '<input type="search" class="form-control form-control-sm" style="max-width:240px;" data-wh="event-filter" placeholder="Filter events" aria-label="Filter events" value="' + esc(S.eventFilter) + '"></div>' +
            '<div class="iris-wh-err" data-err="events" role="alert"></div><div data-wh="groups"></div>' +
            '<div class="iris-wh-sect">Only when' + IrisHelp.icon('webhooks.conditions') + '</div><div id="iris-wh-cond"></div><div class="iris-wh-err" data-err="conditions" role="alert"></div>' +
            '<div class="iris-wh-sect">Item menus' + IrisHelp.icon('webhooks.menus') + '</div><div class="iris-wh-hint mb-2">Analysts can send one item to this webhook from its menu, beside the modules.</div>' +
            '<div class="iris-wh-events" style="padding-left:0;">' + S.vocab.manual_types.map(function (t, i) {
                return '<label class="iris-wh-check"><input type="checkbox" data-menu="' + i + '"' + (f.manual_types.indexOf(t.key) !== -1 ? ' checked' : '') + '><span>' + esc(t.label) + '</span></label>';
            }).join('') + '</div><div class="iris-wh-err" data-err="manual_types" role="alert"></div>' +
            field('manual_label', 'Menu text', input('manual_label', f.manual_label, 'type="text" maxlength="' + S.vocab.limits.label + '"'), 'Empty: the name of the webhook.');
    }
    function drawGroups() {
        var f = S.form, needle = S.eventFilter.trim().toLowerCase(), open = {};
        if (S.groupsFiltered) { open = S.groupsOpen; } else {       // what the filter opens closes again with it
            all('[data-wh="groups"] details[open]').forEach(function (d) { open[d.getAttribute('data-g')] = true; });
        }
        S.groupsOpen = open;
        S.groupsFiltered = !!needle;
        draw(q('[data-wh="groups"]'), S.vocab.groups.map(function (g, gi) {
            var chosen = g.events.filter(function (e) { return f.events.indexOf(e.name) !== -1; }).length;
            var shown = g.events.filter(function (e) {
                return !needle || e.label.toLowerCase().indexOf(needle) !== -1 || e.name.indexOf(needle) !== -1 || g.label.toLowerCase().indexOf(needle) !== -1;
            });
            if (!shown.length) { return ''; }
            return '<details class="iris-wh-group" data-g="' + gi + '"' + (needle || open[gi] || (chosen && !S.groupsDrawn) ? ' open' : '') + '><summary>' +
                '<input type="checkbox" data-group="' + gi + '" aria-label="' + esc('All events of ' + g.label) + '"' + (chosen === g.events.length ? ' checked' : '') + '>' +
                esc(g.label) + '<span class="n' + (chosen ? ' some' : '') + '">' + chosen + ' of ' + g.events.length + '</span></summary><div class="iris-wh-events">' +
                shown.map(function (e) {
                    return '<label class="iris-wh-check"><input type="checkbox" data-event="' + S.vocab.names.indexOf(e.name) + '"' +
                        (f.events.indexOf(e.name) !== -1 ? ' checked' : '') + '><span>' + esc(e.label) + '<small>' + esc(e.name) + '</small></span></label>';
                }).join('') + '</div></details>';
        }).join('') || '<div class="iris-wh-muted">No event matches.</div>');
        S.groupsDrawn = true;
        S.vocab.groups.forEach(function (g, gi) {
            var n = g.events.filter(function (e) { return f.events.indexOf(e.name) !== -1; }).length;
            var box = q('[data-group="' + gi + '"]');
            if (box) { box.indeterminate = n > 0 && n < g.events.length; }
        });
        q('[data-wh="chosen"]').textContent = f.events.length ? plural(f.events.length, 'event', 'events') + ' chosen' : 'none chosen';
    }
    function mountConditions() {
        S.condBad = null;
        window.IrisConditionBuilder.mount('#iris-wh-cond', S.form.conditions || {}, {key: 'webhooks', fields: S.vocab.condition_fields,
            placeholder: 'field (e.g. customer.name)', none: 'Without conditions every chosen event is sent.', help: 'webhooks.conditions'});
    }
    function pairRows(key) {
        var header = key === 'headers';
        return S.form[key].map(function (p, i) {
            var stored = p.secret && p.set;
            return '<div class="iris-wh-pair" data-pair="' + key + '" data-i="' + i + '">' +
                '<input type="text" class="form-control form-control-sm" data-p="name" value="' + esc(p.name) + '" placeholder="Name" aria-label="' + (header ? 'Header name' : 'Query name') + '">' +
                '<input type="' + (p.secret && !isRef(p.value) ? 'password' : 'text') + '" class="form-control form-control-sm" data-p="value" value="' + esc(p.value) + '" autocomplete="new-password" placeholder="' +
                (stored ? (p.readable ? 'Stored. Type to replace it' : 'No longer readable. Enter it again') : 'Value') + '" aria-label="' + (header ? 'Header value' : 'Query value') + '">' +
                '<label class="iris-wh-check"><input type="checkbox" data-p="secret"' + (p.secret ? ' checked' : '') + '><span>Secret</span></label>' +
                '<button type="button" class="btn btn-xs btn-outline-danger" data-wh="pair-del" aria-label="' + esc('Remove ' + (p.name || 'this row')) + '">Remove</button></div>';
        }).join('');
    }
    function drawPairs(key) { draw(q('[data-pairs="' + key + '"]'), pairRows(key)); }
    function authFields() {
        var f = S.form, stored = f.auth_secret_set && S.w && S.w.auth_type === f.auth_type;
        var secretAttrs = 'type="' + (isRef(f.auth_secret) ? 'text' : 'password') + '" autocomplete="new-password" placeholder="' + (stored ? 'Stored. Type to replace it' : '') + '"';
        if (f.auth_type === 'none') { return ''; }
        return (f.auth_type === 'basic' ? field('auth_username', 'User name', input('auth_username', f.auth_username, 'type="text" autocomplete="off"')) : '') +
            field('auth_secret', f.auth_type === 'basic' ? 'Password' : 'Token', input('auth_secret', f.auth_secret, secretAttrs), KEY_HINT);
    }
    function drawAuth() { q('[data-wh="auth"]').innerHTML = authFields(); }
    function requestPane() {
        var f = S.form, v = S.vocab;
        return field('preset', 'Start from', '<select class="form-control form-control-sm" id="iris-wh-preset" data-wh="preset"><option value="">Choose a service to fill in the request and the body</option>' +
            v.presets.map(function (p, i) { return '<option value="' + i + '">' + esc(p.label) + '</option>'; }).join('') + '</select>', '<span data-wh="preset-help"></span>') +
            '<div style="display:grid;grid-template-columns:110px minmax(0,1fr);gap:0 10px;">' +
            field('method', 'Method', select('method', v.methods.map(function (m) { return [m, m]; }), f.method)) +
            field('url', 'Address', input('url', f.url, 'type="text" inputmode="url" autocomplete="off" spellcheck="false" maxlength="' + v.limits.url + '" placeholder="https://"'),
                'The path can hold values of the event, such as <code>{{ data.soc_id }}</code>; the host cannot.', IrisHelp.icon('webhooks.url')) + '</div>' +
            '<div class="iris-wh-field"><span class="iris-wh-lab">Query values</span><div data-pairs="query">' + pairRows('query') + '</div>' +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="pair-add" data-key="query">+ Query value</button><div class="iris-wh-err" data-err="query" role="alert"></div></div>' +
            '<div class="iris-wh-field"><span class="iris-wh-lab">Headers' + IrisHelp.icon('webhooks.secrets') + '</span><div data-pairs="headers">' + pairRows('headers') + '</div>' +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="pair-add" data-key="headers">+ Header</button><div class="iris-wh-err" data-err="headers" role="alert"></div></div>' +
            '<div class="iris-wh-sect">Sign-in</div>' + field('auth_type', 'How IRIS signs in', select('auth_type', AUTH, f.auth_type)) + '<div class="iris-wh-grid2" data-wh="auth">' + authFields() + '</div>' +
            field('signing_secret', 'Signing secret', input('signing_secret', f.signing_secret, 'type="' + (isRef(f.signing_secret) ? 'text' : 'password') + '" autocomplete="new-password" placeholder="' +
                (f.signing_secret_set ? 'Stored. Type to replace it' : 'None') + '"'), 'With it, every request carries a signature the receiver can check. ' + KEY_HINT, IrisHelp.icon('webhooks.signature')) +
            (f.signing_secret_set ? check('clear_signing_secret', f.clear_signing_secret, 'Remove the stored signing secret') : '') +
            '<div class="iris-wh-sect">Connection</div>' +
            check('verify_tls', f.verify_tls, 'Check the certificate of the receiver', 'Switch off only for a receiver of your own with a self-signed certificate.') +
            check('use_proxy', f.use_proxy, 'Use the proxy of the server settings', 'Only matters when a proxy is set there.');
    }
    function bodyPane() {
        var f = S.form, v = S.vocab, bodyless = v.bodyless_methods.indexOf(f.method) !== -1;
        return '<div class="iris-wh-err" data-err="body_mode" role="alert"></div>' +
            (bodyless ? '<div class="iris-wh-hint mb-2">' + esc(f.method) + ' requests carry no body.</div>' : '') +
            BODY.map(function (b) {
                return '<label class="iris-wh-check"><input type="radio" name="iris-wh-body-mode" data-f="body_mode" value="' + b[0] + '"' + (f.body_mode === b[0] ? ' checked' : '') +
                    '><span>' + esc(b[1]) + '<small>' + esc(b[2]) + '</small></span></label>';
            }).join('') +
            '<div data-wh="template"' + (f.body_mode === 'template' ? '' : ' hidden') + '>' +
            field('body_template', 'Template', '<textarea class="form-control iris-wh-template" id="iris-wh-body_template" data-f="body_template" spellcheck="false" maxlength="' + v.limits.template + '">' +
                esc(f.body_template) + '</textarea>', 'JSON is checked before it is sent, and no value can break it.', IrisHelp.icon('webhooks.template')) +
            '<div class="iris-wh-field"><span class="iris-wh-lab">Put in a value</span><div class="iris-wh-vars">' + v.variables.map(function (x, i) {
                return '<button type="button" data-wh="var" data-i="' + i + '" title="' + esc(x.about) + '">' + esc(x.name) + '</button>';
            }).join('') + '</div><div class="iris-wh-hint">Every field of the object is there too, as <code>data.</code> and its name: see <i>All values of this event</i> under the preview.</div></div>' +
            field('content_type', 'Content type', input('content_type', f.content_type, 'type="text" spellcheck="false"')) + '</div>';
    }
    function drawEditor() {
        var f = S.form, w = S.w;
        S.groupsDrawn = S.groupsFiltered = false;
        S.el.innerHTML = '<div class="card mb-0"><div class="card-body"><div class="iris-wh-top"><div><button type="button" class="btn btn-link btn-sm p-0 mb-1" data-wh="back">&lsaquo; All webhooks</button>' +
            '<div class="iris-wh-title"><input type="checkbox" role="switch" class="iris-wh-switch" data-f="is_enabled" aria-label="On or off"' + (f.is_enabled ? ' checked' : '') + '>' +
            '<h1 data-wh="title"></h1><span data-wh="chips"></span><span class="iris-wh-chip wait" data-wh="dirty" hidden>Unsaved changes</span></div></div>' +
            '<div class="iris-wh-acts"><button type="button" class="btn btn-sm btn-outline-secondary" data-wh="test"></button>' +
            (w ? '<button type="button" class="btn btn-sm btn-outline-danger" data-wh="delete">Delete</button>' : '') +
            '<button type="button" class="btn btn-sm btn-primary" data-wh="save">Save</button></div></div>' +
            '<div class="iris-wh-err" data-wh="error" role="alert"></div>' + (w && w.legacy && w.legacy.notes.length ?
                '<details class="iris-wh-legacy"><summary>Copied from the IrisWebHooks module: what is different</summary>' + notesMarkup(w.legacy.notes) + '</details>' : '') +
            '</div></div>' +
            '<div class="iris-wh-tabs" role="tablist" aria-label="Webhook">' + TABS.map(function (t) {
                return '<button type="button" role="tab" id="iris-wh-tab-' + t[0] + '" aria-controls="iris-wh-pane-' + t[0] + '" data-tab="' + t[0] + '"' + (t[0] === 'deliveries' && !w ? ' hidden' : '') + '>' + t[1] + '</button>';
            }).join('') + '</div><div class="iris-wh-cols" data-wh="cols"><div class="iris-wh-panel">' + TABS.map(function (t) {
                return '<div class="iris-wh-pane" role="tabpanel" id="iris-wh-pane-' + t[0] + '" aria-labelledby="iris-wh-tab-' + t[0] + '" hidden></div>';
            }).join('') + '</div><aside class="iris-wh-panel iris-wh-side" aria-label="Preview"><div data-wh="result"></div>' +
            '<div class="iris-wh-top mb-2"><h2>Preview' + IrisHelp.icon('webhooks.preview') + '</h2></div><div data-wh="preview-event"></div><div data-wh="preview" aria-live="polite"></div></aside></div>';
        q('#iris-wh-pane-general').innerHTML = generalPane();
        q('#iris-wh-pane-events').innerHTML = eventsPane();
        q('#iris-wh-pane-request').innerHTML = requestPane();
        q('#iris-wh-pane-body').innerHTML = bodyPane();
        drawGroups();
        mountConditions();
        drawHead();
        drawPreviewEvents();
        drawResult();
        showTab(S.tab);
    }
    function drawHead() {
        var f = S.form, w = S.w, unsaved = dirty();
        q('[data-wh="title"]').textContent = f.name || (w ? w.name : 'New webhook');
        q('[data-wh="chips"]').innerHTML = w ? stateChips(w) : '';
        q('[data-wh="dirty"]').hidden = !unsaved;
        q('[data-wh="save"]').disabled = S.busy || !unsaved;
        var t = q('[data-wh="test"]');
        t.disabled = S.busy;
        t.textContent = unsaved ? 'Save and send test' : 'Send test';
    }
    function showTab(name) {
        S.tab = pick(TABS, name);
        if (S.tab === 'deliveries' && !S.w) { S.tab = 'general'; }
        TABS.forEach(function (t) {
            var on = t[0] === S.tab, b = q('#iris-wh-tab-' + t[0]);
            b.setAttribute('aria-selected', String(on));
            b.tabIndex = on ? 0 : -1;
            q('#iris-wh-pane-' + t[0]).hidden = !on;
        });
        q('[data-wh="cols"]').classList.toggle('wide', S.tab === 'deliveries');
        setAddress();
        stopLog();
        if (S.tab === 'deliveries') { loadLog(); } else { askPreview(0); }
    }
    function openEditor(w, tab) {
        S.view = 'edit';
        S.tab = tab || 'general';
        S.eventFilter = '';
        S.result = null;
        S.preview.event = '';
        S.log.status = '';
        S.log.open = null;
        S.log.rows = [];
        take(w);
        drawEditor();
    }
    function openById(i, tab) {
        return api('GET', '/' + i).then(function (res) {
            if (!res.ok) { toast(false, errText(res)); return toList(); }
            openEditor(res.j, tab);
        });
    }
    function toList() {
        S.view = 'list';
        S.w = S.form = null;
        stopLog();
        setAddress();
        return loadList();
    }
    function leave() {                                             // true when nothing is lost by leaving the editor
        if (!dirty()) { return Promise.resolve(true); }
        return confirmBox('Leave without saving?', 'The changes to this webhook are not saved.', 'Leave', true);
    }

    /* ------------------------------------------------------------------ errors and saving */
    function clearErrors() {
        all('[data-err]').forEach(function (e) { e.textContent = ''; });
        all('[data-tab]').forEach(function (b) { b.classList.remove('has-error'); });
        q('[data-wh="error"]').textContent = '';
    }
    function showError(text, key) {
        var place = key ? q('[data-err="' + key + '"]') : null;
        (place || q('[data-wh="error"]')).textContent = text;
        if (!place) { return; }
        showTab(FIELD_TAB[key]);
        q('#iris-wh-tab-' + FIELD_TAB[key]).classList.add('has-error');
        var f = q('[data-f="' + key + '"]');
        if (f) { f.focus(); }
    }
    /* Read when they change, never later: on another tab the builder is hidden, and then it reads its simple rows even
     * when the conditions were written as JSON. */
    function conditionsChanged() {
        var r = window.IrisConditionBuilder.read('#iris-wh-cond'), tree = r.tree;
        S.condBad = r.error || null;
        if (!S.condBad) { S.form.conditions = tree && typeof tree === 'object' && !Object.keys(tree).length ? null : tree; }
        changed();
        if (S.condBad) { q('[data-err="conditions"]').textContent = S.condBad; }
    }
    function save() {                                              // resolves to true when the webhook is stored
        clearErrors();
        if (S.condBad) { showError(S.condBad, 'conditions'); return Promise.resolve(false); }
        S.busy = true;
        drawHead();
        var isNew = !S.w;
        return api(isNew ? 'POST' : 'PUT', isNew ? '' : '/' + num(S.w.id), bodyOf(S.form)).then(function (res) {
            S.busy = false;
            if (S.view !== 'edit') { return false; }
            if (!res.ok) { drawHead(); showError(errText(res), errField(res)); return false; }
            var tab = S.tab, top = window.scrollY;
            take(res.j);
            S.tab = tab;
            drawEditor();
            window.scrollTo(0, top);
            toast(true, isNew ? 'Webhook created' : 'Webhook saved');
            return true;
        });
    }
    function changed() {
        clearErrors();                                             // they were about what stood there before
        drawHead();
        askPreview(500);
    }

    /* ------------------------------------------------------------------ preview and test */
    function drawPreviewEvents() {
        var f = S.form, p = S.preview, opt = function (value, label) {
            return '<option value="' + esc(value) + '"' + (value === p.event ? ' selected' : '') + '>' + esc(label) + '</option>';
        };
        var chosen = f.events.map(function (n) { return opt(n, eventLabel(n)); }).join('') + S.vocab.manual_types.filter(function (t) {
            return f.manual_types.indexOf(t.key) !== -1;
        }).map(function (t) { return opt('manual.' + t.key, 'Item menu: ' + t.label); }).join('');
        q('[data-wh="preview-event"]').innerHTML = '<label class="iris-wh-muted iris-wh-small" for="iris-wh-pe">For the event</label>' +
            '<select class="form-control form-control-sm mb-2" id="iris-wh-pe" data-wh="pe">' + opt('', f.events.length || f.manual_types.length ? 'The first chosen one' : 'Case updated (nothing chosen yet)') +
            (chosen ? '<optgroup label="Chosen">' + chosen + '</optgroup>' : '') + S.vocab.groups.map(function (g) {
                var rest = g.events.filter(function (e) { return f.events.indexOf(e.name) === -1; });
                return rest.length ? '<optgroup label="' + esc(g.label) + '">' + rest.map(function (e) { return opt(e.name, e.label); }).join('') + '</optgroup>' : '';
            }).join('') + '</select>';
    }
    function askPreview(wait) {
        clearTimeout(S.preview.timer);
        S.preview.timer = setTimeout(loadPreview, wait);
    }
    function loadPreview() {
        if (S.view !== 'edit') { return; }
        var p = S.preview, mine = ++p.seq, body = bodyOf(S.form);
        p.noUrl = !body.url.trim();
        if (p.noUrl) { body.url = EXAMPLE_URL; }
        api('POST', '/preview', {webhook: body, id: S.w ? num(S.w.id) : null, event: p.event || null}).then(function (res) {
            if (mine !== p.seq || S.view !== 'edit') { return; }
            p.data = res.ok ? res.j : null;
            p.error = res.ok ? null : errText(res);
            drawPreview();
        });
    }
    function requestMarkup(r) {
        if (!r) { return ''; }
        return '<div class="iris-wh-line iris-wh-mono"><b>' + esc(r.method) + '</b>' + esc(r.url) + '</div><table class="iris-wh-kv iris-wh-mono"><tbody>' +
            Object.keys(r.headers || {}).map(function (k) { return '<tr><td>' + esc(k) + '</td><td>' + esc(r.headers[k]) + '</td></tr>'; }).join('') + '</tbody></table>' +
            (r.body === null || r.body === undefined ? '<div class="iris-wh-muted iris-wh-small">No body.</div>' : '<pre class="iris-wh-pre" tabindex="0">' + esc(pretty(r.body)) + '</pre>' +
                (r.body_cut ? '<div class="iris-wh-muted iris-wh-small">Cut here; ' + esc(r.body_bytes) + ' bytes are sent.</div>' : ''));
    }
    function drawPreview() {
        var p = S.preview, d = p.data, box = q('[data-wh="preview"]'), was = q('details', box), open = was && was.open;
        if (!d) { box.innerHTML = '<div class="iris-wh-err">' + esc(p.error) + '</div>'; return; }
        box.innerHTML = '<div class="iris-wh-muted iris-wh-small mb-2">' + (d.source === 'recent' ? 'Made from the newest object of this kind.' : 'Made from an invented example: there is no such object here yet.') +
            (p.noUrl ? ' No address yet, so an example one is shown.' : '') + '</div>' +
            (d.conditions_hold === null ? '' : '<div class="mb-2"><span class="iris-wh-chip ' + (d.conditions_hold ? 'ok">The conditions hold: it would be sent' : 'wait">The conditions do not hold: it would not be sent') + '</span></div>') +
            (d.error ? '<div class="iris-wh-err mb-2">' + esc(d.error) + '</div>' : requestMarkup(d.request)) +
            '<details' + (open ? ' open' : '') + '><summary>All values of this event</summary><pre class="iris-wh-pre" tabindex="0">' + esc(JSON.stringify(d.payload, null, 2)) + '</pre></details>';
    }
    function drawResult() {
        var box = q('[data-wh="result"]'), d = S.result;
        if (!d) { box.innerHTML = ''; return; }
        var ok = d.status === 'delivered';
        box.innerHTML = '<div class="iris-wh-result ' + (ok ? 'ok' : 'bad') + '" role="status"><div class="iris-wh-top"><b>' + (ok ? 'The test arrived' : 'The test failed') + '</b>' +
            '<button type="button" class="btn btn-link btn-sm p-0" data-wh="result-close">Close</button></div><div class="iris-wh-small">' +
            esc((d.response_status ? 'The receiver answered ' + d.response_status : '') + (d.duration_ms !== null && d.duration_ms !== undefined ? (d.response_status ? ' after ' : 'After ') + d.duration_ms + ' ms' : '')) +
            '</div>' + (d.error ? '<div class="iris-wh-err">' + esc(d.error) + '</div>' : '') +
            (d.response && d.response.body ? '<pre class="iris-wh-pre mt-2" style="max-height:160px;" tabindex="0">' + esc(pretty(d.response.body)) + '</pre>' : '') +
            '<details><summary>What was sent</summary>' + requestMarkup(d.request) + '</details></div>';
    }
    function sendTest() {
        (dirty() || !S.w ? save() : Promise.resolve(true)).then(function (ok) {
            if (!ok) { return; }
            S.busy = true;
            S.result = null;
            drawResult();
            drawHead();
            q('[data-wh="test"]').textContent = 'Sending…';
            var id = num(S.w.id);
            return api('POST', '/' + id + '/test', {event: S.preview.event || null}).then(function (res) {
                S.busy = false;
                if (S.view !== 'edit' || !S.w || num(S.w.id) !== id) { return; }
                drawHead();
                if (!res.ok) { showError(errText(res)); return; }
                S.result = res.j;
                if (S.tab === 'deliveries') {
                    toast(res.j.status === 'delivered', res.j.status === 'delivered' ? 'The test arrived' : res.j.error);
                    S.log.open = num(res.j.id);
                    S.log.detail = res.j;
                    loadLog();
                }
                drawResult();
            });
        });
    }

    /* ------------------------------------------------------------------ the log */
    function stopLog() { clearTimeout(S.log.timer); S.log.seq++; }
    function loadLog(more) {
        var L = S.log, id = num(S.w.id), last = L.rows.length ? L.rows[L.rows.length - 1].id : null;
        clearTimeout(L.timer);
        var mine = ++L.seq, keep = more ? L.rows.length : Math.max(L.rows.length, 50);
        return api('GET', '/' + id + '/deliveries?limit=' + (more ? 50 : Math.min(keep, 100)) + (L.status ? '&status=' + encodeURIComponent(L.status) : '') +
            (more && last ? '&before=' + num(last) : '')).then(function (res) {
            if (mine !== L.seq || S.view !== 'edit' || S.tab !== 'deliveries') { return; }
            L.error = res.ok ? null : errText(res);
            if (res.ok) {
                L.rows = more ? L.rows.concat(res.j.deliveries) : res.j.deliveries;
                L.more = res.j.more;
                L.webhook = res.j.webhook;
            }
            drawLog();
            // while something is on its way the figures change by themselves
            var open = L.rows.filter(function (d) { return num(d.id) === L.open; })[0], d = L.detail;
            if (open && d && d.id === open.id && (d.attempts !== open.attempts || d.status !== open.status)) { loadDetail(L.open); }
            if (res.ok && L.webhook.waiting && L.rows.length <= 100) { L.timer = setTimeout(function () { loadLog(); }, 5000); }
        });
    }
    function detailMarkup(d) {
        if (!d) { return '<div class="iris-wh-muted">Loading&hellip;</div>'; }
        var r = d.response;
        return '<div class="iris-wh-two"><div><h3>Sent</h3>' + (d.request ? requestMarkup(d.request) : '<div class="iris-wh-muted iris-wh-small">Nothing was sent yet.</div>') + '</div>' +
            '<div><h3>Reply</h3>' + (r ? '<div class="iris-wh-line iris-wh-mono mb-2">HTTP ' + esc(d.response_status) + '</div>' + (r.body ? '<pre class="iris-wh-pre" tabindex="0">' + esc(pretty(r.body)) + '</pre>' +
                (r.body_cut ? '<div class="iris-wh-muted iris-wh-small">Only the beginning is kept.</div>' : '') : '<div class="iris-wh-muted iris-wh-small">An empty reply.</div>') :
                '<div class="iris-wh-muted iris-wh-small">No reply.</div>') + '<h3 class="mt-3">Tries</h3>' +
            (d.attempt_log.length ? '<table class="iris-wh-kv"><tbody>' + d.attempt_log.map(function (a) {
                return '<tr><td>' + esc(when(a.at)) + '</td><td>' + esc((a.status ? 'HTTP ' + a.status : 'No answer') + ', ' + a.duration_ms + ' ms' + (a.error ? '. ' + a.error : '')) + '</td></tr>';
            }).join('') + '</tbody></table>' : '<div class="iris-wh-muted iris-wh-small">None yet.</div>') +
            (d.next_attempt_at ? '<div class="iris-wh-small">Next try: ' + esc(when(d.next_attempt_at)) + '</div>' : '') + '</div></div>' +
            '<div class="iris-wh-acts mt-2">' + (d.can_resend ? '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="resend">Send again</button>' : '') +
            '<span class="iris-wh-muted iris-wh-mono">' + esc(d.uuid) + '</span></div>';
    }
    function drawLog() {
        var L = S.log, w = L.webhook || {}, pane = q('#iris-wh-pane-deliveries'), cols = 6, note = '';
        if (w.hold_until) {
            note = '<div class="iris-wh-note">The receiver does not answer, so everything waits. Next try: ' + esc(when(w.hold_until)) + '.</div>';
        }
        var rows = L.rows.map(function (d) {
            var i = num(d.id), open = L.open === i;
            return '<tr class="iris-wh-row" data-d="' + i + '"><td class="text-nowrap">' + esc(when(d.created_at)) + '</td><td><button type="button" class="iris-wh-name" data-wh="open" aria-expanded="' + open + '">' +
                esc(d.event_label) + '</button>' + (KINDS.hasOwnProperty(d.kind) ? ' <span class="iris-wh-chip">' + KINDS[d.kind] + '</span>' : '') + '</td><td>' + esc(d.title) + '</td><td>' + chip(d.status) + '</td>' +
                '<td class="text-nowrap">' + esc(d.attempts) + '</td><td>' + (d.response_status ? 'HTTP ' + esc(d.response_status) : '') + (d.error ? '<div class="iris-wh-muted iris-wh-small">' + esc(d.error) + '</div>' : '') + '</td></tr>' +
                (open ? '<tr class="iris-wh-detail" data-d="' + i + '"><td colspan="' + cols + '">' + detailMarkup(L.detail && num(L.detail.id) === i ? L.detail : null) + '</td></tr>' : '');
        }).join('');
        var html = note + '<div class="iris-wh-filters px-0 pt-0">' + FILTERS.map(function (f, i) {
            return '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="filter" data-i="' + i + '" aria-pressed="' + (f[0] === L.status) + '">' + f[1] + '</button>';
        }).join('') + IrisHelp.icon('webhooks.deliveries') + '<span class="ms-auto iris-wh-acts">' + (w.waiting && w.is_enabled ? '<span class="iris-wh-muted iris-wh-small">' + esc(w.waiting) + ' waiting</span>' +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="retry">Try now</button>' : '') +
            '<button type="button" class="btn btn-xs btn-outline-secondary" data-wh="log-refresh">Refresh</button></span></div>' +
            (L.error ? '<div class="iris-wh-err">' + esc(L.error) + '</div>' : '') +
            (rows ? '<div class="table-responsive"><table class="iris-wh-table"><thead><tr><th>When</th><th>Event</th><th>About</th><th>Status</th><th>Tries</th><th>Reply</th></tr></thead><tbody>' + rows + '</tbody></table></div>' :
                '<div class="iris-wh-none iris-wh-muted">' + (L.status ? 'No such delivery.' : 'Nothing was sent yet.') + '</div>') +
            (L.more ? '<div class="p-2 text-center"><button type="button" class="btn btn-sm btn-outline-secondary" data-wh="more">Show older ones</button></div>' : '') +
            '<div class="iris-wh-hint">Kept for ' + esc(S.vocab.limits.keep_days) + ' days. Times are UTC.</div>';
        if (html === L.html && pane.firstChild) { return; }         // nothing new: a text someone is selecting stays selected
        L.html = html;
        draw(pane, html);
    }
    function openDelivery(i) {
        var L = S.log;
        if (L.open === i) { L.open = null; drawLog(); return; }
        L.open = i;
        L.detail = null;
        drawLog();
        loadDetail(i);
    }
    function loadDetail(i) {
        return api('GET', '/deliveries/' + i).then(function (res) {
            if (S.log.open !== i || S.view !== 'edit' || S.tab !== 'deliveries') { return; }
            if (!res.ok) { toast(false, errText(res)); S.log.open = null; } else { S.log.detail = res.j; }
            drawLog();
        });
    }

    /* ------------------------------------------------------------------ actions */
    function remove(i, name) {
        return confirmBox('Delete "' + name + '"?', 'Its log of deliveries is deleted too, and what still waits is not sent.', 'Delete', true).then(function (yes) {
            if (!yes) { return; }
            return api('DELETE', '/' + i).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                toast(true, 'Webhook deleted');
                return toList();
            });
        });
    }
    function applyPreset(p) {
        var f = S.form, go = function () {
            f.method = p.method;
            f.auth_type = pick(AUTH, p.auth_type);
            f.body_mode = 'template';
            f.body_template = p.body_template;
            f.content_type = p.content_type;
            if (!f.events.length && p.events) { f.events = p.events.slice(); }
            q('#iris-wh-pane-events').innerHTML = eventsPane();
            S.groupsDrawn = false;
            drawGroups();
            mountConditions();
            q('#iris-wh-pane-request').innerHTML = requestPane();
            q('#iris-wh-pane-body').innerHTML = bodyPane();
            q('#iris-wh-url').placeholder = p.url_example;
            q('#iris-wh-preset').value = String(S.vocab.presets.indexOf(p));
            q('[data-wh="preset-help"]').textContent = p.help + ' Address: ' + p.url_example;
            drawPreviewEvents();
            changed();
        };
        var own = f.body_template.trim() && !S.vocab.presets.some(function (x) { return x.body_template === f.body_template; });
        if (!own) { return go(); }
        confirmBox('Replace the template?', 'The template you wrote is replaced by the one for ' + p.label + '.', 'Replace').then(function (yes) {
            if (yes) { go(); } else { q('#iris-wh-preset').value = ''; }
        });
    }
    function insertVariable(name) {
        var t = q('#iris-wh-body_template'), text = '{{ ' + name + ' }}', at = t.selectionStart, end = t.selectionEnd;
        t.value = t.value.slice(0, at) + text + t.value.slice(end);
        t.focus();
        t.selectionStart = t.selectionEnd = at + text.length;
        S.form.body_template = t.value;
        changed();
    }

    function onClick(e) {
        var tab = e.target.closest('button[data-tab]');
        if (tab) { showTab(tab.getAttribute('data-tab')); return; }
        var b = e.target.closest('button[data-wh]');
        if (!b) { return; }
        var what = b.getAttribute('data-wh'), tr = b.closest('tr[data-id]'), w = tr ? S.rows.filter(function (r) { return num(r.id) === num(tr.getAttribute('data-id')); })[0] : null;
        var d = b.closest('tr[data-d]'), di = d ? num(d.getAttribute('data-d')) : null, pair = b.closest('[data-pair]'), i = num(b.getAttribute('data-i'));
        if (what === 'refresh') { loadList(); }
        else if (what === 'new') { openEditor(null); q('#iris-wh-name').focus(); }
        else if (what === 'edit' && w) { openById(num(w.id)); }
        else if (what === 'duplicate' && w) {
            api('POST', '/' + num(w.id) + '/duplicate').then(function (res) {
                toast(res.ok, res.ok ? 'Copied as "' + res.j.name + '", switched off' : errText(res));
                loadList();
            });
        }
        else if (what === 'delete') { var x = w || S.w; if (x) { remove(num(x.id), x.name); } }
        else if (what === 'instance') {
            api('PUT', '/settings', {instance_url: q('#iris-wh-instance').value}).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); return; }
                S.instance = res.j.instance_url;
                toast(true, 'Saved. It is also in Server settings, General.');
                drawList();
            });
        }
        else if (what === 'import') { runImport(b); }
        else if (what === 'switch-over') { switchOver(); }
        else if (what === 'imported-close') { S.imported = null; drawList(); }
        else if (what === 'open-copy' && i !== null) { openById(i); }
        else if (what === 'back') { leave().then(function (yes) { if (yes) { toList(); } }); }
        else if (what === 'save') { save(); }
        else if (what === 'test') { sendTest(); }
        else if (what === 'result-close') { S.result = null; drawResult(); }
        else if (what === 'pair-add') {
            var key = b.getAttribute('data-key') === 'headers' ? 'headers' : 'query';
            S.form[key].push({name: '', value: '', secret: false, set: false, readable: true});
            drawPairs(key);
            all('[data-pair="' + key + '"] [data-p="name"]').pop().focus();
            changed();
        }
        else if (what === 'pair-del' && pair) {
            var k = pair.getAttribute('data-pair') === 'headers' ? 'headers' : 'query';
            S.form[k].splice(num(pair.getAttribute('data-i')), 1);
            drawPairs(k);
            changed();
        }
        else if (what === 'var' && S.vocab.variables[i]) { insertVariable(S.vocab.variables[i].name); }
        else if (what === 'open' && di !== null) { openDelivery(di); }
        else if (what === 'filter' && FILTERS[i]) { S.log.status = FILTERS[i][0]; S.log.rows = []; S.log.open = null; loadLog(); }
        else if (what === 'log-refresh') { loadLog(); if (S.log.open) { loadDetail(S.log.open); } }
        else if (what === 'more') { loadLog(true); }
        else if (what === 'retry') {
            api('POST', '/' + num(S.w.id) + '/retry').then(function (res) {
                toast(res.ok, res.ok ? 'What waits is sent now' : errText(res));
                setTimeout(function () { if (S.view === 'edit' && S.tab === 'deliveries') { loadLog(); } }, 1500);
            });
        }
        else if (what === 'resend' && di !== null) {
            api('POST', '/deliveries/' + di + '/resend').then(function (res) {
                toast(res.ok, res.ok ? 'On its way again' : errText(res));
                if (res.ok) { S.log.open = null; S.log.status = ''; loadLog(); }
            });
        }
    }

    function onInput(e) {
        var t = e.target, f = S.form;
        if (S.view !== 'edit') { return; }
        if (t.getAttribute('data-wh') === 'event-filter') { S.eventFilter = t.value; drawGroups(); return; }
        if (t.closest('#iris-wh-cond')) { conditionsChanged(); return; }
        var key = t.getAttribute('data-f'), pair = t.closest('[data-pair]');
        if (pair && t.getAttribute('data-p') && t.type !== 'checkbox') {
            var p = f[pair.getAttribute('data-pair') === 'headers' ? 'headers' : 'query'][num(pair.getAttribute('data-i'))];
            p[t.getAttribute('data-p') === 'name' ? 'name' : 'value'] = t.value;
            changed();
        } else if (key && FIELD_TAB.hasOwnProperty(key) && t.type !== 'checkbox' && t.type !== 'radio') {
            f[key] = key === 'timeout_seconds' ? (num(t.value) === null ? t.value : num(t.value)) : t.value;
            if (key === 'auth_type') { f.auth_secret = ''; drawAuth(); }
            if (key === 'method') { q('#iris-wh-pane-body').innerHTML = bodyPane(); }
            changed();
        }
    }

    function onChange(e) {
        var t = e.target, f = S.form;
        if (S.view === 'list') {
            if (t.getAttribute('data-wh') !== 'switch') { return; }
            var i = num(t.closest('tr[data-id]').getAttribute('data-id')), on = t.checked, at = mark(t);
            t.disabled = true;
            api('PUT', '/' + i + '/switch', {is_enabled: on}).then(function (res) {
                if (!res.ok) { toast(false, errText(res)); }
                loadList(at);
            });
            return;
        }
        var what = t.getAttribute('data-wh'), key = t.getAttribute('data-f'), pair = t.closest('[data-pair]');
        if (what === 'pe') { S.preview.event = S.vocab.names.indexOf(t.value) !== -1 ? S.vocab.names[S.vocab.names.indexOf(t.value)] : (S.vocab.menus.indexOf(t.value) !== -1 ? S.vocab.menus[S.vocab.menus.indexOf(t.value)] : ''); askPreview(0); return; }
        if (what === 'preset') { var chosen = S.vocab.presets[num(t.value)]; if (chosen) { applyPreset(chosen); } return; }
        if (t.closest('#iris-wh-cond')) { conditionsChanged(); return; }
        if (t.hasAttribute('data-event') || t.hasAttribute('data-group')) {
            var group = t.hasAttribute('data-group') ? S.vocab.groups[num(t.getAttribute('data-group'))] : null;
            var names = group ? group.events.map(function (x) { return x.name; }) : [S.vocab.names[num(t.getAttribute('data-event'))]];
            f.events = f.events.filter(function (n) { return names.indexOf(n) === -1; }).concat(t.checked ? names : []);
            drawGroups();
            drawPreviewEvents();
            changed();
        } else if (t.hasAttribute('data-menu')) {
            var type = S.vocab.manual_types[num(t.getAttribute('data-menu'))].key;
            f.manual_types = S.vocab.manual_types.map(function (m) { return m.key; }).filter(function (m) {
                return m === type ? t.checked : f.manual_types.indexOf(m) !== -1;
            });
            drawPreviewEvents();
            changed();
        } else if (pair && t.getAttribute('data-p') === 'secret') {
            var k = pair.getAttribute('data-pair') === 'headers' ? 'headers' : 'query', p = f[k][num(pair.getAttribute('data-i'))];
            p.secret = t.checked;
            p.set = p.set && t.checked;                             // a stored secret cannot become a readable value
            drawPairs(k);
            changed();
        } else if (key && t.type === 'checkbox' && typeof f[key] === 'boolean') {
            f[key] = t.checked;
            changed();
        } else if (key === 'body_mode' && t.type === 'radio') {
            f.body_mode = pick(BODY, t.value);
            q('[data-wh="template"]').hidden = f.body_mode !== 'template';
            changed();
        }
    }

    function onKey(e) {                                            // the arrows move between the tabs
        var b = e.target.closest('button[data-tab]');
        if (!b || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) { return; }
        var tabs = all('button[data-tab]').filter(function (x) { return !x.hidden; });
        var next = tabs[(tabs.indexOf(b) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        e.preventDefault();
        showTab(next.getAttribute('data-tab'));
        next.focus();
    }

    function mount(el) {
        S.el = el;
        el.addEventListener('click', onClick);
        el.addEventListener('input', onInput);
        el.addEventListener('change', onChange);
        el.addEventListener('keydown', onKey);
        // the condition builder adds and removes its rows through handlers of its own on the document
        document.addEventListener('click', function (e) {
            if (S.view !== 'edit' || !e.target.closest('.icb-leaf-del, .icb-leaf-add')) { return; }
            setTimeout(function () { if (S.view === 'edit') { conditionsChanged(); } }, 0);
        }, true);
        window.addEventListener('beforeunload', function (e) { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
        return api('GET', '/vocab').then(function (res) {
            if (!res.ok) { el.innerHTML = '<div class="iris-wh-panel iris-wh-none text-danger">' + esc(errText(res)) + '</div>'; return; }
            var v = S.vocab = res.j;
            v.byName = {};
            v.names = [];
            v.groups.forEach(function (g) { g.events.forEach(function (x) { v.byName[x.name] = x; v.names.push(x.name); }); });
            v.menus = v.manual_types.map(function (t) { return 'manual.' + t.key; });
            var p = new URLSearchParams(location.search), want = p.get('webhook'), i = num(want);
            if (want === 'new') { openEditor(null, pick(TABS, p.get('tab'))); return; }
            if (i !== null) { return openById(i, pick(TABS, p.get('tab'))); }
            return loadList();
        });
    }

    window.IrisWebhooks = {mount: mount};
})();
