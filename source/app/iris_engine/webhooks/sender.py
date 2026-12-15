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

"""The one HTTP request of a webhook (iris-ng 2026-12-14). Returns what happened; never raises for the network's part.

No redirect is followed (the new address is named instead - a secret must not travel to a host nobody configured), no
reply is read past REPLY_MAX, and the addresses that hand a cloud machine's own credentials to whoever asks are
refused on the connection itself, so a name that resolves to one is refused too. Internal hosts are allowed: most
receivers live there.
"""

import ipaddress
import os
import socket
import time
from collections import namedtuple
from datetime import datetime
from datetime import timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urljoin
from urllib.parse import urlsplit

import requests
from requests.adapters import HTTPAdapter
from requests.utils import get_environ_proxies
from urllib3.connection import HTTPConnection
from urllib3.connection import HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool
from urllib3.connectionpool import HTTPSConnectionPool
from urllib3.exceptions import HTTPError

from app.iris_engine.webhooks.render import hide
from app.iris_engine.webhooks.render import mask_url
from app.models import webhook_vocab as wv

# ok, the status, `error` for people (never an address or a secret), retry = worth another attempt,
# retry_after = seconds the receiver asked for, reply = {headers, body, body_cut}
Result = namedtuple('Result', 'ok status error retry retry_after reply duration_ms')

_REFUSED = [ipaddress.ip_network(n) for n in (
    '0.0.0.0/8', '169.254.0.0/16', '100.100.100.200/32', '168.63.129.16/32', '192.0.0.192/32', '224.0.0.0/4',
    '255.255.255.255/32', '::/128', 'fe80::/10', 'fd00:ec2::254/128', 'ff00::/8')]
REFUSED_MESSAGE = 'IRIS does not send to this address: it is link-local or a cloud metadata service.'
_REPLY_HEADERS = ('content-type', 'content-length', 'location', 'retry-after', 'date', 'server', 'x-request-id')


class AddressRefused(Exception):
    pass


def check_address(address):
    ip = ipaddress.ip_address(address.split('%', 1)[0])
    ip = getattr(ip, 'ipv4_mapped', None) or ip
    if any(ip.version == net.version and ip in net for net in _REFUSED):
        raise AddressRefused()


class _Guard:
    def _new_conn(self):
        sock = super()._new_conn()
        try:
            check_address(sock.getpeername()[0])
        except AddressRefused:
            sock.close()
            raise
        return sock


class _GuardedHTTP(_Guard, HTTPConnection):
    pass


class _GuardedHTTPS(_Guard, HTTPSConnection):
    pass


class _HTTPPool(HTTPConnectionPool):
    ConnectionCls = _GuardedHTTP


class _HTTPSPool(HTTPSConnectionPool):
    ConnectionCls = _GuardedHTTPS


class _Adapter(HTTPAdapter):
    """Direct connections are checked after they are made, so nothing is sent to a refused one. (Through a proxy the
    peer is the proxy; the name is checked before.)"""

    def init_poolmanager(self, *args, **kwargs):
        super().init_poolmanager(*args, **kwargs)
        self.poolmanager.pool_classes_by_scheme = {'http': _HTTPPool, 'https': _HTTPSPool}


def _ca_bundle():
    """A private CA as the rest of IRIS takes it: the container's environment."""
    return next((os.environ[n] for n in ('REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'SSL_CERT_FILE')
                 if os.environ.get(n)), True)


def proxies_for(url, use_proxy, server_settings):
    """Server settings' proxies, else the environment's; none when the webhook goes direct."""
    if not use_proxy:
        return {}
    out = {}
    if server_settings is not None:
        if server_settings.http_proxy:
            out['http'] = server_settings.http_proxy
        if server_settings.https_proxy:
            out['https'] = server_settings.https_proxy
    return out or dict(get_environ_proxies(url))


def _seconds(value):
    """Retry-After: a number of seconds, or a date."""
    if not value:
        return None
    try:
        seconds = int(value)
    except ValueError:
        try:
            when = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
        seconds = int((when - datetime.now(timezone.utc)).total_seconds())
    return min(max(seconds, 0), wv.RETRY_AFTER_MAX)


def _connection_problem(e):
    """A connection error in words. Never str(e): requests writes the whole address into it."""
    text = repr(e)
    if isinstance(e, requests.exceptions.ProxyError):
        return 'The proxy did not let the request through.'
    if isinstance(e, requests.exceptions.SSLError):
        if 'CERTIFICATE_VERIFY_FAILED' in text:
            return 'The receiver\'s certificate could not be verified.'
        return 'No secure connection could be made (TLS).'
    if 'NameResolutionError' in text or 'getaddrinfo' in text or isinstance(e, socket.gaierror):
        return 'The receiver\'s name could not be resolved.'
    if 'refused' in text.lower():
        return 'The receiver refused the connection.'
    return 'No connection to the receiver.'


def send(prepared, timeout, verify_tls=True, proxies=None, secrets=()):
    started = time.monotonic()

    def result(ok, status=None, error=None, retry=False, retry_after=None, reply=None):
        return Result(ok, status, error, retry, retry_after, reply, int((time.monotonic() - started) * 1000))

    proxies = proxies or {}
    host = urlsplit(prepared.url).hostname or ''
    session = requests.Session()
    session.trust_env = False                      # no ~/.netrc, no environment behind the settings' back
    session.headers.clear()                        # what is sent is what the log shows
    adapter = _Adapter(max_retries=0)
    session.mount('http://', adapter)
    session.mount('https://', adapter)
    try:
        if proxies:
            try:
                for info in socket.getaddrinfo(host, None):
                    check_address(info[4][0])
            except OSError:
                pass                               # the proxy may know a name this host does not
        else:
            try:
                check_address(host)
            except ValueError:
                pass                               # a name: the connection itself is checked
        with session.request(prepared.method, prepared.url, headers=prepared.headers, data=prepared.body,
                             timeout=(min(timeout, 10), timeout), verify=_ca_bundle() if verify_tls else False,
                             proxies=proxies, allow_redirects=False, stream=True) as reply:
            body, cut = _read(reply, started, timeout)
            status = reply.status_code
            shown = {'headers': {k: hide(v, secrets) for k, v in reply.headers.items()
                                 if k.lower() in _REPLY_HEADERS},
                     'body': hide(body, secrets), 'body_cut': cut}
            if 200 <= status < 300:
                return result(True, status, reply=shown)
            if 300 <= status < 400:
                target = reply.headers.get('Location')
                where = mask_url(urljoin(prepared.url, target)) if target else None
                if where:
                    shown['headers']['Location'] = where
                return result(False, status, reply=shown, error='The receiver answered %d: it moved%s. IRIS does '
                              'not follow a redirect; use the new address.' % (status, ' to ' + where if where else ''))
            retry = status >= 500 or status in wv.RETRY_STATUSES
            return result(False, status, 'The receiver answered %d %s.' % (status, reply.reason or ''), retry,
                          _seconds(reply.headers.get('Retry-After')) if retry else None, shown)
    except AddressRefused:
        return result(False, error=REFUSED_MESSAGE)
    except requests.exceptions.Timeout:
        return result(False, error='No answer within %d seconds.' % timeout, retry=True)
    except (requests.exceptions.ConnectionError, requests.exceptions.ChunkedEncodingError) as e:
        if 'AddressRefused' in repr(e):
            return result(False, error=REFUSED_MESSAGE)
        return result(False, error=_connection_problem(e), retry=True)
    except (requests.exceptions.RequestException, ValueError, OSError) as e:
        return result(False, error='The request could not be sent (%s).' % e.__class__.__name__,
                      retry=isinstance(e, OSError) and not isinstance(e, ValueError))
    finally:
        session.close()


def _read(reply, started, timeout):
    """The start of the reply as text. A receiver that answers forever is cut off, not waited for: the status line has
    already said how it went."""
    data, cut = b'', False
    try:
        while True:
            chunk = reply.raw.read1(4096, decode_content=True)     # what is there now; read() waits for all 4096
            if not chunk:
                break
            data += chunk
            if len(data) > wv.REPLY_MAX or time.monotonic() - started > timeout:
                cut = True
                break
    except (HTTPError, OSError):
        cut = True
    return data[:wv.REPLY_MAX].decode(reply.encoding or 'utf-8', 'replace').replace('\x00', ''), cut
