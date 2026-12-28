/* =========================================================
   λDark — stylesheet host
   =========================================================
   One constructable stylesheet, adopted by the document and by every shadow
   root the engines walk into. Chrome shares the parsed rules across all of
   them, so a page with a thousand web components still only costs one
   stylesheet — and because adoptedStyleSheets is not a DOM mutation, adding
   or updating it never wakes our own MutationObservers.
   ========================================================= */

(function (LD) {
    'use strict';

    LD.createSheetHost = function () {
        let sheet = null;
        let css = '';
        const fallbacks = new Map(); // root → <style> element

        try {
            sheet = new CSSStyleSheet();
            sheet.replaceSync('');
        } catch {
            sheet = null; // pre-73 browser: fall back to <style> elements
        }

        function adopt(root) {
            if (sheet) {
                const list = root.adoptedStyleSheets;
                if (list && list.indexOf(sheet) === -1) {
                    root.adoptedStyleSheets = list.concat(sheet);
                }
                return;
            }

            if (fallbacks.has(root)) return;

            const element = document.createElement('style');
            element.setAttribute('data-ld-sheet', '');
            element.textContent = css;
            fallbacks.set(root, element);

            const parent = root.head || root.documentElement || root;
            if (parent && parent.appendChild) parent.appendChild(element);
        }

        function release(root) {
            if (sheet) {
                const list = root.adoptedStyleSheets;
                if (list && list.indexOf(sheet) !== -1) {
                    root.adoptedStyleSheets = list.filter(item => item !== sheet);
                }
                return;
            }

            const element = fallbacks.get(root);
            if (element && element.parentNode) element.parentNode.removeChild(element);
            fallbacks.delete(root);
        }

        function setCss(text) {
            css = text || '';
            if (sheet) {
                sheet.replaceSync(css);
                return;
            }
            for (const element of fallbacks.values()) element.textContent = css;
        }

        function destroy() {
            setCss('');
            for (const root of Array.from(fallbacks.keys())) release(root);
            if (sheet) {
                /* Nothing to detach: release() is called by the engines for
                   every root they adopted, and the empty sheet is inert. */
            }
        }

        return { adopt, release, setCss, destroy };
    };

    /* ── shared CSS fragments ─────────────────────────────────────────── */

    /* Brightness/contrast/sepia/grayscale are applied as a single filter on
       <html>, exactly like Dark Reader. Returns an empty string when every
       value is at its default, because even a no-op filter would promote the
       whole page onto its own compositing layer. */
    LD.filterValue = function (options) {
        const parts = [];

        if (options.brightness !== 100) parts.push('brightness(' + options.brightness + '%)');
        if (options.contrast !== 100) parts.push('contrast(' + options.contrast + '%)');
        if (options.sepia > 0) parts.push('sepia(' + options.sepia + '%)');
        if (options.grayscale > 0) parts.push('grayscale(' + options.grayscale + '%)');

        return parts.join(' ');
    };

    /* Pre-inverts a colour so it comes back out unchanged after
       invert(1) hue-rotate(180deg), which is how filter mode paints the
       page background in the Noctalia surface colour. */
    LD.preInvert = function (color) {
        return LD.format(LD.invert(color));
    };
})(globalThis.LD || (globalThis.LD = {}));
