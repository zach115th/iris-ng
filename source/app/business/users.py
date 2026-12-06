#  IRIS Source Code
#  Copyright (C) 2024 - DFIR-IRIS
#  contact@dfir-iris.org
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
from app import db
from app.business.errors import BusinessProcessingError
from app.business.mfa_attempts import clear_attempts
from app.datamgmt.manage.manage_users_db import get_active_user
from app.datamgmt.manage.manage_users_db import get_user
from app.iris_engine.access_control.utils import ac_recompute_effective_ac


def users_recompute_effective_access(user_id: int):
    """Recomputes a user's effective case access. iris-ng (2.43.2): an id that names no user is refused - the
    recompute wrote rows for it and the request failed (a 500)."""
    if get_user(user_id) is None:
        raise BusinessProcessingError(f'User with id {user_id} is not found')
    ac_recompute_effective_ac(user_id)


def users_reset_mfa(user_id: int = None):
    """
    Resets a user MFA by setting to none its MFA token
    """
    user = get_active_user(user_id=user_id)
    if user is None:
        raise BusinessProcessingError(f'User with id {user_id} is not found')

    user.mfa_secrets = None
    user.mfa_setup_complete = False
    clear_attempts(user)

    db.session.commit()

