/* =========================================================
   λDark — engine selection
   =========================================================
   Keeps exactly one engine alive at a time and swaps it when the mode
   changes. Everything is idempotent: applying the same theme and settings
   twice is free, which matters because a content script calls apply() from
   the storage listener, the polling loop and the initial load.
   ========================================================= */

(function (LD) {
    'use strict';

    let current = null;
    let signature = '';

    function describe(theme, options) {
        return [
            theme.mode,
            LD.toHex(theme.background),
            LD.toHex(theme.text),
            LD.toHex(theme.surface),
            LD.toHex(theme.accent),
            options.mode,
            options.enabled,
            options.brightness,
            options.contrast,
            options.sepia,
            options.grayscale,
            options.dimImages,
        ].join('|');
    }

    function create(mode) {
        if (mode === 'filter') return LD.FilterEngine.create();
        if (mode === 'static') return LD.StaticEngine.create();
        return LD.DynamicEngine.create();
    }

    function apply(theme, options) {
        const next = describe(theme, options);

        if (current && current.mode === options.mode) {
            if (next === signature) return;
            signature = next;
            current.engine.update(theme, options);
            return;
        }

        stop();

        const engine = create(options.mode);
        current = { mode: options.mode, engine };
        signature = next;
        engine.apply(theme, options);
    }

    function stop() {
        if (!current) return;

        current.engine.remove();
        current = null;
        signature = '';
    }

    LD.Engine = { apply, stop };
})(globalThis.LD || (globalThis.LD = {}));
