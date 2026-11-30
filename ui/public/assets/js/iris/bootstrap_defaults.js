/* IRIS's Bootstrap defaults (IRIS-NG-v2.33.0): Bootstrap 5.3's script, as Bootstrap 4's script placed things (backlog
 * #44 Phase 5 slice 5.2a, on Bootstrap 4.6.2's stylesheet; since slice 5.2b on Bootstrap 5.3's, where
 * css/bootstrap_compat.css restates 4.6.2's rules this file relies on: the side-only tooltip padding, a right-aligned
 * menu's right: 0, the theme's margins). Loaded right after js/core/bootstrap.bundle.min.js, before any page script,
 * so every tooltip, popover and dropdown is drawn where Bootstrap 4's script drew it.
 *
 * - Popper 2 (inside Bootstrap 5's bundle) writes margin: 0 on every element it places, so the 4.6.2 stylesheet's and
 *   the theme's margins no longer make the gap between a popover and its anchor (Popper 1 counted them): the gap is
 *   the offset instead - a popover's 10px (iris-theme.css's .popover margins), a tooltip's none (4.6.2 draws it inside
 *   the tooltip's own padding), a dropdown menu's own margin on the side it opens to (below).
 * - Popper 1 and Popper 2 round a place differently (below), so each is rounded as Popper 1 rounded it.
 * - Bootstrap 4 marked an open dropdown's parent .show (Bootstrap 5 marks the toggle): the 4.6.2 stylesheet and the
 *   theme draw an open dropdown's button through `.show > .btn`, so the parent is marked again while its menu is open.
 */
(function () {
    'use strict';
    var bs = window.bootstrap;
    if (!bs || !bs.Popover || !bs.Tooltip || !bs.Dropdown) { return; }
    bs.Popover.Default.offset = [0, 10];
    bs.Tooltip.Default.offset = [0, 0];

    // An element's own margins, as its stylesheets give them (Popper 2 has written margin: 0 on it)
    var sheetMargins = function (el) {
        var keep = el.style.margin;
        el.style.margin = '';
        var cs = window.getComputedStyle(el);
        var m = {top: parseFloat(cs.marginTop) || 0, right: parseFloat(cs.marginRight) || 0,
                 bottom: parseFloat(cs.marginBottom) || 0, left: parseFloat(cs.marginLeft) || 0};
        el.style.margin = keep;
        return m;
    };
    // Popper 1 rounded the place of the element's outer box - its margins included, which the stylesheet then added
    // back: to the nearest pixel down the page; across, to the nearest pixel too unless the placement is centred (top
    // or bottom, no -start / -end) and the box and its anchor differ in width parity - then down - and, for a
    // placement without -start / -end, one pixel further left first when both widths are odd (Popper 1.16's
    // getRoundedOffsets). Popper 2 rounds the element's own box to the nearest pixel, and places an
    // end-aligned or top-placed element from the right or bottom edge of its parent, keeping the fraction there (its
    // "adaptive" styles, switched off below): a right-aligned menu sat half a pixel from where Bootstrap 4 drew it, and
    // a toggle at a fractional place moved its menu a pixel. Popper 1 also sized the element by offsetWidth /
    // offsetHeight (whole pixels) where Popper 2 takes its box (fractions): the place is moved by the difference where
    // the size decides it (the side away from the anchor, the centre, an -end alignment; not where it was slid
    // against the near edge). Placed from the top left, the element also needs 4.6.2's [x-placement] { right: auto;
    // bottom: auto } - set, as Popper 1 set x-placement, before it is first measured: a right-aligned menu's right: 0
    // squeezed the menu's width, a .dropup's bottom: 100% its height - and a tooltip or a popover is measured with its
    // side marked, as Bootstrap 4 marked it (with its class) before Popper 1 measured it; Bootstrap 5 marks it only
    // after Popper 2 has measured it (without the side's padding: a tooltip 13px short - the place is put right
    // below by the size difference, but the flip near an edge is decided on that measure).
    // Popper 1 measured the anchor with a scrollbar correction of its own (getBoundingClientRect in Popper 1.16): the
    // box's width less offsetWidth - clientWidth - the borders, and the height likewise - which for an element without
    // a client box (an inline <span>: clientWidth 0) adds the gap between its width and its rounded offsetWidth. The
    // timeline's IOC popovers, anchored on such spans, sat a pixel or two from where Popper 2's exact box puts them.
    var popper1Size = function (el, rect) {
        var hs = el.offsetWidth - (el.clientWidth || rect.width);
        var vs = el.offsetHeight - (el.clientHeight || rect.height);
        if (!hs && !vs) { return {width: rect.width, height: rect.height}; }
        var cs = window.getComputedStyle(el);
        hs -= (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0);
        vs -= (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        return {width: rect.width - hs, height: rect.height - vs};
    };
    var popper1Place = {
        name: 'irisPopper1Place', enabled: true, phase: 'beforeWrite', requires: ['computeStyles'],
        effect: function (data) {
            var el = data.state.elements.popper;
            // a menu Bootstrap 5 leaves to the stylesheet (a navbar's, display: static) keeps its own sides
            if (el.getAttribute('data-bs-popper') === 'static') { return; }
            var p = String(data.state.options.placement || '');
            if ((el.classList.contains('tooltip') || el.classList.contains('popover')) && /^(top|bottom|left|right)/.test(p)) {
                el.setAttribute('data-popper-placement', p);
            }
            el.style.right = 'auto';
            el.style.bottom = 'auto';
            // Popper 1 decided a flip and a slide on the outer box, margins included; Popper 2 on the element's own
            // box. So the room kept at each edge grows by the element's margin on that side (a Vulnerabilities row
            // menu whose 3px margin-top crossed the table's box by a pixel was slid down by Bootstrap 4 alone).
            (data.state.orderedModifiers || []).forEach(function (mod) {
                if (mod.name !== 'preventOverflow' && mod.name !== 'flip') { return; }
                var base = mod.options && mod.options.padding;
                var pad = {};
                ['top', 'right', 'bottom', 'left'].forEach(function (k) {
                    var b = typeof base === 'number' ? base : (base && base[k] !== undefined ? base[k] : 0);
                    Object.defineProperty(pad, k, {enumerable: true, get: function () { return b + sheetMargins(el)[k]; }});
                });
                mod.options = Object.assign({}, mod.options, {padding: pad});
            });
            return function () {
                el.style.right = '';
                el.style.bottom = '';
            };
        },
        fn: function (data) {
            var st = data.state;
            var off = st.modifiersData.popperOffsets;
            var s = st.styles && st.styles.popper;
            if (!off || !s) { return; }
            var el = st.elements.popper;
            var place = st.placement;
            var side = place.split('-')[0];
            var variation = place.split('-')[1] || '';
            var slid = st.modifiersData.preventOverflow || {};
            var ref = st.rects.reference;
            var R = popper1Size(st.elements.reference, ref);
            // what Popper 1 measured less what Popper 2 did: the element's whole-pixel size, the anchor's corrected one
            var dw = st.rects.popper.width - el.offsetWidth;
            var dh = st.rects.popper.height - el.offsetHeight;
            var dRw = R.width - ref.width;
            var dRh = R.height - ref.height;
            var m = sheetMargins(el);
            // how much of each difference moves the place along an axis: a placed on the anchor's far side counts the
            // anchor's size (right of it, below it), on the near side the element's own (left of it, above it); across,
            // half of both centred, both at -end, neither at -start. Slid against the near edge of what keeps it
            // inside (the room there includes its margin: the effect), neither counts; against the far edge, its size.
            var move = function (shift, ofBox, ofAnchor, dBox, dAnchor) {
                if (shift > 0) { return 0; }
                if (shift < 0) { return dBox; }
                return ofBox * dBox + ofAnchor * dAnchor;
            };
            var vertical = side === 'top' || side === 'bottom';
            var cross = variation === 'end' ? 1 : variation ? 0 : 0.5;
            var near = side === 'top' || side === 'left' ? 1 : 0;
            var x = off.x + (vertical ? move(slid.x || 0, cross, cross, dw, dRw) : move(slid.x || 0, near, 1 - near, dw, dRw));
            var y = off.y + (vertical ? move(slid.y || 0, near, 1 - near, dh, dRh) : move(slid.y || 0, cross, cross, dh, dRh));
            // the arrow as Popper 1 placed it: from the box's place before rounding, centred on the anchor less the
            // box's border, kept inside the box, rounded, then moved by its own 4.6.2 margin - a popover's arrow had
            // .3rem at each end, which Popper 1 counted in its size (Popper 2 centres the arrow in the box's client
            // area and rounds that: the case details dialog's history popover's arrow 1px apart). And by its side, as
            // Popper 1 wrote it, not by a transform: Chrome paints a laid-out box on whole pixels and a translated one
            // where it falls, so a popover's arrow at .3rem past a whole pixel had its edges drawn a fraction apart.
            var arrow = st.elements.arrow;
            var as = st.styles.arrow;
            if (arrow && as) {
                var alongY = !vertical;
                var am = el.classList.contains('popover') ? 0.3 * (parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16) : 0;
                var size = (alongY ? arrow.offsetHeight : arrow.offsetWidth) + 2 * am;
                var bcs = window.getComputedStyle(el);
                var border = parseFloat(alongY ? bcs.borderTopWidth : bcs.borderLeftWidth) || 0;
                var v = (alongY ? ref.y + R.height / 2 : ref.x + R.width / 2) - size / 2 - (alongY ? y : x) - border;
                var room = alongY ? el.offsetHeight + m.top + m.bottom : el.offsetWidth + m.left + m.right;
                var at = Math.round(Math.max(Math.min(room - size, v), 0)) + am;
                as.transform = '';
                as[alongY ? 'top' : 'left'] = at + 'px';
            }
            var rw = Math.round(R.width);
            var pw = Math.round(el.offsetWidth + m.left + m.right);
            var centred = place === 'top' || place === 'bottom';
            var across = !centred || rw % 2 === pw % 2 ? Math.round : Math.floor;
            x = across(x - m.left - (!variation && rw % 2 === 1 && pw % 2 === 1 ? 1 : 0)) + m.left;
            y = Math.round(y - m.top) + m.top;
            // with Popper 1's style too - a 3D translate on a layer of its own (will-change), which Chrome draws the
            // element's text on a little differently from a 2D one
            s.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0px)';
            s.willChange = 'transform';
            s.right = 'auto';
            s.bottom = 'auto';
        }
    };

    // Popper 1's flip (Bootstrap 4) tried only the opposite side, and only when the placement overflowed along its
    // own axis; Popper 2's, as Bootstrap 5 sets it up, tries top, right, bottom and left and counts an overflow on the
    // other axis too (the case details dialog's history popover moved from beside its icon to below it). Popper 1 also
    // kept 5px between the placed element and the edge it is kept inside (its flip and preventOverflow padding),
    // Popper 2 none (that popover sat 5px higher). So a tooltip, a popover and a dropdown menu are placed by Popper 1's
    // rules.
    var asPopper1 = function (cfg) {
        var mods = (cfg.modifiers || []).slice();
        var named = function (name) {
            var found = null;
            mods.forEach(function (m) { if (m.name === name) { found = m; } });
            if (!found) { found = {name: name}; mods.push(found); }
            return found;
        };
        // Popper 1 flipped to the opposite side whenever the preferred side overflowed, whether the opposite side had
        // room or not (then slid the element in); Popper 2 flips only to a side with room and otherwise keeps the
        // preferred one. The flip's padding says the opposite side always has room, so Popper 2 flips when Popper 1
        // did (a Vulnerabilities row menu with too little room below and 2px too little above opened above its row,
        // as before). An 'auto' placement keeps Popper 2's choice.
        var side = String(cfg.placement || '').split('-')[0];
        var opposite = {top: 'bottom', bottom: 'top', left: 'right', right: 'left'}[side];
        var pad = 5;
        if (opposite) { pad = {top: 5, right: 5, bottom: 5, left: 5}; pad[opposite] = -100000; }
        var flip = named('flip');
        flip.options = Object.assign({}, flip.options, {fallbackPlacements: undefined, altAxis: false, padding: pad});
        // and it slid the element along both axes to keep it inside, whether or not it still touched its anchor:
        // Popper 2 slides along one, tethered - a one-row table's row menu opened below the row and the table's
        // scroll box (.table-responsive) cut it off, where Bootstrap 4 moved it up into the box
        var keep = named('preventOverflow');
        keep.options = Object.assign({}, keep.options, {padding: 5, altAxis: true, tether: false});
        var styles = named('computeStyles');
        styles.options = Object.assign({}, styles.options, {adaptive: false});
        mods.push(popper1Place);
        return Object.assign({}, cfg, {modifiers: mods});
    };
    bs.Tooltip.Default.popperConfig = asPopper1;
    bs.Popover.Default.popperConfig = asPopper1;
    // A dropdown menu kept its stylesheet margin, which Popper 1 counted as part of the menu: below its toggle it sat
    // its margin-top away (3px from the theme's .dropdown-menu, 2px where 4.6.2's .125rem wins - the task and evidence
    // dialogs' menus), above it its margin-bottom away (none; a .dropup menu's .125rem), and flipped or slid inside its
    // box by its outer box (popper1Place) - measured on the timeline's, the dialogs', Asset Flags' and the
    // Vulnerabilities table's menus. So the offset is the menu's own margin on the side it opens to.
    bs.Dropdown.Default.offset = function (data, toggle) {
        var inst = toggle && bs.Dropdown.getInstance(toggle);
        var menu = inst && inst._menu;
        if (!menu) { return [0, 0]; }
        var m = sheetMargins(menu);
        return [0, {bottom: m.top, top: m.bottom, right: m.left, left: m.right}[String(data.placement).split('-')[0]] || 0];
    };
    bs.Dropdown.Default.popperConfig = asPopper1;

    // Bootstrap 5's Modal finds its .modal-dialog once, when the instance is made, and later calls into it whether it
    // was there or not (Bootstrap 4 skipped a missing one). IRIS fills a shared modal container with .load() and shows
    // some before the markup arrives (group_detail() and add_user() on #modal_access_control: "Illegal invocation"),
    // and reloads a container's markup between uses. So the dialog is looked up again just before Bootstrap 5 uses it -
    // showing the modal, and a static backdrop's bounce - and is the container itself while its markup has not arrived.
    var M = bs.Modal && bs.Modal.prototype;
    ['_showElement', '_triggerBackdropTransition'].forEach(function (name) {
        var own = M && M[name];
        if (typeof own !== 'function') { return; }
        M[name] = function () {
            this._dialog = this._element.querySelector('.modal-dialog') || this._element;
            return own.apply(this, arguments);
        };
    });

    // Bootstrap 5's focus trap moves focus into its dialog before it drops the other traps' listeners: with one dialog
    // open over another (the case details, then the access via groups dialog above it), the lower dialog's trap takes
    // the focus back from the dialog opening above it - and Escape then closes the lower one. Bootstrap 4 dropped the
    // old listener first. So the traps of the dialogs already open are switched off as another one starts to show, as
    // Bootstrap 4 left them.
    // Bootstrap 4 sent focus that left an open dialog back to the dialog itself; Bootstrap 5's trap sends it to the
    // dialog's first (or last) control, so the keys typed into a sweetalert dialog shown over a modal went into the
    // modal's first field (scripts/_swal_probe.js). The dialog itself takes it again, as with Bootstrap 4.
    var asBootstrap4 = function (trap) {
        var P = trap && Object.getPrototypeOf(trap);
        if (!P || P.__irisTrap || typeof P._handleFocusin !== 'function') { return; }
        P.__irisTrap = true;
        P._handleFocusin = function (event) {
            var el = this._config.trapElement;
            if (event.target === document || event.target === el || el.contains(event.target)) { return; }
            el.focus();
        };
    };
    document.addEventListener('show.bs.modal', function (e) {
        var self = bs.Modal.getInstance(e.target);
        if (self) { asBootstrap4(self._focustrap); }
        document.querySelectorAll('.modal.show').forEach(function (m) {
            if (m === e.target) { return; }
            var inst = bs.Modal.getInstance(m);
            var trap = inst && inst._focustrap;
            if (trap && typeof trap.deactivate === 'function') { trap.deactivate(); }
        });
    });

    // Bootstrap 5 answers a key pressed in any .dropdown-menu - the pickers' too, which picker_compat.js draws as
    // bootstrap-select's and bootstrap-multiselect's markup - by finding that menu's toggle, and throws when there is
    // none ("Cannot read properties of undefined (reading 'parentNode')", an Escape in a picker's search). Bootstrap 4
    // left such a key alone. A menu without a toggle gets an idle dropdown, so Bootstrap 5 leaves it alone too.
    var getOrCreate = bs.Dropdown.getOrCreateInstance;
    var idle = {show: function () {}, hide: function () {}, toggle: function () {}, update: function () {},
                _isShown: function () { return false; }, _selectMenuItem: function () {}};
    bs.Dropdown.getOrCreateInstance = function (element) {
        return element ? getOrCreate.apply(this, arguments) : idle;
    };

    document.addEventListener('shown.bs.dropdown', function (e) {
        var p = e.target && e.target.parentNode;
        if (p && p.classList) { p.classList.add('show'); }
    });
    document.addEventListener('hidden.bs.dropdown', function (e) {
        var p = e.target && e.target.parentNode;
        if (p && p.classList) { p.classList.remove('show'); }
    });
})();
