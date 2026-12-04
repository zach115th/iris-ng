#  IRIS Source Code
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

"""Case content in a .docx report stays text.

docx_generator renders a report, then renders the result again while it still holds anything that looks like a tag
(``{{ }}`` or ``{% %}``) - so that a sub-document a template inserts can carry tags of its own. The second pass also
reads whatever case content the first pass printed: a ``{{ 7*7 }}`` in a case field printed 49, a
``{{p addSubDocument('<path>') }}`` merged a .docx file from the server's disk into the report, and a placeholder such
as ``{{AI_PROMPT: ...}}`` failed the whole report. An alert's description reaches a case on escalation, so the text
can come from an email through a mail rule.

``IrisDocxGenerator`` installs a Jinja ``finalize`` that breaks every tag opener in a printed value with a zero-width
space (U+200B): ``{{``, ``{%`` and ``{#`` as text, and across the XML tags the markdown filter writes between two runs
(``**{**{ x }}``), since docxtpl strips the XML tags between ``{`` and ``{``, ``%`` or ``#`` before the next pass. A
``{`` that ends a value gets one too: the value printed after it could start a tag. The text reads the same; the
template's own tags and a sub-document's are untouched, so the second pass still renders them.
"""
import re

from docx_generator.docx_generator import DocxGenerator
from docxtpl import RichText
from markupsafe import Markup

from app.iris_engine.safe_markdown import strip_image_sizes

ZERO_WIDTH_SPACE = chr(0x200B)

# A "{" that a tag could start from: followed by "{", "%" or "#", or ending the value.
_TEXT_OPENER = re.compile(r'\{(?=[{%#]|\Z)')
# The same in XML, where XML tags may sit between the "{" and the next character (docxtpl removes them).
_XML_OPENER = re.compile(r'\{(?=(?:<[^>]*>)*(?:[{%#]|\Z))')


def neutralise_text(value: str) -> str:
    """A plain string, as printed into the document (escaped by Jinja afterwards)."""
    return _TEXT_OPENER.sub('{' + ZERO_WIDTH_SPACE, value)


def neutralise_xml(value: str) -> str:
    """XML a filter or docxtpl's RichText already built (the markdown filter's runs)."""
    return _XML_OPENER.sub('{' + ZERO_WIDTH_SPACE, value)


def finalize_report_value(value):
    """Jinja ``finalize`` for report renders: every ``{{ }}`` output passes through it before escaping."""
    if isinstance(value, Markup):
        return Markup(neutralise_xml(str(value)))
    if isinstance(value, str):
        return neutralise_text(value)
    # docxtpl's RichText (addHyperlink's caption, a {{r }} value): its XML is printed as is. Only its type is tested:
    # an attribute read on another value can raise (Jinja's Undefined, for a name the payload lacks).
    if isinstance(value, RichText) and isinstance(value.xml, str):
        value.xml = neutralise_xml(value.xml)
    return value


def markdown_reading_image_sizes(markdown_filter):
    """docx_generator's ``markdown`` filter, given the text without the ` =WxH` size suffix the old browser editor
    wrote after an image's address (the browser and the case pages read it the same way): the image is added at its
    usual size, capped at the page width. A value that is not a string goes to the filter as it came."""

    def markdown(text, *args, **kwargs):
        if isinstance(text, str):
            text = strip_image_sizes(text)
        return markdown_filter(text, *args, **kwargs)

    return markdown


class IrisDocxGenerator(DocxGenerator):
    """docx_generator's generator with ``finalize_report_value`` on every pass's Jinja environment, and its markdown
    filter reading an image's size suffix."""

    def _set_jinja2_custom_environment(self, base_path, template, jinja2_environment, renderer, template_styles):
        super()._set_jinja2_custom_environment(base_path, template, jinja2_environment, renderer, template_styles)
        jinja2_environment.finalize = finalize_report_value
        jinja2_environment.filters['markdown'] = markdown_reading_image_sizes(jinja2_environment.filters['markdown'])
