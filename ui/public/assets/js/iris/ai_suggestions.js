/* IrisSuggestions - what AI workflows suggest and ask, for analysts (iris-ng, 2026-12-16; rows that unfold, the Accept
 * dialog and the Suggestions page's tabs and filters since 2026-12-18).
 *
 *   IrisSuggestions.open({entity_type, entity_id, name, focus, onChange})   the panel (a drawer) of a case or alert
 *   IrisSuggestions.watch(entity_type, entity_id, cb, {anchor, initial})     cb({open, actions, questions, active})
 *                                       now (or `initial`), then every minute while `anchor` is in the page
 *   IrisSuggestions.preview(entity_type, entity_id, limit)                  Promise of the newest open rows, or null
 *   IrisSuggestions.inbox(root, state)                                      the /suggestions page (state: the page's
 *                                       {manager, switched_on, workflows})
 *   IrisSuggestions.card(row, opts)     one suggestion or question as a row that unfolds:
 *       showEntity   the workflow, the case or alert and the day as columns (the page, the run inspector)
 *       expanded     unfolded from the start; focus: unfolded and outlined (the one a link names)
 *       manager      a "Why?" link to the run that made it (somebody who builds workflows), on a row whose
 *                    run_open says they may open its workflow
 *       onDecided    called with the row once it was accepted, dismissed or answered here
 *
 * Accept asks first: a dialog lists what will run, a bundle's actions each with a tick box (the unticked ones are sent
 * as `skip`, by their place). Every text the server sends is drawn as text (textContent), never as markup; ids are
 * re-derived as numbers before they reach a URL, the filters' values checked against their own lists. Writes carry the
 * page's CSRF token in the JSON body. Times are the stored UTC digits.
 */
(function () {
    'use strict';

    var API = '/api/v2/ai-suggestions';
    var RUN_API = '/api/v2/ai-workflows';
    var EDITOR = '/manage/ai-workflows';
    var POLL_MS = 60000, FAST_MS = 5000, FAST_FOR_MS = 120000, PAGE = 20, INBOX_PAGE = 50;
    var SEVERITIES = {critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info'};
    var STATUSES = {open: 'Open', accepted: 'Accepted', failed: 'Failed', dismissed: 'Dismissed', expired: 'Expired', test: 'Dry run'};
    var RESULTS = {done: 'Done', failed: 'Failed', not_run: 'Not run', skipped: 'Skipped'};
    var REFS = {case: 'Case', alert: 'Alert', asset: 'Asset', ioc: 'IOC', war_room: 'War room'};
    var REF_KINDS = {case: true, asset: true, war_room: true};
    var USER_WORDS = {owner: 'the owner', accepter: 'whoever accepts'};
    var ABOUT = {case: true, alert: true};

    /* Lucide icons (ISC), drawn from these constants only. */
    var ICONS = {
        lightbulb: ['M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5', 'M9 18h6', 'M10 22h4'],
        wrench: ['M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z'],
        question: ['M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719',
                   'M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5', 'M12 17h.01'],
        check: ['M20 6 9 17l-5-5'],
        x: ['M18 6 6 18', 'm6 6 12 12'],
        chevron: ['m9 18 6-6-6-6'],
        refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
        checks: ['M18 6 7 17l-5-5', 'm22 10-7.5 7.5L13 16'],
        code: ['m16 18 6-6-6-6', 'm8 6-6 6 6 6'],
        link: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6']
    };
    var SVG_NS = 'http://www.w3.org/2000/svg';

    function icon(name, size, cls) {
        var s = document.createElementNS(SVG_NS, 'svg');
        var px = String(size || 14);
        [['width', px], ['height', px], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'],
         ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false'],
         ['class', 'iris-sg-ico' + (cls ? ' ' + cls : '')]].forEach(function (a) { s.setAttribute(a[0], a[1]); });
        (ICONS[name] || []).forEach(function (d) {
            var p = document.createElementNS(SVG_NS, 'path');
            p.setAttribute('d', d);
            s.appendChild(p);
        });
        return s;
    }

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
    function day(iso) {
        var m = /^(\d{4}-\d{2}-\d{2})T/.exec(String(iso || ''));
        return m ? m[1] : '';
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
    function confidenceOf(row) {
        return typeof row.confidence === 'number' && row.confidence >= 0 && row.confidence <= 100 ? Math.round(row.confidence) : null;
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

    /* An action's values, field -> value, those with a value only. */
    function argsList(action, args, refs) {
        var fields = Array.isArray(action.fields) ? action.fields : [];
        var dl = el('dl', {cls: 'iris-sg-args'});
        fields.forEach(function (f) {
            var text = argText(f, args[f.name], refs);
            if (!text) { return; }
            dl.appendChild(el('dt', {text: String(f.label || f.name)}));
            dl.appendChild(el('dd', {text: text}));
        });
        return dl.childNodes.length ? dl : el('p', {cls: 'iris-sg-noargs', text: 'No values.'});
    }

    function actionLabel(a) { return String(a && (a.label || a.type) || 'Action'); }

    function isQuestion(row) { return row.kind === 'question'; }
    /* A question still waiting for its answer: open, or a dry run's not answered yet. */
    function askable(row) { return isQuestion(row) && (row.status === 'open' || row.status === 'test') && !row.decided_at; }

    function statusLabel(row) {
        if (row.status === 'accepted' && isQuestion(row)) { return 'Answered'; }
        if (row.status === 'test' && isQuestion(row) && row.decided_at) { return 'Dry run, answered'; }
        return STATUSES[row.status] || 'Open';
    }

    function snippet(row) {
        if (isQuestion(row)) {
            var n = row.form && Array.isArray(row.form.fields) ? row.form.fields.length : 0;
            return 'Question · ' + plural(n, 'field', 'fields') + ' to answer';
        }
        var acts = row.actions || [];
        if (!acts.length) { return 'Suggested action'; }
        return 'Suggested action · ' + actionLabel(acts[0]) + (acts.length > 1 ? ' + ' + (acts.length - 1) + ' more' : '');
    }

    /* ------------------------------------------------------------------ the dialog (Accept, Dismiss) */

    var DLG = null;
    var seq = 0;

    function focusables(root) {
        return Array.prototype.filter.call(root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]'), function (n) {
            return !n.disabled && n.getAttribute('tabindex') !== '-1' && n.offsetParent !== null;
        });
    }

    /* o: {title, lead, content: [nodes], confirm, danger, focus, onConfirm}. One at a time; Escape or Cancel or a click
       outside closes it and gives the focus back. */
    function dialog(o) {
        if (DLG) { DLG.cancel(); }
        var tid = 'iris-sg-dlg-t' + (++seq);
        var ok = el('button', {type: 'button', cls: 'iris-sg-btn ' + (o.danger ? 'iris-sg-btn-danger' : 'iris-sg-btn-primary'),
                               'data-sg-act': 'confirm', text: o.confirm});
        var no = el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'cancel-dialog', text: 'Cancel'});
        var box = el('div', {cls: 'iris-sg-dlg', id: 'iris-sg-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid, tabindex: '-1'},
            [el('h3', {cls: 'iris-sg-dlg-title', id: tid, text: o.title}),
             o.lead ? el('p', {cls: 'iris-sg-dlg-lead', text: o.lead}) : null]
                .concat(o.content || [])
                .concat([el('div', {cls: 'iris-sg-btns iris-sg-dlg-btns'}, [ok, no])]));
        var back = el('div', {cls: 'iris-sg-dlg-back'}, [box]);
        var last = document.activeElement;
        var me = {box: box, ok: ok};
        function close() {
            if (DLG !== me) { return; }
            DLG = null;
            if (back.parentNode) { back.parentNode.removeChild(back); }
            if (last && last.focus && document.contains(last)) { last.focus(); }
        }
        me.cancel = close;
        back.addEventListener('mousedown', function (e) { if (e.target === back) { close(); } });
        no.addEventListener('click', close);
        ok.addEventListener('click', function () {
            if (ok.disabled) { return; }
            close();
            o.onConfirm();
        });
        document.body.appendChild(back);
        DLG = me;
        setTimeout(function () { if (DLG === me) { (o.focus || ok).focus(); } }, 0);
        return me;
    }

    /* Before every other listener (the panel's Escape): a dialog takes Escape and keeps Tab inside itself. */
    document.addEventListener('keydown', function (e) {
        if (!DLG) { return; }
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            DLG.cancel();
            return;
        }
        if (e.key !== 'Tab') { return; }
        var f = focusables(DLG.box);
        if (!f.length) { e.preventDefault(); DLG.box.focus(); return; }
        var first = f[0], end = f[f.length - 1], at = document.activeElement;
        if (!DLG.box.contains(at)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && at === first) { e.preventDefault(); end.focus(); }
        else if (!e.shiftKey && at === end) { e.preventDefault(); first.focus(); }
    }, true);

    /* ------------------------------------------------------------------ one suggestion or question */

    function card(row, opts) {
        opts = opts || {};
        var box = el('article', {cls: 'iris-sg-card'});
        var bodyId = 'iris-sg-body-' + (++seq);
        var mode = 'view';          /* view | edit; `working` while a request is out */
        var working = false;
        var dirty = false;          /* an answer half typed */
        var expanded = !!(opts.expanded || opts.focus);
        var rawShown = false;
        var folded = {};            /* action places folded shut */
        var inputs = [];
        var errLine = null, body = null, toggle = null, form = null;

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
            setExpanded(true);
            if (errLine) { errLine.textContent = text; errLine.hidden = false; }
        }

        function busy() {
            working = true;
            box.setAttribute('data-working', '1');
            if (errLine) { errLine.hidden = true; }
            controls(false);
        }

        function setExpanded(on) {
            expanded = !!on;
            box.classList.toggle('iris-sg-expanded', expanded);
            box.setAttribute('data-expanded', expanded ? '1' : '0');
            if (body) { body.hidden = !expanded; }
            if (toggle) { toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false'); }
        }

        function accept(edits, skip) {
            busy();
            var b = {};
            if (edits) { b.edits = edits; }
            if (skip && skip.length) { b.skip = skip; }
            postJson(API + '/' + int(row.id) + '/accept', b).then(function (res) {
                if (res.ok && res.j && res.j.id) {
                    setRow(res.j);
                    toast(res.j.status === 'accepted', res.j.status === 'accepted'
                        ? (skip && skip.length ? 'Suggestion accepted: ' + plural(skip.length, 'action', 'actions') + ' left out.' : 'Suggestion accepted.')
                        : 'The suggestion was accepted, but an action failed.');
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

        /* Accept asks first: what will run, as it will run (with the edits), a bundle's actions each ticked. */
        function confirmAccept(edits) {
            var acts = row.actions || [];
            var many = acts.length > 1;
            var ticks = [];
            var note = el('p', {cls: 'iris-sg-dlg-note', role: 'status', text: 'Tick at least one action. To run none, dismiss the suggestion.', hidden: true});
            var list = el('ol', {cls: 'iris-sg-dlg-actions'}, acts.map(function (a, i) {
                var args = a.args && typeof a.args === 'object' ? a.args : {};
                var planned = edits && edits[i] ? Object.assign({}, args, edits[i]) : args;
                var head;
                if (many) {
                    var tid = 'iris-sg-pick-' + (++seq);
                    var cb = el('input', {type: 'checkbox', id: tid, checked: true, 'data-sg-pick': String(i)});
                    ticks.push(cb);
                    head = el('label', {'for': tid, cls: 'iris-sg-dlg-pick'}, [cb, el('span', {cls: 'iris-sg-alabel', text: actionLabel(a)})]);
                } else {
                    head = el('div', {cls: 'iris-sg-alabel', text: actionLabel(a)});
                }
                return el('li', {cls: 'iris-sg-dlg-action'}, [head, argsList(a, planned, row.refs)]);
            }));
            var d = dialog({
                title: 'Accept this suggestion?', lead: String(row.title || ''),
                content: [el('p', {cls: 'iris-sg-dlg-text', text: (many ? 'These actions run in order' : 'This runs') +
                                   ' as you, with your access' + (many ? '; the first that fails stops the rest. Untick an action to leave it out.' : '.')}),
                          list, note],
                confirm: many ? 'Run ' + plural(acts.length, 'action', 'actions') : 'Accept',
                onConfirm: function () {
                    var skip = [];
                    ticks.forEach(function (cb, i) { if (!cb.checked) { skip.push(i); } });
                    accept(edits, skip);
                }
            });
            ticks.forEach(function (cb) {
                cb.addEventListener('change', function () {
                    var n = ticks.filter(function (t) { return t.checked; }).length;
                    d.ok.disabled = !n;
                    d.ok.textContent = 'Run ' + plural(n, 'action', 'actions');
                    note.hidden = n > 0;
                });
            });
        }

        function confirmDismiss() {
            var rid = 'iris-sg-' + int(row.id) + '-reason';
            var reason = el('textarea', {id: rid, rows: '3', maxlength: '500', placeholder: 'Why it does not apply'});
            dialog({
                title: 'Dismiss this suggestion?', lead: String(row.title || ''),
                content: [el('div', {cls: 'iris-sg-field'}, [el('label', {'for': rid, text: 'Reason (optional)'}), reason]),
                          el('p', {cls: 'iris-sg-hint', text: 'The same suggestion is not offered again for 30 days.'})],
                confirm: 'Dismiss', danger: true, focus: reason,
                onConfirm: function () { dismiss(String(reason.value || '').trim()); }
            });
        }

        /* --- the row */

        function rowEl() {
            var st = STATUSES[row.status] ? row.status : 'open';
            var sev = SEVERITIES[row.severity] ? row.severity : null;
            var conf = confidenceOf(row);
            toggle = el('button', {type: 'button', cls: 'iris-sg-toggle', 'data-sg-act': 'toggle', 'aria-controls': bodyId,
                                   'aria-expanded': expanded ? 'true' : 'false', on: {click: function () { setExpanded(!expanded); }}}, [
                icon('chevron', 14, 'iris-sg-chev'),
                el('span', {cls: 'iris-sg-kicon'}, [icon(isQuestion(row) ? 'question' : 'lightbulb', 14)]),
                el('span', {cls: 'iris-sg-main'}, [
                    el('span', {cls: 'iris-sg-line1'}, [
                        el('span', {cls: 'iris-sg-title', text: String(row.title || '')}),
                        sev ? el('span', {cls: 'iris-sg-sev iris-sg-sev-' + sev, text: SEVERITIES[sev]}) : null,
                        conf !== null ? el('span', {cls: 'iris-sg-conf', title: 'How sure the workflow is', text: conf + '%'}) : null,
                        st !== 'open' ? el('span', {cls: 'iris-sg-st iris-sg-st-' + st, text: statusLabel(row)}) : null]),
                    el('span', {cls: 'iris-sg-snip', text: snippet(row)})])]);
            var kids = [toggle];
            if (opts.showEntity) {
                var et = kindOf(row.entity_type);
                var wf = row.workflow_name ? String(row.workflow_name) : (row.workflow_id ? '' : 'A deleted workflow');
                var label = et ? entityLabel(et, row.entity_id, row.entity_name) : '';
                kids.push(el('span', {cls: 'iris-sg-col iris-sg-col-wf', title: wf || null, text: wf || '—'}));
                kids.push(el('span', {cls: 'iris-sg-col iris-sg-col-ent'}, [et
                    ? el('a', {href: entityHref(et, row.entity_id), cls: 'iris-sg-entity', title: label, text: label})
                    : el('span', {cls: 'iris-sg-muted', text: 'No case or alert'})]));
                kids.push(el('span', {cls: 'iris-sg-col iris-sg-col-date', title: utc(row.created_at) || null, text: day(row.created_at)}));
            }
            kids.push(rowControls());
            return el('div', {cls: 'iris-sg-row'}, kids);
        }

        function rowControls() {
            var out = el('span', {cls: 'iris-sg-ctl'});
            if (row.status === 'open' && !isQuestion(row) && mode === 'view') {
                out.appendChild(el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-btn-primary iris-sg-btn-sm', 'data-sg-act': 'accept',
                                              title: 'Do what it suggests, as you', on: {click: function () { confirmAccept(null); }}},
                                   [icon('check', 13), 'Accept']));
                out.appendChild(el('button', {type: 'button', cls: 'iris-sg-iconbtn', 'data-sg-act': 'dismiss', 'aria-label': 'Dismiss',
                                              title: 'Dismiss', on: {click: confirmDismiss}}, [icon('x', 15)]));
            } else if (askable(row)) {
                out.appendChild(el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-btn-sm', 'data-sg-act': 'open-answer', text: 'Answer',
                                              on: {click: function () {
                                                  setExpanded(true);
                                                  var f = form && form.querySelector('input, select, textarea');
                                                  if (f) { f.focus(); }
                                              }}}));
            }
            return out;
        }

        /* --- the unfolded part */

        function meta() {
            var bits = [];
            var conf = confidenceOf(row);
            var kind = isQuestion(row) ? 'Question' : 'Suggested action';
            bits.push(el('span', {cls: 'iris-sg-kind', text: row.status === 'test' ? 'Dry run · ' + kind.toLowerCase() : kind}));
            if (conf !== null) { bits.push(el('span', {text: conf + '% confidence'})); }
            if (row.workflow_name) { bits.push(el('span', {text: 'From ' + String(row.workflow_name)})); }
            if (row.created_at) { bits.push(el('span', {text: utc(row.created_at)})); }
            if (askable(row) && row.expires_at) { bits.push(el('span', {text: 'Expires ' + utc(row.expires_at)})); }
            if (opts.manager && row.run_open === true && int(row.workflow_id) && int(row.run_id)) {
                bits.push(el('a', {cls: 'iris-sg-whylink', target: '_blank', rel: 'noopener',
                                   href: EDITOR + '?workflow=' + int(row.workflow_id) + '&tab=runs&run=' + int(row.run_id),
                                   title: 'The run that made it: what each step read and what the AI answered'}, ['Why?', icon('link', 11)]));
            }
            var out = el('div', {cls: 'iris-sg-meta'});
            bits.forEach(function (b, i) { if (i) { out.appendChild(el('span', {cls: 'iris-sg-dot', text: '·'})); } out.appendChild(b); });
            return out;
        }

        function about() {
            var et = kindOf(row.entity_type);
            if (!opts.showEntity || !et) { return null; }
            return el('p', {cls: 'iris-sg-about'}, ['About ', el('a', {href: entityHref(et, row.entity_id), cls: 'iris-sg-about-link',
                                                                       text: entityLabel(et, row.entity_id, row.entity_name)})]);
        }

        function cited() {
            var et = kindOf(row.entity_type);
            var others = (row.refs || []).filter(function (r) {
                return r && REFS[r.type] && !(r.type === et && int(r.id) === int(row.entity_id));
            });
            if (!others.length) { return null; }
            return el('p', {cls: 'iris-sg-refs', text: 'Cites ' + others.map(function (r) { return refName(row.refs, r.type, r.id); }).join(', ')});
        }

        function proposed(editing) {
            inputs = [];
            var acts = row.actions || [];
            var results = Array.isArray(row.results) ? row.results : [];
            var wrap = el('div', {cls: 'iris-sg-proposed'}, [
                el('div', {cls: 'iris-sg-plabel'}, [icon('wrench', 12), acts.length > 1 ? 'Proposed actions' : 'Proposed action'])]);
            wrap.appendChild(el('ol', {cls: 'iris-sg-actions'}, acts.map(function (a, i) {
                var fields = Array.isArray(a.fields) ? a.fields : [];
                var args = a.args && typeof a.args === 'object' ? a.args : {};
                var res = results[i] && typeof results[i] === 'object' ? results[i] : null;
                var shown = res && res.args && typeof res.args === 'object' ? res.args : args;
                var shut = !editing && !!folded[i];
                var inner = el('div', {cls: 'iris-sg-ainner', id: bodyId + '-a' + i});
                inner.hidden = shut;
                var fold = el('button', {type: 'button', cls: 'iris-sg-afold', 'data-sg-act': 'fold', 'aria-controls': inner.id,
                                         'aria-expanded': shut ? 'false' : 'true'}, [icon('chevron', 12, 'iris-sg-chev'),
                                                                                    el('span', {cls: 'iris-sg-alabel', text: actionLabel(a)})]);
                fold.addEventListener('click', function () {
                    folded[i] = !folded[i];
                    inner.hidden = folded[i];
                    fold.setAttribute('aria-expanded', folded[i] ? 'false' : 'true');
                });
                if (editing) {
                    var mine = {};
                    inputs.push(mine);
                    fields.forEach(function (f) { inner.appendChild(fieldInput(f, args[f.name], i, mine)); });
                } else {
                    inner.appendChild(argsList(a, shown, row.refs));
                }
                if (res && RESULTS[res.status]) {
                    inner.appendChild(el('div', {cls: 'iris-sg-result iris-sg-result-' + res.status}, [
                        el('strong', {text: RESULTS[res.status]}), res.message ? ' - ' + String(res.message) : '']));
                }
                return el('li', {cls: 'iris-sg-action' + (shut ? '' : ' iris-sg-aopen')}, [fold, inner]);
            })));
            var raw = el('pre', {cls: 'iris-sg-raw', id: bodyId + '-raw', text: JSON.stringify(acts.map(function (a) {
                return {type: a.type, args: a.args && typeof a.args === 'object' ? a.args : {}};
            }), null, 2)});
            raw.hidden = !rawShown;
            var rawLabel = el('span', {text: (rawShown ? 'Hide' : 'Show') + ' the raw tool call'});
            var rawBtn = el('button', {type: 'button', cls: 'iris-sg-rawbtn', 'data-sg-act': 'raw', 'aria-controls': raw.id,
                                       'aria-expanded': rawShown ? 'true' : 'false'}, [icon('code', 12), rawLabel]);
            rawBtn.addEventListener('click', function () {
                rawShown = !rawShown;
                raw.hidden = !rawShown;
                rawBtn.setAttribute('aria-expanded', rawShown ? 'true' : 'false');
                rawLabel.textContent = (rawShown ? 'Hide' : 'Show') + ' the raw tool call';
            });
            wrap.appendChild(rawBtn);
            wrap.appendChild(raw);
            return wrap;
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
            if (value === undefined || value === '') { return null; }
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
            form = el('form', {cls: 'iris-sg-form', novalidate: true});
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
            if (row.status === 'open' || (row.status === 'test' && !row.decided_at)) { return null; }
            var who = row.decided_by_name ? String(row.decided_by_name) : null;
            var when = utc(row.decided_at);
            var by = (who ? ' by ' + who : '') + (when ? ', ' + when : '');
            var text;
            if (row.status === 'dismissed') {
                text = 'Dismissed' + by + (row.dismiss_reason ? ': ' + String(row.dismiss_reason) : '');
            } else if (row.status === 'expired') {
                text = 'Expired' + (when ? ', ' + when : '');
            } else if (isQuestion(row)) {
                text = 'Answered' + by;
            } else {
                var results = row.results || [];
                var done = results.filter(function (r) { return r && r.status === 'done'; }).length;
                var left = results.filter(function (r) { return r && r.status === 'skipped'; }).length;
                text = (row.status === 'failed' ? 'Accepted, ' + done + ' of ' + plural(results.length, 'action', 'actions') + ' done'
                                                : 'Accepted' + (left ? ', ' + plural(left, 'action', 'actions') + ' left out' : '')) + by;
            }
            return el('p', {cls: 'iris-sg-decided', text: text});
        }

        function buttons() {
            if (row.status !== 'open' || isQuestion(row)) { return null; }
            if (mode === 'edit') {
                return el('div', {cls: 'iris-sg-btns'}, [
                    el('button', {type: 'button', cls: 'iris-sg-btn iris-sg-btn-primary', 'data-sg-act': 'accept-edits', text: 'Accept with these changes',
                                  on: {click: function () { confirmAccept(edits()); }}}),
                    el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'cancel', text: 'Cancel', on: {click: function () { mode = 'view'; draw(); }}})]);
            }
            return el('div', {cls: 'iris-sg-btns'}, [
                el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'edit', text: 'Edit and accept',
                              title: 'Change the values first', on: {click: function () { mode = 'edit'; draw(); }}})]);
        }

        function bodyEl() {
            body = el('div', {cls: 'iris-sg-body', id: bodyId});
            body.hidden = !expanded;
            body.appendChild(meta());
            var ab = about();
            if (ab) { body.appendChild(ab); }
            if (row.status === 'test') {
                body.appendChild(el('p', {cls: 'iris-sg-testnote', text: 'Left by a test run: shown for review only, it can never be accepted.'}));
            }
            if (row.rationale) { body.appendChild(el('p', {cls: 'iris-sg-why', text: String(row.rationale)})); }
            form = null;
            if (isQuestion(row)) {
                body.appendChild(askable(row) ? questionForm() : answered());
            } else {
                body.appendChild(proposed(mode === 'edit'));
            }
            var refs = cited();
            if (refs) { body.appendChild(refs); }
            var d = decided();
            if (d) { body.appendChild(d); }
            errLine = el('p', {cls: 'iris-sg-err', role: 'alert', hidden: true});
            body.appendChild(errLine);
            var b = buttons();
            if (b) { body.appendChild(b); }
            return body;
        }

        function draw() {
            box.textContent = '';
            box.className = 'iris-sg-card iris-sg-' + (isQuestion(row) ? 'question' : 'action') +
                (row.status === 'open' ? ' iris-sg-open' : (row.status === 'test' ? ' iris-sg-test' : ' iris-sg-done')) +
                (opts.focus ? ' iris-sg-focus' : '') + (opts.showEntity ? ' iris-sg-wide' : '');
            box.setAttribute('data-suggestion-id', String(int(row.id)));
            box.setAttribute('data-status', STATUSES[row.status] ? row.status : 'open');
            box.setAttribute('data-mode', mode);
            box.appendChild(rowEl());
            box.appendChild(bodyEl());
            setExpanded(expanded || mode === 'edit');
        }

        box.isEditing = function () { return mode !== 'view' || working || dirty; };
        box.row = function () { return row; };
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
        D.title = el('div', {cls: 'iris-sg-dtitle', id: 'iris-sg-dtitle', text: 'Suggestions'});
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
            if (!D.open || DLG || e.key !== 'Escape') { return; }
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
        D.title.textContent = 'Suggestions';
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
        var mySeq = ++D.seq;
        if (reset) { D.next = null; }
        var url = API + '?entity_type=' + D.type + '&entity_id=' + D.id + '&status=' + D.tab + '&limit=' + PAGE +
            (!reset && D.next ? '&before=' + int(D.next) : '');
        if (reset && !D.list.childNodes.length) { D.list.appendChild(el('p', {cls: 'iris-sg-empty', text: 'Loading…'})); }
        getJson(url).then(function (res) {
            if (mySeq !== D.seq || !D.open) { return; }
            if (!res.ok || !res.j || !Array.isArray(res.j.suggestions)) {
                if (reset) { D.list.textContent = ''; D.cards = []; }
                D.list.appendChild(el('p', {cls: 'iris-sg-empty', text: errorText(res, 'The suggestions could not be loaded.')}));
                D.more.hidden = true;
                return;
            }
            var rows = res.j.suggestions;
            var manager = res.j.manager === true;
            if (reset) {
                D.list.textContent = '';
                D.cards = [];
                if (focusRow && !rows.some(function (r) { return int(r.id) === int(focusRow.id); }) &&
                        (D.tab === 'decided') === (focusRow.status !== 'open')) {
                    rows = [focusRow].concat(rows);
                }
            }
            rows.forEach(function (r) {
                var c = card(r, {focus: D.focus && int(r.id) === D.focus, manager: manager, onDecided: decidedHere});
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
            if (mySeq !== D.seq) { return; }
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
        if (!D || !D.open || D.type !== type || D.id !== id || D.tab !== 'open' || editing() || DLG) { return; }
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

    var TAB_STATUS = {review: 'review', open: 'open', test: 'test', accepted: 'accepted,failed', dismissed: 'dismissed',
                      expired: 'expired', all: 'all'};
    var SECTIONS = [
        ['open', 'Needs a decision', 'Accept, answer or dismiss them.'],
        ['test', 'From dry runs', 'Left by test runs in the workflow editor: shown for review only, nothing can be accepted.'],
        ['resolved', 'Resolved', '']];

    function sectionKey(row) { return row.status === 'open' ? 'open' : (row.status === 'test' ? 'test' : 'resolved'); }

    function inbox(root, state) {
        if (!root) { return; }
        state = state && typeof state === 'object' ? state : {};
        var manager = state.manager === true;
        var q = function (sel) { return root.querySelector(sel); };
        var tabs = Array.prototype.slice.call(root.querySelectorAll('[data-sg-status]'));
        var fWf = q('#iris-sg-f-workflow'), fAbout = q('#iris-sg-f-about'), fSev = q('#iris-sg-f-severity'), fMine = q('#iris-sg-f-mine');
        var resetBtn = q('#iris-sg-reset'), refresh = q('#iris-sg-refresh'), count = q('#iris-sg-count'), note = q('#iris-sg-inbox-note');
        var list = q('#iris-sg-inbox-list'), more = q('#iris-sg-inbox-more');
        var DEFAULTS = {status: 'review', workflow: 0, about: '', severity: '', mine: false};
        var F = Object.assign({}, DEFAULTS);
        var known = {};             /* workflow id -> name, for the filter */
        (Array.isArray(state.workflows) ? state.workflows : []).forEach(function (w) {
            var id = int(w && w.id);
            if (id) { known[id] = String(w.name || 'Workflow #' + id); }
        });
        var S = {next: null, seq: 0, loading: false, ids: {}, cards: []};
        var params = new URLSearchParams(window.location.search);
        var focus = /^\d{1,18}$/.test(params.get('suggestion') || '') ? parseInt(params.get('suggestion'), 10) : 0;

        var secs = {};
        var empty = el('div', {cls: 'iris-sg-ibox', id: 'iris-sg-inbox-empty', hidden: true});
        list.textContent = '';
        list.appendChild(empty);
        SECTIONS.forEach(function (s) {
            var n = el('span', {cls: 'iris-sg-secn'});
            var head = el('div', {cls: 'iris-sg-sechead'}, [el('h2', {cls: 'iris-sg-sectitle', text: s[1]}), n,
                                                            s[2] ? el('span', {cls: 'iris-sg-sechint', text: s[2]}) : null]);
            var items = el('div', {cls: 'iris-sg-secitems'});
            var sec = el('section', {cls: 'iris-sg-sec', id: 'iris-sg-sec-' + s[0], 'data-section': s[0], hidden: true}, [head, items]);
            secs[s[0]] = {el: sec, head: head, n: n, items: items};
            list.appendChild(sec);
        });

        function filtered() {
            return F.status !== DEFAULTS.status || !!F.workflow || !!F.about || !!F.severity || F.mine;
        }

        function url(cursor) {
            var st = TAB_STATUS[F.status] || 'review';
            if (F.status === 'all' && manager) { st = 'all,test'; }
            return API + '?status=' + encodeURIComponent(st) + (F.workflow ? '&workflow_id=' + int(F.workflow) : '') +
                (ABOUT[F.about] ? '&about=' + F.about : '') + (SEVERITIES[F.severity] ? '&severity=' + F.severity : '') +
                (F.mine ? '&mine=1' : '') + '&limit=' + INBOX_PAGE + (cursor ? '&before=' + int(cursor) : '');
        }

        function drawTabs() {
            tabs.forEach(function (t) {
                var on = t.getAttribute('data-sg-status') === F.status;
                t.classList.toggle('iris-sg-seg-on', on);
                t.setAttribute('aria-selected', on ? 'true' : 'false');
                t.setAttribute('tabindex', on ? '0' : '-1');
                if (on) { list.setAttribute('aria-labelledby', t.id); }
            });
        }

        function drawWorkflows() {
            var ids = Object.keys(known).map(int).filter(Boolean);
            if (F.workflow && ids.indexOf(F.workflow) < 0) { known[F.workflow] = 'Workflow #' + F.workflow; ids.push(F.workflow); }
            ids.sort(function (a, b) { return known[a].localeCompare(known[b]) || a - b; });
            fWf.textContent = '';
            fWf.appendChild(el('option', {value: '', text: 'All workflows'}));
            ids.forEach(function (id) { fWf.appendChild(el('option', {value: String(id), text: known[id]})); });
            fWf.value = F.workflow ? String(F.workflow) : '';
        }

        function drawSections() {
            var shown = SECTIONS.filter(function (s) { return secs[s[0]].items.childNodes.length; }).map(function (s) { return s[0]; });
            SECTIONS.forEach(function (s) {
                var x = secs[s[0]], n = x.items.childNodes.length;
                x.el.hidden = !n;
                x.head.hidden = !(shown.length > 1 || s[0] !== 'open');
                x.n.textContent = String(n);
            });
        }

        function drawCount() {
            var rows = S.cards.map(function (c) { return c.row(); });
            var open = rows.filter(function (r) { return r.status === 'open'; }).length;
            var tests = rows.filter(function (r) { return r.status === 'test'; }).length;
            count.textContent = S.loading && !rows.length ? '' : rows.length + (S.next ? '+' : '') + ' shown' +
                (open ? ' · ' + open + ' open' : '') + (tests ? ' · ' + tests + ' from dry runs' : '');
            resetBtn.hidden = !filtered();
        }

        function drawEmpty(message) {
            empty.textContent = '';
            if (S.cards.length) { empty.hidden = true; return; }
            empty.hidden = false;
            if (message) {
                empty.appendChild(el('p', {cls: 'iris-sg-empty', text: message}));
                empty.appendChild(el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'retry', text: 'Try again', on: {click: function () { load(true); }}}));
            } else if (S.loading) {
                empty.appendChild(el('p', {cls: 'iris-sg-empty', text: 'Loading…'}));
            } else if (!filtered()) {
                empty.appendChild(icon('checks', 30, 'iris-sg-bigico'));
                empty.appendChild(el('p', {cls: 'iris-sg-caught', text: 'All caught up'}));
                empty.appendChild(el('p', {cls: 'iris-sg-empty', text: 'Nothing left to review on the cases and alerts you can open. Press Refresh to look again.'}));
            } else {
                empty.appendChild(icon('lightbulb', 30, 'iris-sg-bigico'));
                empty.appendChild(el('p', {cls: 'iris-sg-empty', text: 'No suggestions match these filters.'}));
                empty.appendChild(el('button', {type: 'button', cls: 'iris-sg-btn', 'data-sg-act': 'reset-filters', text: 'Reset the filters', on: {click: resetAll}}));
            }
        }

        function place(c) {
            var r = c.row();
            var items = secs[sectionKey(r)].items;
            var id = int(r.id);
            var before = Array.prototype.filter.call(items.childNodes, function (n) { return n !== c && int(n.getAttribute('data-suggestion-id')) < id; })[0];
            items.insertBefore(c, before || null);
        }

        function add(r) {
            var id = int(r.id);
            if (!id || S.ids[id]) { return; }
            S.ids[id] = true;
            var wid = int(r.workflow_id);
            if (wid && r.workflow_name && !known[wid]) { known[wid] = String(r.workflow_name); }
            var c = card(r, {showEntity: true, manager: manager, focus: focus && id === focus,
                             onDecided: function () { place(c); drawSections(); drawCount(); }});
            S.cards.push(c);
            place(c);
        }

        function clear() {
            S.ids = {};
            S.cards = [];
            SECTIONS.forEach(function (s) { secs[s[0]].items.textContent = ''; });
        }

        function load(reset) {
            var mySeq = ++S.seq;
            var cursor = reset ? null : S.next;
            S.loading = true;
            refresh.disabled = true;
            refresh.classList.add('iris-sg-spin');
            if (reset) { clear(); S.next = null; drawSections(); drawEmpty(); drawCount(); }
            more.hidden = true;
            getJson(url(cursor)).then(function (res) {
                if (mySeq !== S.seq) { return null; }
                if (!res.ok || !res.j || !Array.isArray(res.j.suggestions)) { return {error: errorText(res, 'The suggestions could not be loaded.')}; }
                var rows = res.j.suggestions;
                var nextBefore = res.j.next_before ? int(res.j.next_before) : null;
                if (!reset || !focus || rows.some(function (r) { return int(r.id) === focus; })) { return {rows: rows, next: nextBefore}; }
                /* the one a link names comes first, unfolded, whatever the filters say */
                return getJson(API + '/' + focus).then(function (one) {
                    if (one.ok && one.j && one.j.id) { note.hidden = true; return {rows: [one.j].concat(rows), next: nextBefore}; }
                    note.textContent = errorText(one, 'That suggestion is not one you can open.');
                    note.hidden = false;
                    return {rows: rows, next: nextBefore};
                }, function () { return {rows: rows, next: nextBefore}; });
            }).then(function (got) {
                if (!got || mySeq !== S.seq) { return; }
                S.loading = false;
                refresh.disabled = false;
                refresh.classList.remove('iris-sg-spin');
                if (got.error) {
                    if (reset) { clear(); }
                    drawSections();
                    drawEmpty(got.error);
                    drawCount();
                    return;
                }
                got.rows.forEach(add);
                S.next = got.next;
                more.hidden = !S.next;
                drawWorkflows();
                drawSections();
                drawEmpty();
                drawCount();
                if (reset && focus) {
                    var hit = list.querySelector('[data-suggestion-id="' + focus + '"]');
                    if (hit && hit.scrollIntoView) { hit.scrollIntoView({block: 'center'}); }
                }
            }).catch(function () {
                if (mySeq !== S.seq) { return; }
                S.loading = false;
                refresh.disabled = false;
                refresh.classList.remove('iris-sg-spin');
                drawSections();
                drawEmpty('The suggestions could not be loaded.');
                drawCount();
            });
        }

        function setStatus(key, moveFocus) {
            if (!TAB_STATUS[key] || (key === 'test' && !manager)) { return; }
            F.status = key;
            drawTabs();
            if (moveFocus) {
                var t = tabs.filter(function (x) { return x.getAttribute('data-sg-status') === key; })[0];
                if (t) { t.focus(); }
            }
            load(true);
        }

        function resetAll() {
            F = Object.assign({}, DEFAULTS);
            fAbout.value = '';
            fSev.value = '';
            fMine.checked = false;
            drawTabs();
            drawWorkflows();
            load(true);
        }

        tabs.forEach(function (t, i) {
            t.addEventListener('click', function () { if (t.getAttribute('data-sg-status') !== F.status) { setStatus(t.getAttribute('data-sg-status')); } });
            t.addEventListener('keydown', function (e) {
                var step = e.key === 'ArrowRight' ? 1 : (e.key === 'ArrowLeft' ? -1 : 0);
                if (e.key === 'Home' || e.key === 'End') { step = 0; }
                var to = e.key === 'Home' ? 0 : (e.key === 'End' ? tabs.length - 1 : (step ? (i + step + tabs.length) % tabs.length : -1));
                if (to < 0) { return; }
                e.preventDefault();
                setStatus(tabs[to].getAttribute('data-sg-status'), true);
            });
        });
        fWf.addEventListener('change', function () { F.workflow = /^\d{1,18}$/.test(fWf.value) ? parseInt(fWf.value, 10) : 0; load(true); });
        fAbout.addEventListener('change', function () { F.about = ABOUT[fAbout.value] ? fAbout.value : ''; load(true); });
        fSev.addEventListener('change', function () { F.severity = SEVERITIES[fSev.value] ? fSev.value : ''; load(true); });
        fMine.addEventListener('change', function () { F.mine = fMine.checked === true; load(true); });
        resetBtn.addEventListener('click', resetAll);
        refresh.addEventListener('click', function () { load(true); });
        more.addEventListener('click', function () { if (!S.loading && S.next) { load(false); } });
        if (window.IntersectionObserver) {
            new IntersectionObserver(function (entries) {
                if (entries.some(function (e) { return e.isIntersecting; }) && !S.loading && S.next && !more.hidden) { load(false); }
            }, {rootMargin: '200px'}).observe(more);
        }
        drawTabs();
        drawWorkflows();
        load(true);
    }

    window.IrisSuggestions = {open: open, close: close, watch: watch, preview: preview, inbox: inbox, card: card,
                              refresh: refreshCounts, utc: utc};
})();
