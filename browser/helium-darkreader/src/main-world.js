/* =========================================================
   λDark — main-world shim
   =========================================================
   The only part that has to run in the page's own world: answering
   prefers-color-scheme.

   A site that ships a dark theme usually picks it with
   @media (prefers-color-scheme: dark) and matchMedia(). Reporting the
   Noctalia mode lets that theme be used as the author intended, instead of
   us recolouring a light theme on top of it. On a light desktop it reports
   light, so a dark-looking browser chrome never drags pages dark.

   The isolated content script cannot touch this world, so the answer travels
   through a data-ld-mode attribute on <html>. While that attribute is absent
   — extension disabled, or simply not answered yet — the browser's real
   preference is reported, which makes a disabled extension completely
   invisible.

   Kept deliberately small: no DOM walking, no stylesheets, nothing that runs
   after the first few statements.
   ========================================================= */

(() => {
    'use strict';

    const ATTR = 'data-ld-mode';
    const QUERY_RE = /prefers-color-scheme\s*:\s*(dark|light)/i;
    const MAX_TRACKED = 64;

    const native = window.matchMedia;
    if (typeof native !== 'function') return;

    const ask = native.bind(window);

    let nativeDark = null;

    function browserMode() {
        if (!nativeDark) {
            try {
                nativeDark = ask('(prefers-color-scheme: dark)');
            } catch {
                return 'dark';
            }
        }
        return nativeDark.matches ? 'dark' : 'light';
    }

    function currentMode() {
        const element = document.documentElement;
        const value = element && element.getAttribute(ATTR);
        if (value === 'dark' || value === 'light') return value;
        return browserMode();
    }

    /* MediaQueryLists the page asked about, so a mode flip can be announced
       instead of leaving a stale answer behind. Capped: a page that calls
       matchMedia in a loop should not cost unbounded memory. */
    const tracked = new Set();

    function patched(query) {
        const list = ask(query);

        const match = typeof query === 'string' ? query.match(QUERY_RE) : null;
        if (!match) return list;

        const wantsDark = match[1].toLowerCase() === 'dark';
        if (tracked.size < MAX_TRACKED) tracked.add({ list, wantsDark });

        return new Proxy(list, {
            get(target, property) {
                if (property === 'matches') return (currentMode() === 'dark') === wantsDark;

                const value = Reflect.get(target, property, target);
                return typeof value === 'function' ? value.bind(target) : value;
            },
            has(target, property) {
                return Reflect.has(target, property);
            },
        });
    }

    try {
        window.matchMedia = patched;
    } catch {
        return;
    }

    let announced = currentMode();

    function announce() {
        const mode = currentMode();
        if (mode === announced) return;
        announced = mode;

        for (const entry of tracked) {
            const event = new Event('change');
            Object.defineProperty(event, 'matches', {
                value: (mode === 'dark') === entry.wantsDark,
            });
            Object.defineProperty(event, 'media', { value: entry.list.media });
            entry.list.dispatchEvent(event);
        }
    }

    try {
        new MutationObserver(announce).observe(document, {
            subtree: true,
            attributes: true,
            attributeFilter: [ATTR],
        });
    } catch {
        /* nothing to observe yet — the getter still reports the right value */
    }

    /* ── shadow roots ─────────────────────────────────────────────────── */

    /* A shadow root attached by script changes nothing in the light DOM, so
       no mutation observer can see it. Announcing it here is the cheapest
       way to keep the engines in the loop: a capture-phase listener on the
       document catches the event, and `composed` lets it escape a host that
       itself lives inside another shadow tree. */
    const attachShadow = Element.prototype.attachShadow;

    if (typeof attachShadow === 'function') {
        try {
            Element.prototype.attachShadow = function (...args) {
                const root = attachShadow.apply(this, args);

                try {
                    this.dispatchEvent(new Event('ld-shadow', { composed: true }));
                } catch {
                    /* a host outside the document cannot dispatch */
                }

                return root;
            };
        } catch {
            /* frozen prototype — the light-DOM walk still finds roots that
               exist by the time an ancestor is next rescanned */
        }
    }
})();
