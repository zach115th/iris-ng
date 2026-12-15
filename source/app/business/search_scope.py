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

"""The cases Search covers, and the cases one search is narrowed to (iris-ng 2026-12-15).

Search is not limited by case access - the maintainer's decision of 2026-10-30: it covers every case on the server.
The search itself (`POST /search`) and its case picker (`GET /search/cases`) both read `searchable_cases_condition()`,
so limiting Search one day is a change to that one function, and the picker offers what the search then covers.
"""

from sqlalchemy import and_
from sqlalchemy import case as sa_case
from sqlalchemy import desc
from sqlalchemy import or_
from sqlalchemy import true

from app.models.cases import Cases
from app.models.models import Client

# the picker's answer, at most (typing narrows it)
SEARCH_CASES_MAX = 100
# the cases one search may be narrowed to, at most
SEARCH_CASE_IDS_MAX = 200
# what the picker's search text may be, at most
SEARCH_CASES_QUERY_MAX = 200
# case ids are int4
_ID_MAX = 2147483647


def searchable_cases_condition(user_id):
    """The cases a search by `user_id` covers: every case on the server (2026-10-30). The one place to narrow it."""
    return true()


def parse_case_ids(value):
    """`case_ids` from a search request. Absent, null or an empty list = no narrowing (None). Otherwise a list of
    whole numbers from 1 to 2^31-1, at most SEARCH_CASE_IDS_MAX, returned without duplicates in their order. Raises
    ValueError with a message for the caller; a bool is no number here (Python counts True as 1)."""
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError('case_ids must be a list of case numbers.')
    out = []
    for v in value:
        if isinstance(v, bool) or not isinstance(v, int) or not 1 <= v <= _ID_MAX:
            raise ValueError('case_ids must hold case numbers only.')
        if v not in out:
            out.append(v)
    if len(out) > SEARCH_CASE_IDS_MAX:
        raise ValueError('A search can be narrowed to at most %d cases.' % SEARCH_CASE_IDS_MAX)
    return out or None


def case_scope_condition(case_ids):
    """The narrowing of one search: every case when `case_ids` is None, else those cases."""
    if case_ids is None:
        return true()
    return Cases.case_id.in_(case_ids)


def search_condition(user_id, case_ids):
    """What every search query filters on: the cases Search covers, narrowed to `case_ids` when given."""
    return and_(searchable_cases_condition(user_id), case_scope_condition(case_ids))


def _like(text):
    return text.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')


def _row(r):
    return {'case_id': r.case_id, 'name': r.name, 'customer_name': r.customer_name, 'closed': r.close_date is not None}


def _case_rows(user_id):
    return Cases.query.with_entities(
        Cases.case_id, Cases.name, Cases.close_date, Client.name.label('customer_name')
    ).join(
        Client, Client.client_id == Cases.client_id
    ).filter(
        searchable_cases_condition(user_id)
    )


def search_cases_for_picker(q, user_id, limit=SEARCH_CASES_MAX):
    """The cases the picker offers for `q`: a name, SOC ID or customer containing it (`%` and `_` are plain
    characters here), or the case whose number it is (`30` or `#30`, listed first). Open cases before closed ones,
    newest first. Every case when `q` is empty."""
    query = _case_rows(user_id)
    exact = None
    q = (q or '').strip()[:SEARCH_CASES_QUERY_MAX]
    if q:
        like = '%' + _like(q) + '%'
        conds = [Cases.name.ilike(like, escape='\\'), Cases.soc_id.ilike(like, escape='\\'),
                 Client.name.ilike(like, escape='\\')]
        digits = q[1:] if q.startswith('#') else q
        if digits.isdigit() and digits.isascii() and 1 <= int(digits) <= _ID_MAX:
            exact = int(digits)
            conds.append(Cases.case_id == exact)
        query = query.filter(or_(*conds))
    order = [Cases.close_date.isnot(None), desc(Cases.case_id)]
    if exact is not None:
        order.insert(0, sa_case((Cases.case_id == exact, 0), else_=1))
    return [_row(r) for r in query.order_by(*order).limit(limit).all()]


def search_case_brief(case_id, user_id):
    """One case as the picker lists it, or None when it is not one Search covers (or does not exist)."""
    if not isinstance(case_id, int) or isinstance(case_id, bool):
        return None
    r = _case_rows(user_id).filter(Cases.case_id == case_id).first()
    return _row(r) if r else None
