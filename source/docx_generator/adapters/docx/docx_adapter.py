"""
Taken from Sarna Tool
https://github.com/rsrdesarrollo/sarna
"""
import re
from copy import deepcopy

from lxml import etree

W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

# The order WordprocessingML gives a run's properties (CT_RPr): merged properties are written in it, as Word expects.
_RPR_ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline',
              'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w',
              'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign',
              'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath']
_RPR_RANK = {'{%s}%s' % (W_NS, name): rank for rank, name in enumerate(_RPR_ORDER)}


def docx_escape(s, quote=False):
    """
    Replace special characters "&", "<" and ">" to HTML-safe sequences.
    If the optional flag quote is true (the default), the quotation mark
    characters, both double quote (") and single quote (') characters are also
    translated.
    """
    s = s.replace("&", "&amp;")  # Must be done first!
    s = s.replace("<", "&lt;")
    s = s.replace(">", "&gt;")
    if quote:
        s = s.replace('"', "&quot;")
        s = s.replace('\'', "’")
    return s


_LONE_PERCENT = re.compile(r'%(?![0-9A-Fa-f]{2})')


def escape_url(raw):
    """
    Escape urls to prevent code injection craziness. (Hopefully.)
    A percent-escape already in the address (`%20`, `%2F`) is kept as written; a '%' starting none is encoded.
    """
    from urllib.parse import quote
    return _LONE_PERCENT.sub('%25', quote(raw, safe='/#:;?=@&+$,%'))


def make_run(rPr, text):
    # A style the template does not define is None: no properties (it printed "None" before).
    return '<w:r>{}{}</w:r>'.format(rPr or '', "<w:br/>".join(
        ('<w:t xml:space="preserve">{}</w:t>'.format(text) for text in docx_escape(text).split('\n'))
    ))


def make_break_run(rPr):
    """A line break inside formatting or a link: a break is run content, so it gets a run of its own."""
    return '<w:r>{}<w:br/></w:r>'.format(rPr or '')


def make_hyperlink_run(rPr, link_text, url_id):
    """A hyperlink holding one run of plain text (escaped here)."""
    link_text_xml = '<w:t xml:space="preserve">{}</w:t>'.format(docx_escape(link_text))
    xml = '<w:hyperlink r:id="{}" w:tgtFrame="_blank"><w:r>{}{}</w:r></w:hyperlink>'.format(url_id, rPr or '',
                                                                                         link_text_xml)

    return xml


def make_hyperlink(url_id, runs):
    """A hyperlink around runs already built (its text with its own formatting)."""
    return '<w:hyperlink r:id="{}" w:tgtFrame="_blank">{}</w:hyperlink>'.format(url_id, runs)


def _rpr_element(xml):
    """A run-properties string as an element, or None when it is empty or does not parse."""
    if not xml or not xml.strip():
        return None
    try:
        holder = etree.fromstring('<holder xmlns:w="{}">{}</holder>'.format(W_NS, xml))
    except etree.XMLSyntaxError:
        return None
    return holder[0] if len(holder) else None


def merge_rpr(outer, inner):
    """The run properties of text inside two formats (an italic word in a bold sentence, code in a link): the outer
    format's properties with the inner one's added, the inner one winning where both set the same property, in
    WordprocessingML's order. Either side empty (or unreadable) gives the other."""
    if not outer:
        return inner or ''
    if not inner:
        return outer
    o, i = _rpr_element(outer), _rpr_element(inner)
    if o is None:
        return inner
    if i is None:
        return outer
    merged = deepcopy(o)
    for child in i:
        if not isinstance(child.tag, str):
            continue
        for old in merged.findall(child.tag):
            merged.remove(old)
        merged.append(deepcopy(child))
    last = len(_RPR_ORDER)
    children = [c for c in merged if isinstance(c.tag, str)]
    for c in children:
        merged.remove(c)
    # Known properties in their order, then any other (an extension), then a recorded change, which comes last.
    children.sort(key=lambda c: _RPR_RANK.get(c.tag, last + (1 if c.tag == '{%s}rPrChange' % W_NS else 0)))
    for c in children:
        c.tail = None
        merged.append(c)
    merged.text = None
    return etree.tostring(merged, encoding='unicode')


_sequence_format = """
<w:r>
    <w:t xml:space="preserve">{seq_name} </w:t> 
</w:r>
<w:fldSimple w:instr=" SEQ {seq_name} \\* ARABIC ">
    <w:r>
        <w:rPr><w:noProof/></w:rPr> 
        <w:t>1</w:t>
    </w:r>
</w:fldSimple>
<w:r>
    <w:t xml:space="preserve">{separator}</w:t>
</w:r>"""


def make_sequence(seq_name: str, separator: str = ": "):
    return _sequence_format.format(seq_name=seq_name, separator=separator)


def list_level_style(pPr, level):
    return re.sub(
        r'<\s*w:ilvl\s+w:val\s*=\s*"\d+"\s*/>',
        '<w:ilvl w:val="{}"/>'.format(level),
        pPr or ''
    )


def make_paragraph(pPr, content, close_prev=False):
    if close_prev:
        return "</w:p><w:p>{}{}".format(pPr or '', content)
    else:
        return "<w:p>{}{}</w:p>".format(pPr or '', content)


def make_table(tblpr, header, content):
    return "<w:tbl><w:tblGrid><w:gridCol w:w=\"9016\"/></w:tblGrid>{}{}{}</w:tbl>".format(tblpr or '', header, content)


def make_table_row(content):
    return "<w:tr>{}</w:tr>".format(content)


def make_table_cell(pPr, content):
    return "<w:tc>{}</w:tc>".format(make_paragraph(pPr, content))
