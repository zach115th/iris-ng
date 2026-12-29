/* IRIS-NG 2026-12-28: the timeline page's widths when space runs short (window.IrisTimelineLayout).
 *
 * The timeline analysis panel sits between the cards and the right edge; the working timeline, when open, takes
 * 520 px of that edge. On a narrow window the panel was left a sliver, or nothing, and the cards could run under it.
 * Whenever it would be narrower than IrisTimelineSearchCore.LAYOUT.AI_MIN, or the cards (in the Search view, the
 * table) would run under it, the body gets iris-tl-squeeze and the content gives way: the panel's left edge moves left
 * until it has AI_MIN (no further than needed), the content keeping CARD_FLOOR (TABLE_FLOOR) and ending before it.
 * When, with the Timelines bar open, the content at its floor still leaves the panel short, the open bar folds to its
 * rail, once while that lasts, until the page would have room with the bar open again (both judged on the page as it
 * would be with the bar open, so a fold that makes room never lifts itself; the kept open / closed choice untouched;
 * a bar opened by hand stays open). Wide windows keep the side-by-side layout as it was. The panel itself - its
 * content, its right edge, its height - is unchanged.
 *
 * Sets --iris-tl-ai-left (the panel's left edge) and --iris-tl-card-max (the cards' widest) on <html>; the rules are
 * in css/timeline_search.css. Measured live: the window, the sidebar, the working timeline, the view, the bar.
 */
(function () {
    'use strict';
    var C = window.IrisTimelineSearchCore;
    var L = {};
    var SQUEEZE = 'iris-tl-squeeze';
    var WATCHED = ['iris-wt-open', 'iris-tlview-search', 'iris-tlbar-open'];
    var BAR_OPEN = 'iris-tlbar-open';
    var state = { squeezed: false, foldTried: false, barOpen: false, key: null, pending: false, last: null, open: null };

    function $id(id) { return document.getElementById(id); }

    function shown(el) { return !!el && window.getComputedStyle(el).display !== 'none'; }

    /* The content's own edges: the Search table, or the cards (they start 60 px into their list - the rail and its
       dot; their right edge is the first card's, none while no card is drawn). */
    function content(search) {
        var lay = C.LAYOUT;
        if (search) {
            var box = $id('iris-tls');
            if (!shown(box)) { return null; }
            var b = box.getBoundingClientRect();
            return { left: b.left, right: b.right, floor: lay.TABLE_FLOOR, gap: lay.TABLE_GAP };
        }
        var main = $id('card_main_load');
        if (!shown(main)) { return null; }     /* the cards not drawn yet: measured once they show */
        var list = $id('timeline_list') || main;
        var card = null;
        Array.prototype.some.call(list.querySelectorAll('.timeline-panel[id^="event_"]'), function (el) {
            if (el.getBoundingClientRect().width > 0) { card = el; return true; }
            return false;
        });
        return { left: list.getBoundingClientRect().left + 60, right: card ? card.getBoundingClientRect().right : null,
                 floor: lay.CARD_FLOOR, gap: lay.CARD_GAP };
    }

    /* Everything measured without the squeeze, in one go: the content's edges, the analysis panel's left edge as the
       page places it and its right edge with the left one let go (a fixed box whose left edge passed its right edge
       is drawn 0 wide at its left). asOpen: as the page would be with the Timelines bar open - the bar itself is
       fixed, so only its class on the body moves the content. Every change is put back before anything paints. */
    function natural(ai, search, asOpen) {
        var body = document.body, had = body.classList.contains(SQUEEZE);
        var lend = !!asOpen && !body.classList.contains(BAR_OPEN);
        if (had) { body.classList.remove(SQUEEZE); }
        if (lend) { body.classList.add(BAR_OPEN); }
        var c = content(search), out = null;
        if (c) {
            var left = ai.getBoundingClientRect().left;
            var keep = ai.style.left;
            ai.style.left = '0px';
            var right = ai.getBoundingClientRect().right;
            ai.style.left = keep;
            out = { aiLeft: left, aiRight: right, content: c };
        }
        if (lend) { body.classList.remove(BAR_OPEN); }
        if (had) { body.classList.add(SQUEEZE); }
        return out;
    }

    function measure(asOpen) {
        var ai = $id('iris-ai-tl-panel');
        if (!C || !shown(ai)) { return { squeeze: false }; }
        var n = natural(ai, document.body.classList.contains('iris-tlview-search'), asOpen);
        if (!n) { return { squeeze: false }; }
        var c = n.content;
        var r = C.squeeze({ aiLeft: n.aiLeft, aiRight: n.aiRight, contentLeft: c.left, contentRight: c.right,
                            min: C.LAYOUT.AI_MIN, floor: c.floor, gap: c.gap });
        r.measured = { aiLeft: n.aiLeft, aiRight: n.aiRight, contentLeft: c.left, contentRight: c.right };
        return r;
    }

    function apply() {
        state.pending = false;
        var html = document.documentElement.style, body = document.body;
        var bar = window.IrisTimelineBar;
        var canFold = !!bar && typeof bar.foldForSpace === 'function' && typeof bar.isFoldedForSpace === 'function';
        var barOpen = body.classList.contains(BAR_OPEN);
        /* opened since the last pass and not by a lifted fold (that pass recorded it open): by hand - it stays open */
        if (barOpen && !state.barOpen) { state.foldTried = true; }
        var r = measure(false);
        var open = barOpen ? r : measure(true);   /* the page as it would be with the bar open */
        if (r.squeeze) {
            html.setProperty('--iris-tl-ai-left', r.aiLeft + 'px');
            html.setProperty('--iris-tl-card-max', r.contentMax + 'px');
            body.classList.add(SQUEEZE);
        } else {
            body.classList.remove(SQUEEZE);
            html.removeProperty('--iris-tl-ai-left');
            html.removeProperty('--iris-tl-card-max');
        }
        var shortOpen = !!(open.squeeze && open.short);
        if (!shortOpen) {
            /* room with the bar open: lift the fold (the bar opens again) */
            state.foldTried = false;
            if (canFold && bar.isFoldedForSpace()) { bar.foldForSpace(false); }
        } else if (barOpen && !state.foldTried && canFold) {
            /* the content at its floor and the panel still short: fold the open bar, once while it lasts */
            state.foldTried = true;
            bar.foldForSpace(true);
        }
        /* a fold or a lift changes the bar's class on the body: the observer measures again */
        state.barOpen = body.classList.contains(BAR_OPEN);
        state.squeezed = r.squeeze;
        state.last = r;
        state.open = { squeeze: !!open.squeeze, short: !!open.short };
        /* the Search table follows by itself: it watches the panel's width (timeline_search.js size()) */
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
    L.state = function () {
        return { squeezed: state.squeezed, foldTried: state.foldTried, last: state.last, open: state.open };
    };

    function init() {
        if (!C || !document.body) { return; }
        state.key = classKey();
        state.barOpen = document.body.classList.contains(BAR_OPEN);   /* the bar's kept state, set as it loaded */
        if (window.MutationObserver) {
            new window.MutationObserver(function () {
                var k = classKey();
                if (k !== state.key) { state.key = k; schedule(); }
            }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
            var main = $id('card_main_load');   /* the cards are shown once the timeline has loaded */
            if (main) { new window.MutationObserver(schedule).observe(main, { attributes: true, attributeFilter: ['style', 'class'] }); }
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
