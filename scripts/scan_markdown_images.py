#!/usr/bin/env python3
"""Find stored Markdown whose image address holds a double quote.

Before IRIS-NG-v2.37.1 the server-side Markdown renderer wrote an image's
address into the page as typed, so a double quote in it ended the src
attribute and could start another one, such as an event handler:
`![x](a"onerror="...)`. The pages that show this Markdown (an alert's
description and note, a case's description, closing note and executive
summary, war-room notes, SitReps, decisions, Board notes and the room
summary, the IOC correlation drawer's note excerpts) insert it as HTML.
Since 2.37.1 the address is escaped as one attribute value. This script lists
what was stored before the fix, so you can see whether anything relied on it.

Run it from the clone, inside the app container (the script is read from
standard input, so it needs no mount and leaves no file behind):

  docker exec -i -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app \\
      python - [--examples N] < scripts/scan_markdown_images.py

It only reads: its database transaction is set READ ONLY before the first
query, and it ends with a rollback. It prints, per stored field, how many rows
hold an image, their image addresses (each address once per row, a table's
header row included) and how many of them hold a double quote (FLAG lines
name the table, the row and the start of the address), and how many addresses
2.37.1 now writes percent-encoded (non-ASCII letters, a space inside <...>,
`|`, `^`, a backtick: the browser encodes these itself when it fetches, so the
image is the same). Exit status: 0 nothing flagged, 1 at least one address
with a quote, 2 the scan could not run.
"""
import argparse
import html
import json
import sys
from urllib.parse import quote

sys.path.insert(0, "/iriswebapp")

# The characters 2.37.1 leaves unquoted in an image's address (RFC 3986's reserved characters plus '%').
URI_SAFE_CHARACTERS = ":/?#[]@!$&'()*+,;=%"


def stored_sources():
    """(label, model, column name) for every stored field a server-rendered Markdown surface reads."""
    from app.models.alerts import Alert
    from app.models.cases import Cases
    from app.models.models import (AiArtifact, CaseAiArtifact, Notes, SitRep, WarRoomBoard, WarRoomDecision,
                                   WarRoomNote)
    return [
        ("alerts.alert_description", Alert, "alert_description"),
        ("alerts.alert_note", Alert, "alert_note"),
        ("cases.description", Cases, "description"),
        ("cases.closing_note", Cases, "closing_note"),
        ("notes.note_content", Notes, "note_content"),
        ("war_room_note.content", WarRoomNote, "content"),
        ("sitrep.content", SitRep, "content"),
        ("war_room_decision.rationale", WarRoomDecision, "rationale"),
        ("war_room_board.widgets", WarRoomBoard, "widgets"),
        ("case_ai_artifact.content", CaseAiArtifact, "content"),
        ("case_ai_artifact.edited_content", CaseAiArtifact, "edited_content"),
        ("ai_artifact.content", AiArtifact, "content"),
        ("ai_artifact.edited_content", AiArtifact, "edited_content"),
    ]


def strings_in(value):
    """Every string a stored value holds: the value itself, and when it is JSON (a Board's widgets, an AI
    artifact's structured content) every string inside it."""
    if value is None:
        return
    if isinstance(value, (dict, list)):
        items = value.values() if isinstance(value, dict) else value
        for v in items:
            yield from strings_in(v)
        return
    if not isinstance(value, str):
        return
    yield value
    s = value.lstrip()
    if s[:1] in ("{", "["):
        try:
            parsed = json.loads(value)
        except ValueError:
            return
        yield from strings_in(parsed)


def image_addresses(text):
    """The address of every image the Markdown parser finds in a text (reference-style images resolved)."""
    from mistletoe import Document
    from mistletoe.span_token import Image

    found = []

    def walk(token):
        if isinstance(token, Image):
            found.append(token.src)
        header = getattr(token, "header", None)  # a table's header row is not among its children
        if header is not None:
            walk(header)
        for child in getattr(token, "children", None) or []:
            walk(child)

    walk(Document(text))
    return found


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--examples", type=int, default=10, help="how many re-encoded addresses to show (default 10)")
    args = ap.parse_args()

    from sqlalchemy import Text, cast, inspect, text
    from app import app, db

    flagged = reencoded = images = rows_read = 0
    flagged_rows = set()
    shown = 0
    with app.app_context():
        try:
            db.session.execute(text("SET TRANSACTION READ ONLY"))
            print("scan_markdown_images: read-only (the transaction is READ ONLY)")
            for label, model, column_name in stored_sources():
                pk = inspect(model).primary_key[0]
                column = getattr(model, column_name)
                q = db.session.query(pk, column).filter(cast(column, Text).like("%![%"))
                n_rows = n_images = n_flag = n_re = 0
                for row_id, value in q.yield_per(500):
                    rows_read += 1
                    # A JSON value is read whole and string by string, so one image can be found twice: each address
                    # is counted once per row.
                    addresses = []
                    for s in strings_in(value):
                        if "![" in s:
                            addresses.extend(image_addresses(s))
                    addresses = list(dict.fromkeys(addresses))
                    n_rows += 1 if addresses else 0
                    for src in addresses:
                        n_images += 1
                        if '"' in src:
                            n_flag += 1
                            flagged_rows.add((label, row_id))
                            print("FLAG %s %s=%s: an image address holds a quote: %r" % (
                                label, pk.name, row_id, src[:100]))
                        decoded = html.unescape(src)
                        if quote(decoded, safe=URI_SAFE_CHARACTERS) != decoded:
                            n_re += 1
                            if shown < args.examples and '"' not in src:
                                shown += 1
                                print("INFO %s %s=%s: written percent-encoded since 2.37.1: %r -> %r" % (
                                    label, pk.name, row_id, decoded[:80],
                                    quote(decoded, safe=URI_SAFE_CHARACTERS)[:100]))
                print("  %-34s rows with an image %6d   addresses %6d   with a quote %4d   percent-encoded %4d"
                      % (label, n_rows, n_images, n_flag, n_re))
                images += n_images
                flagged += n_flag
                reencoded += n_re
        finally:
            db.session.rollback()
    print("SUMMARY: %d image address(es) with a quote in %d row(s); %d image address(es) in all; %d written "
          "percent-encoded since 2.37.1; %d row(s) read" % (flagged, len(flagged_rows), images, reencoded, rows_read))
    return 1 if flagged else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - the scan could not run: say so, exit 2
        print("ERROR: the scan could not run: %s" % exc, file=sys.stderr)
        sys.exit(2)
