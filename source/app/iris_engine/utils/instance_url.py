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

"""The address people open IRIS at, as typed by an administrator (iris-ng 2026-12-14). Import-free.

`server_settings.instance_url`: links in webhooks and emails are made with it. IRIS cannot know it by itself: behind a
proxy, in a worker or in a beat task there is no request to read it from.
"""

import re
from urllib.parse import urlsplit

INSTANCE_URL_MAX = 512


def clean_instance_url(value):
    """`https://iris.example.org` - a path is kept, a trailing slash is not; None or blank = none. Raises ValueError
    with a message for the administrator."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if not isinstance(value, str) or len(value) > INSTANCE_URL_MAX:
        raise ValueError('The address must be text of at most %d characters.' % INSTANCE_URL_MAX)
    value = value.strip().rstrip('/')
    wrong = ValueError('The address must look like https://iris.example.org.')
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        raise wrong from None
    if parts.scheme not in ('http', 'https') or not parts.hostname or port == 0 or '@' in parts.netloc \
            or re.search(r'[\s<>"\\?#\x00-\x1f\x7f]', value):
        raise wrong
    return value
