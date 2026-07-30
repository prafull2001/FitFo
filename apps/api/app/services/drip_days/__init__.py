"""One module per day of the 31-day lead-nurture drip.

``day_01.py`` … ``day_31.py``, each exporting
``build(ctx: DripContext) -> RenderedEmail``. Loaded by name from
:func:`app.services.coaching_drip_emails.build_drip_email`, so adding or
reworking a day never touches the renderer.
"""
