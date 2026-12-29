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

    /* The timeline page's widths (timeline_layout.js), left to right: the rail with the Timelines and Analysis tabs
       (always shown, RAIL_W and RAIL_GAP after it), the Timelines bar when open (BAR_W, BAR_GAP after it), the timeline
       analysis panel when open (AI_VW of the window, between AI_MIN and AI_MAX), then the cards - CARD_LEAD after the
       last open drawer (a card is 60 px into its list, so the list - its day pills, its line - starts 8 px after the
       drawer), at most CARD_MAX_AI wide beside the analysis panel and CARD_MAX without it - or the Search
       table (TABLE_LEAD after it, filling the rest), up to the working timeline when open (CARD_GAP / TABLE_GAP before
       it), else EDGE from the page's right edge (its floating buttons). When space runs short the content gives way
       first, down to its floor (CARD_FLOOR, TABLE_FLOOR), then the analysis panel, down to AI_MIN. */
    C.LAYOUT = { RAIL_W: 20, RAIL_GAP: 6, BAR_W: 214, BAR_GAP: 8, AI_MIN: 360, AI_MAX: 640, AI_VW: 0.34,
                 CARD_LEAD: 68, CARD_FLOOR: 300, CARD_MAX: 960, CARD_MAX_AI: 640, CARD_MIN: 200, CARD_GAP: 24,
                 TABLE_LEAD: 16, TABLE_FLOOR: 360, TABLE_GAP: 14, EDGE: 72 };

    /* m = {start, bar, ai, vw, right, natural, view}, viewport pixels: start = the first drawer's left edge (the
       rail's right edge plus RAIL_GAP), bar / ai = the Timelines bar / the analysis panel open (true only), vw = the
       window's width, right = where the content must end, natural = the content's own left edge with nothing moved (the
       first card's, or the table's; absent while it is not drawn), view = 'search' for the table, else the cards.
       Returns null when start, vw or right is no number, else {aiLeft, aiWidth, shift, width, room, short}: the
       analysis panel's left edge and width (0 when closed); how far the content moves right so that it starts its
       lead after the last open drawer (0 with neither open: where the page puts it); its width; the room it had; and
       short = the content under its floor even with the panel at AI_MIN (the page folds the Timelines bar). Without
       `natural` only the panel is placed: shift, width and room are null, short false. */
    C.drawers = function (m) {
        var L = C.LAYOUT;
        var num = function (v) { return typeof v === 'number' && isFinite(v); };
        if (!m || !num(m.start) || !num(m.vw) || !num(m.right)) { return null; }
        var search = m.view === 'search', bar = m.bar === true, ai = m.ai === true;
        var aiLeft = Math.round(m.start + (bar ? L.BAR_W + L.BAR_GAP : 0));
        var aiWidth = ai ? Math.min(L.AI_MAX, Math.max(L.AI_MIN, Math.round(m.vw * L.AI_VW))) : 0;
        var out = { aiLeft: aiLeft, aiWidth: aiWidth, shift: null, width: null, room: null, short: false };
        if (!num(m.natural)) { return out; }
        var lead = search ? L.TABLE_LEAD : L.CARD_LEAD, floor = search ? L.TABLE_FLOOR : L.CARD_FLOOR;
        var place = function () {
            var edge = ai ? aiLeft + aiWidth : (bar ? m.start + L.BAR_W : null);
            var shift = edge === null ? 0 : Math.max(0, Math.round(edge + lead - m.natural));
            return { shift: shift, room: m.right - (m.natural + shift) };
        };
        var p = place();
        if (ai && p.room < floor) {
            /* the content at its floor: the panel gives way, never under AI_MIN */
            aiWidth = Math.max(L.AI_MIN, aiWidth - Math.ceil(floor - p.room));
            p = place();
        }
        out.aiWidth = aiWidth;
        out.shift = p.shift;
        out.room = Math.round(p.room);
        out.short = p.room < floor - 0.5;
        out.width = search ? Math.max(L.TABLE_FLOOR, out.room)
                           : Math.max(L.CARD_MIN, Math.min(ai ? L.CARD_MAX_AI : L.CARD_MAX, out.room));
        return out;
    };

    root.IrisTimelineSearchCore = C;
})(typeof window !== 'undefined' ? window : globalThis);
