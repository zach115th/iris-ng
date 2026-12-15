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

"""The passwords, tokens and signing secrets of webhooks at rest: AES-256-GCM, the key derived from SECRET_KEY.

A database copy alone does not reveal them - except where IRIS generated SECRET_KEY itself, which then sits in the
same database (`runtime_secret`). When SECRET_KEY changes they can no longer be read: the page says so and asks for
them again, and a delivery that needs one waits instead of going out without it.
"""

import base64
import binascii
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app import app

MASK = '\u2022' * 8
_VERSION = 'v1:'
_INFO = b'iris-ng webhook secrets v1'


class SecretUnreadable(Exception):
    """A stored secret cannot be opened with this server's SECRET_KEY."""


def _key() -> bytes:
    secret_key = app.config.get('SECRET_KEY')
    if not secret_key:
        raise SecretUnreadable('this process has no SECRET_KEY')
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=_INFO).derive(str(secret_key).encode('utf-8'))


def seal(value: str) -> str:
    nonce = os.urandom(12)
    return _VERSION + base64.b64encode(nonce + AESGCM(_key()).encrypt(nonce, value.encode('utf-8'), None)).decode()


def unseal(token: str) -> str:
    if not isinstance(token, str) or not token.startswith(_VERSION):
        raise SecretUnreadable('not a stored secret')
    try:
        raw = base64.b64decode(token[len(_VERSION):], validate=True)
        return AESGCM(_key()).decrypt(raw[:12], raw[12:], None).decode('utf-8')
    except (InvalidTag, binascii.Error, ValueError) as e:
        raise SecretUnreadable('the server\'s secret key changed since it was saved') from e


def readable(token) -> bool:
    """True when a stored secret opens (None / '' = nothing stored, nothing wrong)."""
    if not token:
        return True
    try:
        unseal(token)
        return True
    except SecretUnreadable:
        return False
