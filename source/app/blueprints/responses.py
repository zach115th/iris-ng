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
import datetime
import decimal
import json
import uuid

from flask import render_template
from flask import request
from sqlalchemy.exc import DataError
from sqlalchemy.orm import DeclarativeMeta

from app import TEMPLATE_PATH
from app import app
from app import db
from app.iris_engine.utils.db_errors import is_number_out_of_range


# Set basic 404
@app.errorhandler(404)
def page_not_found(e):
    # note that we set the 404 status explicitly
    if request.content_type and 'application/json' in request.content_type:
        return response_error("Resource not found", status=404)

    return render_template('pages/error-404.html', template_folder=TEMPLATE_PATH), 404


# iris-ng (backlog #66, 2.43.2): a number past what its column holds - over 2**31 - 1 on an integer column, over
# 2**63 - 1 on a bigint one, in a path, a query (?cid=) or a body - names nothing that can exist. PostgreSQL refuses it
# (SQLSTATE 22003, numeric_value_out_of_range) and the request answered 500; it answers 404 now, as an id that names
# nothing does. Any other DataError is raised again: a 500, as before.
@app.errorhandler(DataError)
def number_out_of_range(e):
    if not is_number_out_of_range(e):
        raise e
    db.session.rollback()
    app.logger.warning('A number past its column\'s range: %s %s answered 404', request.method, request.path)
    if request.path.startswith('/api/v2/'):
        return response(404)  # the v2 API's own not-found reply (response_api_not_found)
    view = app.view_functions.get(request.endpoint)
    if view is not None and view.__module__.startswith('app.blueprints.rest.'):
        return response_error("Resource not found", status=404)
    return page_not_found(e)


def response(status, data=None):
    if data is not None:
        data = json.dumps(data, cls=AlchemyEncoder)
    return app.response_class(response=data, status=status, mimetype='application/json')


def response_error(msg, data=None, status=400):
    content = {
        'status': 'error',
        'message': msg,
        'data': data if data is not None else []
    }
    return response(status, data=content)


def response_success(msg='', data=None):
    content = {
        "status": "success",
        "message": msg,
        "data": data if data is not None else []
    }
    return response(200, data=content)


class AlchemyEncoder(json.JSONEncoder):

    def default(self, obj):
        if isinstance(obj.__class__, DeclarativeMeta):
            # an SQLAlchemy class
            fields = {}
            for field in [x for x in dir(obj) if not x.startswith('_') and x != 'metadata'
                                                 and x != 'query' and x != 'query_class']:
                data = obj.__getattribute__(field)
                try:
                    json.dumps(data)  # this will fail on non-encodable values, like other classes
                    fields[field] = data
                except TypeError:
                    fields[field] = None
            # a json-encodable dict
            return fields

        if isinstance(obj, decimal.Decimal):
            return str(obj)

        if isinstance(obj, datetime.datetime) or isinstance(obj, datetime.date):
            return obj.isoformat()

        if isinstance(obj, uuid.UUID):
            return str(obj)

        else:
            if obj.__class__ == bytes:
                # Previously pickle.load(obj) with a str(obj) fallback. load()
                # takes a file object, so on bytes it always raised and the
                # fallback always ran -- the branch was inert by accident.
                # Do NOT "correct" this to pickle.loads(): that would
                # deserialise arbitrary bytes while encoding an API response.
                return str(obj)

        return json.JSONEncoder.default(self, obj)
