/* =========================================================
   λDark — static engine
   =========================================================
   Rewrites the page's own stylesheets instead of the DOM: every rule that
   mentions a colour is re-emitted with the dark equivalent, in a stylesheet
   adopted *after* the page's own.

   That ordering matters. Because the rewritten rules keep the original
   selectors and carry no !important, the cascade behaves exactly as the
   author intended — a more specific page rule still wins, and so does a
   page rule that is already !important. Nothing here can fight the page.

   What it buys over the dynamic engine is fidelity for anything the DOM
   walker cannot see: :hover, :focus, ::before, ::selection, @media blocks.
   What it costs is that it only sees stylesheets, so inline style attributes
   are untouched, and it has to parse every rule on the page.

   Cross-origin stylesheets cannot be read from the page, so they are fetched
   through the service worker and rewritten the same way.
   ========================================================= */

(function (LD) {
    'use strict';

    const REBUILD_DEBOUNCE_MS = 250;

    function mapperFor(property) {
        if (property === 'color' || property === 'caret-color' ||
            property === '-webkit-text-fill-color' ||
            property === 'text-decoration-color' || property === 'accent-color' ||
            property === 'box-shadow' || property === 'text-shadow' ||
            property === 'outline' || property.startsWith('outline-')) {
            return LD.darkForeground;
        }

        if (property === 'fill' || property === 'stroke' ||
            property === '-webkit-text-stroke-color') {
            return LD.darkGraphic;
        }

        /* Custom properties are used for both backgrounds and text, so the
           only safe guess is "invert whichever way it leans". */
        if (property.startsWith('--')) return LD.darkGraphic;

        if (property === 'background' || property.startsWith('background-') ||
            property === 'border' || property.startsWith('border-') ||
            property.startsWith('column-rule') ||
            property === 'scrollbar-color' || property === 'scrollbar-thumb-color') {
            return LD.darkBackground;
        }

        return null;
    }

    function create() {
        let theme = null;
        let options = null;
        let running = false;
        let generation = 0;
        let timer = 0;
        let observer = null;

        const hosts = new Map();   // root → stylesheet host

        function hostFor(root) {
            let host = hosts.get(root);
            if (!host) {
                host = LD.createSheetHost();
                hosts.set(root, host);
            }
            return host;
        }

        /* ── rule rendering ───────────────────────────────────────────── */

        function mapWholeValue(value, mapper) {
            const normalised = LD.normalize(value);
            if (!normalised) return null;

            const colour = LD.parse(normalised);
            if (!colour) return null;

            const mapped = mapper(colour, theme);
            return mapped ? LD.format(mapped) : null;
        }

        function renderStyle(style) {
            let body = '';

            for (let i = 0; i < style.length; i++) {
                const property = style.item(i);
                const mapper = mapperFor(property);
                if (!mapper) continue;

                const value = style.getPropertyValue(property);
                /* Tokens cover gradients and shorthands; the whole-value pass
                   picks up the single named colours ("color: white") that
                   never appear in computed values but are everywhere in
                   authored CSS. */
                const mapped = LD.mapTokens(value, theme, mapper) ||
                    mapWholeValue(value, mapper);

                if (mapped) body += property + ':' + mapped + ';';
            }

            return body;
        }

        function renderRules(rules, out) {
            for (const rule of rules) {
                const type = rule.type;

                if (type === CSSRule.STYLE_RULE) {
                    const body = renderStyle(rule.style);
                    if (body) out.push(rule.selectorText + '{' + body + '}');
                    continue;
                }

                if (type === CSSRule.MEDIA_RULE || type === CSSRule.SUPPORTS_RULE) {
                    const inner = [];
                    renderRules(rule.cssRules, inner);
                    if (!inner.length) continue;

                    const at = type === CSSRule.MEDIA_RULE ? '@media ' : '@supports ';
                    out.push(at + rule.conditionText + '{' + inner.join('') + '}');
                }

                /* @keyframes, @font-face and @page carry no colours we can
                   safely touch. */
            }
        }

        function rulesFromText(text) {
            try {
                const scratch = new CSSStyleSheet();
                scratch.replaceSync(text);
                return scratch.cssRules;
            } catch {
                return [];
            }
        }

        function readRules(sheet) {
            try {
                return sheet.cssRules;
            } catch {
                return null; // cross-origin
            }
        }

        function isOurs(sheet) {
            const node = sheet.ownerNode;
            return !!(node && node.getAttribute && node.getAttribute('data-ld-sheet') !== null);
        }

        /* ── shadow roots ─────────────────────────────────────────────── */

        function collectRoots() {
            const roots = [document];

            if (!document.documentElement) return roots;

            const walker = document.createTreeWalker(
                document.documentElement,
                NodeFilter.SHOW_ELEMENT,
            );

            let node;
            while ((node = walker.nextNode())) {
                if (node.shadowRoot) roots.push(node.shadowRoot);
            }

            return roots;
        }

        /* ── building ─────────────────────────────────────────────────── */

        function documentCss() {
            const parts = [':root{color-scheme:dark!important}'];

            const filter = LD.filterValue(options);
            if (filter) parts.push('html{filter:' + filter + '!important}');

            if (options.dimImages > 0) {
                const amount = (1 - (options.dimImages / 100) * 0.55).toFixed(3);
                parts.push('html[data-ld-mode="dark"] img,html[data-ld-mode="dark"] video,' +
                    'html[data-ld-mode="dark"] picture{filter:brightness(' + amount +
                    ')!important}');
            }

            return parts.join('\n');
        }

        async function build() {
            if (!running) return;

            const mine = ++generation;
            const units = [];
            const jobs = [];

            for (const root of collectRoots()) {
                const host = hostFor(root);
                host.adopt(root);

                /* Slots keep the rewritten rules in stylesheet order even
                   though the cross-origin ones only arrive later. */
                const unit = {
                    host,
                    head: root === document ? documentCss() : '',
                    slots: [],
                };
                units.push(unit);

                for (const sheet of Array.from(root.styleSheets || [])) {
                    if (!sheet || isOurs(sheet)) continue;

                    const slot = { css: '' };
                    unit.slots.push(slot);

                    const rules = readRules(sheet);
                    if (rules) {
                        const out = [];
                        renderRules(rules, out);
                        slot.css = out.join('');
                        continue;
                    }

                    if (sheet.href && /^https?:/i.test(sheet.href)) {
                        jobs.push(fetchText(sheet.href).then(text => {
                            if (mine !== generation) return;
                            const out = [];
                            renderRules(rulesFromText(text), out);
                            slot.css = out.join('');
                        }).catch(() => {}));
                    }
                }
            }

            const publish = () => {
                for (const unit of units) {
                    unit.host.setCss(
                        [unit.head].concat(unit.slots.map(slot => slot.css)).join('\n')
                    );
                }
            };

            /* Same-origin rules land straight away, so the page is never
               waiting on a network round trip to be dark. */
            publish();

            if (!jobs.length) return;

            await Promise.all(jobs);
            if (mine !== generation || !running) return;

            publish();
        }

        async function fetchText(url) {
            const response = await chrome.runtime.sendMessage({ type: 'fetch-text', url });
            if (!response || typeof response.text !== 'string') throw new Error('fetch failed');
            return response.text;
        }

        function schedule() {
            if (!running || timer) return;
            timer = setTimeout(() => {
                timer = 0;
                build().catch(() => {});
            }, REBUILD_DEBOUNCE_MS);
        }

        /* ── public interface ─────────────────────────────────────────── */

        function apply(nextTheme, nextOptions) {
            theme = nextTheme;
            options = nextOptions;
            running = true;

            build().catch(() => {});

            /* A page that injects a stylesheet or flips a theme class needs a
               rebuild. Rebuilding is a full stylesheet parse, so it is
               debounced and never runs on every keystroke of a live editor. */
            observer = new MutationObserver(schedule);
            observer.observe(document, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'style', 'href', 'media'],
            });

            /* Shadow roots attached by script are invisible to the observer
               above; the main-world shim announces them. */
            document.addEventListener('ld-shadow', schedule, true);
        }

        function update(nextTheme, nextOptions) {
            theme = nextTheme;
            options = nextOptions;
            build().catch(() => {});
        }

        function remove() {
            running = false;
            generation++;

            document.removeEventListener('ld-shadow', schedule, true);

            if (timer) {
                clearTimeout(timer);
                timer = 0;
            }

            if (observer) {
                observer.disconnect();
                observer = null;
            }

            for (const [root, host] of hosts) {
                host.release(root);
                host.destroy();
            }
            hosts.clear();
        }

        return { apply, update, remove };
    }

    LD.StaticEngine = { create };
})(globalThis.LD || (globalThis.LD = {}));
