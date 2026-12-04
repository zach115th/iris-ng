#  IRIS Source Code
#  Copyright (C) 2026 - iris-ng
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

"""Paste indicators on the case Graph tab (iris-ng 2026-12-04): text pasted on an asset becomes IOCs of the case
joined to that asset.

  * `extract(text)` - pure: the indicators in the text (defanged spellings undone first) as (kind, value) pairs,
    each once, in the order they appear. Kinds: PASTE_KIND_NAMES (ipv4, ipv6, url, email, domain, md5, sha1, sha256,
    sha512). Every pattern scans a run of characters once - no nested repetition over the whole text.
  * `preview(case_id, asset_id, text)` - what a paste would do: each indicator with the IOC type it would get and the
    IOC of the case it would reuse (same type and value under the #83 dedup key), and whether that IOC is already
    joined to the asset.
  * `commit(case_id, p, user_id)` - creates the IOCs the case lacks (through the IOC page's own create path: hooks,
    history, activity) and joins each to the asset: "Related to" (the default) as the IOC's linked asset - the link
    the IOC and Assets pages show -, any other type as a stored typed relation of the graph. Item by item: one that
    fails is reported and the others still land.
"""

import ipaddress
import re

from app.iris_engine.utils.ioc_normalise import normalise_ioc_value
from app.iris_engine.utils.ioc_normalise import refang
from app.models import graph_relation_vocab as gv

VALUE_MAX = 2048                     # characters of one indicator

_URL_RE = re.compile(r'(?:https?|ftp)://[^\s<>"\'`]+', re.IGNORECASE)
# refang() undoes a defanged scheme only at the start of a value; in pasted text it can be anywhere
_DEFANGED_SCHEME_RE = re.compile(r'\b(hxxp|fxp)(s?)(?=\[?:)', re.IGNORECASE)
_TOKEN_RE = re.compile(r'[^\s<>"\'`,;()\[\]{}|\\]+')
_PART_SPLIT_RE = re.compile(r'[:/=#?&]')
_HEX_RE = re.compile(r'[0-9a-fA-F]+')
_LABEL_RE = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?')
_TLD_RE = re.compile(r'[a-z]{2,63}|xn--[a-z0-9-]{1,59}')
_EMAIL_LOCAL_RE = re.compile(r'[A-Za-z0-9._%+-]{1,64}')
_URL_TAIL = '.,;:!?)]}\'"'
_TOKEN_EDGE = '.:!?*\'"-'
_V6_EDGE = '.!?*\'"-'
_HASH_KINDS = {32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512'}
# File name endings that are also top-level domains, or look like one: a pasted "invoice.pdf" is a file, not a domain.
_FILE_ENDINGS = frozenset((
    'exe', 'dll', 'sys', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'js', 'jse', 'wsf', 'hta', 'lnk', 'tmp', 'log', 'dat',
    'bin', 'msi', 'txt', 'pdf', 'doc', 'docx', 'docm', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx', 'rtf', 'jpg', 'jpeg',
    'png', 'gif', 'bmp', 'csv', 'json', 'xml', 'ini', 'cfg', 'conf', 'evtx', 'pf', 'db', 'py', 'sh', 'rar', '7z',
    'gz', 'tar', 'iso', 'img', 'vhd', 'vhdx', 'scr', 'cpl', 'jar', 'class', 'php', 'asp', 'aspx', 'jsp', 'html',
    'htm', 'css', 'md', 'yml', 'yaml', 'zip', 'mov', 'mp4', 'mp3', 'wav', 'eml', 'msg', 'pst', 'ost', 'reg', 'hve',
))


def _is_ipv4(s):
    try:
        ipaddress.IPv4Address(s)
        return True
    except ValueError:
        return False


def _ipv6(s):
    if s.count(':') < 2:
        return None
    try:
        return str(ipaddress.IPv6Address(s))
    except ValueError:
        return None


def is_domain(s):
    s = s.lower()
    if len(s) > 253 or '.' not in s:
        return False
    labels = s.split('.')
    if len(labels) < 2 or any(not _LABEL_RE.fullmatch(lbl) for lbl in labels):
        return False
    tld = labels[-1]
    return bool(_TLD_RE.fullmatch(tld)) and tld not in _FILE_ENDINGS


def _email(s):
    if s.count('@') != 1:
        return None
    local, _, host = s.partition('@')
    if not _EMAIL_LOCAL_RE.fullmatch(local) or not is_domain(host):
        return None
    return s


def _classify_part(part):
    """(kind, value) of one piece of a token, or None."""
    part = part.strip(_TOKEN_EDGE)
    if not part:
        return None
    if len(part) in _HASH_KINDS and _HEX_RE.fullmatch(part):
        return _HASH_KINDS[len(part)], part
    if _is_ipv4(part):
        return 'ipv4', part
    if is_domain(part):
        return 'domain', part
    return None


def extract(text):
    """[(kind, value)] of the indicators in `text`, each once (same kind and dedup key), in order of appearance."""
    text = _DEFANGED_SCHEME_RE.sub(lambda m: ('http' if m.group(1).lower() == 'hxxp' else 'ftp') + m.group(2),
                                   text or '')
    text = refang(text)
    out, keys, claimed = [], set(), []

    def add(kind, value):
        if not value or len(value) > VALUE_MAX:
            return
        key = (kind, normalise_ioc_value(value))
        if key not in keys:
            keys.add(key)
            out.append((kind, value))

    for m in _URL_RE.finditer(text):
        url = m.group(0).rstrip(_URL_TAIL)
        if len(url) > url.find('://') + 3:
            claimed.append((m.start(), m.start() + len(url)))
            add('url', url)
    for m in _TOKEN_RE.finditer(text):
        if any(a < m.end() and m.start() < b for a, b in claimed):
            continue
        raw = m.group(0)
        token = raw.strip(_TOKEN_EDGE)
        if not token:
            continue
        if '@' in token:
            email = _email(token)
            if email:
                add('email', email)
            continue
        v6 = raw.strip(_V6_EDGE)                 # an address may end in "::"
        if _ipv6(v6) is not None:
            add('ipv6', v6)
            continue
        for part in _PART_SPLIT_RE.split(token):
            found = _classify_part(part)
            if found:
                add(*found)
    return out


# ---------------------------------------------------------------- the case side

def _ioc_types():
    from app.models.models import IocType
    names = sorted({n for _k, ns in gv.PASTE_KINDS for n in ns})
    have = {t.type_name: t.type_id for t in IocType.query.filter(IocType.type_name.in_(names)).all()}
    out = {}
    for kind, ns in gv.PASTE_KINDS:
        for n in ns:
            if n in have:
                out[kind] = (have[n], n)
                break
    return out


def _existing(case_id):
    """{(type id, dedup key): ioc id} - the case's first IOC (lowest id) of each type and value."""
    from app import db
    from app.models.models import Ioc
    out = {}
    for ioc_id, type_id, value in db.session.query(Ioc.ioc_id, Ioc.ioc_type_id, Ioc.ioc_value).filter(
            Ioc.case_id == case_id).order_by(Ioc.ioc_id):
        out.setdefault((type_id, normalise_ioc_value(value)), ioc_id)
    return out


def _linked(asset_id):
    from app import db
    from app.models.models import IocAssetLink
    return {r[0] for r in db.session.query(IocAssetLink.ioc_id).filter(IocAssetLink.asset_id == asset_id)}


def _asset(case_id, value):
    from app.business.case_graph import object_refs
    from app.business.graph_relation_types import GraphError
    refs = object_refs(case_id, [value] if isinstance(value, str) else value)
    if len(refs) != 1 or refs[0][0] != 'asset':
        raise GraphError('asset must be one asset of the case ("asset:<id>").')
    return refs[0][1]


def preview(case_id, p):
    """{asset, items: [{kind, value, type_id, type_name, existing_ioc_id, linked}], found, truncated} from a JSON body
    {asset: "asset:<id>", text}. An indicator kind this server has no IOC type for comes back with type_id null."""
    from app.business.graph_relation_types import GraphError
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    asset_id = _asset(case_id, p.get('asset'))
    text = p.get('text')
    if not isinstance(text, str):
        raise GraphError('text must be the pasted text.')
    if len(text) > gv.PASTE_TEXT_MAX:
        raise GraphError('The pasted text is longer than %d characters.' % gv.PASTE_TEXT_MAX)
    found = extract(text)
    types = _ioc_types()
    existing = _existing(case_id)
    linked = _linked(asset_id)
    items = []
    for kind, value in found[:gv.PASTE_ITEMS_MAX]:
        type_id, type_name = types.get(kind, (None, None))
        ioc_id = existing.get((type_id, normalise_ioc_value(value))) if type_id is not None else None
        items.append({'kind': kind, 'value': value, 'type_id': type_id, 'type_name': type_name,
                      'existing_ioc_id': ioc_id, 'linked': ioc_id is not None and ioc_id in linked})
    return {'asset': 'asset:%d' % asset_id, 'items': items, 'found': len(found),
            'truncated': len(found) > gv.PASTE_ITEMS_MAX}


def commit(case_id, p, user_id):
    """Creates and joins the indicators of a JSON body {asset: "asset:<id>", items: [{value, type_id}], tlp_id,
    relation_type?: name (default "related_to"), direction?: "from_asset" | "to_asset" (a directed type: the asset is
    the source, or the target)}. Returns {asset, relation_type, results: [{value, type_id, ioc_id, created, link,
    error}], created, linked, failed}; `link` = "new", "exists" or null."""
    from app import db
    from app.business.case_graph import _drawable_type
    from app.business.case_graph import create_relation
    from app.business.errors import BusinessProcessingError
    from app.business.graph_relation_types import GraphError
    from app.business.iocs import iocs_create
    from app.models.models import IocAssetLink
    from app.models.models import IocType
    from app.models.models import Tlp
    if not isinstance(p, dict):
        raise GraphError('Expected a JSON object.')
    asset_id = _asset(case_id, p.get('asset'))
    rtype = p.get('relation_type', gv.LINK_TYPE)
    if rtype != gv.LINK_TYPE:
        rtype = _drawable_type(rtype).name
    direction = p.get('direction', 'from_asset')
    if direction not in ('from_asset', 'to_asset'):
        raise GraphError('direction: from_asset or to_asset.')
    tlp_id = p.get('tlp_id')
    if not isinstance(tlp_id, int) or isinstance(tlp_id, bool) or db.session.get(Tlp, tlp_id) is None:
        raise GraphError('tlp_id must be a TLP of this server.')
    items = p.get('items')
    if not isinstance(items, list) or not items:
        raise GraphError('items must list the indicators to add.')
    if len(items) > gv.PASTE_ITEMS_MAX:
        raise GraphError('At most %d indicators at once.' % gv.PASTE_ITEMS_MAX)
    type_ids = {t.type_id for t in IocType.query.all()}
    clean = []
    for it in items:
        value = it.get('value') if isinstance(it, dict) else None
        type_id = it.get('type_id') if isinstance(it, dict) else None
        if not isinstance(value, str) or not value.strip() or len(value.strip()) > VALUE_MAX:
            raise GraphError('Each item needs a value (at most %d characters).' % VALUE_MAX)
        if not isinstance(type_id, int) or isinstance(type_id, bool) or type_id not in type_ids:
            raise GraphError('Each item needs the id of an IOC type of this server.')
        clean.append((value.strip(), type_id))

    existing = _existing(case_id)
    linked = _linked(asset_id)
    results = []
    for value, type_id in clean:
        r = {'value': value, 'type_id': type_id, 'ioc_id': None, 'created': False, 'link': None, 'error': None}
        results.append(r)
        key = (type_id, normalise_ioc_value(value))
        ioc_id = existing.get(key)
        if ioc_id is None:
            try:
                ioc, _msg = iocs_create({'ioc_value': value, 'ioc_type_id': type_id, 'ioc_tlp_id': tlp_id,
                                         'ioc_description': '', 'ioc_tags': ''}, case_id)
            except BusinessProcessingError as e:
                db.session.rollback()
                r['error'] = _bpe_text(e)
                continue
            ioc_id = ioc.ioc_id
            existing[key] = ioc_id
            r['created'] = True
        r['ioc_id'] = ioc_id
        try:
            if rtype == gv.LINK_TYPE:
                if ioc_id in linked:
                    r['link'] = 'exists'
                else:
                    db.session.add(IocAssetLink(ioc_id=ioc_id, asset_id=asset_id))
                    db.session.commit()
                    linked.add(ioc_id)
                    r['link'] = 'new'
            else:
                ends = [{'kind': 'asset', 'id': asset_id}, {'kind': 'ioc', 'id': ioc_id}]
                if direction == 'to_asset':
                    ends.reverse()
                create_relation(case_id, {'type': rtype, 'source': ends[0], 'target': ends[1]}, user_id)
                db.session.commit()
                r['link'] = 'new'
        except GraphError as e:
            db.session.rollback()
            if (e.data or {}).get('code') == 'duplicate':
                r['link'] = 'exists'
            else:
                r['error'] = str(e)
    return {'asset': 'asset:%d' % asset_id, 'relation_type': rtype, 'results': results,
            'created': sum(1 for r in results if r['created']),
            'linked': sum(1 for r in results if r['link'] == 'new'),
            'failed': sum(1 for r in results if r['error'])}


def _bpe_text(e):
    """The text of a BusinessProcessingError: its message and, for a schema refusal, each field's reason."""
    msg = str(e.get_message() or 'The IOC was refused.')
    data = e.get_data()
    if isinstance(data, dict):
        parts = ['%s: %s' % (k, ' '.join(str(x) for x in v) if isinstance(v, list) else v) for k, v in data.items()]
        if parts:
            msg = '%s (%s)' % (msg, '; '.join(parts))
    elif isinstance(data, str) and data:
        msg = '%s (%s)' % (msg, data)
    return msg[:500]
