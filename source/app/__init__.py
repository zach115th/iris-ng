#  IRIS Source Code
#  Copyright (C) 2021 - Airbus CyberSecurity (SAS)
#  ir@cyberactionlab.net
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
import collections
import json
import logging as logger
import os
import sys
import urllib.parse
from flask import Flask
from flask import request
from flask import session
from flask_caching import Cache

from flask_login import LoginManager
from flask_marshmallow import Marshmallow
from flask_socketio import SocketIO, Namespace
from flask_sqlalchemy import SQLAlchemy
from functools import partial

from werkzeug.middleware.proxy_fix import ProxyFix

from app.configuration import PG_CONNECT_ARGS
from app.iris_engine.tasker.celery import make_celery
from app.iris_engine.access_control.oidc_handler import get_oidc_client
from app.iris_engine.access_control.password_hash import PasswordHasher
from app.iris_engine.utils.text_comparisons import keep_column_type_for_text

# Text compared with an integer, numeric or date / time column keeps the column's type, as psycopg2 let PostgreSQL
# read it: the legacy forms send every id as text (iris_engine/utils/text_comparisons.py).
keep_column_type_for_text()


class ReverseProxied(object):
    def __init__(self, flask_app):
        self._app = flask_app

    def __call__(self, environ, start_response):
        scheme = environ.get('HTTP_X_FORWARDED_PROTO', None)
        if scheme is not None:
            environ['wsgi.url_scheme'] = scheme
        return self._app(environ, start_response)


class AlertsNamespace(Namespace):
    pass


APP_PATH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE_PATH = os.path.join(APP_PATH, 'templates/')

# Grabs the folder where the script runs.
basedir = os.path.abspath(os.path.dirname(__file__))
LOG_FORMAT = '%(asctime)s :: %(levelname)s :: %(module)s :: %(funcName)s :: %(message)s'
LOG_TIME_FORMAT = '%Y-%m-%d %H:%M:%S'

logger.basicConfig(level=logger.INFO, format=LOG_FORMAT, datefmt=LOG_TIME_FORMAT)

app = Flask(__name__, static_folder='../static')

# CORS(app,
#      supports_credentials=True,
#      resources={r"/api/*": {"origins": ["http://127.0.0.1:5137", "http://localhost:5173"]}})


def ac_current_user_has_permission(*permissions):
    """
    Return True if current user has permission
    """
    for permission in permissions:

        if ('permissions' in session and
                session['permissions'] & permission.value == permission.value):
            return True

    return False


app.jinja_env.filters['unquote'] = lambda u: urllib.parse.unquote(u)
app.jinja_env.filters['tojsonsafe'] = lambda u: json.dumps(u, indent=4, ensure_ascii=False)
app.jinja_env.filters['tojsonindent'] = lambda u: json.dumps(u, indent=4)
app.jinja_env.filters['escape_dots'] = lambda u: u.replace('.', '[.]')
app.jinja_env.globals.update(user_has_perm=ac_current_user_has_permission)
app.jinja_options["autoescape"] = lambda _: True
app.jinja_env.autoescape = True

app.config.from_object('app.configuration.Config')
app.config.update(
    SESSION_COOKIE_SECURE=True,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE='Lax'
)

cache = Cache(app)

SQLALCHEMY_ENGINE_OPTIONS = {
    "json_deserializer": partial(json.loads, object_pairs_hook=collections.OrderedDict),
    "pool_pre_ping": True,
    "connect_args": dict(PG_CONNECT_ARGS),
}

# Fork-safety for celery prefork workers (load-bearing). Celery's default
# prefork pool fork()s N children that all inherit the parent process's
# SQLAlchemy QueuePool — and the live database connection fds inside it.
# Postgres connections are NOT fork-safe: when sibling children run tasks
# concurrently they corrupt each other's protocol state on a shared fd, and a
# commit (even core task_hook_wrapper's own at module_handler.py:465) fails with
# `(psycopg2.DatabaseError) error with status PGRES_TUPLES_OK and no message
# from the libpq` (psycopg2's message; the driver is psycopg 3 now, and the fork hazard
# is the same). `pool_pre_ping` does NOT save this — the ping's own SELECT 1
# trips the same corruption — and a per-fork `engine.dispose()` is racy under
# concurrency because the children still share one QueuePool object.
# The robust, canonical fix is NullPool in worker processes: every checkout
# opens a brand-new connection and closes it on return, so nothing is pooled or
# inherited across fork(). Detected via the celery `worker` argv (the web/app
# process keeps the QueuePool — NullPool there would open a connection per
# request). See:
# https://docs.sqlalchemy.org/en/20/core/pooling.html#using-connection-pools-with-multiprocessing-or-os-fork
if "worker" in sys.argv:
    from sqlalchemy.pool import NullPool
    SQLALCHEMY_ENGINE_OPTIONS["poolclass"] = NullPool
    # pool_size / max_overflow are invalid for NullPool; pre_ping is harmless
    # but unnecessary when every connection is brand-new.
    SQLALCHEMY_ENGINE_OPTIONS.pop("pool_pre_ping", None)

db = SQLAlchemy(app, engine_options=SQLALCHEMY_ENGINE_OPTIONS)  # flask-sqlalchemy

bc = PasswordHasher(app)  # bcrypt, first 72 bytes (iris_engine/access_control/password_hash.py)

lm = LoginManager()  # flask-loginmanager
lm.init_app(app)  # init the login manager

ma = Marshmallow(app) # Init marshmallow

celery = make_celery(app)

# store = HttpExposedFileSystemStore(
#     path='images',
#     prefix='/static/assets/images/'
# )

#app.wsgi_app = store.wsgi_middleware(app.wsgi_app)

# Same-origin only unless an operator opted in (see CORS_ALLOWED_ORIGINS). The
# previous "*" let any site open a socket to this namespace. Passing None is
# identical to omitting the argument: engineio then allows the request's own
# origin, built from its scheme and Host.
socket_io = SocketIO(app, cors_allowed_origins=app.config.get('CORS_ALLOWED_ORIGINS') or None)

# ProxyFix goes OUTSIDE the socket.io middleware SocketIO() just installed, so
# engineio sees the scheme nginx (or an Ingress) received: X-Forwarded-Proto
# from the one proxy in front of the app. With ProxyFix inside it, engineio saw
# the plain http of the proxied hop and, since python-engineio 4.16.0 (which no
# longer reads X-Forwarded-* by itself), refused the browser's own https origin.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

alerts_namespace = AlertsNamespace('/alerts')
socket_io.on_namespace(alerts_namespace)

oidc_client = None
if app.config.get('AUTHENTICATION_TYPE') == "oidc":
    oidc_client = get_oidc_client(app)

@app.teardown_appcontext
def shutdown_session(exception=None):
    db.session.remove()

@app.after_request
def after_request(response):
    # No CORS headers unless an operator has opted in -- see CORS_ALLOWED_ORIGINS
    # in configuration.py for why the previous unconditional wildcard was wrong.
    allowed_origins = app.config.get('CORS_ALLOWED_ORIGINS') or []
    if not allowed_origins:
        return response

    # Echo the caller's own origin rather than `*`. A wildcard is incompatible
    # with Access-Control-Allow-Credentials (browsers drop the credentials), so
    # echoing the matched origin is the only form that actually works.
    origin = request.headers.get('Origin')
    if origin and origin in allowed_origins:
        response.headers.add('Access-Control-Allow-Origin', origin)
        response.headers.add('Access-Control-Allow-Credentials', 'true')
        response.headers.add('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        response.headers.add('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')

    # Always vary on Origin once the response can differ by it, or a shared cache
    # may serve one origin's allowed response to another.
    response.headers.add('Vary', 'Origin')

    return response


from app.views import register_blusprints
from app.views import load_user
from app.views import load_user_from_request

register_blusprints(app)

from app.blueprints import request_limits  # noqa: E402,F401 - iris-ng (H8): the body size limits and the 413 reply

from app.post_init import run_post_init

try:

    run_post_init(development=app.config['DEVELOPMENT'])

except Exception as e:
    app.logger.exception('Post init failed. IRIS not started')
    raise e

lm.user_loader(load_user)
lm.request_loader(load_user_from_request)
