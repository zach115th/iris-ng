# docx_generator

The engine IRIS-NG renders `.docx` reports with (`app/iris_engine/reporter/`): it renders a Word template with Jinja
through docxtpl, adds the `markdown` filter and the template functions (`addPicture`, `addSubDocument` and the rest),
and renders the result again while it still holds a tag.

## Where it comes from

Up to IRIS-NG-v2.37.3 it was installed from a wheel, `source/dependencies/docx_generator-0.8.0-py3-none-any.whl`. This
folder is that wheel's source, file for file:

- 18 of its 19 modules are the public `dfir-iris/docx-generator` repository at commit `6b2d68f` (version 0.8.0);
- `docx_generator.py` adds a sandboxed Jinja environment (`DocxJinjaEnv`) that no public release has.

Two fixes from that repository's version 0.9.1 are applied by hand:

- `globals/picture_globals.py` creates the images folder with its parents (`Path(...).mkdir(parents=True,
  exist_ok=True)`);
- `docx_generator.py` re-raises a `RenderingError` raised while rendering (by a template function such as
  `addSubDocument`) as it is, instead of wrapping it in another.

Version 0.9.1 itself is not used: it drops the sandbox.

Its requirements are pinned in `source/requirements.txt`: python-docx, docxtpl, docxcompose and mistletoe; Jinja2,
MarkupSafe and requests come with IRIS's own requirements.

## Licences

LGPL-3.0, as IRIS (`LICENSE.txt`). `adapters/docx/docx_adapter.py` and `adapters/mistletoe/DocxRenderer.py` are taken
or adapted from the Sarna tool (https://github.com/rsrdesarrollo/sarna), under the MIT licence in `LICENSE-sarna.txt`.

## IRIS's layer on top

These files carry no IRIS behaviour of their own; IRIS builds on them in `app/iris_engine/reporter/`:

- `report_render.py`: `IrisDocxGenerator` overrides `_set_jinja2_custom_environment` (keep its name and signature) so
  that case content printed into a report stays text in every render pass;
- `ImageHandler.py`: a `PictureGlobals` subclass that adds only images stored in the report's own case's datastore;
  it also patches `PictureGlobals.__init__`'s alignment list for python-docx 1.x.
