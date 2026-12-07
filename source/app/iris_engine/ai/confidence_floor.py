"""Settings -> AI's confidence threshold, read where IOCs a model found are added without an analyst's review:
mail triage's IOCs on an alert and the IOCs extracted when a working-timeline event is promoted (since
IRIS-NG-v2.44.3; before, nothing read the setting and both used a fixed 0.7). Notes extraction keeps its own 0.5:
an analyst accepts each of its IOCs."""
from sqlalchemy import text as sql_text

from app import db

DEFAULT_IOC_FLOOR = 0.7


def ioc_confidence_floor(default: float = DEFAULT_IOC_FLOOR) -> float:
    """The stored threshold when it is a number from 0 to 1, else ``default``. Read on its own connection (the
    workers call it too, and a failed read must not end the caller's transaction); never raises."""
    try:
        with db.engine.connect() as conn:
            value = conn.execute(sql_text(
                'SELECT ai_backend_confidence_threshold FROM server_settings ORDER BY id LIMIT 1')).scalar()
    except Exception:  # the database away: the fixed floor still works
        return default
    try:
        value = float(value)
    except (TypeError, ValueError):
        return default
    if value != value or value < 0 or value > 1:  # NaN, or out of range
        return default
    return value
