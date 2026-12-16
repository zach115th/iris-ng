/* The top bar's Search box (iris-ng 2026-12-15). Vanilla JS: the navigation renders before jQuery loads.
 *
 * Typing two characters or more asks GET /search/quick for a few matches of every kind (cases, IOCs, assets,
 * timeline events, tasks, notes, evidence, comments), in the current case or everywhere - the same cases the Search
 * page covers. Ctrl or Cmd + / focuses the box from anywhere but a code editor; the arrow keys pick a result, Enter
 * opens it (or, with none picked, the Search page), Escape closes the list. Every link is rebuilt here from the
 * server's (whole numbers and a fixed list of pages); every text goes in as textContent. */
(function () {
    'use strict';

    var MIN = 2;
    var MAX = 200;
    var WAIT_MS = 350;
    var KINDS = ['cases', 'ioc', 'assets', 'events', 'tasks', 'notes', 'evidence', 'comments'];
    var PAGES = ['ioc', 'assets', 'tasks', 'notes', 'timeline', 'evidences'];

    var st = {
        root: null, input: null, pop: null, body: null, note: null, open: null,
        caseId: null, scope: 'all', seq: 0, timer: null, rows: [], act: -1, last: null, kindsFound: []
    };

    function caseIdOf(root) {
        var v = root.getAttribute('data-case-id') || '';
        return /^[0-9]{1,10}$/.test(v) ? parseInt(v, 10) : null;
    }

    /* A result's link, rebuilt: /case?cid=N, or /case/<page>?cid=N&shared=M with <page> one of PAGES. */
    function rowHref(h) {
        if (typeof h !== 'string') return null;
        var m = /^\/case\?cid=([0-9]{1,10})$/.exec(h);
        if (m) return '/case?cid=' + parseInt(m[1], 10);
        m = /^\/case\/([a-z]+)\?cid=([0-9]{1,10})&shared=([0-9]{1,10})$/.exec(h);
        if (!m) return null;
        var i = PAGES.indexOf(m[1]);
        if (i < 0) return null;
        return '/case/' + PAGES[i] + '?cid=' + parseInt(m[2], 10) + '&shared=' + parseInt(m[3], 10);
    }

    function term() {
        return String(st.input.value || '').trim();
    }

    /* The Search page for the typed text: one kind (the page searches one at a time), narrowed to the current case
       when the box is. An IOC is matched there exactly, so the text is wrapped in % for a partial match. */
    function pageUrl(kind) {
        var q = term().slice(0, MAX);
        var k = KINDS.indexOf(kind) >= 0 ? KINDS[KINDS.indexOf(kind)] : null;
        if (k === 'ioc' && q && q.charAt(0) !== '%' && q.charAt(q.length - 1) !== '%') q = '%' + q + '%';
        var url = '/search?q=' + encodeURIComponent(q);
        if (k) url += '&kind=' + k;
        if (st.scope === 'case' && st.caseId) url += '&scope=case&cid=' + st.caseId;
        return url;
    }

    function show() {
        st.pop.style.display = '';
        st.input.setAttribute('aria-expanded', 'true');
    }

    function hide() {
        st.pop.style.display = 'none';
        st.input.setAttribute('aria-expanded', 'false');
        st.input.removeAttribute('aria-activedescendant');
    }

    function isOpen() {
        return st.pop.style.display !== 'none';
    }

    function setScope(scope) {
        st.scope = (scope === 'case' && st.caseId) ? 'case' : 'all';
        Array.prototype.forEach.call(st.root.querySelectorAll('.iris-ts-scopebtn'), function (b) {
            var on = b.getAttribute('data-scope') === st.scope;
            b.classList.toggle('iris-ts-on', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        st.note.textContent = st.scope === 'case' ? 'Case #' + st.caseId + ' only' : 'Every case';
    }

    function message(text) {
        st.body.innerHTML = '';
        st.rows = [];
        st.act = -1;
        var d = document.createElement('div');
        d.className = 'iris-ts-empty';
        d.textContent = text;
        st.body.appendChild(d);
    }

    function setOpenLink() {
        var first = st.kindsFound.length ? st.kindsFound[0] : null;
        st.open.href = term().length >= MIN ? pageUrl(first) : '/search';
    }

    function render(kinds) {
        st.body.innerHTML = '';
        st.rows = [];
        st.act = -1;
        st.kindsFound = [];
        var any = false;
        (kinds || []).forEach(function (k) {
            var kind = KINDS.indexOf(k.kind) >= 0 ? KINDS[KINDS.indexOf(k.kind)] : null;
            if (!kind) return;
            var rows = k.rows || [];
            if (!rows.length && k.failed !== true) return;
            var head = document.createElement('div');
            head.className = 'iris-ts-kind';
            var label = document.createElement('span');
            label.textContent = String(k.label || kind);
            head.appendChild(label);
            if (k.more === true || k.failed === true) {
                var more = document.createElement('a');
                more.className = 'iris-ts-more';
                more.href = pageUrl(kind);
                more.textContent = 'All results →';
                head.appendChild(more);
            }
            st.body.appendChild(head);
            if (k.failed === true) {
                var fail = document.createElement('div');
                fail.className = 'iris-ts-kindnote';
                fail.textContent = 'This kind took too long to search here; open it in Search.';
                st.body.appendChild(fail);
                return;
            }
            st.kindsFound.push(kind);
            rows.forEach(function (r) {
                var href = rowHref(r.href);
                if (!href) return;
                any = true;
                var a = document.createElement('a');
                a.className = 'iris-ts-row';
                a.href = href;
                a.id = 'iris-ts-r' + st.rows.length;
                a.setAttribute('role', 'option');
                var t = document.createElement('span');
                t.className = 'iris-ts-title';
                t.textContent = String(r.title || '');
                a.appendChild(t);
                var bits = [];
                if (r.sub) bits.push(String(r.sub));
                if (st.scope !== 'case' && r.case_name) bits.push(String(r.case_name));
                if (bits.length) {
                    var s = document.createElement('span');
                    s.className = 'iris-ts-sub';
                    s.textContent = bits.join(' · ');
                    a.appendChild(s);
                }
                st.body.appendChild(a);
                st.rows.push(a);
            });
        });
        if (!any && !st.body.firstChild) message('Nothing found.');
        setOpenLink();
    }

    function run() {
        var q = term();
        setOpenLink();
        if (q.length < MIN) {
            st.seq++;
            message('Type at least two characters.');
            return;
        }
        var key = st.scope + '|' + q;
        if (key === st.last) return;
        st.last = key;
        var seq = ++st.seq;
        message('Searching…');
        var url = '/search/quick?q=' + encodeURIComponent(q.slice(0, MAX)) +
            (st.scope === 'case' && st.caseId ? '&case_id=' + st.caseId : '');
        fetch(url, {headers: {'Accept': 'application/json'}, credentials: 'same-origin'})
            .then(function (r) {
                return r.json().then(function (j) { return {ok: r.ok, j: j}; },
                                     function () { return {ok: r.ok, j: null}; });
            })
            .then(function (res) {
                if (seq !== st.seq) return;   /* a newer search is on its way */
                if (!res.ok || !res.j || res.j.status !== 'success' || !res.j.data) {
                    st.last = null;
                    message((res.j && res.j.message) || 'The search failed.');
                    return;
                }
                render(res.j.data.kinds);
            })
            .catch(function () {
                if (seq !== st.seq) return;
                st.last = null;
                message('The search failed.');
            });
    }

    function schedule() {
        clearTimeout(st.timer);
        st.timer = setTimeout(run, WAIT_MS);
    }

    function activate(i) {
        st.rows.forEach(function (a) { a.classList.remove('iris-ts-act'); });
        st.act = i;
        if (i < 0 || i >= st.rows.length) {
            st.act = -1;
            st.input.removeAttribute('aria-activedescendant');
            return;
        }
        st.rows[i].classList.add('iris-ts-act');
        st.input.setAttribute('aria-activedescendant', st.rows[i].id);
        st.rows[i].scrollIntoView({block: 'nearest'});
    }

    function onKey(e) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!isOpen()) { show(); run(); return; }
            if (!st.rows.length) return;
            e.preventDefault();
            var n = st.rows.length;
            activate(e.key === 'ArrowDown' ? (st.act + 1) % n : (st.act <= 0 ? n - 1 : st.act - 1));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (st.act >= 0 && st.rows[st.act]) {
                window.location.href = st.rows[st.act].href;
            } else if (term().length >= MIN) {
                clearTimeout(st.timer);
                window.location.href = pageUrl(st.kindsFound.length ? st.kindsFound[0] : null);
            }
        } else if (e.key === 'Escape') {
            if (isOpen()) { e.preventDefault(); hide(); } else { st.input.blur(); }
        }
    }

    function init() {
        st.root = document.getElementById('iris-ts');
        if (!st.root || st.root.getAttribute('data-ready') === '1') return;
        st.root.setAttribute('data-ready', '1');
        st.input = document.getElementById('iris-ts-input');
        st.pop = document.getElementById('iris-ts-pop');
        st.body = document.getElementById('iris-ts-body');
        st.note = document.getElementById('iris-ts-scopenote');
        st.open = document.getElementById('iris-ts-open');
        st.caseId = caseIdOf(st.root);
        if (/Mac|iPhone|iPad/.test(navigator.platform || '')) st.input.placeholder = 'Search... (⌘ + /)';
        setScope(st.caseId ? 'case' : 'all');
        message('Type at least two characters.');

        st.input.addEventListener('focus', function () { show(); run(); });
        st.input.addEventListener('input', function () { show(); schedule(); });
        st.input.addEventListener('keydown', onKey);
        st.root.addEventListener('click', function (e) {
            var b = e.target.closest('.iris-ts-scopebtn');
            if (!b) return;
            e.preventDefault();
            setScope(b.getAttribute('data-scope'));
            st.last = null;
            run();
            st.input.focus();
        });
        st.body.addEventListener('mousemove', function (e) {
            var a = e.target.closest('a.iris-ts-row');
            if (a) activate(st.rows.indexOf(a));
        });
        document.addEventListener('click', function (e) {
            if (!st.root.contains(e.target) && !e.target.closest('.iris-help-pop')) hide();
        });
        document.addEventListener('keydown', function (e) {
            if (e.key !== '/' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
            /* a code editor keeps its own Ctrl + / (comment the line) */
            if (e.target && e.target.closest && e.target.closest('.ace_editor, .CodeMirror')) return;
            e.preventDefault();
            st.input.focus();
            st.input.select();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
}());
