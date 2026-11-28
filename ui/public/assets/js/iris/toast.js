/* IRIS toasts (IRIS-NG-v2.31.0) - the small notices at a corner of the page that close by themselves. They replace
 * bootstrap-notify: the same look and the same placement, stacking and motion, drawn on IRIS's own classes
 * (css/iris-theme.css, "Toasts"), with the text always set as text.
 *
 *   IrisToast.show(options) -> {el, close(), update(key, value)}
 *     type      'success' | 'danger' | 'warning' | 'info' | 'primary' | 'secondary' | 'default' | 'light' | 'dark'
 *               (default 'info'); 'danger' and 'warning' are announced at once (role="alert"), the others politely
 *               (role="status")
 *     title, message   text; the message sits in a <p> unless `paragraph: false`
 *     icon      the icon's classes ('fas fa-check')
 *     placement {from: 'bottom' | 'top', align: 'left' | 'right' | 'center'} (default bottom left)
 *     offset    pixels from the edges, a number or {x, y} (20); spacing  pixels between stacked toasts (10)
 *     zIndex    (2000); dismiss  show the Close button (true)
 *     duration  milliseconds before it starts closing, 0 = until closed (5000); the countdown stops while the pointer
 *               is over the toast or focus is inside it, and goes on when they leave
 *     animate   {enter, exit} classes of the theme's animations ('animated fadeIn' / 'animated fadeOut')
 *   IrisToast.closeAll()
 *
 *   $.notify(content, options) keeps bootstrap-notify 3.1's call shape for a page or template of one's own: its
 *   options are mapped (type, placement, offset, spacing, z_index, delay and timer - closing when the plugin closed -,
 *   allow_dismiss, animate, onShow / onShown / onClose / onClosed) and markup in its title or message is shown as its
 *   text, a <p> kept as a paragraph; url, target, icon_type 'image', the progress bar and newest_on_top are not
 *   supported. $.notifyDefaults, $.notifyClose and $.notifyCloseExcept are kept too.
 */
(function () {
    'use strict';

    var seq = 0;
    var ANIM_START = 'animationstart', ANIM_END = 'animationend';
    var DEFAULTS = {
        type: 'info', title: '', message: '', icon: '', paragraph: true,
        placement: {from: 'bottom', align: 'left'}, offset: 20, spacing: 10, zIndex: 2000, dismiss: true,
        duration: 5000, animate: {enter: 'animated fadeIn', exit: 'animated fadeOut'},
        onShow: null, onShown: null, onClose: null, onClosed: null
    };

    function words(s) { return String(s || '').split(/\s+/).filter(Boolean); }
    function typeOf(t) { var w = words(t)[0] || 'info'; return /^[a-z0-9_-]+$/i.test(w) ? w.toLowerCase() : 'info'; }
    // the height jQuery's outerHeight() reads - the computed border-box height, fractions kept
    function outerHeight(el) {
        var cs = getComputedStyle(el), h = parseFloat(cs.height) || 0;
        if (cs.boxSizing !== 'border-box') {
            h += (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
               + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
        }
        return h;
    }
    function px(v) { return typeof v === 'number' ? v + 'px' : v; }
    function live(pos) {
        return Array.prototype.slice.call(document.querySelectorAll('.iris-toast[data-iris-toast-position="' + pos + '"]'))
            .filter(function (e) { return !e.classList.contains('iris-toast-closing'); });
    }
    function once(el, names, fn) {
        var h = function (e) { if (e.target !== el) { return; } el.removeEventListener(names, h); fn(e); };
        el.addEventListener(names, h);
    }
    function call(fn, self, arg) { if (typeof fn === 'function') { try { fn.call(self, arg); } catch (e) { setTimeout(function () { throw e; }); } } }

    function fill(span, nodes) {
        while (span.firstChild) { span.removeChild(span.firstChild); }
        nodes.forEach(function (n) { span.appendChild(n); });
    }
    function messageNodes(o) {
        if (o.messageNodes) { return o.messageNodes; }
        if (o.paragraph === false) { return [document.createTextNode(String(o.message == null ? '' : o.message))]; }
        var p = document.createElement('p');
        p.textContent = String(o.message == null ? '' : o.message);
        return [p];
    }

    function Toast(options) {
        var o = {}, k;
        for (k in DEFAULTS) { o[k] = DEFAULTS[k]; }
        for (k in options || {}) { if (options[k] !== undefined) { o[k] = options[k]; } }
        o.placement = {from: (o.placement && o.placement.from) || 'bottom', align: (o.placement && o.placement.align) || 'left'};
        if (typeof o.offset === 'number' || typeof o.offset === 'string') { o.offset = {x: Number(o.offset), y: Number(o.offset)}; }
        o.offset = {x: Number(o.offset && o.offset.x) || 0, y: Number(o.offset && o.offset.y) || 0};
        o.animate = o.animate || {};
        this.o = o;
        this.type = typeOf(o.type);
        this.pos = o.placement.from + '-' + o.placement.align;
        this.closing = false;
        this.hover = false;
        this.focus = false;
        this.timer = null;
        this.remaining = Math.max(0, Number(o.duration) || 0);
        this.build();
        this.place();
        this.bind();
    }

    Toast.prototype.build = function () {
        var o = this.o, id = 'iris-toast-' + (++seq);
        var el = document.createElement('div');
        el.className = 'iris-toast iris-toast-' + this.type;
        el.setAttribute('role', this.type === 'danger' || this.type === 'warning' ? 'alert' : 'status');
        el.setAttribute('aria-labelledby', id + '-title ' + id + '-message');
        el.setAttribute('data-iris-toast-position', this.pos);

        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'iris-toast-close';
        close.setAttribute('aria-label', 'Close');
        close.textContent = '×';
        close.style.zIndex = String(Number(o.zIndex) + 2);
        if (!o.dismiss) { close.style.display = 'none'; }

        var icon = document.createElement('span');
        icon.className = 'iris-toast-icon';
        words(o.icon).forEach(function (c) { icon.classList.add(c); });
        icon.setAttribute('aria-hidden', 'true');

        var title = document.createElement('span');
        title.className = 'iris-toast-title';
        title.id = id + '-title';
        if (o.titleNodes) { fill(title, o.titleNodes); } else { title.textContent = String(o.title == null ? '' : o.title); }

        var message = document.createElement('span');
        message.className = 'iris-toast-message';
        message.id = id + '-message';
        fill(message, messageNodes(o));

        // the plugin's template: a space after the icon and after the title
        el.appendChild(close);
        el.appendChild(icon);
        el.appendChild(document.createTextNode(' '));
        el.appendChild(title);
        el.appendChild(document.createTextNode(' '));
        el.appendChild(message);
        this.el = el;
        this.parts = {close: close, icon: icon, title: title, message: message};
    };

    Toast.prototype.place = function () {
        var o = this.o, el = this.el, from = o.placement.from, y = o.offset.y, self = this;
        live(this.pos).forEach(function (e) {
            y = Math.max(y, parseInt(getComputedStyle(e)[from], 10) + parseInt(outerHeight(e), 10) + parseInt(o.spacing, 10));
        });
        el.style.zIndex = String(Number(o.zIndex));
        el.style[from] = y + 'px';
        if (o.placement.align === 'center') { el.style.left = '0px'; el.style.right = '0px'; }
        else { el.style[o.placement.align] = o.offset.x + 'px'; }
        words(o.animate.enter).forEach(function (c) { el.classList.add(c); });
        document.body.appendChild(el);
        call(o.onShow, el);
        var started = false;
        once(el, ANIM_START, function () { started = true; });
        once(el, ANIM_END, function () {
            words(o.animate.enter).forEach(function (c) { el.classList.remove(c); });
            call(o.onShown, el);
        });
        setTimeout(function () { if (!started) { call(o.onShown, el); } }, 600);
        if (this.remaining > 0) { this.run(); }
        self.handle = {el: el, close: function () { self.close(); }, update: function (k, v) { self.update(k, v); }};
    };

    Toast.prototype.run = function () {
        var self = this;
        if (this.timer || this.closing || this.remaining <= 0 || this.hover || this.focus) { return; }
        this.startedAt = Date.now();
        this.timer = setTimeout(function () { self.timer = null; self.close(); }, this.remaining);
    };

    Toast.prototype.pause = function () {
        if (!this.timer) { return; }
        clearTimeout(this.timer);
        this.timer = null;
        this.remaining = Math.max(1, this.remaining - (Date.now() - this.startedAt));
    };

    Toast.prototype.bind = function () {
        var self = this, el = this.el;
        this.parts.close.addEventListener('click', function () { self.close(); });
        el.addEventListener('mouseenter', function () { self.hover = true; self.pause(); });
        el.addEventListener('mouseleave', function () { self.hover = false; self.run(); });
        el.addEventListener('focusin', function () { self.focus = true; self.pause(); });
        el.addEventListener('focusout', function (e) {
            if (e.relatedTarget && el.contains(e.relatedTarget)) { return; }
            self.focus = false;
            self.run();
        });
    };

    Toast.prototype.close = function () {
        var o = this.o, el = this.el, from = o.placement.from, started = false;
        if (this.closing) { return; }
        this.closing = true;
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        if (!el.isConnected) { return; }
        var at = parseInt(getComputedStyle(el)[from], 10);
        el.classList.add('iris-toast-closing');
        words(o.animate.exit).forEach(function (c) { el.classList.add(c); });
        this.reposition(at);
        call(o.onClose, el);
        once(el, ANIM_START, function () { started = true; });
        once(el, ANIM_END, function () { el.remove(); call(o.onClosed, el); });
        setTimeout(function () { if (!started) { el.remove(); call(o.onClosed, el); } }, 600);
    };

    // the toasts placed after this one at the same corner move to where it was, each on the one before
    Toast.prototype.reposition = function (at) {
        var o = this.o, from = o.placement.from, s = at, n = this.el.nextElementSibling;
        for (; n; n = n.nextElementSibling) {
            if (!n.classList.contains('iris-toast') || n.classList.contains('iris-toast-closing')
                || n.getAttribute('data-iris-toast-position') !== this.pos) { continue; }
            n.style[from] = px(s);
            s = parseInt(s, 10) + parseInt(o.spacing, 10) + outerHeight(n);
        }
    };

    Toast.prototype.update = function (key, value) {
        var values = {}, self = this, k;
        if (typeof key === 'string') { values[key] = value; } else { values = key || {}; }
        for (k in values) {
            var v = values[k];
            if (k === 'type') {
                this.el.classList.remove('iris-toast-' + this.type);
                this.type = typeOf(v);
                this.el.classList.add('iris-toast-' + this.type);
                this.el.setAttribute('role', this.type === 'danger' || this.type === 'warning' ? 'alert' : 'status');
            } else if (k === 'icon') {
                words(this.o.icon).forEach(function (c) { self.parts.icon.classList.remove(c); });
                this.o.icon = v;
                words(v).forEach(function (c) { self.parts.icon.classList.add(c); });
            } else if (k === 'title') {
                fill(this.parts.title, v && v.nodeType ? [v] : (Array.isArray(v) ? v : [document.createTextNode(String(v == null ? '' : v))]));
            } else if (k === 'message') {
                fill(this.parts.message, Array.isArray(v) ? v : messageNodes({message: v, paragraph: this.o.paragraph}));
            }
        }
        this.reposition(outerHeight(this.el) + parseInt(this.o.spacing, 10) + parseInt(this.o.offset.y, 10));
    };

    var IrisToast = {
        show: function (options) { return new Toast(options).handle; },
        closeAll: function (filter) {
            Array.prototype.slice.call(document.querySelectorAll('.iris-toast:not(.iris-toast-closing)')).forEach(function (el) {
                if (!filter || filter(el)) { var b = el.querySelector('.iris-toast-close'); if (b) { b.click(); } }
            });
        }
    };
    window.IrisToast = IrisToast;

    // ------------------------------------------------------------ bootstrap-notify's $.notify, on IrisToast
    var $ = window.jQuery;
    if (!$) { return; }

    var pluginDefaults = {
        type: 'info', allow_dismiss: true, placement: {from: 'top', align: 'right'}, offset: 20, spacing: 10, z_index: 1031,
        delay: 5000, timer: 1000, animate: {enter: 'animated fadeInDown', exit: 'animated fadeOutUp'},
        onShow: null, onShown: null, onClose: null, onClosed: null
    };

    // markup shown as its text; a top-level <p> stays a paragraph (the wrappers used to send one)
    function htmlNodes(html) {
        var body = new DOMParser().parseFromString('<!doctype html><body>' + String(html == null ? '' : html), 'text/html').body;
        return Array.prototype.map.call(body.childNodes, function (n) {
            if (n.nodeType === 1 && n.tagName === 'P') { var p = document.createElement('p'); p.textContent = n.textContent; return p; }
            return document.createTextNode(n.textContent);
        });
    }

    // the plugin counted down in steps of `timer` and closed at the first step past -timer
    function pluginDuration(delay, timer) {
        delay = parseInt(delay, 10) || 0;
        timer = parseInt(timer, 10) || 1000;
        if (delay <= 0) { return 0; }
        return Math.ceil((delay + timer) / timer) * timer;
    }

    $.notify = function (content, options) {
        var c = typeof content === 'object' && content !== null ? content : {message: content};
        var s = $.extend(true, {}, pluginDefaults, options || {});
        var handle = IrisToast.show({
            type: s.type, icon: c.icon || '', titleNodes: htmlNodes(c.title || '').length ? htmlNodes(c.title) : null,
            title: '', messageNodes: htmlNodes(typeof content === 'object' && content !== null ? c.message : content),
            placement: s.placement, offset: s.offset, spacing: s.spacing, zIndex: s.z_index, dismiss: s.allow_dismiss !== false,
            duration: pluginDuration(s.delay, s.timer), animate: s.animate,
            onShow: s.onShow, onShown: s.onShown, onClose: s.onClose, onClosed: s.onClosed
        });
        return {$ele: $(handle.el), close: handle.close, update: function (k, v) {
            var vals = {}, out = {};
            if (typeof k === 'string') { vals[k] = v; } else { vals = k || {}; }
            Object.keys(vals).forEach(function (key) {
                out[key] = key === 'title' || key === 'message' ? htmlNodes(vals[key]) : vals[key];
            });
            handle.update(out);
        }};
    };
    $.notifyDefaults = function (o) { pluginDefaults = $.extend(true, {}, pluginDefaults, o || {}); return pluginDefaults; };
    $.notifyClose = function (which) {
        if (which === 'warning') { which = 'danger'; }
        if (which === undefined || which === 'all') { IrisToast.closeAll(); return; }
        if (['success', 'info', 'warning', 'danger'].indexOf(which) >= 0) {
            IrisToast.closeAll(function (el) { return el.classList.contains('iris-toast-' + which); });
            return;
        }
        IrisToast.closeAll(function (el) { return el.getAttribute('data-iris-toast-position') === which; });
    };
    $.notifyCloseExcept = function (which) {
        if (which === 'warning') { which = 'danger'; }
        IrisToast.closeAll(function (el) { return !el.classList.contains('iris-toast-' + which); });
    };
})();
