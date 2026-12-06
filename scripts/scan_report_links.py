#!/usr/bin/env python3
"""Find stored case content whose link text a .docx report printed wrongly before IRIS-NG-v2.42.0.

Before IRIS-NG-v2.42.0 the .docx report wrote the text of a Markdown link into the document as typed: a link's text
could carry Word markup into the document, and an '&' in it could damage the report (characters went missing). Since
2.42.0 a link's text is always text. This script lists the stored content a report from an earlier release would have
printed that way, so you can see whether anything relied on it and which cases' reports to look at again.

It reads every text field of the tables the .docx reports draw on - a case's own fields, its protagonists, customer
and tags, timeline events, IOCs, assets, tasks, notes, comments, evidence, the activity log, the executive summary and
user names (login, name, email; no secret field) - since a report template may print any of them as Markdown, and in
a JSON field (custom attributes, enrichment) every string inside it.

Run it from the clone, inside the app container (the script is read from standard input, so it needs no mount and
leaves no file behind; it reads the same on a release before 2.42.0 and after):

  docker exec -i -w /iriswebapp -e PYTHONPATH=/iriswebapp iriswebapp_app \\
      python - [--examples N] < scripts/scan_report_links.py

It only reads: its database transaction is set READ ONLY before the first query, and it ends with a rollback. Only
rows holding a ']' and a '<' or an '&' are parsed, with the Markdown parser the container has; a character reference
keeps its spelling, as the earlier releases read it ('&lt;' is not a '<'). FLAG lines name the field, the row, its
case and the start of each link text holding a '<' (IRIS's own link icon, `<i class="fa-..."></i>`, aside). INFO lines
(at most --examples, default 10) name link texts holding an '&' that is not one of the references '&amp;' '&lt;'
'&gt;' '&quot;' '&apos;' or a numeric one (those printed correctly). A link whose text holds formatting, code, an
image, an escaped character or an address failed the whole report before 2.42.0, so it printed nothing: it is counted
as "not printable", never flagged. Per field with rows to parse it prints the rows parsed, the links found and the
counts; the fields with none are named on one line.

Exit status: 0 nothing flagged, 1 at least one link text with a '<', 2 the scan could not run or a text could not be
read as Markdown.
"""
import argparse
import json
import re
import sys
import textwrap

sys.path.insert(0, "/iriswebapp")

# The only things a link's text could hold for a report before 2.42.0 to print it: anything else in it failed the
# report. Token class names, the same in mistletoe 0.7 and 1.x.
PRINTABLE_LINK_PARTS = ("RawText", "LineBreak")

# An '&' that is not an XML character reference: such an '&' in a link's text damaged the report.
DAMAGING_AMPERSAND = re.compile(r"&(?!(?:amp|lt|gt|quot|apos|#[0-9]+|#[xX][0-9a-fA-F]+);)")

# IRIS's own link icon, written whole by the Copy link buttons, the note IOC links and alert escalation
# (`[<i class="fa-solid fa-tag"></i> ...](...)`): a report printed such a link without it, so it is no finding.
IRIS_LINK_ICON = re.compile(r"""<i class=(["'])[A-Za-z0-9 _-]*\1></i>""")

# Stands in for the '&' of a character reference while a parser that decodes them reads the text, so that each
# reference keeps its spelling (a reversed question mark: punctuation, as '&' is, so emphasis is read the same). A
# backslash-escaped '&' stays as it is: both parsers read it as an escape.
AMPERSAND_STAND_IN = "⸮"
REFERENCE_AMPERSAND = re.compile(r"(?<!\\)&(?=#[0-9]{1,7};|#[xX][0-9a-fA-F]{1,6};|[A-Za-z][A-Za-z0-9]{1,31};)")

# Columns never read, whatever the table: secrets, not content.
SECRET_COLUMN_WORDS = ("password", "secret", "api_key", "token", "webauthn", "credential")


def text_columns(model, only=None):
    """The names of a model's string and JSON columns, never a secret-named one; `only` narrows them to those
    names."""
    from sqlalchemy import JSON, String, inspect
    names = []
    for attr in inspect(model).column_attrs:
        if not isinstance(attr.columns[0].type, (String, JSON)):
            continue
        if only is not None and attr.key not in only:
            continue
        if any(word in attr.key.lower() for word in SECRET_COLUMN_WORDS):
            continue
        names.append(attr.key)
    return names


def stored_sources():
    """(label, model, column, row filter or None, case column or None) for every text column of the tables the .docx
    reports draw on; the columns are read from the models, so a field added later is scanned too."""
    from sqlalchemy import inspect
    from app.models.authorization import User
    from app.models.cases import CaseProtagonist, Cases, CasesEvent
    from app.models.models import (CaseAiArtifact, CaseAssets, CaseReceivedFile, CaseTasks, Client, Comments, Ioc,
                                   Notes, Tags, UserActivity)

    # The executive summary the report prints is the newest 'case_summary' artifact's (edited) content.
    only = {
        User: ("user", "name", "email"),
        CaseAiArtifact: ("content", "edited_content"),
    }
    row_filter = {CaseAiArtifact: CaseAiArtifact.kind == "case_summary"}
    sources = []
    for model in (Cases, CaseProtagonist, Client, Tags, User, CasesEvent, Ioc, CaseAssets, CaseTasks, Notes, Comments,
                  CaseReceivedFile, UserActivity, CaseAiArtifact):
        mapper = inspect(model)
        case_attr = next((getattr(model, name) for name in ("case_id", "note_case_id", "task_case_id",
                                                            "comment_case_id") if name in mapper.column_attrs), None)
        for name in text_columns(model, only.get(model)):
            sources.append(("%s.%s" % (model.__tablename__, name), model, getattr(model, name),
                            row_filter.get(model), case_attr))
    return sources


def strings_in(value):
    """Every string a stored value holds: the value itself, or, when it is JSON (custom attributes, enrichment, a
    text column holding JSON), every string inside it."""
    if value is None:
        return
    if isinstance(value, (dict, list)):
        items = value.values() if isinstance(value, dict) else value
        for v in items:
            yield from strings_in(v)
        return
    if not isinstance(value, str):
        return
    s = value.lstrip()
    if s[:1] in ("{", "["):
        try:
            parsed = json.loads(value)
        except ValueError:
            parsed = None
        if isinstance(parsed, (dict, list)):
            yield from strings_in(parsed)
            return
    yield value


def holds_markup(link_text):
    """Whether a link's text holds a '<' other than IRIS's own link icon."""
    return "<" in IRIS_LINK_ICON.sub("", link_text)


def holds_damaging_ampersand(link_text):
    return DAMAGING_AMPERSAND.search(link_text) is not None


_decodes_references = None


def parser_decodes_references():
    """Whether the installed Markdown parser turns '&amp;' into '&' (mistletoe 1.x does, 0.7 does not)."""
    global _decodes_references
    if _decodes_references is None:
        found = link_texts("[&amp;](https://example.org/)", keep_references=False)
        _decodes_references = bool(found) and found[0][0] == "&"
    return _decodes_references


def link_texts(text, keep_references=True):
    """(text, printable) for every link the Markdown parser finds in a text: the link's text as the report wrote it,
    and whether a report before 2.42.0 could print the link at all."""
    from mistletoe import Document

    stand_in = keep_references and AMPERSAND_STAND_IN not in text and parser_decodes_references()
    if stand_in:
        text = REFERENCE_AMPERSAND.sub(AMPERSAND_STAND_IN, text)
    found = []

    def walk(token):
        kids = list(getattr(token, "children", None) or [])
        if type(token).__name__ == "Link":
            parts = []
            for kid in kids:
                name = type(kid).__name__
                if name == "RawText":
                    parts.append(kid.content)
                elif name == "LineBreak":
                    parts.append("\n")
            link_text = "".join(parts)
            if stand_in:
                link_text = link_text.replace(AMPERSAND_STAND_IN, "&")
            found.append((link_text, all(type(kid).__name__ in PRINTABLE_LINK_PARTS for kid in kids)))
        header = getattr(token, "header", None)  # a table's header row is not among its children
        if header is not None and not isinstance(header, str):
            walk(header)
        for kid in kids:
            walk(kid)

    walk(Document(text))
    return found


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--examples", type=int, default=10,
                    help="how many link texts with an '&' to show (default 10)")
    args = ap.parse_args()

    from sqlalchemy import Text, cast, inspect, or_, text
    from app import app, db

    flagged = damaging = unprintable = unreadable = rows_read = 0
    flagged_rows = set()
    nothing_to_parse = []
    shown = 0
    with app.app_context():
        try:
            db.session.execute(text("SET TRANSACTION READ ONLY"))
            print("scan_report_links: read-only (the transaction is READ ONLY)")
            for label, model, column, row_filter, case_attr in stored_sources():
                pk = inspect(model).primary_key[0]
                as_text = cast(column, Text)
                q = db.session.query(pk, case_attr if case_attr is not None else pk, column).filter(
                    as_text.like("%]%"), or_(as_text.like("%<%"), as_text.like("%&%")))
                if row_filter is not None:
                    q = q.filter(row_filter)
                n_rows = n_links = n_flag = n_amp = n_unprintable = 0
                for row_id, case_id, value in q.yield_per(500):
                    rows_read += 1
                    n_rows += 1
                    where = "%s %s=%s%s" % (label, pk.name, row_id,
                                            " (case %s)" % case_id if case_attr is not None else "")
                    for s in strings_in(value):
                        if "]" not in s:
                            continue
                        try:
                            links = link_texts(s)
                        except Exception as exc:  # noqa: BLE001 - one text the parser refuses is reported, not fatal
                            unreadable += 1
                            print("WARN %s: a text could not be read as Markdown (%s)" % (where, type(exc).__name__))
                            continue
                        for link_text, printable in links:
                            n_links += 1
                            if not printable:
                                n_unprintable += 1
                                continue
                            if holds_markup(link_text):
                                n_flag += 1
                                flagged_rows.add((label, row_id))
                                print("FLAG %s: a link's text holds '<': %r" % (where, link_text[:100]))
                            if holds_damaging_ampersand(link_text):
                                n_amp += 1
                                if shown < args.examples:
                                    shown += 1
                                    print("INFO %s: a link's text holds an '&': %r" % (where, link_text[:100]))
                if n_rows:
                    print("  %-40s rows parsed %6d   links %6d   with '<' %4d   with '&' %4d   not printable %4d"
                          % (label, n_rows, n_links, n_flag, n_amp, n_unprintable))
                else:
                    nothing_to_parse.append(label)
                flagged += n_flag
                damaging += n_amp
                unprintable += n_unprintable
        finally:
            db.session.rollback()
    if nothing_to_parse:
        print(textwrap.fill("no row to parse (none holds a ']' and a '<' or an '&') in %d field(s): %s" % (
            len(nothing_to_parse), ", ".join(nothing_to_parse)), width=118, initial_indent="  ",
            subsequent_indent="    "))
    print("SUMMARY: %d link text(s) with '<' in %d row(s); %d link text(s) with an '&' a report printed wrongly "
          "before 2.42.0; %d link(s) a report before 2.42.0 could not print; %d text(s) not readable as Markdown; "
          "%d row(s) parsed" % (flagged, len(flagged_rows), damaging, unprintable, unreadable, rows_read))
    if flagged:
        return 1
    return 2 if unreadable else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - the scan could not run: say so, exit 2
        print("ERROR: the scan could not run: %s" % exc, file=sys.stderr)
        sys.exit(2)
