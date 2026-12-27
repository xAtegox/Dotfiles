/* =========================================================
   Search — banner logo
   =========================================================
   The Doom dashboard banner (~/.config/doom/banners/Emacs.xpm)
   is symlinked into the extension as `banner.xpm`. XPM is a
   plain-text C image format, so rather than shipping a bitmap
   we fetch it and rasterise it onto a <canvas> in the page.

   Two reasons for doing it in-page:
     - the banner is recoloured by pywal, so when the theme
       changes the file is rewritten and we simply re-render;
       the logo hot-swaps along with the colours, no reload.
     - a canvas is not subject to the host page's CSP the way a
       data:/blob: image would be, so it also works inside the
       google.com content script.

   The canvas keeps the XPM's intrinsic size, so CSS can size it
   with `height: Npx; width: auto;` and it scales cleanly.
   ========================================================= */

(function () {
    const LOGO_URL = (() => {
        try { return chrome.runtime.getURL("banner.xpm"); }
        catch { return "banner.xpm"; }
    })();

    const POLL_MS = 2000;

    const DEFAULT_W = 270;
    const DEFAULT_H = 217;

    let lastText = "";
    let lastXpm = null;

    const canvases = new Set();
    const colorCache = new Map();

    /* ---------- XPM parsing ---------- */

    function parseXPM(text) {
        const strings = [];
        const re = /"([^"]*)"/g;
        let m;

        while ((m = re.exec(text))) strings.push(m[1]);
        if (!strings.length) return null;

        const [w, h, ncolors, cpp] =
            strings[0].trim().split(/\s+/).map(Number);

        if (!w || !h || !ncolors || !cpp) return null;

        const palette = new Map();

        for (let i = 1; i <= ncolors && i < strings.length; i++) {
            const line = strings[i];
            const key = line.slice(0, cpp);
            const cm = line.match(/\sc\s+(.+)$/);

            palette.set(key, cm ? cm[1].trim() : "None");
        }

        return { w, h, cpp, palette, rows: strings.slice(1 + ncolors) };
    }

    function resolveColor(color) {
        if (colorCache.has(color)) return colorCache.get(color);

        const ctx = resolveColor._ctx ||
            (resolveColor._ctx =
                document.createElement("canvas").getContext("2d"));

        ctx.fillStyle = "#000000";
        ctx.fillStyle = color;

        const s = String(ctx.fillStyle);
        let rgb = null;

        if (/^#[0-9a-f]{6}$/i.test(s)) {
            rgb = [
                parseInt(s.slice(1, 3), 16),
                parseInt(s.slice(3, 5), 16),
                parseInt(s.slice(5, 7), 16),
            ];
        } else if (/^#[0-9a-f]{3}$/i.test(s)) {
            rgb = [
                parseInt(s[1] + s[1], 16),
                parseInt(s[2] + s[2], 16),
                parseInt(s[3] + s[3], 16),
            ];
        }

        colorCache.set(color, rgb);
        return rgb;
    }

    function draw(canvas, xpm) {
        canvas.width = xpm.w;
        canvas.height = xpm.h;

        const ctx = canvas.getContext("2d");
        const image = ctx.createImageData(xpm.w, xpm.h);
        const data = image.data;

        const lookup = new Map();

        for (const [key, color] of xpm.palette) {
            lookup.set(key, color === "None" ? null : resolveColor(color));
        }

        for (let y = 0; y < xpm.h; y++) {
            const row = xpm.rows[y];
            if (!row) continue;

            for (let x = 0; x < xpm.w; x++) {
                const rgb = lookup.get(row.slice(x * xpm.cpp, (x + 1) * xpm.cpp));
                if (!rgb) continue;

                const i = (y * xpm.w + x) * 4;
                data[i] = rgb[0];
                data[i + 1] = rgb[1];
                data[i + 2] = rgb[2];
                data[i + 3] = 255;
            }
        }

        ctx.putImageData(image, 0, 0);
    }

    /* ---------- mount / hot-swap ---------- */

    function apply() {
        canvases.forEach(canvas => {
            if (canvas.isConnected) draw(canvas, lastXpm);
        });
    }

    async function refresh() {
        try {
            const res = await fetch(
                LOGO_URL + "?t=" + Date.now(),
                { cache: "no-store" }
            );

            if (!res.ok) return;

            const text = await res.text();
            if (text === lastText) return;

            const xpm = parseXPM(text);
            if (!xpm) return;

            lastText = text;
            lastXpm = xpm;
            apply();
        } catch {
            /* keep whatever we already have */
        }
    }

    function mount(container) {
        if (!container) return null;

        let canvas = container.querySelector("canvas.lambda-logo");

        if (!canvas) {
            canvas = document.createElement("canvas");
            canvas.className = "lambda-logo";
            canvas.setAttribute("role", "img");
            canvas.setAttribute("aria-label", "Search");

            /* Reserve space so the layout does not jump before the
               first render lands. */
            canvas.width = DEFAULT_W;
            canvas.height = DEFAULT_H;

            container.appendChild(canvas);
        }

        canvases.add(canvas);
        if (lastXpm) draw(canvas, lastXpm);

        return canvas;
    }

    window.LambdaLogo = { mount, refresh };

    // Defer the first parse off the critical path: the XPM can be a few
    // hundred KB, so let the page finish loading before we rasterise it.
    if (typeof requestIdleCallback === "function") {
        requestIdleCallback(() => refresh());
    } else {
        setTimeout(refresh, 250);
    }

    setInterval(refresh, POLL_MS);
})();
