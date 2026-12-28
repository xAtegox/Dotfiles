/* =========================================================
   λDark — dynamic engine (the default)
   =========================================================
   Walks the DOM and, for each element, asks what colours it *actually*
   resolved to, then tags it with the dark equivalent:

     <div data-ld="bg fg" style="--ld-bg: rgb(33,36,37); --ld-fg: rgb(199,200,200)">

   and a single shared stylesheet turns those variables back into the real
   properties. Two details make this cheap enough to be the default:

   1. Reads and writes are batched. Every element in a batch is read before
      anything is written, so a page costs one style recalculation per batch
      instead of one per element.

   2. Before reading, our own override is stripped from the element. That is
      what keeps the whole thing self-correcting: a site that changes a colour
      later is seen changing it, instead of us reading back our own value and
      deciding nothing happened. Elements that already resolve to dark colours
      are simply never tagged, which is also why a natively dark site is left
      alone.

   Only elements whose colours actually change are tagged, so the vast
   majority of a modern page keeps its own cascade untouched.
   ========================================================= */

(function (LD) {
    'use strict';

    const ATTR = 'data-ld';
    const VAR = '--ld-';

    /* Subtrees that can never carry a colour worth rewriting. Rejecting them
       in the TreeWalker filter skips the whole subtree. */
    const SKIP_TAGS = new Set([
        'SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'HEAD', 'BASE',
        'NOSCRIPT', 'TEMPLATE', 'PARAM', 'SOURCE', 'TRACK',
        'BR', 'WBR', 'COL', 'COLGROUP',
        'IFRAME', 'CANVAS', 'AUDIO', 'VIDEO',
    ]);

    const BORDERS = [
        ['Top', 'bt'],
        ['Right', 'br'],
        ['Bottom', 'bb'],
        ['Left', 'bl'],
    ];

    const TOKENS = ['bg', 'bgim', 'fg', 'tf', 'bt', 'br', 'bb', 'bl', 'sh', 'fill', 'stroke', 'ol'];
    const VAR_NAMES = TOKENS.map(token => VAR + token);

    const SVG_NS = 'http://www.w3.org/2000/svg';

    /* Read/write tuning. The batch size and time budget keep a single idle
       callback short enough that scrolling and animations stay smooth on a
       heavy page. */
    const DEBOUNCE_MS = 60;
    const BATCH_SIZE = 400;
    const BUDGET_MS = 5;

    const RULES = [
        '[' + ATTR + '~="bg"]{background-color:var(' + VAR + 'bg)!important}',
        '[' + ATTR + '~="bgim"]{background-image:var(' + VAR + 'bgim)!important}',
        '[' + ATTR + '~="fg"]{color:var(' + VAR + 'fg)!important}',
        '[' + ATTR + '~="tf"]{-webkit-text-fill-color:var(' + VAR + 'tf)!important}',
        '[' + ATTR + '~="bt"]{border-top-color:var(' + VAR + 'bt)!important}',
        '[' + ATTR + '~="br"]{border-right-color:var(' + VAR + 'br)!important}',
        '[' + ATTR + '~="bb"]{border-bottom-color:var(' + VAR + 'bb)!important}',
        '[' + ATTR + '~="bl"]{border-left-color:var(' + VAR + 'bl)!important}',
        '[' + ATTR + '~="sh"]{box-shadow:var(' + VAR + 'sh)!important}',
        '[' + ATTR + '~="fill"]{fill:var(' + VAR + 'fill)!important}',
        '[' + ATTR + '~="stroke"]{stroke:var(' + VAR + 'stroke)!important}',
        '[' + ATTR + '~="ol"]{outline-color:var(' + VAR + 'ol)!important}',
    ].join('\n');

    const OBSERVE_OPTIONS = {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
    };

    const idle = typeof requestIdleCallback === 'function'
        ? callback => requestIdleCallback(callback, { timeout: 400 })
        : callback => setTimeout(() => callback(null), 16);

    function cssFor(theme, options) {
        const parts = [RULES, ':root{color-scheme:dark!important}'];

        const filter = LD.filterValue(options);
        if (filter) parts.push('html{filter:' + filter + '!important}');

        if (options.dimImages > 0) {
            const amount = (1 - (options.dimImages / 100) * 0.55).toFixed(3);
            parts.push(
                'html[data-ld-mode="dark"] img,html[data-ld-mode="dark"] video,' +
                'html[data-ld-mode="dark"] picture,html[data-ld-mode="dark"] svg image{' +
                'filter:brightness(' + amount + ')!important}'
            );
        }

        return parts.join('\n');
    }

    function create() {
        let theme = null;
        let options = null;

        const host = LD.createSheetHost();
        const observers = new Map();   // root → MutationObserver
        const shadowRoots = new Set(); // shadow roots we have walked into

        const pendingRoots = new Set();
        let queue = [];
        let queueHead = 0;
        const queued = new Set();
        let pumping = false;
        let debounce = 0;
        let running = false;

        /* ── override bookkeeping ─────────────────────────────────────── */

        function clearOverride(element) {
            if (!element._ldAttr) return;

            element.removeAttribute(ATTR);
            element._ldAttr = null;

            const style = element.style;
            for (let i = 0; i < VAR_NAMES.length; i++) style.removeProperty(VAR_NAMES[i]);
        }

        function clearAll() {
            const roots = [document].concat(Array.from(shadowRoots));
            for (const root of roots) {
                for (const element of root.querySelectorAll('[' + ATTR + ']')) {
                    clearOverride(element);
                }
            }
        }

        /* ── planning ─────────────────────────────────────────────────── */

        function plan(element) {
            const computed = getComputedStyle(element);
            const attrs = [];
            const vars = [];

            /* ── background ───────────────────────────────────────────── */
            let background = LD.parseAny(computed.backgroundColor);
            if (background && background.a < 0.02) background = null;

            /* Whether the surface this element sits on is one we have just
               darkened. Text, borders, icons and shadows are all chosen
               relative to that surface, so it decides how they are mapped. */
            const parentSurface = element.parentElement ? element.parentElement._ldSurface : false;
            let surfaceLight = parentSurface;

            if (background) {
                const mapped = LD.darkBackground(background, theme);
                surfaceLight = !!mapped;

                if (mapped) {
                    attrs.push('bg');
                    vars.push([VAR + 'bg', LD.format(mapped)]);
                }
            } else if (element === document.documentElement) {
                /* A transparent root means the browser is painting its own
                   white canvas, so this is where the Noctalia surface goes —
                   and it counts as a surface we darkened. Without that, every
                   page that never sets a background would keep its dark text
                   on the surface we just darkened for it. */
                attrs.push('bg');
                vars.push([VAR + 'bg', LD.format(theme.background)]);
                surfaceLight = true;
            }

            /* ── gradients ────────────────────────────────────────────── */
            const image = computed.backgroundImage;
            if (image && image !== 'none') {
                const mapped = LD.mapTokens(image, theme, LD.darkBackground);
                if (mapped) {
                    attrs.push('bgim');
                    vars.push([VAR + 'bgim', mapped]);

                    /* A gradient we darkened is a surface we darkened. */
                    if (!background) surfaceLight = true;
                }
            }

            element._ldSurface = surfaceLight;

            /* On a surface we darkened, graphics invert. On a surface that was
               already dark, only light ones move — inverting there would ring
               every divider and icon in white. */
            const graphic = surfaceLight ? LD.darkGraphic : LD.darkBackground;

            /* ── text ─────────────────────────────────────────────────── */
            /* `_ldFg` records the colour this element's children will
               inherit: the override when there is one, the computed value
               otherwise. Comparing against *that* rather than against the raw
               computed value is what makes skipping safe.

               The distinction matters. A child whose colour merely equals its
               parent's because both declare the same value is not inheriting
               anything, and skipping it would leave its own dark colour on the
               surface we just darkened. `html, body { color: #333 }` next to a
               per-element `color: #333` is exactly that shape, and it is what
               most design systems look like. A child that really does inherit
               resolves to the parent's effective colour, so it still skips. */
            const rawText = computed.color;
            const inheritedText = element.parentElement ? element.parentElement._ldFg : undefined;
            let effectiveText = rawText;

            if (rawText !== inheritedText && surfaceLight) {
                const text = LD.parseAny(rawText);
                const mapped = text && LD.darkForeground(text, theme);

                if (mapped) {
                    effectiveText = LD.format(mapped);
                    attrs.push('fg');
                    vars.push([VAR + 'fg', effectiveText]);
                }
            }

            element._ldFg = effectiveText;

            /* A few sites paint text with -webkit-text-fill-color instead of
               `color` (gradient headlines mostly). It wins over `color`, so an
               override of `color` alone would leave the text untouched. */
            const rawFill = computed.webkitTextFillColor;
            if (surfaceLight && rawFill && rawFill !== rawText) {
                const fill = LD.parseAny(rawFill);
                const mapped = fill && LD.darkForeground(fill, theme);

                if (mapped) {
                    attrs.push('tf');
                    vars.push([VAR + 'tf', LD.format(mapped)]);
                }
            }

            /* borders ────────────────────────────────────────────────── */
            for (const [side, token] of BORDERS) {
                if (computed['border' + side + 'Width'] === '0px') continue;

                const colour = LD.parseAny(computed['border' + side + 'Color']);
                if (!colour || colour.a < 0.02) continue;

                const mapped = graphic(colour, theme);
                if (mapped) {
                    attrs.push(token);
                    vars.push([VAR + token, LD.format(mapped)]);
                }
            }

            /* shadows ────────────────────────────────────────────────── */
            /* Lightened rather than darkened on a surface we darkened: a
               black shadow on a dark surface is simply invisible, while a
               faint light haze reads as elevation. On a page that was already
               dark the author's shadows are left exactly as they are. */
            const shadow = computed.boxShadow;
            if (shadow && shadow !== 'none') {
                const mapped = LD.mapTokens(shadow, theme, graphic);
                if (mapped) {
                    attrs.push('sh');
                    vars.push([VAR + 'sh', mapped]);
                }
            }

            /* outline ────────────────────────────────────────────────── */
            /* Same reasoning: a focus ring has to stay visible against
               whatever the background became. */
            if (computed.outlineStyle !== 'none' && computed.outlineWidth !== '0px') {
                const colour = LD.parseAny(computed.outlineColor);
                const mapped = colour && LD.darkForeground(colour, theme);
                if (mapped) {
                    attrs.push('ol');
                    vars.push([VAR + 'ol', LD.format(mapped)]);
                }
            }

            /* SVG paint ──────────────────────────────────────────────── */
            if (element.namespaceURI === SVG_NS) {
                for (const property of ['fill', 'stroke']) {
                    const raw = computed[property];
                    if (!raw || raw === 'none') continue;

                    const colour = LD.parseAny(raw);
                    if (!colour || colour.a < 0.02) continue;

                    const mapped = graphic(colour, theme);
                    if (mapped) {
                        attrs.push(property);
                        vars.push([VAR + property, LD.format(mapped)]);
                    }
                }
            }

            return { attrs, vars, rawText };
        }

        function commit(element, result) {
            if (!result.attrs.length) {
                clearOverride(element);
                return;
            }

            const style = element.style;
            for (const [name, value] of result.vars) style.setProperty(name, value);

            element.setAttribute(ATTR, result.attrs.join(' '));
            element._ldAttr = result.attrs.join(' ');
        }

        /* ── observers ────────────────────────────────────────────────── */

        function scheduleFromRecords(records) {
            for (const record of records) {
                if (record.type === 'attributes') {
                    schedule(record.target);
                    continue;
                }
                for (const node of record.addedNodes) {
                    if (node.nodeType === Node.ELEMENT_NODE) schedule(node);
                    else if (node.nodeType === Node.TEXT_NODE && node.parentElement) {
                        schedule(node.parentElement);
                    }
                }
            }
        }

        function observe(root) {
            if (observers.has(root)) return;

            const observer = new MutationObserver(scheduleFromRecords);
            observer.observe(root, OBSERVE_OPTIONS);
            observers.set(root, observer);
        }

        /* Disconnecting drops any records already queued, so they are taken
           first and replayed afterwards. Writes are synchronous, so nothing
           the page does can slip through the gap. */
        function pauseObservers() {
            const replay = [];

            for (const observer of observers.values()) {
                const records = observer.takeRecords();
                for (const record of records) replay.push(record);
                observer.disconnect();
            }

            return replay;
        }

        function resumeObservers() {
            for (const [root, observer] of observers) observer.observe(root, OBSERVE_OPTIONS);
        }

        /* ── walking ──────────────────────────────────────────────────── */

        function collect(root, out, discovered) {
            if (root.nodeType === Node.TEXT_NODE) {
                if (root.parentElement) out.add(root.parentElement);
                return;
            }

            let start = root;
            if (root.nodeType === Node.DOCUMENT_NODE) {
                start = root.documentElement;
                if (!start) return;
            } else if (root.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
                start = null;
            } else if (root.nodeType !== Node.ELEMENT_NODE) {
                return;
            }

            if (start && SKIP_TAGS.has(start.tagName)) return;

            const noteShadow = element => {
                const shadow = element.shadowRoot;
                if (!shadow || shadowRoots.has(shadow)) return;
                shadowRoots.add(shadow);
                discovered.push(shadow);
            };

            if (start) {
                out.add(start);
                noteShadow(start);
            }

            const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
                acceptNode(node) {
                    return SKIP_TAGS.has(node.tagName)
                        ? NodeFilter.FILTER_REJECT
                        : NodeFilter.FILTER_ACCEPT;
                },
            });

            let node;
            while ((node = walker.nextNode())) {
                out.add(node);
                noteShadow(node);
            }
        }

        /* Adopting the stylesheet has to happen before anything inside the
           shadow tree is read, so new roots are queued rather than walked
           immediately — collect() is iterating the pending set as it finds
           them. */
        function registerShadow(shadow) {
            if (shadowRoots.has(shadow)) return;
            shadowRoots.add(shadow);
            host.adopt(shadow);
            observe(shadow);
            pendingRoots.add(shadow);
        }

        function applyBatch(elements) {
            const replay = pauseObservers();

            /* Clear every override first, then read everything, then write.
               Reading between the two would force a recalculation per
               element instead of one per batch. */
            for (const element of elements) clearOverride(element);

            const results = new Array(elements.length);
            for (let i = 0; i < elements.length; i++) results[i] = plan(elements[i]);

            for (let i = 0; i < elements.length; i++) commit(elements[i], results[i]);

            resumeObservers();
            if (replay.length) scheduleFromRecords(replay);
        }

        function pump(deadline) {
            pumping = false;
            if (!running) return;

            if (pendingRoots.size) {
                const elements = new Set();
                const discovered = [];

                for (const root of pendingRoots) collect(root, elements, discovered);
                pendingRoots.clear();

                /* Newly found shadow roots become roots of their own, picked
                   up by the next turn of the pump. */
                for (const shadow of discovered) registerShadow(shadow);

                for (const element of elements) {
                    if (queued.has(element)) continue;
                    queued.add(element);
                    queue.push(element);
                }
            }

            const started = performance.now();
            const budget = deadline && typeof deadline.timeRemaining === 'function'
                ? Math.max(1, deadline.timeRemaining() - 1)
                : BUDGET_MS;

            const batch = [];
            while (queueHead < queue.length && batch.length < BATCH_SIZE) {
                const element = queue[queueHead++];
                queued.delete(element);
                batch.push(element);
                if ((batch.length & 63) === 0 && performance.now() - started > budget) break;
            }

            if (queueHead >= queue.length) {
                queue = [];
                queueHead = 0;
            }

            if (batch.length) applyBatch(batch);

            if (queue.length || pendingRoots.size) ensurePump();
        }

        function ensurePump() {
            if (pumping) return;
            pumping = true;
            idle(pump);
        }

        /* Mutations are debounced so a burst of DOM work — a React render, a
           theme swap — costs one pass instead of hundreds. */
        function schedule(root, immediate) {
            if (!running) return;

            if (root.nodeType === Node.ELEMENT_NODE || root.nodeType === Node.DOCUMENT_NODE ||
                root.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
                pendingRoots.add(root);
            }

            if (immediate) {
                ensurePump();
                return;
            }

            if (debounce) return;
            debounce = setTimeout(() => {
                debounce = 0;
                ensurePump();
            }, DEBOUNCE_MS);
        }

        /* ── public interface ─────────────────────────────────────────── */

        function onShadowAttached(event) {
            const shadow = event.target && event.target.shadowRoot;
            if (shadow) registerShadow(shadow);
        }

        function apply(nextTheme, nextOptions) {
            theme = nextTheme;
            options = nextOptions;
            running = true;

            host.adopt(document);
            host.setCss(cssFor(theme, options));
            observe(document);

            /* A shadow root attached by script does not touch the light DOM,
               so it produces no mutation record at all. The main-world shim
               patches Element.attachShadow and announces it instead. */
            document.addEventListener('ld-shadow', onShadowAttached, true);

            schedule(document, true);
        }

        function update(nextTheme, nextOptions) {
            const themeChanged = !LD.themesEqual(theme, nextTheme);
            theme = nextTheme;
            options = nextOptions;

            host.setCss(cssFor(theme, options));

            /* Only the theme actually changes what the walker computes; the
               sliders live entirely in the stylesheet. */
            if (themeChanged) {
                clearAll();
                queue = [];
                queueHead = 0;
                queued.clear();
                schedule(document, true);
                for (const shadow of shadowRoots) schedule(shadow, true);
            }
        }

        function remove() {
            running = false;

            document.removeEventListener('ld-shadow', onShadowAttached, true);

            if (debounce) {
                clearTimeout(debounce);
                debounce = 0;
            }

            for (const observer of observers.values()) observer.disconnect();
            observers.clear();

            clearAll();

            for (const shadow of shadowRoots) host.release(shadow);
            shadowRoots.clear();
            host.release(document);
            host.destroy();

            pendingRoots.clear();
            queue = [];
            queueHead = 0;
            queued.clear();
        }

        return { apply, update, remove };
    }

    LD.DynamicEngine = { create };
})(globalThis.LD || (globalThis.LD = {}));
