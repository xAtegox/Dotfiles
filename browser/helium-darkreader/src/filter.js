/* =========================================================
   λDark — filter engine
   =========================================================
   One invert + hue-rotate on <html>, then the same filter again on every
   media element so photographs and videos come back the right way up.

   Effectively free — no DOM walking, no style recalculation — at the cost
   of being the crudest result. Colours that were chosen to sit together keep
   their relationships, but brand colours shift and background images set from
   a class (rather than an inline style) get inverted with everything else.

   Worth knowing: because <html>'s filter is applied *after* a child's own
   filter, media ends up with only the brightness/contrast part of the filter,
   which is exactly what we want.

   Pages that are already dark are left completely alone.
   ========================================================= */

(function (LD) {
    'use strict';

    const INVERT = 'invert(1) hue-rotate(180deg)';

    /* Luminance below which a page counts as already dark. Conservative on
       purpose: a false positive here would leave a light page untouched. */
    const ALREADY_DARK = 0.3;

    function cssFor(theme, options) {
        const page = [INVERT];
        const extra = LD.filterValue(options);
        if (extra) page.push(extra);

        const surface = LD.format(theme.surface);
        const thumb = LD.format(theme.accent);

        const parts = [
            /* The background is pre-inverted so it comes back out as the
               Noctalia surface rather than black. */
            'html{background-color:' + LD.preInvert(theme.background) + '!important;' +
            'filter:' + page.join(' ') + '!important;color-scheme:light!important}',

            /* Body backgrounds would otherwise cover that surface. */
            'body{background-color:transparent!important}',

            /* Everything that must not be inverted twice. */
            'html img,html video,html picture,html canvas,html svg image,' +
            'html iframe,html embed,html object,html [style*="background-image"]{' +
            'filter:' + INVERT + '!important}',

            /* The root scrollbar is painted outside the filtered subtree, so
               it needs real colours rather than pre-inverted ones. */
            'html::-webkit-scrollbar{width:12px;height:12px;background-color:' + surface + '}',
            'html::-webkit-scrollbar-thumb{background-color:' + thumb + ';border-radius:6px}',
        ];

        return parts.join('\n');
    }

    /* A page that already ships a dark theme would be turned light by the
       invert, which is worse than doing nothing. */
    function pageIsAlreadyDark() {
        const element = document.body || document.documentElement;
        if (!element) return false;

        const colour = LD.parseAny(getComputedStyle(element).backgroundColor);
        if (!colour || colour.a < 0.5) return false;

        return LD.luminance(colour) < ALREADY_DARK;
    }

    function create() {
        let host = null;
        let theme = null;
        let options = null;
        let running = false;
        let observers = [];
        let timer = 0;

        function build() {
            const dark = pageIsAlreadyDark();
            const parts = [];

            if (!dark) parts.push(cssFor(theme, options));

            /* Dimming still makes sense on a page that is dark on its own,
               but it must not drag the invert back in with it. */
            if (options.dimImages > 0) {
                const amount = (1 - (options.dimImages / 100) * 0.55).toFixed(3);
                const base = dark ? '' : INVERT + ' ';
                parts.push('html img,html video,html picture{filter:' + base +
                    'brightness(' + amount + ')!important}');
            }

            host.setCss(parts.join('\n'));
        }

        function schedule() {
            if (!running || timer) return;
            timer = setTimeout(() => {
                timer = 0;
                build();
            }, 250);
        }

        function apply(nextTheme, nextOptions) {
            theme = nextTheme;
            options = nextOptions;
            running = true;

            if (!host) host = LD.createSheetHost();
            host.adopt(document);
            build();

            /* Stylesheet or class changes can flip a page between light and
               dark, so the "already dark" check is re-run. */
            const observer = new MutationObserver(schedule);
            observer.observe(document, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'style', 'href'],
            });
            observers.push(observer);
        }

        function update(nextTheme, nextOptions) {
            theme = nextTheme;
            options = nextOptions;
            build();
        }

        function remove() {
            running = false;

            if (timer) {
                clearTimeout(timer);
                timer = 0;
            }

            for (const observer of observers) observer.disconnect();
            observers = [];

            if (host) {
                host.release(document);
                host.destroy();
                host = null;
            }
        }

        return { apply, update, remove };
    }

    LD.FilterEngine = { create };
})(globalThis.LD || (globalThis.LD = {}));
