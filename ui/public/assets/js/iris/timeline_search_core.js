/* IRIS-NG 2026-12-28: the timeline's Search view and Timelines bar - the logic that needs no page
 * (window.IrisTimelineSearchCore - import-free, no DOM, so a suite runs it in node's vm).
 *
 * The search language is read on the server (business/timeline_search.py): this file only builds
 * the text a click adds or removes, the time a histogram bar covers, and what a drag carries.
 */
(function (root) {
    'use strict';
    var C = {};

    C.MIME = 'application/x-iris-timeline-events';
    C.MAX_DRAG = 5000;

    var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    C.esc = function (s) {
        return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; });
    };

    /* The stored UTC digits of an ISO string, never through a Date (the timeline stores naive UTC). */
    C.fmtUtc = function (iso) {
        var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/.exec(String(iso || ''));
        if (!m) { return ''; }
        return m[1] + ' ' + (m[2].length === 5 ? m[2] + ':00' : m[2]);
    };

    C.toIso = function (ms) {
        return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
    };

    /* An ISO string the server wrote without a zone is UTC. */
    C.utcMs = function (iso) {
        var s = String(iso || '');
        if (!s) { return NaN; }
        return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(s) ? s : s + 'Z');
    };

    /* A preset of the time menu -> {start, end} in ISO UTC ending now; null for all time or an unknown key. */
    C.presetRange = function (key, presets, nowMs) {
        for (var i = 0; i < (presets || []).length; i++) {
            if (presets[i].key === key) {
                if (!presets[i].seconds) { return null; }
                return { start: C.toIso(nowMs - presets[i].seconds * 1000), end: C.toIso(nowMs) };
            }
        }
        return null;
    };

    /* The time bars i..j of a histogram cover (either order, clamped): {start, end} in ISO UTC. */
    C.bucketsRange = function (hist, i, j) {
        if (!hist || !hist.buckets || !hist.buckets.length || !hist.interval) { return null; }
        var n = hist.buckets.length;
        var a = Math.max(0, Math.min(i, j));
        var b = Math.min(n - 1, Math.max(i, j));
        if (a > n - 1 || b < 0 || isNaN(a) || isNaN(b)) { return null; }
        var startMs = C.utcMs(hist.buckets[a].start);
        var endMs = C.utcMs(hist.buckets[b].start) + hist.interval * 1000;
        if (isNaN(startMs) || isNaN(endMs)) { return null; }
        return { start: C.toIso(startMs), end: C.toIso(endMs) };
    };

    var UNITS = [[31536000, 'year'], [86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
    C.perBar = function (interval) {
        if (!interval || interval < 1) { return ''; }
        for (var i = 0; i < UNITS.length; i++) {
            if (interval % UNITS[i][0] === 0) {
                var n = interval / UNITS[i][0];
                return n + ' ' + UNITS[i][1] + (n === 1 ? '' : 's') + ' per bar';
            }
        }
        return interval + ' seconds per bar';
    };

    /* A value as the search box reads it whole: bare when it can be, else in double quotes (the server's quote()). */
    var PLAIN = /^[^\s"():\[\]{}*?\\-][^\s"():\[\]{}*?\\]*$/;
    C.quote = function (value) {
        var v = String(value === null || value === undefined ? '' : value);
        if (PLAIN.test(v) && ['AND', 'OR', 'NOT', 'TO'].indexOf(v) < 0 && v.toLowerCase() !== 'none') { return v; }
        return '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    };

    /* The search text cut where a space separates conditions (outside quotes, parentheses and ranges). */
    C.segments = function (text) {
        var t = String(text || ''), out = [], i = 0, n = t.length;
        while (i < n) {
            while (i < n && /\s/.test(t.charAt(i))) { i++; }
            if (i >= n) { break; }
            var start = i, depth = 0, quoted = false;
            while (i < n) {
                var ch = t.charAt(i);
                if (quoted) {
                    if (ch === '\\' && i + 1 < n) { i += 2; continue; }
                    if (ch === '"') { quoted = false; }
                    i++;
                    continue;
                }
                if (ch === '"') { quoted = true; i++; continue; }
                if (ch === '(' || ch === '[' || ch === '{') { depth++; }
                else if ((ch === ')' || ch === ']' || ch === '}') && depth > 0) { depth--; }
                else if (/\s/.test(ch) && depth === 0) { break; }
                i++;
            }
            out.push({ text: t.slice(start, i), start: start, end: i });
        }
        return out;
    };

    function standalone(segs, k) {
        var prev = k > 0 ? segs[k - 1].text : '', next = k + 1 < segs.length ? segs[k + 1].text : '';
        return !/^(OR|AND|NOT)$/.test(prev) && !/^(OR|AND)$/.test(next);
    }

    /* 'include' / 'exclude' when the text holds the clause (or -clause) as a condition of its own, else null. */
    C.clauseState = function (text, clause) {
        var segs = C.segments(text);
        for (var k = 0; k < segs.length; k++) {
            if (!standalone(segs, k)) { continue; }
            if (segs[k].text === clause) { return 'include'; }
            if (segs[k].text === '-' + clause) { return 'exclude'; }
        }
        return null;
    };

    /* A click on a value: the clause added, or taken away when there already, or turned around (- for exclude). */
    C.toggleClause = function (text, clause, exclude) {
        var t = String(text || '');
        var segs = C.segments(t), neg = '-' + clause;
        for (var k = 0; k < segs.length; k++) {
            var s = segs[k].text;
            if ((s !== clause && s !== neg) || !standalone(segs, k)) { continue; }
            var want = (s === clause) ? (exclude ? neg : null) : (exclude ? null : clause);
            var before = t.slice(0, segs[k].start), after = t.slice(segs[k].end);
            if (want === null) {
                return (before.replace(/\s+$/, '') + ' ' + after.replace(/^\s+/, '')).trim();
            }
            return (before + want + after).trim();
        }
        var add = exclude ? neg : clause;
        return t.trim() ? t.trim() + ' ' + add : add;
    };

    /* One condition (a chip's) taken out of the text by its place, as the server gave it. */
    C.removeAt = function (text, start, end) {
        var t = String(text || '');
        if (!(start >= 0) || !(end > start) || end > t.length) { return t; }
        return (t.slice(0, start).replace(/\s+$/, '') + ' ' + t.slice(end).replace(/^\s+/, '')).trim();
    };

    function wholeNumbers(list) {
        var out = [];
        (list || []).forEach(function (v) {
            var n = typeof v === 'number' ? v : (/^\d{1,15}$/.test(String(v)) ? parseInt(v, 10) : NaN);
            if (n > 0 && Math.floor(n) === n && out.indexOf(n) < 0) { out.push(n); }
        });
        return out;
    }
    C.wholeNumbers = wholeNumbers;

    /* A number of the page's first state (#iris-tl-data: a vocabulary limit, a timeline's id) as markup may carry it:
       whole digits, read anew, else the caller's fallback. That state is JSON read from the page's text, so a value
       written into markup as it came would be DOM text written as HTML (code scanning #65). */
    C.whole = function (v, fallback) {
        var s = String(v === null || v === undefined ? '' : v);
        return /^\d{1,15}$/.test(s) ? parseInt(s, 10) : fallback;
    };

    /* The bulk bar's menu a button names (its data-menu) as one of the four literals, else null - never the attribute
       as it came: the menu writes the name into its buttons' markup, and an attribute is the page's own text (code
       scanning #67). */
    C.bulkMenu = function (v) {
        return v === 'move' ? 'move' : v === 'add' ? 'add' : v === 'remove' ? 'remove' : v === 'verdict' ? 'verdict' : null;
    };

    /* What a drag carries: every selected event when the dragged one is selected, else that one. */
    C.dragIds = function (selected, draggedId) {
        var sel = wholeNumbers(selected), id = wholeNumbers([draggedId])[0];
        if (!id) { return []; }
        return sel.indexOf(id) >= 0 ? sel : [id];
    };
    C.encodeDrag = function (ids) { return JSON.stringify({ events: wholeNumbers(ids).slice(0, C.MAX_DRAG) }); };
    C.decodeDrag = function (raw) {
        try {
            var v = JSON.parse(raw);
            var ids = v && Array.isArray(v.events) ? wholeNumbers(v.events) : [];
            return ids.length && ids.length <= C.MAX_DRAG ? ids : null;
        } catch (e) {
            return null;
        }
    };
    /* A drop moves; with Alt held it adds (the events stay on the timelines they are on). */
    C.dropMode = function (evt) { return evt && evt.altKey ? 'add' : 'move'; };

    /* The body of POST .../timelines/assign. `targetId` null = MAIN; a move takes the events off the timelines
     * looked at (`viewed`), off every named timeline when none is ticked. */
    C.assignBody = function (ids, targetId, mode, viewed) {
        var body = { event_ids: wholeNumbers(ids), timeline_id: (targetId === null || targetId === undefined) ? null : targetId,
                     mode: mode };
        var from = wholeNumbers(viewed);
        if (mode === 'move' && from.length) { body.from_timeline_ids = from; }
        return body;
    };

    /* What a finished assign says, from the server's answer. */
    C.assignMessage = function (reply, targetName) {
        var n = reply.events, what = n + ' event' + (n === 1 ? '' : 's');
        if (reply.mode === 'remove') { return 'Removed ' + reply.removed + ' of ' + what + ' from ' + targetName; }
        if (reply.timeline_id === null) {
            return reply.mode === 'move' ? 'Took ' + what + ' off the named timelines' : 'Every event is on MAIN already';
        }
        if (reply.mode === 'move') { return 'Moved ' + what + ' to ' + targetName; }
        return 'Added ' + reply.added + ' of ' + what + ' to ' + targetName;
    };

    /* The page's state in its address: view, search, timelines ticked, order, time range. */
    C.readUrl = function (search) {
        var p = new URLSearchParams(search || '');
        var tl = wholeNumbers(String(p.get('tl') || '').split(','));
        var order = p.get('order') === 'desc' ? 'desc' : 'asc';
        return { view: p.get('view') === 'search' ? 'search' : 'cards', q: p.get('q') || '', tl: tl, order: order,
                 range: p.get('range') || 'all', from: p.get('from') || '', to: p.get('to') || '' };
    };
    C.writeUrl = function (search, state) {
        var p = new URLSearchParams(search || '');
        ['view', 'q', 'tl', 'order', 'range', 'from', 'to'].forEach(function (k) { p.delete(k); });
        if (state.view === 'search') { p.set('view', 'search'); }
        if (state.q) { p.set('q', state.q); }
        if (state.tl && state.tl.length) { p.set('tl', wholeNumbers(state.tl).join(',')); }
        if (state.view === 'search') {
            if (state.order === 'desc') { p.set('order', 'desc'); }
            if (state.range && state.range !== 'all') { p.set('range', state.range); }
            if (state.range === 'custom') {
                if (state.from) { p.set('from', state.from); }
                if (state.to) { p.set('to', state.to); }
            }
        }
        var s = p.toString();
        return s ? '?' + s : '';
    };

    /* A colour the page may put in a style attribute (the server checks it too): six hex digits, each rebuilt from this
       table (so its case is kept), never the value as it came - a timeline's colour comes from the page's first state
       too (code scanning #65); else the grey. */
    var HEX = '0123456789abcdefABCDEF';
    C.safeColor = function (c) {
        var s = String(c || '');
        if (!/^#[0-9a-fA-F]{6}$/.test(s)) { return '#94a3b8'; }
        var out = '#';
        for (var i = 1; i < 7; i++) { out += HEX.charAt(HEX.indexOf(s.charAt(i))); }
        return out;
    };

    /* Shift-click: the ids from the last one clicked to this one, in the order shown. */
    C.rangeIds = function (order, fromId, toId) {
        var a = order.indexOf(fromId), b = order.indexOf(toId);
        if (a < 0 || b < 0) { return toId !== undefined && order.indexOf(toId) >= 0 ? [toId] : []; }
        return order.slice(Math.min(a, b), Math.max(a, b) + 1);
    };

    /* The page's widths when space runs short (timeline_layout.js): the analysis panel keeps AI_MIN, the cards
       give way down to CARD_FLOOR (CARD_GAP before the panel), the Search table down to TABLE_FLOOR (TABLE_GAP,
       as timeline_search.js's own sizing keeps). */
    C.LAYOUT = { AI_MIN: 360, CARD_FLOOR: 300, CARD_GAP: 24, TABLE_FLOOR: 360, TABLE_GAP: 14 };

    /* m = {aiLeft, aiRight, contentLeft, contentRight, min, floor, gap}, viewport pixels: the analysis panel's own
       edges (its right edge as the page sets it, even where its left edge has passed it - the working timeline open
       on a narrow window) and the cards' (or the table's) own edges (contentRight may be absent: no card drawn).
       Squeezed = the panel narrower than `min`, or the content running under it (past its left edge; ending close to
       it is the page's own layout - with the bar open the cards end a few pixels before it):
       the panel's left edge moves left until it is `min` wide, never so far that the content keeps less than `floor`
       (plus `gap`), never right of where it was; the content ends `gap` before it (contentMax, its widest).
       short = even so the panel is under `min`, or the content under `floor`: the page folds the Timelines bar. */
    C.squeeze = function (m) {
        var num = function (v) { return typeof v === 'number' && isFinite(v); };
        if (!m || !num(m.aiLeft) || !num(m.aiRight) || !num(m.contentLeft) || !num(m.min) || !num(m.floor) || !num(m.gap)) {
            return { squeeze: false };
        }
        var under = num(m.contentRight) && m.contentRight > m.aiLeft + 0.5;
        if (m.aiRight - m.aiLeft >= m.min && !under) { return { squeeze: false }; }
        var left = Math.min(Math.max(m.aiRight - m.min, m.contentLeft + m.floor + m.gap), m.aiLeft);
        var room = left - m.gap - m.contentLeft;
        return { squeeze: true, aiLeft: Math.round(left), contentMax: Math.max(0, Math.round(room)),
                 short: m.aiRight - left < m.min - 0.5 || room < m.floor - 0.5 };
    };

    root.IrisTimelineSearchCore = C;
})(typeof window !== 'undefined' ? window : globalThis);
