/* =========================================================
   λDark — Noctalia theme source
   =========================================================
   A browser extension cannot run shell commands, so Noctalia's current theme
   is published as a small key/value file instead:

     ~/.local/state/noctalia/browser-theme.conf

   written by ~/.config/scripts/system/noctalia-browser-theme on every
   theme_mode_changed and colors_changed hook. That file is symlinked into
   this extension as noctalia-theme.conf, which makes it reachable over
   chrome-extension://… through web_accessible_resources.

   The format is deliberately the same as the kitty bar theme, so anything
   that already parses one can parse the other:

     mode dark
     background #212425
     foreground #c7c8c8
     surface_container #303334
     accent #bec0b2
   ========================================================= */

(function (LD) {
    'use strict';

    LD.NOCTALIA_FILE = 'noctalia-theme.conf';

    function parseNoctalia(text) {
        const read = key => {
            const match = text.match(new RegExp('^[ \\t]*' + key + '[ \\t]+(\\S+)', 'm'));
            return match ? match[1] : null;
        };

        const colour = key => {
            const raw = read(key);
            if (!raw) return null;
            const parsed = LD.parse(raw);
            return parsed ? { r: parsed.r, g: parsed.g, b: parsed.b } : null;
        };

        const background = colour('background');
        const foreground = colour('foreground');
        const surface = colour('surface_container');
        const accent = colour('accent');

        /* Prefer the mode Noctalia reports. Falling back to the surface
           luminance keeps things working if the file was written by an older
           version of the script that only carried colours. */
        const reported = read('mode');
        let mode = reported === 'dark' || reported === 'light' ? reported : null;
        if (!mode) {
            mode = background && LD.luminance(background) > 0.5 ? 'light' : 'dark';
        }

        const fallback = LD.FALLBACK_THEME;

        return {
            mode,
            background: background || fallback.background,
            text: foreground || fallback.text,
            surface: surface || background || fallback.surface,
            accent: accent || foreground || fallback.accent,
        };
    }

    LD.parseNoctalia = parseNoctalia;

    /* Two themes are never identical when the file has not changed, so the
       polling loop can compare the raw text instead of the parsed object. */
    LD.themesEqual = function (a, b) {
        if (!a || !b) return false;
        if (a.mode !== b.mode) return false;

        return ['background', 'text', 'surface', 'accent'].every(key => {
            const left = a[key];
            const right = b[key];
            if (!left || !right) return left === right;
            return left.r === right.r && left.g === right.g && left.b === right.b;
        });
    };
})(globalThis.LD || (globalThis.LD = {}));
