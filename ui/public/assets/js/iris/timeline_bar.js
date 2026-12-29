/* IRIS-NG 2026-12-28: the timeline page's Timelines bar (window.IrisTimelineBar).
 *
 * A rail on the left edge of the timeline with two tabs. Timelines opens the bar's panel:
 *   MAIN (Master)   every event of the case - picking it shows them all
 *   named timelines each a set of the case's events; tick one or more to show only their events
 *   Working         opens the working timeline's panel
 *   Fields          (Search view only) each field's values with their counts; a click adds the value to the search
 * Analysis (2026-12-29) opens the timeline analysis panel (#iris-ai-tl-panel, the page's own) beside it. The analysis
 * keeps refreshing while closed: its tab spins while it runs, shows a dot for a new analysis not yet opened in this
 * browser (the newest one opened is kept per case) and a red dot when the last run failed (the page's
 * irisTimelineAi announces each state with an iris:tlai-state event).
 *
 * Full access adds, renames, recolours, reorders and deletes timelines, and drops events from the Search view on one
 * (a drop moves them; with Alt it adds them). Each drawer's open / closed state is kept in this browser (the analysis
 * closed until opened once). Reads #iris-tl-data (the page's first state); talks to /api/v2/cases/<id>/timelines.
 */
(function () {
    'use strict';
    var C = window.IrisTimelineSearchCore;
    var B = {};
    var OPEN_KEY = 'irisTlBarOpen';
    var FIELDS_KEY = 'irisTlFieldsOpen';
    var AI_KEY = 'irisTlAiOpen';
    var SEEN_KEY = 'irisTlAiSeen:';
    var S = {
        ready: false, data: null, selected: [], view: 'cards', open: false, fields: null, query: '',
        fieldClauses: [], fieldsMore: {}, menuFor: null, renaming: null, adding: false, busy: false,
        aiOpen: false, ai: null, aiNew: false, aiFailed: false
    };
    var root = null;

    function vocab() { return (S.data && S.data.vocab) || {}; }
    /* a name's longest length as the page writes it: whole digits, else 64 - never the value as it came: the
       vocabulary is the page's own text (code scanning #65) */
    function nameMax() { return C.whole(vocab().name_max, 0) || 64; }
    function caseId() { return S.data ? S.data.case_id : null; }
    function canEdit() { return !!(S.data && S.data.can_edit); }
    function timelines() { return (S.data && S.data.timelines) || []; }
    function byId(id) {
        var list = timelines();
        for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } }
        return null;
    }
    function csrf() {
        var el = document.getElementById('csrf_token');
        return el ? el.value : '';
    }
    function say(kind, msg) {
        if (kind === 'error' && typeof window.notify_error === 'function') { window.notify_error(msg); return; }
        if (kind === 'ok' && typeof window.notify_success === 'function') { window.notify_success(msg); }
    }

    function api(method, path, body) {
        var opts = { method: method, credentials: 'same-origin', headers: { 'Accept': 'application/json' } };
        if (body !== undefined) {
            if (method === 'POST') { body = Object.assign({ csrf_token: csrf() }, body); }
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        return fetch('/api/v2/cases/' + caseId() + path, opts).then(function (r) {
            if (r.status === 204) { return { ok: true, status: 204, data: null }; }
            return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; },
                                 function () { return { ok: r.ok, status: r.status, data: null }; });
        });
    }
    function failed(res, what) {
        var msg = (res && res.data && res.data.message) || (what + ' failed (' + (res ? res.status : 'no answer') + ')');
        say('error', msg);
    }

    function readData() {
        var el = document.getElementById('iris-tl-data');
        if (!el) { return null; }
        try { return JSON.parse(el.textContent); } catch (e) { return null; }
    }

    function knownIds(ids) {
        return C.wholeNumbers(ids).filter(function (id) { return byId(id) !== null; });
    }

    function init() {
        if (S.ready) { return true; }
        S.data = readData();
        if (!S.data) { return false; }
        S.ready = true;
        var url = C.readUrl(window.location.search);
        S.selected = knownIds(url.tl);
        S.view = url.view;
        try { S.open = window.localStorage.getItem(OPEN_KEY) === '1'; } catch (e) { S.open = false; }
        try { S.aiOpen = window.localStorage.getItem(AI_KEY) === '1'; } catch (e) { S.aiOpen = false; }
        root = document.getElementById('iris-tlbar');
        if (root) {
            render();
            wire();
        }
        applyOpen();
        place();
        /* the analysis may have announced a state before this bar existed */
        var tlai = window.irisTimelineAi;
        if (tlai && typeof tlai.state === 'function') { aiState(tlai.state()); }
        return true;
    }

    /* ------------------------------------------------------------------ geometry */

    function place() {
        var panel = document.querySelector('.main-panel');
        var left = panel ? Math.round(panel.getBoundingClientRect().left) : 250;
        var value = (left + 6) + 'px';
        var rootStyle = document.documentElement.style;
        if (rootStyle.getPropertyValue('--iris-tlbar-left') !== value) { rootStyle.setProperty('--iris-tlbar-left', value); }
    }

    function tab(which) { return root ? root.querySelector('.iris-tlbar-rail[data-rail="' + which + '"]') : null; }

    function applyOpen() {
        /* folded for space (timeline_layout.js, while the content would keep less than its floor) wins over the kept
           choice; without the rail (no #iris-tlbar) the analysis panel cannot be opened, so it shows */
        var open = !!S.open && !S.spaceFold;
        var aiOpen = !!S.aiOpen || !root;
        document.body.classList.toggle('iris-tlbar-open', open);
        document.body.classList.toggle('iris-tlai-open', aiOpen);
        if (root) {
            var rail = tab('timelines');
            var panel = root.querySelector('.iris-tlbar-panel');
            if (rail) {
                rail.setAttribute('aria-expanded', open ? 'true' : 'false');
                rail.title = open ? 'Hide the timelines' : 'Show the timelines';
            }
            if (panel) { panel.hidden = !open; }
            var airail = tab('analysis');
            if (airail) { airail.setAttribute('aria-expanded', aiOpen ? 'true' : 'false'); }
        }
        aiMark();
        if (typeof window.irisTimelineSyncFixedTops === 'function') { window.irisTimelineSyncFixedTops(); }
        document.dispatchEvent(new CustomEvent('iris:tl-layout'));
    }

    B.setOpen = function (open) {
        S.open = !!open;
        S.spaceFold = false;   /* opened (or closed) by hand: that holds until the space runs short again */
        try { window.localStorage.setItem(OPEN_KEY, S.open ? '1' : '0'); } catch (e) { /* private mode */ }
        closeMenu();
        applyOpen();
        if (S.open && root) {
            var first = root.querySelector('.iris-tlbar-row');
            if (first) { first.focus(); }
        } else if (root) {
            var rail = tab('timelines');
            if (rail) { rail.focus(); }
        }
    };
    B.isOpen = function () { return !!S.open; };

    /* ------------------------------------------------------------------ the analysis drawer */

    /* The newest analysis opened in this browser is kept per case, by its generated_at (a string the server wrote,
       only ever compared); a ready one with another stamp, shown while the drawer is closed, is new. */
    function seenKey() {
        var id = C.whole(caseId(), 0);
        return id > 0 ? SEEN_KEY + id : null;
    }
    function seenAt() {
        var k = seenKey();
        if (!k) { return ''; }
        try { return window.localStorage.getItem(k) || ''; } catch (e) { return ''; }
    }
    function markSeen(at) {
        var k = seenKey();
        if (!k || !at) { return; }
        try { window.localStorage.setItem(k, at); } catch (e) { /* private mode */ }
    }

    /* d = {state: 'loading' | 'ready' | 'empty' | 'error', at}: the analysis panel's state as irisTimelineAi drew it */
    function aiState(d) {
        if (!d || ['loading', 'ready', 'empty', 'error'].indexOf(d.state) < 0) { return; }
        var at = typeof d.at === 'string' && d.at ? d.at.slice(0, 64) : null;
        S.ai = { state: d.state, at: at };
        if (d.state === 'ready') {
            if (S.aiOpen) { markSeen(at); S.aiNew = false; } else { S.aiNew = !!at && at !== seenAt(); }
            S.aiFailed = false;
        } else if (d.state === 'error') {
            S.aiFailed = !S.aiOpen;
        } else if (d.state === 'empty') {
            S.aiNew = false;
            S.aiFailed = false;
        }
        aiMark();
    }
    B.aiState = function () {
        return { open: !!S.aiOpen, state: S.ai ? S.ai.state : null, isNew: !!S.aiNew, failed: !!S.aiFailed };
    };

    /* the Analysis tab's mark: a spinner while the analysis runs, else a dot for a failed or a new one; its words for
       a screen reader in the tab, after its label */
    function aiMark() {
        var airail = tab('analysis');
        if (!airail) { return; }
        var kind = S.ai && S.ai.state === 'loading' ? 'busy' : (S.aiFailed ? 'failed' : (S.aiNew ? 'new' : ''));
        var words = kind === 'busy' ? 'analysing' : kind === 'failed' ? 'the last analysis failed' : kind === 'new' ? 'a new analysis' : '';
        var mark = airail.querySelector('.iris-tlbar-aimark');
        if (mark) {
            mark.className = 'iris-tlbar-aimark' + (kind ? ' is-' + kind : '');
            mark.hidden = !kind;
        }
        var say = airail.querySelector('.iris-tlbar-aisay');
        if (say) { say.textContent = words ? ', ' + words : ''; }
        airail.title = (S.aiOpen || !root ? 'Hide the timeline analysis' : 'Show the timeline analysis') + (words ? ' (' + words + ')' : '');
    }

    B.setAiOpen = function (open) {
        S.aiOpen = !!open;
        try { window.localStorage.setItem(AI_KEY, S.aiOpen ? '1' : '0'); } catch (e) { /* private mode */ }
        if (S.aiOpen) {
            /* opened: whatever it shows has been seen */
            if (S.ai && S.ai.state === 'ready') { markSeen(S.ai.at); }
            S.aiNew = false;
            S.aiFailed = false;
        }
        applyOpen();
        var to = S.aiOpen ? document.getElementById('iris-ai-tl-panel') : tab('analysis');
        if (to && typeof to.focus === 'function') { to.focus({ preventScroll: true }); }
    };
    B.isAiOpen = function () { return !!S.aiOpen; };
    /* Folded while space is short (timeline_layout.js): the kept open / closed choice is left as it is, and the bar
       opens again once the fold is lifted; opening it by hand in between is honoured (setOpen clears the fold). */
    B.foldForSpace = function (fold) {
        fold = !!fold;
        if (!!S.spaceFold === fold) { return; }
        S.spaceFold = fold;
        closeMenu();
        applyOpen();
    };
    B.isFoldedForSpace = function () { return !!S.spaceFold; };

    /* ------------------------------------------------------------------ render */

    var CHEV_R = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
    var CHEV_L = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
    var PLUS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    var DOTS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    var MINUS = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';

    function help(key) {
        /* the key written out, so the glossary checker reads it */
        if (!window.IrisHelp || typeof window.IrisHelp.icon !== 'function') { return ''; }
        if (key === 'timeline.timelines') { return window.IrisHelp.icon('timeline.timelines'); }
        if (key === 'timeline.fields') { return window.IrisHelp.icon('timeline.fields'); }
        return '';
    }

    function wtCount() {
        var el = document.getElementById('iris-wt-toggle-count');
        var n = el ? parseInt(el.textContent, 10) : NaN;
        return isNaN(n) ? null : n;
    }

    function rowHtml(t) {
        var sel = S.selected.indexOf(t.id) >= 0;
        var id = C.whole(t.id, 0);   /* the id as markup carries it (the list may be the page's first state, #65) */
        var name = S.renaming === t.id
            ? '<input type="text" class="iris-tlbar-input" data-rename="' + id + '" maxlength="' + nameMax() +
              '" value="' + C.esc(t.name) + '" aria-label="New name for ' + C.esc(t.name) + '">'
            : '<span class="iris-tlbar-name" title="' + C.esc(t.name) + '">' + C.esc(t.name) + '</span>';
        return '<div class="iris-tlbar-row' + (sel ? ' is-sel' : '') + '" role="listitem" tabindex="0" data-tl="' + id +
            '" data-drop="' + id + '" aria-current="' + (sel ? 'true' : 'false') + '">' +
            '<input type="checkbox" class="iris-tlbar-tick" data-act="tick" tabindex="-1"' + (sel ? ' checked' : '') +
            ' aria-label="Show the events of ' + C.esc(t.name) + '">' +
            '<span class="iris-tlbar-dot" style="background:' + C.safeColor(t.color) + '"></span>' + name +
            '<span class="iris-tlbar-count">' + (parseInt(t.count, 10) || 0) + '</span>' +
            (canEdit() ? '<button type="button" class="iris-tlbar-more" data-act="menu" data-tl="' + id +
                '" title="Timeline actions" aria-label="Actions for ' + C.esc(t.name) + '" aria-haspopup="menu">' + DOTS + '</button>' : '') +
            '</div>';
    }

    function listHtml() {
        var mainSel = S.selected.length === 0;
        var main = (S.data && S.data.main && parseInt(S.data.main.count, 10)) || 0;
        var html = '<div class="iris-tlbar-row iris-tlbar-main' + (mainSel ? ' is-sel' : '') +
            '" role="listitem" tabindex="0" data-tl="main" data-drop="main" aria-current="' + (mainSel ? 'true' : 'false') + '">' +
            '<span class="iris-tlbar-mainmark" aria-hidden="true"></span>' +
            '<span class="iris-tlbar-name">MAIN <span class="iris-tlbar-sub">Master</span></span>' +
            '<span class="iris-tlbar-count">' + main + '</span></div>';
        timelines().forEach(function (t) { html += rowHtml(t); });
        if (S.adding) {
            html += '<div class="iris-tlbar-row iris-tlbar-addrow"><span class="iris-tlbar-dot" style="background:#94a3b8"></span>' +
                '<input type="text" class="iris-tlbar-input" data-add="1" maxlength="' + nameMax() +
                '" placeholder="Timeline name" aria-label="New timeline name"></div>';
        } else if (!timelines().length) {
            html += '<div class="iris-tlbar-empty">' + (canEdit() ? 'No named timeline yet: + makes one.' : 'No named timeline yet.') + '</div>';
        }
        var wt = wtCount();
        html += '<div class="iris-tlbar-sep" role="presentation"></div>' +
            '<div class="iris-tlbar-row iris-tlbar-working" role="listitem" tabindex="0" data-act="working" title="Open the working timeline">' +
            '<span class="iris-tlbar-wtmark" aria-hidden="true"></span><span class="iris-tlbar-name">Working</span>' +
            '<span class="iris-tlbar-count" data-wt-count="1">' + (wt === null ? '' : wt) + '</span></div>';
        return html;
    }

    function render() {
        if (!root) { return; }
        var n = S.selected.length;
        root.innerHTML =
            '<div class="iris-tlbar-rails">' +
            '<button type="button" class="iris-tlbar-rail" data-act="rail" data-rail="timelines" aria-expanded="false"' +
            ' aria-controls="iris-tlbar-panel" title="Show the timelines">' + CHEV_R + '<span class="iris-tlbar-rail-label">Timelines</span>' +
            (n ? '<span class="iris-tlbar-rail-n" title="' + n + ' timeline' + (n === 1 ? '' : 's') + ' ticked">' + n + '</span>' : '') +
            '</button>' +
            '<button type="button" class="iris-tlbar-rail" data-act="rail" data-rail="analysis" aria-expanded="false"' +
            ' aria-controls="iris-ai-tl-panel" title="Show the timeline analysis">' + CHEV_R +
            '<span class="iris-tlbar-rail-label">Analysis</span><span class="iris-tlbar-aimark" aria-hidden="true" hidden></span>' +
            '<span class="visually-hidden iris-tlbar-aisay"></span></button>' +
            '</div>' +
            '<div class="iris-tlbar-panel" id="iris-tlbar-panel" hidden>' +
            '<div class="iris-tlbar-head"><span class="iris-tlbar-title">Timelines</span>' + help('timeline.timelines') +
            '<span class="iris-tlbar-grow"></span>' +
            (canEdit() ? '<button type="button" class="iris-tlbar-btn" data-act="add" title="New timeline" aria-label="New timeline">' + PLUS + '</button>' : '') +
            '<button type="button" class="iris-tlbar-btn" data-act="close" title="Hide the timelines" aria-label="Hide the timelines">' + CHEV_L + '</button></div>' +
            '<div class="iris-tlbar-list" role="list" aria-label="Timelines">' + listHtml() + '</div>' +
            '<div class="iris-tlbar-fields"' + (S.view === 'search' ? '' : ' hidden') + '>' + fieldsHtml() + '</div>' +
            '</div>';
        applyOpen();
        var input = root.querySelector('.iris-tlbar-input');
        if (input) { input.focus(); if (input.select) { input.select(); } }
    }

    function fieldsOpenSet() {
        try {
            var v = JSON.parse(window.localStorage.getItem(FIELDS_KEY) || 'null');
            if (Array.isArray(v)) { return v.filter(function (x) { return typeof x === 'string'; }); }
        } catch (e) { /* nothing kept */ }
        return (vocab().field_order || []).slice(0, 3);
    }

    function fieldsHtml() {
        var f = S.fields;
        S.fieldClauses = [];
        var html = '<div class="iris-tlbar-head iris-tlbar-fhead"><span class="iris-tlbar-title">Fields</span>' + help('timeline.fields') + '</div>';
        if (!f) { return html + '<div class="iris-tlbar-empty">Search to see the values.</div>'; }
        var open = fieldsOpenSet(), labels = vocab().field_labels || {};
        (vocab().field_order || []).forEach(function (field) {
            var block = f[field];
            if (!block) { return; }
            var isOpen = open.indexOf(field) >= 0, values = block.values || [];
            var more = !!S.fieldsMore[field], shown = more ? values : values.slice(0, 8);
            var max = values.reduce(function (m, v) { return Math.max(m, v.count || 0); }, 0) || 1;
            html += '<div class="iris-tlbar-field' + (isOpen ? ' is-open' : '') + '">' +
                '<button type="button" class="iris-tlbar-fbtn" data-act="field" data-field="' + C.esc(field) + '" aria-expanded="' +
                (isOpen ? 'true' : 'false') + '">' + (isOpen ? CHEV_R.replace('m9 18 6-6-6-6', 'm6 9 6 6 6-6') : CHEV_R) +
                '<span>' + C.esc(labels[field] || field) + '</span><span class="iris-tlbar-count">' + (parseInt(block.distinct, 10) || 0) + '</span></button>';
            if (isOpen) {
                if (!values.length) { html += '<div class="iris-tlbar-fnone">No value</div>'; }
                shown.forEach(function (v) {
                    var i = S.fieldClauses.push(v.clause) - 1;
                    var state = C.clauseState(S.query, v.clause);
                    var label = (v.value === null || v.value === undefined || v.value === '') ? '(none)' : String(v.value);
                    html += '<div class="iris-tlbar-fval' + (state ? ' is-' + state : '') + '">' +
                        '<button type="button" class="iris-tlbar-fpick" data-act="fpick" data-fc="' + i + '" title="' +
                        C.esc(state === 'include' ? 'Take it out of the search' : 'Add to the search: ' + v.clause) + '">' +
                        '<span class="iris-tlbar-fbar" style="width:' + Math.round(100 * (v.count || 0) / max) + '%"></span>' +
                        '<span class="iris-tlbar-fname">' + C.esc(label) + '</span><span class="iris-tlbar-count">' + (parseInt(v.count, 10) || 0) + '</span></button>' +
                        '<button type="button" class="iris-tlbar-fnot" data-act="fnot" data-fc="' + i + '" title="Leave these out" aria-label="Leave ' +
                        C.esc(label) + ' out">' + MINUS + '</button></div>';
                });
                if (values.length > 8) {
                    html += '<button type="button" class="iris-tlbar-fmore" data-act="fmore" data-field="' + C.esc(field) + '">' +
                        (more ? 'Show fewer' : 'Show all ' + values.length) + '</button>';
                }
            }
            html += '</div>';
        });
        return html;
    }

    function renderFields() {
        if (!root) { return; }
        var box = root.querySelector('.iris-tlbar-fields');
        if (!box) { return; }
        box.hidden = S.view !== 'search';
        box.innerHTML = fieldsHtml();
    }

    function renderList() {
        if (!root) { render(); return; }
        var list = root.querySelector('.iris-tlbar-list');
        if (!list) { render(); return; }
        list.innerHTML = listHtml();
        var rail = tab('timelines');
        if (rail) {
            var old = rail.querySelector('.iris-tlbar-rail-n');
            if (old) { old.remove(); }
            if (S.selected.length) {
                var n = document.createElement('span');
                n.className = 'iris-tlbar-rail-n';
                n.textContent = String(S.selected.length);
                rail.appendChild(n);
            }
        }
        var input = list.querySelector('.iris-tlbar-input');
        if (input) { input.focus(); if (input.select) { input.select(); } }
    }

    /* ------------------------------------------------------------------ selection */

    function changed() {
        var url = C.readUrl(window.location.search);
        url.tl = S.selected.slice();
        var next = window.location.href.split(/[?#]/)[0] + C.writeUrl(window.location.search, url) + window.location.hash;
        try { window.history.replaceState(window.history.state, '', next); } catch (e) { /* file: page */ }
        renderList();
        document.dispatchEvent(new CustomEvent('iris:tl-select', { detail: { ids: S.selected.slice() } }));
        if (S.view === 'cards' && typeof window.apply_filtering === 'function') { window.apply_filtering(); }
    }

    B.selectedIds = function () {
        if (!S.ready) { init(); }
        return S.selected.slice();
    };
    B.select = function (ids) {
        S.selected = knownIds(ids);
        changed();
    };
    function pickRow(tl, additive) {
        if (tl === 'main') { S.selected = []; changed(); return; }
        var id = parseInt(tl, 10);
        if (!byId(id)) { return; }
        var at = S.selected.indexOf(id);
        if (additive) {
            if (at >= 0) { S.selected.splice(at, 1); } else { S.selected.push(id); }
        } else {
            S.selected = (at >= 0 && S.selected.length === 1) ? [] : [id];
        }
        changed();
    }

    /* ------------------------------------------------------------------ changes */

    B.reload = function () {
        if (!S.ready) { return Promise.resolve(); }
        return api('GET', '/timelines').then(function (res) {
            if (!res.ok || !res.data) { return; }
            S.data.main = res.data.main;
            S.data.timelines = res.data.timelines || [];
            var before = S.selected.length;
            S.selected = knownIds(S.selected);
            renderList();
            if (S.selected.length !== before) { changed(); }
            document.dispatchEvent(new CustomEvent('iris:tl-list', { detail: { timelines: timelines() } }));
        });
    };
    B.timelines = function () { return timelines().slice(); };
    B.canEdit = canEdit;
    B.nameOf = function (id) {
        if (id === null || id === 'main') { return 'MAIN'; }
        var t = byId(id);
        return t ? t.name : 'timeline #' + id;
    };

    function create(name) {
        if (S.busy) { return; }
        S.busy = true;
        api('POST', '/timelines', { name: name }).then(function (res) {
            S.busy = false;
            if (!res.ok) { failed(res, 'Adding the timeline'); return; }
            S.adding = false;
            S.data.timelines = timelines().concat([res.data]);
            renderList();
            document.dispatchEvent(new CustomEvent('iris:tl-list', { detail: { timelines: timelines() } }));
        }, function () { S.busy = false; say('error', 'Adding the timeline failed'); });
    }

    function update(id, body, done) {
        api('PUT', '/timelines/' + id, body).then(function (res) {
            if (!res.ok) { failed(res, 'Changing the timeline'); renderList(); return; }
            var list = timelines();
            for (var i = 0; i < list.length; i++) { if (list[i].id === id) { list[i] = res.data; } }
            if (done) { done(); }
            renderList();
            document.dispatchEvent(new CustomEvent('iris:tl-list', { detail: { timelines: timelines() } }));
        });
    }

    function reorder(id, step) {
        var list = timelines().slice();
        var at = -1;
        for (var i = 0; i < list.length; i++) { if (list[i].id === id) { at = i; } }
        var to = at + step;
        if (at < 0 || to < 0 || to >= list.length) { return; }
        var moved = list.splice(at, 1)[0];
        list.splice(to, 0, moved);
        /* write each position that differs from its place */
        var calls = [];
        list.forEach(function (t, k) {
            if (t.position !== k) { calls.push(api('PUT', '/timelines/' + t.id, { position: k })); }
        });
        Promise.all(calls).then(function (results) {
            var bad = results.filter(function (r) { return !r.ok; });
            if (bad.length) { failed(bad[0], 'Moving the timeline'); }
            B.reload();
        });
    }

    function remove(id) {
        var t = byId(id);
        if (!t) { return; }
        var ask = typeof window.swal === 'function'
            ? window.swal({ title: 'Delete the timeline "' + t.name + '"?',
                            text: 'Its ' + t.count + ' event' + (t.count === 1 ? '' : 's') + ' stay in the case and on MAIN.',
                            icon: 'warning', buttons: true, dangerMode: true })
            : Promise.resolve(window.confirm('Delete the timeline "' + t.name + '"? Its events stay in the case.'));
        ask.then(function (yes) {
            if (!yes) { return; }
            api('DELETE', '/timelines/' + id).then(function (res) {
                if (!res.ok) { failed(res, 'Deleting the timeline'); return; }
                say('ok', 'Timeline deleted');
                B.reload();
            });
        });
    }

    /* ------------------------------------------------------------------ the row menu */

    function closeMenu() {
        S.menuFor = null;
        var m = root ? root.querySelector('.iris-tlbar-menu') : null;
        if (m) { m.remove(); }
    }

    function openMenu(btn, id) {
        closeMenu();
        var t = byId(id);
        if (!t || !root) { return; }
        S.menuFor = id;
        var list = timelines(), at = list.indexOf(t);
        var sw = (vocab().palette || []).map(function (c, k) {
            var safe = C.safeColor(c);
            return '<button type="button" class="iris-tlbar-swatch' + (safe.toLowerCase() === String(t.color).toLowerCase() ? ' is-on' : '') +
                '" role="menuitemradio" data-act="color" data-color="' + k + '" style="background:' + safe + '" aria-label="Colour ' + (k + 1) + '"></button>';
        }).join('');
        var m = document.createElement('div');
        m.className = 'iris-tlbar-menu';
        m.setAttribute('role', 'menu');
        m.innerHTML = '<button type="button" role="menuitem" data-act="rename">Rename</button>' +
            '<div class="iris-tlbar-swatches" role="group" aria-label="Colour">' + sw + '</div>' +
            '<button type="button" role="menuitem" data-act="up"' + (at <= 0 ? ' disabled' : '') + '>Move up</button>' +
            '<button type="button" role="menuitem" data-act="down"' + (at >= list.length - 1 ? ' disabled' : '') + '>Move down</button>' +
            '<button type="button" role="menuitem" class="is-danger" data-act="delete">Delete</button>';
        var panel = root.querySelector('.iris-tlbar-panel');
        panel.appendChild(m);
        var pr = panel.getBoundingClientRect(), br = btn.getBoundingClientRect();
        m.style.top = Math.round(br.bottom - pr.top + panel.scrollTop + 2) + 'px';
        var first = m.querySelector('button');
        if (first) { first.focus(); }
    }

    /* ------------------------------------------------------------------ drops */

    function hasEvents(e) {
        var types = e.dataTransfer && e.dataTransfer.types;
        return !!types && Array.prototype.indexOf.call(types, C.MIME) >= 0;
    }

    function drop(target, ids, mode) {
        var tid = target === 'main' ? null : parseInt(target, 10);
        if (tid !== null && !byId(tid)) { return; }
        var body = C.assignBody(ids, tid, mode, S.selected);
        api('POST', '/timelines/assign', body).then(function (res) {
            if (!res.ok) { failed(res, 'Moving the events'); return; }
            say('ok', C.assignMessage(res.data, B.nameOf(tid)));
            B.reload();
            document.dispatchEvent(new CustomEvent('iris:tl-assigned', { detail: res.data }));
        });
    }
    B.assign = function (ids, targetId, mode) {
        var body = C.assignBody(ids, targetId, mode, S.selected);
        return api('POST', '/timelines/assign', body).then(function (res) {
            if (!res.ok) { failed(res, 'Changing the timelines'); return res; }
            say('ok', C.assignMessage(res.data, B.nameOf(targetId)));
            B.reload();
            document.dispatchEvent(new CustomEvent('iris:tl-assigned', { detail: res.data }));
            return res;
        });
    };

    /* ------------------------------------------------------------------ fields */

    B.setFields = function (fields, query) {
        S.fields = fields || null;
        S.query = query || '';
        renderFields();
    };
    B.setQuery = function (query) {
        S.query = query || '';
        renderFields();
    };
    B.setView = function (view) {
        S.view = view === 'search' ? 'search' : 'cards';
        renderFields();
    };

    function toggleFieldOpen(field) {
        var open = fieldsOpenSet(), at = open.indexOf(field);
        if (at >= 0) { open.splice(at, 1); } else { open.push(field); }
        try { window.localStorage.setItem(FIELDS_KEY, JSON.stringify(open)); } catch (e) { /* private mode */ }
        renderFields();
        var btn = root.querySelector('.iris-tlbar-fbtn[data-field="' + field.replace(/[^a-z_]/g, '') + '"]');
        if (btn) { btn.focus(); }
    }

    /* ------------------------------------------------------------------ events */

    function onClick(e) {
        var el = e.target.closest('[data-act], .iris-tlbar-row[data-tl]');
        if (!el || !root.contains(el)) {
            if (S.menuFor !== null && !e.target.closest('.iris-tlbar-menu')) { closeMenu(); }
            return;
        }
        var act = el.getAttribute('data-act');
        if (S.menuFor !== null && !el.closest('.iris-tlbar-menu') && act !== 'menu') { closeMenu(); }
        if (act === 'rail') {
            /* a tab opens its drawer, or closes it when open (a bar folded for space opens: by hand) */
            if (el.getAttribute('data-rail') === 'analysis') { B.setAiOpen(!S.aiOpen); } else { B.setOpen(!(S.open && !S.spaceFold)); }
            return;
        }
        if (act === 'close') { B.setOpen(false); return; }
        if (act === 'add') { S.adding = true; S.renaming = null; renderList(); return; }
        if (act === 'working') {
            if (window.irisWorkingTimeline && typeof window.irisWorkingTimeline.togglePanel === 'function') {
                window.irisWorkingTimeline.togglePanel();
            }
            return;
        }
        if (act === 'menu') {
            e.preventDefault();
            var mid = parseInt(el.getAttribute('data-tl'), 10);
            if (S.menuFor === mid) { closeMenu(); } else { openMenu(el, mid); }
            return;
        }
        if (act === 'rename') { S.renaming = S.menuFor; closeMenu(); renderList(); return; }
        if (act === 'color') {
            var k = parseInt(el.getAttribute('data-color'), 10), pal = vocab().palette || [];
            var cid = S.menuFor;
            closeMenu();
            if (cid !== null && pal[k]) { update(cid, { color: C.safeColor(pal[k]) }); }
            return;
        }
        if (act === 'up' || act === 'down') { var rid = S.menuFor; closeMenu(); reorder(rid, act === 'up' ? -1 : 1); return; }
        if (act === 'delete') { var did = S.menuFor; closeMenu(); remove(did); return; }
        if (act === 'tick') {
            e.stopPropagation();
            var row = el.closest('.iris-tlbar-row');
            pickRow(row.getAttribute('data-tl'), true);
            return;
        }
        if (act === 'field') { toggleFieldOpen(el.getAttribute('data-field')); return; }
        if (act === 'fmore') {
            var fm = el.getAttribute('data-field');
            S.fieldsMore[fm] = !S.fieldsMore[fm];
            renderFields();
            return;
        }
        if (act === 'fpick' || act === 'fnot') {
            var clause = S.fieldClauses[parseInt(el.getAttribute('data-fc'), 10)];
            if (clause && window.IrisTimelineSearch) { window.IrisTimelineSearch.toggleClause(clause, act === 'fnot'); }
            return;
        }
        if (el.classList.contains('iris-tlbar-row') && el.hasAttribute('data-tl')) {
            if (e.target.closest('input.iris-tlbar-input')) { return; }
            pickRow(el.getAttribute('data-tl'), e.ctrlKey || e.metaKey);
        }
    }

    function onKey(e) {
        var t = e.target;
        if (t.classList && t.classList.contains('iris-tlbar-input')) {
            if (e.key === 'Escape') { e.preventDefault(); S.adding = false; S.renaming = null; renderList(); return; }
            if (e.key === 'Enter') {
                e.preventDefault();
                var v = t.value.replace(/\s+/g, ' ').trim();
                if (t.hasAttribute('data-add')) {
                    if (v) { create(v); } else { S.adding = false; renderList(); }
                } else {
                    var id = parseInt(t.getAttribute('data-rename'), 10), cur = byId(id);
                    if (!v || (cur && v === cur.name)) { S.renaming = null; renderList(); return; }
                    update(id, { name: v }, function () { S.renaming = null; });
                }
            }
            return;
        }
        if (e.key === 'Escape') {
            if (S.menuFor !== null) { var back = root.querySelector('.iris-tlbar-more[data-tl="' + S.menuFor + '"]'); closeMenu(); if (back) { back.focus(); } return; }
        }
        if ((e.key === 'Enter' || e.key === ' ') && t.classList && t.classList.contains('iris-tlbar-row')) {
            e.preventDefault();
            if (t.getAttribute('data-act') === 'working') { onClick({ target: t, preventDefault: function () {}, stopPropagation: function () {} }); return; }
            pickRow(t.getAttribute('data-tl'), e.ctrlKey || e.metaKey || e.key === ' ');
            return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && t.classList && t.classList.contains('iris-tlbar-row')) {
            e.preventDefault();
            var rows = Array.prototype.slice.call(root.querySelectorAll('.iris-tlbar-list .iris-tlbar-row[tabindex]'));
            var at = rows.indexOf(t), next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
            if (next) { next.focus(); }
        }
    }

    function onBlur(e) {
        var t = e.target;
        if (!(t.classList && t.classList.contains('iris-tlbar-input'))) { return; }
        /* leaving the field without Enter keeps nothing */
        setTimeout(function () {
            if (!root.contains(document.activeElement) || !document.activeElement.classList.contains('iris-tlbar-input')) {
                if (S.adding || S.renaming !== null) { S.adding = false; S.renaming = null; renderList(); }
            }
        }, 150);
    }

    function onDragOver(e) {
        var row = e.target.closest('[data-drop]');
        if (!row || !canEdit() || !hasEvents(e)) { return; }
        e.preventDefault();
        e.dataTransfer.dropEffect = C.dropMode(e) === 'add' ? 'copy' : 'move';
        root.querySelectorAll('.is-drop').forEach(function (x) { if (x !== row) { x.classList.remove('is-drop'); } });
        row.classList.add('is-drop');
    }
    function onDragLeave(e) {
        var row = e.target.closest('[data-drop]');
        if (row && !row.contains(e.relatedTarget)) { row.classList.remove('is-drop'); }
    }
    function onDrop(e) {
        var row = e.target.closest('[data-drop]');
        root.querySelectorAll('.is-drop').forEach(function (x) { x.classList.remove('is-drop'); });
        if (!row || !canEdit() || !hasEvents(e)) { return; }
        e.preventDefault();
        var ids = C.decodeDrag(e.dataTransfer.getData(C.MIME));
        if (!ids) { return; }
        drop(row.getAttribute('data-drop'), ids, C.dropMode(e));
    }

    function wire() {
        root.addEventListener('click', onClick);
        root.addEventListener('keydown', onKey);
        root.addEventListener('focusout', onBlur);
        root.addEventListener('dragover', onDragOver);
        root.addEventListener('dragleave', onDragLeave);
        root.addEventListener('drop', onDrop);
        document.addEventListener('click', function (e) {
            if (S.menuFor !== null && root && !root.contains(e.target)) { closeMenu(); }
        });
        window.addEventListener('resize', place);
        if (window.ResizeObserver) {
            var panel = document.querySelector('.main-panel');
            if (panel) { new window.ResizeObserver(place).observe(panel); }
        }
        document.addEventListener('iris:timeline-changed', function () { B.reload(); });
        document.addEventListener('iris:tlai-state', function (e) { aiState(e.detail); });
        var aiClose = document.getElementById('iris-ai-tl-close');
        if (aiClose) { aiClose.addEventListener('click', function () { B.setAiOpen(false); }); }
        var wt = document.getElementById('iris-wt-toggle-count');
        if (wt && window.MutationObserver) {
            new window.MutationObserver(function () {
                var cell = root.querySelector('[data-wt-count]'), n = wtCount();
                if (cell) { cell.textContent = n === null ? '' : String(n); }
            }).observe(wt, { childList: true, characterData: true, subtree: true });
        }
    }

    B.init = init;
    window.IrisTimelineBar = B;
    init();
})();
