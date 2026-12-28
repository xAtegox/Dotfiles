/* =========================================================
   λDark — settings
   =========================================================
   One flat bag of defaults, plus the per-site override resolution the
   content scripts and the UI both use. Everything lives in
   chrome.storage.local under two keys:

     settings — the user's preferences (this file)
     theme    — the last Noctalia palette + mode we read (noctalia.js)
   ========================================================= */

(function (LD) {
    'use strict';

    LD.KEY_SETTINGS = 'settings';
    LD.KEY_THEME = 'theme';

    LD.MODES = ['dynamic', 'static', 'filter'];

    LD.DEFAULT_SETTINGS = {
        enabled: true,

        /* dynamic — walk the DOM, override the colours each element actually
                     resolves to. Follows React/Vue re-renders, cheapest per
                     paint, but blind to :hover and ::before rules.
           static  — rewrite the page's own stylesheets, so :hover and
                     pseudo-elements come along for the ride. Heavier on load.
           filter  — one invert/hue-rotate filter on <html>. Effectively free,
                     crudest result. */
        mode: 'dynamic',

        /* Dark or light is decided by Noctalia, not by the browser: when the
           desktop is light the extension stays out of the way entirely. */
        followNoctalia: true,

        brightness: 100,
        contrast: 100,
        sepia: 0,
        grayscale: 0,

        /* How far to dim images, which are otherwise left at full brightness
           because inverting photographs looks wrong. */
        dimImages: 0,

        /* Answer prefers-color-scheme like the page's mode, so sites that ship
           their own dark theme use it instead of being recoloured. */
        spoofColorScheme: true,

        /* hostname → partial override, e.g. { "github.com": { mode: "static" } } */
        sites: {},
    };

    /* Overrides that are safe to set per site; everything else stays global. */
    LD.SITE_KEYS = ['enabled', 'mode', 'brightness', 'contrast', 'sepia', 'grayscale', 'dimImages'];

    LD.hostOf = function (url) {
        try {
            return new URL(url).hostname.replace(/^www\./, '');
        } catch {
            return '';
        }
    };

    /* Fills in anything missing and drops values of the wrong shape, so a
       half-written storage entry can never take the engines down. */
    LD.resolveSettings = function (raw) {
        const settings = Object.assign({}, LD.DEFAULT_SETTINGS);
        if (!raw || typeof raw !== 'object') return settings;

        for (const key of Object.keys(LD.DEFAULT_SETTINGS)) {
            const value = raw[key];
            if (key === 'sites') {
                settings.sites = value && typeof value === 'object' ? value : {};
                continue;
            }
            if (typeof value === typeof LD.DEFAULT_SETTINGS[key]) settings[key] = value;
        }

        if (LD.MODES.indexOf(settings.mode) === -1) settings.mode = LD.DEFAULT_SETTINGS.mode;
        settings.brightness = LD.clampSetting(settings.brightness, 50, 150);
        settings.contrast = LD.clampSetting(settings.contrast, 50, 150);
        settings.sepia = LD.clampSetting(settings.sepia, 0, 100);
        settings.grayscale = LD.clampSetting(settings.grayscale, 0, 100);
        settings.dimImages = LD.clampSetting(settings.dimImages, 0, 100);

        return settings;
    };

    LD.clampSetting = function (value, min, max) {
        const number = Number(value);
        if (!Number.isFinite(number)) return min;
        return Math.min(max, Math.max(min, Math.round(number)));
    };

    /* Exact host first, then the closest parent domain, so a rule for
       "example.com" also covers "docs.example.com". */
    LD.siteOverride = function (settings, host) {
        if (!host || !settings.sites) return null;

        if (settings.sites[host]) return settings.sites[host];

        const parts = host.split('.');
        for (let i = 1; i < parts.length; i++) {
            const parent = parts.slice(i).join('.');
            if (settings.sites[parent]) return settings.sites[parent];
        }

        return null;
    };

    /* Global settings with the current site's overrides folded in. This is
       what the engines are handed. */
    LD.resolveSite = function (settings, host) {
        const options = Object.assign({}, settings, { host });
        const override = LD.siteOverride(settings, host);
        if (!override) return options;

        for (const key of LD.SITE_KEYS) {
            if (override[key] === undefined) continue;
            options[key] = key === 'mode' && LD.MODES.indexOf(override[key]) === -1
                ? settings.mode
                : override[key];
        }

        return options;
    };

    /* Whether the extension should be doing anything at all on this page. */
    LD.isActive = function (options, theme) {
        if (!options.enabled) return false;
        if (!options.followNoctalia) return true;
        return theme.mode === 'dark';
    };
})(globalThis.LD || (globalThis.LD = {}));
