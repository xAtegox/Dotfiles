/* =========================================================
   λDark — content script
   =========================================================
   Decides, per frame, whether to darken anything at all, then hands the
   theme and settings to the engine layer.

   Two jobs beyond that:

     * publishes data-ld-mode on <html>, which is the only channel available
       to the isolated world for telling the main-world script what to answer
       prefers-color-scheme with

     * in the top frame, polls the Noctalia theme file and publishes it to
       chrome.storage.local. Every other frame — including cross-origin
       iframes, which get their own copy of this script — just listens for the
       storage change, so a page with twenty frames still costs one file read
       per poll.
   ========================================================= */

(function (LD) {
    'use strict';

    if (!/^(https?|file|about):$/.test(location.protocol)) return;

    const POLL_MS = 2000;
    const MODE_ATTR = 'data-ld-mode';

    const isTop = (() => {
        try {
            return window.top === window;
        } catch {
            return false;
        }
    })();

    const host = LD.hostOf(location.href);

    let settings = LD.resolveSettings(null);
    let theme = LD.FALLBACK_THEME;
    let loaded = false;
    let lastText = null;

    /* ── applying ─────────────────────────────────────────────────────── */

    function setModeAttribute(value) {
        const element = document.documentElement;
        if (!element) return;

        if (value) element.setAttribute(MODE_ATTR, value);
        else element.removeAttribute(MODE_ATTR);
    }

    function apply() {
        if (!loaded) return;

        const options = LD.resolveSite(settings, host);
        const active = LD.isActive(options, theme);

        /* Spoofing is what lets a site that ships its own dark theme use it,
           instead of being recoloured by us. When the extension is off it is
           removed entirely, and the main-world script falls back to the
           browser's real preference. */
        setModeAttribute(options.spoofColorScheme && options.enabled
            ? (active ? 'dark' : 'light')
            : null);

        if (active) LD.Engine.apply(theme, options);
        else LD.Engine.stop();
    }

    /* document_start can arrive before <html> exists in the parser's view. */
    function whenRooted(callback) {
        if (document.documentElement) {
            callback();
            return;
        }

        const observer = new MutationObserver(() => {
            if (!document.documentElement) return;
            observer.disconnect();
            callback();
        });
        observer.observe(document, { childList: true, subtree: true });
    }

    /* ── Noctalia theme file ──────────────────────────────────────────── */

    async function readThemeFile() {
        const url = chrome.runtime.getURL(LD.NOCTALIA_FILE) + '?t=' + Date.now();
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw new Error('noctalia-theme.conf: ' + response.status);
        return response.text();
    }

    async function poll() {
        let text;
        try {
            text = await readThemeFile();
        } catch {
            return; // no Noctalia running, or the symlink is missing
        }

        if (!text || text === lastText) return;
        lastText = text;

        const parsed = LD.parseNoctalia(text);
        if (LD.themesEqual(parsed, theme)) return;

        theme = parsed;
        apply();

        /* Published so iframes and the popup see it without reading the file
           themselves. */
        try {
            await chrome.storage.local.set({ [LD.KEY_THEME]: parsed });
        } catch {
            /* context invalidated mid-flight — nothing to do */
        }
    }

    function startPolling() {
        poll();

        setInterval(() => {
            if (!document.hidden) poll();
        }, POLL_MS);

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) poll();
        });
    }

    /* ── lifecycle ────────────────────────────────────────────────────── */

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;

        if (changes[LD.KEY_SETTINGS]) {
            settings = LD.resolveSettings(changes[LD.KEY_SETTINGS].newValue);
        }
        if (changes[LD.KEY_THEME] && changes[LD.KEY_THEME].newValue) {
            theme = changes[LD.KEY_THEME].newValue;
        }

        apply();
    });

    async function init() {
        let stored = {};
        try {
            stored = await chrome.storage.local.get([LD.KEY_SETTINGS, LD.KEY_THEME]);
        } catch {
            return; // extension was reloaded underneath us
        }

        settings = LD.resolveSettings(stored[LD.KEY_SETTINGS]);
        theme = stored[LD.KEY_THEME] || null;

        if (!theme) {
            /* First frame on a fresh profile: read the file ourselves rather
               than waiting for the background worker to wake up. */
            try {
                const text = await readThemeFile();
                lastText = text;
                theme = LD.parseNoctalia(text);
                if (isTop) chrome.storage.local.set({ [LD.KEY_THEME]: theme });
            } catch {
                theme = null;
            }
        }

        if (!theme) theme = LD.FALLBACK_THEME;

        loaded = true;

        whenRooted(apply);
        if (isTop) startPolling();
    }

    init();
})(globalThis.LD || (globalThis.LD = {}));
