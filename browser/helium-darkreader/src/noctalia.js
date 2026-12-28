/* =========================================================
   Dark — Noctalia theme source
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

   Only the `mode` line is used. The palette lines are ignored on purpose:
   the extension takes the dark/light decision from the desktop but paints
   with its own neutral colours (color.js), so it does not follow pywal. The
   palette is still written to the file because other extensions
   (helium-search, helium-vim, helium-deny) do colour themselves with it.
   ========================================================= */

(function (LD) {
    'use strict';

    LD.NOCTALIA_FILE = 'noctalia-theme.conf';

    function parseNoctalia(text) {
        const read = key => {
            const match = text.match(new RegExp('^[ \\t]*' + key + '[ \\t]+(\\S+)', 'm'));
            return match ? match[1] : null;
        };

        /* Prefer the mode Noctalia reports. The background is still read, but
           only to fall back on its luminance if an older script wrote colours
           without a mode line — it never reaches the engines as a colour. */
        const reported = read('mode');
        let mode = reported === 'dark' || reported === 'light' ? reported : null;

        if (!mode) {
            const raw = read('background');
            const background = raw ? LD.parse(raw) : null;
            mode = background && LD.luminance(background) > 0.5 ? 'light' : 'dark';
        }

        return LD.themeForMode(mode);
    }

    LD.parseNoctalia = parseNoctalia;

    /* Compares the whole theme, not just the mode: a profile that still has an
       older pywal palette in chrome.storage.local then reads as "different"
       and is refreshed to the built-in colours on the next poll. Two themes
       built by themeForMode() are identical when their modes match. */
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
