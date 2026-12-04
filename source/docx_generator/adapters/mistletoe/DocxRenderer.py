"""
Taken and adapted from Sarna Tool
https://github.com/rsrdesarrollo/sarna
"""
import logging

from docxtpl import DocxTemplate
from mistletoe import block_token, span_token
from mistletoe.base_renderer import BaseRenderer

from docx_generator.adapters.docx.docx_adapter import make_run, escape_url, make_paragraph, list_level_style, \
    make_table, make_table_row, make_table_cell, make_hyperlink, make_break_run, merge_rpr
from docx_generator.adapters.docx.style_adapter import DocxStyleAdapter
from docx_generator.adapters.logging_adapter import debug_token_rendering
from docx_generator.globals.picture_globals import PictureGlobals


def _holds(token, token_class):
    """Whether a token has a descendant of the class."""
    for child in getattr(token, 'children', None) or ():
        if isinstance(child, token_class) or _holds(child, token_class):
            return True
    return False


class DocxRenderer(BaseRenderer):
    """
    Render used by Mistletoe
    See mistletoe.BaseRenderer for more information

    Text inside formatting (bold, italic, struck, inline code) and inside a link is written as runs carrying the
    properties of every format around it, the innermost winning: an italic word in a bold sentence is a bold italic run,
    a link's text keeps its own formatting. The renderer registers no token type of its own.
    """

    def __call__(self, *args, **kwargs):
        self.warnings = set()
        return self

    def __init__(self, docx: DocxTemplate, image_handler: PictureGlobals = None):
        self.warnings = set()
        self.style = None
        self._template = docx
        self._image_handler = image_handler
        self._suppress_ptag_stack = [False]
        self._rpr_stack = []
        self._rpr_merged = {}
        self._list_style_stack = []
        self._mod_pstyle_stack = []
        self._list_level = -1

        self._logger = logging.getLogger(__name__)

        super().__init__()

    def set_style(self, style: DocxStyleAdapter):
        self.style = style

    def _run_properties(self):
        """The properties of a run at this point: every enclosing format merged, outermost first ('' outside)."""
        rpr = ''
        for layer in self._rpr_stack:
            key = (rpr, layer)
            if key not in self._rpr_merged:
                self._rpr_merged[key] = merge_rpr(rpr, layer)
            rpr = self._rpr_merged[key]
        return rpr

    def _render_formatted(self, token, rpr):
        """The token's content as runs, with the format's run properties added to those around it."""
        # A plain str: python-docx's XmlString compares as XML and cannot be a dict key.
        self._rpr_stack.append(str(rpr) if rpr else '')
        try:
            return self.render_inner(token)
        finally:
            self._rpr_stack.pop()

    def _render_standard_run(self, token, style_name: str):
        return self._render_formatted(token, getattr(self.style, style_name))

    # TODO: Factorize code
    @debug_token_rendering('Rendering Strong.')
    def render_strong(self, token):
        return self._render_standard_run(token, 'strong')

    @debug_token_rendering('Rendering Emphasis.')
    def render_emphasis(self, token):
        return self._render_standard_run(token, 'italic')

    @debug_token_rendering('Rendering Inline Code.')
    def render_inline_code(self, token):
        return self._render_standard_run(token, 'inline_code')

    @debug_token_rendering('Rendering Strikethrough.')
    def render_strikethrough(self, token):
        return self._render_standard_run(token, 'strike')

    @debug_token_rendering('Rendering Image.')
    def render_image(self, token):
        if self._image_handler != None:
            self._image_handler.set_template(self._template)
            image = self._image_handler.add_picture(token.src)
            return str(image)
        return ''

    def _render_hyperlink(self, token, target):
        if _holds(token, span_token.Image):
            # A picture cannot sit inside a hyperlink: the link's content alone.
            return self.render_inner(token)
        runs = self._render_formatted(token, self.style.hyperlink)
        return make_hyperlink(self._template.build_url_id(escape_url(target)), runs)

    @debug_token_rendering('Rendering Link.')
    def render_link(self, token):
        return self._render_hyperlink(token, token.target)

    @debug_token_rendering('Rendering Raw Text.')
    def render_raw_text(self, token):
        text = token.content.rstrip('\n').rstrip('\a')
        return make_run(self._run_properties(), text)

    @debug_token_rendering('Rendering Heading.')
    def render_heading(self, token):
        style = getattr(self.style, 'header' + str(token.level))
        return make_paragraph(style, self.render_inner(token))

    @debug_token_rendering('Rendering Paragraph.')
    def render_paragraph(self, token):
        inner = self.render_inner(token)

        try:
            style = self._mod_pstyle_stack.pop()
        except IndexError:
            style = self.style.paragraph

        if self._suppress_ptag_stack[-1]:
            return inner

        return make_paragraph(style, inner)

    @debug_token_rendering('Rendering Block Code.')
    def render_block_code(self, token):
        style = self.style.code
        return make_paragraph(style, self.render_inner(token))

    @debug_token_rendering('Rendering List.')
    def render_list(self, token):
        if token.start is not None:  # an ordered list, its first number 0 included
            self._list_style_stack.append(self.style.ol)
        else:
            self._list_style_stack.append(self.style.ul)
        self._list_level += 1

        inner = self.render_inner(token)

        self._list_level -= 1
        self._list_style_stack.pop()
        return inner

    @debug_token_rendering('Rendering List Item.')
    def render_list_item(self, token):
        style = self._list_style_stack[-1]
        self._suppress_ptag_stack.append(True)
        inner = self.render_inner(token)
        self._suppress_ptag_stack.pop()
        return make_paragraph(list_level_style(style, self._list_level), inner, self._list_level > 0)

    @debug_token_rendering('Rendering Escape Sequence.')
    def render_escape_sequence(self, token):
        return self.render_inner(token)

    @debug_token_rendering('Rendering Line Break.')
    def render_line_break(self, token):
        if self._rpr_stack:
            return make_break_run(self._run_properties())
        return '<w:br/>'

    @debug_token_rendering('Rendering Thematic Break. NOT IMPLEMENTED.')
    def render_thematic_break(self, token):
        self.warnings.add('Markdown ThematicBreak is not implemented. It will be ignored')
        return ''

    @debug_token_rendering('Rendering Quote.')
    def render_quote(self, token):
        # Every paragraph of the quote in the quote style (only the first was rendered before); a list or a code block
        # inside it keeps its own.
        style = self.style.quote
        out = []
        for child in token.children or ():
            if isinstance(child, block_token.Paragraph):
                out.append(make_paragraph(style, self.render_inner(child)))
            else:
                out.append(self.render(child))
        return ''.join(out)

    @debug_token_rendering('Rendering Auto Link.')
    def render_auto_link(self, token):
        # <https://...> and <someone@example.org>: a hyperlink showing the address (it was left out before).
        target = token.target
        if getattr(token, 'mailto', False) and not target.lower().startswith('mailto:'):
            target = 'mailto:' + target
        return self._render_hyperlink(token, target)

    @debug_token_rendering('Rendering Table.')
    def render_table(self, token):
        header = self.render(token.header)
        content = self.render_inner(token)
        return make_table(self.style.table, header, content)

    @debug_token_rendering('Rendering Table Row.')
    def render_table_row(self, token, is_header=False):
        content = self.render_inner(token)
        return make_table_row(content)

    @debug_token_rendering('Rendering Table Cell.')
    def render_table_cell(self, token, in_header=False):
        content = self.render_inner(token)
        return make_table_cell(self.style.paragraph, content)

    @debug_token_rendering('Rendering Separator.')
    def render_separator(self, token):
        return '<w:p></w:p>'

    @debug_token_rendering('Rendering Document.')
    def render_document(self, token):
        self.footnotes.update(token.footnotes)
        return_value = self.render_inner(token)
        self.warnings = self.warnings | self.style._warnings

        return return_value
