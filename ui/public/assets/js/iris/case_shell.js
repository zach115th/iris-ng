/* v3 case shell hydration (all 8 case tabs). Vanilla JS on purpose — the
 * shell renders inside the content block, before jQuery loads (project
 * rule). Chrome only: AI surfaces / dual timeline / imports untouched. */

function iris_cshell_esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return {'&': '&amp;', '<': '&lt;', '>': '&gt;',
                '"': '&quot;', "'": '&#39;'}[c];
    });
}

function iris_cshell_initials(name) {
    var parts = String(name || '?').trim().split(/\s+/);
    var ini = parts[0].charAt(0) + (parts.length > 1
        ? parts[parts.length - 1].charAt(0) : '');
    return ini.toUpperCase();
}

var IRIS_CSHELL = {h: null, states: null, sevs: null, alertsSeq: 0};

/* iris-ng 2026-12-15: the outcome chip, the linked alerts and war rooms counts, "N tasks for you". Every value put
   into markup or a URL below is re-derived (parseInt, or a key of one of these literal tables); text goes in as
   textContent. */
var IRIS_CSHELL_OUTCOME_ICONS = {
    0: '<circle cx="12" cy="12" r="10"/><path d="M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5"/><path d="M12 17h.01"/>',
    1: '<circle cx="12" cy="12" r="10"/><line x1="9" x2="15" y1="15" y2="9"/>',
    2: '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
    3: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
    4: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    5: '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76"/><path d="m16 9-5.5 5.5L8 12"/>'
};
var IRIS_CSHELL_ICON_UNLINK = '<path d="M15 7h2a5 5 0 0 1 0 10h-2m-6 0H7A5 5 0 0 1 7 7h2"/>';
var IRIS_CSHELL_ICON_TASKS = '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>';
var IRIS_CSHELL_ROOM_STATUS = {open: 'Open', active: 'Active', standby: 'Standby', closed: 'Closed'};

function iris_cshell_svg(paths, size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
        'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
        'aria-hidden="true">' + paths + '</svg>';
}

function iris_cshell_plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
}

function iris_cshell_int(v) {
    var n = parseInt(v, 10);
    return (isFinite(n) && n > 0) ? n : 0;
}

/* The outcome the header carries, as a key of IRIS_CSHELL_OUTCOME_ICONS (0 = Unknown). */
function iris_cshell_outcome_id(h) {
    var n = parseInt(h && h.status_id, 10);
    return Object.prototype.hasOwnProperty.call(IRIS_CSHELL_OUTCOME_ICONS, n) ? n : 0;
}

function iris_cshell_outcome_name(h, id) {
    var found = ((h && h.outcomes) || []).filter(function (o) {
        return parseInt(o.id, 10) === id;
    })[0];
    return found ? String(found.name || '') : 'Unknown';
}

function iris_cshell_render_outcome(h) {
    var chip = document.getElementById('iris-cshell-outcome');
    if (!chip) return;
    var id = iris_cshell_outcome_id(h);
    var edit = h.can_edit === true;
    if (!edit && id === 0) { chip.style.display = 'none'; return; }
    chip.className = 'iris-cshell-chip iris-cshell-chipbtn iris-cshell-outcome oc-' + id +
        (edit ? '' : ' iris-cshell-ro');
    chip.innerHTML = iris_cshell_svg(IRIS_CSHELL_OUTCOME_ICONS[id], 12) + '<span></span>';
    chip.lastChild.textContent = id === 0 ? 'Outcome unknown' : iris_cshell_outcome_name(h, id);
    chip.title = edit ? 'Change case outcome' : 'Case outcome';
    if (edit) chip.removeAttribute('aria-disabled');
    else chip.setAttribute('aria-disabled', 'true');
    chip.style.display = '';
}

function iris_cshell_outcome_menu() {
    var h = IRIS_CSHELL.h || {};
    if (h.can_edit !== true) return;
    var cur = iris_cshell_outcome_id(h);
    var items = document.getElementById('iris-cshell-outcomemenu-items');
    items.innerHTML = '';
    (h.outcomes || []).forEach(function (o) {
        var id = parseInt(o.id, 10);
        if (!Object.prototype.hasOwnProperty.call(IRIS_CSHELL_OUTCOME_ICONS, id)) return;
        var a = document.createElement('a');
        a.href = '#';
        a.setAttribute('data-outcome-id', String(id));
        a.className = 'oc-' + id + (id === cur ? ' iris-cshell-current' : '');
        a.innerHTML = iris_cshell_svg(IRIS_CSHELL_OUTCOME_ICONS[id], 12) + ' <span></span>';
        a.lastChild.textContent = String(o.name || '');
        items.appendChild(a);
    });
    iris_cshell_toggle_menu('iris-cshell-outcomemenu');
}

function iris_cshell_render_counts(h, cid) {
    var na = iris_cshell_int(h.alerts_count);
    var aw = document.getElementById('iris-cshell-alertswrap');
    if (aw) {
        document.getElementById('iris-cshell-alerts-n').textContent = na ? String(na) : '';
        document.getElementById('iris-cshell-alerts').title =
            iris_cshell_plural(na, 'linked alert', 'linked alerts');
        aw.style.display = na ? '' : 'none';
    }
    var wr = h.war_rooms || {};
    var nr = iris_cshell_int(wr.total);
    var rw = document.getElementById('iris-cshell-roomswrap');
    if (rw) {
        document.getElementById('iris-cshell-rooms-n').textContent = nr ? String(nr) : '';
        document.getElementById('iris-cshell-rooms').title =
            'In ' + iris_cshell_plural(nr, 'war room', 'war rooms');
        rw.style.display = nr ? '' : 'none';
    }
    /* None = the header could not count them: the chip stays hidden rather than show a 0 it did not count. */
    if (h.suggestions_open === null || h.suggestions_open === undefined) return;
    var sc = {open: iris_cshell_int(h.suggestions_open), active: h.ai_workflows_active === true};
    if (window.IrisSuggestions && !IRIS_CSHELL.sgWatch) {
        IRIS_CSHELL.sgWatch = window.IrisSuggestions.watch('case', cid, iris_cshell_render_suggestions,
            {anchor: document.getElementById('iris-cshell-sgwrap'), initial: sc});
    } else {
        iris_cshell_render_suggestions(sc);
    }
}

/* "Suggestions · N" (iris-ng 2026-12-16): the open AI suggestions and questions on the case that the viewer sees,
   refreshed every minute. Shown while one is open or AI workflows are in use, so the panel's Run workflow and its
   history stay reachable. */
function iris_cshell_render_suggestions(c) {
    var w = document.getElementById('iris-cshell-sgwrap');
    if (!w || !c) return;
    var n = iris_cshell_int(c.open);
    document.getElementById('iris-cshell-sg-n').textContent = n ? '\u00b7 ' + n : '';
    var b = document.getElementById('iris-cshell-sg');
    b.title = n ? iris_cshell_plural(n, 'open AI suggestion or question', 'open AI suggestions and questions')
                : 'AI suggestions';
    b.classList.toggle('iris-sg-none', !n);
    w.style.display = (n || c.active) ? '' : 'none';
}

function iris_cshell_open_suggestions(cid, focus) {
    if (!window.IrisSuggestions || !cid) return;
    var h = IRIS_CSHELL.h || {};
    window.IrisSuggestions.open({entity_type: 'case', entity_id: cid, name: h.name, focus: focus || 0});
}

/* "N tasks for you" - the case's open tasks assigned to the viewer (Summary tab, row 2). */
function iris_cshell_my_tasks_el(h, cid) {
    var mt = h.my_tasks || {};
    var n = iris_cshell_int(mt.count);
    if (!n) return null;
    var a = document.createElement('a');
    a.className = 'iris-cshell-count iris-cshell-mytasks';
    a.id = 'iris-cshell-mytasks';
    a.style.color = '#f4c430';
    a.href = '/case/tasks?cid=' + cid;
    a.innerHTML = iris_cshell_svg(IRIS_CSHELL_ICON_TASKS, 12);
    a.appendChild(document.createTextNode(' ' + iris_cshell_plural(n, 'task', 'tasks') + ' for you \u2192'));
    var titles = (mt.tasks || []).map(function (t) { return String(t.title || ''); });
    if (n > titles.length) titles.push('and ' + (n - titles.length) + ' more');
    a.title = titles.join('\n');
    return a;
}

function iris_cshell_room_rows() {
    var h = IRIS_CSHELL.h || {};
    var wr = h.war_rooms || {};
    var total = iris_cshell_int(wr.total);
    var hidden = iris_cshell_int(wr.hidden);
    document.getElementById('iris-cshell-rooms-head').textContent =
        'In ' + iris_cshell_plural(total, 'war room', 'war rooms');
    var items = document.getElementById('iris-cshell-roomsmenu-items');
    items.innerHTML = '';
    var rooms = wr.rooms || [];
    rooms.forEach(function (r) {
        var id = iris_cshell_int(r.id);
        if (!id) return;
        var li = document.createElement('div');
        li.className = 'iris-cshell-li';
        var main = document.createElement('div');
        main.className = 'iris-cshell-li-main';
        var link = document.createElement('a');
        link.href = '/war-rooms/' + id;
        link.textContent = String(r.name || ('Room ' + id));
        main.appendChild(link);
        li.appendChild(main);
        var key = Object.prototype.hasOwnProperty.call(IRIS_CSHELL_ROOM_STATUS, r.status) ? r.status : null;
        if (key) {
            var pill = document.createElement('span');
            pill.className = 'iris-cshell-pill st-' + key;
            pill.textContent = IRIS_CSHELL_ROOM_STATUS[key];
            li.appendChild(pill);
        }
        if (r.archived === true) {
            var arch = document.createElement('span');
            arch.className = 'iris-cshell-pill';
            arch.textContent = 'Archived';
            li.appendChild(arch);
        }
        items.appendChild(li);
    });
    if (hidden) {
        var note = document.createElement('div');
        note.className = 'iris-cshell-listnote';
        note.textContent = rooms.length
            ? 'and ' + iris_cshell_plural(hidden, 'room', 'rooms') + ' you are not in.'
            : 'You are not in ' + (hidden === 1 ? 'it' : 'any of them') + '.';
        items.appendChild(note);
    }
}

function iris_cshell_note(items, text) {
    var note = document.createElement('div');
    note.className = 'iris-cshell-listnote';
    note.textContent = text;
    items.appendChild(note);
}

function iris_cshell_load_alerts(cid) {
    var items = document.getElementById('iris-cshell-alertsmenu-items');
    var seq = ++IRIS_CSHELL.alertsSeq;
    items.innerHTML = '';
    iris_cshell_note(items, 'Loading\u2026');
    fetch('/api/v2/cases/' + cid + '/linked-alerts', {headers: {'Accept': 'application/json'}})
        .then(function (r) {
            return r.json().then(function (j) { return {ok: r.ok, j: j}; },
                                 function () { return {ok: r.ok, j: null}; });
        })
        .then(function (res) {
            if (seq !== IRIS_CSHELL.alertsSeq) return;   /* a newer load is on its way */
            items.innerHTML = '';
            if (!res.ok || !res.j) {
                iris_cshell_note(items, (res.j && res.j.message) || 'The linked alerts could not be read.');
                return;
            }
            iris_cshell_render_alerts(res.j, cid);
        })
        .catch(function () {
            if (seq !== IRIS_CSHELL.alertsSeq) return;
            items.innerHTML = '';
            iris_cshell_note(items, 'The linked alerts could not be read.');
        });
}

function iris_cshell_render_alerts(d, cid) {
    var items = document.getElementById('iris-cshell-alertsmenu-items');
    var total = iris_cshell_int(d.total);
    var hidden = iris_cshell_int(d.hidden);
    var visible = iris_cshell_int(d.visible);
    var alerts = d.alerts || [];
    document.getElementById('iris-cshell-alerts-head').textContent =
        iris_cshell_plural(total, 'linked alert', 'linked alerts');
    /* the count on the button follows the list (an alert linked or unlinked since the page loaded) */
    if (IRIS_CSHELL.h) {
        IRIS_CSHELL.h.alerts_count = total;
        iris_cshell_render_counts(IRIS_CSHELL.h, cid);
    }
    if (!total) {
        iris_cshell_note(items, 'No alert is linked to this case.');
        return;
    }
    alerts.forEach(function (a) {
        var id = iris_cshell_int(a.alert_id);
        if (!id) return;
        var li = document.createElement('div');
        li.className = 'iris-cshell-li';
        var main = document.createElement('div');
        main.className = 'iris-cshell-li-main';
        var link = document.createElement('a');
        link.href = '/alerts?alert_ids=' + id;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = '#' + id + ' ' + String(a.title || '');
        main.appendChild(link);
        var bits = [a.source, a.status, a.severity].filter(function (b) { return b; })
            .map(function (b) { return String(b); });
        if (bits.length) {
            var sub = document.createElement('div');
            sub.className = 'iris-cshell-li-sub';
            sub.textContent = bits.join(' \u00b7 ');
            main.appendChild(sub);
        }
        li.appendChild(main);
        if (d.can_unlink === true) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'iris-cshell-unlink';
            b.setAttribute('data-alert-id', String(id));
            b.title = 'Unlink alert #' + id + ' from this case';
            b.innerHTML = iris_cshell_svg(IRIS_CSHELL_ICON_UNLINK, 11) + ' Unlink';
            li.appendChild(b);
        }
        items.appendChild(li);
    });
    if (visible > alerts.length) {
        iris_cshell_note(items, 'The newest ' + alerts.length + ' of ' + visible + '.');
    }
    if (hidden) {
        iris_cshell_note(items, 'and ' + iris_cshell_plural(hidden, 'alert', 'alerts') +
            ' of customers you cannot open.');
    }
}

function iris_cshell_csrf() {
    var t = document.getElementById('csrf_token');
    return t ? t.value : '';
}

function iris_cshell_confirm(title, text, ok) {
    if (typeof window.swal === 'function') {
        window.swal({title: title, text: text, icon: 'warning',
                     buttons: ['Cancel', 'Unlink'], dangerMode: true})
            .then(function (yes) { if (yes) ok(); });
        return;
    }
    if (window.confirm(title + '\n\n' + text)) ok();
}

function iris_cshell_unlink(btn, cid) {
    var id = iris_cshell_int(btn.getAttribute('data-alert-id'));
    if (!id) return;
    iris_cshell_confirm('Unlink alert #' + id + '?',
        'The alert is no longer linked to this case. Nothing else changes: it keeps its status and resolution, ' +
        'and it can be merged into a case again from the Alerts page.',
        function () {
            btn.disabled = true;
            fetch('/alerts/unmerge/' + id, {
                method: 'POST',
                headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
                body: JSON.stringify({target_case_id: parseInt(cid, 10), csrf_token: iris_cshell_csrf()})
            }).then(function (r) {
                return r.json().then(function (j) { return {ok: r.ok, j: j}; },
                                     function () { return {ok: r.ok, j: null}; });
            }).then(function (res) {
                if (res.ok && res.j && res.j.status === 'success') {
                    iris_cshell_toggle_menu('iris-cshell-alertsmenu', true);
                    iris_cshell_load_alerts(cid);
                    return;
                }
                btn.disabled = false;
                window.alert((res.j && res.j.message) || 'The alert could not be unlinked.');
            }).catch(function () {
                btn.disabled = false;
                window.alert('The alert could not be unlinked.');
            });
        });
}

function iris_cshell_hydrate() {
    var root = document.getElementById('iris-cshell');
    if (!root) return;
    /* Case ids are digits only (server-rendered attribute) — cid is
       interpolated into the header fetch URL AND the related-alerts
       href inside an innerHTML build below, so validate before either;
       a non-numeric value means broken markup, skip hydration. */
    var cid = root.getAttribute('data-case-id') || '';
    if (!/^\d+$/.test(cid)) return;
    cid = String(parseInt(cid, 10));   /* derive: taint-free */
    fetch('/api/v2/cases/' + cid + '/header',
          {headers: {'Accept': 'application/json'}})
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (h) {
            if (!h) return;
            IRIS_CSHELL.h = h;
            document.getElementById('iris-cshell-name').textContent =
                h.name || '';
            var meta = [];
            if (h.client_name) {
                meta.push(iris_cshell_esc(h.client_name));
            }
            if (h.soc_id) meta.push('SOC #' + iris_cshell_esc(h.soc_id));
            if (h.owner_name) meta.push(iris_cshell_esc(h.owner_name));
            if (h.open_date) {
                meta.push('Opened ' + iris_cshell_esc(h.open_date));
            }
            if (h.close_date) {
                meta.push('Closed ' + iris_cshell_esc(h.close_date));
            }
            document.getElementById('iris-cshell-meta').innerHTML =
                meta.map(function (m) {
                    return '<span>' + m + '</span>';
                }).join('');
            var classif = document.getElementById('iris-cshell-classif');
            classif.textContent = h.classification || '';
            /* (i) beside the classification, only when there is one; the
               popover reads the chosen value from the span's text. */
            if (h.classification &&
                    !document.getElementById('iris-cshell-classif-help')) {
                var classifHelp = IrisHelp.el('common.case_classification',
                    {target: '#iris-cshell-classif'});
                if (classifHelp) {
                    classifHelp.id = 'iris-cshell-classif-help';
                    classif.insertAdjacentElement('afterend', classifHelp);
                }
            }
            var sev = document.getElementById('iris-cshell-sev');
            sev.textContent = h.severity_name || 'Unspecified';
            sev.className = 'iris-cshell-chip iris-cshell-chipbtn sev-' +
                String(h.severity_name || 'unspecified').toLowerCase();
            sev.style.display = '';
            var st = document.getElementById('iris-cshell-state');
            if (h.close_date) {
                st.textContent = 'Closed';
                st.className = 'iris-cshell-chip iris-cshell-chipbtn closed';
            } else {
                st.textContent = h.state_name || 'Open';
                st.className = 'iris-cshell-chip iris-cshell-chipbtn open';
            }
            st.style.display = '';
            iris_cshell_render_outcome(h);
            iris_cshell_render_counts(h, cid);
            /* A notification's link: /case?cid=N&suggestion=M opens the panel on that suggestion. */
            var sgLink = /[?&]suggestion=(\d{1,18})(?:&|$)/.exec(window.location.search);
            if (sgLink && !IRIS_CSHELL.sgLinked && h.suggestions_open !== null && h.suggestions_open !== undefined) {
                IRIS_CSHELL.sgLinked = true;
                iris_cshell_open_suggestions(cid, parseInt(sgLink[1], 10));
            }
            /* Row 2 renders on the Summary tab only (v3) — guard every
               fill so the compact header on working tabs stays quiet. */
            ['assets', 'iocs', 'tasks', 'evidence'].forEach(function (k) {
                var el = document.getElementById('iris-cshell-c-' + k);
                if (el) {
                    el.textContent = (h.counts && h.counts[k] !== undefined)
                        ? h.counts[k] : '-';
                }
            });
            var people = document.getElementById('iris-cshell-people');
            if (people && h.people_count) {
                people.innerHTML =
                    '<span>' + h.people_count + ' people on case</span>' +
                    (h.people || []).slice(0, 6).map(function (p) {
                        return '<span class="iris-cshell-av" title="' +
                            iris_cshell_esc(p) + '">' +
                            iris_cshell_esc(iris_cshell_initials(p)) +
                            '</span>';
                    }).join('') +
                    IrisHelp.icon('case.people');
            }
            var right = '';
            if (h.review_status === 'Reviewed') {
                right += '<span class="iris-cshell-chip" style="border-color:rgba(45,206,137,0.5); color:#2dce89;">Reviewed' +
                    (h.reviewer_name
                        ? ' by ' + iris_cshell_esc(h.reviewer_name) : '') +
                    '</span>';
                right += IrisHelp.icon('review.status');
            }
            (h.tags || []).slice(0, 8).forEach(function (t) {
                right += '<span class="iris-cshell-tag">' +
                    iris_cshell_esc(t) + '</span>';
            });
            var rightEl = document.getElementById('iris-cshell-right');
            if (rightEl) {
                rightEl.innerHTML = right;
                var mine = iris_cshell_my_tasks_el(h, cid);
                if (mine) {
                    var mineHelp = IrisHelp.el('case.my_tasks');
                    if (mineHelp) rightEl.insertBefore(mineHelp, rightEl.firstChild);
                    rightEl.insertBefore(mine, rightEl.firstChild);
                }
            }
        })
        .catch(function () { /* header stays skeletal — page still works */ });
}

function iris_cshell_close_menus() {
    document.querySelectorAll('.iris-cshell-menu').forEach(function (m) {
        m.style.display = 'none';
    });
    document.querySelectorAll('#iris-cshell [aria-expanded="true"]').forEach(function (b) {
        b.setAttribute('aria-expanded', 'false');
    });
}

/* `stayOpen`: open the menu whatever its state (a list redrawn after an action). */
function iris_cshell_toggle_menu(id, stayOpen) {
    var menu = document.getElementById(id);
    if (!menu) return false;
    var open = stayOpen === true || menu.style.display === 'none';
    iris_cshell_close_menus();
    if (open) {
        menu.style.display = '';
        var btn = menu.parentNode && menu.parentNode.querySelector('[aria-haspopup]');
        if (btn) btn.setAttribute('aria-expanded', 'true');
    }
    return open;
}

/* Legacy catalog fetch ({status,data} envelope — project rule). */
function iris_cshell_catalog(url, cb) {
    fetch(url, {headers: {'Accept': 'application/json'}})
        .then(function (r) { return r.json(); })
        .then(function (resp) { cb((resp && resp.data) || []); })
        .catch(function () { cb([]); });
}

function iris_cshell_put(cid, body, done) {
    fetch('/api/v2/cases/' + cid, {
        method: 'PUT',
        headers: {'Accept': 'application/json',
                  'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    }).then(function (r) {
        if (r.ok) { done(); return; }
        r.json().then(function (j) {
            window.alert((j && j.message) || 'Update failed');
        }).catch(function () { window.alert('Update failed'); });
    });
}

function iris_cshell_state_menu(cid) {
    var h = IRIS_CSHELL.h || {};
    if (h.close_date) {
        window.alert('The case is closed — reopen it from Edit Case Details first.');
        return;
    }
    var render = function () {
        document.getElementById('iris-cshell-statemenu-items').innerHTML =
            IRIS_CSHELL.states.map(function (s) {
                var cur = s.state_name === h.state_name;
                return '<a href="#" data-state-id="' + s.state_id + '" ' +
                    'data-state-name="' + iris_cshell_esc(s.state_name) +
                    '" class="' + (cur ? 'iris-cshell-current' : '') + '">' +
                    iris_cshell_esc(s.state_name) + '</a>';
            }).join('');
        iris_cshell_toggle_menu('iris-cshell-statemenu');
    };
    if (IRIS_CSHELL.states) { render(); return; }
    iris_cshell_catalog('/manage/case-states/list?cid=' + cid, function (rows) {
        IRIS_CSHELL.states = rows;
        render();
    });
}

function iris_cshell_sev_menu(cid) {
    var h = IRIS_CSHELL.h || {};
    var render = function () {
        document.getElementById('iris-cshell-sevmenu-items').innerHTML =
            IRIS_CSHELL.sevs.map(function (s) {
                var cur = s.severity_name === h.severity_name;
                return '<a href="#" data-severity-id="' + s.severity_id +
                    '" class="' + (cur ? 'iris-cshell-current' : '') + '">' +
                    iris_cshell_esc(s.severity_name) + '</a>';
            }).join('');
        iris_cshell_toggle_menu('iris-cshell-sevmenu');
    };
    if (IRIS_CSHELL.sevs) { render(); return; }
    iris_cshell_catalog('/manage/severities/list?cid=' + cid, function (rows) {
        IRIS_CSHELL.sevs = rows;
        render();
    });
}

document.addEventListener('DOMContentLoaded', function () {
    iris_cshell_hydrate();
    var root = document.getElementById('iris-cshell');
    var cid = root ? root.getAttribute('data-case-id') : null;
    cid = /^[0-9]+$/.test(cid || '') ? String(parseInt(cid, 10)) : null;
    var more = document.getElementById('iris-cshell-more');
    if (more) {
        more.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_toggle_menu('iris-cshell-menu');
        });
    }
    /* Picking anything in the ⋮ menu closes it. Tabs promote their own actions
       into this menu (cshell_tab_menu) keeping the ids their page JS binds to,
       and those handlers used to close the tab's own section menu — which no
       longer exists. Closing here means a promoted item needs no knowledge of
       which menu it happens to be sitting in. */
    var cmenu = document.getElementById('iris-cshell-menu');
    if (cmenu) {
        cmenu.addEventListener('click', function (e) {
            if (e.target.closest('a')) iris_cshell_close_menus();
        });
    }
    var add = document.getElementById('iris-cshell-add');
    if (add) {
        add.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_toggle_menu('iris-cshell-addmenu');
        });
    }
    var stateChip = document.getElementById('iris-cshell-state');
    if (stateChip) {
        stateChip.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_state_menu(cid);
        });
    }
    var sevChip = document.getElementById('iris-cshell-sev');
    if (sevChip) {
        sevChip.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_sev_menu(cid);
        });
    }
    var outcomeChip = document.getElementById('iris-cshell-outcome');
    if (outcomeChip) {
        outcomeChip.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_outcome_menu();
        });
    }
    var outcomeItems = document.getElementById('iris-cshell-outcomemenu-items');
    if (outcomeItems) {
        outcomeItems.addEventListener('click', function (e) {
            var a = e.target.closest('a[data-outcome-id]');
            if (!a) return;
            e.preventDefault();
            var id = parseInt(a.getAttribute('data-outcome-id'), 10);
            if (!Object.prototype.hasOwnProperty.call(IRIS_CSHELL_OUTCOME_ICONS, id)) return;
            iris_cshell_put(cid, {status_id: id}, function () { window.location.reload(); });
        });
    }
    var alertsBtn = document.getElementById('iris-cshell-alerts');
    if (alertsBtn) {
        alertsBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (iris_cshell_toggle_menu('iris-cshell-alertsmenu')) iris_cshell_load_alerts(cid);
        });
    }
    var alertItems = document.getElementById('iris-cshell-alertsmenu-items');
    if (alertItems) {
        alertItems.addEventListener('click', function (e) {
            var b = e.target.closest('button[data-alert-id]');
            if (!b || b.disabled) return;
            e.preventDefault();
            e.stopPropagation();
            iris_cshell_unlink(b, cid);
        });
    }
    var sgBtn = document.getElementById('iris-cshell-sg');
    if (sgBtn) {
        sgBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_close_menus();
            iris_cshell_open_suggestions(cid, 0);
        });
    }
    var roomsBtn = document.getElementById('iris-cshell-rooms');
    if (roomsBtn) {
        roomsBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            iris_cshell_room_rows();
            iris_cshell_toggle_menu('iris-cshell-roomsmenu');
        });
    }
    var stateItems = document.getElementById('iris-cshell-statemenu-items');
    if (stateItems) {
        stateItems.addEventListener('click', function (e) {
            var a = e.target.closest('a[data-state-id]');
            if (!a) return;
            e.preventDefault();
            var h = IRIS_CSHELL.h || {};
            /* #84 reviewer-before-close gate — UI-only by maintainer
               decision, mirrored from the edit modal so this dropdown is
               not a silent bypass. */
            if (a.getAttribute('data-state-name') === 'Closed'
                    && !h.reviewer_name) {
                window.alert('A reviewer must be assigned before closing ' +
                    'this case (Edit Case Details).');
                return;
            }
            iris_cshell_put(cid,
                {state_id: parseInt(a.getAttribute('data-state-id'), 10)},
                function () { window.location.reload(); });
        });
    }
    var sevItems = document.getElementById('iris-cshell-sevmenu-items');
    if (sevItems) {
        sevItems.addEventListener('click', function (e) {
            var a = e.target.closest('a[data-severity-id]');
            if (!a) return;
            e.preventDefault();
            iris_cshell_put(cid,
                {severity_id:
                    parseInt(a.getAttribute('data-severity-id'), 10)},
                function () { window.location.reload(); });
        });
    }
    var act = document.getElementById('iris-cshell-activity');
    if (act) {
        act.addEventListener('click', function () {
            /* v3's "Live case log". This used to click the topbar bell,
               which is why pressing it lit the bell up: the bell is a FEED
               addressed to one analyst (read watermark, own edits dropped,
               "Mark as read"), while this is a LOG of what happened in the
               case, scoped to the view you are standing in. Separate
               surfaces, separate state. */
            if (window.irisCaseActivityLog) {
                window.irisCaseActivityLog.open();
            }
        });
    }
    document.addEventListener('click', function (e) {
        if (!e.target.closest('.iris-cshell-menuwrap') &&
                !e.target.closest('.swal2-container')) {
            iris_cshell_close_menus();
        }
    });
    /* Active tab underline in the topbar strip (v3 style). */
    var path = window.location.pathname.replace(/\/+$/, '') || '/case';
    document.querySelectorAll('#h_nav_tab .nav-link').forEach(function (a) {
        var href = (a.getAttribute('href') || '').split('?')[0];
        var active = href === '/case'
            ? (path === '/case') : (href && path.indexOf(href) === 0);
        if (active) a.classList.add('iris-cnav-active');
    });
});
