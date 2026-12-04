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
_SIZED_IMAGE = re.compile(
    r'(?P<head>!\[[^\]\n]*\]\([^\s()]+) =[*\d.]+[A-Za-z%]{0,4}x[*\d.]+[A-Za-z%]{0,4}(?P<tail>(?:[ \t]+"[^"\n]*")?\))')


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


def _without_sizes(text, matches):
    out, last = [], 0
    for m in matches:
        out.append(text[last:m.start()])
        out.append(m.group('head') + m.group('tail'))
        last = m.end()
    out.append(text[last:])
    return ''.join(out)


def strip_image_sizes(text):
    """The text with the ` =WxH` suffix removed from every image that carries one, except in code: a suffix is removed
    only where the code mistletoe reads in the text (a code span, a fenced or an indented block) stays as written.
    Anything else is unchanged."""
    if not text or ' =' not in text or '![' not in text:
        return text
    matches = list(_SIZED_IMAGE.finditer(text))
    if not matches:
        return text
    code = _code_texts(text)
    stripped = _without_sizes(text, matches)
    if _code_texts(stripped) == code:
        return stripped
    # A suffix sits in code: each is removed only when removing it alone leaves the code as written.
    return _without_sizes(text, [m for m in matches if _code_texts(_without_sizes(text, [m])) == code])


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
