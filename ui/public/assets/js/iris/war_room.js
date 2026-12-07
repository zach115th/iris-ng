/* War Room detail page (iris-ng v2, Phase 6; v3-shaped).
 * Import-free by rule (ui/public is copied verbatim). REST + short polling
 * by DESIGN: the upstream socket handler package is dead code (no
 * client->server events are registered in this tree).
 * Topics/threads/decisions/slash-commands render as inert placeholders
 * (maintainer decision) — the machinery is deferred. */

var IRIS_WROOM = {
    /* cid is a case id — digits only, else fall back to '1' (it is
       interpolated into request URLs; see war_rooms.js for the sink
       this guards against). */
    _cid: (function () {
        var v = new URLSearchParams(window.location.search).get('cid');
        return /^\d+$/.test(v || '') ? v : '1';
    })(),
    _rid: null,
    _room: null,
    _pollTimer: null,
    _sitrep: null,
    _corr: null,
    _users: [],
    /* Composer target: the topic the main composer posts to (the Stream tab,
       war_room_stream.js, keeps it in step; replies go through the thread panel). */
    _target: {mode: 'topic', topic: 'main', parentId: null, label: null},
    _loadedTabs: {}
};

/* the /command list under the main composer: its matches and the highlighted one (GitHub #208) */
var IRIS_WROOM_CMDPOP = {hits: [], idx: 0};

var IRIS_WROOM_COMMANDS = [
    ['/note <text>', 'Create a room note on the Notes tab (first line = title)'],
    ['/pin <text>', 'Post a pinned note (hover a message to pin it)'],
    ['/decision <text>', 'Propose a decision (it goes to the Decisions tab)'],
    ['/attach <case_id>', 'Attach a case'],
    ['/detach <case_id>', 'Detach a case'],
    ['/task [@user] <title>', 'Create a room task'],
    ['/assign @user <title>', 'Create + assign a room task'],
    ['/sitrep <title>', 'Start a SitRep draft'],
    ['/summary', 'AI-draft a SitRep from the room snapshot'],
    ['/state <open|active|standby|closed>', 'Flip war-room state (lead)'],
    ['/priority <low|medium|high|critical>', 'Set room severity (lead)'],
    ['/thread <title>', 'Open a named thread'],
    ['/topic <name>', 'Create + switch to a topic']
];

/* The slash-command catalogue of the Conversation rail (rendered once). */
function iris_wroom_render_cmdlist() {
    var cmd = document.getElementById('iris-wr-cmdlist');
    if (!cmd || cmd.childElementCount) return;
    cmd.innerHTML = IRIS_WROOM_COMMANDS.map(function (c) {
        return '<div><code>' + iris_wroom_esc(c[0]) + '</code>' +
            '<div class="iris-wr-cmddesc">' + iris_wroom_esc(c[1]) +
            '</div></div>';
    }).join('');
}

function iris_wroom_esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function iris_wroom_csrf() {
    var el = document.getElementById('csrf_token');
    return el ? el.value : '';
}

function iris_wroom_rel(iso) {
    if (!iso) return '';
    var s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
}

function iris_wroom_api(method, path, body) {
    var opts = {method: method, headers: {'Accept': 'application/json'}};
    if (body) {
        body.csrf_token = iris_wroom_csrf();
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
    }
    return fetch('/api/v2/war-rooms/' + IRIS_WROOM._rid + path, opts)
        .then(function (r) {
            return r.json().then(function (j) { return {ok: r.ok, status: r.status, j: j}; });
        });
}

function iris_wroom_can(minRole) {
    var rank = {observer: 1, responder: 2, lead: 3};
    var role = IRIS_WROOM._room ? IRIS_WROOM._room.my_role : null;
    if (!role) return false;
    /* GitHub #196: someone reading the room through war_rooms_read_all changes nothing in it. */
    if (IRIS_WROOM._room.reads_only) return false;
    return rank[role] >= rank[minRole];
}

function iris_wroom_active() {
    /* v3 four-state model: only 'closed' is read-only. */
    return IRIS_WROOM._room && IRIS_WROOM._room.status !== 'closed';
}

/* ------------------------------------------------------------------ header */

var IRIS_WROOM_AVACOLORS = ['#8B5CF6', '#5e72e4', '#2dce89', '#f4c430',
                            '#F25961', '#11cdef', '#fb6340', '#a78bfa'];

function iris_wroom_avatar(name) {
    var n = name || '?';
    var parts = n.trim().split(/\s+/);
    var initials = (parts[0][0] || '?') + (parts[1] ? parts[1][0] : '');
    var h = 0;
    for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    var color = IRIS_WROOM_AVACOLORS[h % IRIS_WROOM_AVACOLORS.length];
    return '<span class="iris-wr-avatar" style="background:' + color +
        '44; border: 1px solid ' + color + '88;">' +
        iris_wroom_esc(initials.toUpperCase()) + '</span>';
}

function iris_wroom_render_header() {
    var r = IRIS_WROOM._room;
    document.getElementById('iris-wr-name').textContent = r.name;
    document.title = 'WR#' + r.id + ' - ' + r.name;

    var created = r.created_at ? new Date(r.created_at) : null;
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug',
                  'Sep', 'Oct', 'Nov', 'Dec'];
    var leadCount = (r.members || []).filter(function (m) {
        return (m.effective_role || m.role) === 'lead'; }).length;
    var crown = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.735H5.81a1 1 0 0 1-.957-.735L2.02 6.02a.5.5 0 0 1 .798-.52l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/></svg>';
    document.getElementById('iris-wr-meta').innerHTML =
        (created ? 'Created ' + months[created.getMonth()] + ' ' +
            created.getDate() + ', ' + created.getFullYear() + ' · ' : '') +
        crown + ' ' + leadCount + ' lead' + (leadCount === 1 ? '' : 's') +
        ' · ' + r.member_count + ' member' +
        (r.member_count === 1 ? '' : 's') +
        ' · ' + r.case_count + ' case' + (r.case_count === 1 ? '' : 's') +
        (r.description ? ' &nbsp; ' + iris_wroom_esc(r.description) : '');

    var radio = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>';
    document.getElementById('iris-wr-status').innerHTML =
        '<span class="iris-wr-chip-lg iris-wr-chip-status-' + r.status + '">' +
        radio + ' ' + r.status + '</span>';

    var alertIco = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>';
    document.getElementById('iris-wr-severity').innerHTML = r.severity
        ? '<span class="iris-wr-chip-lg iris-wr-chip-sev-' + r.severity + '">' +
          alertIco + ' ' + r.severity + '</span>'
        : '';

    document.getElementById('iris-wr-myrole').innerHTML = r.my_role
        ? '<span class="iris-wr-role' + (r.my_role === 'lead'
            ? ' iris-wr-role-lead' : '') + '">' + iris_wroom_esc(r.my_role) +
          '</span>' : '';

    var sv = document.getElementById('iris-wr-summary-view');
    if (r.summary) {
        sv.textContent = r.summary;
        sv.classList.remove('text-muted');
    } else {
        sv.textContent = 'No summary yet.';
        sv.classList.add('text-muted');
    }

    var lead = iris_wroom_can('lead');
    /* iris-ng 2026-11-10: archived is a flag beside the state (neither closed nor deleted). */
    var archived = r.archived === true;
    var archIco = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>';
    var archChip = document.getElementById('iris-wr-archived-chip');
    archChip.innerHTML = archived ? '<span class="iris-wr-chip-archived">' + archIco + ' archived</span>' : '';
    archChip.style.display = archived ? '' : 'none';
    document.getElementById('iris-wr-archive-btn').style.display = (lead && !archived) ? '' : 'none';
    var when = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(r.archived_at || ''));
    document.getElementById('iris-wr-archived-text').textContent = archived
        ? 'This room is archived' + (when ? ' (' + when[1] + ' ' + when[2] + ' UTC' +
            (r.archived_by_name ? ', by ' + r.archived_by_name : '') + ')' : '') +
          '. It keeps its state and works as usual; it is only off the War Rooms list.'
        : '';
    document.getElementById('iris-wr-archived-banner').style.display = archived ? '' : 'none';
    document.getElementById('iris-wr-restore-btn').style.display = (lead && archived) ? '' : 'none';
    document.getElementById('iris-wr-edit-btn').style.display =
        (lead && iris_wroom_active()) ? '' : 'none';
    /* Delete is gated on lead ALONE — unlike Edit it stays available on a
       CLOSED room, since an accidentally created room may already be closed
       (the closed guard protects room content, not the room row). */
    document.getElementById('iris-wr-delete-btn').style.display =
        lead ? '' : 'none';
    var sel = document.getElementById('iris-wr-status-select');
    sel.style.display = lead ? '' : 'none';
    sel.value = r.status;
    document.getElementById('iris-wr-composer').style.display =
        (iris_wroom_can('responder') && iris_wroom_active()) ? '' : 'none';
    document.getElementById('iris-wr-sitrep-new').style.display =
        (iris_wroom_can('responder') && iris_wroom_active()) ? '' : 'none';
    document.getElementById('iris-wr-sitrep-ai').style.display =
        (iris_wroom_can('responder') && iris_wroom_active()) ? '' : 'none';
    /* Its (i) help shows only with the button (guests never get the term). */
    var aiHelp = document.getElementById('iris-wr-sitrep-ai-help');
    if (aiHelp) {
        aiHelp.style.display =
            (iris_wroom_can('responder') && iris_wroom_active()) ? '' : 'none';
    }
    /* The Cases tab's + Attach button and the Members tab's + Add member
       button are gated in their own render functions. */
}

/* GitHub #196: the role a member acts with; when a team raised it, the chip names the team(s). */
function iris_wroom_role_chip(m) {
    var eff = m.effective_role || m.role;
    var raised = !!m.team_role && eff !== m.role;
    var from = (m.team_role_from || []).map(function (n) { return '@' + n; }).join(', ');
    return '<span class="iris-wr-mb-chip' + (eff === 'lead' ? ' lead' : '') + '"' +
        (raised ? ' title="Own role: ' + iris_wroom_esc(m.role) + '; ' + iris_wroom_esc(eff) +
            ' through ' + iris_wroom_esc(from) + '"' : '') + '>' + iris_wroom_esc(eff) +
        (raised ? ' <span class="iris-wr-mb-via" style="opacity:0.7;">via ' + iris_wroom_esc(from) + '</span>' : '') +
        '</span>';
}

function iris_wroom_render_members() {
    var members = IRIS_WROOM._room.members || [];
    document.getElementById('iris-wr-member-count').textContent =
        '(' + members.length + ')';
    var lead = iris_wroom_can('lead') && iris_wroom_active();
    document.getElementById('iris-wr-member-addbtn').style.display =
        lead ? '' : 'none';
    var crown = '<span class="iris-wr-mb-crown" title="Room lead">' +
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.735H5.81a1 1 0 0 1-.957-.735L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/></svg></span>';
    var trashIco = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';
    document.getElementById('iris-wr-mb-list').innerHTML =
        members.map(function (m) {
            /* Trash: leads manage everyone; anyone can leave (self-leave —
               last-lead protection is server-side either way). */
            var removable = lead || m.user_id === IRIS_WROOM._myUserId;
            return '<div class="iris-wr-mb-row">' +
                ((m.effective_role || m.role) === 'lead' ? crown : '') +
                '<span class="iris-wr-mb-name">' +
                iris_wroom_esc(m.user_name) + '</span>' +
                (m.user_login
                    ? '<span class="iris-wr-mb-login">@' +
                      iris_wroom_esc(m.user_login) + '</span>' : '') +
                iris_wroom_role_chip(m) +
                (removable
                    ? '<a href="#" class="iris-wr-member-remove iris-wr-nt-toolbtn" ' +
                      'data-user-id="' + m.user_id + '" title="' +
                      (m.user_id === IRIS_WROOM._myUserId && !lead
                          ? 'Leave room' : 'Remove member') +
                      '" style="color:#a04a52; margin-left:0;">' + trashIco +
                      '</a>'
                    : '') + '</div>';
        }).join('');
    iris_wroom_fill_task_assignees();
    iris_wroom_render_guests();
}

/* iris-ng 2.44.1: a room task is assigned to a MEMBER of the room (or one of its guests, the 'g:<id>' options
 * iris_wroom_render_guests() keeps) - the server refuses anyone else. The list was every user of the instance.
 * Rebuilt from the room's members on every room load, right before iris_wroom_render_guests(), which takes the
 * guests' options out and appends them again - after the members. */
function iris_wroom_fill_task_assignees() {
    var sel = document.getElementById('iris-wr-rtask-f-assignee');
    if (!sel) return;
    Array.prototype.slice.call(sel.options).forEach(function (o) {
        if (o.value !== '' && o.value.indexOf('g:') !== 0) sel.removeChild(o);
    });
    (((IRIS_WROOM._room || {}).members) || []).filter(function (m) {
        return m.user_id != null && m.user_login;
    }).sort(function (a, b) {
        return String(a.user_name || '').localeCompare(String(b.user_name || ''));
    }).forEach(function (m) {
        var opt = document.createElement('option');
        opt.value = String(parseInt(m.user_id, 10));
        opt.textContent = m.user_name + ' (' + m.user_login + ')';
        sel.appendChild(opt);
    });
}

/* ------------------------------------------------------------------ teams */

var IRIS_WROOM_TM = {teams: [], hidden: {}, addFor: null};

function iris_wroom_load_teams() {
    iris_wroom_api('GET', '/teams').then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM_TM.teams = res.j.teams || [];
        iris_wroom_tm_render();
    });
}

/* GitHub #196: a lead sets the room role a team gives its members; everyone else sees it as a chip. */
function iris_wroom_tm_role(t, lead) {
    if (lead) {
        var opts = [['', 'No role'], ['observer', 'Observer'], ['responder', 'Responder'], ['lead', 'Lead']];
        return '<select class="iris-wr-tm-rolesel" data-team-id="' + parseInt(t.id, 10) + '" ' +
            'title="The room role this team gives its members (a guest at most responder)" ' +
            'style="background:transparent; border:1px solid rgba(255,255,255,0.12); border-radius:6px; ' +
            'color:#c8c8d0; font-size:0.72rem; padding:0 4px;">' +
            opts.map(function (o) {
                return '<option value="' + o[0] + '"' + ((t.role || '') === o[0] ? ' selected' : '') + '>' +
                    o[1] + '</option>';
            }).join('') + '</select>';
    }
    return t.role
        ? '<span class="iris-wr-mb-chip iris-wr-tm-rolechip' + (t.role === 'lead' ? ' lead' : '') +
          '" title="Its members act at least as ' + iris_wroom_esc(t.role) + '">' + iris_wroom_esc(t.role) + '</span>'
        : '';
}

function iris_wroom_tm_render() {
    var s = IRIS_WROOM_TM;
    var canEdit = iris_wroom_can('responder') && iris_wroom_active();
    var lead = iris_wroom_can('lead') && iris_wroom_active() && !IRIS_WROOM._guest;
    document.getElementById('iris-wr-team-newbtn').style.display =
        canEdit ? '' : 'none';
    document.getElementById('iris-wr-team-count').textContent =
        s.teams.length ? '(' + s.teams.length + ')' : '';
    document.getElementById('iris-wr-tm-empty').style.display =
        s.teams.length ? 'none' : '';
    var trash13 = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';
    var trash11 = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>';
    document.getElementById('iris-wr-tm-list').innerHTML =
        s.teams.map(function (t) {
            var hidden = s.hidden[t.id];
            /* GitHub #196: only a lead changes a team that carries a role (the server refuses anyone else). */
            var teamEdit = canEdit && (!t.role || lead);
            var chips = '';
            if (!hidden) {
                /* Members are users OR guests (is_guest); a guest chip removes
                   through the guests route and carries the guest marker. */
                chips = t.members.map(function (m) {
                    return '<span class="iris-wr-tm-chip">' +
                        iris_wroom_esc(m.user_name) +
                        (m.is_guest ? ' <span class="text-muted" style="font-size:0.7rem;">guest</span>' : '') +
                        (teamEdit
                            ? '<a href="#" class="iris-wr-tm-rmmember" ' +
                              'data-team-id="' + t.id + '"' +
                              (m.is_guest ? ' data-guest-id="' + m.guest_id + '"'
                                          : ' data-user-id="' + m.user_id + '"') +
                              ' title="Remove from team">' +
                              trash11 + '</a>'
                            : '') + '</span>';
                }).join('');
                if (s.addFor === t.id) {
                    var inTeam = {}, guestInTeam = {};
                    t.members.forEach(function (m) {
                        if (m.is_guest) { guestInTeam[m.guest_id] = true; }
                        else { inTeam[m.user_id] = true; } });
                    var opts = ((IRIS_WROOM._room
                        && IRIS_WROOM._room.members) || [])
                        .filter(function (m) { return !inTeam[m.user_id]; })
                        .map(function (m) {
                            return '<option value="' + m.user_id + '">' +
                                iris_wroom_esc(m.user_name) + '</option>';
                        }).join('');
                    opts += ((IRIS_WROOM._room && IRIS_WROOM._room.guests) || [])
                        .filter(function (g) { return !guestInTeam[g.id] && (g.status || 'active') === 'active'; })
                        .map(function (g) {
                            return '<option value="g:' + g.id + '">' +
                                iris_wroom_esc(g.label || g.display_name) + ' (guest)</option>';
                        }).join('');
                    chips += '<span class="iris-wr-tm-chip" style="padding:1px 6px;">' +
                        '<select class="iris-wr-tm-addsel" data-team-id="' +
                        t.id + '" style="background:transparent; border:0; ' +
                        'color:#c8c8d0; font-size:0.74rem; outline:none;">' +
                        '<option value="">Add member&hellip;</option>' + opts +
                        '</select></span>';
                }
            }
            return '<div class="iris-wr-tm-row" data-team-id="' + t.id + '">' +
                '<div class="iris-wr-tm-head">' +
                '<span class="iris-wr-tm-dot" style="background:' +
                iris_wroom_tl_color(t.color) + ';"></span>' +
                '<span class="iris-wr-tm-name">@' + iris_wroom_esc(t.name) +
                '</span>' +
                '<span class="iris-wr-tm-sub">' + t.members.length +
                ' member' + (t.members.length === 1 ? '' : 's') + '</span>' +
                iris_wroom_tm_role(t, lead) +
                '<span class="ms-auto" style="display:inline-flex; gap:14px; align-items:center;">' +
                '<a href="#" class="iris-wr-tm-act iris-wr-tm-hide" ' +
                'data-team-id="' + t.id + '">' + (hidden ? 'Show' : 'Hide') +
                '</a>' +
                (teamEdit
                    ? '<a href="#" class="iris-wr-tm-act iris-wr-tm-add" ' +
                      'data-team-id="' + t.id + '">+ Add</a>' +
                      '<a href="#" class="iris-wr-tm-act iris-wr-tm-del" ' +
                      'data-team-id="' + t.id + '" title="Delete team" ' +
                      'style="color:#a04a52;">' + trash13 + '</a>'
                    : '') +
                '</span></div>' +
                (t.description
                    ? '<div class="iris-wr-tm-desc">' +
                      iris_wroom_esc(t.description) + '</div>'
                    : '') +
                '<div>' + chips + '</div></div>';
        }).join('');
}

var IRIS_WROOM_CS = {q: '', state: '', tasks: '', noteEdit: null};

function iris_wroom_cs_visible() {
    var cases = (IRIS_WROOM._room && IRIS_WROOM._room.cases) || [];
    var f = IRIS_WROOM_CS;
    return cases.filter(function (c) {
        if (f.state === 'open' && c.closed) return false;
        if (f.state === 'closed' && !c.closed) return false;
        if (f.tasks === 'open' && !(c.tasks_open > 0)) return false;
        if (f.tasks === 'none' && (!c.accessible || c.tasks_open > 0))
            return false;
        if (f.q) {
            var hay = ('#' + c.case_id + ' ' + (c.case_name || '') + ' ' +
                (c.client_name || '') + ' ' + (c.owner_name || '') + ' ' +
                (c.note || '')).toLowerCase();
            if (hay.indexOf(f.q) === -1) return false;
        }
        return true;
    });
}

function iris_wroom_render_cases() {
    var cases = (IRIS_WROOM._room && IRIS_WROOM._room.cases) || [];
    document.getElementById('iris-wr-case-count').textContent =
        '(' + cases.length + ')';
    /* A guest reads the attached cases but never attaches, detaches, notes
       or opens one: the room API refuses those, and there is no case
       session behind a deep link. */
    var responder = iris_wroom_can('responder') && iris_wroom_active()
        && !IRIS_WROOM._guest;
    document.getElementById('iris-wr-case-attachbtn').style.display =
        responder ? '' : 'none';
    var visible = iris_wroom_cs_visible();
    document.getElementById('iris-wr-cs-counter').textContent =
        visible.length + '/' + cases.length;
    document.getElementById('iris-wr-cs-empty').style.display =
        cases.length ? 'none' : '';
    var extIco = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';
    var trashIco = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';
    var pencilIco = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>';
    document.getElementById('iris-wr-cs-list').innerHTML =
        visible.map(function (c) {
            var meta = [];
            if (c.client_name) meta.push(iris_wroom_esc(c.client_name));
            if (c.owner_name) meta.push(iris_wroom_esc(c.owner_name));
            if (c.open_date) {
                meta.push('Opened ' + iris_wroom_esc(c.open_date));
            }
            if (c.accessible && c.tasks_total !== undefined) {
                meta.push(c.tasks_open + '/' + c.tasks_total + ' open');
            }
            var noteLine;
            if (IRIS_WROOM_CS.noteEdit === c.case_id) {
                noteLine = '<div class="iris-wr-cs-note iris-wr-nt-inline" ' +
                    'style="display:flex; gap:6px; max-width:420px;">' +
                    '<input type="text" maxlength="500" value="' +
                    iris_wroom_esc(c.note || '') +
                    '" placeholder="Attachment note" data-case-id="' +
                    c.case_id + '"></div>';
            } else {
                noteLine = '<div class="iris-wr-cs-note">' +
                    (c.note ? 'Note: ' + iris_wroom_esc(c.note) : '') +
                    (responder
                        ? ' <a href="#" class="iris-wr-cs-noteedit" ' +
                          'data-case-id="' + c.case_id + '" title="' +
                          (c.note ? 'Edit note' : 'Add note') +
                          '" style="color:#7a7a85;">' + pencilIco +
                          (c.note ? '' : ' add note') + '</a>'
                        : '') + '</div>';
            }
            var stateChip = c.accessible
                ? '<span class="iris-wr-cs-state' + (c.closed ? ' closed' : '')
                  + '">' + iris_wroom_esc(c.closed ? 'Closed'
                      : (c.state_name || 'Open')) + '</span>'
                : ' <span class="text-muted" title="You do not have access to this case">&#128274;</span>';
            return '<div class="iris-wr-cs-row" data-case-id="' + c.case_id +
                '" data-accessible="' + (c.accessible ? '1' : '0') + '">' +
                '<div style="flex:1 1 auto; min-width:0;">' +
                '<div><span class="iris-wr-cs-name">#' + c.case_id + ' - ' +
                iris_wroom_esc(c.case_name || '') + '</span>' + stateChip +
                '</div>' +
                '<div class="iris-wr-cs-meta">' + meta.join(' · ') + '</div>' +
                noteLine + '</div>' +
                '<span class="iris-wr-cs-acts">' +
                (c.accessible && !IRIS_WROOM._guest
                    ? '<a href="/case?cid=' + c.case_id +
                      '" class="iris-wr-nt-toolbtn" title="Open case" ' +
                      'style="margin-left:0;">' + extIco + '</a>'
                    : '') +
                (responder
                    ? '<a href="#" class="iris-wr-cs-detach iris-wr-nt-toolbtn" ' +
                      'data-case-id="' + c.case_id + '" title="Detach case" ' +
                      'style="margin-left:0; color:#a04a52;">' + trashIco +
                      '</a>'
                    : '') + '</span></div>';
        }).join('');
    var inline = document.querySelector('#iris-wr-cs-list .iris-wr-nt-inline input');
    if (inline) { inline.focus(); inline.select(); }

    /* The Stream's case lanes follow the attached cases (iris-ng 2026-11-08). */
    if (window.IrisRoomStream) window.IrisRoomStream.casesChanged();
}

function iris_wroom_cs_peek(caseId) {
    iris_wroom_api('GET', '/cases/' + caseId + '/peek').then(function (res) {
        if (!res.ok) return;
        var p = res.j;
        document.getElementById('iris-wr-pk-eyebrow').textContent =
            'CASE #' + p.case_id + (p.soc_id ? ' · SOC ' + p.soc_id : '');
        document.getElementById('iris-wr-pk-title').textContent =
            '#' + p.case_id + ' - ' + (p.name || '');
        var setv = function (id, val) {
            document.getElementById(id).textContent = val || '—';
        };
        setv('iris-wr-pk-state', p.close_date ? 'Closed'
            : (p.state_name || 'Open'));
        setv('iris-wr-pk-sev', p.severity_name);
        setv('iris-wr-pk-cust', p.client_name);
        setv('iris-wr-pk-owner', p.owner_name);
        setv('iris-wr-pk-opened', p.open_date);
        setv('iris-wr-pk-closed', p.close_date || 'Still open');
        setv('iris-wr-pk-reviewer', p.reviewer_name || 'Unassigned');
        document.getElementById('iris-wr-pk-tags').innerHTML =
            (p.tags && p.tags.length)
                ? p.tags.map(function (t) {
                    return '<span class="iris-wr-tl-chip iris-wr-tl-chip-tag">' +
                        iris_wroom_esc(t) + '</span>';
                }).join(' ')
                : '<span class="text-muted">none</span>';
        document.getElementById('iris-wr-pk-summary').innerHTML =
            p.description_html
            || '<div class="iris-wr-nt-hintline">No description on this case.</div>';
        document.getElementById('iris-wr-pk-open')
            .setAttribute('href', '/case?cid=' + p.case_id);
        $('#iris-wr-cspeek-modal').modal('show');
    });
}

function iris_wroom_load_room() {
    return iris_wroom_api('GET', '').then(function (res) {
        if (!res.ok) {
            document.getElementById('iris-wr-name').textContent =
                'Room not found — or you are not a member.';
            return null;
        }
        IRIS_WROOM._room = res.j;
        IRIS_WROOM._myUserId = res.j.viewer_id;
        iris_wroom_render_header();
        iris_wroom_render_members();
        iris_wroom_render_cases();
        iris_wroom_res_button();
        return res.j;
    });
}

/* ------------------------------------------------------------------ chat */

/* #resource tokens: #[type:case_id:object_id|title] inserted by the picker,
 * rendered as linked chips. Runs on the ESCAPED text, so title content is
 * already safe. */
var IRIS_WROOM_RES_URLS = {
    event: '/case?cid=', ioc: '/case/ioc?cid=',
    asset: '/case/assets?cid=', task: '/case/tasks?cid='
};

function iris_wroom_render_body(content) {
    var esc = iris_wroom_esc(content);
    var html = esc.replace(
        /#\[(event|ioc|asset|task):(\d+):(\d+)\|([^\]]{1,120})\]/g,
        function (_, type, cid, oid, title) {
            return '<a class="iris-wr-res-chip" href="' +
                IRIS_WROOM_RES_URLS[type] + cid + '" title="' + type +
                ' in case #' + cid + '">' + title + '</a>';
        });
    /* Resolved @mentions (members + team slugs — exactly what the server
       notifies) get the shared highlight (#120); the walker never enters
       the resource chips. */
    if (window.IrisMentionPalette) {
        html = window.IrisMentionPalette.highlightHtml(html,
            iris_wroom_mention_candidates().map(function (c) { return c.login; }));
    }
    return html;
}

/* The Stream tab (three columns, Activity panel, threads...) is drawn by
   war_room_stream.js; this refreshes it after a change made here. */
function iris_wroom_load_stream() {
    if (window.IrisRoomStream) window.IrisRoomStream.afterPost();
}

/* ------------------------------------------------------------------ polls */

function iris_wroom_render_poll(p, time) {
    var total = Math.max.apply(null, [1].concat(p.options.map(function (o) {
        return o.count; })));
    var canVote = !p.closed && IRIS_WROOM._room && IRIS_WROOM._room.my_role && !IRIS_WROOM._room.reads_only;
    var opts = p.options.map(function (o) {
        var pct = p.total_voters
            ? Math.round(100 * o.count / Math.max(1, p.total_voters)) : 0;
        var voters = (!p.anonymous && o.voters.length)
            ? '<div class="iris-wr-poll-voters">' +
              iris_wroom_esc(o.voters.join(', ')) + '</div>' : '';
        return '<div><div class="iris-wr-poll-opt' +
            (o.voted ? ' voted' : '') + (p.closed ? ' closed' : '') +
            '" data-poll-id="' + p.id + '" data-option-id="' + o.id + '">' +
            '<div class="iris-wr-poll-bar" style="width:' +
            Math.round(100 * o.count / total) + '%;"></div>' +
            '<span>' + (o.voted ? '&#9745;' : '&#9744;') + '</span>' +
            '<span style="flex:1 1 auto; min-width:0;">' +
            iris_wroom_esc(o.text) + '</span>' +
            '<span>' + o.count + (p.total_voters
                ? ' · ' + pct + '%' : '') + '</span>' +
            '</div>' + voters + '</div>';
    }).join('');
    /* iris-ng 2.44.1: `mine` is the server's (created_by === the page's user id was null === null for a guest) */
    var closeLink = (!p.closed
        && (iris_wroom_can('lead') || p.mine === true))
        ? ' · <a href="#" class="iris-wr-poll-close" data-poll-id="' + p.id +
          '">Close poll</a>' : '';
    return '<div class="iris-wr-pollcard">' +
        '<div class="iris-wr-poll-q">&#128202; ' + iris_wroom_esc(p.question) +
        (p.closed ? ' <span class="iris-wr-thread-badge">closed</span>' : '') +
        (p.multiple ? ' <span class="iris-wr-poll-voters">(multiple choice)</span>' : '') +
        '</div>' + opts +
        '<div class="iris-wr-poll-meta">' +
        iris_wroom_esc(p.created_by_name || '') + ' · ' + time + ' · ' +
        p.total_voters + ' voter' + (p.total_voters === 1 ? '' : 's') +
        (p.anonymous ? ' · anonymous' : '') +
        (p.closes_at && !p.closed
            ? ' · closes ' + iris_wroom_rel(p.closes_at).replace(' ago', '')
            : '') +
        closeLink + '</div></div>';
}

function iris_wroom_poll_modal_reset() {
    document.getElementById('iris-wr-poll-question').value = '';
    document.getElementById('iris-wr-poll-multiple').checked = false;
    document.getElementById('iris-wr-poll-anon').checked = false;
    document.getElementById('iris-wr-poll-autoclose').checked = false;
    document.getElementById('iris-wr-poll-closes').style.display = 'none';
    document.getElementById('iris-wr-poll-closes').value = '';
    document.getElementById('iris-wr-poll-error').style.display = 'none';
    var box = document.getElementById('iris-wr-poll-options');
    box.innerHTML = '';
    iris_wroom_poll_add_option();
    iris_wroom_poll_add_option();
}

function iris_wroom_poll_add_option() {
    var box = document.getElementById('iris-wr-poll-options');
    if (box.childElementCount >= 20) return;
    var n = box.childElementCount + 1;
    var row = document.createElement('div');
    row.className = 'd-flex align-items-center mb-1 iris-wr-poll-optrow';
    row.innerHTML =
        '<input type="text" class="form-control form-control-sm iris-wr-poll-optinput" ' +
        'placeholder="Option ' + n + '" maxlength="200">' +
        '<a href="#" class="iris-wr-poll-optdel ms-2 text-muted">&times;</a>';
    box.appendChild(row);
    document.getElementById('iris-wr-poll-optcount').textContent =
        box.childElementCount;
}

/* ---------------------------------------------------------- resource pick */

var IRIS_WROOM_RES = {tab: 'event', caseId: null, q: '', cache: {}};

function iris_wroom_res_render(items) {
    var pop = document.getElementById('iris-wr-resource-pop');
    var list = pop.querySelector('.iris-wr-res-list');
    var q = IRIS_WROOM_RES.q;
    var shown = items.filter(function (it) {
        return !q || it.title.toLowerCase().indexOf(q) !== -1;
    }).slice(0, 100);
    list.innerHTML = shown.length ? '' :
        '<div class="text-muted" style="font-size:0.78rem;">Nothing found.</div>';
    shown.forEach(function (it) {
        var div = document.createElement('div');
        div.className = 'iris-wr-res-item';
        div.setAttribute('data-token', '#[' + IRIS_WROOM_RES.tab + ':' +
            IRIS_WROOM_RES.caseId + ':' + it.id + '|' +
            it.title.replace(/[\[\]|]/g, ' ').slice(0, 80) + ']');
        div.innerHTML = '<div>' + iris_wroom_esc(it.title) + '</div>' +
            (it.sub ? '<div class="iris-wr-res-sub">' +
             iris_wroom_esc(it.sub) + '</div>' : '');
        list.appendChild(div);
    });
}

/* iris-ng 2.44.1: the picker's tabs for this viewer. A guest reads no case's IOCs or assets (those two tabs call
 * case routes a portal session never reaches - they always showed "Nothing found"), so a guest gets Events and
 * Tasks, which read the room's own routes. */
function iris_wroom_res_tabs() {
    var all = [['event', 'Events'], ['ioc', 'IOCs'], ['asset', 'Assets'], ['task', 'Tasks']];
    return IRIS_WROOM._guest ? all.filter(function (t) { return t[0] === 'event' || t[0] === 'task'; }) : all;
}

/* The tab to use: one of this viewer's (a closed set), else the first. */
function iris_wroom_res_pick_tab(want) {
    var tabs = iris_wroom_res_tabs();
    var hit = tabs.find(function (t) { return t[0] === want; });
    return hit ? hit[0] : tabs[0][0];
}

/* The composer's picker button: hidden from a guest who reads no case (a room-only guest, or no case shared) -
 * the picker lists a case's events and tasks, and such a guest has none to pick from. */
function iris_wroom_res_button() {
    var btn = document.getElementById('iris-wr-resource-btn');
    if (!btn) return;
    var cases = ((IRIS_WROOM._room && IRIS_WROOM._room.cases) || [])
        .filter(function (c) { return c.accessible; });
    var hide = IRIS_WROOM._guest && !cases.length;
    btn.style.display = hide ? 'none' : '';
    if (hide) {
        var pop = document.getElementById('iris-wr-resource-pop');
        if (pop) pop.style.display = 'none';
    }
}

function iris_wroom_res_load() {
    IRIS_WROOM_RES.tab = iris_wroom_res_pick_tab(IRIS_WROOM_RES.tab);
    var tab = IRIS_WROOM_RES.tab;
    var cid = IRIS_WROOM_RES.caseId;
    if (!cid) { iris_wroom_res_render([]); return; }
    var key = tab + ':' + cid;
    if (IRIS_WROOM_RES.cache[key]) {
        iris_wroom_res_render(IRIS_WROOM_RES.cache[key]);
        return;
    }
    var done = function (items) {
        IRIS_WROOM_RES.cache[key] = items;
        iris_wroom_res_render(items);
    };
    if (tab === 'event') {
        iris_wroom_api('GET', '/timeline?limit=500').then(function (res) {
            done((res.ok ? res.j.events : []).filter(function (e) {
                return e.case_id === cid;
            }).map(function (e) {
                return {id: e.event_id, title: e.event_title || '(untitled)',
                        sub: (e.event_date || '').replace('T', ' ')
                            .replace('Z', '').slice(0, 19) + ' UTC'};
            }));
        });
    } else if (tab === 'task') {
        iris_wroom_api('GET', '/tasks?limit=500').then(function (res) {
            done((res.ok ? res.j.tasks : []).filter(function (t) {
                return t.case_id === cid;
            }).map(function (t) {
                return {id: t.task_id, title: t.task_title || '(untitled)',
                        sub: t.status_name || ''};
            }));
        });
    } else if (tab === 'ioc') {
        /* Legacy endpoint — {status,data} envelope, data.ioc list. */
        fetch('/case/ioc/list?cid=' + cid,
              {headers: {'Accept': 'application/json'}})
            .then(function (r) { return r.ok ? r.json() : {data: {}}; })
            .then(function (resp) {
                var rows = (resp.data && resp.data.ioc) || [];
                done(rows.map(function (io) {
                    return {id: io.ioc_id, title: io.ioc_value || '',
                            sub: (io.ioc_type ? (io.ioc_type.type_name
                                  || io.ioc_type) : '')};
                }));
            });
    } else if (tab === 'asset') {
        fetch('/case/assets/list?cid=' + cid,
              {headers: {'Accept': 'application/json'}})
            .then(function (r) { return r.ok ? r.json() : {data: {}}; })
            .then(function (resp) {
                var rows = (resp.data && resp.data.assets) || [];
                done(rows.map(function (a) {
                    return {id: a.asset_id, title: a.asset_name || '',
                            sub: (a.asset_type ? (a.asset_type.asset_name
                                  || a.asset_type) : '')};
                }));
            });
    }
}

function iris_wroom_res_open() {
    var pop = document.getElementById('iris-wr-resource-pop');
    var cases = ((IRIS_WROOM._room && IRIS_WROOM._room.cases) || [])
        .filter(function (c) { return c.accessible; });
    IRIS_WROOM_RES.tab = iris_wroom_res_pick_tab(IRIS_WROOM_RES.tab);
    pop.innerHTML =
        '<div class="iris-wr-res-tabs">' +
        iris_wroom_res_tabs().map(function (t) {
            return '<button type="button" class="iris-wr-res-tab' +
                (IRIS_WROOM_RES.tab === t[0] ? ' active' : '') +
                '" data-tab="' + t[0] + '">' + t[1] + '</button>';
        }).join('') + '</div>' +
        '<div style="font-size:0.68rem; letter-spacing:0.06em; text-transform:uppercase; color:#7a7a85;">Case</div>' +
        '<select class="form-control form-control-sm iris-wr-res-case mb-1">' +
        (cases.length ? cases.map(function (c) {
            return '<option value="' + c.case_id + '">#' + c.case_id +
                ' — ' + iris_wroom_esc(c.case_name) + '</option>';
        }).join('') : '<option value="">No accessible cases attached</option>') +
        '</select>' +
        '<input type="text" class="form-control form-control-sm iris-wr-res-search" placeholder="Search...">' +
        '<div class="iris-wr-res-list"></div>';
    IRIS_WROOM_RES.caseId = cases.length ? cases[0].case_id : null;
    IRIS_WROOM_RES.q = '';
    pop.style.display = 'block';
    iris_wroom_res_load();
}

/* ------------------------------------------------- composer + commands */

function iris_wroom_cmd_status(txt) {
    document.getElementById('iris-wr-cmd-status').textContent = txt || '';
}

function iris_wroom_set_target(target) {
    /* topics only: a reply goes through the thread panel (war_room_stream.js) */
    var topic = (target && target.topic) || 'main';
    IRIS_WROOM._target = {mode: 'topic', topic: topic, parentId: null, label: null};
    if (window.IrisRoomStream) window.IrisRoomStream.setTarget(topic);
}

function iris_wroom_post(fields, keepTarget) {
    /* the box is cleared once the post lands - unless the person has typed on since */
    var input = document.getElementById('iris-wr-msg-input');
    var sent = input.value;
    return iris_wroom_api('POST', '/messages', fields).then(function (res) {
        if (res.ok) {
            if (input.value === sent) input.value = '';
            iris_wroom_load_stream();
        } else {
            iris_wroom_cmd_status(res.j.message || 'Failed');
        }
        return res;
    });
}

function iris_wroom_resolve_guest(handle) {
    var h = (handle || '').replace(/^@/, '').toLowerCase();
    var g = (((IRIS_WROOM._room || {}).guests) || []).find(function (x) {
        return (x.handle || '').toLowerCase() === h
            && (x.status || 'active') === 'active';
    });
    return g ? g.id : null;
}

function iris_wroom_resolve_user(login) {
    /* iris-ng 2.44.1: /task and /assign name a MEMBER of the room (the server refuses anyone else); this read
       every user of the instance. */
    var l = (login || '').replace(/^@/, '').toLowerCase();
    var u = (((IRIS_WROOM._room || {}).members) || []).find(function (x) {
        return (x.user_login || '').toLowerCase() === l
            || (x.user_name || '').toLowerCase() === l;
    });
    return u ? u.user_id : null;
}

/* ---- @-mention autocomplete -------------------------------------------
 * Candidates are ROOM MEMBERS (by login — logins can be full email
 * addresses) plus the room's @-mention TEAMS (by slug), which is exactly
 * the set the mention machinery notifies. The token detector walks back to
 * the last whitespace, NOT the last '@' — an email-shaped login contains
 * its own '@' and must not break the palette mid-completion. */

var IRIS_WROOM_MENTION = {open: false, items: [], idx: 0, start: -1,
                          input: null, pop: null};

/* iris-ng 2026-11-08: the palette follows the composer being typed in (the
   main one by default, the thread panel's when bound). */
function iris_wroom_mention_bind(input, pop) {
    IRIS_WROOM_MENTION.input = input || null;
    IRIS_WROOM_MENTION.pop = pop || null;
}
function iris_wroom_mention_input() {
    return IRIS_WROOM_MENTION.input || document.getElementById('iris-wr-msg-input');
}
function iris_wroom_mention_pop() {
    return IRIS_WROOM_MENTION.pop || document.getElementById('iris-wr-mention-pop');
}
/* An open palette owns Tab / Enter / arrows / Escape; true when it took the key. */
function iris_wroom_mention_key(e) {
    var ms = IRIS_WROOM_MENTION;
    if (!ms.open) return false;
    if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        iris_wroom_mention_complete();
        return true;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        ms.idx = (ms.idx + (e.key === 'ArrowDown' ? 1 : ms.items.length - 1)) % ms.items.length;
        iris_wroom_mention_render();
        return true;
    }
    if (e.key === 'Escape') {
        ms.open = false;
        iris_wroom_mention_render();
        return true;
    }
    return false;
}

function iris_wroom_mention_candidates() {
    var out = [];
    (((IRIS_WROOM._room || {}).members) || []).forEach(function (m) {
        if (m.user_login) {
            out.push({login: m.user_login, label: m.user_name || '',
                      kind: 'member'});
        }
    });
    /* Guests carry a per-room @handle (maintainer 2026-09-30); a mention
       reaches them by email. Active guests only, like the server. */
    (((IRIS_WROOM._room || {}).guests) || []).forEach(function (g) {
        if (g.handle && (g.status || 'active') === 'active') {
            out.push({login: g.handle, label: g.label || g.display_name || '',
                      kind: 'guest'});
        }
    });
    ((IRIS_WROOM_TM || {}).teams || []).forEach(function (t) {
        out.push({login: t.name,
                  label: (t.members || []).length + ' member'
                      + ((t.members || []).length === 1 ? '' : 's'),
                  kind: 'team'});
    });
    return out;
}

function iris_wroom_mention_ctx() {
    var input = iris_wroom_mention_input();
    var pos = input.selectionStart;
    var before = input.value.slice(0, pos);
    var ws = Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n'),
                      before.lastIndexOf('\t'));
    var token = before.slice(ws + 1);
    if (token.charAt(0) !== '@') { return null; }
    return {at: ws + 1, frag: token.slice(1), pos: pos};
}

function iris_wroom_mention_render() {
    var pop = iris_wroom_mention_pop();
    if (!pop) return;
    var s = IRIS_WROOM_MENTION;
    if (!s.open || !s.items.length) {
        s.open = false;
        pop.style.display = 'none';
        return;
    }
    pop.innerHTML = s.items.map(function (it, i) {
        return '<div class="iris-wr-cmd-opt' + (i === s.idx ? ' active' : '')
            + '" data-i="' + i + '"><code>@' + iris_wroom_esc(it.login)
            + '</code> <span class="text-muted">' + iris_wroom_esc(it.label)
            + (it.kind === 'team' ? ' · team' : (it.kind === 'guest' ? ' · guest' : ''))
            + '</span></div>';
    }).join('');
    pop.style.display = '';
}

function iris_wroom_mention_update() {
    var s = IRIS_WROOM_MENTION;
    var ctx = iris_wroom_mention_ctx();
    if (!ctx) {
        s.open = false;
        iris_wroom_mention_render();
        return;
    }
    var q = ctx.frag.toLowerCase();
    var items = iris_wroom_mention_candidates().filter(function (it) {
        return it.login.toLowerCase().indexOf(q) !== -1
            || it.label.toLowerCase().indexOf(q) !== -1;
    });
    items.sort(function (a, b) {
        var ap = a.login.toLowerCase().indexOf(q) === 0 ? 0 : 1;
        var bp = b.login.toLowerCase().indexOf(q) === 0 ? 0 : 1;
        return (ap - bp) || a.login.localeCompare(b.login);
    });
    s.items = items.slice(0, 8);
    s.idx = 0;
    s.start = ctx.at;
    s.open = s.items.length > 0;
    iris_wroom_mention_render();
}

function iris_wroom_mention_complete(i) {
    var s = IRIS_WROOM_MENTION;
    var it = s.items[i === undefined ? s.idx : i];
    if (!it) { return; }
    var input = iris_wroom_mention_input();
    var v = input.value;
    input.value = v.slice(0, s.start) + '@' + it.login + ' '
        + v.slice(input.selectionStart);
    var np = s.start + it.login.length + 2;
    input.setSelectionRange(np, np);
    s.open = false;
    iris_wroom_mention_render();
    input.focus();
}

function iris_wroom_run_command(line) {
    /* [\s\S]* so a multi-line argument (/note title + body) still parses;
       `.` stops at a newline and left `m` null. */
    var m = line.match(/^\/(\S+)[ \t]*([\s\S]*)$/);
    var cmd = m[1].toLowerCase();
    var arg = (m[2] || '').trim();
    var t = IRIS_WROOM._target;
    var base = t.mode === 'topic' ? {topic: t.topic} : {parent_id: t.parentId};

    function need(what) { iris_wroom_cmd_status('Usage: ' + what); }

    switch (cmd) {
    case 'note':
        if (!arg) return need('/note <text>');
        /* #137: a Notes-tab note, not a stream message (/pin covers those). */
        return iris_wroom_nt_create_from_command(arg);
    case 'pin':
        if (!arg) return need('/pin <text> (or hover a message to pin it)');
        return iris_wroom_post(Object.assign(
            {content: arg, kind: 'note', pinned: true}, base), true);
    case 'decision':
        if (!arg) return need('/decision <text>');
        /* GitHub #208: a member's /decision also enters the Decisions tab, pending; a guest's waits for 'From chat' */
        return iris_wroom_post(Object.assign(
            {content: arg, kind: 'decision'}, base), true).then(function (res) {
            if (!res || !res.ok) return res;
            var dec = (res.j && res.j.decision) || null;
            var num = dec ? parseInt(String(dec.ref || '').replace(/^D-/, ''), 10) : NaN;
            if (num > 0) {
                iris_wroom_cmd_status('D-' + num + ' added to the Decisions tab as pending.');
                if (window.IrisRoomBoard && window.IrisRoomBoard.refreshDecisions) window.IrisRoomBoard.refreshDecisions();
            } else if (res.j && res.j.decision_note) {
                iris_wroom_cmd_status('Posted to the chat; not added to the Decisions tab: ' + res.j.decision_note);
            } else if (IRIS_WROOM._guest) {
                iris_wroom_cmd_status('Posted. A room member can add it to the Decisions tab with From chat.');
            }
            return res;
        });
    case 'attach': {
        var cid = parseInt(arg.replace('#', ''), 10);
        if (!cid) return need('/attach <case_id>');
        return iris_wroom_api('POST', '/cases', {case_id: cid})
            .then(function (res) {
                iris_wroom_cmd_status(res.ok ? 'Case #' + cid + ' attached'
                    : (res.j.message || 'Attach failed'));
                iris_wroom_ics_ai_kick(res);
                if (res.ok) {
                    document.getElementById('iris-wr-msg-input').value = '';
                    iris_wroom_load_room().then(iris_wroom_load_stream);
                }
            });
    }
    case 'detach': {
        var did = parseInt(arg.replace('#', ''), 10);
        if (!did) return need('/detach <case_id>');
        return iris_wroom_api('DELETE', '/cases/' + did).then(function (res) {
            iris_wroom_cmd_status(res.ok ? 'Case #' + did + ' detached'
                : (res.j.message || 'Detach failed'));
            if (res.ok) {
                document.getElementById('iris-wr-msg-input').value = '';
                iris_wroom_load_room().then(iris_wroom_load_stream);
            }
        });
    }
    case 'task':
    case 'assign': {
        var am = arg.match(/^@(\S+)\s+(.+)$/);
        var assignee = null, title = arg;
        var assigneeGuest = null;
        if (am) {
            assignee = iris_wroom_resolve_user(am[1]);
            if (assignee === null) {
                assigneeGuest = iris_wroom_resolve_guest(am[1]);
            }
            if (assignee === null && assigneeGuest === null) {
                return iris_wroom_cmd_status('@' + am[1] + ' is not a member or guest of this room');
            }
            title = am[2];
        } else if (cmd === 'assign') {
            return need('/assign @user <title>');
        }
        if (!title) return need('/task [@user] <title>');
        return iris_wroom_api('POST', '/room-tasks',
                              {title: title, assignee_id: assignee,
                               assignee_guest_id: assigneeGuest})
            .then(function (res) {
                iris_wroom_cmd_status(res.ok ? 'Room task created'
                    : (res.j.message || 'Task failed'));
                if (res.ok) {
                    document.getElementById('iris-wr-msg-input').value = '';
                    iris_wroom_load_room_tasks();
                    iris_wroom_load_stream();
                }
            });
    }
    case 'sitrep':
        if (!arg) return need('/sitrep <title>');
        return iris_wroom_api('POST', '/sitreps', {title: arg})
            .then(function (res) {
                if (res.ok) {
                    document.getElementById('iris-wr-msg-input').value = '';
                    iris_wroom_load_sitreps();
                    iris_wroom_show_pane('sitreps');
                    iris_wroom_open_sitrep(res.j.id);
                } else {
                    iris_wroom_cmd_status(res.j.message || 'SitRep failed');
                }
            });
    case 'summary':
        document.getElementById('iris-wr-msg-input').value = '';
        iris_wroom_show_pane('sitreps');
        document.getElementById('iris-wr-sitrep-ai').click();
        return;
    case 'state':
        if (['open', 'active', 'standby', 'closed'].indexOf(arg) === -1)
            return need('/state <open|active|standby|closed>');
        return iris_wroom_api('POST', '/status', {status: arg})
            .then(function (res) {
                iris_wroom_cmd_status(res.ok ? 'State: ' + arg
                    : (res.j.message || 'State change failed (lead only)'));
                if (res.ok) {
                    document.getElementById('iris-wr-msg-input').value = '';
                    iris_wroom_load_room();
                }
            });
    case 'priority':
        if (['low', 'medium', 'high', 'critical'].indexOf(arg) === -1)
            return need('/priority <low|medium|high|critical>');
        return iris_wroom_api('PUT', '', {severity: arg}).then(function (res) {
            iris_wroom_cmd_status(res.ok ? 'Severity: ' + arg
                : (res.j.message || 'Severity failed (lead only)'));
            if (res.ok) {
                document.getElementById('iris-wr-msg-input').value = '';
                iris_wroom_load_room();
            }
        });
    case 'thread':
        if (!arg) return need('/thread <title>');
        return iris_wroom_post(Object.assign({content: arg, thread_title: arg}, base), true)
            .then(function (res) {
                if (res.ok) {
                    if (window.IrisRoomStream) window.IrisRoomStream.openThread(res.j.id);
                    iris_wroom_cmd_status('Thread "' + arg + '" opened');
                }
            });
    case 'topic': {
        if (!arg) return need('/topic <name>');
        var name = arg.replace(/^#/, '').trim().slice(0, 64);
        return iris_wroom_api('POST', '/topics', {name: name}).then(function (res) {
            /* an existing live topic is fine: switch to it */
            if (!res.ok && res.status !== 409) {
                return iris_wroom_cmd_status(res.j.message || 'Topic failed');
            }
            if (!res.ok && /archived/.test(res.j.message || '')) {
                return iris_wroom_cmd_status(res.j.message);
            }
            document.getElementById('iris-wr-msg-input').value = '';
            iris_wroom_set_target({mode: 'topic', topic: res.ok ? res.j.name : name});
            iris_wroom_cmd_status('Posting to # ' + (res.ok ? res.j.name : name));
            iris_wroom_load_stream();
        });
    }
    default:
        iris_wroom_cmd_status('Unknown command /' + cmd +
            ' — see Slash commands in the rail');
    }
}

/* GitHub #208: the /command list completes from the keyboard. Arrows move the highlight, Tab fills in the
   highlighted command and a space, Escape closes the list; Enter is not taken - it sends what is typed. */
function iris_wroom_cmdpop_render() {
    var pop = document.getElementById('iris-wr-cmd-pop');
    var s = IRIS_WROOM_CMDPOP;
    if (!s.hits.length) {
        pop.style.display = 'none';
        return;
    }
    pop.innerHTML = s.hits.map(function (c, i) {
        return '<div class="iris-wr-cmd-opt' + (i === s.idx ? ' active' : '') + '" data-i="' + i + '" data-cmd="' +
            iris_wroom_esc(c[0].split(' ')[0]) + '"><code>' + iris_wroom_esc(c[0]) + '</code> <span class="text-muted">' +
            iris_wroom_esc(c[1]) + '</span></div>';
    }).join('');
    pop.style.display = '';
}
function iris_wroom_cmdpop_complete(i) {
    var c = IRIS_WROOM_CMDPOP.hits[i];
    if (!c) return;
    var input = document.getElementById('iris-wr-msg-input');
    input.value = c[0].split(' ')[0] + ' ';
    IRIS_WROOM_CMDPOP.hits = [];
    document.getElementById('iris-wr-cmd-pop').style.display = 'none';
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
}
/* An open /command list owns the arrows, Tab and Escape; true when it took the key. */
function iris_wroom_cmdpop_key(e) {
    var pop = document.getElementById('iris-wr-cmd-pop');
    var s = IRIS_WROOM_CMDPOP;
    if (!pop || pop.style.display === 'none' || !s.hits.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        s.idx = (s.idx + (e.key === 'ArrowDown' ? 1 : s.hits.length - 1)) % s.hits.length;
        iris_wroom_cmdpop_render();
        return true;
    }
    if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        iris_wroom_cmdpop_complete(s.idx);
        return true;
    }
    if (e.key === 'Escape') {
        s.hits = [];
        pop.style.display = 'none';
        return true;
    }
    return false;
}

function iris_wroom_send() {
    iris_wroom_cmd_status('');
    document.getElementById('iris-wr-cmd-pop').style.display = 'none';
    /* the Stream tab adds the attachments and the topic (war_room_stream.js) */
    if (window.IrisRoomStream) {
        window.IrisRoomStream.send();
        return;
    }
    var content = document.getElementById('iris-wr-msg-input').value.trim();
    if (!content) return;
    if (content.charAt(0) === '/') {
        iris_wroom_run_command(content);
        return;
    }
    iris_wroom_post({content: content, topic: IRIS_WROOM._target.topic});
}

/* -------------------------------------------------------------- room tasks */

var IRIS_WROOM_RT = {
    tasks: [], q: '', fStatus: '', fAssignee: '', view: 'list',
    editing: null, parentFor: null
};

var IRIS_WROOM_RT_STATUS = {
    no_status: 'No status', todo: 'To do', in_progress: 'In progress',
    on_hold: 'On hold', done: 'Done', cancelled: 'Cancelled'
};

/* Board column dot colours (v3 palette). */
var IRIS_WROOM_RT_DOT = {
    no_status: '#7a7a85', todo: '#F25961', in_progress: '#f4c430',
    on_hold: '#9aa0b5', done: '#2dce89', cancelled: '#7a7a85'
};

function iris_wroom_rt_open_count() {
    return IRIS_WROOM_RT.tasks.filter(function (t) {
        return t.status !== 'done' && t.status !== 'cancelled';
    }).length;
}

function iris_wroom_load_room_tasks() {
    iris_wroom_api('GET', '/room-tasks').then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM_RT.tasks = res.j.tasks || [];
        iris_wroom_rt_render();
    });
}

function iris_wroom_rt_visible() {
    var s = IRIS_WROOM_RT;
    return s.tasks.filter(function (t) {
        if (s.fStatus && t.status !== s.fStatus) return false;
        if (s.fAssignee && (t.assignee_guest_id ? 'g:' + t.assignee_guest_id
                            : String(t.assignee_id || '')) !== s.fAssignee)
            return false;
        if (s.q) {
            var hay = ((t.title || '') + ' ' + (t.description || '') + ' ' +
                (t.tags || '')).toLowerCase();
            if (hay.indexOf(s.q) === -1) return false;
        }
        return true;
    });
}

function iris_wroom_rt_row(t, isSub, canEdit) {
    var doneish = t.status === 'done' || t.status === 'cancelled';
    var due = '';
    if (t.due_date) {
        var d = new Date(t.due_date);
        var overdue = !doneish && d.getTime() < Date.now();
        due = '<span class="iris-wr-rt-due' + (overdue ? ' overdue' : '') +
            '">due ' + (d.getMonth() + 1) + '/' + d.getDate() + '</span>';
    }
    var tags = '';
    (t.tags || '').split(',').forEach(function (tg) {
        tg = tg.trim();
        if (tg) {
            tags += '<span class="iris-wr-tl-chip iris-wr-tl-chip-tag">#' +
                iris_wroom_esc(tg) + '</span>';
        }
    });
    var actions = canEdit
        ? '<div class="iris-wr-rt-actions">' +
          (!isSub ? '<a href="#" class="iris-wr-rt-addsub" data-task-id="' +
           t.id + '">+ Sub</a>' : '') +
          '<a href="#" class="iris-wr-rt-del" data-task-id="' + t.id +
          '">Delete</a></div>'
        : '';
    return '<div class="iris-wr-rt-row' + (isSub ? ' iris-wr-rt-sub' : '') +
        (doneish ? ' done-task' : '') + '" data-task-id="' + t.id + '">' +
        '<input type="checkbox" class="iris-wr-rt-toggle" data-task-id="' +
        t.id + '"' + (t.status === 'done' ? ' checked' : '') +
        (canEdit ? '' : ' disabled') + '>' +
        '<span class="iris-wr-rt-pill iris-wr-rt-pill-' + t.status + '">' +
        IRIS_WROOM_RT_STATUS[t.status] + '</span>' +
        '<span class="iris-wr-rt-title" style="flex:1 1 auto; min-width:0;">' +
        iris_wroom_esc(t.title) + ' ' + tags + '</span>' + due +
        (t.assignee_name
            ? '<span title="' + iris_wroom_esc(t.assignee_name) + '">' +
              iris_wroom_avatar(t.assignee_name) + '</span>'
            : '<span class="text-muted" style="font-size:0.7rem;">unassigned</span>') +
        actions + '</div>';
}

function iris_wroom_rt_render() {
    var s = IRIS_WROOM_RT;
    var canEdit = iris_wroom_can('responder') && iris_wroom_active();
    document.getElementById('iris-wr-rtask-new').style.display =
        canEdit ? '' : 'none';
    var open = iris_wroom_rt_open_count();
    document.getElementById('iris-wr-rtask-count').textContent =
        open ? '(' + open + ')' : '';

    var visible = iris_wroom_rt_visible();
    document.getElementById('iris-wr-rt-counter').textContent =
        'Showing ' + visible.length + ' of ' + s.tasks.length + ' tasks';

    var listBox = document.getElementById('iris-wr-rtask-list');
    var boardBox = document.getElementById('iris-wr-rtask-board');
    listBox.style.display = s.view === 'list' ? '' : 'none';
    boardBox.style.display = s.view === 'board' ? '' : 'none';

    if (s.view === 'board') {
        var cols = ['no_status', 'todo', 'in_progress', 'on_hold',
                    'done', 'cancelled'];
        var cardHtml = function (t) {
            var meta = '';
            if (t.due_date) {
                var d = new Date(t.due_date);
                var overdue = t.status !== 'done' && t.status !== 'cancelled'
                    && d.getTime() < Date.now();
                meta += '<span class="iris-wr-rt-due' +
                    (overdue ? ' overdue' : '') + '">due ' +
                    (d.getMonth() + 1) + '/' + d.getDate() + '</span>';
            }
            return '<div class="iris-wr-rt-card"' +
                (canEdit ? ' draggable="true"' : '') +
                ' data-task-id="' + t.id + '">' +
                iris_wroom_esc(t.title) +
                ((meta || t.assignee_name)
                    ? '<div class="mt-1 d-flex" style="align-items:center; gap:6px;">' +
                      meta +
                      (t.assignee_name
                          ? '<span class="ms-auto" title="' +
                            iris_wroom_esc(t.assignee_name) + '">' +
                            iris_wroom_avatar(t.assignee_name) + '</span>'
                          : '') + '</div>'
                    : '') + '</div>';
        };
        boardBox.innerHTML = '<div class="iris-wr-rt-board">' +
            cols.map(function (st) {
                var items = visible.filter(function (t) {
                    return t.status === st;
                });
                return '<div class="iris-wr-rt-col" data-status="' + st +
                    '"' + (canEdit ? ' data-droppable="1"' : '') + '>' +
                    '<div class="iris-wr-rt-colhead">' +
                    '<span class="iris-wr-rt-coldot" style="background:' +
                    IRIS_WROOM_RT_DOT[st] + ';"></span>' +
                    IRIS_WROOM_RT_STATUS[st] +
                    '<span class="iris-wr-rt-colcount">' + items.length +
                    '</span></div>' +
                    (items.length
                        ? items.map(cardHtml).join('')
                        : '<div class="iris-wr-rt-colempty">No tasks</div>') +
                    '</div>';
            }).join('') + '</div>' +
            '<div class="iris-wr-rt-boardhint">' + visible.length + ' task' +
            (visible.length === 1 ? '' : 's') + ', subtasks included' +
            (canEdit
                ? ' · Drag a card to another column to change its status.'
                : '') + '</div>';
        return;
    }

    /* List view: OPEN / DONE sections; subtasks under their parent. */
    var byParent = {};
    visible.forEach(function (t) {
        if (t.parent_task_id) {
            (byParent[t.parent_task_id] =
                byParent[t.parent_task_id] || []).push(t);
        }
    });
    var visIds = {};
    visible.forEach(function (t) { visIds[t.id] = true; });
    function renderGroup(pred, label) {
        var tops = visible.filter(function (t) {
            /* A subtask whose parent is visible renders under it. */
            if (t.parent_task_id && visIds[t.parent_task_id]) return false;
            return pred(t);
        });
        var html = '<div class="iris-wr-rt-section">' + label + ' (' +
            tops.length + ')</div>';
        if (!tops.length) {
            html += '<div class="text-muted" style="font-size:0.8rem;">No ' +
                label.toLowerCase() + ' tasks.</div>';
        }
        tops.forEach(function (t) {
            html += iris_wroom_rt_row(t, false, canEdit);
            (byParent[t.id] || []).forEach(function (sub) {
                html += iris_wroom_rt_row(sub, true, canEdit);
            });
        });
        return html;
    }
    listBox.innerHTML =
        renderGroup(function (t) {
            return t.status !== 'done' && t.status !== 'cancelled';
        }, 'Open') +
        renderGroup(function (t) {
            return t.status === 'done' || t.status === 'cancelled';
        }, 'Done');
}

function iris_wroom_rt_open_modal(editing, parentFor) {
    IRIS_WROOM_RT.editing = editing || null;
    IRIS_WROOM_RT.parentFor = parentFor || null;
    var hint = document.getElementById('iris-wr-rtask-parenthint');
    hint.style.display = 'none';
    document.getElementById('iris-wr-rtask-f-error').style.display = 'none';
    document.getElementById('iris-wr-rtask-f-delete').style.display =
        editing ? '' : 'none';
    document.getElementById('iris-wr-rtask-f-save').textContent =
        editing ? 'Save' : 'Create';
    document.getElementById('iris-wr-rtask-modal-title').textContent =
        editing ? 'Edit task' : (parentFor ? 'New subtask' : 'New task');
    if (parentFor) {
        var parent = IRIS_WROOM_RT.tasks.find(function (t) {
            return t.id === parentFor; });
        if (parent) {
            hint.textContent = 'Subtask of: ' + parent.title;
            hint.style.display = '';
        }
    }
    var t = editing ? IRIS_WROOM_RT.tasks.find(function (x) {
        return x.id === editing; }) : null;
    document.getElementById('iris-wr-rtask-f-title').value = t ? t.title : '';
    document.getElementById('iris-wr-rtask-f-desc').value =
        t ? (t.description || '') : '';
    document.getElementById('iris-wr-rtask-f-status').value =
        t ? t.status : 'no_status';
    document.getElementById('iris-wr-rtask-f-due').value =
        (t && t.due_date) ? t.due_date.slice(0, 10) : '';
    /* iris-ng 2.44.1: the list holds the room's members and active guests; a task assigned to someone else (before
     * 2.44.1, or a member who has left, a guest no longer active) gets that assignee as an option of its own - a
     * missing option read back as '' and the save cleared the assignee without a word. The server keeps an
     * unchanged assignee. */
    var asel = document.getElementById('iris-wr-rtask-f-assignee');
    Array.prototype.slice.call(asel.querySelectorAll('option[data-iris-outside]')).forEach(function (o) {
        asel.removeChild(o);
    });
    var want = (t && t.assignee_guest_id) ? 'g:' + parseInt(t.assignee_guest_id, 10)
        : ((t && t.assignee_id) ? String(parseInt(t.assignee_id, 10)) : '');
    if (want && !Array.prototype.slice.call(asel.options).some(function (o) { return o.value === want; })) {
        var out = document.createElement('option');
        out.value = want;
        out.setAttribute('data-iris-outside', '1');
        out.textContent = (t.assignee_name || 'Unknown') + ' (not in this room)';
        asel.appendChild(out);
    }
    asel.value = want;
    document.getElementById('iris-wr-rtask-f-tags').value =
        t ? (t.tags || '') : '';
    $('#iris-wr-rtask-modal').modal('show');
}

/* ------------------------------------------------ read-only tab loaders */

/* ------------------------------------------------ Timelines tab (v3) */

var IRIS_WROOM_TL = {
    data: {timelines: [], events: [], visible_cases: 0},
    roomSel: {},   /* timeline_id -> false when toggled off */
    caseSel: {},   /* case_id -> false when toggled off */
    q: '', cat: '', from: '', to: '', view: 'list',
    editing: null  /* {timeline_id, event_id} when editing a room event */
};

function iris_wroom_tl_color(c) {
    return (c && /^#[0-9a-fA-F]{3,8}$/.test(c)) ? c : '#5e72e4';
}

/* v3-shaped timeline modal (name + colour swatch). Create mode when
   editingTl is null (afterCreate runs with the created row); edit mode
   prefills and PUTs. */
function iris_wroom_tl_open_modal(afterCreate, editingTl) {
    IRIS_WROOM_TL._afterCreate = afterCreate || null;
    IRIS_WROOM_TL._editingTl = editingTl || null;
    document.getElementById('iris-wr-tl-modal-title').textContent =
        editingTl ? 'Edit timeline' : 'New timeline';
    document.getElementById('iris-wr-tl-f-create').textContent =
        editingTl ? 'Save' : 'Create';
    document.getElementById('iris-wr-tl-f-name').value =
        editingTl ? editingTl.name : '';
    document.getElementById('iris-wr-tl-f-color').value =
        iris_wroom_tl_color(editingTl && editingTl.color);
    $('#iris-wr-tl-modal').modal('show');
    setTimeout(function () {
        document.getElementById('iris-wr-tl-f-name').focus();
    }, 300);
}

function iris_wroom_tl_colorof(tid) {
    var tl = (IRIS_WROOM_TL.data.timelines || []).find(function (t) {
        return t.id === parseInt(tid, 10);
    });
    return iris_wroom_tl_color(tl && tl.color);
}

function iris_wroom_load_timelines() {
    iris_wroom_api('GET', '/timeline?limit=500').then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM_TL.data = res.j;
        iris_wroom_tl_render_rail();
        iris_wroom_tl_render();
    });
}

function iris_wroom_tl_render_rail() {
    var d = IRIS_WROOM_TL.data;
    var canEdit = iris_wroom_can('responder') && iris_wroom_active();
    var box = document.getElementById('iris-wr-tl-roomlist');
    document.getElementById('iris-wr-tl-roomempty').style.display =
        d.timelines.length ? 'none' : '';
    box.innerHTML = '';
    var svgPlus = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
    var svgPencil = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>';
    var svgTrash = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';
    d.timelines.forEach(function (tl) {
        var on = IRIS_WROOM_TL.roomSel[tl.id] !== false;
        var acts = '';
        if (canEdit) {
            acts += '<a href="#" class="iris-wr-tl-act iris-wr-tl-addev" ' +
                'data-timeline-id="' + tl.id + '" title="Add event">' +
                svgPlus + '</a>' +
                '<a href="#" class="iris-wr-tl-act iris-wr-tl-edit" ' +
                'data-timeline-id="' + tl.id + '" title="Edit timeline">' +
                svgPencil + '</a>';
        }
        if (iris_wroom_can('lead') && iris_wroom_active()) {
            acts += '<a href="#" class="iris-wr-tl-act iris-wr-tl-del" ' +
                'data-timeline-id="' + tl.id + '" title="Delete timeline">' +
                svgTrash + '</a>';
        }
        var row = document.createElement('div');
        row.className = 'iris-wr-railrow';
        row.innerHTML =
            '<input type="checkbox" class="iris-wr-tl-roomtoggle me-1" ' +
            'style="margin-left:0;" data-timeline-id="' + tl.id + '"' +
            (on ? ' checked' : '') + '>' +
            '<span class="iris-wr-tldotname" style="background:' +
            iris_wroom_tl_color(tl.color) + ';"></span>' +
            '<span class="iris-wr-railtxt">' + iris_wroom_esc(tl.name) +
            ' <span class="text-muted">(' + tl.event_count + ')</span></span>' +
            (acts ? '<span class="iris-wr-tl-acts">' + acts + '</span>' : '');
        box.appendChild(row);
    });
    document.getElementById('iris-wr-tl-addevent').style.display =
        canEdit ? '' : 'none';

    var cbox = document.getElementById('iris-wr-tl-caselist');
    cbox.innerHTML = '';
    var cases = ((IRIS_WROOM._room && IRIS_WROOM._room.cases) || [])
        .filter(function (c) { return c.accessible; });
    if (!cases.length) {
        cbox.innerHTML = '<div class="iris-wr-rail-hint">No accessible linked cases.</div>';
    }
    cases.forEach(function (c) {
        var on = IRIS_WROOM_TL.caseSel[c.case_id] !== false;
        var row = document.createElement('div');
        row.innerHTML =
            '<div class="iris-wr-railrow"><span class="iris-wr-railtxt" ' +
            'title="' + iris_wroom_esc(c.case_name) + '">#' + c.case_id +
            ' - ' + iris_wroom_esc(c.case_name) + '</span>' +
            (on ? '<span class="iris-wr-tl-on">ON</span>' : '') + '</div>' +
            '<div class="iris-wr-railrow" style="margin-left:14px;">' +
            '<input type="checkbox" class="iris-wr-tl-casetoggle me-1" ' +
            'style="margin-left:0;" data-case-id="' + c.case_id + '"' +
            (on ? ' checked' : '') + '>' +
            '<span class="iris-wr-railtxt">Main</span>' +
            '<span class="iris-wr-tl-on" style="margin-left:auto;">DEFAULT</span></div>';
        cbox.appendChild(row);
    });
}

function iris_wroom_tl_visible() {
    var t = IRIS_WROOM_TL;
    return (t.data.events || []).filter(function (e) {
        if (e.source === 'room'
                && t.roomSel[e.timeline_id] === false) return false;
        if (e.source === 'case'
                && t.caseSel[e.case_id] === false) return false;
        if (t.cat && (e.category || '') !== t.cat) return false;
        if (t.q) {
            var hay = ((e.event_title || '') + ' ' + (e.event_content || '')
                + ' ' + (e.category || '')).toLowerCase();
            if (hay.indexOf(t.q) === -1) return false;
        }
        var dt = e.event_date || '';
        if (t.from && dt && dt < t.from) return false;
        if (t.to && dt && dt > t.to) return false;
        return true;
    });
}

/* Room and case timelines render in UTC, the case page's rule: the digits of
 * the stored instant (`event_date` ends in Z), never the browser's zone. The
 * offset an event was ENTERED in travels as event_tz / event_date_wtz and
 * only feeds the info hint and the edit modal. */
function iris_wroom_tl_utc_parts(iso) {
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(iso || '');
    return m ? {day: m[1], time: m[2]} : null;
}

function iris_wroom_tl_utc_day_label(day) {
    return new Date(day + 'T00:00:00Z').toLocaleDateString(
        'en-US', {weekday: 'short', month: 'short', day: 'numeric',
                  timeZone: 'UTC'});
}

function iris_wroom_tl_local_hint(e) {
    if (!e.event_tz || e.event_tz === '+00:00' || !e.event_date_wtz) return '';
    return '<i class="fas fa-info-circle iris-wr-tl-tzhint ms-1" title="' +
        iris_wroom_esc('Local time ' +
            String(e.event_date_wtz).replace('T', ' ').slice(0, 19) +
            ' ' + e.event_tz) + '"></i>';
}

function iris_wroom_tl_card(e, isChild) {
    var color = iris_wroom_tl_color(e.color);
    var parts = iris_wroom_tl_utc_parts(e.event_date);
    var time = parts ? parts.time + ' UTC' : '';
    var srcChip = e.source === 'case'
        ? '<span class="iris-wr-tl-srcchip">Case</span>' +
          '<span class="iris-wr-tl-ref"><a href="/case?cid=' + e.case_id +
          '" class="text-muted">#case:' + e.case_id + ':' + e.event_id +
          '</a></span>'
        : '<span class="iris-wr-tl-srcchip room">Room</span>' +
          '<span class="iris-wr-tl-ref">' +
          iris_wroom_esc(e.timeline_name || '') + '</span>';
    var chips = '';
    if (e.asset_count) {
        chips += '<span class="iris-wr-tl-chip iris-wr-tl-chip-assets">' +
            e.asset_count + ' asset' + (e.asset_count === 1 ? '' : 's') +
            '</span>';
    }
    if (e.ioc_count) {
        chips += '<span class="iris-wr-tl-chip iris-wr-tl-chip-iocs">' +
            e.ioc_count + ' IOC' + (e.ioc_count === 1 ? '' : 's') + '</span>';
    }
    (e.tags || '').split(',').forEach(function (tg) {
        tg = tg.trim();
        if (tg) {
            chips += '<span class="iris-wr-tl-chip iris-wr-tl-chip-tag">#' +
                iris_wroom_esc(tg) + '</span>';
        }
    });
    var actions = (e.source === 'room' && iris_wroom_can('responder')
                   && iris_wroom_active())
        ? '<div class="iris-wr-tl-actions">' +
          '<a href="#" class="iris-wr-tlev-edit" data-timeline-id="' +
          e.timeline_id + '" data-event-id="' + e.event_id + '">Edit</a>' +
          '<a href="#" class="iris-wr-tlev-del" data-timeline-id="' +
          e.timeline_id + '" data-event-id="' + e.event_id + '">Delete</a>' +
          '</div>' : '';
    return '<div class="iris-wr-tlrow' +
        (isChild ? ' iris-wr-tree-child' : '') + '">' +
        '<span class="iris-wr-tldot" style="background:' + color + ';"></span>' +
        '<div class="iris-wr-tlcard" style="border-left-color:' + color + ';">' +
        actions +
        '<div class="iris-wr-tl-head">' +
        '<span class="iris-wr-tl-time">' + time + '</span>' +
        iris_wroom_tl_local_hint(e) +
        (e.category ? '<span>&middot;</span><span class="iris-wr-tl-catname">' +
            iris_wroom_esc(e.category) + '</span>' : '') +
        srcChip + '</div>' +
        '<div class="iris-wr-tl-title">' + iris_wroom_esc(e.event_title) +
        '</div>' +
        (e.event_content ? '<div class="iris-wr-tl-body">' +
            iris_wroom_esc(e.event_content) + '</div>' : '') +
        (chips ? '<div class="iris-wr-tl-chips">' + chips + '</div>' : '') +
        '</div></div>';
}

function iris_wroom_tl_render() {
    var t = IRIS_WROOM_TL;
    var visible = iris_wroom_tl_visible();
    var all = t.data.events || [];
    document.getElementById('iris-wr-tl-counter').textContent =
        visible.length + ' / ' + all.length + ' events';

    /* Category select options (kept in sync with the loaded data). */
    var catSel = document.getElementById('iris-wr-tl-cat');
    var cats = {};
    all.forEach(function (e) { if (e.category) cats[e.category] = true; });
    var current = catSel.value;
    catSel.innerHTML = '<option value="">Category</option>' +
        Object.keys(cats).sort().map(function (c) {
            return '<option value="' + iris_wroom_esc(c) + '">' +
                iris_wroom_esc(c) + '</option>';
        }).join('');
    catSel.value = current;

    var box = document.getElementById('iris-wr-tl-list');
    var empty = document.getElementById('iris-wr-tl-empty');
    box.innerHTML = '';
    if (!visible.length) {
        /* Say WHY it is empty (none-vs-broken rule). */
        empty.textContent = !all.length
            ? (t.data.visible_cases
                ? 'No timeline events yet — case timelines are empty and no room timeline has events.'
                : 'No room timeline events, and no linked cases you can access.')
            : 'No events match the current filters.';
        empty.style.display = '';
        return;
    }
    empty.style.display = 'none';

    /* Chronological, v3-style. */
    var items = visible.slice().sort(function (a, b) {
        return (a.event_date || '') < (b.event_date || '') ? -1 : 1;
    });

    if (t.view === 'tree') {
        /* Case events with a visible parent nest under it; everything else
         * stays flat. Cycles cannot occur in one pass (children render
         * after their parent only when the parent is visible). */
        var byId = {};
        items.forEach(function (e) {
            if (e.source === 'case') byId['c' + e.event_id] = e;
        });
        var rendered = {};
        var html = '';
        var lastDate = '';
        items.forEach(function (e) {
            if (e.source === 'case' && e.parent_event_id
                    && byId['c' + e.parent_event_id]) return; /* child */
            lastDate = iris_wroom_tl_sep(e, lastDate, function (h) {
                html += h; });
            html += iris_wroom_tl_card(e, false);
            rendered['c' + e.event_id] = true;
            if (e.source === 'case') {
                items.forEach(function (ch) {
                    if (ch.source === 'case'
                            && ch.parent_event_id === e.event_id) {
                        html += iris_wroom_tl_card(ch, true);
                    }
                });
            }
        });
        box.innerHTML = html;
    } else {
        var html2 = '';
        var last2 = '';
        items.forEach(function (e) {
            last2 = iris_wroom_tl_sep(e, last2, function (h) { html2 += h; });
            html2 += iris_wroom_tl_card(e, false);
        });
        box.innerHTML = html2;
    }
}

function iris_wroom_tl_sep(e, lastDate, emit) {
    var parts = iris_wroom_tl_utc_parts(e.event_date);
    if (!parts) return lastDate;
    var key = iris_wroom_tl_utc_day_label(parts.day);
    if (key !== lastDate) {
        emit('<div class="iris-wr-datesep"><span>' + iris_wroom_esc(key) +
             '</span></div>');
        return key;
    }
    return lastDate;
}

/* The modal mirrors the case event modal: date + time + a +HH:MM offset. It
 * is filled with the event's LOCAL wall-clock (event_date_wtz) and the offset
 * it was entered with, so what was typed is what reappears. */
function iris_wroom_tlev_set_when(localIso, tz) {
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/.exec(localIso || '');
    document.getElementById('iris-wr-tlev-date').value = m ? m[1] : '';
    document.getElementById('iris-wr-tlev-time').value =
        m ? (m[2].length === 5 ? m[2] + ':00' : m[2]) : '';
    document.getElementById('iris-wr-tlev-tz').value = tz || '+00:00';
}

function iris_wroom_tlev_read_when() {
    var d = document.getElementById('iris-wr-tlev-date').value;
    var t = document.getElementById('iris-wr-tlev-time').value;
    var tz = (document.getElementById('iris-wr-tlev-tz').value || '').trim()
        || '+00:00';
    if (!d || !t) return {error: 'Date and time are required'};
    if (!/^[+-]\d{2}:\d{2}$/.test(tz)) {
        return {error: 'Time zone offset must look like +00:00 or -07:00'};
    }
    if (t.length === 5) t += ':00';
    return {event_date: d + 'T' + t, event_tz: tz};
}

function iris_wroom_tlev_open(editing, preselectTl) {
    var t = IRIS_WROOM_TL;
    IRIS_WROOM_TL.editing = editing || null;
    var sel = document.getElementById('iris-wr-tlev-timeline');
    sel.innerHTML = t.data.timelines.map(function (tl) {
        return '<option value="' + tl.id + '">' + iris_wroom_esc(tl.name) +
            '</option>';
    }).join('');
    document.getElementById('iris-wr-tlev-error').style.display = 'none';
    document.getElementById('iris-wr-tlev-delete').style.display =
        editing ? '' : 'none';
    document.getElementById('iris-wr-tlev-title-h').textContent =
        editing ? 'Edit timeline entry' : 'New timeline entry';
    var colorEl = document.getElementById('iris-wr-tlev-color');
    // Untouched swatch = inherit the timeline's colour (the input can never
    // be empty, so "no explicit colour" is tracked as a touched flag).
    IRIS_WROOM_TL._tlevColorTouched = false;
    if (editing) {
        var ev = (t.data.events || []).find(function (e) {
            return e.source === 'room' && e.event_id === editing.event_id;
        });
        if (!ev) return;
        sel.value = ev.timeline_id;
        sel.disabled = true;
        document.getElementById('iris-wr-tlev-timeline-grp').style.display =
            'none';
        document.getElementById('iris-wr-tlev-title').value = ev.event_title;
        iris_wroom_tlev_set_when(ev.event_date_wtz || ev.event_date,
                                 ev.event_tz || '+00:00');
        document.getElementById('iris-wr-tlev-cat').value = ev.category || '';
        colorEl.value = ev.color ? iris_wroom_tl_color(ev.color)
            : iris_wroom_tl_colorof(ev.timeline_id);
        IRIS_WROOM_TL._tlevColorTouched = !!ev.color;
        document.getElementById('iris-wr-tlev-tags').value = ev.tags || '';
        document.getElementById('iris-wr-tlev-content').value =
            ev.event_content || '';
    } else {
        sel.disabled = false;
        if (preselectTl) sel.value = preselectTl;
        // The timeline chooser only appears when there is a real choice.
        document.getElementById('iris-wr-tlev-timeline-grp').style.display =
            (preselectTl || t.data.timelines.length < 2) ? 'none' : '';
        document.getElementById('iris-wr-tlev-title').value = '';
        iris_wroom_tlev_set_when('', '+00:00');
        document.getElementById('iris-wr-tlev-cat').value = '';
        colorEl.value = iris_wroom_tl_colorof(sel.value);
        document.getElementById('iris-wr-tlev-tags').value = '';
        document.getElementById('iris-wr-tlev-content').value = '';
    }
    $('#iris-wr-tlev-modal').modal('show');
    setTimeout(function () {
        document.getElementById('iris-wr-tlev-title').focus();
    }, 300);
}

function iris_wroom_load_tasks() {
    iris_wroom_api('GET', '/tasks?limit=200').then(function (res) {
        if (!res.ok) return;
        var rows = res.j.tasks || [];
        var tb = document.getElementById('iris-wr-tk-tbody');
        var empty = document.getElementById('iris-wr-tk-empty');
        tb.innerHTML = '';
        if (!rows.length) {
            empty.textContent = 'No tasks in the linked cases you can access.';
            empty.style.display = '';
            return;
        }
        empty.style.display = 'none';
        /* Guests see the case tasks but hold no case session: titles and
           case ids render as text, not as links into the case pages. */
        var link = !IRIS_WROOM._guest;
        rows.forEach(function (t) {
            var tr = document.createElement('tr');
            tr.innerHTML =
                '<td>' + (link ? '<a href="/case/tasks?cid=' + t.case_id + '">' : '') +
                iris_wroom_esc(t.task_title) + (link ? '</a>' : '') + '</td>' +
                '<td>' + iris_wroom_esc(t.status_name || '') + '</td>' +
                '<td>' + (link ? '<a href="/case?cid=' + t.case_id + '">' : '') +
                '#' + t.case_id + (link ? '</a>' : '') + '</td>' +
                '<td class="text-muted" style="font-size:0.78rem;">' +
                iris_wroom_rel(t.task_last_update) + '</td>';
            tb.appendChild(tr);
        });
    });
}

/* ------------------------------------------------------- notes (two-pane) */

var IRIS_WROOM_NT = {
    data: {folders: [], room_notes: [], case_notes: []},
    q: '', sel: null, doc: null, dirty: false, saveTimer: null,
    folderEdit: null
};

var IRIS_WROOM_NT_ICO = {
    folder: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
    file: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
    plus: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>',
    pencil: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>',
    trash: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>'
};

function iris_wroom_load_notes() {
    iris_wroom_api('GET', '/notes?limit=200').then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM_NT.data = res.j;
        iris_wroom_nt_render_rail();
    });
}

function iris_wroom_nt_can_edit() {
    return iris_wroom_can('responder') && iris_wroom_active();
}

function iris_wroom_nt_noterow(n, isSub) {
    var active = IRIS_WROOM_NT.sel && IRIS_WROOM_NT.sel.type === 'room'
        && IRIS_WROOM_NT.sel.id === n.id;
    return '<div class="iris-wr-nt-row' + (isSub ? ' iris-wr-nt-sub' : '') +
        (active ? ' active' : '') + '" data-note-id="' + n.id + '">' +
        IRIS_WROOM_NT_ICO.file +
        '<span class="iris-wr-nt-name">' +
        iris_wroom_esc(n.title || '(untitled)') + '</span></div>';
}

function iris_wroom_nt_inline_row(value, dataAttrs) {
    return '<div class="iris-wr-nt-row iris-wr-nt-inline"' + dataAttrs + '>' +
        IRIS_WROOM_NT_ICO.folder +
        '<input type="text" maxlength="120" value="' +
        iris_wroom_esc(value || '') + '" placeholder="Folder name">' +
        '</div>';
}

function iris_wroom_nt_render_rail() {
    var s = IRIS_WROOM_NT;
    var canEdit = iris_wroom_nt_can_edit();
    document.getElementById('iris-wr-nt-newfolder').style.display =
        canEdit ? '' : 'none';
    document.getElementById('iris-wr-nt-newnote').style.display =
        canEdit ? '' : 'none';
    var seedBtn = document.getElementById('iris-wr-nt-seedics');
    if (seedBtn) { seedBtn.style.display = canEdit ? '' : 'none'; }
    var aiBtn = document.getElementById('iris-wr-nt-aiics');
    if (aiBtn) { aiBtn.style.display = canEdit ? '' : 'none'; }

    var match = function (title) {
        return !s.q || (title || '').toLowerCase().indexOf(s.q) !== -1;
    };
    var box = document.getElementById('iris-wr-nt-roomlist');
    var html = '';
    if (s.folderEdit && s.folderEdit.mode === 'new') {
        html += iris_wroom_nt_inline_row('', ' data-inline="new"');
    }
    (s.data.folders || []).forEach(function (f) {
        var notes = (s.data.room_notes || []).filter(function (n) {
            return n.folder_id === f.id && match(n.title);
        });
        if (s.q && !notes.length && !match(f.name)) return;
        if (s.folderEdit && s.folderEdit.mode === 'rename'
                && s.folderEdit.id === f.id) {
            html += iris_wroom_nt_inline_row(f.name,
                ' data-inline="rename" data-folder-id="' + f.id + '"');
        } else {
            html += '<div class="iris-wr-nt-row iris-wr-nt-folderhead" ' +
                'data-folder-id="' + f.id + '">' + IRIS_WROOM_NT_ICO.folder +
                '<span class="iris-wr-nt-name">' + iris_wroom_esc(f.name) +
                '</span>' +
                (canEdit
                    ? '<span class="iris-wr-tl-acts">' +
                      '<a href="#" class="iris-wr-tl-act iris-wr-nt-addin" data-folder-id="' + f.id + '" title="New note here">' + IRIS_WROOM_NT_ICO.plus + '</a>' +
                      '<a href="#" class="iris-wr-tl-act iris-wr-nt-ren" data-folder-id="' + f.id + '" title="Rename folder">' + IRIS_WROOM_NT_ICO.pencil + '</a>' +
                      '<a href="#" class="iris-wr-tl-act iris-wr-tl-del iris-wr-nt-delfolder" data-folder-id="' + f.id + '" title="Delete folder (notes move to root)">' + IRIS_WROOM_NT_ICO.trash + '</a>' +
                      '</span>'
                    : '') + '</div>';
        }
        notes.forEach(function (n) { html += iris_wroom_nt_noterow(n, true); });
    });
    (s.data.room_notes || []).filter(function (n) {
        return !n.folder_id && match(n.title);
    }).forEach(function (n) { html += iris_wroom_nt_noterow(n, false); });
    box.innerHTML = html;
    document.getElementById('iris-wr-nt-roomempty').style.display =
        (s.data.room_notes || []).length || s.folderEdit ? 'none' : '';
    var inline = box.querySelector('.iris-wr-nt-inline input');
    if (inline) { inline.focus(); inline.select(); }

    /* Linked case notes, grouped per accessible case. */
    var cbox = document.getElementById('iris-wr-nt-caselist');
    var chtml = '';
    var byCase = {};
    (s.data.case_notes || []).forEach(function (n) {
        if (!match(n.note_title)) return;
        (byCase[n.case_id] = byCase[n.case_id] || []).push(n);
    });
    ((IRIS_WROOM._room && IRIS_WROOM._room.cases) || [])
        .filter(function (c) { return c.accessible && byCase[c.case_id]; })
        .forEach(function (c) {
            chtml += '<div class="iris-wr-nt-row iris-wr-nt-folderhead" ' +
                'title="' + iris_wroom_esc(c.case_name) + '">' +
                '<span class="iris-wr-nt-name">#' + c.case_id + ' - ' +
                iris_wroom_esc(c.case_name) + '</span></div>';
            byCase[c.case_id].forEach(function (n) {
                var active = s.sel && s.sel.type === 'case'
                    && s.sel.note_id === n.note_id;
                chtml += '<div class="iris-wr-nt-row iris-wr-nt-sub' +
                    (active ? ' active' : '') + '" data-case-id="' +
                    n.case_id + '" data-case-note-id="' + n.note_id + '">' +
                    IRIS_WROOM_NT_ICO.file +
                    '<span class="iris-wr-nt-name">' +
                    iris_wroom_esc(n.note_title || '(untitled)') +
                    '</span></div>';
            });
        });
    cbox.innerHTML = chtml;
    document.getElementById('iris-wr-nt-caseempty').style.display =
        chtml ? 'none' : '';
}

/* ------------------------------------------- notes: context menu (#137)
   Right-click parity with the case notes tree. A folder: Add note / Rename /
   Delete (room folders are one level deep, so no "Add directory" or "Move").
   A note: Open / Rename / Move to... / Copy link / Delete. Empty rail space:
   Add note / Add folder at the root. Mutating items follow the same rule as
   the hover icons (responder+, room not closed); an observer or a closed room
   gets Open and Copy link only. The menu and the icons call the SAME
   handlers below, so there is one behaviour to test. */
function iris_wroom_nt_add_note(folderId, extra) {
    var body = Object.assign({}, extra || {});
    if (folderId) body.folder_id = folderId;
    return iris_wroom_api('POST', '/notes/room', body).then(function (res) {
        if (!res.ok) return res;
        iris_wroom_load_notes();
        iris_wroom_nt_open_room(res.j.id);
        return res;
    });
}

function iris_wroom_nt_new_folder() {
    IRIS_WROOM_NT.folderEdit = {mode: 'new'};
    iris_wroom_nt_render_rail();
}

function iris_wroom_nt_rename_folder(folderId) {
    IRIS_WROOM_NT.folderEdit = {mode: 'rename', id: folderId};
    iris_wroom_nt_render_rail();
}

function iris_wroom_nt_delete_folder(folderId) {
    if (!window.confirm('Delete this folder? Its notes move to the root.')) {
        return Promise.resolve(null);
    }
    return iris_wroom_api('DELETE', '/notes/folders/' + folderId)
        .then(function (res) { iris_wroom_load_notes(); return res; });
}

function iris_wroom_nt_rename_note(noteId) {
    return iris_wroom_nt_open_room(noteId).then(function () {
        var t = document.getElementById('iris-wr-nt-title');
        if (t && !t.readOnly) { t.focus(); t.select(); }
    });
}

function iris_wroom_nt_move_note(noteId, folderId) {
    return iris_wroom_api('PUT', '/notes/room/' + noteId,
                          {folder_id: folderId || null})
        .then(function (res) {
            if (!res.ok) { iris_wroom_nt_status('Move failed'); return res; }
            var row = (IRIS_WROOM_NT.data.room_notes || []).find(function (n) {
                return n.id === noteId;
            });
            if (row) row.folder_id = res.j.folder_id;
            iris_wroom_nt_render_rail();
            iris_wroom_nt_status('Note moved');
            return res;
        });
}

function iris_wroom_nt_delete_note(noteId) {
    if (!window.confirm('Delete this room note?')) return Promise.resolve(null);
    return iris_wroom_api('DELETE', '/notes/room/' + noteId).then(function (res) {
        if (!res.ok) return res;
        var s = IRIS_WROOM_NT;
        if (s.sel && s.sel.type === 'room' && s.sel.id === noteId) {
            s.sel = null; s.doc = null; s.dirty = false;
            document.getElementById('iris-wr-nt-doc').style.display = 'none';
            document.getElementById('iris-wr-nt-placeholder').style.display = '';
        }
        iris_wroom_load_notes();
        return res;
    });
}

/* The room URL plus ?note=<id>; the page opens that note on arrival. */
function iris_wroom_nt_note_link(noteId) {
    var p = new URLSearchParams(window.location.search);
    p.set('note', String(noteId));
    return window.location.origin + window.location.pathname + '?' + p.toString();
}

function iris_wroom_nt_copy_link(noteId) {
    var url = iris_wroom_nt_note_link(noteId);
    var fallback = function () { window.prompt('Copy the note link', url); };
    var clip = (typeof navigator !== 'undefined') && navigator.clipboard;
    if (clip && clip.writeText) {
        clip.writeText(url).then(function () { iris_wroom_nt_status('Link copied'); }, fallback);
    } else {
        fallback();
    }
    return url;
}

function iris_wroom_nt_land_from_url() {
    var nid = new URLSearchParams(window.location.search).get('note');
    if (!/^\d+$/.test(nid || '')) return false;
    iris_wroom_show_pane('notes');
    iris_wroom_nt_open_room(parseInt(nid, 10));
    return true;
}

/* /note <text>: the first line (120 chars) is the title, the whole text the
   body. The command status names the note and links to it. */
function iris_wroom_nt_create_from_command(text) {
    var first = (String(text || '').split(/\r?\n/)[0] || '').trim();
    var title = first.slice(0, 120) || 'New note';
    return iris_wroom_api('POST', '/notes/room', {title: title, content: text})
        .then(function (res) {
            if (!res.ok) {
                iris_wroom_cmd_status((res.j && res.j.message) || 'Note failed');
                return res;
            }
            document.getElementById('iris-wr-msg-input').value = '';
            iris_wroom_load_notes();
            document.getElementById('iris-wr-cmd-status').innerHTML =
                'Note "' + iris_wroom_esc(title) + '" created \u2014 ' +
                '<a href="#" data-open-note="' + res.j.id + '">open it</a>';
            return res;
        });
}

function iris_wroom_nt_folder_menu(folderId) {
    if (!iris_wroom_nt_can_edit()) return null;
    return [
        {key: 'add-note', label: 'Add note', action: function () { iris_wroom_nt_add_note(folderId); }},
        {divider: true},
        {key: 'rename', label: 'Rename', action: function () { iris_wroom_nt_rename_folder(folderId); }},
        {divider: true},
        {key: 'delete', label: 'Delete', danger: true, action: function () { iris_wroom_nt_delete_folder(folderId); }}
    ];
}

function iris_wroom_nt_note_menu(noteId) {
    var canEdit = iris_wroom_nt_can_edit();
    var row = (IRIS_WROOM_NT.data.room_notes || []).find(function (n) {
        return n.id === noteId;
    }) || {};
    var items = [
        {key: 'open', label: 'Open', action: function () { iris_wroom_nt_open_room(noteId); }}
    ];
    if (canEdit) {
        items.push({key: 'rename', label: 'Rename', action: function () { iris_wroom_nt_rename_note(noteId); }});
        var targets = [{key: 'move-root', label: 'Root', disabled: !row.folder_id,
                        action: function () { iris_wroom_nt_move_note(noteId, null); }}];
        (IRIS_WROOM_NT.data.folders || []).forEach(function (f) {
            targets.push({key: 'move-' + f.id, label: f.name, disabled: row.folder_id === f.id,
                          action: function () { iris_wroom_nt_move_note(noteId, f.id); }});
        });
        items.push({key: 'move', label: 'Move to\u2026', submenu: targets});
    }
    items.push({key: 'copy-link', label: 'Copy link', action: function () { iris_wroom_nt_copy_link(noteId); }});
    if (canEdit) {
        items.push({divider: true});
        items.push({key: 'delete', label: 'Delete', danger: true, action: function () { iris_wroom_nt_delete_note(noteId); }});
    }
    return items;
}

function iris_wroom_nt_root_menu() {
    if (!iris_wroom_nt_can_edit()) return null;
    return [
        {key: 'add-note', label: 'Add note', action: function () { iris_wroom_nt_add_note(null); }},
        {key: 'add-folder', label: 'Add folder', action: function () { iris_wroom_nt_new_folder(); }}
    ];
}

/* Which rows a right-click landed on. Linked-case folder heads carry no
   data-folder-id and get no menu of their own; a linked-case note opens only
   (read-only content). */
function iris_wroom_nt_ctx_target(el) {
    var fh = el.closest('.iris-wr-nt-folderhead[data-folder-id]');
    if (fh) return {folderId: parseInt(fh.getAttribute('data-folder-id'), 10)};
    var nr = el.closest('.iris-wr-nt-row[data-note-id]');
    if (nr) return {noteId: parseInt(nr.getAttribute('data-note-id'), 10)};
    var cr = el.closest('.iris-wr-nt-row[data-case-note-id]');
    if (cr) {
        return {caseId: parseInt(cr.getAttribute('data-case-id'), 10),
                caseNoteId: parseInt(cr.getAttribute('data-case-note-id'), 10)};
    }
    return {};
}

function iris_wroom_nt_ctx_items_for(target) {
    if (target.folderId) return iris_wroom_nt_folder_menu(target.folderId);
    if (target.noteId) return iris_wroom_nt_note_menu(target.noteId);
    if (target.caseNoteId) {
        return [{key: 'open', label: 'Open', action: function () {
            iris_wroom_nt_open_case(target.caseId, target.caseNoteId);
        }}];
    }
    return iris_wroom_nt_root_menu();
}

function iris_wroom_ctxmenu_close() {
    var m = document.getElementById('iris-wr-ctxmenu');
    if (m && m.parentNode) m.parentNode.removeChild(m);
}

/* One menu at a time, fixed at the pointer, nudged back on screen. A
   submenu replaces the list (with a Back row) rather than nesting. */
function iris_wroom_ctxmenu_open(x, y, items, back) {
    iris_wroom_ctxmenu_close();
    if (!items || !items.length) return null;
    var m = document.createElement('div');
    m.id = 'iris-wr-ctxmenu';
    m.className = 'dropdown-menu show iris-wr-ctxmenu';
    m.style.position = 'fixed';
    m.style.left = x + 'px';
    m.style.top = y + 'px';
    var divider = function () {
        var d = document.createElement('div');
        d.className = 'dropdown-divider';
        return d;
    };
    if (back) {
        var b = document.createElement('a');
        b.href = '#';
        b.className = 'dropdown-item iris-wr-ctx-back';
        b.setAttribute('data-ctx', 'back');
        b.textContent = '\u2039 Back';
        b.addEventListener('click', function (e) {
            e.preventDefault(); e.stopPropagation();
            iris_wroom_ctxmenu_open(x, y, back);
        });
        m.appendChild(b);
        m.appendChild(divider());
    }
    items.forEach(function (it) {
        if (it.divider) { m.appendChild(divider()); return; }
        var a = document.createElement('a');
        a.href = '#';
        a.className = 'dropdown-item' + (it.danger ? ' text-danger' : '')
            + (it.disabled ? ' disabled' : '');
        a.setAttribute('data-ctx', it.key || '');
        a.textContent = it.label;
        a.addEventListener('click', function (e) {
            e.preventDefault(); e.stopPropagation();
            if (it.disabled) return;
            if (it.submenu) { iris_wroom_ctxmenu_open(x, y, it.submenu, items); return; }
            iris_wroom_ctxmenu_close();
            it.action();
        });
        m.appendChild(a);
    });
    document.body.appendChild(m);
    if (m.getBoundingClientRect && window.innerWidth) {
        var r = m.getBoundingClientRect();
        if (r.right > window.innerWidth) m.style.left = Math.max(4, window.innerWidth - r.width - 4) + 'px';
        if (r.bottom > window.innerHeight) m.style.top = Math.max(4, window.innerHeight - r.height - 4) + 'px';
    }
    return m;
}

function iris_wroom_nt_status(text) {
    document.getElementById('iris-wr-nt-status').textContent = text || '';
}

function iris_wroom_nt_show_doc(doc, readOnly) {
    IRIS_WROOM_NT.doc = doc;
    document.getElementById('iris-wr-nt-placeholder').style.display = 'none';
    document.getElementById('iris-wr-nt-doc').style.display = '';
    var title = document.getElementById('iris-wr-nt-title');
    title.value = doc.title || '';
    title.readOnly = readOnly;
    document.getElementById('iris-wr-nt-ro').style.display =
        readOnly ? '' : 'none';
    document.getElementById('iris-wr-nt-del').style.display =
        (!readOnly && iris_wroom_nt_can_edit()) ? '' : 'none';
    /* The PDF export is offered on ICS notes only (the server names the
       form from the title); a case note or a plain room note has none. */
    var pdfBtn = document.getElementById('iris-wr-nt-icspdf');
    if (pdfBtn) {
        pdfBtn.style.display = (doc.ics_form && IRIS_WROOM_NT.sel
            && IRIS_WROOM_NT.sel.type === 'room') ? '' : 'none';
        pdfBtn.title = doc.ics_form
            ? 'Download ICS ' + doc.ics_form + ' as the filled FEMA PDF'
            : '';
    }
    /* The ICS (i) help icons follow the PDF button: ICS room notes only. */
    ['iris-wr-nt-icshelp', 'iris-wr-nt-icspdfhelp'].forEach(function (id) {
        var h = document.getElementById(id);
        if (h) {
            h.style.display = (doc.ics_form && IRIS_WROOM_NT.sel
                && IRIS_WROOM_NT.sel.type === 'room') ? '' : 'none';
        }
    });
    document.getElementById('iris-wr-nt-meta').textContent = doc.meta || '';
    var view = document.getElementById('iris-wr-nt-view');
    view.innerHTML = doc.content_html
        || '<div class="iris-wr-nt-hintline">' +
           (readOnly ? '(empty note)' : 'Double-click to edit...') + '</div>';
    view.style.display = '';
    document.getElementById('iris-wr-nt-edit').style.display = 'none';
    iris_wroom_nt_status('');
    iris_wroom_fit_doc();
}

function iris_wroom_nt_open_room(id) {
    iris_wroom_nt_flush_save();
    return iris_wroom_api('GET', '/notes/room/' + id).then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM_NT.sel = {type: 'room', id: id};
        res.j.meta = 'Room note · updated ' + iris_wroom_rel(res.j.updated_at)
            + (res.j.updated_by_name ? ' by ' + res.j.updated_by_name : '');
        iris_wroom_nt_show_doc(res.j, !iris_wroom_nt_can_edit());
        iris_wroom_nt_render_rail();
    });
}

function iris_wroom_nt_open_case(caseId, noteId) {
    iris_wroom_nt_flush_save();
    iris_wroom_api('GET', '/notes/case/' + caseId + '/' + noteId)
        .then(function (res) {
            if (!res.ok) return;
            IRIS_WROOM_NT.sel = {type: 'case', case_id: caseId,
                                 note_id: noteId};
            res.j.meta = 'Case note from #' + caseId + ' · updated ' +
                iris_wroom_rel(res.j.updated_at);
            iris_wroom_nt_show_doc(res.j, true);
            iris_wroom_nt_render_rail();
        });
}

/* ICS forms — PDF export. The server fills the official FEMA form from the
   note and reports in headers what a file body cannot carry: rows that did
   not fit, AI-drafted fields nobody has reviewed, sections no block accepts.
   The status line says all three — a partial or unreviewed export must not
   look complete. Unsaved editor text is flushed first so the PDF is what
   the analyst sees. */
function iris_wroom_nt_ics_pdf() {
    var s = IRIS_WROOM_NT;
    if (!s.sel || s.sel.type !== 'room' || !s.doc || !s.doc.ics_form) return;
    iris_wroom_nt_flush_save();
    var noteId = s.sel.id;
    var form = s.doc.ics_form;
    iris_wroom_nt_status('Filling ICS ' + form + '…');
    fetch('/api/v2/war-rooms/' + IRIS_WROOM._rid + '/notes/room/' + noteId + '/ics-pdf',
          {headers: {'Accept': 'application/pdf'}})
        .then(function (r) {
            if (!r.ok) {
                return r.json().then(function (j) {
                    iris_wroom_nt_status('PDF refused: ' + ((j && j.message) || r.status));
                }, function () { iris_wroom_nt_status('PDF failed: HTTP ' + r.status); });
            }
            var overflow = {};
            var unmapped = [];
            try { overflow = JSON.parse(r.headers.get('X-IRIS-ICS-Overflow') || '{}'); } catch (e) { overflow = {}; }
            try { unmapped = JSON.parse(r.headers.get('X-IRIS-ICS-Unmapped') || '[]'); } catch (e) { unmapped = []; }
            var unreviewed = parseInt(r.headers.get('X-IRIS-ICS-Unreviewed') || '0', 10) || 0;
            return r.blob().then(function (blob) {
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = url;
                a.download = 'ICS-' + form + '-WR' + IRIS_WROOM._rid + '.pdf';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
                var notes = [];
                var over = Object.keys(overflow);
                if (over.length) {
                    notes.push(over.map(function (k) {
                        return overflow[k] + ' row(s) of block ' + k + ' did not fit';
                    }).join('; '));
                }
                if (unreviewed) {
                    notes.push(unreviewed + ' AI-drafted field(s) still unreviewed');
                }
                if (unmapped.length) {
                    notes.push('not on the form: ' + unmapped.join(', '));
                }
                iris_wroom_nt_status('ICS ' + form + ' PDF downloaded' +
                    (notes.length ? ' — ' + notes.join(' · ') : ''));
            });
        })
        .catch(function () { iris_wroom_nt_status('PDF failed'); });
}

/* ICS forms — AI pass. The server fills ONLY fields still at their seeded
   dash and marks every fill; the pass runs as an AI job (202 + poll). It is
   queued automatically after a seed (the attach/seed responses carry the
   task id) and on demand from the rail button. */

function iris_wroom_ics_ai_kick(res) {
    var tid = res && res.ok && res.j && (res.j.ics_ai_task_id || res.j.ai_task_id);
    if (tid) { iris_wroom_nt_ai_poll(tid, 0); }
}

function iris_wroom_nt_ai_poll(taskId, tries) {
    if (tries > 240) { iris_wroom_nt_status('AI pass timed out.'); return; }
    fetch('/api/v2/ai/jobs/' + taskId, {headers: {'Accept': 'application/json'}})
        .then(function (r) { return r.json(); })
        .then(function (job) {
            if (job.state === 'done') {
                iris_wroom_nt_ai_done(job.result || {});
            } else if (job.state === 'error' || job.state === 'cancelled') {
                iris_wroom_nt_status('AI pass failed: ' + (job.error || job.state));
            } else {
                iris_wroom_nt_status('AI pass running… (' + job.state + ')');
                setTimeout(function () { iris_wroom_nt_ai_poll(taskId, tries + 1); }, 2500);
            }
        });
}

function iris_wroom_nt_ai_done(result) {
    var filled = result.filled || {};
    var titles = Object.keys(filled).filter(function (t) { return filled[t].length; });
    iris_wroom_load_notes();
    if (!titles.length) {
        /* Nothing filled is a claim about the FORMS (every field already has
           content), not about the model — say which. */
        iris_wroom_nt_status('AI pass: nothing to fill — every field already has content.');
        return;
    }
    var msg = 'AI filled ' + titles.map(function (t) {
        return t.split(' - ')[0] + ' (' + filled[t].join(', ') + ')';
    }).join('; ') + ' — review the marked fields.';
    /* Re-open the current note when it is one of the filled forms and the
       editor is CLOSED. An open editor holds the analyst's text; replacing
       it under them would lose their edits, and their next autosave would
       overwrite the fill anyway — so the view refreshes on their next open. */
    var s = IRIS_WROOM_NT;
    var ed = document.getElementById('iris-wr-nt-edit');
    var ids = titles.map(function (t) { return (result.note_ids || {})[t]; });
    if (s.sel && s.sel.type === 'room' && ed.style.display === 'none'
            && ids.indexOf(s.sel.id) !== -1) {
        iris_wroom_nt_open_room(s.sel.id).then(function () { iris_wroom_nt_status(msg); });
    } else {
        iris_wroom_nt_status(msg);
    }
}

/* Debounced autosave for the markdown editor. flush() saves immediately —
   called before switching notes or leaving edit mode. */
function iris_wroom_nt_queue_save() {
    var s = IRIS_WROOM_NT;
    s.dirty = true;
    iris_wroom_nt_status('Saving...');
    if (s.saveTimer) clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(iris_wroom_nt_flush_save, 800);
}

function iris_wroom_nt_flush_save() {
    var s = IRIS_WROOM_NT;
    if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; }
    if (!s.dirty || !s.sel || s.sel.type !== 'room') return;
    s.dirty = false;
    var body = {content: document.getElementById('iris-wr-nt-edit').value};
    var savedId = s.sel.id;
    iris_wroom_api('PUT', '/notes/room/' + savedId, body)
        .then(function (res) {
            if (!res.ok) { iris_wroom_nt_status('Save failed'); return; }
            if (s.doc) s.doc.content_html = res.j.content_html;
            iris_wroom_nt_status('Changes saved');
            /* If the editor is closed and this note is still open, repaint
               the rendered view with the fresh server-side markdown. */
            var ed = document.getElementById('iris-wr-nt-edit');
            if (ed.style.display === 'none' && s.sel
                    && s.sel.type === 'room' && s.sel.id === savedId) {
                document.getElementById('iris-wr-nt-view').innerHTML =
                    res.j.content_html
                    || '<div class="iris-wr-nt-hintline">Double-click to edit...</div>';
            }
        });
}

/* ---------------------------------------------------- document body fit */

/* The Notes and SitReps document bodies (rendered view, markdown editor,
   editor preview) reach the bottom of the window and scroll inside. Height
   is MEASURED, not guessed: everything between the body's bottom edge and
   the card's outer bottom (padding, margin) is one overhang that does not
   change with the body's height, so this cannot oscillate; the top is
   taken in DOCUMENT coordinates so a scrolled page yields the same answer
   as an unscrolled one. Hidden bodies (the other pane, the other mode) are
   skipped — a hidden element measures 0 at the top of the viewport, not
   where it will land. The height is written as the --iris-wr-doc-h custom
   property, consumed by an id-scoped !important rule in the template (no
   stylesheet in the tree overrides an inline height on these textareas -
   measured in slice 3.6b; an earlier note blamed an atlantis rule that does
   not exist). rows="16" / min-height are the no-JS fallback. */
var IRIS_WROOM_DOC_GAP = 16;
var IRIS_WROOM_DOC_MIN = 300;
var IRIS_WROOM_DOC_BODIES = [
    ['iris-wr-nt-view', 'iris-wr-nt-card'],
    ['iris-wr-nt-edit', 'iris-wr-nt-card'],
    ['iris-wr-sr-content', 'iris-wr-sr-card'],
    ['iris-wr-sr-preview', 'iris-wr-sr-card'],
    ['iris-wr-sr-view', 'iris-wr-sr-card']
];

function iris_wroom_fit_doc() {
    IRIS_WROOM_DOC_BODIES.forEach(function (pair) {
        var el = document.getElementById(pair[0]);
        var card = document.getElementById(pair[1]);
        if (!el || !card || el.offsetParent === null) return;
        var r = el.getBoundingClientRect();
        var c = card.getBoundingClientRect();
        var overhang = Math.max(0, c.bottom - r.bottom);
        var top = r.top + (window.pageYOffset || 0);
        var h = Math.max(IRIS_WROOM_DOC_MIN, Math.round(
            window.innerHeight - top - overhang - IRIS_WROOM_DOC_GAP));
        var px = h + 'px';
        /* write-only-on-change: this runs from a ResizeObserver on the
           card, and an unchanged write still invalidates layout. */
        if (el.style.getPropertyValue('--iris-wr-doc-h') !== px) {
            el.style.setProperty('--iris-wr-doc-h', px);
        }
    });
}
window.irisWroomFitDoc = iris_wroom_fit_doc;

/* --------------------------------------------------------------- sitreps */

/* v3 two-pane SitReps: rail + inline editor (markdown toolbar + preview),
   title-only draft modal, publish confirm, MD/HTML/print-PDF exports. */

var IRIS_WROOM_SR = {list: [], cur: null, mode: 'read', previewOn: false};

var IRIS_WROOM_SR_SKELETON =
    '## Situation\n\n## Actions taken\n\n## Next steps\n';

function iris_wroom_load_sitreps() {
    iris_wroom_api('GET', '/sitreps').then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM_SR.list = res.j.sitreps || [];
        iris_wroom_sr_render_rail();
    });
}

function iris_wroom_sr_render_rail() {
    var rows = IRIS_WROOM_SR.list;
    document.getElementById('iris-wr-sitrep-count').textContent =
        rows.length ? '(' + rows.length + ')' : '';
    var box = document.getElementById('iris-wr-sitrep-list');
    document.getElementById('iris-wr-sitrep-empty').style.display =
        rows.length ? 'none' : '';
    box.innerHTML = rows.map(function (s) {
        var active = IRIS_WROOM_SR.cur && IRIS_WROOM_SR.cur.id === s.id;
        return '<div class="iris-wr-sitrep-item' + (active ? ' active' : '') +
            (s.status === 'published' ? ' published' : '') +
            '" data-sitrep-id="' + s.id + '">' +
            '<div>' + iris_wroom_esc(s.title) + '</div>' +
            '<div class="iris-wr-sitrep-sub">v' + (s.version || 1) + ' · ' +
            (s.status === 'published' ? 'Published' : 'Draft') + ' · ' +
            iris_wroom_rel(s.updated_at || s.created_at) + '</div></div>';
    }).join('');
}

function iris_wroom_sr_meta(s) {
    var d = s.status === 'published'
        ? s.published_at : (s.updated_at || s.created_at);
    return 'v' + (s.version || 1) + ' · ' +
        (s.status === 'published' ? 'Published' : 'Draft') +
        (d ? ' · ' + new Date(d).toLocaleString() : '');
}

function iris_wroom_sr_show(s, mode) {
    IRIS_WROOM_SR.cur = s;
    IRIS_WROOM_SR.mode = mode;
    IRIS_WROOM_SR.previewOn = false;
    document.getElementById('iris-wr-sr-placeholder').style.display = 'none';
    document.getElementById('iris-wr-sr-doc').style.display = '';
    var canEdit = iris_wroom_can('responder') && iris_wroom_active();
    var lead = iris_wroom_can('lead') && iris_wroom_active();
    var edit = mode === 'edit' && canEdit;
    var title = document.getElementById('iris-wr-sr-title');
    title.value = s.title || '';
    title.readOnly = !edit;
    document.getElementById('iris-wr-sr-meta').textContent =
        iris_wroom_sr_meta(s);
    document.getElementById('iris-wr-sr-status').textContent = '';
    document.getElementById('iris-wr-sr-editbox').style.display =
        edit ? '' : 'none';
    var view = document.getElementById('iris-wr-sr-view');
    view.style.display = edit ? 'none' : '';
    if (edit) {
        document.getElementById('iris-wr-sr-content').value = s.content || '';
        document.getElementById('iris-wr-sr-content').style.display = '';
        document.getElementById('iris-wr-sr-preview').style.display = 'none';
        document.getElementById('iris-wr-sr-preview-toggle').innerHTML =
            '&#128065; Preview';
    } else {
        view.innerHTML = s.content_html
            || '<div class="iris-wr-nt-hintline">(empty)</div>';
    }
    document.getElementById('iris-wr-sr-cancel').style.display =
        edit ? '' : 'none';
    document.getElementById('iris-wr-sr-save').style.display =
        edit ? '' : 'none';
    document.getElementById('iris-wr-sr-publishbtn').style.display =
        (edit && lead && s.status === 'draft') ? '' : 'none';
    document.getElementById('iris-wr-sr-editbtn').style.display =
        (!edit && canEdit) ? '' : 'none';
    /* v3 parity (maintainer decision): published SitReps ARE deletable —
       lead only, same as drafts. */
    document.getElementById('iris-wr-sr-del').style.display =
        lead ? '' : 'none';
    iris_wroom_sr_render_rail();
    iris_wroom_fit_doc();
}

function iris_wroom_open_sitrep(id, forceMode) {
    iris_wroom_api('GET', '/sitreps/' + id).then(function (res) {
        if (!res.ok) return;
        var canEdit = iris_wroom_can('responder') && iris_wroom_active();
        var mode = forceMode
            || (res.j.status === 'draft' && canEdit ? 'edit' : 'read');
        iris_wroom_sr_show(res.j, mode);
    });
}

function iris_wroom_sr_save(cb) {
    var s = IRIS_WROOM_SR.cur;
    if (!s) return;
    iris_wroom_api('PUT', '/sitreps/' + s.id, {
        title: document.getElementById('iris-wr-sr-title').value,
        content: document.getElementById('iris-wr-sr-content').value
    }).then(function (res) {
        if (!res.ok) {
            document.getElementById('iris-wr-sr-status').textContent =
                res.j.message || 'Save failed';
            return;
        }
        IRIS_WROOM_SR.cur = res.j;
        document.getElementById('iris-wr-sr-meta').textContent =
            iris_wroom_sr_meta(res.j);
        document.getElementById('iris-wr-sr-status').textContent = 'Saved';
        iris_wroom_load_sitreps();
        if (cb) cb(res.j);
    });
}

/* Markdown toolbar: wrap the selection or prefix the line. */
function iris_wroom_sr_md(action) {
    var ta = document.getElementById('iris-wr-sr-content');
    var start = ta.selectionStart, end = ta.selectionEnd;
    var sel = ta.value.slice(start, end);
    var before = ta.value.slice(0, start), after = ta.value.slice(end);
    var ins = null, cursor;
    function wrap(mark, ph) {
        var body = sel || ph;
        ins = mark + body + mark;
        cursor = start + ins.length;
    }
    function linePrefix(p, ph) {
        var body = sel || ph;
        ins = (before && before.slice(-1) !== '\n' ? '\n' : '') + p + body;
        cursor = start + ins.length;
    }
    switch (action) {
    case 'bold': wrap('**', 'bold'); break;
    case 'italic': wrap('*', 'italic'); break;
    case 'strike': wrap('~~', 'strikethrough'); break;
    case 'h1': linePrefix('# ', 'Heading'); break;
    case 'h2': linePrefix('## ', 'Heading'); break;
    case 'h3': linePrefix('### ', 'Heading'); break;
    case 'ul': linePrefix('- ', 'item'); break;
    case 'ol': linePrefix('1. ', 'item'); break;
    case 'quote': linePrefix('> ', 'quote'); break;
    case 'code': wrap('`', 'code'); break;
    case 'link':
        ins = '[' + (sel || 'text') + '](https://)';
        cursor = start + ins.length - 1;
        break;
    case 'table':
        ins = '\n| Col A | Col B |\n| --- | --- |\n|  |  |\n';
        cursor = start + ins.length;
        break;
    default: return;
    }
    ta.value = before + ins + after;
    ta.focus();
    ta.setSelectionRange(cursor, cursor);
}

function iris_wroom_sr_toggle_preview() {
    var s = IRIS_WROOM_SR;
    var ta = document.getElementById('iris-wr-sr-content');
    var pv = document.getElementById('iris-wr-sr-preview');
    var btn = document.getElementById('iris-wr-sr-preview-toggle');
    if (s.previewOn) {
        s.previewOn = false;
        pv.style.display = 'none';
        ta.style.display = '';
        btn.innerHTML = '&#128065; Preview';
        iris_wroom_fit_doc();
        return;
    }
    iris_wroom_api('POST', '/sitreps/preview', {content: ta.value})
        .then(function (res) {
            if (!res.ok) return;
            s.previewOn = true;
            pv.innerHTML = res.j.content_html
                || '<div class="iris-wr-nt-hintline">(empty)</div>';
            pv.style.display = '';
            ta.style.display = 'none';
            btn.innerHTML = '&#10003; Done';
            iris_wroom_fit_doc();
        });
}

function iris_wroom_sr_download(name, mime, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], {type: mime}));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function iris_wroom_sr_export(fmt) {
    var s = IRIS_WROOM_SR.cur;
    if (!s) return;
    var fname = (s.title || 'sitrep').replace(/[^\w\- ]+/g, '').trim()
        .replace(/\s+/g, '-') || 'sitrep';
    if (fmt === 'md') {
        iris_wroom_sr_download(fname + '.md', 'text/markdown',
            '# ' + (s.title || '') + '\n\n' + (s.content || ''));
        return;
    }
    /* HTML + PDF export the last SAVED content (content_html is
       server-rendered safe markdown). */
    var doc = '<!doctype html><html><head><meta charset="utf-8"><title>' +
        iris_wroom_esc(s.title || 'SitRep') + '</title>' +
        '<style>body{font-family:system-ui,sans-serif;max-width:800px;' +
        'margin:40px auto;color:#111;line-height:1.5;}' +
        'table{border-collapse:collapse}td,th{border:1px solid #999;' +
        'padding:4px 8px}</style></head><body><h1>' +
        iris_wroom_esc(s.title || '') + '</h1>' + (s.content_html || '') +
        '</body></html>';
    if (fmt === 'html') {
        iris_wroom_sr_download(fname + '.html', 'text/html', doc);
        return;
    }
    var w = window.open('', '_blank');
    if (!w) return;
    w.document.write(doc);
    w.document.close();
    w.focus();
    setTimeout(function () { w.print(); }, 250);
}

/* ---------------------------------------------------------- correlation */

/* The room's own TLP badge was retired with the shared-IOC card
 * unification: cards render through window.iris_corr_ioc_card
 * (includes/corr_ioc_shared.html), which carries the platform badge. */

function iris_wroom_corr_status(txt) {
    document.getElementById('iris-wr-corr-status').textContent = txt || '';
}

function iris_wroom_load_correlation() {
    iris_wroom_api('GET', '/correlation').then(function (res) {
        if (!res.ok) return;
        IRIS_WROOM._corr = res.j;
        var pairs = res.j.pairs || [];
        var stats = res.j.stats || {};
        var caseMeta = res.j.case_meta || {};
        var list = document.getElementById('iris-wr-corr-cards');
        var empty = document.getElementById('iris-wr-corr-empty');
        var note = document.getElementById('iris-wr-corr-note');
        note.textContent = stats.inaccessible_cases
            ? (stats.inaccessible_cases + ' linked case(s) are outside your ' +
               'access — indicators from them are not shown.')
            : '';
        list.innerHTML = '';
        if (!pairs.length) {
            /* An empty list must say WHY (none-vs-broken rule). */
            empty.textContent = stats.linked_cases < 2
                ? 'Correlation needs at least two attached cases.'
                : 'No IOC is shared by two or more of the attached cases' +
                  (stats.inaccessible_cases ? ' that you can access.' : '.');
            empty.style.display = '';
        } else {
            empty.style.display = 'none';
        }
        pairs.forEach(function (p) {
            /* The SHARED card builder (includes/corr_ioc_shared.html) — the
             * same card the /correlation workspace renders, so the two
             * surfaces are identical by construction. The card carries the
             * iris-corr-ioc-row class + data-ioc-* attributes, which is what
             * opts it into this page's cross-case drawer (delegated listener
             * in the drawer include). Case-chip clicks still navigate — the
             * listener ignores clicks inside anchors. */
            if (window.iris_corr_ioc_card) {
                list.appendChild(window.iris_corr_ioc_card(p, caseMeta,
                    {caseLinkBase: '/case?cid='}));
            } else {
                /* Fail loud, not blank: a missing include must not render as
                 * "no shared IOCs". */
                var d = document.createElement('div');
                d.className = 'text-muted';
                d.textContent = p.ioc_value + ' (' + (p.ioc_type_name || '') +
                    ') — shared card renderer not loaded';
                list.appendChild(d);
            }
        });
        document.getElementById('iris-wr-corr-tag').style.display =
            (pairs.length && iris_wroom_can('responder') && iris_wroom_active())
                ? '' : 'none';
        document.getElementById('iris-wr-corr-stix').href =
            '/api/v2/war-rooms/' + IRIS_WROOM._rid + '/stix';
        document.getElementById('iris-wr-corr-misp').style.display =
            (pairs.length && iris_wroom_can('lead') && iris_wroom_active())
                ? '' : 'none';
    });
}

function iris_wroom_apply_campaign_tag() {
    var corr = IRIS_WROOM._corr || {};
    var pairs = corr.pairs || [];
    var tag = corr.campaign_tag || ('campaign:war-room-' + IRIS_WROOM._rid);
    var caseIds = {};
    pairs.forEach(function (p) {
        p.case_ids.forEach(function (cid) { caseIds[cid] = true; });
    });
    iris_wroom_corr_status('Applying tag…');
    /* Reuse of the EXISTING correlation endpoint — the engine and its API
     * stay verbatim; the room just feeds it room-scoped data. */
    fetch('/api/v2/correlation/apply-campaign-tag', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            case_ids: Object.keys(caseIds).map(Number),
            tag: tag,
            shared_ioc_pairs: pairs.map(function (p) {
                return {ioc_value: p.ioc_value, ioc_type_id: p.ioc_type_id};
            }),
            csrf_token: iris_wroom_csrf()
        })
    }).then(function (r) {
        return r.json().then(function (j) { return {ok: r.ok, j: j}; });
    }).then(function (res) {
        iris_wroom_corr_status(res.ok
            ? ('Tagged ' + (res.j.applied || []).length + ' case(s), ' +
               (res.j.iocs_tagged || 0) + ' IOC row(s) with ' + tag)
            : ('Tagging failed: ' + (res.j.message || '')));
    });
}

/* What an outbound copy held back on TLP and the names its redaction may have
 * missed, as a suffix of the pane's status line (iris-ng 2.44.2: the push's
 * reply carried the names and the STIX download's headers carry both; the
 * pane showed the withheld count of a push only). */
function iris_wroom_outbound_note(withheld, names) {
    var s = '';
    if (withheld > 0) {
        s += ' (' + withheld + ' withheld on TLP)';
    }
    names = (names || []).filter(function (n) { return typeof n === 'string' && n; });
    if (names.length) {
        s += ' — check before sharing, these names may not be redacted: ' +
            names.slice(0, 20).join(', ') +
            (names.length > 20 ? ' and ' + (names.length - 20) + ' more' : '');
    }
    return s;
}

/* X-IRIS-Possible-Unredacted: a JSON list, percent-encoded; anything else
 * reads as no names. */
function iris_wroom_header_names(value) {
    if (!value) return [];
    try {
        var names = JSON.parse(decodeURIComponent(value));
        return Array.isArray(names) ? names : [];
    } catch (e) {
        return [];
    }
}

/* iris-ng (2.44.2): Export STIX fetches the bundle, then saves it - the link
 * opened the server's refusal (no case attached, nothing shareable) as a JSON
 * page, and the headers saying what was withheld or may not be redacted
 * reached nobody. */
function iris_wroom_stix_export(e) {
    if (e) e.preventDefault();
    iris_wroom_corr_status('Exporting STIX…');
    fetch('/api/v2/war-rooms/' + IRIS_WROOM._rid + '/stix',
          {credentials: 'same-origin', headers: {'Accept': 'application/json'}})
        .then(function (r) {
            if (!r.ok) {
                return r.json().catch(function () { return {}; }).then(function (j) {
                    iris_wroom_corr_status('STIX export failed: ' +
                        ((j && j.message) || ('status ' + r.status)));
                });
            }
            return r.blob().then(function (blob) {
                var a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'iris-ng-war-room-' + IRIS_WROOM._rid + '-stix21.json';
                document.body.appendChild(a);
                a.click();
                setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
                iris_wroom_corr_status('STIX bundle saved' + iris_wroom_outbound_note(
                    parseInt(r.headers.get('X-IRIS-TLP-Withheld') || '0', 10) || 0,
                    iris_wroom_header_names(r.headers.get('X-IRIS-Possible-Unredacted'))));
            });
        }).catch(function () {
            iris_wroom_corr_status('STIX export failed (no answer from the server)');
        });
}

function iris_wroom_misp_push(force) {
    iris_wroom_corr_status('Publishing to MISP…');
    iris_wroom_api('POST', '/misp-push', force ? {force: true} : {})
        .then(function (res) {
            if (res.ok) {
                var note = iris_wroom_outbound_note(
                    parseInt(res.j.tlp_withheld_count, 10) || 0,
                    res.j.possible_unredacted_names);
                iris_wroom_corr_status('Published as MISP event #' +
                    res.j.misp_event_id + note);
            } else if (res.status === 409) {
                var d = res.j.data || {};
                if (window.confirm((res.j.message ||
                        'Already published.') + '\n\nPublish again?')) {
                    iris_wroom_misp_push(true);
                } else {
                    iris_wroom_corr_status('Already published as MISP event #' +
                        d.misp_event_id);
                }
            } else {
                iris_wroom_corr_status('MISP push failed: ' +
                    (res.j.message || res.status));
            }
        });
}

/* --------------------------------------------------------- AI SitRep draft */

function iris_wroom_ai_status(txt) {
    document.getElementById('iris-wr-sitrep-ai-status').textContent = txt || '';
}

function iris_wroom_open_draft(draft) {
    /* AI output becomes a real DRAFT row the analyst reviews, edits, and
     * (as lead) publishes — AI never publishes. */
    iris_wroom_api('POST', '/sitreps', {
        title: draft.title || 'AI draft',
        content: draft.content || ''
    }).then(function (res) {
        if (!res.ok) {
            iris_wroom_ai_status(res.j.message || 'Draft save failed');
            return;
        }
        iris_wroom_show_pane('sitreps');
        iris_wroom_load_sitreps();
        iris_wroom_sr_show(res.j, 'edit');
        /* Delta metadata (server-computed): which SitRep this is the
           delta against and how many draft lines repeat it verbatim —
           the reviewer is told when the model ignored the delta rule. */
        var delta = draft.delta_since
            ? ' · delta since v' + (draft.delta_since.version || 1)
            : ' · first SitRep (full picture)';
        var rep = draft.repeated_lines
            ? ' · ' + draft.repeated_lines + ' line(s) repeat the previous SitRep'
            : '';
        iris_wroom_ai_status('AI draft · ' + (draft.model || '') +
            (draft.cached ? ' · cached' : '') + delta + rep);
    });
}

function iris_wroom_poll_draft(taskId, tries) {
    if (tries > 240) { iris_wroom_ai_status('AI draft timed out.'); return; }
    fetch('/api/v2/ai/jobs/' + taskId, {headers: {'Accept': 'application/json'}})
        .then(function (r) { return r.json(); })
        .then(function (job) {
            if (job.state === 'done' && job.result) {
                iris_wroom_ai_status('');
                iris_wroom_open_draft(job.result);
            } else if (job.state === 'error' || job.state === 'cancelled') {
                iris_wroom_ai_status('AI draft failed: ' +
                    (job.error || job.state));
            } else {
                iris_wroom_ai_status('AI drafting… (' + job.state + ')');
                setTimeout(function () {
                    iris_wroom_poll_draft(taskId, tries + 1);
                }, 2500);
            }
        });
}

/* ------------------------------------------------------------------ boot */

function iris_wroom_show_pane(name) {
    document.querySelectorAll('.iris-wr-pane').forEach(function (p) {
        p.classList.remove('active');
    });
    document.querySelectorAll('.iris-wr-tab').forEach(function (t) {
        t.classList.toggle('active', t.getAttribute('data-pane') === name);
    });
    var pane = document.getElementById('iris-wr-pane-' + name);
    if (pane) pane.classList.add('active');
    /* The pane just became visible — its document body measures now. */
    iris_wroom_fit_doc();
    /* The stream renders while hidden (the 5 s poll) and a hidden box cannot
       scroll: showing it lands on the newest message (a room opens on its Board). */
    if (name === 'stream' && window.IrisRoomStream) window.IrisRoomStream.shown();
    /* The Board refreshes when shown again after a minute away. */
    if (name === 'board' && IRIS_WROOM._loadedTabs.board && window.IrisRoomBoard) window.IrisRoomBoard.boardShown();
    /* Lazy-load the read-only aggregation tabs on first open. */
    if (!IRIS_WROOM._loadedTabs[name]) {
        IRIS_WROOM._loadedTabs[name] = true;
        if (name === 'timelines') iris_wroom_load_timelines();
        if (name === 'tasks') iris_wroom_load_tasks();
        if (name === 'notes') iris_wroom_load_notes();
        if (name === 'teams') iris_wroom_load_teams();
        if (name === 'summary') iris_wroom_os_load();
        if (name === 'board') iris_wroom_mount_board();
        if (name === 'decisions') iris_wroom_mount_decisions();
        if (name === 'scope') iris_wroom_mount_scope();
    }
}

/* Board + Decisions tabs (iris-ng 2026-11-07), drawn by war_room_board.js. Guests
   read both; the server refuses them every change. */
function iris_wroom_board_ctx() {
    return {roomId: IRIS_WROOM._rid, guest: IRIS_WROOM._guest,
            active: iris_wroom_active(), openPane: iris_wroom_open_pane};
}
function iris_wroom_mount_board() {
    var host = document.getElementById('iris-wr-board');
    if (host && window.IrisRoomBoard) window.IrisRoomBoard.mountBoard(host, iris_wroom_board_ctx());
}
function iris_wroom_mount_decisions() {
    var host = document.getElementById('iris-wr-decisions');
    if (host && window.IrisRoomBoard) window.IrisRoomBoard.mountDecisions(host, iris_wroom_board_ctx());
}
/* Scope tab (iris-ng 2026-11-07; war_room_scope.js since 2026-11-08): every asset of the attached
   cases you can open. Members only - guests never get the tab (the template leaves it out, and
   war_room_scope.js with it; the API refuses them). */
function iris_wroom_mount_scope() {
    var host = document.getElementById('iris-wr-scope');
    if (host && window.IrisRoomBoard && !IRIS_WROOM._guest) window.IrisRoomBoard.mountScope(host, iris_wroom_board_ctx());
}
/* Open a pane (and a decision, a register filter or the Scope's filters) - the Board's links,
   the stream's decision lines, ?pane=<name>&d=<decision id> (a decision notification links
   there), ?pane=decisions&status=<chip>, ?pane=scope&compromised=1|flag=|kind=|vulnerable=|... */
function iris_wroom_open_pane(name, opts) {
    opts = opts || {};
    /* iris-ng 2026-11-08: the room's Vulnerabilities are a sub-tab of the Scope */
    if (name === 'vulnerabilities') {
        name = 'scope';
        opts = Object.assign({}, opts, {scope: {tab: 'vulnerabilities'}});
    }
    if (!document.getElementById('iris-wr-pane-' + name)) return false;
    if (window.IrisRoomBoard) {
        /* filters first: the tab mounts with them, or reloads with them */
        if (name === 'scope' && opts.scope) window.IrisRoomBoard.setScopeFilter(opts.scope);
        if (name === 'decisions' && opts.status && !opts.decisionId) window.IrisRoomBoard.filterDecisions(opts.status);
    }
    iris_wroom_show_pane(name);
    if (name === 'decisions' && opts.decisionId && window.IrisRoomBoard) {
        window.IrisRoomBoard.openDecision(opts.decisionId);
    }
    return true;
}
var IRIS_WROOM_SCOPE_KEYS = ['q', 'case_id', 'customer_id', 'compromised', 'flag', 'kind', 'vulnerable', 'vuln', 'sort', 'dir', 'page', 'tab'];
/* true when the address named a tab this page has (and it was opened) */
function iris_wroom_pane_from_url() {
    var q = new URLSearchParams(window.location.search);
    var pane = q.get('pane'), d = q.get('d'), status = q.get('status');
    if (!pane || !/^[a-z]+$/.test(pane)) return false;
    /* ?pane=stream&thread=<id>: a thread-reply notification opens the thread panel */
    var thread = q.get('thread');
    if (pane === 'stream' && /^\d+$/.test(thread || '') && window.IrisRoomStream) {
        window.IrisRoomStream.openThread(parseInt(thread, 10));
    }
    var scope = null;
    if (pane === 'scope') {
        scope = {};
        IRIS_WROOM_SCOPE_KEYS.forEach(function (k) { if (q.get(k)) scope[k] = q.get(k); });
    }
    return iris_wroom_open_pane(pane, {decisionId: /^\d+$/.test(d || '') ? parseInt(d, 10) : null,
                                       status: /^[a-z]+$/.test(status || '') ? status : null, scope: scope});
}

document.addEventListener('DOMContentLoaded', function () {
    /* rid is a room id — digits only, like _cid above (it is interpolated
       into request URLs and the STIX href). The input is server-rendered
       from an <int:> route so a mismatch means the page is already broken;
       fall back to '0', a room that cannot exist, so every API call 404s
       and the loader bails instead of silently showing another room. */
    var ridRaw = document.getElementById('iris-wr-room-id').value;
    /* String(parseInt(...)) DERIVES a fresh value — a bare test-ternary
       keeps the tainted string and taint tracking does not credit it. */
    IRIS_WROOM._rid = /^\d+$/.test(ridRaw || '')
        ? String(parseInt(ridRaw, 10)) : '0';
    /* iris-ng guests: the same page inside the portal layout. The server
       denies whatever a guest may not do (membership, room settings,
       correlation, exports, AI); this flag skips the loads a guest session
       cannot make (user list, correlation, the case picker) and turns the
       case deep links into text. */
    IRIS_WROOM._guest = !!document.getElementById('iris-wr-guest-mode');

    iris_wroom_render_cmdlist();
    iris_wroom_load_room().then(function (room) {
        if (!room) return;
        if (window.IrisRoomStream) {
            window.IrisRoomStream.mount({roomId: IRIS_WROOM._rid, guest: IRIS_WROOM._guest});
        }
        iris_wroom_load_sitreps();
        if (!IRIS_WROOM._guest) iris_wroom_load_correlation();
        iris_wroom_load_room_tasks();
        /* Teams used to load lazily on the Teams tab; the @-mention palette
         * needs the slugs at composer time, so load them at boot too. */
        iris_wroom_load_teams();
        IRIS_WROOM._pollTimer = setInterval(function () {
            if (window.IrisRoomStream) window.IrisRoomStream.poll();
        }, 5000);
        /* ?note=<id> (Copy link on the Notes rail) opens that note;
           ?pane=<name>[&d=<decision id>] opens a tab (notifications link there);
           otherwise the room opens on its Board (2026-11-07). */
        var landed = iris_wroom_nt_land_from_url();
        if (!iris_wroom_pane_from_url() && !landed) iris_wroom_show_pane('board');
    });

    document.getElementById('iris-wr-tabbar')
        .addEventListener('click', function (e) {
            var tab = e.target.closest('.iris-wr-tab');
            if (tab) iris_wroom_show_pane(tab.getAttribute('data-pane'));
        });
    /* a decision line in the stream opens it in the register */
    document.addEventListener('click', function (e) {
        var a = e.target.closest('.iris-wr-open-decision');
        if (!a) return;
        e.preventDefault();
        iris_wroom_open_pane('decisions',
            {decisionId: parseInt(a.getAttribute('data-decision-id'), 10)});
    });

    /* Document-body fit: the window is the floor (resize), and the card is
       what moves the body's top (a wrapping header row, a status line). The
       observer covers both cards; the explicit calls at every display toggle
       cover the case where a swap leaves the card the same height. */
    window.addEventListener('resize', iris_wroom_fit_doc);
    if (window.ResizeObserver) {
        var docRo = new window.ResizeObserver(function () { iris_wroom_fit_doc(); });
        ['iris-wr-nt-card', 'iris-wr-sr-card'].forEach(function (id) {
            var card = document.getElementById(id);
            if (card) docRo.observe(card);
        });
    }

    document.getElementById('iris-wr-cmd-toggle')
        .addEventListener('click', function () {
            document.getElementById('iris-wr-cmdlist')
                .classList.toggle('open');
        });
    /* Composer: Enter sends, Shift+Enter newline; '/' opens the palette. */
    document.getElementById('iris-wr-msg-send')
        .addEventListener('click', iris_wroom_send);
    document.getElementById('iris-wr-msg-input')
        .addEventListener('keydown', function (e) {
            /* An open @-palette owns Tab/Enter/arrows/Escape — Enter
             * completes the mention instead of sending. */
            iris_wroom_mention_bind(null, null);
            if (iris_wroom_mention_key(e)) return;
            if (iris_wroom_cmdpop_key(e)) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                iris_wroom_send();
            }
        });
    document.getElementById('iris-wr-msg-input')
        .addEventListener('input', function () {
            iris_wroom_mention_bind(null, null);
            iris_wroom_mention_update();
        });
    document.getElementById('iris-wr-msg-input')
        .addEventListener('click', function () {
            iris_wroom_mention_bind(null, null);
            iris_wroom_mention_update();
        });
    document.getElementById('iris-wr-msg-input')
        .addEventListener('blur', function () {
            /* Delayed so a click on the palette can land first. */
            setTimeout(function () {
                IRIS_WROOM_MENTION.open = false;
                iris_wroom_mention_render();
            }, 200);
        });
    /* the main composer's palette and the thread panel's (it re-renders) */
    document.addEventListener('click', function (e) {
        var opt = e.target.closest('#iris-wr-mention-pop .iris-wr-cmd-opt, #iris-st-thread-mention-pop .iris-wr-cmd-opt');
        if (!opt) { return; }
        iris_wroom_mention_complete(parseInt(opt.getAttribute('data-i'), 10));
    });
    document.getElementById('iris-wr-msg-input')
        .addEventListener('input', function () {
            var v = this.value;
            var hits = [];
            if (v.charAt(0) === '/' && v.indexOf(' ') === -1 && v.length > 0) {
                var q = v.toLowerCase();
                hits = IRIS_WROOM_COMMANDS.filter(function (c) {
                    return c[0].indexOf(q) === 0;
                });
            }
            IRIS_WROOM_CMDPOP.hits = hits;
            IRIS_WROOM_CMDPOP.idx = 0;
            iris_wroom_cmdpop_render();
        });
    document.getElementById('iris-wr-cmd-pop')
        .addEventListener('click', function (e) {
            var opt = e.target.closest('.iris-wr-cmd-opt');
            if (!opt) return;
            iris_wroom_cmdpop_complete(parseInt(opt.getAttribute('data-i'), 10));
        });
    /* Polls */
    document.getElementById('iris-wr-poll-btn')
        .addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_poll_modal_reset();
            $('#iris-wr-poll-modal').modal('show');
        });
    document.getElementById('iris-wr-poll-addopt')
        .addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_poll_add_option();
        });
    document.getElementById('iris-wr-poll-options')
        .addEventListener('click', function (e) {
            var del = e.target.closest('.iris-wr-poll-optdel');
            if (!del) return;
            e.preventDefault();
            var box = document.getElementById('iris-wr-poll-options');
            if (box.childElementCount > 2) {
                del.closest('.iris-wr-poll-optrow').remove();
                document.getElementById('iris-wr-poll-optcount').textContent =
                    box.childElementCount;
            }
        });
    document.getElementById('iris-wr-poll-autoclose')
        .addEventListener('change', function () {
            document.getElementById('iris-wr-poll-closes').style.display =
                this.checked ? '' : 'none';
        });
    document.getElementById('iris-wr-poll-create')
        .addEventListener('click', function () {
            var options = [];
            document.querySelectorAll('.iris-wr-poll-optinput')
                .forEach(function (inp) {
                    if (inp.value.trim()) options.push(inp.value.trim());
                });
            var closes = document.getElementById('iris-wr-poll-autoclose').checked
                ? document.getElementById('iris-wr-poll-closes').value : null;
            iris_wroom_api('POST', '/polls', {
                /* 2026-12-02: a poll belongs to the topic the composer posts to */
                topic: (IRIS_WROOM._target && IRIS_WROOM._target.mode === 'topic' && IRIS_WROOM._target.topic) || 'main',
                question: document.getElementById('iris-wr-poll-question').value,
                options: options,
                multiple: document.getElementById('iris-wr-poll-multiple').checked,
                anonymous: document.getElementById('iris-wr-poll-anon').checked,
                closes_at: closes || null
            }).then(function (res) {
                if (!res.ok) {
                    var err = document.getElementById('iris-wr-poll-error');
                    err.textContent = res.j.message || 'Poll failed';
                    err.style.display = '';
                    return;
                }
                $('#iris-wr-poll-modal').modal('hide');
                iris_wroom_load_stream();
            });
        });

    /* Resource picker */
    document.getElementById('iris-wr-resource-btn')
        .addEventListener('click', function (e) {
            e.preventDefault();
            var pop = document.getElementById('iris-wr-resource-pop');
            if (pop.style.display === 'block') {
                pop.style.display = 'none';
            } else {
                iris_wroom_res_open();
            }
        });
    document.getElementById('iris-wr-resource-pop')
        .addEventListener('click', function (e) {
            var tab = e.target.closest('.iris-wr-res-tab');
            if (tab) {
                IRIS_WROOM_RES.tab = iris_wroom_res_pick_tab(tab.getAttribute('data-tab'));
                this.querySelectorAll('.iris-wr-res-tab')
                    .forEach(function (t) { t.classList.remove('active'); });
                tab.classList.add('active');
                iris_wroom_res_load();
                return;
            }
            var item = e.target.closest('.iris-wr-res-item');
            if (item) {
                var input = document.getElementById('iris-wr-msg-input');
                var token = item.getAttribute('data-token');
                input.value = input.value +
                    (input.value && !/\s$/.test(input.value) ? ' ' : '') +
                    token + ' ';
                this.style.display = 'none';
                input.focus();
            }
        });
    document.getElementById('iris-wr-resource-pop')
        .addEventListener('change', function (e) {
            var sel = e.target.closest('.iris-wr-res-case');
            if (sel) {
                IRIS_WROOM_RES.caseId = parseInt(sel.value, 10) || null;
                iris_wroom_res_load();
            }
        });
    document.getElementById('iris-wr-resource-pop')
        .addEventListener('input', function (e) {
            var s = e.target.closest('.iris-wr-res-search');
            if (s) {
                IRIS_WROOM_RES.q = s.value.trim().toLowerCase();
                iris_wroom_res_load();
            }
        });
    document.addEventListener('click', function (e) {
        var pop = document.getElementById('iris-wr-resource-pop');
        if (pop.style.display === 'block'
                && !e.target.closest('#iris-wr-resource-pop')
                && !e.target.closest('#iris-wr-resource-btn')) {
            pop.style.display = 'none';
        }
    });

    /* Room tasks (v3 tab) */
    document.getElementById('iris-wr-rtask-new')
        .addEventListener('click', function () {
            iris_wroom_rt_open_modal(null, null);
        });
    document.getElementById('iris-wr-rt-viewlist')
        .addEventListener('click', function () {
            IRIS_WROOM_RT.view = 'list';
            this.className = 'btn btn-dark';
            document.getElementById('iris-wr-rt-viewboard').className =
                'btn btn-outline-dark';
            iris_wroom_rt_render();
        });
    document.getElementById('iris-wr-rt-viewboard')
        .addEventListener('click', function () {
            IRIS_WROOM_RT.view = 'board';
            this.className = 'btn btn-dark';
            document.getElementById('iris-wr-rt-viewlist').className =
                'btn btn-outline-dark';
            iris_wroom_rt_render();
        });
    document.getElementById('iris-wr-rt-search')
        .addEventListener('input', function () {
            IRIS_WROOM_RT.q = this.value.trim().toLowerCase();
            iris_wroom_rt_render();
        });
    document.getElementById('iris-wr-rt-filters-btn')
        .addEventListener('click', function () {
            var f = document.getElementById('iris-wr-rt-filters');
            f.style.display = f.style.display === 'none' ? 'flex' : 'none';
        });
    document.getElementById('iris-wr-rt-fstatus')
        .addEventListener('change', function () {
            IRIS_WROOM_RT.fStatus = this.value;
            iris_wroom_rt_render();
        });
    document.getElementById('iris-wr-rt-fassignee')
        .addEventListener('change', function () {
            IRIS_WROOM_RT.fAssignee = this.value;
            iris_wroom_rt_render();
        });
    function rtClick(e) {
        var toggle = e.target.closest('.iris-wr-rt-toggle');
        if (toggle) {
            iris_wroom_api('PUT',
                '/room-tasks/' + toggle.getAttribute('data-task-id'),
                {status: toggle.checked ? 'done' : 'todo'})
                .then(iris_wroom_load_room_tasks);
            return;
        }
        var addsub = e.target.closest('.iris-wr-rt-addsub');
        if (addsub) {
            e.preventDefault();
            e.stopPropagation();
            iris_wroom_rt_open_modal(null,
                parseInt(addsub.getAttribute('data-task-id'), 10));
            return;
        }
        var del = e.target.closest('.iris-wr-rt-del');
        if (del) {
            e.preventDefault();
            e.stopPropagation();
            iris_wroom_api('DELETE',
                '/room-tasks/' + del.getAttribute('data-task-id'))
                .then(iris_wroom_load_room_tasks);
            return;
        }
        var row = e.target.closest('.iris-wr-rt-row, .iris-wr-rt-card');
        if (row) {
            iris_wroom_rt_open_modal(
                parseInt(row.getAttribute('data-task-id'), 10), null);
        }
    }
    document.getElementById('iris-wr-rtask-list')
        .addEventListener('click', rtClick);
    document.getElementById('iris-wr-rtask-board')
        .addEventListener('click', rtClick);
    /* Board drag-and-drop: drop a card on a column to change its status. */
    var rtBoard = document.getElementById('iris-wr-rtask-board');
    rtBoard.addEventListener('dragstart', function (e) {
        var card = e.target.closest('.iris-wr-rt-card');
        if (!card) return;
        e.dataTransfer.setData('text/plain',
            card.getAttribute('data-task-id'));
        e.dataTransfer.effectAllowed = 'move';
    });
    rtBoard.addEventListener('dragover', function (e) {
        var col = e.target.closest('.iris-wr-rt-col[data-droppable]');
        if (!col) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        col.classList.add('dragover');
    });
    rtBoard.addEventListener('dragleave', function (e) {
        var col = e.target.closest('.iris-wr-rt-col');
        if (col && !col.contains(e.relatedTarget)) {
            col.classList.remove('dragover');
        }
    });
    rtBoard.addEventListener('drop', function (e) {
        var col = e.target.closest('.iris-wr-rt-col[data-droppable]');
        if (!col) return;
        e.preventDefault();
        col.classList.remove('dragover');
        var id = parseInt(e.dataTransfer.getData('text/plain'), 10);
        var st = col.getAttribute('data-status');
        var t = IRIS_WROOM_RT.tasks.find(function (x) { return x.id === id; });
        if (!id || !st || !t || t.status === st) return;
        iris_wroom_api('PUT', '/room-tasks/' + id, {status: st})
            .then(iris_wroom_load_room_tasks);
    });
    document.getElementById('iris-wr-rtask-f-save')
        .addEventListener('click', function () {
            var body = {
                title: document.getElementById('iris-wr-rtask-f-title').value,
                description: document.getElementById('iris-wr-rtask-f-desc').value,
                status: document.getElementById('iris-wr-rtask-f-status').value,
                due_date: document.getElementById('iris-wr-rtask-f-due').value || null,
                /* One assignee: a user (numeric value) or a guest ('g:<id>'). */
                assignee_id: (function () {
                    var v = document.getElementById('iris-wr-rtask-f-assignee').value;
                    return (v && v.indexOf('g:') !== 0) ? parseInt(v, 10) : null;
                })(),
                assignee_guest_id: (function () {
                    var v = document.getElementById('iris-wr-rtask-f-assignee').value;
                    return (v && v.indexOf('g:') === 0) ? parseInt(v.slice(2), 10) : null;
                })(),
                tags: document.getElementById('iris-wr-rtask-f-tags').value
            };
            var p;
            if (IRIS_WROOM_RT.editing) {
                p = iris_wroom_api('PUT',
                    '/room-tasks/' + IRIS_WROOM_RT.editing, body);
            } else {
                if (IRIS_WROOM_RT.parentFor) {
                    body.parent_task_id = IRIS_WROOM_RT.parentFor;
                }
                p = iris_wroom_api('POST', '/room-tasks', body);
            }
            p.then(function (res) {
                if (!res.ok) {
                    var err = document.getElementById('iris-wr-rtask-f-error');
                    err.textContent = res.j.message || 'Save failed';
                    err.style.display = '';
                    return;
                }
                $('#iris-wr-rtask-modal').modal('hide');
                iris_wroom_load_room_tasks();
            });
        });
    document.getElementById('iris-wr-rtask-f-delete')
        .addEventListener('click', function () {
            if (!IRIS_WROOM_RT.editing) return;
            iris_wroom_api('DELETE', '/room-tasks/' + IRIS_WROOM_RT.editing)
                .then(function (res) {
                    if (res.ok) {
                        $('#iris-wr-rtask-modal').modal('hide');
                        iris_wroom_load_room_tasks();
                    }
                });
        });

    /* Timelines tab */
    document.getElementById('iris-wr-tl-add')
        .addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_tl_open_modal(null);
        });
    document.getElementById('iris-wr-tl-f-name')
        .addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('iris-wr-tl-f-create').click();
            }
        });
    document.getElementById('iris-wr-tl-f-create')
        .addEventListener('click', function () {
            var name = document.getElementById('iris-wr-tl-f-name')
                .value.trim();
            if (!name) {
                document.getElementById('iris-wr-tl-f-name').focus();
                return;
            }
            var color = document.getElementById('iris-wr-tl-f-color').value;
            var editing = IRIS_WROOM_TL._editingTl;
            var p = editing
                ? iris_wroom_api('PUT', '/timelines/' + editing.id,
                                 {name: name, color: color})
                : iris_wroom_api('POST', '/timelines',
                                 {name: name, color: color});
            p.then(function (res) {
                if (!res.ok) return;
                $('#iris-wr-tl-modal').modal('hide');
                var after = IRIS_WROOM_TL._afterCreate;
                IRIS_WROOM_TL._afterCreate = null;
                IRIS_WROOM_TL._editingTl = null;
                if (after) after(res.j);
                iris_wroom_load_timelines();
            });
        });
    document.getElementById('iris-wr-tl-showall')
        .addEventListener('click', function (e) {
            e.preventDefault();
            IRIS_WROOM_TL.roomSel = {};
            IRIS_WROOM_TL.caseSel = {};
            IRIS_WROOM_TL.q = '';
            IRIS_WROOM_TL.cat = '';
            IRIS_WROOM_TL.from = '';
            IRIS_WROOM_TL.to = '';
            document.getElementById('iris-wr-tl-search').value = '';
            document.getElementById('iris-wr-tl-cat').value = '';
            document.getElementById('iris-wr-tl-from').value = '';
            document.getElementById('iris-wr-tl-to').value = '';
            iris_wroom_tl_render_rail();
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-roomlist')
        .addEventListener('change', function (e) {
            var cb = e.target.closest('.iris-wr-tl-roomtoggle');
            if (!cb) return;
            IRIS_WROOM_TL.roomSel[
                parseInt(cb.getAttribute('data-timeline-id'), 10)] = cb.checked;
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-roomlist')
        .addEventListener('click', function (e) {
            var add = e.target.closest('.iris-wr-tl-addev');
            if (add) {
                e.preventDefault();
                iris_wroom_tlev_open(null,
                    parseInt(add.getAttribute('data-timeline-id'), 10));
                return;
            }
            var ed = e.target.closest('.iris-wr-tl-edit');
            if (ed) {
                e.preventDefault();
                var tid = parseInt(ed.getAttribute('data-timeline-id'), 10);
                var tl = (IRIS_WROOM_TL.data.timelines || []).find(
                    function (t) { return t.id === tid; });
                if (tl) iris_wroom_tl_open_modal(null, tl);
                return;
            }
            var del = e.target.closest('.iris-wr-tl-del');
            if (!del) return;
            e.preventDefault();
            if (!window.confirm('Delete this room timeline and its events?'))
                return;
            iris_wroom_api('DELETE',
                '/timelines/' + del.getAttribute('data-timeline-id'))
                .then(iris_wroom_load_timelines);
        });
    document.getElementById('iris-wr-tl-caselist')
        .addEventListener('change', function (e) {
            var cb = e.target.closest('.iris-wr-tl-casetoggle');
            if (!cb) return;
            IRIS_WROOM_TL.caseSel[
                parseInt(cb.getAttribute('data-case-id'), 10)] = cb.checked;
            iris_wroom_tl_render_rail();
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-search')
        .addEventListener('input', function () {
            IRIS_WROOM_TL.q = this.value.trim().toLowerCase();
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-cat')
        .addEventListener('change', function () {
            IRIS_WROOM_TL.cat = this.value;
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-from')
        .addEventListener('change', function () {
            IRIS_WROOM_TL.from = this.value;
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-to')
        .addEventListener('change', function () {
            IRIS_WROOM_TL.to = this.value;
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-viewlist')
        .addEventListener('click', function () {
            IRIS_WROOM_TL.view = 'list';
            this.className = 'btn btn-dark';
            document.getElementById('iris-wr-tl-viewtree').className =
                'btn btn-outline-dark';
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-viewtree')
        .addEventListener('click', function () {
            IRIS_WROOM_TL.view = 'tree';
            this.className = 'btn btn-dark';
            document.getElementById('iris-wr-tl-viewlist').className =
                'btn btn-outline-dark';
            iris_wroom_tl_render();
        });
    document.getElementById('iris-wr-tl-addevent')
        .addEventListener('click', function () {
            if (!IRIS_WROOM_TL.data.timelines.length) {
                // No room timeline yet: create one first (v3 modal), then
                // continue straight into the add-event modal.
                iris_wroom_tl_open_modal(function (tl) {
                    IRIS_WROOM_TL.data.timelines.push(tl);
                    iris_wroom_tlev_open(null);
                });
                return;
            }
            iris_wroom_tlev_open(null);
        });
    document.getElementById('iris-wr-tl-list')
        .addEventListener('click', function (e) {
            var ed = e.target.closest('.iris-wr-tlev-edit');
            if (ed) {
                e.preventDefault();
                iris_wroom_tlev_open({
                    timeline_id: parseInt(
                        ed.getAttribute('data-timeline-id'), 10),
                    event_id: parseInt(ed.getAttribute('data-event-id'), 10)
                });
                return;
            }
            var del = e.target.closest('.iris-wr-tlev-del');
            if (del) {
                e.preventDefault();
                iris_wroom_api('DELETE',
                    '/timelines/' + del.getAttribute('data-timeline-id') +
                    '/events/' + del.getAttribute('data-event-id'))
                    .then(iris_wroom_load_timelines);
            }
        });
    document.getElementById('iris-wr-tlev-color')
        .addEventListener('input', function () {
            IRIS_WROOM_TL._tlevColorTouched = true;
        });
    document.getElementById('iris-wr-tlev-timeline')
        .addEventListener('change', function () {
            if (!IRIS_WROOM_TL._tlevColorTouched) {
                document.getElementById('iris-wr-tlev-color').value =
                    iris_wroom_tl_colorof(this.value);
            }
        });
    document.getElementById('iris-wr-tlev-save')
        .addEventListener('click', function () {
            var editing = IRIS_WROOM_TL.editing;
            var when = iris_wroom_tlev_read_when();
            if (when.error) {
                var werr = document.getElementById('iris-wr-tlev-error');
                werr.textContent = when.error;
                werr.style.display = '';
                return;
            }
            var body = {
                title: document.getElementById('iris-wr-tlev-title').value,
                event_date: when.event_date,
                event_tz: when.event_tz,
                category: document.getElementById('iris-wr-tlev-cat').value,
                tags: document.getElementById('iris-wr-tlev-tags').value,
                content: document.getElementById('iris-wr-tlev-content').value
            };
            // Only an explicitly-picked colour is stored; otherwise the
            // event keeps inheriting its timeline's colour.
            if (IRIS_WROOM_TL._tlevColorTouched) {
                body.color =
                    document.getElementById('iris-wr-tlev-color').value;
            }
            var tid = document.getElementById('iris-wr-tlev-timeline').value;
            var p = editing
                ? iris_wroom_api('PUT', '/timelines/' + editing.timeline_id +
                                 '/events/' + editing.event_id, body)
                : iris_wroom_api('POST', '/timelines/' + tid + '/events', body);
            p.then(function (res) {
                if (!res.ok) {
                    var err = document.getElementById('iris-wr-tlev-error');
                    err.textContent = res.j.message || 'Save failed';
                    err.style.display = '';
                    return;
                }
                $('#iris-wr-tlev-modal').modal('hide');
                iris_wroom_load_timelines();
            });
        });
    document.getElementById('iris-wr-tlev-delete')
        .addEventListener('click', function () {
            var editing = IRIS_WROOM_TL.editing;
            if (!editing) return;
            iris_wroom_api('DELETE', '/timelines/' + editing.timeline_id +
                           '/events/' + editing.event_id)
                .then(function (res) {
                    if (res.ok) {
                        $('#iris-wr-tlev-modal').modal('hide');
                        iris_wroom_load_timelines();
                    }
                });
        });

    /* Notes tab */
    document.getElementById('iris-wr-nt-search')
        .addEventListener('input', function () {
            IRIS_WROOM_NT.q = this.value.trim().toLowerCase();
            iris_wroom_nt_render_rail();
        });
    document.getElementById('iris-wr-nt-newfolder')
        .addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_nt_new_folder();
        });
    document.getElementById('iris-wr-nt-newnote')
        .addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_nt_add_note(null);
        });
    // ICS forms: the seed endpoint adds only the forms that are missing and
    // never touches an existing one, so this is safe to click repeatedly.
    // The result names what happened rather than a bare "done".
    var seedIcs = document.getElementById('iris-wr-nt-seedics');
    if (seedIcs) {
        seedIcs.addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_api('POST', '/notes/ics/seed', {}).then(function (res) {
                if (!res.ok) return;
                var created = (res.j && res.j.created) || [];
                iris_wroom_load_notes();
                if (created.length) {
                    iris_wroom_nt_status('Seeded ' + created.length + ' ICS form(s): ' + created.join(', '));
                    var first = res.j.note_ids && res.j.note_ids[created[0]];
                    if (first) { iris_wroom_nt_open_room(first); }
                    iris_wroom_ics_ai_kick(res);
                } else {
                    iris_wroom_nt_status('All ICS forms are already present in this room.');
                }
            });
        });
    }
    var pdfIcs = document.getElementById('iris-wr-nt-icspdf');
    if (pdfIcs) {
        pdfIcs.addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_nt_ics_pdf();
        });
    }
    var aiIcs = document.getElementById('iris-wr-nt-aiics');
    if (aiIcs) {
        aiIcs.addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_nt_status('AI pass queued…');
            iris_wroom_api('POST', '/notes/ics/ai-draft', {}).then(function (res) {
                if (!res.ok) {
                    iris_wroom_nt_status('AI pass refused: ' + ((res.j && res.j.message) || res.status));
                    return;
                }
                if (res.j && res.j.seeded && res.j.seeded.length) { iris_wroom_load_notes(); }
                if (res.j && res.j.task_id) { iris_wroom_nt_ai_poll(res.j.task_id, 0); }
                else if (res.j && res.j.filled) { iris_wroom_nt_ai_done(res.j); }
            });
        });
    }
    document.getElementById('iris-wr-nt-roomlist')
        .addEventListener('click', function (e) {
            if (e.target.closest('.iris-wr-nt-inline')) return;
            var a = e.target.closest('.iris-wr-nt-addin');
            if (a) {
                e.preventDefault();
                iris_wroom_nt_add_note(parseInt(a.getAttribute('data-folder-id'), 10));
                return;
            }
            var rn = e.target.closest('.iris-wr-nt-ren');
            if (rn) {
                e.preventDefault();
                iris_wroom_nt_rename_folder(parseInt(rn.getAttribute('data-folder-id'), 10));
                return;
            }
            var df = e.target.closest('.iris-wr-nt-delfolder');
            if (df) {
                e.preventDefault();
                iris_wroom_nt_delete_folder(parseInt(df.getAttribute('data-folder-id'), 10));
                return;
            }
            var row = e.target.closest('.iris-wr-nt-row[data-note-id]');
            if (row) {
                iris_wroom_nt_open_room(
                    parseInt(row.getAttribute('data-note-id'), 10));
            }
        });
    document.getElementById('iris-wr-nt-roomlist')
        .addEventListener('keydown', function (e) {
            var inline = e.target.closest('.iris-wr-nt-inline');
            if (!inline || e.target.tagName !== 'INPUT') return;
            if (e.key === 'Escape') {
                IRIS_WROOM_NT.folderEdit = null;
                iris_wroom_nt_render_rail();
                return;
            }
            if (e.key !== 'Enter') return;
            e.preventDefault();
            var name = e.target.value.trim();
            if (!name) return;
            var fid = inline.getAttribute('data-folder-id');
            var p = fid
                ? iris_wroom_api('PUT', '/notes/folders/' + fid, {name: name})
                : iris_wroom_api('POST', '/notes/folders', {name: name});
            p.then(function (res) {
                if (!res.ok) return;
                IRIS_WROOM_NT.folderEdit = null;
                iris_wroom_load_notes();
            });
        });
    document.getElementById('iris-wr-nt-roomlist')
        .addEventListener('focusout', function (e) {
            /* Clicking away cancels an inline folder editor. */
            if (e.target.tagName === 'INPUT'
                    && e.target.closest('.iris-wr-nt-inline')) {
                setTimeout(function () {
                    if (IRIS_WROOM_NT.folderEdit) {
                        IRIS_WROOM_NT.folderEdit = null;
                        iris_wroom_nt_render_rail();
                    }
                }, 150);
            }
        });
    document.getElementById('iris-wr-nt-caselist')
        .addEventListener('click', function (e) {
            var row = e.target.closest('.iris-wr-nt-row[data-case-note-id]');
            if (!row) return;
            iris_wroom_nt_open_case(
                parseInt(row.getAttribute('data-case-id'), 10),
                parseInt(row.getAttribute('data-case-note-id'), 10));
        });
    document.getElementById('iris-wr-nt-view')
        .addEventListener('dblclick', function () {
            var s = IRIS_WROOM_NT;
            if (!s.sel || s.sel.type !== 'room'
                    || !iris_wroom_nt_can_edit()) return;
            this.style.display = 'none';
            var ed = document.getElementById('iris-wr-nt-edit');
            ed.value = (s.doc && s.doc.content) || '';
            ed.style.display = '';
            iris_wroom_fit_doc();
            ed.focus();
        });
    document.getElementById('iris-wr-nt-edit')
        .addEventListener('input', function () {
            if (IRIS_WROOM_NT.doc) {
                IRIS_WROOM_NT.doc.content = this.value;
            }
            iris_wroom_nt_queue_save();
        });
    document.getElementById('iris-wr-nt-edit')
        .addEventListener('keydown', function (e) {
            if (e.key === 'Escape') this.blur();
        });
    document.getElementById('iris-wr-nt-edit')
        .addEventListener('blur', function () {
            this.style.display = 'none';
            var view = document.getElementById('iris-wr-nt-view');
            view.style.display = '';
            iris_wroom_fit_doc();
            iris_wroom_nt_flush_save();
            var doc = IRIS_WROOM_NT.doc;
            /* flush_save refreshes content_html async; show what we have and
               let its callback repaint when the render lands. */
            setTimeout(function () {
                if (doc && doc === IRIS_WROOM_NT.doc) {
                    view.innerHTML = doc.content_html
                        || '<div class="iris-wr-nt-hintline">Double-click to edit...</div>';
                }
            }, 400);
        });
    var ntTitleTimer = null;
    document.getElementById('iris-wr-nt-title')
        .addEventListener('input', function () {
            var s = IRIS_WROOM_NT;
            if (!s.sel || s.sel.type !== 'room' || this.readOnly) return;
            var val = this.value;
            var id = s.sel.id;
            iris_wroom_nt_status('Saving...');
            if (ntTitleTimer) clearTimeout(ntTitleTimer);
            ntTitleTimer = setTimeout(function () {
                if (!val.trim()) return;
                iris_wroom_api('PUT', '/notes/room/' + id, {title: val})
                    .then(function (res) {
                        if (!res.ok) {
                            iris_wroom_nt_status('Save failed');
                            return;
                        }
                        iris_wroom_nt_status('Changes saved');
                        var row = (IRIS_WROOM_NT.data.room_notes || [])
                            .find(function (n) { return n.id === id; });
                        if (row) row.title = res.j.title;
                        iris_wroom_nt_render_rail();
                    });
            }, 800);
        });
    document.getElementById('iris-wr-nt-del')
        .addEventListener('click', function (e) {
            e.preventDefault();
            var s = IRIS_WROOM_NT;
            if (!s.sel || s.sel.type !== 'room') return;
            iris_wroom_nt_delete_note(s.sel.id);
        });
    /* Right-click menus on the Notes rail (#137); one document-level
       close for click-away / Escape; the /note command's "open it" link. */
    var ntRail = document.querySelector('#iris-wr-pane-notes .iris-wr-rail');
    if (ntRail) {
        ntRail.addEventListener('contextmenu', function (e) {
            if (e.target.closest('input, .iris-wr-nt-toolbtn, .iris-wr-nt-inline')) return;
            var items = iris_wroom_nt_ctx_items_for(iris_wroom_nt_ctx_target(e.target));
            if (!items) return;
            e.preventDefault();
            iris_wroom_ctxmenu_open(e.clientX, e.clientY, items);
        });
    }
    document.addEventListener('click', function (e) {
        if (!e.target.closest || !e.target.closest('#iris-wr-ctxmenu')) iris_wroom_ctxmenu_close();
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') iris_wroom_ctxmenu_close();
    });
    document.getElementById('iris-wr-cmd-status')
        .addEventListener('click', function (e) {
            var a = e.target.closest && e.target.closest('a[data-open-note]');
            if (!a) return;
            e.preventDefault();
            iris_wroom_show_pane('notes');
            iris_wroom_nt_open_room(parseInt(a.getAttribute('data-open-note'), 10));
        });

    document.getElementById('iris-wr-edit-btn')
        .addEventListener('click', function () {
            var r = IRIS_WROOM._room;
            document.getElementById('iris-wr-edit-name').value = r.name;
            document.getElementById('iris-wr-edit-desc').value = r.description || '';
            document.getElementById('iris-wr-edit-severity').value = r.severity || '';
            document.getElementById('iris-wr-edit-summary').value = r.summary || '';
            document.getElementById('iris-wr-edit-slug').value = r.slug || '';
            document.getElementById('iris-wr-edit-slug-hint').textContent =
                r.portal_room_short ? 'Guests: ' + r.portal_room_short : 'Guests: ' + (r.portal_room_url || '');
            document.getElementById('iris-wr-edit-error').style.display = 'none';
            $('#iris-wr-edit-modal').modal('show');
        });

    document.getElementById('iris-wr-edit-save')
        .addEventListener('click', function () {
            iris_wroom_api('PUT', '', {
                name: document.getElementById('iris-wr-edit-name').value,
                description: document.getElementById('iris-wr-edit-desc').value,
                severity: document.getElementById('iris-wr-edit-severity').value,
                summary: document.getElementById('iris-wr-edit-summary').value,
                slug: document.getElementById('iris-wr-edit-slug').value
            }).then(function (res) {
                if (!res.ok) {
                    var err = document.getElementById('iris-wr-edit-error');
                    err.textContent = res.j.message || 'Save failed';
                    err.style.display = '';
                    return;
                }
                $('#iris-wr-edit-modal').modal('hide');
                iris_wroom_load_room();
            });
        });

    document.getElementById('iris-wr-status-select')
        .addEventListener('change', function () {
            iris_wroom_api('POST', '/status', {status: this.value})
                .then(function () { iris_wroom_load_room(); });
        });

    /* iris-ng 2026-11-10: archive / restore (a lead) and the datastore (everyone in the room). */
    document.getElementById('iris-wr-archive-btn')
        .addEventListener('click', function () {
            var btn = this;
            btn.disabled = true;
            iris_wroom_api('POST', '/archive', {}).then(function (res) {
                btn.disabled = false;
                if (!res.ok) {
                    notify_error((res.j && res.j.message) ? res.j.message : 'Could not archive the room');
                    return;
                }
                notify_success('Room archived: it keeps its state and leaves the War Rooms list');
                iris_wroom_load_room();
            });
        });
    document.getElementById('iris-wr-restore-btn')
        .addEventListener('click', function () {
            var btn = this;
            btn.disabled = true;
            iris_wroom_api('DELETE', '/archive').then(function (res) {
                btn.disabled = false;
                if (!res.ok) {
                    notify_error((res.j && res.j.message) ? res.j.message : 'Could not restore the room');
                    return;
                }
                notify_success('Room restored to the War Rooms list');
                iris_wroom_load_room();
            });
        });
    document.getElementById('iris-wr-ds-btn')
        .addEventListener('click', function () {
            if (window.IrisRoomDs) { window.IrisRoomDs.open(); }
        });

    document.getElementById('iris-wr-delete-btn')
        .addEventListener('click', function () {
            var r = IRIS_WROOM._room || {};
            swal({
                title: 'Delete this war room?',
                text: 'This permanently deletes "' + (r.name || 'this room')
                    + '" with its stream, SitReps, tasks, notes, polls and '
                    + 'room timelines. Linked cases are NOT touched, and a '
                    + 'promoted cluster becomes promotable again.',
                icon: 'warning',
                buttons: true,
                dangerMode: true
            }).then(function (confirmed) {
                if (!confirmed) { return; }
                // Empty body on purpose: iris_wroom_api only attaches the
                // csrf_token when a body object is present.
                iris_wroom_api('POST', '/delete', {}).then(function (res) {
                    if (!res.ok) {
                        notify_error((res.j && res.j.message)
                            ? res.j.message : 'Could not delete the room');
                        return;
                    }
                    window.location.href = '/war-rooms' + case_param();
                });
            });
        });

    /* SitReps */
    document.getElementById('iris-wr-sitrep-new')
        .addEventListener('click', function (e) {
            e.preventDefault();
            document.getElementById('iris-wr-srnew-title').value = '';
            $('#iris-wr-srnew-modal').modal('show');
            setTimeout(function () {
                document.getElementById('iris-wr-srnew-title').focus();
            }, 300);
        });
    function srnewCreate() {
        var title = document.getElementById('iris-wr-srnew-title')
            .value.trim();
        if (!title) {
            document.getElementById('iris-wr-srnew-title').focus();
            return;
        }
        iris_wroom_api('POST', '/sitreps',
            {title: title, content: IRIS_WROOM_SR_SKELETON})
            .then(function (res) {
                if (!res.ok) return;
                $('#iris-wr-srnew-modal').modal('hide');
                iris_wroom_load_sitreps();
                iris_wroom_sr_show(res.j, 'edit');
            });
    }
    document.getElementById('iris-wr-srnew-create')
        .addEventListener('click', srnewCreate);
    document.getElementById('iris-wr-srnew-title')
        .addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); srnewCreate(); }
        });
    document.getElementById('iris-wr-sitrep-ai')
        .addEventListener('click', function () {
            iris_wroom_ai_status('AI drafting…');
            iris_wroom_api('POST', '/sitreps/ai-draft', {force: true})
                .then(function (res) {
                    if (res.status === 202 && res.j.task_id) {
                        iris_wroom_poll_draft(res.j.task_id, 0);
                    } else if (res.ok) {
                        iris_wroom_ai_status('');
                        iris_wroom_open_draft(res.j);
                    } else {
                        iris_wroom_ai_status('AI draft failed: ' +
                            (res.j.message || res.status));
                    }
                });
        });
    document.getElementById('iris-wr-sitrep-list')
        .addEventListener('click', function (e) {
            var row = e.target.closest('.iris-wr-sitrep-item');
            if (row) {
                iris_wroom_open_sitrep(
                    parseInt(row.getAttribute('data-sitrep-id'), 10));
            }
        });
    document.getElementById('iris-wr-sr-editbtn')
        .addEventListener('click', function () {
            if (IRIS_WROOM_SR.cur) {
                iris_wroom_sr_show(IRIS_WROOM_SR.cur, 'edit');
            }
        });
    document.getElementById('iris-wr-sr-cancel')
        .addEventListener('click', function () {
            if (IRIS_WROOM_SR.cur) {
                /* Discard unsaved changes: reload from the server (drafts
                   reopen in edit, published in read). */
                iris_wroom_open_sitrep(IRIS_WROOM_SR.cur.id,
                    IRIS_WROOM_SR.cur.status === 'published' ? 'read' : null);
            }
        });
    document.getElementById('iris-wr-sr-save')
        .addEventListener('click', function () { iris_wroom_sr_save(); });
    document.getElementById('iris-wr-sr-publishbtn')
        .addEventListener('click', function () {
            /* Save the current text first, then confirm the publish. */
            iris_wroom_sr_save(function (s) {
                document.getElementById('iris-wr-srpub-title').textContent =
                    'Publish "' + s.title + '"?';
                $('#iris-wr-srpub-modal').modal('show');
            });
        });
    document.getElementById('iris-wr-srpub-confirm')
        .addEventListener('click', function () {
            var s = IRIS_WROOM_SR.cur;
            if (!s) return;
            iris_wroom_api('POST', '/sitreps/' + s.id + '/publish', {})
                .then(function (res) {
                    $('#iris-wr-srpub-modal').modal('hide');
                    if (!res.ok) {
                        document.getElementById('iris-wr-sr-status')
                            .textContent = res.j.message || 'Publish failed';
                        return;
                    }
                    iris_wroom_load_sitreps();
                    iris_wroom_sr_show(res.j, 'read');
                    document.getElementById('iris-wr-sr-status').textContent =
                        'SitRep v' + (res.j.version || 1) + ' published';
                });
        });
    document.getElementById('iris-wr-sr-del')
        .addEventListener('click', function (e) {
            e.preventDefault();
            var s = IRIS_WROOM_SR.cur;
            if (!s) return;
            if (!window.confirm('Delete SitRep "' + s.title + '"?')) return;
            iris_wroom_api('DELETE', '/sitreps/' + s.id)
                .then(function (res) {
                    if (!res.ok) return;
                    IRIS_WROOM_SR.cur = null;
                    document.getElementById('iris-wr-sr-doc')
                        .style.display = 'none';
                    document.getElementById('iris-wr-sr-placeholder')
                        .style.display = '';
                    iris_wroom_load_sitreps();
                });
        });
    document.querySelector('.iris-wr-sr-toolbar')
        .addEventListener('click', function (e) {
            var b = e.target.closest('.iris-wr-sr-md');
            if (b) {
                e.preventDefault();
                iris_wroom_sr_md(b.getAttribute('data-md'));
                return;
            }
            if (e.target.closest('#iris-wr-sr-preview-toggle')) {
                e.preventDefault();
                iris_wroom_sr_toggle_preview();
            }
        });
    document.querySelectorAll('.iris-wr-sr-export').forEach(function (a) {
        a.addEventListener('click', function (e) {
            e.preventDefault();
            iris_wroom_sr_export(this.getAttribute('data-fmt'));
        });
    });

    /* Members (v3 tab) */
    var mbaddSel = null;
    function mbaddRender() {
        var memberIds = {};
        ((IRIS_WROOM._room && IRIS_WROOM._room.members) || [])
            .forEach(function (m) { memberIds[m.user_id] = true; });
        var q = document.getElementById('iris-wr-mbadd-search')
            .value.trim().toLowerCase();
        var rows = (IRIS_WROOM._users || []).filter(function (u) {
            if (memberIds[u.user_id]) return false;
            var hay = ((u.user_name || '') + ' ' +
                (u.user_login || '')).toLowerCase();
            return !q || hay.indexOf(q) !== -1;
        });
        document.getElementById('iris-wr-mbadd-list').innerHTML =
            rows.length ? rows.map(function (u) {
                return '<div class="iris-wr-mbadd-row' +
                    (mbaddSel === u.user_id ? ' selected' : '') +
                    '" data-user-id="' + u.user_id + '">' +
                    '<span>' + iris_wroom_esc(u.user_name || '') + '</span>' +
                    '<span class="iris-wr-mb-login">@' +
                    iris_wroom_esc(u.user_login || '') + '</span></div>';
            }).join('')
            : '<div class="iris-wr-rail-hint">No matching users.</div>';
    }
    document.getElementById('iris-wr-member-addbtn')
        .addEventListener('click', function () {
            mbaddSel = null;
            document.getElementById('iris-wr-mbadd-search').value = '';
            document.getElementById('iris-wr-mbadd-role').value = 'responder';
            iris_wroom_mbadd_set_mode('user');
            mbaddRender();
            $('#iris-wr-mbadd-modal').modal('show');
            setTimeout(function () {
                document.getElementById('iris-wr-mbadd-search').focus();
            }, 300);
        });
    document.getElementById('iris-wr-mbadd-search')
        .addEventListener('input', mbaddRender);
    document.getElementById('iris-wr-mbadd-list')
        .addEventListener('click', function (e) {
            var row = e.target.closest('.iris-wr-mbadd-row');
            if (!row) return;
            mbaddSel = parseInt(row.getAttribute('data-user-id'), 10);
            mbaddRender();
        });
    document.getElementById('iris-wr-mbadd-go')
        .addEventListener('click', function () {
            if (IRIS_WROOM_GUESTS.mode === 'guest') { iris_wroom_guest_invite(); return; }
            if (!mbaddSel) return;
            iris_wroom_api('POST', '/members', {
                user_id: mbaddSel,
                role: document.getElementById('iris-wr-mbadd-role').value
            }).then(function (res) {
                if (!res.ok) return;
                $('#iris-wr-mbadd-modal').modal('hide');
                iris_wroom_load_room();
            });
        });
    document.getElementById('iris-wr-mb-list')
        .addEventListener('click', function (e) {
            var a = e.target.closest('.iris-wr-member-remove');
            if (!a) return;
            e.preventDefault();
            if (!window.confirm('Remove this member from the room?')) return;
            iris_wroom_api('DELETE', '/members/' + a.getAttribute('data-user-id'))
                .then(function () { iris_wroom_load_room(); });
        });

    /* Teams (v3 tab) */
    document.getElementById('iris-wr-team-newbtn')
        .addEventListener('click', function () {
            document.getElementById('iris-wr-tm-f-name').value = '';
            document.getElementById('iris-wr-tm-f-desc').value = '';
            document.getElementById('iris-wr-tm-f-color').value = '#5e72e4';
            document.getElementById('iris-wr-tm-f-error').style.display =
                'none';
            $('#iris-wr-tmnew-modal').modal('show');
            setTimeout(function () {
                document.getElementById('iris-wr-tm-f-name').focus();
            }, 300);
        });
    document.getElementById('iris-wr-tm-f-create')
        .addEventListener('click', function () {
            iris_wroom_api('POST', '/teams', {
                name: document.getElementById('iris-wr-tm-f-name').value,
                description:
                    document.getElementById('iris-wr-tm-f-desc').value,
                color: document.getElementById('iris-wr-tm-f-color').value
            }).then(function (res) {
                if (!res.ok) {
                    var err = document.getElementById('iris-wr-tm-f-error');
                    err.textContent = res.j.message || 'Create failed';
                    err.style.display = '';
                    return;
                }
                $('#iris-wr-tmnew-modal').modal('hide');
                IRIS_WROOM_TM.teams = res.j.teams || [];
                iris_wroom_tm_render();
            });
        });
    document.getElementById('iris-wr-tm-f-name')
        .addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('iris-wr-tm-f-create').click();
            }
        });
    document.getElementById('iris-wr-tm-list')
        .addEventListener('click', function (e) {
            var h = e.target.closest('.iris-wr-tm-hide');
            if (h) {
                e.preventDefault();
                var tid = parseInt(h.getAttribute('data-team-id'), 10);
                IRIS_WROOM_TM.hidden[tid] = !IRIS_WROOM_TM.hidden[tid];
                iris_wroom_tm_render();
                return;
            }
            var a = e.target.closest('.iris-wr-tm-add');
            if (a) {
                e.preventDefault();
                var atid = parseInt(a.getAttribute('data-team-id'), 10);
                IRIS_WROOM_TM.addFor =
                    IRIS_WROOM_TM.addFor === atid ? null : atid;
                IRIS_WROOM_TM.hidden[atid] = false;
                iris_wroom_tm_render();
                return;
            }
            var d = e.target.closest('.iris-wr-tm-del');
            if (d) {
                e.preventDefault();
                if (!window.confirm('Delete this team? (Members are only ' +
                        'ungrouped — nothing else changes.)')) return;
                iris_wroom_api('DELETE',
                    '/teams/' + d.getAttribute('data-team-id'))
                    .then(iris_wroom_load_teams);
                return;
            }
            var rm = e.target.closest('.iris-wr-tm-rmmember');
            if (rm) {
                e.preventDefault();
                iris_wroom_api('DELETE',
                    '/teams/' + rm.getAttribute('data-team-id') +
                    (rm.getAttribute('data-guest-id')
                        ? '/guests/' + rm.getAttribute('data-guest-id')
                        : '/members/' + rm.getAttribute('data-user-id')))
                    .then(function (res) {
                        if (!res.ok) return;
                        IRIS_WROOM_TM.teams = res.j.teams || [];
                        iris_wroom_tm_render();
                    });
            }
        });
    document.getElementById('iris-wr-tm-list')
        .addEventListener('change', function (e) {
            var rs = e.target.closest('.iris-wr-tm-rolesel');
            if (rs) {
                var wanted = {observer: 'observer', responder: 'responder', lead: 'lead'}[rs.value] || null;
                iris_wroom_api('PUT', '/teams/' + parseInt(rs.getAttribute('data-team-id'), 10) + '/role',
                    {role: wanted})
                    .then(function (res) {
                        if (!res.ok) { window.alert(res.j.message || 'Role refused'); }
                        else { IRIS_WROOM_TM.teams = res.j.teams || []; }
                        iris_wroom_tm_render();
                        /* The members' roles moved with it. */
                        iris_wroom_load_room();
                    });
                return;
            }
            var sel = e.target.closest('.iris-wr-tm-addsel');
            if (!sel || !sel.value) return;
            var isGuest = sel.value.indexOf('g:') === 0;
            iris_wroom_api('POST',
                '/teams/' + sel.getAttribute('data-team-id') + (isGuest ? '/guests' : '/members'),
                isGuest ? {guest_id: parseInt(sel.value.slice(2), 10)}
                        : {user_id: parseInt(sel.value, 10)})
                .then(function (res) {
                    if (!res.ok) return;
                    IRIS_WROOM_TM.teams = res.j.teams || [];
                    iris_wroom_tm_render();
                });
        });

    /* Cases (v3 tab) */
    document.getElementById('iris-wr-cs-filter')
        .addEventListener('input', function () {
            IRIS_WROOM_CS.q = this.value.trim().toLowerCase();
            iris_wroom_render_cases();
        });
    document.getElementById('iris-wr-pane-cases')
        .addEventListener('click', function (e) {
            var chip = e.target.closest('.iris-wr-cs-chip');
            if (!chip) return;
            var group = chip.getAttribute('data-group');
            IRIS_WROOM_CS[group] = chip.getAttribute('data-val');
            document.querySelectorAll(
                '.iris-wr-cs-chip[data-group="' + group + '"]')
                .forEach(function (c) { c.classList.remove('active'); });
            chip.classList.add('active');
            iris_wroom_render_cases();
        });
    function csattRender() {
        var attached = {};
        ((IRIS_WROOM._room && IRIS_WROOM._room.cases) || [])
            .forEach(function (c) { attached[c.case_id] = true; });
        var q = document.getElementById('iris-wr-csatt-search')
            .value.trim().toLowerCase();
        var rows = (IRIS_WROOM._allCases || []).filter(function (c) {
            var id = c.case_id !== undefined ? c.case_id : c.id;
            if (attached[id]) return false;
            var label = '#' + id + ' ' + (c.case_name || c.name || '');
            return !q || label.toLowerCase().indexOf(q) !== -1;
        });
        document.getElementById('iris-wr-csatt-list').innerHTML =
            rows.length ? rows.map(function (c) {
                var id = c.case_id !== undefined ? c.case_id : c.id;
                return '<label class="iris-wr-csatt-row">' +
                    '<input type="checkbox" class="iris-wr-csatt-cb" ' +
                    'value="' + id + '" style="accent-color:#5e72e4;">' +
                    '<span>#' + id + ' - ' +
                    iris_wroom_esc(c.case_name || c.name || '') +
                    '</span></label>';
            }).join('')
            : '<div class="iris-wr-rail-hint">No unattached cases match.</div>';
    }
    document.getElementById('iris-wr-case-attachbtn')
        .addEventListener('click', function () {
            document.getElementById('iris-wr-csatt-search').value = '';
            csattRender();
            $('#iris-wr-csatt-modal').modal('show');
        });
    document.getElementById('iris-wr-csatt-search')
        .addEventListener('input', csattRender);
    document.getElementById('iris-wr-csatt-go')
        .addEventListener('click', function () {
            var ids = Array.prototype.slice.call(
                document.querySelectorAll('.iris-wr-csatt-cb:checked'))
                .map(function (cb) { return parseInt(cb.value, 10); });
            if (!ids.length) return;
            /* Sequential attach — each POST re-validates existence + the
               actor's own case ACL server-side. */
            var next = function () {
                if (!ids.length) {
                    $('#iris-wr-csatt-modal').modal('hide');
                    iris_wroom_load_room();
                    return;
                }
                iris_wroom_api('POST', '/cases', {case_id: ids.shift()})
                    .then(function (res) { iris_wroom_ics_ai_kick(res); next(); });
            };
            next();
        });
    document.getElementById('iris-wr-cs-list')
        .addEventListener('click', function (e) {
            if (e.target.closest('.iris-wr-nt-inline')
                    || e.target.closest('a[href^="/case"]')) return;
            var ne = e.target.closest('.iris-wr-cs-noteedit');
            if (ne) {
                e.preventDefault();
                IRIS_WROOM_CS.noteEdit =
                    parseInt(ne.getAttribute('data-case-id'), 10);
                iris_wroom_render_cases();
                return;
            }
            var del = e.target.closest('.iris-wr-cs-detach');
            if (del) {
                e.preventDefault();
                if (!window.confirm('Detach this case from the room?')) return;
                iris_wroom_api('DELETE',
                    '/cases/' + del.getAttribute('data-case-id'))
                    .then(function () { iris_wroom_load_room(); });
                return;
            }
            var row = e.target.closest('.iris-wr-cs-row');
            if (row && row.getAttribute('data-accessible') === '1'
                    && !IRIS_WROOM._guest) {
                iris_wroom_cs_peek(
                    parseInt(row.getAttribute('data-case-id'), 10));
            }
        });
    document.getElementById('iris-wr-cs-list')
        .addEventListener('keydown', function (e) {
            var input = e.target.closest('.iris-wr-nt-inline input');
            if (!input) return;
            if (e.key === 'Escape') {
                IRIS_WROOM_CS.noteEdit = null;
                iris_wroom_render_cases();
                return;
            }
            if (e.key !== 'Enter') return;
            e.preventDefault();
            var cid = parseInt(input.getAttribute('data-case-id'), 10);
            iris_wroom_api('PUT', '/cases/' + cid + '/note',
                {note: input.value}).then(function (res) {
                    if (!res.ok) return;
                    IRIS_WROOM_CS.noteEdit = null;
                    var c = (IRIS_WROOM._room.cases || []).find(function (x) {
                        return x.case_id === cid; });
                    if (c) c.note = res.j.note;
                    iris_wroom_render_cases();
                });
        });
    document.getElementById('iris-wr-cs-list')
        .addEventListener('focusout', function (e) {
            if (e.target.closest('.iris-wr-nt-inline')) {
                setTimeout(function () {
                    if (IRIS_WROOM_CS.noteEdit !== null) {
                        IRIS_WROOM_CS.noteEdit = null;
                        iris_wroom_render_cases();
                    }
                }, 150);
            }
        });

    /* Correlation */
    document.getElementById('iris-wr-corr-tag')
        .addEventListener('click', iris_wroom_apply_campaign_tag);
    document.getElementById('iris-wr-corr-misp')
        .addEventListener('click', function () { iris_wroom_misp_push(false); });
    document.getElementById('iris-wr-corr-stix')
        .addEventListener('click', iris_wroom_stix_export);

    /* Pickers: users (any authenticated user may call analyst-skills) and
     * cases (legacy endpoint — {status,data} envelope, unlike v2). */
    (IRIS_WROOM._guest ? Promise.resolve([])
        : fetch('/api/v2/teams/analyst-skills', {headers: {'Accept': 'application/json'}})
            .then(function (r) { return r.json(); }))
        .then(function (data) {
            var users = (Array.isArray(data) ? data : [])
                .filter(function (u) { return !u.is_service_account; });
            IRIS_WROOM._users = users;   /* @login resolution, add-member
                                            modal, the task list's assignee filter */
            /* iris-ng 2.44.1: the task form's assignee list is the room's members
               (iris_wroom_fill_task_assignees), no longer every user; the filter keeps
               every user, so tasks assigned before 2.44.1 can still be found. */
            var fsel = document.getElementById('iris-wr-rt-fassignee');
            users.forEach(function (u) {
                var opt = document.createElement('option');
                opt.value = u.user_id;
                opt.textContent = u.user_name + ' (' + u.user_login + ')';
                fsel.appendChild(opt);
            });
        });
    (IRIS_WROOM._guest ? Promise.resolve({data: []})
        : fetch('/manage/cases/list?cid=' + IRIS_WROOM._cid,
                {headers: {'Accept': 'application/json'}})
            .then(function (r) { return r.json(); }))
        .then(function (resp) {
            /* Feeds the v3 Attach-cases modal; the list is already scoped
               to cases the actor can see (legacy endpoint enforces ACL). */
            IRIS_WROOM._allCases = (resp && resp.data) || [];
        });
});


/* ================================================================ Summary
 * Operational summary (Summary tab): the room's ongoing ICS/ESF-level AI
 * summary: its own artifact, analyst-editable, regenerated on room events
 * while untouched. Server-rendered markdown (safe renderer); the 409 guard
 * for regenerating over an edit lives on the server, the confirm is here. */

var IRIS_WROOM_OS = {data: null, editing: false};

function iris_wroom_os_status(txt) {
    document.getElementById('iris-wr-os-status').textContent = txt || '';
}

function iris_wroom_os_stamp(iso) {
    return iso ? iso.replace('T', ' ').slice(0, 16) + ' UTC' : '';
}

function iris_wroom_os_render(d) {
    IRIS_WROOM_OS.data = d;
    var art = d.artifact;
    var canWrite = iris_wroom_can('responder') && iris_wroom_active();
    var esf = document.getElementById('iris-wr-os-esf');
    document.getElementById('iris-wr-os-esflist').textContent = d.esf_list || 'ESF';
    esf.innerHTML = (d.esf || []).map(function (e) {
        return '<span class="iris-wr-cs-chip" title="' +
            iris_wroom_esc((e.from_sectors && e.from_sectors.length)
                ? 'from sector: ' + e.from_sectors.join(', ') : 'applies to every room') +
            '">' + iris_wroom_esc(e.label + ' ' + e.name) + '</span>';
    }).join(' ');

    var view = document.getElementById('iris-wr-os-view');
    var empty = document.getElementById('iris-wr-os-empty');
    var gen = document.getElementById('iris-wr-os-generate');
    var edit = document.getElementById('iris-wr-os-edit');
    var revert = document.getElementById('iris-wr-os-revert');
    var stale = document.getElementById('iris-wr-os-stale');
    document.getElementById('iris-wr-os-editor').style.display = 'none';
    IRIS_WROOM_OS.editing = false;

    if (art) {
        view.innerHTML = art.content_html || '';
        view.style.display = '';
        empty.style.display = 'none';
        gen.innerHTML = '&#10024; Regenerate';
        var parts = [];
        if (art.manual) {
            parts.push('Written by hand');
        } else {
            parts.push('Generated ' + iris_wroom_os_stamp(art.generated_at) +
                (art.model ? ' \u00b7 ' + art.model : ''));
        }
        if (art.edited) {
            parts.push('edited by ' + (art.edited_by_name || 'an analyst') +
                ' ' + iris_wroom_os_stamp(art.edited_at));
        }
        var auto = {active: 'auto-refresh on room events: on',
                    paused_edited: 'auto-refresh paused (analyst edit); revert to resume',
                    off_closed: 'room closed: no refresh',
                    off_never_generated: ''}[d.auto_refresh] || '';
        if (auto) parts.push(auto);
        iris_wroom_os_status(parts.join(' \u00b7 '));
        stale.style.display = d.stale ? '' : 'none';
        revert.style.display = (canWrite && art.edited && !art.manual) ? '' : 'none';
    } else {
        view.style.display = 'none';
        empty.style.display = '';
        gen.innerHTML = '&#10024; Generate';
        iris_wroom_os_status('');
        stale.style.display = 'none';
        revert.style.display = 'none';
    }
    gen.style.display = canWrite ? '' : 'none';
    edit.style.display = canWrite ? '' : 'none';
    iris_wroom_os_buttons(true);
    iris_wroom_fit_doc();
}

function iris_wroom_os_load() {
    return iris_wroom_api('GET', '/summary').then(function (res) {
        if (!res.ok) {
            iris_wroom_os_status((res.j && res.j.message) || 'Summary unavailable');
            return;
        }
        iris_wroom_os_render(res.j);
    });
}

function iris_wroom_os_poll(taskId, tries) {
    if (tries > 240) { iris_wroom_os_status('Summary generation timed out.'); return; }
    fetch('/api/v2/ai/jobs/' + taskId, {headers: {'Accept': 'application/json'}})
        .then(function (r) { return r.json(); })
        .then(function (job) {
            if (job.state === 'done') {
                iris_wroom_os_load();
            } else if (job.state === 'error' || job.state === 'cancelled') {
                iris_wroom_os_status('Summary generation failed: ' + (job.error || job.state));
                iris_wroom_os_buttons(true);
            } else {
                iris_wroom_os_status('Generating\u2026 (' + job.state + ')');
                setTimeout(function () { iris_wroom_os_poll(taskId, tries + 1); }, 2500);
            }
        });
}

function iris_wroom_os_buttons(enabled) {
    ['iris-wr-os-generate', 'iris-wr-os-edit', 'iris-wr-os-revert'].forEach(function (id) {
        document.getElementById(id).disabled = !enabled;
    });
}

function iris_wroom_os_generate(discard) {
    iris_wroom_os_buttons(false);
    iris_wroom_os_status('Generation queued\u2026');
    iris_wroom_api('POST', '/summary/ai/generate', {force: true, discard_edit: !!discard})
        .then(function (res) {
            if (res.status === 409 && res.j && res.j.reason === 'manual_edit_present') {
                iris_wroom_os_buttons(true);
                iris_wroom_os_status('');
                var who = res.j.edited_by_name ? ' by ' + res.j.edited_by_name : '';
                if (window.confirm('This summary was edited' + who + '. Regenerating discards that edit. Continue?')) {
                    iris_wroom_os_generate(true);
                }
                return;
            }
            if (!res.ok) {
                iris_wroom_os_buttons(true);
                iris_wroom_os_status('Generation refused: ' + ((res.j && res.j.message) || res.status));
                return;
            }
            if (res.j && res.j.task_id) { iris_wroom_os_poll(res.j.task_id, 0); }
            else { iris_wroom_os_load(); }
        });
}

function iris_wroom_os_bind() {
    var gen = document.getElementById('iris-wr-os-generate');
    if (!gen) return;
    gen.addEventListener('click', function () { iris_wroom_os_generate(false); });
    document.getElementById('iris-wr-os-edit').addEventListener('click', function () {
        var d = IRIS_WROOM_OS.data || {};
        var ta = document.getElementById('iris-wr-os-text');
        ta.value = (d.artifact && d.artifact.markdown) || '';
        document.getElementById('iris-wr-os-editor').style.display = '';
        document.getElementById('iris-wr-os-view').style.display = 'none';
        document.getElementById('iris-wr-os-empty').style.display = 'none';
        IRIS_WROOM_OS.editing = true;
        ta.focus();
        iris_wroom_fit_doc();
    });
    document.getElementById('iris-wr-os-cancel').addEventListener('click', function () {
        iris_wroom_os_render(IRIS_WROOM_OS.data || {artifact: null, esf: []});
    });
    document.getElementById('iris-wr-os-save').addEventListener('click', function () {
        var text = document.getElementById('iris-wr-os-text').value;
        iris_wroom_api('PUT', '/summary', {content: text}).then(function (res) {
            if (!res.ok) {
                iris_wroom_os_status('Save failed: ' + ((res.j && res.j.message) || res.status));
                return;
            }
            iris_wroom_os_render(res.j);
        });
    });
    document.getElementById('iris-wr-os-revert').addEventListener('click', function () {
        if (!window.confirm('Discard the analyst edit and show the AI text again?')) return;
        iris_wroom_api('POST', '/summary/revert', {}).then(function (res) {
            if (!res.ok) {
                iris_wroom_os_status('Revert failed: ' + ((res.j && res.j.message) || res.status));
                return;
            }
            iris_wroom_os_render(res.j);
        });
    });
}

document.addEventListener('DOMContentLoaded', iris_wroom_os_bind);


/* ================================================================= Guests
 * iris-ng war-room guests: outside participants invited by link, never IRIS
 * users. Members tab section + the "Guest" mode of the add-member modal.
 * The invitation link is shown ONCE (create / new link). */

var IRIS_WROOM_GUESTS = {mode: 'user'};

function iris_wroom_guest_stamp(iso) {
    return iso ? iso.replace('T', ' ').slice(0, 16) + ' UTC' : '';
}

function iris_wroom_render_guests() {
    var wrap = document.getElementById('iris-wr-guests-wrap');
    var list = document.getElementById('iris-wr-guest-list');
    if (!wrap || !list) return;
    var guests = (IRIS_WROOM._room && IRIS_WROOM._room.guests) || [];
    var lead = iris_wroom_can('lead') && iris_wroom_active() && !IRIS_WROOM._guest;
    wrap.style.display = guests.length ? '' : 'none';
    var room = IRIS_WROOM._room || {};
    var addr = room.portal_room_short || room.portal_room_url || '';
    /* (i) help icons: IrisHelp.icon() returns '' when icons are off, and to a
       guest for any term that is not a guest term (guest.actions is not). */
    var hasHelp = !!window.IrisHelp;
    var addrRow = addr
        ? '<div class="iris-wr-rail-hint" style="margin-bottom:6px;">Room address for guests: <code>' + iris_wroom_esc(addr) + '</code>' +
          (room.portal_base_source === 'browser'
              ? ' <span title="No tunnel reported and no public URL in Settings -> Guest Portal">(this instance\'s own address)</span>' : '') +
          (hasHelp ? IrisHelp.icon('guest.room_address') : '') + '</div>'
        : '';
    /* Guests are assignable: refresh the 'g:<id>' options on both task
       assignee selects (the form's users are the room's members -
       iris_wroom_fill_task_assignees; the filter's arrive from the
       analyst-skills fetch). */
    ['iris-wr-rtask-f-assignee', 'iris-wr-rt-fassignee'].forEach(function (id) {
        var sel = document.getElementById(id);
        if (!sel) return;
        Array.prototype.slice.call(sel.options).forEach(function (o) {
            if (o.value.indexOf('g:') === 0) sel.removeChild(o);
        });
        guests.forEach(function (g) {
            if ((g.status || 'active') !== 'active') return;
            var opt = document.createElement('option');
            opt.value = 'g:' + g.id;
            opt.textContent = (g.label || g.display_name) + ' (guest)';
            sel.appendChild(opt);
        });
    });
    list.innerHTML = addrRow + guests.map(function (g, gi) {
        var st = g.status || 'active';
        var until = g.expires_at ? ' \u00b7 until ' + iris_wroom_guest_stamp(g.expires_at) : '';
        var seen = g.last_seen_at ? 'seen ' + iris_wroom_guest_stamp(g.last_seen_at) : 'never joined';
        var acts = '';
        if (lead) {
            acts = '<span style="margin-left:auto; display:flex; gap:10px; font-size:0.78rem;">' +
                (st === 'active'
                    ? '<a href="#" class="iris-wr-guest-act" data-act="extend" data-guest-id="' + g.id + '" title="Extend by 14 days">+14d</a>' : '') +
                /* GitHub #196: the guest's own role - observer (reads) or responder (takes part). */
                '<a href="#" class="iris-wr-guest-act" data-act="role" data-guest-id="' + g.id + '" data-role="' +
                (g.role === 'observer' ? 'responder' : 'observer') + '" title="' +
                (g.role === 'observer' ? 'Let this guest take part (post, tasks, notes)'
                                       : 'Make this guest read only') + '">' +
                (g.role === 'observer' ? 'Make responder' : 'Make observer') + '</a>' +
                /* 2026-12-02: the Stream topics and the case content this guest reads */
                '<a href="#" class="iris-wr-guest-act" data-act="access" data-guest-id="' + g.id + '" title="Choose the Stream topics and the case content this guest reads">Access</a>' +
                '<a href="#" class="iris-wr-guest-act" data-act="handle" data-guest-id="' + g.id + '" data-handle="' + iris_wroom_esc(g.handle || '') + '" title="Change the @-mention handle">Handle</a>' +
                '<a href="#" class="iris-wr-guest-act" data-act="rotate" data-guest-id="' + g.id + '" title="Issue a new invitation link (the previous one stops working)">New link</a>' +
                (st === 'active'
                    ? '<a href="#" class="iris-wr-guest-act" data-act="reset" data-guest-id="' + g.id + '" title="New random password, emailed and shown once">Reset password</a>' : '') +
                (st !== 'revoked'
                    ? '<a href="#" class="iris-wr-guest-act" data-act="revoke" data-guest-id="' + g.id + '" title="Revoke access now" style="color:#a04a52;">Revoke</a>' : '') +
                '<a href="#" class="iris-wr-guest-act" data-act="delete" data-guest-id="' + g.id + '" title="Remove the guest and the invitation" style="color:#a04a52;">Remove</a>' +
                /* One (i) for the action vocabulary, on the first row only. */
                (gi === 0 && hasHelp ? IrisHelp.icon('guest.actions') : '') +
                '</span>';
        }
        return '<div class="iris-wr-mb-row">' +
            '<span class="iris-wr-mb-name">' + iris_wroom_esc(g.display_name || '') + '</span>' +
            (g.handle ? '<span class="iris-wr-mb-login" title="Mention this guest with @' + iris_wroom_esc(g.handle) + '">@' + iris_wroom_esc(g.handle) + '</span>' : '') +
            (g.organisation ? '<span class="iris-wr-mb-login">' + iris_wroom_esc(g.organisation) + '</span>' : '') +
            '<span class="iris-wr-mb-chip iris-wr-guest-role" title="' +
            (g.effective_role && g.effective_role !== g.role
                ? 'Own role: ' + iris_wroom_esc(g.role) + '; raised by a team' : 'Guest role') + '">guest \u00b7 ' +
            iris_wroom_esc(g.effective_role || g.role || 'responder') + '</span>' +
            iris_wroom_guest_scope_chips(g) +
            (g.locked ? '<span class="iris-wr-mb-chip" title="Too many failed sign-ins; clears after 15 minutes or a password reset">locked</span>' : '') +
            '<span class="iris-wr-rail-hint" style="margin-left:6px;">' + iris_wroom_esc(st) + until + ' \u00b7 ' + seen + '</span>' +
            acts + '</div>';
    }).join('');
}

/* 2026-12-02: what a guest reads beyond the room's own content - the Stream topics (all, or only the listed ones)
   and the attached cases (shared read-only, or the room's own content only). Members get each guest's scope with
   the room; the same field set serves the invitation (prefix iris-wr-mbadd-g) and the Access dialog
   (iris-wr-gaccess). */
var IRIS_WROOM_GACCESS = {guestId: null};

function iris_wroom_guest_scope_chips(g) {
    if (!g || !g.topic_scope) return '';
    var listed = g.topic_scope === 'listed';
    var names = (g.topics || []).map(function (n) { return '#' + (n === 'main' ? 'Main' : n); }).join(', ');
    return '<span class="iris-wr-mb-chip iris-wr-guest-topics" title="' +
        iris_wroom_esc(listed ? 'Reads only these Stream topics: ' + names : 'Reads every Stream topic') + '">' +
        (listed ? 'topics: ' + (g.topics || []).length : 'all topics') + '</span>' +
        '<span class="iris-wr-mb-chip iris-wr-guest-cases" title="' +
        (g.case_access === 'room' ? 'Reads the room\'s own content only: no attached case' : 'Reads every attached case, read-only') + '">' +
        (g.case_access === 'room' ? 'room only' : 'cases shared') + '</span>';
}

function iris_wroom_gaccess_fill(p, g) {
    var scope = document.getElementById(p + '-tscope');
    var cases = document.getElementById(p + '-cases');
    var list = document.getElementById(p + '-tlist');
    if (!scope || !cases || !list) return Promise.resolve();
    scope.value = (g && g.topic_scope === 'listed') ? 'listed' : 'all';
    cases.value = (g && g.case_access === 'room') ? 'room' : 'shared';
    list.style.display = scope.value === 'listed' ? '' : 'none';
    return iris_wroom_gaccess_load(p, (g && g.topic_scope === 'listed' && g.topics) ? g.topics : ['main']);
}

function iris_wroom_gaccess_load(p, chosen) {
    var list = document.getElementById(p + '-tlist');
    if (!list) return Promise.resolve();
    list.innerHTML = '<span class="iris-wr-rail-hint">Loading topics\u2026</span>';
    return iris_wroom_api('GET', '/topics').then(function (res) {
        var topics = (res.ok && res.j && res.j.topics) || [];
        list.innerHTML = topics.map(function (t) {
            return '<label class="iris-wr-gaccess-topic" style="display:block; margin:0; font-size:0.82rem;">' +
                '<input type="checkbox" value="' + iris_wroom_esc(t.name) + '"' + (chosen.indexOf(t.name) >= 0 ? ' checked' : '') + '> # ' +
                iris_wroom_esc(t.is_main ? 'Main' : t.name) +
                (t.archived ? ' <span class="iris-wr-rail-hint">(archived)</span>' : '') + '</label>';
        }).join('') || '<span class="iris-wr-rail-hint">No topics yet.</span>';
    });
}

function iris_wroom_gaccess_read(p) {
    var listed = (document.getElementById(p + '-tscope') || {}).value === 'listed';
    var out = {topic_scope: listed ? 'listed' : 'all',
               case_access: (document.getElementById(p + '-cases') || {}).value === 'room' ? 'room' : 'shared'};
    if (listed) {
        out.topics = Array.prototype.slice.call(document.querySelectorAll('#' + p + '-tlist input[type="checkbox"]'))
            .filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    }
    return out;
}

function iris_wroom_gaccess_open(gid) {
    var g = ((IRIS_WROOM._room && IRIS_WROOM._room.guests) || []).filter(function (x) { return String(x.id) === String(gid); })[0];
    if (!g) return;
    IRIS_WROOM_GACCESS.guestId = g.id;
    document.getElementById('iris-wr-gaccess-title').textContent = 'Access of ' + (g.label || g.display_name || 'the guest');
    document.getElementById('iris-wr-gaccess-status').textContent = '';
    iris_wroom_gaccess_fill('iris-wr-gaccess', g);
    $('#iris-wr-gaccess-modal').modal('show');
}

function iris_wroom_gaccess_save() {
    var status = document.getElementById('iris-wr-gaccess-status');
    var body = iris_wroom_gaccess_read('iris-wr-gaccess');
    if (body.topic_scope === 'listed' && !body.topics.length) {
        status.textContent = 'Pick at least one topic.';
        return;
    }
    status.textContent = 'Saving\u2026';
    iris_wroom_api('PUT', '/guests/' + parseInt(IRIS_WROOM_GACCESS.guestId, 10) + '/access', body).then(function (res) {
        if (!res.ok) { status.textContent = (res.j && res.j.message) || 'Access refused'; return; }
        status.textContent = '';
        $('#iris-wr-gaccess-modal').modal('hide');
        iris_wroom_load_room();
    });
}

function iris_wroom_mbadd_set_mode(mode) {
    IRIS_WROOM_GUESTS.mode = mode;
    var user = document.getElementById('iris-wr-mbadd-user-fields');
    var guest = document.getElementById('iris-wr-mbadd-guest-fields');
    var result = document.getElementById('iris-wr-mbadd-result');
    var go = document.getElementById('iris-wr-mbadd-go');
    if (!user || !guest) return;
    result.style.display = 'none';
    user.style.display = mode === 'user' ? '' : 'none';
    guest.style.display = mode === 'guest' ? '' : 'none';
    go.style.display = '';
    go.textContent = mode === 'guest' ? 'Invite' : 'Add';
    document.getElementById('iris-wr-mbadd-g-status').textContent = '';
    if (mode === 'guest') iris_wroom_gaccess_fill('iris-wr-mbadd-g', null);
    ['user', 'guest'].forEach(function (m) {
        var b = document.getElementById('iris-wr-mbadd-mode-' + m);
        if (!b) return;
        b.classList.toggle('btn-secondary', m === mode);
        b.classList.toggle('btn-outline-secondary', m !== mode);
        b.classList.toggle('active', m === mode);
    });
}

function iris_wroom_guest_show_link(j) {
    /* The one and only time the secret is visible. */
    var result = document.getElementById('iris-wr-mbadd-result');
    document.getElementById('iris-wr-mbadd-user-fields').style.display = 'none';
    document.getElementById('iris-wr-mbadd-guest-fields').style.display = 'none';
    document.getElementById('iris-wr-mbadd-go').style.display = 'none';
    var g = j.guest || {};
    var msg = 'Invitation for ' + iris_wroom_esc(g.display_name || '') +
        (g.organisation ? ' (' + iris_wroom_esc(g.organisation) + ')' : '') +
        (g.expires_at ? ', valid until ' + iris_wroom_guest_stamp(g.expires_at) : '') + '. ';
    var what = j.password ? (j.invite_url ? 'link and password were' : 'password was') : 'link was';
    if (j.email_queued) {
        msg += 'The ' + what + ' emailed to ' + iris_wroom_esc(g.email || 'the guest') + '.';
    } else if (j.smtp_configured === false) {
        msg += 'SMTP is not configured: relay the ' + what.replace(/ (were|was)$/, '') + ' yourself.';
    } else {
        msg += 'Relay the ' + what.replace(/ (were|was)$/, '') + ' to the guest.';
    }
    if (j.room_url) {
        msg += ' Room address: <code>' + iris_wroom_esc(j.room_url) + '</code>.';
    }
    if (j.portal_base_source === 'tunnel') {
        msg += ' <span class="iris-wr-rail-hint">Link built from the running Cloudflare quick tunnel.</span>';
    } else if (j.portal_base_source === 'browser') {
        msg += ' <span class="iris-wr-rail-hint">No tunnel detected and no "Guest portal public URL" in Settings: the link uses this instance\'s own address, which outside guests cannot reach.</span>';
    }
    document.getElementById('iris-wr-mbadd-result-msg').innerHTML = msg;
    document.getElementById('iris-wr-mbadd-result-link').value = j.invite_url || '';
    document.getElementById('iris-wr-mbadd-result-linkrow').style.display = j.invite_url ? 'flex' : 'none';
    document.getElementById('iris-wr-mbadd-result-pw').value = j.password || '';
    document.getElementById('iris-wr-mbadd-result-pwrow').style.display = j.password ? 'flex' : 'none';
    result.style.display = '';
    $('#iris-wr-mbadd-modal').modal('show');
}

function iris_wroom_guest_invite() {
    var status = document.getElementById('iris-wr-mbadd-g-status');
    var body = {
        display_name: document.getElementById('iris-wr-mbadd-g-name').value.trim(),
        organisation: document.getElementById('iris-wr-mbadd-g-org').value.trim(),
        email: document.getElementById('iris-wr-mbadd-g-email').value.trim(),
        days: parseInt(document.getElementById('iris-wr-mbadd-g-days').value, 10) || 14,
        role: (document.getElementById('iris-wr-mbadd-g-role') || {}).value === 'observer' ? 'observer' : 'responder',
        password: document.getElementById('iris-wr-mbadd-g-password').value,
        send_email: document.getElementById('iris-wr-mbadd-g-mail').checked
    };
    if (!body.display_name || !body.email) {
        status.textContent = 'Name and email are required.';
        return;
    }
    var access = iris_wroom_gaccess_read('iris-wr-mbadd-g');
    if (access.topic_scope === 'listed' && !access.topics.length) {
        status.textContent = 'Pick at least one topic, or let the guest read all topics.';
        return;
    }
    body.topic_scope = access.topic_scope;
    body.case_access = access.case_access;
    if (access.topics) body.topics = access.topics;
    status.textContent = 'Inviting\u2026';
    iris_wroom_api('POST', '/guests', body).then(function (res) {
        if (!res.ok) {
            status.textContent = (res.j && res.j.message) || 'Invitation failed';
            return;
        }
        status.textContent = '';
        iris_wroom_guest_show_link(res.j);
        iris_wroom_load_room();
    });
}

function iris_wroom_guests_bind() {
    var mode = document.getElementById('iris-wr-mbadd-mode');
    if (!mode) return;
    /* 2026-12-02: 'Only these topics' shows the topic list; Save in the Access dialog */
    document.addEventListener('change', function (e) {
        var sel = e.target.closest ? e.target.closest('.iris-wr-gaccess-scope') : null;
        if (!sel) return;
        var p = sel.getAttribute('data-gaccess');
        var list = document.getElementById(p + '-tlist');
        if (!list) return;
        list.style.display = sel.value === 'listed' ? '' : 'none';
        /* the list is filled when the dialog opens; one never filled yet loads now (# Main ticked) */
        if (sel.value === 'listed' && !list.querySelector('input[type="checkbox"]')) iris_wroom_gaccess_load(p, ['main']);
    });
    var gsave = document.getElementById('iris-wr-gaccess-save');
    if (gsave) gsave.addEventListener('click', iris_wroom_gaccess_save);
    mode.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-mode]');
        if (b) iris_wroom_mbadd_set_mode(b.getAttribute('data-mode'));
    });
    document.getElementById('iris-wr-mbadd-result-copypw').addEventListener('click', function () {
        var inp = document.getElementById('iris-wr-mbadd-result-pw');
        inp.select();
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(inp.value).catch(function () {});
        }
        this.textContent = 'Copied';
        var btn = this;
        setTimeout(function () { btn.textContent = 'Copy'; }, 1500);
    });
    document.getElementById('iris-wr-mbadd-result-copy').addEventListener('click', function () {
        var inp = document.getElementById('iris-wr-mbadd-result-link');
        inp.select();
        try { document.execCommand('copy'); } catch (copyErr) { void copyErr; /* clipboard API below */ }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(inp.value).catch(function () {});
        }
        this.textContent = 'Copied';
        var btn = this;
        setTimeout(function () { btn.textContent = 'Copy'; }, 1500);
    });
    document.getElementById('iris-wr-guest-list').addEventListener('click', function (e) {
        var a = e.target.closest('.iris-wr-guest-act');
        if (!a) return;
        e.preventDefault();
        var act = a.getAttribute('data-act');
        var gid = a.getAttribute('data-guest-id');
        if (act === 'handle') {
            var cur = a.getAttribute('data-handle') || '';
            var nh = window.prompt('@-mention handle for this guest (letters, digits, dots, hyphens; blank derives it from the name):', cur);
            if (nh === null) return;
            iris_wroom_api('PUT', '/guests/' + gid, {handle: nh}).then(function (res) {
                if (!res.ok) { window.alert(res.j.message || 'Handle refused'); return; }
                iris_wroom_load_room();
            });
        } else if (act === 'access') {
            iris_wroom_gaccess_open(gid);
        } else if (act === 'role') {
            var nr = a.getAttribute('data-role') === 'observer' ? 'observer' : 'responder';
            iris_wroom_api('PUT', '/guests/' + parseInt(gid, 10) + '/role', {role: nr}).then(function (res) {
                if (!res.ok) { window.alert(res.j.message || 'Role refused'); return; }
                iris_wroom_load_room();
            });
        } else if (act === 'extend') {
            iris_wroom_api('POST', '/guests/' + gid + '/extend', {days: 14}).then(function () { iris_wroom_load_room(); });
        } else if (act === 'rotate') {
            if (!window.confirm('Issue a new invitation link? The previous link stops working immediately.')) return;
            iris_wroom_api('POST', '/guests/' + gid + '/rotate', {send_email: true}).then(function (res) {
                if (!res.ok) return;
                iris_wroom_guest_show_link(res.j);
                iris_wroom_load_room();
            });
        } else if (act === 'reset') {
            if (!window.confirm('Issue a new random password for this guest? The current one stops working immediately.')) return;
            iris_wroom_api('POST', '/guests/' + gid + '/reset-password', {send_email: true}).then(function (res) {
                if (!res.ok) return;
                iris_wroom_guest_show_link(res.j);
                iris_wroom_load_room();
            });
        } else if (act === 'revoke') {
            if (!window.confirm('Revoke this guest\'s access now?')) return;
            iris_wroom_api('POST', '/guests/' + gid + '/revoke', {}).then(function () { iris_wroom_load_room(); });
        } else if (act === 'delete') {
            if (!window.confirm('Remove this guest and their invitation? Their messages stay in the stream.')) return;
            iris_wroom_api('DELETE', '/guests/' + gid).then(function () { iris_wroom_load_room(); });
        }
    });
}

document.addEventListener('DOMContentLoaded', iris_wroom_guests_bind);
