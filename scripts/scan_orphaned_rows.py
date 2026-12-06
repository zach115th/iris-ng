#!/usr/bin/env python3
"""Find - and, when asked, delete - the asset and IOC rows that no case and no alert holds.

Before IRIS-NG-v2.44.0, deleting a case kept its assets once any alert in the database held an asset: they were only
cleared of their case. Deleting an alert kept its own IOCs, and the single-alert delete its assets too. Nothing
reaches such a row any more - no page, search, report or export shows it - but it keeps the deleted case's or alert's
asset names, IP addresses, descriptions and IOC values, and an asset or IOC type cannot be deleted while one uses it.
Since 2.44.0 deleting a case or an alert removes them; this script finds the ones an earlier release left behind.

Run it from the clone, inside the app container (the script is read from standard input, so it needs no mount):

  docker exec -i -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app \\
      python - [--examples N] [--show-values] [--delete] [--only asset:ID,ioc:ID,...] < scripts/scan_orphaned_rows.py

Without --delete it only reads: its database transaction is set READ ONLY before the first query and ends with a
rollback, and it runs the same on any release. Per kind it prints how many rows no case and no alert holds, which
tables still name them (read from the database's foreign keys), and the newest --examples of them (default 10): the
id, the type and, for an asset, the day it was added. Their names and values are printed only with --show-values.

A row that a comment still names is KEPT, by --delete too: a comment carries the id of the case it was written in,
so such a row is what a case delete that failed before 2.44.0 left of a case - KEPT lines name that case and whether
it still exists.

--delete deletes the rows found, KEPT ones aside, with every row that names them, in one transaction, through IRIS's
own delete functions (`app/datamgmt/object_cleanup.py`; an image before IRIS-NG-v2.44.0 lacks them and the script
stops, exit 2). Take a database dump first: `scripts/update.sh` keeps one in `backups/` at every update. --only
narrows the run to the rows it names; a named row that is not found by the scan is reported and left as it is.

Exit status: 0 no such row is left among those looked at, 1 at least one is left (a scan without --delete, or a KEPT
row), 2 the scan or the delete could not run (a delete that fails is rolled back whole).
"""
import argparse
import sys

sys.path.insert(0, "/iriswebapp")

KINDS = ("asset", "ioc")

# Per kind: the table, its key, the alert association naming it, the comment link naming it, the type join and what
# a row is called. Read with raw SQL so that a scan runs on any release.
SPEC = {
    "asset": {
        "table": "case_assets", "key": "asset_id",
        "alert_link": ("alert_assets_association", "asset_id"),
        "comment_link": ("asset_comments", "comment_asset_id"),
        "select": ("SELECT o.asset_id, t.asset_name, o.date_added, o.asset_name FROM case_assets o "
                   "LEFT JOIN assets_type t ON t.asset_id = o.asset_type_id"),
    },
    "ioc": {
        "table": "ioc", "key": "ioc_id",
        "alert_link": ("alert_iocs_association", "ioc_id"),
        "comment_link": ("ioc_comments", "comment_ioc_id"),
        "select": ("SELECT o.ioc_id, t.type_name, NULL, o.ioc_value FROM ioc o "
                   "LEFT JOIN ioc_type t ON t.type_id = o.ioc_type_id"),
    },
}


def parse_only(value):
    """'asset:12,ioc:34' -> {'asset': {12}, 'ioc': {34}}."""
    only = {kind: set() for kind in KINDS}
    for part in value.split(","):
        part = part.strip()
        if not part:
            continue
        kind, sep, ident = part.partition(":")
        if not sep or kind not in KINDS or not ident.strip().isdigit():
            raise argparse.ArgumentTypeError("--only takes asset:ID and ioc:ID, comma-separated: %r" % part)
        only[kind].add(int(ident))
    return only


def unheld_rows(db, text, kind, only):
    """The rows of a kind in no case that no alert holds, newest first: (id, type, added, value)."""
    spec = SPEC[kind]
    link_table, link_column = spec["alert_link"]
    sql = ("%s WHERE o.case_id IS NULL AND NOT EXISTS (SELECT 1 FROM %s x WHERE x.%s = o.%s)"
           % (spec["select"], link_table, link_column, spec["key"]))
    params = {}
    if only is not None:
        sql += " AND o.%s = ANY(:only)" % spec["key"]
        params["only"] = sorted(only[kind])
    return db.session.execute(text(sql + " ORDER BY o.%s DESC" % spec["key"]), params).fetchall()


def comment_holders(db, text, kind, ids):
    """{row id: [(case id, the case exists)]} for the rows among `ids` that a comment names."""
    link_table, link_column = SPEC[kind]["comment_link"]
    found = {}
    if not ids:
        return found
    rows = db.session.execute(text(
        "SELECT l.%s, c.comment_case_id, k.case_id IS NOT NULL FROM %s l "
        "JOIN comments c ON c.comment_id = l.comment_id LEFT JOIN cases k ON k.case_id = c.comment_case_id "
        "WHERE l.%s = ANY(:ids)" % (link_column, link_table, link_column)), {"ids": ids}).fetchall()
    for row_id, case_id, exists in rows:
        found.setdefault(row_id, set()).add((case_id, bool(exists)))
    return {k: sorted(v, key=lambda p: (p[0] is None, p[0])) for k, v in found.items()}


def references(db, text, kind, ids):
    """[(table, column, on delete, rows named)] for every single-column foreign key to the kind's table."""
    spec = SPEC[kind]
    out = []
    if not ids:
        return out
    fks = db.session.execute(text(
        "SELECT c.conrelid::regclass::text, quote_ident(a.attname), c.confdeltype FROM pg_constraint c "
        "JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] "
        "WHERE c.contype = 'f' AND c.confrelid = to_regclass(:t) AND array_length(c.conkey, 1) = 1 "
        "ORDER BY 1, 2"), {"t": "public." + spec["table"]}).fetchall()
    actions = {"a": "no action", "r": "restrict", "c": "cascade", "n": "set null", "d": "set default"}
    for table, column, action in fks:
        named = db.session.execute(text("SELECT count(DISTINCT %s) FROM %s WHERE %s = ANY(:ids)"
                                        % (column, table, column)), {"ids": ids}).scalar()
        out.append((table, column, actions.get(action, action), named))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--examples", type=int, default=10, help="how many rows of each kind to list (default 10)")
    ap.add_argument("--show-values", action="store_true", help="also print each listed row's name or value")
    ap.add_argument("--delete", action="store_true", help="delete the rows found (KEPT rows aside)")
    ap.add_argument("--only", type=parse_only, default=None, help="only these rows: asset:ID,ioc:ID,...")
    args = ap.parse_args()

    from sqlalchemy import text
    from app import app, db

    helpers = None
    if args.delete:
        try:
            from app.datamgmt import object_cleanup as helpers
        except ImportError:
            print("ERROR: --delete needs IRIS-NG-v2.44.0 or later (app/datamgmt/object_cleanup.py); nothing deleted",
                  file=sys.stderr)
            return 2

    left = 0
    with app.app_context():
        try:
            if args.delete:
                print("scan_orphaned_rows: --delete: the rows found are deleted in one transaction")
            else:
                db.session.execute(text("SET TRANSACTION READ ONLY"))
                print("scan_orphaned_rows: read-only (the transaction is READ ONLY)")
            plan = {}
            for kind in KINDS:
                spec = SPEC[kind]
                total = db.session.execute(text("SELECT count(*) FROM %s" % spec["table"])).scalar()
                rows = unheld_rows(db, text, kind, args.only)
                ids = [r[0] for r in rows]
                kept = comment_holders(db, text, kind, ids)
                print("%s: %d row(s) in no case that no alert holds, of %d %s row(s)%s"
                      % (kind, len(rows), total, spec["table"],
                         " (--only named %d)" % len(args.only[kind]) if args.only is not None else ""))
                if args.only is not None:
                    for missing in sorted(args.only[kind] - set(ids)):
                        print("  NOT FOUND %s %d: no such row, or a case or an alert holds it - left as it is"
                              % (kind, missing))
                for table, column, action, named in references(db, text, kind, ids):
                    if named:
                        print("  named by %s.%s (%s): %d" % (table, column, action, named))
                for row_id, holders in sorted(kept.items(), reverse=True):
                    print("  KEPT %s %d: a comment names it, written in %s" % (kind, row_id, ", ".join(
                        "case %s (%s)" % (case_id, "exists" if exists else "deleted") if case_id is not None
                        else "no case" for case_id, exists in holders)))
                for row_id, type_name, added, value in rows[:max(args.examples, 0)]:
                    line = "  %s %d  type %r" % (kind, row_id, type_name)
                    if added is not None:
                        line += "  added %s" % added.strftime("%Y-%m-%d")
                    if args.show_values:
                        line += "  %r" % (value or "")[:60]
                    print(line)
                if len(rows) > max(args.examples, 0):
                    print("  ... %d more" % (len(rows) - max(args.examples, 0)))
                plan[kind] = [i for i in ids if i not in kept]
                left += len(kept)
                if not args.delete:
                    left += len(plan[kind])

            if args.delete:
                asset_ids = helpers.unheld_asset_ids(plan["asset"])
                ioc_ids = helpers.unheld_ioc_ids(plan["ioc"])
                deleted_assets = helpers.delete_asset_rows(asset_ids)
                deleted_iocs = helpers.delete_ioc_rows(ioc_ids)
                db.session.commit()
                print("DELETED %d asset row(s) and %d IOC row(s), with the rows naming them" % (
                    deleted_assets, deleted_iocs))
                left += (len(plan["asset"]) - deleted_assets) + (len(plan["ioc"]) - deleted_iocs)
        finally:
            db.session.rollback()
    print("SUMMARY: %d row(s) in no case that no alert holds left among those looked at" % left)
    return 1 if left else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - the scan or the delete could not run: say so, exit 2
        print("ERROR: the scan could not run, nothing deleted: %s" % exc, file=sys.stderr)
        sys.exit(2)
