#  IRIS Source Code
#  Copyright (C) 2021 - Airbus CyberSecurity (SAS)
#  contact@dfir-iris.org
#  Created by Lukas Zurschmiede @LukyLuke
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
import logging
import os
import re
import shutil
import uuid

from pathlib import Path
from urllib.parse import parse_qs
from urllib.parse import urlsplit
from docx.enum.text import WD_PARAGRAPH_ALIGNMENT
from docxtpl import DocxTemplate

from docx_generator.exceptions.rendering_error import RenderingError
from docx_generator.globals.picture_globals import PictureGlobals

from app.datamgmt.datastore.datastore_db import datastore_get_local_file_path


def _patch_picture_globals_alignment():
    """Monkeypatch docx_generator's PictureGlobals.__init__ for python-docx >= 1.x.

    docx_generator's 0.8.0 code (source/docx_generator/) builds its alignment table with::

        for member in WD_PARAGRAPH_ALIGNMENT.__members__:
            self._available_alignment_values.append(member.name)

    On python-docx >= 1.x, ``EnumMeta.__members__`` is a ``mappingproxy`` whose
    iteration yields the member *names as plain strings*, so ``member.name`` raises
    ``AttributeError: 'str' object has no attribute 'name'`` and every report
    generation 500s. docx_generator instantiates ``PictureGlobals`` directly during
    rendering (``globals/globals.py``), so subclassing ImageHandler alone is not
    enough — we patch the base class once, at import time, idempotently.
    """
    if getattr(PictureGlobals, '_iris_alignment_patched', False):
        return

    _original_init = PictureGlobals.__init__

    def _patched_init(self, template, base_path):
        self._template = template
        self._base_path = base_path
        self._output_path = os.path.join(base_path, 'tmp', 'images')
        # list(mappingproxy) yields the member names as strings on every
        # python-docx version — exactly the list the original loop intended.
        self._available_alignment_values = list(WD_PARAGRAPH_ALIGNMENT.__members__)
        self._logger = logging.getLogger('docx_generator.globals.picture_globals')

    PictureGlobals.__init__ = _patched_init
    PictureGlobals._iris_alignment_patched = True


_patch_picture_globals_alignment()


# The path of a datastore file's link, as the datastore's "Copy link" and Markdown link write it:
# [https://<host>]/datastore/file/view/<file id>?cid=<case id>. Ids past 18 digits are refused before any query: a
# number past bigint would abort the request's transaction.
_DATASTORE_VIEW_PATH = re.compile(r'^/datastore/file/view/(\d{1,18})$', re.ASCII)
_CASE_ID = re.compile(r'^\d{1,18}$', re.ASCII)

NOT_FROM_DATASTORE = "only an image stored in this case's datastore is added to a report"
FROM_ANOTHER_CASE = "the image is stored in another case's datastore"
NOT_IN_DATASTORE = "the image is not in this case's datastore"
FILE_MISSING = "the image's file is missing on the server"
UNREADABLE = "the image could not be read"


class ImageRefused(Exception):
    """An image a report does not add; ``reason`` is the note written in its place (fixed text, no case content)."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


class ImageHandler(PictureGlobals):
    """The images a report's Markdown names (``![alt](link)``), for docx_generator's markdown filter.

    Only a datastore file of the report's own case is added. Anything else - a remote URL (never fetched), a path on
    the server, another case's file, a file that is missing or cannot be read - becomes a one-line note in the report,
    which still renders. The route that generates a report has already checked the user's access to its case.
    """

    def __init__(self, template: DocxTemplate, base_path: str, case_id: int = None):
        # NOTE: We intentionally do NOT call PictureGlobals.__init__ here.
        # docx_generator's 0.8.0 code (source/docx_generator/) builds its alignment table with
        #   for member in WD_PARAGRAPH_ALIGNMENT.__members__:
        #       self._available_alignment_values.append(member.name)
        # On python-docx >= 1.x, EnumMeta.__members__ is a mappingproxy whose
        # iteration yields the member *names* as plain strings, so member.name
        # raises "AttributeError: 'str' object has no attribute 'name'" and any
        # report generation 500s. We replicate the parent's setup here with a
        # version-agnostic alignment loop. Keep the rest of the assignments in
        # sync with PictureGlobals.__init__ (source/docx_generator/globals/picture_globals.py).
        self._template = template
        self._base_path = base_path
        self._output_path = os.path.join(base_path, 'tmp', 'images')

        self._available_alignment_values = list(WD_PARAGRAPH_ALIGNMENT.__members__)

        self._logger = logging.getLogger(__name__)
        self._case_id = case_id

    def add_picture(self, image_path: str, position: str = 'CENTER'):
        os.makedirs(self._output_path, exist_ok=True)
        try:
            local_path = self._datastore_copy(image_path)
            return self._process_local(local_path, position)
        except ImageRefused as refused:
            reason = refused.reason
        except Exception as e:  # docx_generator's RenderingError, python-docx refusing the file, a failed copy
            reason = UNREADABLE
            self._logger.warning(f'Report image could not be read: {type(e).__name__}: {e}')

        self._logger.warning(f'Report image not included ({reason}): {str(image_path)[:200]!r}')
        return self._note(reason)

    def _process_remote(self, image_path: str) -> str:
        """docx_generator's downloader: never used for a report's Markdown (no URL is fetched)."""
        raise ImageRefused(NOT_FROM_DATASTORE)

    def _datastore_copy(self, image_path: str) -> str:
        """A copy, in the report's output folder, of the datastore file the link names - only the report's case's."""
        try:
            parts = urlsplit(str(image_path).strip())
        except ValueError:
            raise ImageRefused(NOT_FROM_DATASTORE)
        match = _DATASTORE_VIEW_PATH.match(parts.path)
        if parts.scheme not in ('', 'http', 'https') or match is None:
            raise ImageRefused(NOT_FROM_DATASTORE)

        cids = parse_qs(parts.query).get('cid') or []
        if len(cids) != 1 or not _CASE_ID.match(cids[0]):
            raise ImageRefused(NOT_FROM_DATASTORE)
        if self._case_id is None or int(cids[0]) != int(self._case_id):
            raise ImageRefused(FROM_ANOTHER_CASE)

        has_error, dsf = datastore_get_local_file_path(int(match.group(1)), int(self._case_id))
        if has_error:
            raise ImageRefused(NOT_IN_DATASTORE)
        if not Path(dsf.file_local_name).is_file():
            raise ImageRefused(FILE_MISSING)

        file_ext = os.path.splitext(dsf.file_original_name or '')[1]
        file_name = os.path.join(self._output_path, str(uuid.uuid4())) + file_ext
        return shutil.copy(dsf.file_local_name, file_name)

    def _note(self, reason: str):
        """The note written where a refused image would have been."""
        sub_document = self._template.new_subdoc()
        sub_document.add_paragraph(f'[Image not included: {reason}.]')
        return sub_document
