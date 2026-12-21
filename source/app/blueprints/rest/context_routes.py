#  IRIS Source Code
#  Copyright (C) 2024 - DFIR-IRIS
#  contact@dfir-iris.org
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

from flask import Blueprint
from flask import redirect
from flask import request
from flask_login import current_user
from flask import g as request_globals
from flask import has_request_context

from app import app
from app import cache
from app import db
from app.datamgmt.context.context_db import ctx_search_user_cases
from app.models.authorization import Permissions
from app.blueprints.access_controls import portal_request
from app.business.help_glossary import GLOSSARY_PAGE
from app.business.help_glossary import client_script
from app.business.help_glossary import icon_markup
from app.models.cases import Cases
from app.models.models import Client
from app.blueprints.access_controls import ac_api_requires, not_authenticated_redirection_url
from app.blueprints.responses import response_error
from app.blueprints.responses import response_success
from app.iris_engine.access_control.utils import ac_get_fast_user_cases_access

context_rest_blueprint = Blueprint('context_rest', __name__)


@context_rest_blueprint.route('/context/search-cases', methods=['GET'])
@ac_api_requires()
def cases_context_search():
    search = request.args.get('q')

    # Get all investigations not closed
    datao = ctx_search_user_cases(search, current_user.id, max_results=100)

    return response_success(data=datao)


@context_rest_blueprint.route('/context/set', methods=['POST'])
@ac_api_requires()
def set_ctx():
    """
    Set the context elements of a user i.e the current case
    :return: Page
    """
    # The client sends a jQuery-serialised object, but be tolerant of a JSON
    # body so the endpoint behaves the same for API callers.
    payload = request.form if request.form else (request.get_json(silent=True) or {})

    try:
        ctx = int(payload.get('ctx'))
    except (TypeError, ValueError):
        return response_error('Invalid case identifier')

    # Previously any authenticated user could point their context at any case id
    # -- there was no access check and _update_user_case_ctx() only verified the
    # case EXISTS, so an inaccessible case was accepted and its name shown in the
    # header. Restrict to cases the user actually has access to.
    if ctx not in ac_get_fast_user_cases_access(current_user.id):
        return response_error('Case not found', status=404)

    case = Cases.query.filter(Cases.case_id == ctx).first()
    if not case:
        return response_error('Case not found', status=404)

    # Derive the display name from the case rather than trusting the posted
    # value, which was previously stored verbatim.
    current_user.ctx_case = case.case_id
    current_user.ctx_human_case = case.name

    db.session.commit()

    _update_user_case_ctx()

    return response_success(msg="Saved")


# TODO should move this method somewhere else, it is not a REST route
@app.context_processor
def iris_version():
    return dict(iris_version=app.config.get('IRIS_VERSION'),
                organisation_name=app.config.get('ORGANISATION_NAME'),
                std_permissions=Permissions,
                demo_domain=app.config.get('DEMO_DOMAIN', None),
                # Analytics is opt-in and independent of demo mode. The layouts
                # render the tag only when analytics_script_url is non-empty.
                analytics_script_url=app.config.get('ANALYTICS_SCRIPT_URL', ''),
                analytics_site_id=app.config.get('ANALYTICS_SITE_ID', ''))


# TODO should move this method somewhere else, it is not a REST route
@app.context_processor
def switch_context_csrf():
    """CSRF token for the case switcher, available on EVERY page.

    The switch-context modal lives in includes/footer.html, which both layouts
    include, but only pages that render a WTForms form emit a `#csrf_token`
    input. The switch endpoint validates CSRF, so on pages without that input
    (the access-denied page, /manage/cases, /manage/metrics) a case switch
    POSTed 400 "Invalid CSRF token" — trapping a user who landed on the
    access-denied page for a case they cannot read (e.g. the default context
    #1) with no working way out. The modal now carries its own token from
    here, independent of any page form. `csrf_token()` is not a Jinja global
    in this app, so generate it explicitly (it is session-bound and idempotent,
    so it matches any form-rendered token on the same page)."""
    try:
        from flask_wtf.csrf import generate_csrf
        token = generate_csrf()
    except Exception:
        token = ''
    return dict(switch_context_csrf_token=token)


# TODO should move this method somewhere else, it is not a REST route
@app.context_processor
def has_updates():
    """Sidebar "updates available" icon (issue #111).

    Reads what THIS worker already learned from the banner's fetch — never an
    outbound call on a render path. Upstream hardcoded False here, so the
    icon could never show. Until the first banner request on a worker this
    reports False, which is honest ("not known"), not a claim of none.
    """
    from app.iris_engine.update_check import peek_update_state
    state = peek_update_state()
    latest = state.get('latest') or {}
    return dict(has_updates=state.get('update_available', False),
                iris_update_version=latest.get('tag'),
                iris_update_url=latest.get('url'))


def _top_strips_state(include_update=True):
    """includes/top_strips.html's data: {'update': GET /api/v2/updates/latest's
    answer | None, 'banners': GET /manage/banners/active's rows | None}. None
    = not answered here (anonymous viewer, update state unknown or stale, a
    failed read) — that strip keeps fetching. Never raises: a strip must not
    break a page."""
    state = {'update': None, 'banners': None}
    if not getattr(current_user, 'is_authenticated', False):
        return state
    if include_update:
        try:
            from app.blueprints.rest.v2.updates import latest_release_initial_state
            state['update'] = latest_release_initial_state()
        except Exception as exc:
            app.logger.warning('Update strip not embedded: %s', exc)
    try:
        from app.blueprints.rest.manage.manage_banners_routes import active_banners
        state['banners'] = active_banners()
    except Exception as exc:
        db.session.rollback()
        app.logger.warning('Announcement strips not embedded: %s', exc)
    return state


@app.context_processor
def top_strips():
    """A callable, not a value: only the pages that render the hook pay for it
    (a context processor runs for every template, modals included)."""
    return dict(top_strips_state=_top_strips_state)


_UNSET = object()


def _help_viewer():
    """Who the (i) help icons are drawn for on this request: 'user', 'guest' (the
    guest portal), 'off' (a user who turned them off in Profile) or None (nobody
    signed in). Read once per request."""
    if not has_request_context():
        return None
    viewer = getattr(request_globals, 'iris_help_viewer', _UNSET)
    if viewer is not _UNSET:
        return viewer
    viewer = None
    try:
        if portal_request() or request.path.startswith('/portal/'):
            viewer = 'guest'
        elif current_user.is_authenticated:
            viewer = 'off' if current_user.has_help_tips is False else 'user'
    except Exception as exc:
        app.logger.warning('Help icons left out: %s', exc)
    request_globals.iris_help_viewer = viewer
    return viewer


def _help_tip(key, target=None, cls=None):
    """{{ help_tip('common.tlp') }} / {{ help_tip('common.ioc_type', target='#ioc_type_id', cls='me-4') }}:
    the (i) button, or nothing for a viewer who is not shown it."""
    return icon_markup(key, _help_viewer(), target, cls)


def _help_assets():
    """What templates/includes/help_assets.html loads: the per-viewer config and
    the content-hashed glossary script, or nothing when no icon is drawn."""
    viewer = _help_viewer()
    if viewer not in ('user', 'guest'):
        return {'enabled': False}
    script = client_script(viewer)
    if viewer == 'guest':
        return {'enabled': True, 'config': {'viewer': 'guest'},
                'src': '/portal/help/glossary.js?v=' + script['hash']}
    return {'enabled': True,
            'config': {'viewer': 'user', 'glossary_url': GLOSSARY_PAGE, 'values_url': '/api/v2/help/values/'},
            'src': '/help/glossary.js?v=' + script['hash']}


@app.context_processor
def help_tips():
    """Callables, like top_strips: a template that draws no icon pays nothing."""
    return dict(help_tip=_help_tip, help_assets=_help_assets)


def _tutorial_assets():
    """templates/includes/tutorial_assets.html's data (iris-ng 2026-11-10): the signed-in user's running tutorial,
    embedded so the panel is there from the first frame on every page. {'enabled': False} for nobody signed in and
    for the guest portal. run None = no tutorial running; looked False = the read failed (the runner fetches)."""
    if _help_viewer() not in ('user', 'off'):
        return {'enabled': False}
    from app.blueprints.rest.v2.tutorials import viewer
    from app.business import tutorials as tb
    state = {'looked': True, 'run': None, 'csrf': ''}
    try:
        state['run'] = tb.run_state(viewer())
    except Exception as exc:  # noqa: BLE001 - a tutorial must not break a page
        db.session.rollback()
        app.logger.warning('Tutorial state not embedded: %s', exc)
        state['looked'] = False
    try:
        from flask_wtf.csrf import generate_csrf
        state['csrf'] = generate_csrf()
    except Exception:  # noqa: BLE001
        state['csrf'] = ''
    return {'enabled': True, 'state': state}


@app.context_processor
def tutorial_assets():
    return dict(tutorial_assets=_tutorial_assets)


def _settings_nav(cid):
    """includes/sidenav.html's Settings menu (business/settings_nav.py): the groups this user can open, the active
    item for this request's path (and Server settings' `?tab=`), whether Settings shows and opens."""
    from app import ac_current_user_has_permission as any_permission
    from app.business import settings_nav
    if not has_request_context() or not getattr(current_user, 'is_authenticated', False):
        return {'groups': [], 'show': False, 'open': False, 'active': None}
    return settings_nav.nav_state(request.path, request.args.get('tab'), cid,
                                  lambda *names: any_permission(*[Permissions[n] for n in names]))


def _run_menu_state(cid):
    """includes/case_shell.html's Run menus (run_menu.js): the Settings pages this user can open that add an entry to
    them (business/settings_nav.py RUN_SOURCES), and whether the user may run anything on the case - full access, as
    /dim/hooks/call asks."""
    from app.business import settings_nav
    from app.iris_engine.access_control.utils import ac_fast_check_current_user_has_case_access
    from app.models.authorization import CaseAccessLevel
    if not has_request_context() or not getattr(current_user, 'is_authenticated', False):
        return {'sources': [], 'can_run': False}
    try:
        can_run = bool(ac_fast_check_current_user_has_case_access(int(cid), [CaseAccessLevel.full_access]))
    except (TypeError, ValueError):
        can_run = False
    return {'sources': settings_nav.run_sources(_settings_nav(cid)), 'can_run': can_run}


@app.context_processor
def settings_nav_context():
    from app.business.settings_nav import icon_markup
    return dict(settings_nav=_settings_nav, settings_nav_icon=icon_markup, run_menu_state=_run_menu_state)


def _update_user_case_ctx():
    """
    Retrieve a list of cases for the case selector
    :return:
    """
    # Get all investigations not closed
    res = Cases.query.with_entities(
        Cases.name,
        Client.name,
        Cases.case_id,
        Cases.close_date) \
        .join(Cases.client) \
        .order_by(Cases.open_date) \
        .all()

    data = [row for row in res]

    if current_user and current_user.ctx_case:
        # If the current user have a current case,
        # Look for it in the fresh list. If not
        # exists then remove from the user context
        is_found = False
        for row in data:
            if row[2] == current_user.ctx_case:
                is_found = True
                break

        if not is_found:
            # The case does not exist,
            # Removes it from the context
            current_user.ctx_case = None
            current_user.ctx_human_case = "Not set"
            db.session.commit()

    app.jinja_env.globals.update({
        'cases_context_selector': data
    })

    return data
