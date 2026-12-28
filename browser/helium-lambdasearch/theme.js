/* =========================================================
   Search — palette source
   =========================================================
   pywal (`wal-colors.css`) gives the 16 ANSI colours but only one
   background/foreground pair — whatever mode `wal` last ran in. Noctalia
   resolves the same palette for both modes, and its current-mode surface /
   on_surface / primary land in the kitty bar theme (`bar.conf`), which is
   regenerated on every palette *and* theme-mode change. That file is
   symlinked into the extension as `noctalia-theme.conf`.

   We fetch both, merge the Noctalia surface over the pywal ANSI, and keep
   re-fetching so the page follows light/dark changes live. This is
   deliberately independent of `prefers-color-scheme`: the browser chrome
   has its own theme, which may be dark while the desktop is light.
   ========================================================= */

(() => {
    const POLL_MS = 3000;

    const WAL_FILE = "wal-colors.css";
    const THEME_FILE = "noctalia-theme.conf";

    /* On the new-tab page these resolve against the extension origin, but in
       the google.com content script a bare relative URL would resolve against
       google.com instead. getURL() handles both. */
    const BASE = (() => {
        try {
            return chrome.runtime.getURL("");
        } catch {
            return "";
        }
    })();

    let lastCss = null;

    const listeners = new Set();

    function confColor(conf, key) {
        const match = conf.match(
            new RegExp("^\\s*" + key + "\\s+(#[0-9a-fA-F]{3,8})\\b", "m")
        );
        return match ? match[1] : null;
    }

    function luminance(hex) {
        let h = hex.slice(1);

        if (h.length === 3) {
            h = h.split("").map(c => c + c).join("");
        }

        const r = parseInt(h.slice(0, 2), 16);
        const g = parseInt(h.slice(2, 4), 16);
        const b = parseInt(h.slice(4, 6), 16);

        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    }

    /* Overlay the current Noctalia mode. `:root:root` matches the bump used
       in style.css/google.css so this also wins over their light fallback. */
    function modeCss(conf) {
        if (!conf) return "";

        const background = confColor(conf, "background");
        const foreground = confColor(conf, "foreground");

        if (!background || !foreground) return "";

        const accent =
            confColor(conf, "url_color") ||
            confColor(conf, "active_border_color");

        const mode = luminance(background) > 0.5 ? "light" : "dark";

        const lines = [
            "/* Noctalia current mode (overrides the pywal background pair) */",
            ":root:root {",
            "  --background: " + background + ";",
            "  --foreground: " + foreground + ";",
        ];

        if (accent) {
            lines.push(
                "  --accent: " + accent + ";",
                "  --accent-2: " + accent + ";"
            );
        }

        lines.push("}", "html { color-scheme: " + mode + "; }");

        return lines.join("\n");
    }

    async function fetchText(file) {
        const res = await fetch(
            BASE + file + "?t=" + Date.now(),
            { cache: "no-store" }
        );

        if (!res.ok) throw new Error(file + ": " + res.status);

        return res.text();
    }

    async function refresh() {
        let wal = "";
        let conf = "";

        try {
            wal = await fetchText(WAL_FILE);
        } catch {
            /* keep whatever we already have */
        }

        try {
            conf = await fetchText(THEME_FILE);
        } catch {
            /* no Noctalia (e.g. an X11 session) — pywal alone still works */
        }

        if (!wal && !conf) return;

        const css = wal + "\n" + modeCss(conf);
        if (css === lastCss) return;

        lastCss = css;

        listeners.forEach(listener => listener(css));
    }

    window.LambdaTheme = {
        subscribe(listener) {
            listeners.add(listener);
            if (lastCss !== null) listener(lastCss);
        },
        refresh,
    };

    refresh();
    setInterval(() => {
        if (!document.hidden) refresh();
    }, POLL_MS);

    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refresh();
    });
})();
