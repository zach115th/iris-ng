"""Markdown rendering that is safe to inject into the DOM.

`mistletoe.markdown()` implements CommonMark, which passes raw HTML through
verbatim -- `<img src=x onerror=...>` in a note survives rendering and executes
in the analyst's browser. Any surface that renders analyst-supplied markdown and
injects the result as HTML must use `render_markdown_safe()` instead.

Why a renderer subclass rather than a sanitiser library: mistletoe stays at
0.7.2 (requirements.txt), the version the .docx report engine's renderer
(source/docx_generator/) is written for, so a version with `process_html_tokens`
comes only when that renderer moves with it, and adding a sanitiser dependency
would mean rebuilding the app image. Escaping at render time needs neither, and
keeps tables/lists/code intact.
"""

import html
import re
from urllib.parse import quote

from mistletoe import Document
from mistletoe.html_renderer import HTMLRenderer

# The schemes a link may carry; a link with no scheme (a relative path, a query or a fragment) is kept too.
_ALLOWED_SCHEMES = ('http', 'https', 'mailto')
_SCHEME = re.compile(r'^([a-z][a-z0-9+.\-]*):')
# The characters an image's src keeps unquoted: RFC 3986's reserved characters plus '%', as mistletoe 1.6.0 quotes a
# URL (its URI_SAFE_CHARACTERS). 0.7.2's own escape_url() quotes ';' too, which would break a data: image.
_URI_SAFE_CHARACTERS = ":/?#[]@!$&'()*+,;=%"


def _is_dangerous_target(target: str) -> bool:
    """Whether a link target has a scheme outside _ALLOWED_SCHEMES.

    Judged on the value the browser receives: mistletoe's escape_url() decodes HTML entities in the target
    before writing the href, so `&#106;avascript:` reaches the page as `javascript:` - decode first. Every
    control character, space and other whitespace is then dropped (browsers ignore them around a URL and tab /
    CR / LF inside one), which can only make the check stricter.
    """
    s = html.unescape(target or '')
    s = ''.join(ch for ch in s if ord(ch) > 0x20 and not ch.isspace()).lower()
    m = _SCHEME.match(s)
    return bool(m) and m.group(1) not in _ALLOWED_SCHEMES


class SafeHTMLRenderer(HTMLRenderer):
    """HTMLRenderer that escapes raw HTML instead of emitting it verbatim.

    Markdown formatting -- tables, lists, emphasis, code, safe links, images --
    renders as before. Raw HTML and script-bearing URLs are neutralised, and an
    image's src is escaped as one attribute value.
    """

    def render_html_block(self, token):
        return html.escape(token.content)

    def render_html_span(self, token):
        return html.escape(token.content)

    def render_link(self, token):
        if _is_dangerous_target(token.target):
            # Keep the link text, drop the URL entirely.
            return self.render_inner(token)
        return super().render_link(token)

    def render_auto_link(self, token):
        if _is_dangerous_target(token.target):
            return html.escape(token.target)
        return super().render_auto_link(token)

    def render_image(self, token):
        """mistletoe 0.7.2 writes an image's src into the attribute as typed, so a quote in it ends the attribute
        and starts another (`![x](a"onerror="...)`). The src is escaped as mistletoe 1.6.0 escapes it: entities
        decoded first (0.7.2 does not decode them while parsing, 1.x does), the URL quoted outside
        _URI_SAFE_CHARACTERS, then HTML-escaped. The alt and the title are 0.7.2's, already escaped."""
        src = html.escape(quote(html.unescape(token.src), safe=_URI_SAFE_CHARACTERS))
        title = ' title="{}"'.format(self.escape_html(token.title)) if token.title else ''
        return '<img src="{}" alt="{}"{} />'.format(src, self.render_to_plain(token), title)


def render_markdown_safe(text: str) -> str:
    """Render markdown to HTML with raw HTML escaped and unsafe URLs stripped.

    The result is safe to inject into the DOM without further escaping.
    """
    if not text:
        return ''

    with SafeHTMLRenderer() as renderer:
        return renderer.render(Document(text))
