"""Markdown rendering that is safe to inject into the DOM.

`mistletoe.markdown()` implements CommonMark, which passes raw HTML through
verbatim -- `<img src=x onerror=...>` in a note survives rendering and executes
in the analyst's browser. Any surface that renders analyst-supplied markdown and
injects the result as HTML must use `render_markdown_safe()` instead.

Why a renderer subclass rather than a sanitiser library: mistletoe's own
`process_html_tokens=False` makes raw HTML plain text, which the renderer then
escapes like any other text, and keeps tables / lists / code intact; a sanitiser
would be one more dependency. With HTML tokens off this renderer also adds no
token type to mistletoe's registry, which is shared by every renderer in the
process: the .docx report's renderer (source/docx_generator/) registers none
either, so neither can see the other's tokens while both run (with 0.7.2, an
HTML token met by the report renderer was a KeyError).
"""

import html
import re

from mistletoe import Document, block_token, span_token
from mistletoe.html_renderer import HtmlRenderer

# The schemes a link may carry; a link with no scheme (a relative path, a query or a fragment) is kept too.
_ALLOWED_SCHEMES = ('http', 'https', 'mailto')
_SCHEME = re.compile(r'^([a-z][a-z0-9+.\-]*):')
# An HTML character reference as CommonMark reads one (mistletoe's own rule while it parses): it ends with `;`.
_COMMONMARK_CHARREF = re.compile(r'&(?:#[0-9]{1,7};|#[xX][0-9a-fA-F]{1,6};|[^\t\n\f <&#;]{1,32};)')

# An image with the size suffix the old browser editor understood, ` =WxH` before the closing parenthesis (IRIS's
# pasted images and the datastore's copy link wrote `=100%x40%`, `=60%x40%`, `=40%x40%`): CommonMark reads it as
# text. The suffix is dropped, so the image is an image drawn at its usual size. Each side is `*` or a number with an
# optional unit; a title may follow.
# Found in one pass: the pattern `!\[[^\]\n]*\]\(...` started again at every `![` and read on to the
# next `]` or line break, a time growing with the square of a line full of `![`. Each `![` is found by str.find, its
# alt text ends at the first `]` or line break, and the rest is matched from there by _SIZED_IMAGE_REST.
_ALT_END = re.compile(r'[\]\n]')
_SIZED_IMAGE_REST = re.compile(
    r'\]\((?P<url>[^\s()]+) =[*\d.]+[A-Za-z%]{0,4}x[*\d.]+[A-Za-z%]{0,4}(?P<tail>(?:[ \t]+"[^"\n]*")?\))')
# Telling which suffixes sit in code: each suffix's `=` is replaced by two characters of the private use area that
# number it, and the text is read once (a text that holds such a character already is not marked). Removing one suffix
# at a time and reading the whole text again for each took about 11 s for 400 images, one of them in code.
_MARK_FIRST = 0xE000
_MARK_SPAN = 0x1900
_MARK = re.compile('[\ue000-\uf8ff]{2}')
_PRIVATE_USE = re.compile('[\ue000-\uf8ff]')
# Removing one suffix at a time stays only as the last resort, for at most this many images.
_ONE_AT_A_TIME_LIMIT = 16


def _code_texts(text):
    """The text of every piece of code mistletoe reads in a Markdown text - code spans, fenced and indented code
    blocks - in order."""
    found = []

    def walk(token):
        if isinstance(token, (span_token.InlineCode, block_token.CodeFence, block_token.BlockCode)):
            found.append(''.join(child.content for child in token.children or ()))
            return
        for child in getattr(token, 'children', None) or ():
            walk(child)

    walk(Document(text))
    return found


def _sized_images(text):
    """[(start, end, head, tail)] of every image with a ` =WxH` suffix, left to right, none overlapping: `head` is
    `![alt](url`, `tail` the title and the closing parenthesis. A `![` whose alt text ends at a line break, or whose
    rest is not a sized image, fails the same way as every `![` before that end, so the search goes on after it."""
    found, i = [], 0
    while True:
        start = text.find('![', i)
        if start < 0:
            return found
        end = _ALT_END.search(text, start + 2)
        if end is None:
            return found
        m = _SIZED_IMAGE_REST.match(text, end.start()) if end.group() == ']' else None
        if m is None:
            i = end.start() + 1
            continue
        found.append((start, m.end(), text[start:m.end('url')], m.group('tail')))
        i = m.end()


def _without_sizes(text, matches):
    out, last = [], 0
    for start, end, head, tail in matches:
        out.append(text[last:start])
        out.append(head + tail)
        last = end
    out.append(text[last:])
    return ''.join(out)


def strip_image_sizes(text):
    """The text with the ` =WxH` suffix removed from every image that carries one, except in code: a suffix is removed
    only where the code mistletoe reads in the text (a code span, a fenced or an indented block) stays as written.
    Anything else is unchanged."""
    if not text or ' =' not in text or '![' not in text:
        return text
    matches = _sized_images(text)
    if not matches:
        return text
    code = _code_texts(text)
    stripped = _without_sizes(text, matches)
    if _code_texts(stripped) == code:
        return stripped
    # A suffix sits in code: it stays, and every other suffix is removed, when that leaves the code as written.
    in_code = _suffixes_in_code(text, matches)
    if in_code is not None:
        kept = _without_sizes(text, [m for n, m in enumerate(matches) if n not in in_code])
        if _code_texts(kept) == code:
            return kept
    # Otherwise each is removed only when removing it alone leaves the code as written - for a few images only, as
    # each needs the whole text read again; past that every suffix stays.
    if len(matches) > _ONE_AT_A_TIME_LIMIT:
        return text
    return _without_sizes(text, [m for m in matches if _code_texts(_without_sizes(text, [m])) == code])


def _suffixes_in_code(text, matches):
    """The numbers of the matches whose ` =WxH` suffix mistletoe reads inside code, from one reading of the text with
    each suffix's `=` replaced by two characters numbering it; None when the text already holds such a character."""
    if _PRIVATE_USE.search(text) or len(matches) > _MARK_SPAN * _MARK_SPAN:
        return None
    out, last = [], 0
    for n, (start, end, head, tail) in enumerate(matches):
        at = start + len(head)
        out.append(text[last:at + 1])
        out.append(chr(_MARK_FIRST + n // _MARK_SPAN) + chr(_MARK_FIRST + n % _MARK_SPAN))
        last = at + 2
    out.append(text[last:])
    found = set()
    for piece in _code_texts(''.join(out)):
        for mark in _MARK.finditer(piece):
            first, second = mark.group()
            found.add((ord(first) - _MARK_FIRST) * _MARK_SPAN + ord(second) - _MARK_FIRST)
    return found


def _is_dangerous_target(target: str) -> bool:
    """Whether a link target has a scheme outside _ALLOWED_SCHEMES.

    Judged on the value the browser receives: mistletoe decodes HTML entities in a target while parsing, so
    `&#106;avascript:` reaches the page as `javascript:`. The target is decoded once more here by the same rule
    (CommonMark's: a reference ends with `;`), which can only make the check stricter; a reference without its `;` is
    written escaped, so the browser reads it as text - a scheme-less relative URL. Every control character, space and
    other whitespace is then dropped (browsers ignore them around a URL and tab / CR / LF inside one), which again can
    only make the check stricter.
    """
    s = _COMMONMARK_CHARREF.sub(lambda m: html.unescape(m.group(0)), target or '')
    s = ''.join(ch for ch in s if ord(ch) > 0x20 and not ch.isspace()).lower()
    m = _SCHEME.match(s)
    return bool(m) and m.group(1) not in _ALLOWED_SCHEMES


class SafeHTMLRenderer(HtmlRenderer):
    """HtmlRenderer that treats raw HTML as text and drops script-bearing URLs.

    Markdown formatting -- tables, lists, emphasis, code, safe links, images -- renders as CommonMark says. Raw HTML
    is never a token (`process_html_tokens=False`, whatever the caller passes): it is text, escaped as text. A double
    quote in text is written `&quot;`, as before. An image's src, alt and title are mistletoe's own: the src quoted
    as a URL, then escaped as one attribute value.
    """

    def __init__(self, *extras, **kwargs):
        kwargs['process_html_tokens'] = False
        kwargs.setdefault('html_escape_double_quotes', True)
        super().__init__(*extras, **kwargs)

    def render_link(self, token):
        if _is_dangerous_target(token.target):
            # Keep the link text, drop the URL entirely.
            return self.render_inner(token)
        return super().render_link(token)

    def render_auto_link(self, token):
        if _is_dangerous_target(token.target):
            return html.escape(token.target)
        return super().render_auto_link(token)


def render_markdown_safe(text: str) -> str:
    """Render markdown to HTML with raw HTML escaped and unsafe URLs stripped.

    The result is safe to inject into the DOM without further escaping.
    """
    if not text:
        return ''

    with SafeHTMLRenderer() as renderer:
        return renderer.render(Document(strip_image_sizes(text)))
