/* IRIS-NG 2026-12-29: the timeline page's widths (window.IrisTimelineLayout).
 *
 * Left to right: the rail with the Timelines and Analysis tabs (timeline_bar.js), the Timelines bar when open, the
 * timeline analysis panel when open, then the cards (in the Search view, the table), up to the working timeline when it
 * is open, else the page's floating buttons. IrisTimelineSearchCore.drawers() does the arithmetic: the panel's left
 * edge and width, how far the content moves right, its width. With both drawers closed the content stays where the
 * page puts it, a card up to 960 px wide; beside the analysis panel a card is up to 640. When space runs short the
 * content gives way down to its floor, then the panel down to 360; when even then the content keeps less than its floor
 * with the Timelines bar open, the open bar folds to its tab, once while that lasts, until the page would have room
 * with the bar open again (judged on the page as it would be with the bar open, so a fold that makes room never lifts
 * itself; the kept open / closed choice untouched; a bar opened by hand stays open). The analysis panel never folds by
 * itself.
 *
 * Sets --iris-tl-ai-left / --iris-tl-ai-w (the panel), --iris-tl-shift and --iris-tl-card-w / --iris-tl-table-w (the
 * content) on <html>, and iris-tl-laid on the body once the content was measured; the rules are in
 * css/timeline_search.css, the panel's own in case_timeline.html. Measured live: the window, the sidebar, the working
 * timeline, the view, the drawers.
 */
(function () {
    'use strict';
    var C = window.IrisTimelineSearchCore;
    var L = {};
    var LAID = 'iris-tl-laid', BAR_OPEN = 'iris-tlbar-open', AI_OPEN = 'iris-tlai-open', SEARCH = 'iris-tlview-search';
    var WT_OPEN = 'iris-wt-open';
    var WATCHED = [WT_OPEN, SEARCH, BAR_OPEN, AI_OPEN];
    var state = { foldTried: false, barOpen: null, key: null, pending: false, last: null, open: null, shift: null };

    function $id(id) { return document.getElementById(id); }

    function shown(el) { return !!el && !el.hidden && window.getComputedStyle(el).display !== 'none'; }

    /* The content's own left edge with nothing moved: the table's, or the first card's (60 px into the list - the line
       and its dot), less the shift this module applied. null while it is not drawn (the cards before they load). */
    function natural(search) {
        var applied = document.body.classList.contains(LAID) && state.shift !== null ? state.shift : 0;
        if (search) {
            var box = $id('iris-tls');
            return shown(box) ? box.getBoundingClientRect().left - applied : null;
        }
        var main = $id('card_main_load');
        if (!shown(main)) { return null; }
        var list = $id('timeline_list') || main;
        return list.getBoundingClientRect().left + 60 - applied;
    }

    /* barOpen: the page as it is, or as it would be with the Timelines bar open - numbers only, nothing on the page
       changes. The working timeline's left edge is read without its slide-in transform (offsetLeft). */
    function measure(barOpen) {
        var lay = C.LAYOUT, cls = document.body.classList, search = cls.contains(SEARCH);
        var mp = document.querySelector('.main-panel');
        var right = (mp ? mp.getBoundingClientRect().right : window.innerWidth) - lay.EDGE;
        var wt = $id('iris-wt-panel');
        if (cls.contains(WT_OPEN) && shown(wt)) {
            right = Math.min(right, wt.offsetLeft - (search ? lay.TABLE_GAP : lay.CARD_GAP));
        }
        var tlbar = $id('iris-tlbar');
        var railLeft = tlbar ? tlbar.getBoundingClientRect().left : (mp ? mp.getBoundingClientRect().left : 250) + 6;
        return C.drawers({ start: railLeft + lay.RAIL_W + lay.RAIL_GAP, bar: barOpen, ai: cls.contains(AI_OPEN),
                           vw: window.innerWidth, right: right, natural: natural(search), view: search ? 'search' : 'cards' });
    }

    function setVar(name, value) {
        var s = document.documentElement.style;
        if (s.getPropertyValue(name) !== value) { s.setProperty(name, value); }
    }

    function apply() {
        state.pending = false;
        if (!C || typeof C.drawers !== 'function' || !document.body) { return; }
        var body = document.body, bar = window.IrisTimelineBar;
        var canFold = !!bar && typeof bar.foldForSpace === 'function' && typeof bar.isFoldedForSpace === 'function';
        var barOpen = body.classList.contains(BAR_OPEN);
        /* the bar as the page loaded it is no hand-open: the first pass can come before init() (a frame drawn while
           the page still parses, asked for by the Search view) */
        if (state.barOpen === null) { state.barOpen = barOpen; }
        /* opened since the last pass and not by a lifted fold (that pass recorded it open): by hand - it stays open */
        if (barOpen && !state.barOpen) { state.foldTried = true; }
        var r = measure(barOpen);
        if (!r) { return; }
        var open = barOpen ? r : measure(true);   /* the page as it would be with the bar open */
        setVar('--iris-tl-ai-left', r.aiLeft + 'px');
        if (r.aiWidth) { setVar('--iris-tl-ai-w', r.aiWidth + 'px'); }
        if (r.shift !== null) {
            setVar('--iris-tl-shift', r.shift + 'px');
            setVar(body.classList.contains(SEARCH) ? '--iris-tl-table-w' : '--iris-tl-card-w', r.width + 'px');
            state.shift = r.shift;
            body.classList.add(LAID);
        }
        /* folding is decided only once the content was measured */
        if (open && open.shift !== null) {
            if (!open.short) {
                /* room with the bar open: lift the fold (the bar opens again) */
                state.foldTried = false;
                if (canFold && bar.isFoldedForSpace()) { bar.foldForSpace(false); }
            } else if (barOpen && !state.foldTried && canFold) {
                /* the content under its floor with the panel at its minimum: fold the open bar, once while it lasts */
                state.foldTried = true;
                bar.foldForSpace(true);
            }
        }
        /* a fold or a lift changes the bar's class on the body: the observer measures again */
        state.barOpen = body.classList.contains(BAR_OPEN);
        state.last = r;
        state.open = open ? { short: !!open.short, measured: open.shift !== null } : null;
    }

    function schedule() {
        if (state.pending) { return; }
        state.pending = true;
        (window.requestAnimationFrame || window.setTimeout)(apply);
    }

    function classKey() {
        var cls = document.body.classList;
        return WATCHED.map(function (c) { return cls.contains(c) ? '1' : '0'; }).join('');
    }

    L.apply = apply;
    L.schedule = schedule;
    L.state = function () {
        return { foldTried: state.foldTried, last: state.last, open: state.open, shift: state.shift };
    };

    function init() {
        if (!C || !document.body) { return; }
        state.key = classKey();
        if (state.barOpen === null) { state.barOpen = document.body.classList.contains(BAR_OPEN); }   /* the bar's kept state, set as it loaded */
        if (window.MutationObserver) {
            new window.MutationObserver(function () {
                var k = classKey();
                if (k !== state.key) { state.key = k; schedule(); }
            }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
            var main = $id('card_main_load');   /* the cards are shown once the timeline has loaded */
            if (main) { new window.MutationObserver(schedule).observe(main, { attributes: true, attributeFilter: ['style', 'class'] }); }
            var tls = $id('iris-tls');
            if (tls) { new window.MutationObserver(schedule).observe(tls, { attributes: true, attributeFilter: ['hidden'] }); }
        }
        window.addEventListener('resize', schedule);
        document.addEventListener('iris:tl-layout', schedule);
        if (window.ResizeObserver) {
            var mp = document.querySelector('.main-panel');
            if (mp) { new window.ResizeObserver(schedule).observe(mp); }
        }
        apply();
    }

    window.IrisTimelineLayout = L;
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', init); } else { init(); }
})();
