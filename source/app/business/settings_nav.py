#  IRIS Source Code
#  Copyright (C) 2026 - iris-ng
#
#  This program is free software; you can redistribute it and/or
#  modify it under the terms of the GNU Lesser General Public
#  License as published by the Free Software Foundation; either
#  version 3 of the License, or (at your option) any later version.
#
#  This program is distributed in the hope that it will be useful,
#  but WITHOUT ANY WARRANTY; without even the implied warranty of
#  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
#  Lesser General Public License for more details.
#
#  You should have received a copy of the GNU Lesser General Public License
#  along with this program; if not, write to the Free Software Foundation,
#  Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
"""The Settings menu of the sidebar: the administration pages grouped by area - Access, Cases, Alerts, War rooms,
Integrations, AI, Platform.

GROUPS is the one list: the sidebar draws it (includes/sidenav.html), the active item is read from it, and whether
the Settings entry shows at all. Each item names the permissions that open its page (any of them; none = every
signed-in user) - the same gates the pages' routes check. Server settings is one page with tabs: two shortcuts open
its AI and Mail tabs (`?tab=`), and the item matching the open tab is the active one.

Since GitHub #196 the Settings entry shows when the user can open any item but Activities and DIM tasks (which are
listed for those who can open them, as before, but never make the entry appear on their own).
"""
from collections import namedtuple

Item = namedtuple('Item', 'key label href perms icon tab opens_section')
Group = namedtuple('Group', 'key label items')

ADMIN = ('server_administrator',)

# Lucide icons (ISC), the inner markup of a 24 x 24 stroke icon - constants, never user input
_ICONS = {
    'lock': '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>'
             '<path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    'layout': '<rect width="18" height="7" x="3" y="3" rx="1"/><rect width="9" height="7" x="3" y="14" rx="1"/>'
              '<rect width="5" height="7" x="16" y="14" rx="1"/>',
    'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>'
                 '<path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    'layers': '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 '
              '0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/>'
              '<path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    'route': '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/>'
             '<circle cx="18" cy="5" r="3"/>',
    'flag': '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    'spline': '<circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><path d="M5 17A12 12 0 0 1 17 5"/>',
    'mail': '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    'server': '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" '
              'ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
    'filter': '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
    'square-check': '<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    'user-round': '<path d="M18 21a8 8 0 0 0-16 0"/><circle cx="10" cy="8" r="5"/>'
                  '<path d="M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3"/>',
    'globe': '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/>'
             '<path d="M2 12h20"/>',
    'webhook': '<path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2"/>'
               '<path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06"/>'
               '<path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8"/>',
    'grid': '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/>'
            '<rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    'bot': '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/>'
           '<path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
    'message': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M8 12h.01"/><path d="M12 12h.01"/>'
               '<path d="M16 12h.01"/>',
    'bell': '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    'megaphone': '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    'graduation': '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 '
                  '1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
    'hard-drive': '<line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-'
                  '3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/>'
                  '<line x1="10" x2="10.01" y1="16" y2="16"/>',
    'activity': '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-'
                '2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    'workflow': '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/>'
                '<rect width="8" height="8" x="13" y="13" rx="2"/>',
    'key': '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 '
           '1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/>'
           '<circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
    'cpu': '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/>'
           '<path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/>'
           '<path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
}


def _item(key, label, href, perms, icon, tab=None, opens_section=True):
    return Item(key, label, href, tuple(perms), icon, tab, opens_section)


GROUPS = (
    Group('access', 'Access', (
        _item('access_control', 'Access control', '/manage/access-control', ADMIN, 'lock'),
        _item('customers', 'Customers', '/manage/customers', ('customers_read',), 'users'),
    )),
    Group('cases', 'Cases', (
        _item('case_templates', 'Case templates', '/manage/case-templates', ('case_templates_read',), 'layout'),
        _item('report_templates', 'Report templates', '/manage/templates', ADMIN, 'file-text'),
        _item('case_objects', 'Case objects', '/manage/objects', ADMIN, 'layers'),
        _item('custom_attributes', 'Custom attributes', '/manage/attributes', ADMIN, 'route'),
        _item('asset_flags', 'Asset flags', '/manage/asset-flags', ('asset_flags_manage',) + ADMIN, 'flag'),
        _item('graph_relations', 'Graph relations', '/manage/graph-relations', ('graph_relations_manage',) + ADMIN,
              'spline'),
    )),
    Group('alerts', 'Alerts', (
        _item('mail_rules', 'Mail rules', '/manage/mail-rules',
              ('mail_rules_read', 'mail_rules_write') + ADMIN, 'mail'),
        _item('mail_server', 'Mail server', '/manage/settings', ADMIN, 'server', tab='mail'),
        _item('clustering_rules', 'Clustering rules', '/manage/clustering-rules',
              ('clustering_rules_read', 'clustering_rules_write') + ADMIN, 'filter'),
        _item('investigation_flows', 'Investigation flows', '/manage/investigation-flows',
              ('investigation_flows_read', 'investigation_flows_write') + ADMIN, 'square-check'),
    )),
    Group('war_rooms', 'War rooms', (
        _item('war_room_teams', 'War room teams', '/manage/war-room-teams', ADMIN, 'user-round'),
        _item('guest_portal', 'Guest portal', '/manage/guest-portal', ADMIN, 'globe'),
    )),
    Group('integrations', 'Integrations', (
        _item('modules', 'Modules', '/manage/modules', ADMIN, 'grid'),
        _item('webhooks', 'Webhooks', '/manage/webhooks', ADMIN, 'webhook'),
    )),
    Group('ai', 'AI', (
        _item('ai_backends', 'AI backends', '/manage/settings', ADMIN, 'bot', tab='ai'),
        _item('ai_prompts', 'AI prompts', '/manage/ai-prompts', ('ai_prompts_manage',) + ADMIN, 'message'),
        _item('ai_workflows', 'Workflows', '/manage/ai-workflows', ('ai_workflows_manage',) + ADMIN, 'workflow'),
        _item('ai_keystore', 'Keystore', '/manage/ai-keystore', ('ai_workflows_manage',) + ADMIN, 'key'),
    )),
    Group('platform', 'Platform', (
        _item('notifications', 'Notifications', '/manage/notifications', ADMIN, 'bell'),
        _item('banners', 'Banners', '/manage/banners', ('banners_manage',) + ADMIN, 'megaphone'),
        _item('tutorials', 'Tutorials', '/manage/tutorials', ('tutorials_manage',) + ADMIN, 'graduation'),
        _item('server_settings', 'Server settings', '/manage/settings', ADMIN, 'hard-drive'),
        _item('activities', 'Activities', '/activities', ('activities_read', 'all_activities_read'), 'activity',
              opens_section=False),
        _item('dim_tasks', 'DIM tasks', '/dim/tasks', (), 'cpu', opens_section=False),
    )),
)

ITEMS = tuple(i for g in GROUPS for i in g.items)
# (iris-ng 2026-12-21) The pages whose entries fill the Run menus of a case and its items: an empty menu names those
# the user can open (includes/case_shell.html, run_menu.js).
RUN_SOURCES = ('ai_workflows', 'webhooks', 'modules')
KEYS = tuple(i.key for i in ITEMS)
# Server settings' tabs (manage_srv_settings.html) - the closed set a `?tab=` may name
SERVER_SETTINGS_TABS = ('general', 'security', 'ai', 'analyst', 'mail', 'storage', 'system', 'sponsor')
TAB_ITEM = {i.tab: i.key for i in ITEMS if i.tab}


def icon_markup(name: str) -> str:
    return _ICONS[name]


def _on(path: str, href: str) -> bool:
    return path == href or path.startswith(href + '/')


def active_key(path, tab=None):
    """The item the page at `path` belongs to (None outside Settings). Server settings: the shortcut of the open tab."""
    path = (path or '').rstrip('/') or '/'
    for item in ITEMS:
        if item.tab is None and _on(path, item.href):
            if item.href == '/manage/settings':
                return TAB_ITEM.get(tab if tab in SERVER_SETTINGS_TABS else None, item.key)
            return item.key
    return None


def item_href(item, cid) -> str:
    q = ('tab=' + item.tab + '&') if item.tab else ''
    return '%s?%scid=%s' % (item.href, q, int(cid) if str(cid).isdigit() else '')


def run_sources(state):
    """The RUN_SOURCES among the items of `nav_state()`'s groups (those the user can open), in RUN_SOURCES' order."""
    keys = {e['key'] for g in state.get('groups') or [] for e in g['entries']}
    return [k for k in RUN_SOURCES if k in keys]


def nav_state(path, tab, cid, has_perm):
    """What the sidebar draws: the groups with the items this user can open (`has_perm(*names)` = any of them),
    the active item, whether Settings shows (an item that opens the section) and opens (a Settings page)."""
    active = active_key(path, tab)
    groups = []
    shows = False
    for g in GROUPS:
        items = []
        for i in g.items:
            if i.perms and not has_perm(*i.perms):
                continue
            shows = shows or i.opens_section
            items.append({'key': i.key, 'label': i.label, 'href': item_href(i, cid), 'icon': i.icon,
                          'tab': i.tab, 'active': i.key == active})
        if items:
            # 'entries', not 'items': in a template g.items is the dict's own items() method
            groups.append({'key': g.key, 'label': g.label, 'entries': items})
    return {'groups': groups if shows else [], 'show': shows, 'open': shows and active is not None, 'active': active}
