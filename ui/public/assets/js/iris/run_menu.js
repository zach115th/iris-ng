/* iris-ng 2026-12-21: the Run menus. A lightning-bolt Run button on the case header (every case tab), on the detail
 * panes of an asset, an IOC, a task and an evidence item, and in a note's toolbar. Its menu lists what can run on that
 * one object - the AI workflows offered in this menu, the webhooks with an entry for it and the modules' manual
 * actions: GET /dim/hooks/options/<type>/list, the list every item menu reads - and an entry goes to
 * POST /dim/hooks/call through common.js's init_module_processing(), as the older menus do.
 *
 * Vanilla JS: the case header draws before jQuery. The menu itself lives on <body>, so a pane that draws itself again
 * keeps an open menu: while it is open the menu follows its button, or the new button of the same object, and closes
 * when there is none. Every name is drawn as text. The case header says (data-run-allowed / data-run-sources) whether
 * the viewer may run anything here - /dim/hooks/call asks full access to the case - and which Settings pages that add
 * entries they can open (business/settings_nav.py RUN_SOURCES), for an empty menu to name. */
(function () {
    'use strict';

    // the object types with a Run button: [one, many]
    var TYPES = {
        'case': ['case', 'cases'], 'asset': ['asset', 'assets'], 'ioc': ['IOC', 'IOCs'], 'note': ['note', 'notes'],
        'task': ['task', 'tasks'], 'evidence': ['evidence item', 'evidence items']
    };
    // the menu names of business/settings_nav.py's Run sources, for an empty menu (a key the page did not send is
    // never drawn: the hrefs and words are these constants)
    var SOURCES = {
        ai_workflows: {href: '/manage/ai-workflows', label: 'Settings › AI › Workflows',
            what: function (many) { return 'an AI workflow that runs by hand, with ' + many + ' ticked in its Run menus'; }},
        webhooks: {href: '/manage/webhooks', label: 'Settings › Integrations › Webhooks',
            what: function (many) { return 'a webhook with an entry in the ' + many + ' menu'; }},
        modules: {href: '/manage/modules', label: 'Settings › Integrations › Modules',
            what: function (many) { return 'a module with a manual action on ' + many; }}
    };
    var SOURCE_ORDER = ['ai_workflows', 'webhooks', 'modules'];
    var GROUPS = [['workflows', 'AI workflows'], ['webhooks', 'Webhooks'], ['modules', 'Modules']];
    var FILTER_FROM = 8;
    var ZAP = 'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63' +
        'l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z';
    var SVG_NS = 'http://www.w3.org/2000/svg';

    // what each type's menu holds: undefined = not read yet, null = could not be read, [] = read and empty
    var S = {opts: {}, loading: {}, open: null};

    // a whole number above 0 (an id read from the page), else 0
    function whole(v) {
        var n = typeof v === 'number' ? v : (/^\d{1,16}$/.test(String(v == null ? '' : v)) ? parseInt(String(v), 10) : NaN);
        return isFinite(n) && n > 0 && n < 9007199254740991 && Math.floor(n) === n ? n : 0;
    }

    function typeOf(v) {
        return Object.prototype.hasOwnProperty.call(TYPES, v) ? v : null;
    }

    // ------------------------------------------------------------------ pure parts (the node suite drives them)

    function kindOf(entry) {
        var m = String(entry && entry.module_name || '');
        if (m.indexOf('aiwf:') === 0) { return 'workflows'; }
        if (m.indexOf('webhook:') === 0) { return 'webhooks'; }
        return 'modules';
    }

    function labelOf(entry) {
        var t = entry && entry.manual_hook_ui_name;
        return t == null || String(t) === '' ? String(entry && entry.module_name || '') : String(t);
    }

    // every word of the filter in the label or the module's name, case ignored
    function filter(entries, query) {
        var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
        if (!words.length) { return entries.slice(); }
        return entries.filter(function (e) {
            var hay = (labelOf(e) + ' ' + String(e.module_name || '')).toLowerCase();
            return words.every(function (w) { return hay.indexOf(w) >= 0; });
        });
    }

    // [{key, title, items: [{entry, index}]}] in GROUPS' order, empty groups left out; `index` = the entry's place in
    // the list read from the server
    function groups(entries, query) {
        var kept = filter(entries, query);
        return GROUPS.map(function (g) {
            return {key: g[0], title: g[1], items: kept.filter(function (e) { return kindOf(e) === g[0]; })
                .map(function (e) { return {entry: e, index: entries.indexOf(e)}; })};
        }).filter(function (g) { return g.items.length > 0; });
    }

    // what an empty menu says: {text, links: [{key, href, label, what}], ask}
    function emptyHelp(type, sources, cid) {
        var t = TYPES[type], keys = SOURCE_ORDER.filter(function (k) { return (sources || []).indexOf(k) >= 0; });
        var q = whole(cid) ? '?cid=' + whole(cid) : '';
        return {
            text: 'Nothing runs on ' + t[1] + ' yet.',
            links: keys.map(function (k) {
                return {key: k, href: SOURCES[k].href + q, label: SOURCES[k].label, what: SOURCES[k].what(t[1])};
            }),
            ask: keys.length ? null : 'An administrator can add a module, a webhook or an AI workflow that runs on ' + t[1] + '.'
        };
    }

    // ------------------------------------------------------------------ the page

    function shell() { return document.getElementById('iris-cshell'); }

    function pageState() {
        var sh = shell();
        var sources = sh ? String(sh.getAttribute('data-run-sources') || '').split(/\s+/).filter(function (k) {
            return Object.prototype.hasOwnProperty.call(SOURCES, k);
        }) : [];
        return {cid: sh ? whole(sh.getAttribute('data-case-id')) : 0, sources: sources,
                canRun: !!sh && sh.getAttribute('data-run-allowed') === '1'};
    }

    function load(type) {
        if (S.loading[type]) { return S.loading[type]; }
        S.loading[type] = fetch('/dim/hooks/options/' + type + '/list', {credentials: 'same-origin', headers: {'Accept': 'application/json'}})
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (body) {
                S.opts[type] = body && body.status === 'success' && Array.isArray(body.data) ? body.data.filter(function (e) {
                    return e && typeof e === 'object';
                }) : null;
            }, function () { S.opts[type] = null; })
            .then(function () { S.loading[type] = null; });
        return S.loading[type];
    }

    function zap(size) {
        var svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', String(size)); svg.setAttribute('height', String(size));
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        var p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', ZAP);
        svg.appendChild(p);
        return svg;
    }

    function chevron() {
        var svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', '12'); svg.setAttribute('height', '12'); svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
        var p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', 'm6 9 6 6 6-6');
        svg.appendChild(p);
        return svg;
    }

    // A Run button for one object: `opts.icon` = the lightning bolt alone (the note toolbar), `opts.cls` = more classes.
    function button(type, id, opts) {
        opts = opts || {};
        type = typeOf(type);
        if (!type) { return null; }
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'iris-run-btn' + (opts.icon ? ' iris-run-icon' : '') + (opts.cls ? ' ' + String(opts.cls).replace(/[^\w -]/g, '') : '');
        b.setAttribute('data-run-type', type);
        b.setAttribute('data-run-id', String(whole(id)));
        b.setAttribute('aria-haspopup', 'menu');
        b.setAttribute('aria-expanded', 'false');
        b.setAttribute('title', 'Run on this ' + TYPES[type][0]);
        b.setAttribute('aria-label', 'Run on this ' + TYPES[type][0]);
        b.appendChild(zap(opts.icon ? 15 : 14));
        if (!opts.icon) {
            var s = document.createElement('span');
            s.textContent = 'Run';
            b.appendChild(s);
            b.appendChild(chevron());
        }
        return b;
    }

    // The same button as markup, for the panes that draw themselves from a string.
    function html(type, id, opts) {
        var b = button(type, id, opts);
        return b ? b.outerHTML : '';
    }

    // Point a static button (the note's) at another object.
    function target(el, id) {
        if (!el) { return; }
        el.setAttribute('data-run-id', String(whole(id)));
        if (S.open && S.open.anchor === el) { close(false); }
    }

    // ------------------------------------------------------------------ the open menu

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text != null) { e.textContent = String(text); }
        return e;
    }

    function items() {
        return S.open ? Array.prototype.slice.call(S.open.menu.querySelectorAll('.iris-run-item:not([disabled])')) : [];
    }

    function draw(focusFirst) {
        var o = S.open;
        if (!o) { return; }
        var menu = o.menu, t = TYPES[o.type], page = pageState();
        var keepFilter = o.filterValue;
        menu.textContent = '';
        var head = el('div', 'iris-run-mh');
        head.appendChild(el('span', null, 'Run on this ' + t[0]));
        if (window.IrisHelp && typeof window.IrisHelp.icon === 'function') {
            var tip = document.createElement('span');
            tip.innerHTML = window.IrisHelp.icon('case.run', {cls: 'ms-1'});
            while (tip.firstChild) { head.appendChild(tip.firstChild); }
        }
        menu.appendChild(head);
        var entries = S.opts[o.type];
        if (entries === undefined) {
            menu.appendChild(el('div', 'iris-run-note', 'Loading…'));
            menu.setAttribute('aria-busy', 'true');
            load(o.type).then(function () { if (S.open === o) { draw(true); } });
            return;
        }
        menu.removeAttribute('aria-busy');
        if (entries === null) {
            menu.appendChild(el('div', 'iris-run-note', 'What can run here could not be read.'));
            var retry = el('button', 'iris-run-item iris-run-retry', 'Try again');
            retry.type = 'button';
            retry.setAttribute('role', 'menuitem');
            retry.addEventListener('click', function (e) {
                e.stopPropagation();
                S.opts[o.type] = undefined;
                draw(true);
            });
            menu.appendChild(retry);
            if (focusFirst) { retry.focus(); }
            return;
        }
        if (!entries.length) {
            var help = emptyHelp(o.type, page.sources, page.cid);
            var box = el('div', 'iris-run-empty');
            box.appendChild(el('div', 'iris-run-note', help.text));
            if (help.links.length) {
                box.appendChild(el('div', 'iris-run-note', 'Add one in:'));
                help.links.forEach(function (l) {
                    var a = el('a', 'iris-run-link');
                    a.setAttribute('href', l.href);
                    a.setAttribute('role', 'menuitem');
                    a.setAttribute('data-source', l.key);
                    a.appendChild(el('span', 'iris-run-link-l', l.label));
                    a.appendChild(el('span', 'iris-run-link-w', l.what));
                    box.appendChild(a);
                });
            } else {
                box.appendChild(el('div', 'iris-run-note', help.ask));
            }
            menu.appendChild(box);
            if (focusFirst) {
                var first = box.querySelector('a');
                (first || o.anchor).focus();
            }
            return;
        }
        if (!page.canRun) {
            menu.appendChild(el('div', 'iris-run-note iris-run-ro', 'Running needs full access to this case.'));
        }
        var input = null;
        if (entries.length >= FILTER_FROM) {
            input = el('input', 'form-control form-control-sm iris-run-filter');
            input.type = 'search';
            input.setAttribute('placeholder', 'Find');
            input.setAttribute('aria-label', 'Find in the Run menu');
            input.value = keepFilter || '';
            menu.appendChild(input);
        }
        var list = el('div', 'iris-run-list');
        menu.appendChild(list);
        function fill() {
            list.textContent = '';
            var gs = groups(entries, input ? input.value : '');
            if (!gs.length) {
                list.appendChild(el('div', 'iris-run-note', 'Nothing matches.'));
                return;
            }
            gs.forEach(function (g) {
                var grp = el('div', 'iris-run-group');
                grp.setAttribute('role', 'group');
                grp.setAttribute('aria-label', g.title);
                grp.setAttribute('data-group', g.key);
                var gh = el('div', 'iris-run-gh', g.title);
                gh.setAttribute('aria-hidden', 'true');
                grp.appendChild(gh);
                list.appendChild(grp);
                g.items.forEach(function (it) {
                    var b = el('button', 'iris-run-item');
                    b.type = 'button';
                    b.setAttribute('role', 'menuitem');
                    b.setAttribute('data-kind', g.key);
                    b.setAttribute('data-index', String(it.index));
                    b.textContent = labelOf(it.entry);
                    b.setAttribute('title', labelOf(it.entry));
                    if (!page.canRun) { b.disabled = true; }
                    grp.appendChild(b);
                });
            });
        }
        fill();
        if (input) {
            input.addEventListener('input', function () { o.filterValue = input.value; fill(); });
            input.addEventListener('keydown', function (e) {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    var f = items()[0];
                    if (f) { f.focus(); }
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    var all = items();
                    if (all.length === 1) { all[0].click(); }
                }
            });
        }
        if (focusFirst) {
            if (input) { input.focus(); } else {
                var one = items()[0];
                (one || menu).focus();
            }
        }
    }

    function place() {
        var o = S.open;
        if (!o) { return; }
        if (!document.body.contains(o.anchor)) {
            // the pane drew itself again: the same object's new button, else the menu goes
            var again = document.querySelector('.iris-run-btn[data-run-type="' + o.type + '"][data-run-id="' + o.id + '"]');
            if (!again) { close(false); return; }
            o.anchor = again;
            again.setAttribute('aria-expanded', 'true');
        }
        var r = o.anchor.getBoundingClientRect(), m = o.menu;
        if (r.width === 0 && r.height === 0) { close(false); return; }
        var w = m.offsetWidth, h = m.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
        var left = r.right - w;
        if (left < 8) { left = Math.min(r.left, vw - w - 8); }
        left = Math.max(8, left);
        var top = r.bottom + 6;
        if (top + h > vh - 8 && r.top - 6 - h > 8) { top = r.top - 6 - h; }
        m.style.left = Math.round(left) + 'px';
        m.style.top = Math.round(top) + 'px';
        o.frame = window.requestAnimationFrame(place);
    }

    function open(anchor) {
        var type = typeOf(anchor.getAttribute('data-run-type')), id = whole(anchor.getAttribute('data-run-id'));
        if (!type || !id) { return; }
        close(false);
        var menu = el('div', 'iris-run-menu');
        menu.setAttribute('role', 'menu');
        menu.setAttribute('tabindex', '-1');
        menu.setAttribute('aria-label', 'Run on this ' + TYPES[type][0]);
        document.body.appendChild(menu);
        S.open = {type: type, id: id, anchor: anchor, menu: menu, frame: 0, filterValue: ''};
        anchor.setAttribute('aria-expanded', 'true');
        menu.addEventListener('click', onMenuClick);
        menu.addEventListener('keydown', onMenuKey);
        draw(true);
        place();
    }

    function close(focusAnchor) {
        var o = S.open;
        if (!o) { return; }
        S.open = null;
        if (o.frame) { window.cancelAnimationFrame(o.frame); }
        if (o.menu.parentNode) { o.menu.parentNode.removeChild(o.menu); }
        o.anchor.setAttribute('aria-expanded', 'false');
        if (focusAnchor && document.body.contains(o.anchor)) { o.anchor.focus(); }
    }

    function run(o, entry) {
        close(true);
        if (typeof window.init_module_processing !== 'function') { return; }
        window.init_module_processing([o.id], String(entry.hook_name), labelOf(entry), String(entry.module_name), o.type);
    }

    function onMenuClick(e) {
        var o = S.open;
        var b = e.target.closest ? e.target.closest('.iris-run-item[data-index]') : null;
        if (!o || !b || b.disabled) { return; }
        e.preventDefault();
        var entries = S.opts[o.type] || [], i = parseInt(b.getAttribute('data-index'), 10);
        var entry = i >= 0 && i < entries.length ? entries[i] : null;
        if (entry) { run(o, entry); }
    }

    function onMenuKey(e) {
        if (!S.open) { return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
        if (e.key === 'Tab') { close(false); return; }
        if (e.target && e.target.classList && e.target.classList.contains('iris-run-filter')) { return; }
        var all = Array.prototype.slice.call(S.open.menu.querySelectorAll('.iris-run-item:not([disabled]), a.iris-run-link'));
        if (!all.length) { return; }
        var at = all.indexOf(document.activeElement);
        var next = null;
        if (e.key === 'ArrowDown') { next = all[(at + 1) % all.length]; }
        else if (e.key === 'ArrowUp') { next = all[at <= 0 ? all.length - 1 : at - 1]; }
        else if (e.key === 'Home') { next = all[0]; }
        else if (e.key === 'End') { next = all[all.length - 1]; }
        if (next) { e.preventDefault(); next.focus(); }
    }

    document.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.iris-run-btn') : null;
        if (b) {
            e.preventDefault();
            var same = S.open && S.open.anchor === b;
            if (same) { close(false); } else { open(b); }
            return;
        }
        if (S.open && !S.open.menu.contains(e.target)) { close(false); }
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && S.open && !S.open.menu.contains(e.target)) { close(true); }
    });

    window.IrisRunMenu = {
        button: button, html: html, target: target, close: function () { close(false); },
        // pure parts and constants, for the suites
        kindOf: kindOf, labelOf: labelOf, filter: filter, groups: groups, emptyHelp: emptyHelp,
        TYPES: TYPES, SOURCES: SOURCES, SOURCE_ORDER: SOURCE_ORDER, GROUPS: GROUPS, FILTER_FROM: FILTER_FROM
    };
})();
