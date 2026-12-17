/* IrisSuggestions - what AI workflows suggest and ask, for analysts (iris-ng, 2026-12-16).
 *
 *   IrisSuggestions.open({entity_type, entity_id, name, focus, onChange})   the panel (a drawer) of a case or alert
 *   IrisSuggestions.watch(entity_type, entity_id, cb, {anchor, initial})     cb({open, actions, questions, active})
 *                                       now (or `initial`), then every minute while `anchor` is in the page
 *   IrisSuggestions.preview(entity_type, entity_id, limit)                  Promise of the newest open rows, or null
 *   IrisSuggestions.inbox(root)                                             the /suggestions page
 *   IrisSuggestions.card(row, opts)                                         one suggestion or question as an element
 *
 * Every text the server sends is drawn as text (textContent), never as markup; ids are re-derived as numbers before
 * they reach a URL. Writes carry the page's CSRF token in the JSON body. Times are the stored UTC digits.
 */
(function () {
    'use strict';

    var API = '/api/v2/ai-suggestions';
    var RUN_API = '/api/v2/ai-workflows';
    var POLL_MS = 60000, FAST_MS = 5000, FAST_FOR_MS = 120000, PAGE = 20;
    var SEVERITIES = {info: 'Info', low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical'};
    var STATUSES = {open: 'Open', accepted: 'Accepted', failed: 'Failed', dismissed: 'Dismissed', expired: 'Expired', test: 'Test'};
    var RESULTS = {done: 'Done', failed: 'Failed', not_run: 'Not run'};
    var REFS = {case: 'Case', alert: 'Alert', asset: 'Asset', ioc: 'IOC', war_room: 'War room'};
    var REF_KINDS = {case: true, asset: true, war_room: true};
    var USER_WORDS = {owner: 'the owner', accepter: 'whoever accepts'};

    function el(tag, props, kids) {
        var n = document.createElement(tag);
        Object.keys(props || {}).forEach(function (k) {
            var v = props[k];
            if (v === null || v === undefined || v === false) { return; }
            if (k === 'cls') { n.className = v; }
            else if (k === 'text') { n.textContent = v; }
            else if (k === 'on') { Object.keys(v).forEach(function (ev) { n.addEventListener(ev, v[ev]); }); }
            else { n.setAttribute(k, v === true ? '' : String(v)); }
        });
        (kids || []).forEach(function (c) {
            if (c !== null && c !== undefined && c !== false) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
        });
        return n;
    }

    function int(v) { var n = parseInt(v, 10); return isNaN(n) || n < 0 ? 0 : n; }
    function kindOf(v) { return v === 'case' ? 'case' : (v === 'alert' ? 'alert' : null); }
    function csrf() { var t = document.getElementById('csrf_token'); return t ? t.value : ''; }
    function utc(iso) {
        var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso || ''));
        return m ? m[1] + ' ' + m[2] + ' UTC' : '';
    }
    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    function entityHref(type, id) {
        id = int(id);
        return type === 'case' ? '/case?cid=' + id : '/alerts?alert_ids=' + id;
    }
    function entityLabel(type, id, name) {
        var label = (type === 'case' ? 'Case #' : 'Alert #') + int(id);
        var text = String(name || '');
        if (type === 'case' && /^#\d+ - /.test(text)) { return text; }
        return text ? label + ' - ' + text : label;
    }

    function asReply(r) {
        return r.json().then(function (j) { return {ok: r.ok, status: r.status, j: j}; },
                             function () { return {ok: r.ok, status: r.status, j: null}; });
    }
    function getJson(url) {
        return fetch(url, {credentials: 'same-origin', headers: {'Accept': 'application/json'}}).then(asReply);
    }
    function postJson(url, body) {
        var b = body || {};
        b.csrf_token = csrf();
        return fetch(url, {method: 'POST', credentials: 'same-origin',
                           headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
                           body: JSON.stringify(b)}).then(asReply);
    }
    function errorText(res, fallback) {
        var m = res && res.j && res.j.message;
        return typeof m === 'string' && m ? m : fallback;
    }
    function toast(ok, text) {
        var fn = window[ok ? 'notify_success' : 'notify_error'];
        if (typeof fn === 'function') { fn(text); }
    }

    /* ------------------------------------------------------------------ values as an analyst reads them */

    function argText(field, value, refs) {
        if (value === null || value === undefined || value === '') { return ''; }
        if (Array.isArray(value)) { return value.map(String).join(', '); }
        if (field.kind === 'boolean') { return value === true ? 'Yes' : 'No'; }
        if (field.kind === 'user') {
            if (Object.prototype.hasOwnProperty.call(USER_WORDS, value)) { return USER_WORDS[value]; }
            return 'User #' + int(value);
        }
        if (REF_KINDS[field.kind]) { return refName(refs, field.kind, value); }
        return String(value);
    }

    function refName(refs, type, id) {
        id = int(id);
        var hit = (refs || []).filter(function (r) { return r && r.type === type && int(r.id) === id; })[0];
        var base = (REFS[type] || 'Item') + ' #' + id;
        return hit && hit.name ? base + ' - ' + String(hit.name) : base;
    }

    function answerText(field, value) {
        if (value === null || value === undefined || value === '') { return '(no answer)'; }
        if (field.type === 'boolean') { return value === true ? 'Yes' : 'No'; }
        return String(value);
    }

    /* ------------------------------------------------------------------ one suggestion or question */

    function card(row, opts) {
        opts = opts || {};
        var box = el('article', {cls: 'iris-sg-card'});
        var mode = 'view';          /* view | edit | dismiss; `working` while a request is out */
        var working = false;
        var dirty = false;          /* an answer half typed */
        var inputs = [];
        var errLine = null;

        function setRow(next) {
            row = next;
            mode = 'view';
            working = false;
            dirty = false;
            draw();
            if (opts.onDecided) { opts.onDecided(row); }
        }

        /* A refusal keeps what was typed: the controls come back as they were, with the server's reason. */
        function controls(on) {
            box.querySelectorAll('button, input, select, textarea').forEach(function (c) { c.disabled = !on; });
        }

        function fail(text) {
            working = false;
            controls(true);
            box.removeAttribute('data-working');
            if (errLine) { errLine.textContent = text; errLine.hidden = false; }
        }

        function busy() {
            working = true;
            box.setAttribute('data-working', '1');
            if (errLine) { errLine.hidden = true; }
            controls(false);
        }

        function accept(edits) {
            busy();
            postJson(API + '/' + int(row.id) + '/accept', edits ? {edits: edits} : {}).then(function (res) {
                if (res.ok && res.j && res.j.id) {
                    setRow(res.j);
                    toast(res.j.status === 'accepted', res.j.status === 'accepted'
                        ? 'Suggestion accepted.' : 'The suggestion was accepted, but an action failed.');
                    return;
                }
                fail(errorText(res, 'The suggestion could not be accepted.'));
            }).catch(function () { fail('The suggestion could not be accepted.'); });
        }

        function dismiss(reason) {
            busy();
            postJson(API + '/' + int(row.id) + '/dismiss', {reason: reason || null}).then(function (res) {
                if (res.ok && res.j && res.j.id) { setRow(res.j); toast(true, 'Suggestion dismissed.'); return; }
                fail(errorText(res, 'The suggestion could not be dismissed.'));
            }).catch(function () { fail('The suggestion could not be dismissed.'); });
        }

        function answer(values) {
            busy();
            postJson(API + '/' + int(row.id) + '/answer', {answer: values}).then(function (res) {
                if (res.ok && res.j && res.j.id) { setRow(res.j); toast(true, 'Answer sent: the workflow goes on.'); return; }
                fail(errorText(res, 'The answer could not be sent.'));
            }).catch(function () { fail('The answer could not be sent.'); });
        }

        function head() {
            var st = STATUSES[row.status] ? row.status : 'open';
            var sev = SEVERITIES[row.severity] ? row.severity : null;
            var conf = typeof row.confidence === 'number' && row.confidence >= 0 && row.confidence <= 100 ? Math.round(row.confidence) : null;
            return el('div', {cls: 'iris-sg-head'}, [
                el('span', {cls: 'iris-sg-kind', text: row.kind === 'question' ? 'Question' : 'Suggestion'}),
                sev ? el('span', {cls: 'iris-sg-sev iris-sg-sev-' + sev, text: SEVERITIES[sev]}) : null,
                conf !== null ? el('span', {cls: 'iris-sg-conf', title: 'How sure the workflow is', text: conf + '%'}) : null,
                st !== 'open' ? el('span', {cls: 'iris-sg-st iris-sg-st-' + st, text: STATUSES[st]}) : null
            ]);
        }

        function meta() {
            var bits = [];
            var et = kindOf(row.entity_type);
            if (opts.showEntity && et) {
                bits.push(el('a', {href: entityHref(et, row.entity_id), cls: 'iris-sg-entity',
                                   text: entityLabel(et, row.entity_id, row.entity_name)}));
            }
            if (row.workflow_name) { bits.push(el('span', {text: 'From ' + String(row.workflow_name)})); }
            if (row.created_at) { bits.push(el('span', {text: utc(row.created_at)})); }
            if (row.kind === 'question' && row.status === 'open' && row.expires_at) {
                bits.push(el('span', {text: 'Expires ' + utc(row.expires_at)}));
            }
            var out = el('div', {cls: 'iris-sg-meta'});
            bits.forEach(function (b, i) { if (i) { out.appendChild(el('span', {cls: 'iris-sg-dot', text: '·'})); } out.appendChild(b); });
            return out;
        }

        function cited() {
            var et = kindOf(row.entity_type);
            var others = (row.refs || []).filter(function (r) {
                return r && REFS[r.type] && !(r.type === et && int(r.id) === int(row.entity_id));
            });
            if (!others.length) { return null; }
            return el('p', {cls: 'iris-sg-refs', text: 'Cites ' + others.map(function (r) { return refName(row.refs, r.type, r.id); }).join(', ')});
        }

        function actionList(editing) {
            inputs = [];
            var results = Array.isArray(row.results) ? row.results : [];
            return el('ol', {cls: 'iris-sg-actions'}, (row.actions || []).map(function (a, i) {
                var fields = Array.isArray(a.fields) ? a.fields : [];
                var args = a.args && typeof a.args === 'object' ? a.args : {};
                var res = results[i] && typeof results[i] === 'object' ? results[i] : null;
                var shown = res && res.args && typeof res.args === 'object' ? res.args : args;
                var li = el('li', {cls: 'iris-sg-action'}, [el('div', {cls: 'iris-sg-alabel', text: String(a.label || a.type || 'Action')})]);
                if (editing) {
                    var mine = {};
                    inputs.push(mine);
                    fields.forEach(function (f) { li.appendChild(fieldInput(f, args[f.name], i, mine)); });
                } else {
                    var dl = el('dl', {cls: 'iris-sg-args'});
                    fields.forEach(function (f) {
                        var text = argText(f, shown[f.name], row.refs);
                        if (!text) { return; }
                        dl.appendChild(el('dt', {text: String(f.label || f.name)}));
                        dl.appendChild(el('dd', {text: text}));
                    });
                    if (dl.childNodes.length) { li.appendChild(dl); }
                }
                if (res && RESULTS[res.status]) {
                    li.appendChild(el('div', {cls: 'iris-sg-result iris-sg-result-' + res.status}, [
                        el('strong', {text: RESULTS[res.status]}), res.message ? ' - ' + String(res.message) : '']));
                }
                return li;
            }));
        }

        function fieldId(i, name) { return 'iris-sg-' + int(row.id) + '-' + i + '-' + String(name).replace(/[^a-z0-9_]/gi, ''); }

        function fieldInput(f, value, i, mine) {
            var id = fieldId(i, f.name);
            var label = el('label', {'for': id, text: String(f.label || f.name) + (f.required ? '' : ' (optional)')});
            var input, hint = null;
            if (f.kind === 'boolean') {
                input = el('select', {id: id}, [el('option', {value: '', text: '(leave out)'}), el('option', {value: 'yes', text: 'Yes'}),
                                                 el('option', {value: 'no', text: 'No'})]);
                input.value = value === true ? 'yes' : (value === false ? 'no' : '');
            } else if (REF_KINDS[f.kind]) {
                var opts2 = (row.refs || []).filter(function (r) { return r && r.type === f.kind; });
                input = el('select', {id: id}, (f.required ? [] : [el('option', {value: '', text: '(leave out)'})]).concat(opts2.map(function (r) {
                    return el('option', {value: String(int(r.id)), text: refName(row.refs, r.type, r.id)});
                })));
                input.value = value === null || value === undefined ? '' : String(int(value));
                hint = 'Only what this suggestion cites.';
            } else if (f.kind === 'text' || f.kind === 'long_text') {
                input = el('textarea', {id: id, rows: f.kind === 'long_text' ? '6' : '3'});
                input.value = value === null || value === undefined ? '' : String(value);
            } else {
                input = el('input', {type: 'text', id: id});
                if (f.kind === 'texts') {
                    input.value = Array.isArray(value) ? value.map(String).join(', ') : (value ? String(value) : '');
                    hint = 'Separated by commas.';
                } else if (f.kind === 'user') {
                    input.value = value === null || value === undefined ? '' : String(value);
                    hint = 'A user number, owner (the owner) or accepter (you).';
                } else {
                    input.value = value === null || value === undefined ? '' : String(value);
                }
            }
            mine[f.name] = {field: f, input: input, before: value === undefined ? null : value};
            return el('div', {cls: 'iris-sg-field'}, [label, input, hint ? el('small', {cls: 'iris-sg-hint', text: hint}) : null]);
        }

        function valueOf(f, input) {
            var v = String(input.value || '').trim();
            if (f.kind === 'boolean') { return v === 'yes' ? true : (v === 'no' ? false : null); }
            if (REF_KINDS[f.kind]) { return /^\d+$/.test(v) ? parseInt(v, 10) : null; }
            if (f.kind === 'texts') {
                var list = v.split(/[,\n]/).map(function (t) { return t.trim(); }).filter(Boolean);
                return list.length ? list : null;
            }
            if (f.kind === 'user') { return /^\d+$/.test(v) ? parseInt(v, 10) : (v ? v.toLowerCase() : null); }
            return v || null;
        }

        function normal(f, value) {
            if (value === undefined || value === '' ) { return null; }
            if (f.kind === 'texts') { return Array.isArray(value) && value.length ? value.map(String) : (value ? [String(value)] : null); }
            return value;
        }

        function edits() {
            return inputs.map(function (mine) {
                var out = {}, any = false;
                Object.keys(mine).forEach(function (name) {
                    var m = mine[name];
                    var now = valueOf(m.field, m.input);
                    if (JSON.stringify(now) !== JSON.stringify(normal(m.field, m.before))) { out[name] = now; any = true; }
                });
                return any ? out : null;
            });
        }

        function questionForm() {
            var fields = row.form && Array.isArray(row.form.fields) ? row.form.fields : [];
            var mine = {};
            var form = el('form', {cls: 'iris-sg-form', novalidate: true});
            fields.forEach(function (f, i) {
                var id = fieldId(i, f.name);
                var input;
                if (f.type === 'choice') {
                    input = el('select', {id: id}, [el('option', {value: '', text: '(choose)'})].concat((f.choices || []).map(function (c) {
                        return el('option', {value: String(c), text: String(c)});
                    })));
                } else if (f.type === 'boolean') {
                    input = el('select', {id: id}, [el('option', {value: '', text: '(choose)'}), el('option', {value: 'yes', text: 'Yes'}),
                                                     el('option', {value: 'no', text: 'No'})]);
                } else if (f.type === 'number') {
                    input = el('input', {type: 'number', step: 'any', id: id});
                } else {
                    input = el('textarea', {id: id, rows: '2', maxlength: '4000'});
                }
                mine[f.name] = {field: f, input: input};
                form.appendChild(el('div', {cls: 'iris-sg-field'}, [
                    el('label', {'for': id, text: String(f.label || f.name) + (f.required === false ? ' (optional)' : '')}),
                    input, f.description ? el('small', {cls: 'iris-sg-hint', text: String(f.description)}) : null]));
            });
            form.appendChild(el('div', {cls: 'iris-sg-btns'}, [el('button', {type: 'submit', cls: 'iris-sg-btn iris-sg-btn-primary',
                                                                         'data-sg-act': 'answer', text: 'Send answer'})]));
            form.addEventListener('input', function () { dirty = true; });
            form.addEventListener('change', function () { dirty = true; });
            form.addEventListener('submit', function (e) {
                e.preventDefault();
                var values = {};
                Object.keys(mine).forEach(function (name) {
                    var f = mine[name].field, v = String(mine[name].input.value || '').trim();
                    if (f.type === 'boolean') { values[name] = v === 'yes' ? true : (v === 'no' ? false : null); }
                    else if (f.type === 'number') { values[name] = v === '' ? null : Number(v); }
                    else { values[name] = v === '' ? null : v; }
                });
                answer(values);
            });
            return form;
        }

        function answered() {
            var fields = row.form && Array.isArray(row.form.fields) ? row.form.fields : [];
            if (!row.answer || typeof row.answer !== 'object') {
                return el('p', {cls: 'iris-sg-refs', text: row.status === 'expired' ? 'Nobody answered in time.' : ''});
            }
            var dl = el('dl', {cls: 'iris-sg-args'});
            fields.forEach(function (f) {
                dl.appendChild(el('dt', {text: String(f.label || f.name)}));
                dl.appendChild(el('dd', {text: answerText(f, row.answer[f.name])}));
            });
            return dl;
        }

        function decided() {
            if (row.status === 'open' || row.status === 'test') { return null; }
            var who = row.decided_by_name ? String(row.decided_by_name) : null;
            var when = utc(row.decided_at);
            var text;
            if (row.status === 'dismissed') {
                text = 'Dismissed' + (who ? ' by ' + who : '') + (when ? ', ' + when : '') + (row.dismiss_reason ? ': ' + String(row.dismiss_reason) : '');
            } else if (row.status === 'expired') {
                text = 'Expired' + (when ? ', ' + when : '');
            } else if (row.kind === 'question') {
                text = 'Answered' + (who ? ' by ' + who : '') + (when ? ', ' + when : '');
            } else {
                var done = (row.results || []).filter(function (r) { return r && r.status === 'done'; }).length;
                text = (row.status === 'failed' ? 'Accepted, ' + done + ' of ' + plural((row.results || []).length, 'action', 'actions') + ' done'
                                                : 'Accepted') + (who ? ' by ' + who : '') + (when ? ', ' + when : '');
            }
            return el('p', {cls: 'iris-sg-decided', text: text});
        }

        function buttons() {
            if (row.status !== 'open' || row.kind !== 'action') { return null; }
            if (mode === 'edit') {
                return el('div', {cls: 'iris-sg-btns'}, [
                    el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-btn-primary', 'data-sg-act': 'accept-edits', text: 'Accept with these changes',
                                  on: {click: function () { accept(edits()); }}}),
                    el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'cancel', text: 'Cancel', on: {click: function () { mode = 'view'; draw(); }}})]);
            }
            if (mode === 'dismiss') {
                var rid = 'iris-sg-' + int(row.id) + '-reason';
                var reason = el('input', {type: 'text', id: rid, maxlength: '500', placeholder: 'Why not (optional)'});
                setTimeout(function () { reason.focus(); }, 0);
                return el('div', {cls: 'iris-sg-dismiss'}, [
                    el('label', {'for': rid, text: 'Reason (optional)'}), reason,
                    el('div', {cls: 'iris-sg-btns'}, [
                        el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-btn-danger', 'data-sg-act': 'dismiss-confirm', text: 'Dismiss',
                                      on: {click: function () { dismiss(String(reason.value || '').trim()); }}}),
                        el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'cancel', text: 'Cancel', on: {click: function () { mode = 'view'; draw(); }}})])]);
            }
            return el('div', {cls: 'iris-sg-btns'}, [
                el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-btn-primary', 'data-sg-act': 'accept', text: 'Accept',
                              title: 'Do what it suggests, as you', on: {click: function () { accept(null); }}}),
                el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'edit', text: 'Edit and accept',
                              on: {click: function () { mode = 'edit'; draw(); }}}),
                el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'dismiss', text: 'Dismiss',
                              on: {click: function () { mode = 'dismiss'; draw(); }}})]);
        }

        function draw() {
            box.textContent = '';
            box.className = 'iris-sg-card iris-sg-' + (row.kind === 'question' ? 'question' : 'action') +
                (row.status === 'open' ? ' iris-sg-open' : ' iris-sg-done') + (opts.focus ? ' iris-sg-focus' : '');
            box.setAttribute('data-suggestion-id', String(int(row.id)));
            box.setAttribute('data-status', STATUSES[row.status] ? row.status : 'open');
            box.setAttribute('data-mode', mode);
            box.appendChild(head());
            box.appendChild(el('h4', {cls: 'iris-sg-title', text: String(row.title || '')}));
            box.appendChild(meta());
            if (row.rationale) { box.appendChild(el('p', {cls: 'iris-sg-why', text: String(row.rationale)})); }
            if (row.kind === 'question') {
                box.appendChild(row.status === 'open' || row.status === 'test' ? questionForm() : answered());
            } else {
                box.appendChild(actionList(mode === 'edit'));
            }
            var refs = cited();
            if (refs) { box.appendChild(refs); }
            var d = decided();
            if (d) { box.appendChild(d); }
            errLine = el('p', {cls: 'iris-sg-err', role: 'alert', hidden: true});
            box.appendChild(errLine);
            var b = buttons();
            if (b) { box.appendChild(b); }
        }

        box.isEditing = function () { return mode !== 'view' || working || dirty; };
        draw();
        return box;
    }

    /* ------------------------------------------------------------------ counts, polled like the bell */

    var watchers = [];
    var fastUntil = 0;
    var timer = null;

    function countOf(j) {
        return {open: int(j.open), actions: int(j.actions), questions: int(j.questions), active: j.workflows_active === true};
    }

    /* `quiet`: the panel changed the count itself (a decision); only a change from elsewhere reloads its list. */
    function poll(w, quiet) {
        getJson(API + '/count?entity_type=' + w.type + '&entity_id=' + w.id).then(function (res) {
            if (w.stopped || !res.ok || !res.j) { return; }
            var c = countOf(res.j);
            var changed = !quiet && w.last !== null && w.last.open !== c.open;
            w.last = c;
            w.cb(c);
            if (changed) { drawerHeard(w.type, w.id); }
        }).catch(function () { /* the chip keeps what it showed */ });
    }

    function schedule() {
        if (timer) { clearTimeout(timer); }
        timer = setTimeout(tick, Date.now() < fastUntil ? FAST_MS : POLL_MS);
    }

    function tick() {
        timer = null;
        watchers = watchers.filter(function (w) { return !w.stopped && (!w.anchor || document.contains(w.anchor)); });
        if (!document.hidden) { watchers.forEach(function (w) { poll(w, false); }); }
        if (watchers.length) { schedule(); }
    }

    function watch(type, id, cb, o) {
        type = kindOf(type);
        id = int(id);
        o = o || {};
        if (!type || !id || typeof cb !== 'function') { return function () {}; }
        var w = {type: type, id: id, cb: cb, anchor: o.anchor || null, stopped: false, last: null};
        watchers.push(w);
        if (o.initial) { w.last = o.initial; cb(o.initial); } else { poll(w, false); }
        if (!timer) { schedule(); }
        return function () { w.stopped = true; };
    }

    function refreshCounts(type, id, quiet) {
        watchers.forEach(function (w) { if (!w.stopped && w.type === type && w.id === id) { poll(w, quiet === true); } });
    }

    function hurry() {
        fastUntil = Date.now() + FAST_FOR_MS;
        schedule();
    }

    function preview(type, id, limit) {
        type = kindOf(type);
        id = int(id);
        if (!type || !id) { return Promise.resolve(null); }
        return getJson(API + '?entity_type=' + type + '&entity_id=' + id + '&status=open&limit=' + Math.max(1, Math.min(int(limit) || 3, 20)))
            .then(function (res) { return res.ok && res.j && Array.isArray(res.j.suggestions) ? res.j.suggestions : null; })
            .catch(function () { return null; });
    }

    /* ------------------------------------------------------------------ the panel (one drawer per page) */

    var D = null;

    function drawer() {
        if (D) { return D; }
        D = {open: false, type: null, id: 0, tab: 'open', next: null, seq: 0, focus: 0, onChange: null, cards: []};
        D.back = el('div', {cls: 'iris-sg-backdrop', on: {click: close}});
        D.title = el('div', {cls: 'iris-sg-dtitle', id: 'iris-sg-dtitle', text: 'AI suggestions'});
        D.sub = el('div', {cls: 'iris-sg-dsub', id: 'iris-sg-dsub'});
        D.runBtn = el('button', {type: 'button', cls: 'iris-sg-btn', id: 'iris-sg-run', 'aria-haspopup': 'true', 'aria-expanded': 'false',
                                 text: 'Run workflow…', on: {click: function (e) { e.stopPropagation(); toggleRunMenu(); }}});
        D.runMenu = el('div', {cls: 'iris-sg-runmenu', id: 'iris-sg-runmenu', hidden: true});
        D.tabs = el('div', {cls: 'iris-sg-tabs', role: 'tablist', 'aria-label': 'Suggestions'}, [
            el('button', {type: 'button', role: 'tab', cls: 'iris-sg-tab', id: 'iris-sg-tab-open', 'data-tab': 'open', text: 'Open',
                          on: {click: function () { setTab('open'); }}}),
            el('button', {type: 'button', role: 'tab', cls: 'iris-sg-tab', id: 'iris-sg-tab-decided', 'data-tab': 'decided', text: 'History',
                          on: {click: function () { setTab('decided'); }}})]);
        D.list = el('div', {cls: 'iris-sg-list', id: 'iris-sg-dlist', role: 'tabpanel', 'aria-live': 'polite'});
        D.more = el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-more', id: 'iris-sg-more', text: 'Load more', hidden: true,
                               on: {click: function () { load(false); }}});
        D.panel = el('aside', {cls: 'iris-sg-drawer', id: 'iris-sg-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'iris-sg-dtitle', tabindex: '-1'}, [
            el('div', {cls: 'iris-sg-dhead'}, [
                el('div', {cls: 'iris-sg-dtitles'}, [el('div', {cls: 'iris-sg-eyebrow', text: 'AI workflows'}), D.title, D.sub]),
                el('div', {cls: 'iris-sg-runwrap'}, [D.runBtn, D.runMenu]),
                el('button', {type: 'button', cls: 'iris-sg-x', id: 'iris-sg-close', 'aria-label': 'Close', title: 'Close', text: '×', on: {click: close}})]),
            D.tabs,
            el('div', {cls: 'iris-sg-scroll'}, [D.list, D.more])]);
        document.body.appendChild(D.back);
        document.body.appendChild(D.panel);
        document.addEventListener('keydown', function (e) {
            if (!D.open || e.key !== 'Escape') { return; }
            if (!D.runMenu.hidden) { closeRunMenu(); D.runBtn.focus(); return; }
            close();
        });
        document.addEventListener('click', function (e) {
            if (D.open && !D.runMenu.hidden && !D.runMenu.contains(e.target)) { closeRunMenu(); }
        });
        return D;
    }

    function open(o) {
        o = o || {};
        var type = kindOf(o.entity_type), id = int(o.entity_id);
        if (!type || !id) { return; }
        drawer();
        D.type = type;
        D.id = id;
        D.focus = int(o.focus);
        D.onChange = typeof o.onChange === 'function' ? o.onChange : null;
        D.title.textContent = 'AI suggestions';
        D.sub.textContent = entityLabel(type, id, o.name);
        D.open = true;
        D.back.classList.add('iris-sg-show');
        D.panel.classList.add('iris-sg-show');
        D.lastFocus = document.activeElement;
        closeRunMenu();
        D.runMenu.textContent = '';
        D.runLoaded = false;
        if (D.focus) {
            getJson(API + '/' + D.focus).then(function (res) {
                var row = res.ok && res.j && res.j.id ? res.j : null;
                setTab(row && row.status !== 'open' ? 'decided' : 'open', row);
            }).catch(function () { setTab('open'); });
        } else {
            setTab('open');
        }
        setTimeout(function () { D.panel.focus(); }, 0);
    }

    function close() {
        if (!D || !D.open) { return; }
        D.open = false;
        D.seq += 1;
        D.back.classList.remove('iris-sg-show');
        D.panel.classList.remove('iris-sg-show');
        closeRunMenu();
        if (D.lastFocus && D.lastFocus.focus) { D.lastFocus.focus(); }
    }

    function setTab(tab, focusRow) {
        D.tab = tab === 'decided' ? 'decided' : 'open';
        D.tabs.querySelectorAll('.iris-sg-tab').forEach(function (b) {
            var on = b.getAttribute('data-tab') === D.tab;
            b.classList.toggle('iris-sg-tab-on', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        D.list.setAttribute('aria-labelledby', 'iris-sg-tab-' + D.tab);
        load(true, focusRow || null);
    }

    function editing() {
        return D.cards.some(function (c) { return c.isEditing(); });
    }

    function load(reset, focusRow) {
        var seq = ++D.seq;
        if (reset) { D.next = null; }
        var url = API + '?entity_type=' + D.type + '&entity_id=' + D.id + '&status=' + D.tab + '&limit=' + PAGE +
            (!reset && D.next ? '&before=' + int(D.next) : '');
        if (reset && !D.list.childNodes.length) { D.list.appendChild(el('p', {cls: 'iris-sg-empty', text: 'Loading…'})); }
        getJson(url).then(function (res) {
            if (seq !== D.seq || !D.open) { return; }
            if (!res.ok || !res.j || !Array.isArray(res.j.suggestions)) {
                if (reset) { D.list.textContent = ''; D.cards = []; }
                D.list.appendChild(el('p', {cls: 'iris-sg-empty', text: errorText(res, 'The suggestions could not be loaded.')}));
                D.more.hidden = true;
                return;
            }
            var rows = res.j.suggestions;
            if (reset) {
                D.list.textContent = '';
                D.cards = [];
                if (focusRow && !rows.some(function (r) { return int(r.id) === int(focusRow.id); }) &&
                        (D.tab === 'decided') === (focusRow.status !== 'open')) {
                    rows = [focusRow].concat(rows);
                }
            }
            rows.forEach(function (r) {
                var c = card(r, {focus: D.focus && int(r.id) === D.focus, onDecided: decidedHere});
                D.cards.push(c);
                D.list.appendChild(c);
            });
            if (reset && !rows.length) {
                D.list.appendChild(el('p', {cls: 'iris-sg-empty', text: D.tab === 'open'
                    ? 'Nothing open. Suggestions and questions from AI workflows show here.'
                    : 'Nothing decided yet.'}));
            }
            D.next = res.j.next_before ? int(res.j.next_before) : null;
            D.more.hidden = !D.next;
            if (reset && D.focus) {
                var hit = D.list.querySelector('[data-suggestion-id="' + D.focus + '"]');
                if (hit && hit.scrollIntoView) { hit.scrollIntoView({block: 'nearest'}); }
            }
        }).catch(function () {
            if (seq !== D.seq) { return; }
            if (reset) { D.list.textContent = ''; D.cards = []; }
            D.list.appendChild(el('p', {cls: 'iris-sg-empty', text: 'The suggestions could not be loaded.'}));
        });
    }

    function decidedHere() {
        refreshCounts(D.type, D.id, true);
        if (D.onChange) { D.onChange(); }
    }

    /* A count changed while the panel shows that case or alert: reload the open list unless somebody is typing. */
    function drawerHeard(type, id) {
        if (!D || !D.open || D.type !== type || D.id !== id || D.tab !== 'open' || editing()) { return; }
        load(true);
    }

    function closeRunMenu() {
        if (!D) { return; }
        D.runMenu.hidden = true;
        D.runBtn.setAttribute('aria-expanded', 'false');
    }

    function toggleRunMenu() {
        if (!D.runMenu.hidden) { closeRunMenu(); return; }
        D.runMenu.hidden = false;
        D.runBtn.setAttribute('aria-expanded', 'true');
        if (D.runLoaded) { return; }
        D.runMenu.textContent = '';
        D.runMenu.appendChild(el('p', {cls: 'iris-sg-empty', text: 'Loading…'}));
        var type = D.type, id = D.id;
        getJson(RUN_API + '/manual?entity_type=' + type + '&entity_id=' + id).then(function (res) {
            if (!D.open || D.type !== type || D.id !== id) { return; }
            D.runMenu.textContent = '';
            var list = res.ok && res.j && Array.isArray(res.j.workflows) ? res.j.workflows : null;
            if (list === null) {
                D.runMenu.appendChild(el('p', {cls: 'iris-sg-empty', text: errorText(res, 'The workflows could not be loaded.')}));
                return;
            }
            D.runLoaded = true;
            if (!list.length) {
                D.runMenu.appendChild(el('p', {cls: 'iris-sg-empty', text: 'No workflow runs by hand here.'}));
                return;
            }
            list.forEach(function (w) {
                var wid = int(w.id);
                D.runMenu.appendChild(el('button', {type: 'button', cls: 'iris-sg-runitem', 'data-workflow-id': String(wid),
                                                    title: w.description ? String(w.description) : null,
                                                    on: {click: function () { run(wid, String(w.label || w.name || 'Workflow')); }}}, [
                    el('span', {text: String(w.label || w.name || 'Workflow')}),
                    w.description ? el('small', {text: String(w.description)}) : null]));
            });
        }).catch(function () {
            D.runMenu.textContent = '';
            D.runMenu.appendChild(el('p', {cls: 'iris-sg-empty', text: 'The workflows could not be loaded.'}));
        });
    }

    function run(workflowId, label) {
        closeRunMenu();
        postJson(RUN_API + '/' + int(workflowId) + '/run', {entity_type: D.type, entity_id: D.id}).then(function (res) {
            if (res.ok) {
                toast(true, 'Workflow "' + label + '" started. What it suggests shows here.');
                hurry();
                return;
            }
            toast(false, errorText(res, 'The workflow could not be started.'));
        }).catch(function () { toast(false, 'The workflow could not be started.'); });
    }

    /* ------------------------------------------------------------------ the /suggestions page */

    function inbox(root) {
        if (!root) { return; }
        var status = root.querySelector('#iris-sg-f-status');
        var kind = root.querySelector('#iris-sg-f-kind');
        var list = root.querySelector('#iris-sg-inbox-list');
        var more = root.querySelector('#iris-sg-inbox-more');
        var linked = root.querySelector('#iris-sg-inbox-linked');
        var state = {next: null, seq: 0};
        var params = new URLSearchParams(window.location.search);
        var focus = /^\d{1,18}$/.test(params.get('suggestion') || '') ? parseInt(params.get('suggestion'), 10) : 0;

        function onDecided() { /* the row redraws itself; nothing else on this page counts */ }

        function load(reset) {
            var seq = ++state.seq;
            if (reset) { state.next = null; }
            var url = API + '?status=' + encodeURIComponent(status.value) + (kind.value ? '&kind=' + encodeURIComponent(kind.value) : '') +
                '&limit=' + PAGE + (!reset && state.next ? '&before=' + int(state.next) : '');
            if (reset) { list.textContent = ''; list.appendChild(el('p', {cls: 'iris-sg-empty', text: 'Loading…'})); }
            more.hidden = true;
            getJson(url).then(function (res) {
                if (seq !== state.seq) { return; }
                if (reset) { list.textContent = ''; }
                if (!res.ok || !res.j || !Array.isArray(res.j.suggestions)) {
                    list.appendChild(el('p', {cls: 'iris-sg-empty', text: errorText(res, 'The suggestions could not be loaded.')}));
                    return;
                }
                var shown = 0;
                res.j.suggestions.forEach(function (r) {
                    if (focus && int(r.id) === focus && linked.childNodes.length) { return; }
                    list.appendChild(card(r, {showEntity: true, onDecided: onDecided}));
                    shown += 1;
                });
                if (reset && !shown) {
                    /* the link's own row may have been the only one: it shows above, so "nothing else" */
                    var open = status.value === 'open';
                    list.appendChild(el('p', {cls: 'iris-sg-empty', text: res.j.suggestions.length
                        ? (open ? 'Nothing else open.' : 'Nothing else here.')
                        : (open ? 'Nothing open on the cases and alerts you can open.' : 'Nothing here.')}));
                }
                state.next = res.j.next_before ? int(res.j.next_before) : null;
                more.hidden = !state.next;
            }).catch(function () {
                if (seq !== state.seq) { return; }
                if (reset) { list.textContent = ''; }
                list.appendChild(el('p', {cls: 'iris-sg-empty', text: 'The suggestions could not be loaded.'}));
            });
        }

        status.addEventListener('change', function () { load(true); });
        kind.addEventListener('change', function () { load(true); });
        more.addEventListener('click', function () { load(false); });
        if (focus) {
            getJson(API + '/' + focus).then(function (res) {
                if (res.ok && res.j && res.j.id) {
                    linked.appendChild(el('div', {cls: 'iris-sg-linkedhead', text: 'From your link'}));
                    linked.appendChild(card(res.j, {showEntity: true, focus: true, onDecided: onDecided}));
                    linked.hidden = false;
                } else {
                    linked.appendChild(el('p', {cls: 'iris-sg-empty', text: errorText(res, 'That suggestion is not one you can open.')}));
                    linked.hidden = false;
                }
                load(true);
            }).catch(function () { load(true); });
        } else {
            load(true);
        }
    }

    window.IrisSuggestions = {open: open, close: close, watch: watch, preview: preview, inbox: inbox, card: card,
                              refresh: refreshCounts, utc: utc};
})();
