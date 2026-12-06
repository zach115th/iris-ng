"""Database errors a code path needs to tell apart (iris-ng, backlog #66, 2.43.2).

Pure module (SQLAlchemy only), so the business layer can use it as well as the blueprints.
"""
from sqlalchemy.exc import DataError

# PostgreSQL's numeric_value_out_of_range: a number past what its column holds (over 2**31 - 1 on an integer column,
# over 2**63 - 1 on a bigint one). Such an id names nothing that can exist; blueprints/responses.py answers it 404.
NUMERIC_VALUE_OUT_OF_RANGE = '22003'


def sqlstate(exc):
    """The SQLSTATE of the driver's error a SQLAlchemy error wraps (psycopg 3's .sqlstate), else None."""
    return getattr(getattr(exc, 'orig', None), 'sqlstate', None)


def is_number_out_of_range(exc):
    """True for the database's refusal of a number past its column. A code path that catches every exception lets
    this one through, so the handler in blueprints/responses.py answers it (404) - not a 500, and not the error's
    text."""
    return isinstance(exc, DataError) and sqlstate(exc) == NUMERIC_VALUE_OUT_OF_RANGE
