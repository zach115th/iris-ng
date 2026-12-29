/* IRIS-NG 2026-12-28: the timeline page's Search view (window.IrisTimelineSearch).
 *
 * A second view of the case's timeline beside the Cards: a search box read on the server
 * (GET /api/v2/cases/<id>/timeline/search - field:value, is:, verdict:, AND / OR / NOT, quotes, ranges),
 * a time range, a histogram (drag across bars to zoom, double-click one), and a table of events that
 * unfold, can be selected, and dragged onto a timeline in the Timelines bar. The Cards view is untouched:
 * this file only hides it while Search is shown.
 */
(function () {
    'use strict';
    var C = window.IrisTimelineSearchCore;
    var Bar = window.IrisTimelineBar;
    var T = {};
    var S = {
        view: 'cards', q: '', searchedQ: '', order: 'asc', range: 'all', from: '', to: '', gen: 0,
        events: [], next: null, total: null, hist: null, fields: null, clauses: [], error: null,
        loading: false, searched: false, selected: [], lastClicked: null, expanded: {}, rowClauses: [],
        cardsSel: null, helpOpen: false, menu: null, drag: null
    };
    var el = {};

    function data() {
        var n = document.getElementById('iris-tl-data');
        try { return n ? JSON.parse(n.textContent) : null; } catch (e) { return null; }
    }
    var D = data() || {};
    var V = D.vocab || {};
    /* a number of the vocabulary as the page writes it: whole digits, else the default (0 too, as `V.x || d` did) -
       never the value as it came: the vocabulary is the page's own text (code scanning #65) */
    function vnum(v, fallback) { return C.whole(v, 0) || fallback; }
    function caseId() { return D.case_id; }
    function canEdit() { return !!D.can_edit; }
    function say(kind, msg) {
        if (kind === 'error' && typeof window.notify_error === 'function') { window.notify_error(msg); return; }
        if (kind === 'ok' && typeof window.notify_success === 'function') { window.notify_success(msg); }
    }
    function $id(id) { return document.getElementById(id); }

    /* ------------------------------------------------------------------ state <-> address */

    function writeUrl() {
        var next = window.location.href.split(/[?#]/)[0] + C.writeUrl(window.location.search, {
            view: S.view, q: S.view === 'search' ? S.q : '', tl: Bar ? Bar.selectedIds() : [], order: S.order,
            range: S.range, from: S.from, to: S.to
        }) + window.location.hash;
        try { window.history.replaceState(window.history.state, '', next); } catch (e) { /* file: page */ }
    }

    function normalLocal(v) {
        /* a datetime-local value (UTC here) -> YYYY-MM-DDTHH:MM:SS, '' when it is not one */
        var m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?/.exec(String(v || ''));
        return m ? m[1] + (m[2] || ':00') : '';
    }

    function range() {
        if (S.range === 'custom') {
            return { start: S.from ? S.from + 'Z' : null, end: S.to ? S.to + 'Z' : null };
        }
        return C.presetRange(S.range, V.presets || [], Date.now());
    }

    /* ------------------------------------------------------------------ requests */

    function get(params) {
        return fetch('/api/v2/cases/' + caseId() + '/timeline/search?' + params.toString(),
                     { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
            .then(function (r) {
                return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; },
                                     function () { return { ok: false, status: r.status, data: null }; });
            }, function () { return { ok: false, status: 0, data: null }; });
    }

    function buckets() {
        var w = el.hist ? el.hist.getBoundingClientRect().width : 0;
        return Math.max(10, Math.min(V.histogram_max || 200, Math.floor((w || 960) / 12)));
    }

    function params() {
        var p = new URLSearchParams();
        p.set('q', S.q);
        p.set('order', S.order);
        p.set('limit', String(vnum(V.page_size, 200)));
        var tl = Bar ? Bar.selectedIds() : [];
        if (tl.length) { p.set('timelines', tl.join(',')); }
        var r = range();
        if (r && r.start) { p.set('start', r.start); }
        if (r && r.end) { p.set('end', r.end); }
        return p;
    }

    function run(keep) {
        var gen = ++S.gen;
        S.q = el.q ? el.q.value : S.q;
        S.loading = true;
        renderFoot();
        var p = params();
        p.set('histogram', '1');
        p.set('fields', '1');
        p.set('buckets', String(buckets()));
        writeUrl();
        return get(p).then(function (res) {
            if (gen !== S.gen) { return; }
            S.loading = false;
            S.searched = true;
            S.searchedQ = S.q;
            if (!res.ok || !res.data || !Array.isArray(res.data.events)) {
                S.events = []; S.next = null; S.total = null; S.hist = null; S.fields = null; S.clauses = [];
                S.error = { message: (res.data && res.data.message) || ('The search failed (' + res.status + ')'),
                            at: res.data && res.data.query_error ? res.data.query_error : null };
                S.selected = [];
                render();
                if (Bar) { Bar.setFields(null, S.q); }
                if (S.error.at && el.q) {
                    el.q.classList.add('is-invalid');
                    try { el.q.focus(); el.q.setSelectionRange(S.error.at.start, Math.max(S.error.at.end, S.error.at.start + 1)); } catch (e) { /* not focusable */ }
                }
                return;
            }
            var d = res.data;
            S.error = null;
            if (el.q) { el.q.classList.remove('is-invalid'); }
            S.events = d.events;
            S.next = d.next_cursor || null;
            S.total = typeof d.total === 'number' ? d.total : null;
            S.hist = d.histogram || null;
            S.fields = d.fields || null;
            S.clauses = Array.isArray(d.clauses) ? d.clauses : [];
            var shown = S.events.map(function (e) { return e.event_id; });
            S.selected = keep ? S.selected.filter(function (id) { return shown.indexOf(id) >= 0; }) : [];
            if (!keep) { S.expanded = {}; }
            render();
            if (Bar) { Bar.setFields(S.fields, S.q); }
        });
    }
    T.run = function () { return run(false); };
    T.refresh = function () { return S.view === 'search' && S.searched ? run(true) : Promise.resolve(); };

    function more() {
        if (!S.next || S.loading) { return; }
        var gen = S.gen, p = params();
        p.set('cursor', S.next);
        S.loading = true;
        renderFoot();
        get(p).then(function (res) {
            if (gen !== S.gen) { return; }
            S.loading = false;
            if (!res.ok || !res.data || !Array.isArray(res.data.events)) {
                say('error', (res.data && res.data.message) || 'Loading more failed');
                renderFoot();
                return;
            }
            var have = {};
            S.events.forEach(function (e) { have[e.event_id] = true; });
            res.data.events.forEach(function (e) { if (!have[e.event_id]) { S.events.push(e); } });
            S.next = res.data.next_cursor || null;
            renderTable();
            renderFoot();
        });
    }

    /* ------------------------------------------------------------------ the search text */

    T.toggleClause = function (clause, exclude) {
        var text = el.q ? el.q.value : S.q;
        S.q = C.toggleClause(text, clause, !!exclude);
        if (el.q) { el.q.value = S.q; }
        if (S.view !== 'search') { setView('search'); return; }
        run(false);
    };
    T.query = function () { return el.q ? el.q.value : S.q; };

    /* ------------------------------------------------------------------ render */

    function render() {
        renderError();
        renderChips();
        renderHist();
        renderBulk();
        renderTable();
        renderFoot();
    }

    function renderError() {
        var box = el.error;
        if (!box) { return; }
        box.textContent = '';
        if (!S.error) { box.hidden = true; return; }
        box.hidden = false;
        var msg = document.createElement('div');
        msg.className = 'iris-tls-errmsg';
        msg.textContent = S.error.message;
        box.appendChild(msg);
        var at = S.error.at, q = S.searchedQ;
        if (at && typeof at.start === 'number' && q) {
            /* the search as typed, the faulty part marked - built as text, never as markup */
            var code = document.createElement('code');
            code.className = 'iris-tls-errq';
            var a = Math.max(0, Math.min(at.start, q.length)), b = Math.max(a, Math.min(at.end, q.length));
            var pre = document.createElement('span'), bad = document.createElement('mark'), post = document.createElement('span');
            pre.textContent = q.slice(0, a);
            bad.textContent = b > a ? q.slice(a, b) : ' ';
            post.textContent = q.slice(b);
            code.appendChild(pre); code.appendChild(bad); code.appendChild(post);
            box.appendChild(code);
        }
    }

    function renderChips() {
        var box = el.chips;
        if (!box) { return; }
        if (!S.clauses.length || S.error) { box.innerHTML = ''; box.hidden = true; return; }
        box.hidden = false;
        box.innerHTML = S.clauses.map(function (c, i) {
            return '<span class="iris-tls-qchip">' + C.esc(c.text) + '<button type="button" data-act="unchip" data-ci="' + i +
                '" aria-label="Take ' + C.esc(c.text) + ' out of the search">&times;</button></span>';
        }).join('') + '<button type="button" class="iris-tls-clear" data-act="clearq">Clear search</button>';
    }

    var SVGNS = 'http://www.w3.org/2000/svg';
    function renderHist() {
        var box = el.hist;
        if (!box) { return; }
        box.textContent = '';
        var h = S.hist;
        if (!h || S.error) { box.hidden = true; return; }
        box.hidden = false;
        var head = document.createElement('div');
        head.className = 'iris-tls-hhead';
        var n = document.createElement('span');
        n.className = 'iris-tls-hcount';
        n.textContent = (S.total === null ? h.total : S.total) + ' event' + ((S.total === null ? h.total : S.total) === 1 ? '' : 's');
        var hint = document.createElement('span');
        hint.className = 'iris-tls-hhint';
        hint.textContent = h.buckets && h.buckets.length ? 'drag to zoom \u00b7 double-click a bar' : '';
        var per = document.createElement('span');
        per.className = 'iris-tls-hper';
        per.textContent = C.perBar(h.interval);
        head.appendChild(n); head.appendChild(hint);
        if (S.range === 'custom') {
            var reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'iris-tls-hreset';
            reset.setAttribute('data-act', 'unzoom');
            reset.textContent = 'All time';
            head.appendChild(reset);
        }
        head.appendChild(per);
        box.appendChild(head);
        var bars = h.buckets || [];
        if (!bars.length) { return; }
        var max = bars.reduce(function (m, b) { return Math.max(m, b.count); }, 0) || 1;
        var W = 1000, H = 60, w = W / bars.length;
        var svg = document.createElementNS(SVGNS, 'svg');
        svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.setAttribute('class', 'iris-tls-svg');
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', 'Events over time, ' + C.perBar(h.interval));
        bars.forEach(function (b, i) {
            var r = document.createElementNS(SVGNS, 'rect');
            var bh = b.count ? Math.max(2, Math.round(H * b.count / max)) : 0;
            r.setAttribute('x', String(i * w + 0.5));
            r.setAttribute('y', String(H - bh));
            r.setAttribute('width', String(Math.max(0.5, w - 1)));
            r.setAttribute('height', String(bh));
            r.setAttribute('class', 'iris-tls-bar');
            r.setAttribute('data-i', String(i));
            var t = document.createElementNS(SVGNS, 'title');
            t.textContent = C.fmtUtc(b.start) + ' UTC \u00b7 ' + b.count + ' event' + (b.count === 1 ? '' : 's');
            r.appendChild(t);
            svg.appendChild(r);
            var hit = document.createElementNS(SVGNS, 'rect');
            hit.setAttribute('x', String(i * w));
            hit.setAttribute('y', '0');
            hit.setAttribute('width', String(w));
            hit.setAttribute('height', String(H));
            hit.setAttribute('class', 'iris-tls-hit');
            hit.setAttribute('data-i', String(i));
            var t2 = document.createElementNS(SVGNS, 'title');
            t2.textContent = t.textContent;
            hit.appendChild(t2);
            svg.appendChild(hit);
        });
        var sel = document.createElementNS(SVGNS, 'rect');
        sel.setAttribute('class', 'iris-tls-hsel');
        sel.setAttribute('y', '0');
        sel.setAttribute('height', String(H));
        sel.setAttribute('width', '0');
        svg.appendChild(sel);
        box.appendChild(svg);
        var foot = document.createElement('div');
        foot.className = 'iris-tls-haxis';
        var a = document.createElement('span'), z = document.createElement('span');
        a.textContent = C.fmtUtc(h.start) + ' UTC';
        z.textContent = C.fmtUtc(h.end) + ' UTC';
        foot.appendChild(a); foot.appendChild(z);
        box.appendChild(foot);
    }

    function barIndex(svg, clientX) {
        var r = svg.getBoundingClientRect(), n = (S.hist && S.hist.buckets) ? S.hist.buckets.length : 0;
        if (!n || !r.width) { return -1; }
        return Math.max(0, Math.min(n - 1, Math.floor((clientX - r.left) / r.width * n)));
    }

    function zoomTo(i, j) {
        var r = C.bucketsRange(S.hist, i, j);
        if (!r) { return; }
        S.range = 'custom';
        S.from = r.start.replace(/Z$/, '');
        S.to = r.end.replace(/Z$/, '');
        syncRangeControls();
        run(false);
    }

    function verdictLabel(v) {
        var list = V.verdicts || [];
        for (var i = 0; i < list.length; i++) { if (list[i].value === v) { return list[i].label; } }
        return v || '';
    }
    var SHORT_VERDICT = { true_positive: 'tp', false_positive: 'fp', to_be_determined: 'tbd' };

    function rowColor(c) {
        return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(String(c || '')) ? String(c) : 'transparent';
    }

    function chip(kind, label, clause, extra) {
        var i = S.rowClauses.push(clause) - 1;
        return '<button type="button" class="iris-tls-chip iris-tls-chip-' + kind + (extra || '') + '" data-act="rclause" data-rc="' + i +
            '" title="Add to the search: ' + C.esc(clause) + '">' + C.esc(kind) + '=' + C.esc(label) + '</button>';
    }

    function tlName(id) { return Bar ? Bar.nameOf(id) : '#' + id; }
    function tlColor(id) {
        var list = Bar ? Bar.timelines() : [];
        for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return C.safeColor(list[i].color); } }
        return '#94a3b8';
    }

    function rowHtml(e) {
        var id = e.event_id, sel = S.selected.indexOf(id) >= 0, open = !!S.expanded[id];
        var chips = '';
        if (e.category) { chips += chip('category', e.category, 'category:' + C.quote(e.category)); }
        (e.tags || []).slice(0, 4).forEach(function (t) { chips += chip('tag', t, 'tag:' + C.quote(t)); });
        if ((e.tags || []).length > 4) { chips += '<span class="iris-tls-more">+' + (e.tags.length - 4) + '</span>'; }
        var dots = (e.timelines || []).map(function (t) {
            return '<span class="iris-tls-tldot" style="background:' + tlColor(t) + '" title="' + C.esc(tlName(t)) + '"></span>';
        }).join('');
        return '<div class="iris-tls-row' + (sel ? ' is-sel' : '') + (open ? ' is-open' : '') + '" role="row" data-ev="' + id + '"' +
            (canEdit() ? ' draggable="true"' : '') + ' style="--iris-tls-ev:' + rowColor(e.color) + '">' +
            '<div class="iris-tls-c-check" role="cell"><input type="checkbox" class="iris-tls-check" data-act="sel"' + (sel ? ' checked' : '') +
            ' aria-label="Select event ' + id + '"></div>' +
            '<div class="iris-tls-c-exp" role="cell"><button type="button" class="iris-tls-exp" data-act="exp" aria-expanded="' + (open ? 'true' : 'false') +
            '" aria-label="' + (open ? 'Fold' : 'Unfold') + ' event ' + id + '"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></div>' +
            '<div class="iris-tls-c-time" role="cell">' + C.esc(C.fmtUtc(e.date)) + '</div>' +
            '<div class="iris-tls-c-ev" role="cell"><div class="iris-tls-l1">' +
            (e.flagged ? '<i class="fas fa-flag text-warning iris-tls-flag" title="Flagged" aria-label="Flagged"></i>' : '') +
            '<span class="iris-tls-title">' + C.esc(e.title) + '</span>' + (dots ? '<span class="iris-tls-dots">' + dots + '</span>' : '') +
            '</div>' + (chips ? '<div class="iris-tls-l2">' + chips + '</div>' : '') +
            '</div></div>' + (open ? detailHtml(e) : '');
    }

    function renderMarkdown(text) {
        if (!text) { return ''; }
        try {
            if (typeof window.get_showdown_convert === 'function') { return window.get_showdown_convert().makeHtml(text); }
        } catch (err) { /* the escaped text below */ }
        return '<pre class="iris-tls-plain">' + C.esc(text) + '</pre>';
    }

    function detailHtml(e) {
        var kv = function (label, value) {
            return value ? '<div class="iris-tls-kv"><span class="iris-tls-k">' + label + '</span><span class="iris-tls-v">' + value + '</span></div>' : '';
        };
        var when = C.esc(C.fmtUtc(e.date)) + ' UTC';
        if (e.tz && e.tz !== '+00:00' && e.date_wtz) { when += ' <span class="iris-tls-dim">(' + C.esc(C.fmtUtc(e.date_wtz)) + ' ' + C.esc(e.tz) + ')</span>'; }
        var vshort = SHORT_VERDICT[e.verdict] || 'tbd';
        var assets = (e.assets || []).map(function (a) { return chip('asset', a.name, 'asset:' + C.quote(a.name)); }).join('');
        var iocs = (e.iocs || []).map(function (x) { return chip('ioc', x.value, 'ioc:' + C.quote(x.value)); }).join('');
        var tags = (e.tags || []).map(function (t) { return chip('tag', t, 'tag:' + C.quote(t)); }).join('');
        var tls = (e.timelines || []).map(function (t) {
            return chip('timeline', tlName(t), 'timeline:' + C.quote(tlName(t)));
        }).join('');
        var actions = (canEdit() ? '<button type="button" class="btn btn-sm btn-light" data-act="edit">Edit</button>' +
                '<button type="button" class="btn btn-sm btn-light" data-act="flag">' + (e.flagged ? 'Unflag' : 'Flag') + '</button>' : '') +
            '<button type="button" class="btn btn-sm btn-light" data-act="link">Copy link</button>' +
            '<button type="button" class="btn btn-sm btn-light" data-act="cards">Show in cards</button>';
        var cut = (e.content_truncated || e.raw_truncated)
            ? '<div class="iris-tls-cut">Shortened to ' + vnum(V.text_cap, 4000) + ' characters. <button type="button" class="iris-tls-link" data-act="full">Show all</button></div>' : '';
        return '<div class="iris-tls-detail" role="row" data-ev-detail="' + e.event_id + '"><div class="iris-tls-dgrid">' +
            kv('When', when) +
            kv('Event', '#' + e.event_id + (e.parent_id ? ' <span class="iris-tls-dim">child of #' + e.parent_id + '</span>' : '') +
               (e.children ? ' <span class="iris-tls-dim">' + e.children + ' child event' + (e.children === 1 ? '' : 's') + '</span>' : '')) +
            kv('Verdict', chip('verdict', verdictLabel(e.verdict), 'verdict:' + vshort)) +
            kv('Source', e.source ? chip('source', e.source, 'source:' + C.quote(e.source)) : '') +
            kv('Added by', e.user ? C.esc(e.user) + (e.added ? ' <span class="iris-tls-dim">' + C.esc(C.fmtUtc(e.added)) + ' UTC</span>' : '') : '') +
            kv('Assets', assets) + kv('IOCs', iocs) + kv('Tags', tags) + kv('Timelines', tls) +
            '</div>' +
            (e.content ? '<div class="iris-tls-desc">' + renderMarkdown(e.content) + '</div>' : '') +
            (e.raw ? '<div class="iris-tls-rawlabel">Raw</div><pre class="iris-tls-raw">' + C.esc(e.raw) + '</pre>' : '') + cut +
            '<div class="iris-tls-actions">' + actions + '</div></div>';
    }

    function renderTable() {
        var box = el.table;
        if (!box) { return; }
        S.rowClauses = [];
        if (S.error || !S.searched) { box.innerHTML = ''; return; }
        var all = S.events.length && S.events.every(function (e) { return S.selected.indexOf(e.event_id) >= 0; });
        var head = '<div class="iris-tls-head" role="row">' +
            '<div class="iris-tls-c-check" role="columnheader"><input type="checkbox" class="iris-tls-check" data-act="selall"' + (all ? ' checked' : '') +
            ' aria-label="Select every event shown"></div><div class="iris-tls-c-exp" role="columnheader"></div>' +
            '<div class="iris-tls-c-time" role="columnheader">Time (UTC)</div><div class="iris-tls-c-ev" role="columnheader">Event</div></div>';
        if (!S.events.length) {
            box.innerHTML = head + '<div class="iris-tls-none">No event matches.</div>';
            return;
        }
        box.innerHTML = head + S.events.map(rowHtml).join('');
    }

    function renderFoot() {
        var box = el.foot;
        if (!box) { return; }
        if (S.loading) { box.innerHTML = '<span class="iris-tls-dim">Searching\u2026</span>'; return; }
        if (!S.searched || S.error) { box.innerHTML = ''; return; }
        var total = S.total === null ? '?' : S.total;
        box.innerHTML = '<span>' + S.events.length + ' of ' + total + '</span>' +
            (S.next ? '<button type="button" class="btn btn-sm btn-light" data-act="more">Load ' + vnum(V.page_size, 200) + ' more</button>' : '');
    }

    function targetsHtml(mode) {
        var list = Bar ? Bar.timelines() : [];
        var html = mode === 'move' ? '<button type="button" role="menuitem" data-act="bulkdo" data-mode="move" data-tl="main">MAIN only <span class="iris-tls-dim">(off the named timelines)</span></button>' : '';
        list.forEach(function (t) {
            html += '<button type="button" role="menuitem" data-act="bulkdo" data-mode="' + mode + '" data-tl="' + C.whole(t.id, 0) + '">' +
                '<span class="iris-tls-tldot" style="background:' + C.safeColor(t.color) + '"></span>' + C.esc(t.name) + '</button>';
        });
        if (!list.length && mode !== 'move') { html += '<div class="iris-tls-dim iris-tls-menunote">No named timeline yet</div>'; }
        return html;
    }

    function renderBulk() {
        var box = el.bulk;
        if (!box) { return; }
        S.menu = null;
        var n = S.selected.length;
        if (!n || S.error) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        var edit = canEdit();
        box.innerHTML = '<span class="iris-tls-bn">' + n + ' selected</span>' +
            (edit ? '<button type="button" class="btn btn-sm btn-light" data-act="bulkmenu" data-menu="move" aria-haspopup="menu">Move to</button>' +
                '<button type="button" class="btn btn-sm btn-light" data-act="bulkmenu" data-menu="add" aria-haspopup="menu">Add to</button>' +
                '<button type="button" class="btn btn-sm btn-light" data-act="bulkmenu" data-menu="remove" aria-haspopup="menu">Remove from</button>' +
                '<button type="button" class="btn btn-sm btn-light" data-act="bulkmenu" data-menu="verdict" aria-haspopup="menu">Verdict</button>' +
                '<button type="button" class="btn btn-sm btn-light text-danger" data-act="bulkdel">Delete</button>' : '') +
            '<button type="button" class="btn btn-sm btn-light" data-act="selnone">Clear</button>' +
            (edit ? '<span class="iris-tls-dim iris-tls-bhint">or drag them onto a timeline (Alt adds)</span>' : '');
    }

    function openBulkMenu(btn, which) {
        closeBulkMenu();
        var m = document.createElement('div');
        m.className = 'iris-tls-menu';
        m.setAttribute('role', 'menu');
        if (which === 'verdict') {
            m.innerHTML = (V.verdicts || []).map(function (v) {
                return '<button type="button" role="menuitem" data-act="bulkverdict" data-v="' + C.esc(v.value) + '">' + C.esc(v.label) + '</button>';
            }).join('');
        } else {
            m.innerHTML = targetsHtml(which);
        }
        el.bulk.appendChild(m);
        var br = btn.getBoundingClientRect(), pr = el.bulk.getBoundingClientRect();
        m.style.left = Math.round(br.left - pr.left) + 'px';
        S.menu = which;
        var first = m.querySelector('button');
        if (first) { first.focus(); }
    }
    function closeBulkMenu() {
        S.menu = null;
        var m = el.bulk ? el.bulk.querySelector('.iris-tls-menu') : null;
        if (m) { m.remove(); }
    }

    /* ------------------------------------------------------------------ actions */

    function selectIds(ids, on) {
        ids.forEach(function (id) {
            var at = S.selected.indexOf(id);
            if (on && at < 0) { S.selected.push(id); }
            if (!on && at >= 0) { S.selected.splice(at, 1); }
        });
        Array.prototype.forEach.call(el.table.querySelectorAll('.iris-tls-row'), function (row) {
            var id = parseInt(row.getAttribute('data-ev'), 10), sel = S.selected.indexOf(id) >= 0;
            row.classList.toggle('is-sel', sel);
            var cb = row.querySelector('input[data-act="sel"]');
            if (cb) { cb.checked = sel; }
        });
        var all = el.table.querySelector('input[data-act="selall"]');
        if (all) { all.checked = S.events.length > 0 && S.events.every(function (e) { return S.selected.indexOf(e.event_id) >= 0; }); }
        renderBulk();
    }

    function eventById(id) {
        for (var i = 0; i < S.events.length; i++) { if (S.events[i].event_id === id) { return S.events[i]; } }
        return null;
    }

    function rerenderRow(id) {
        var e = eventById(id);
        var row = el.table.querySelector('.iris-tls-row[data-ev="' + id + '"]');
        if (!e || !row) { renderTable(); return; }
        var detail = row.nextElementSibling;
        if (detail && detail.classList.contains('iris-tls-detail')) { detail.remove(); }
        var tpl = document.createElement('template');
        tpl.innerHTML = rowHtml(e);
        row.replaceWith(tpl.content);
    }

    function loadFull(id) {
        var p = new URLSearchParams();
        p.set('q', 'id:' + id);
        p.set('full', '1');
        p.set('limit', '1');
        get(p).then(function (res) {
            var full = res.ok && res.data && res.data.events && res.data.events[0];
            if (!full) { say('error', (res.data && res.data.message) || 'Loading the event failed'); return; }
            for (var i = 0; i < S.events.length; i++) { if (S.events[i].event_id === id) { S.events[i] = full; } }
            rerenderRow(id);
        });
    }

    function showInCards(id) {
        setView('cards');
        var tries = 0;
        (function look() {
            var card = document.getElementById('event_' + id);
            if (card) {
                card.scrollIntoView({ block: 'center' });
                card.classList.remove('fade-it');
                void card.offsetWidth;
                card.classList.add('fade-it');
                return;
            }
            if (++tries < 30) { setTimeout(look, 100); return; }
            say('error', 'Event #' + id + ' is not among the cards shown (a filter or the ticked timelines hide it).');
        })();
    }

    function sequential(ids, step) {
        return ids.reduce(function (p, id) { return p.then(function (acc) { return step(id).then(function (ok) { return acc + (ok ? 1 : 0); }); }); },
                          Promise.resolve(0));
    }

    /* Events changed: the cards reload, and tl_data_changed() tells the AI panel, the bar and this view
     * (iris:timeline-changed -> T.refresh). */
    function changedOnServer() {
        if (typeof window.apply_filtering === 'function') { window.apply_filtering(); }
        if (typeof window.tl_data_changed === 'function') { window.tl_data_changed(); } else { run(true); }
    }

    function setVerdict(ids, verdict) {
        var csrf = ($('#csrf_token').val && $('#csrf_token').val()) || '';
        sequential(ids, function (id) {
            return new Promise(function (resolve) {
                get_request_api('/case/timeline/events/' + id).done(function (d) {
                    if (!d || d.status !== 'success') { resolve(false); return; }
                    var ev = d.data;
                    ev.event_verdict = verdict;
                    ev.csrf_token = csrf;
                    delete ev.event_comments_map;
                    post_request_api('/case/timeline/events/update/' + id, JSON.stringify(ev), true)
                        .done(function (r) { resolve(!!r && r.status === 'success'); })
                        .fail(function () { resolve(false); });
                }).fail(function () { resolve(false); });
            });
        }).then(function (done) {
            say(done === ids.length ? 'ok' : 'error', 'Verdict set on ' + done + ' of ' + ids.length + ' events');
            changedOnServer();
        });
    }

    function deleteEvents(ids) {
        var ask = typeof window.swal === 'function'
            ? window.swal({ title: 'Delete ' + ids.length + ' event' + (ids.length === 1 ? '' : 's') + '?',
                            text: 'They leave the case and every timeline. There is no coming back.',
                            icon: 'warning', buttons: true, dangerMode: true })
            : Promise.resolve(window.confirm('Delete ' + ids.length + ' events?'));
        ask.then(function (yes) {
            if (!yes) { return; }
            sequential(ids, function (id) {
                return new Promise(function (resolve) {
                    post_request_api('/case/timeline/events/delete/' + id)
                        .done(function (r) { resolve(!!r && r.status === 'success'); })
                        .fail(function () { resolve(false); });
                });
            }).then(function (done) {
                say(done === ids.length ? 'ok' : 'error', 'Deleted ' + done + ' of ' + ids.length + ' events');
                S.selected = [];
                changedOnServer();
            });
        });
    }

    function onClick(e) {
        var t = e.target.closest('[data-act]');
        if (S.menu && !(t && t.closest('.iris-tls-menu')) && !(t && t.getAttribute('data-act') === 'bulkmenu')) { closeBulkMenu(); }
        if (!t) { return; }
        var act = t.getAttribute('data-act');
        var row = t.closest('[data-ev], [data-ev-detail]');
        var id = row ? parseInt(row.getAttribute('data-ev') || row.getAttribute('data-ev-detail'), 10) : null;
        switch (act) {
        case 'sel': {
            var on = t.checked;
            var ids = (e.shiftKey && S.lastClicked !== null)
                ? C.rangeIds(S.events.map(function (x) { return x.event_id; }), S.lastClicked, id) : [id];
            S.lastClicked = id;
            selectIds(ids, on);
            return;
        }
        case 'selall':
            selectIds(S.events.map(function (x) { return x.event_id; }), t.checked);
            return;
        case 'selnone':
            selectIds(S.selected.slice(), false);
            return;
        case 'exp':
            S.expanded[id] = !S.expanded[id];
            rerenderRow(id);
            return;
        case 'rclause': {
            var clause = S.rowClauses[parseInt(t.getAttribute('data-rc'), 10)];
            if (clause) { T.toggleClause(clause, e.altKey); }
            return;
        }
        case 'unchip': {
            var c = S.clauses[parseInt(t.getAttribute('data-ci'), 10)];
            if (!c) { return; }
            S.q = C.removeAt(S.searchedQ, c.start, c.end);
            if (el.q) { el.q.value = S.q; }
            run(false);
            return;
        }
        case 'clearq':
            S.q = '';
            if (el.q) { el.q.value = ''; }
            run(false);
            return;
        case 'unzoom':
            S.range = 'all'; S.from = ''; S.to = '';
            syncRangeControls();
            run(false);
            return;
        case 'more': more(); return;
        case 'edit': if (typeof window.edit_event === 'function') { window.edit_event(id); } return;
        case 'flag': if (typeof window.flag_event === 'function') { window.flag_event(id); } return;
        case 'link': if (typeof window.copy_object_link === 'function') { window.copy_object_link(id); } return;
        case 'cards': showInCards(id); return;
        case 'full': loadFull(id); return;
        case 'bulkmenu': {
            var which = C.bulkMenu(t.getAttribute('data-menu'));   /* a literal, never the attribute (code scanning #67) */
            if (!which) { return; }
            if (S.menu === which) { closeBulkMenu(); } else { openBulkMenu(t, which); }
            return;
        }
        case 'bulkdo': {
            var mode = t.getAttribute('data-mode'), tl = t.getAttribute('data-tl');
            closeBulkMenu();
            if (Bar) { Bar.assign(S.selected.slice(), tl === 'main' ? null : parseInt(tl, 10), mode); }
            return;
        }
        case 'bulkverdict': {
            var v = t.getAttribute('data-v');
            closeBulkMenu();
            var verdict = (V.verdicts || []).map(function (x) { return x.value; }).filter(function (x) { return x === v; })[0];
            if (verdict) { setVerdict(S.selected.slice(), verdict); }
            return;
        }
        case 'bulkdel': deleteEvents(S.selected.slice()); return;
        default:
        }
    }

    function onDragStart(e) {
        var row = e.target.closest && e.target.closest('.iris-tls-row[data-ev]');
        if (!row || !canEdit()) { return; }
        var id = parseInt(row.getAttribute('data-ev'), 10);
        var ids = C.dragIds(S.selected, id);
        if (!ids.length) { return; }
        e.dataTransfer.setData(C.MIME, C.encodeDrag(ids));
        e.dataTransfer.setData('text/plain', ids.map(function (x) { return '#' + x; }).join(' '));
        e.dataTransfer.effectAllowed = 'copyMove';
        document.body.classList.add('iris-tls-dragging');
        if (Bar && !Bar.isOpen()) { Bar.setOpen(true); }
    }
    function onDragEnd() { document.body.classList.remove('iris-tls-dragging'); }

    function onHistDown(e) {
        var svg = e.target.closest && e.target.closest('svg.iris-tls-svg');
        if (!svg || e.button !== 0) { return; }
        e.preventDefault();
        var i0 = barIndex(svg, e.clientX);
        if (i0 < 0) { return; }
        var selRect = svg.querySelector('.iris-tls-hsel'), n = S.hist.buckets.length, w = 1000 / n;
        S.drag = { svg: svg, i0: i0, i1: i0 };
        function paint() {
            var a = Math.min(S.drag.i0, S.drag.i1), b = Math.max(S.drag.i0, S.drag.i1);
            selRect.setAttribute('x', String(a * w));
            selRect.setAttribute('width', String((b - a + 1) * w));
        }
        function move(ev) { if (S.drag) { S.drag.i1 = barIndex(svg, ev.clientX); paint(); } }
        function up(ev) {
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', up);
            var d = S.drag;
            S.drag = null;
            if (!d) { return; }
            d.i1 = barIndex(svg, ev.clientX);
            if (d.i1 !== d.i0) { zoomTo(d.i0, d.i1); } else { selRect.setAttribute('width', '0'); }
        }
        paint();
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
    }
    function onHistDbl(e) {
        var svg = e.target.closest && e.target.closest('svg.iris-tls-svg');
        if (!svg) { return; }
        var i = barIndex(svg, e.clientX);
        if (i >= 0) { zoomTo(i, i); }
    }

    /* ------------------------------------------------------------------ the toolbar */

    function syncRangeControls() {
        if (el.range) { el.range.value = S.range === 'custom' ? 'custom' : S.range; }
        if (el.custom) { el.custom.hidden = S.range !== 'custom'; }
        if (el.from) { el.from.value = S.from || ''; }
        if (el.to) { el.to.value = S.to || ''; }
        if (el.order) { el.order.textContent = S.order === 'desc' ? 'Newest first' : 'Oldest first'; }
    }

    function buildHelp() {
        if (!el.help) { return; }
        var rows = (V.fields || []).map(function (f) {
            var aka = f.aka && f.aka.length ? ' <span class="iris-tls-dim">(' + f.aka.map(C.esc).join(', ') + ')</span>' : '';
            return '<li><code>' + C.esc(f.name) + ':</code>' + aka + ' ' + C.esc(String(f.help || '').replace(/^\S+ - /, '')) + '</li>';
        }).join('');
        el.help.innerHTML = '<div class="iris-tls-helphead">Search the timeline</div>' +
            '<p>Words alone search the title, description, raw data, source and tags. <code>field:value</code> narrows to one field; ' +
            'several conditions must all hold (<code>AND</code> is implied), <code>OR</code> joins either, <code>NOT</code> or a leading ' +
            '<code>-</code> leaves one out, parentheses group. Put a value with spaces in <code>"quotes"</code>; <code>*</code> and ' +
            '<code>?</code> are wildcards; <code>none</code> finds events with no value. Dates are UTC: <code>date:2026-07-31</code>, ' +
            '<code>date:&gt;=2026-07-31T08:00</code>, <code>date:[2026-07-01 TO 2026-07-31]</code>. Press <kbd>/</kbd> to come back to the box.</p>' +
            '<ul class="iris-tls-helplist">' + rows + '</ul>';
    }

    function size() {
        var box = el.root;
        if (!box || box.hidden) { return; }
        var left = box.getBoundingClientRect().left, right;
        var ai = $id('iris-ai-tl-panel');
        var aiRect = ai ? ai.getBoundingClientRect() : null;
        if (aiRect && aiRect.width > 0 && window.getComputedStyle(ai).display !== 'none') {
            right = aiRect.left - C.LAYOUT.TABLE_GAP;
        } else {
            var panel = document.querySelector('.main-panel');
            right = (panel ? panel.getBoundingClientRect().right : window.innerWidth) - 72;
        }
        var w = Math.max(C.LAYOUT.TABLE_FLOOR, Math.round(right - left)) + 'px';
        if (box.style.width !== w) { box.style.width = w; }
    }

    function setView(view) {
        S.view = view === 'search' ? 'search' : 'cards';
        var search = S.view === 'search';
        document.body.classList.toggle('iris-tlview-search', search);
        Array.prototype.forEach.call(document.querySelectorAll('.iris-tlview-btn'), function (b) {
            var on = b.getAttribute('data-view') === S.view;
            b.classList.toggle('is-on', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (el.toolbar) { el.toolbar.hidden = !search; }
        if (el.root) { el.root.hidden = !search; }
        if (Bar) { Bar.setView(S.view); }
        if (search) {
            if (S.cardsSel === null) { S.cardsSel = (Bar ? Bar.selectedIds() : []).join(','); }
            size();
            if (!S.searched) { run(false); } else { writeUrl(); }
        } else {
            var now = (Bar ? Bar.selectedIds() : []).join(',');
            if (S.cardsSel !== null && now !== S.cardsSel && typeof window.apply_filtering === 'function') { window.apply_filtering(); }
            S.cardsSel = null;
            writeUrl();
        }
        if (typeof window.irisTimelineSyncFixedTops === 'function') { window.irisTimelineSyncFixedTops(); }
    }
    T.setView = setView;
    T.view = function () { return S.view; };

    function typing(target) {
        if (!target) { return false; }
        var tag = (target.tagName || '').toLowerCase();
        return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable ||
            !!(target.closest && target.closest('.ace_editor, .modal.show'));
    }

    function init() {
        el = {
            root: $id('iris-tls'), toolbar: $id('iris-tls-toolbar'), q: $id('iris-tls-q'), range: $id('iris-tls-range'),
            order: $id('iris-tls-order'), go: $id('iris-tls-go'), helpBtn: $id('iris-tls-helpbtn'), help: $id('iris-tls-help'),
            custom: $id('iris-tls-custom'), from: $id('iris-tls-from'), to: $id('iris-tls-to'), apply: $id('iris-tls-apply'),
            error: $id('iris-tls-error'), chips: $id('iris-tls-chips'), hist: $id('iris-tls-hist'), bulk: $id('iris-tls-bulk'),
            table: $id('iris-tls-table'), foot: $id('iris-tls-foot')
        };
        if (!el.root || !el.q) { return; }
        var url = C.readUrl(window.location.search);
        S.q = url.q;
        S.order = url.order;
        var known = (V.presets || []).map(function (p) { return p.key; });
        S.range = url.range === 'custom' ? 'custom' : (known.indexOf(url.range) >= 0 ? url.range : 'all');
        S.from = normalLocal(url.from);
        S.to = normalLocal(url.to);
        el.q.value = S.q;
        syncRangeControls();
        buildHelp();

        Array.prototype.forEach.call(document.querySelectorAll('.iris-tlview-btn'), function (b) {
            b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
        });
        el.q.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); run(false); }
            if (e.key === 'Escape') { el.q.blur(); }
        });
        el.q.addEventListener('input', function () { el.q.classList.remove('is-invalid'); });
        if (el.go) { el.go.addEventListener('click', function () { run(false); }); }
        if (el.order) {
            el.order.addEventListener('click', function () {
                S.order = S.order === 'desc' ? 'asc' : 'desc';
                syncRangeControls();
                run(false);
            });
        }
        if (el.range) {
            el.range.addEventListener('change', function () {
                S.range = el.range.value;
                if (S.range === 'custom') {
                    if (!S.from && !S.to) {
                        var r = C.presetRange('7d', V.presets || [], Date.now());
                        if (r) { S.from = r.start.replace(/Z$/, ''); S.to = r.end.replace(/Z$/, ''); }
                    }
                    syncRangeControls();
                    if (el.from) { el.from.focus(); }
                    return;
                }
                S.from = ''; S.to = '';
                syncRangeControls();
                run(false);
            });
        }
        if (el.apply) {
            el.apply.addEventListener('click', function () {
                S.from = normalLocal(el.from && el.from.value);
                S.to = normalLocal(el.to && el.to.value);
                S.range = 'custom';
                run(false);
            });
        }
        if (el.helpBtn) {
            el.helpBtn.addEventListener('click', function () {
                S.helpOpen = !S.helpOpen;
                el.help.hidden = !S.helpOpen;
                el.helpBtn.setAttribute('aria-expanded', S.helpOpen ? 'true' : 'false');
            });
        }
        el.root.addEventListener('click', onClick);
        el.root.addEventListener('dragstart', onDragStart);
        el.root.addEventListener('dragend', onDragEnd);
        if (el.hist) {
            el.hist.addEventListener('mousedown', onHistDown);
            el.hist.addEventListener('dblclick', onHistDbl);
        }
        el.root.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                if (S.menu) { closeBulkMenu(); return; }
                if (S.selected.length) { selectIds(S.selected.slice(), false); }
            }
        });
        document.addEventListener('keydown', function (e) {
            if (S.view !== 'search' || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) { return; }
            e.preventDefault();
            el.q.focus();
            el.q.select();
        });
        document.addEventListener('click', function (e) {
            if (S.menu && el.bulk && !el.bulk.contains(e.target)) { closeBulkMenu(); }
        });
        document.addEventListener('iris:tl-select', function () { if (S.view === 'search') { run(false); } });
        document.addEventListener('iris:tl-assigned', function () { T.refresh(); });
        document.addEventListener('iris:timeline-changed', function () { T.refresh(); });
        document.addEventListener('iris:tl-list', function () { if (S.view === 'search' && S.searched) { renderTable(); renderBulk(); } });
        document.addEventListener('iris:tl-layout', size);
        window.addEventListener('resize', size);
        if (window.ResizeObserver) {
            var ro = new window.ResizeObserver(size);
            var ai = $id('iris-ai-tl-panel'), mp = document.querySelector('.main-panel');
            if (ai) { ro.observe(ai); }
            if (mp) { ro.observe(mp); }
        }
        if (url.view === 'search') { setView('search'); }
    }

    window.IrisTimelineSearch = T;
    init();
})();
