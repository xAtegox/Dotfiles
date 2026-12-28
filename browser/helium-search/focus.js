/* =========================================================
   Search — new tab focus shim
   =========================================================
   Chromium hard-codes keyboard focus into the omnibox for
   chrome_url_overrides new-tab pages and will not let the page take it
   back (Chromium bug WontFix). Re-entering the page as a normal
   navigation lifts that restriction, so the real page can focus its own
   search field and the browser's auto-hiding toolbar may collapse.

   This lives in its own file on purpose: MV3 extension pages enforce
   `script-src 'self'`, so an inline <script> here is silently blocked by
   the default CSP and the redirect would never run. */

if (!location.search) {
    const url = new URL(location.href);
    url.search = "?focus";

    /* replace(), not an assignment: an assignment would leave the
       un-focused page in history and trap the Back button in a loop. */
    location.replace(url.href);
}
