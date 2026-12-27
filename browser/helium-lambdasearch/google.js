(() => {
    document.documentElement.classList.add("lambda-loading");

    const RESULTS_PER_PAGE = 30;

    // Adding ?num= must happen as early as possible: doing it here, at
    // document_start, aborts the first paint before Google renders instead
    // of re-loading the page after it has already been built once.
    if (ensureNumParam()) return;

    // wal-colors.css is a symlink to ~/.cache/wal/colors.css.
    // Loading it via the static content_scripts "css" list works
    // fine on our own extension pages but was silently failing
    // when injected into google.com — likely the browser refusing
    // to follow a symlink pointing outside the extension dir for
    // a third-party page. Fetching it manually as an extension
    // resource and inlining it as <style> uses the same code path
    // that already works for index.html, sidestepping that.
    //
    // To make pywal colours hot-swappable the fetch is cache-busted
    // with a timestamp and re-run on an interval, replacing the
    // <style> in place whenever the generated CSS actually changes —
    // no tab reload needed.
    let walCss = "";

    function injectWalColors() {
        try {
            const url = chrome.runtime.getURL("wal-colors.css");
            fetch(url + "?t=" + Date.now())
                .then(res => res.text())
                .then(css => {
                    if (css === walCss) return;
                    walCss = css;

                    let style = document.getElementById("lambda-wal-colors");
                    if (!style) {
                        style = document.createElement("style");
                        style.id = "lambda-wal-colors";
                        document.documentElement.appendChild(style);
                    }
                    style.textContent = css;
                })
                .catch(() => {});
        } catch {}
    }

    injectWalColors();
    setInterval(() => {
        if (!document.hidden) injectWalColors();
    }, 4000);

    function getQuery() {
        return new URLSearchParams(window.location.search).get("q") || "";
    }

    function isImagesTab() {
        const params = new URLSearchParams(window.location.search);
        return params.get("tbm") === "isch" || params.get("udm") === "2";
    }

    function isVideosTab() {
        const params = new URLSearchParams(window.location.search);
        return params.get("tbm") === "vid" || params.get("udm") === "7";
    }

    function withNum(url) {
        const u = new URL(url, window.location.href);
        if (!u.searchParams.has("num")) u.searchParams.set("num", String(RESULTS_PER_PAGE));
        return u.href;
    }

    function ensureNumParam() {
        if (isImagesTab()) return false;

        const params = new URLSearchParams(window.location.search);
        if (params.has("num")) return false;

        params.set("num", String(RESULTS_PER_PAGE));
        window.location.replace(window.location.pathname + "?" + params.toString());
        return true;
    }

    function createBar() {
        if (document.getElementById("lambda-search-bar"))
            return;

        const bar = document.createElement("div");
        bar.id = "lambda-search-bar";

        bar.innerHTML = `
            <span id="lambda-logo"></span>
            <form id="lambda-form">
                <svg id="lambda-field-icon" viewBox="0 0 24 24" fill="none"
                     stroke="currentColor" stroke-width="1.8"
                     stroke-linecap="round" stroke-linejoin="round"
                     aria-hidden="true">
                    <circle cx="11" cy="11" r="7"></circle>
                    <path d="m20 20-3.3-3.3"></path>
                </svg>
                <input
                    id="lambda-input"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                >
            </form>
        `;

        document.body.prepend(bar);

        // Banner logo is rendered from the pywal-themed XPM by logo.js.
        if (window.LambdaLogo) {
            window.LambdaLogo.mount(document.getElementById("lambda-logo"));
        }

        const input = document.getElementById("lambda-input");
        input.value = getQuery();

        document
            .getElementById("lambda-form")
            .addEventListener("submit", event => {
                event.preventDefault();

                const value = input.value.trim();
                if (!value) return;

                window.location.href = withNum(
                    "https://www.google.com/search?q=" + encodeURIComponent(value)
                );
            });
    }

    function focusSearch() {
        const input = document.getElementById("lambda-input");
        if (input && document.activeElement !== input) {
            input.focus();
        }
    }

    window.addEventListener("focus", focusSearch);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) focusSearch();
    });

    function createTabs() {
        if (document.getElementById("lambda-tabs"))
            return;

        const params = new URLSearchParams(window.location.search);
        const onImages = isImagesTab();
        const currentUdm = params.get("udm");

        const verticals = [
            { label: "All", udm: null },
            { label: "Images", udm: "2" },
            { label: "Videos", udm: "7" },
        ];

        const tabs = document.createElement("div");
        tabs.id = "lambda-tabs";

        verticals.forEach(vertical => {
            const url = new URL("https://www.google.com/search");
            url.searchParams.set("q", getQuery());
            if (vertical.udm) url.searchParams.set("udm", vertical.udm);

            let active;
            if (!vertical.udm) active = !onImages && !currentUdm;
            else if (vertical.udm === "2") active = onImages;
            else active = currentUdm === vertical.udm;

            const a = document.createElement("a");
            a.href = vertical.udm ? url.href : withNum(url.href);
            a.textContent = vertical.label;
            if (active) a.className = "active";

            tabs.appendChild(a);
        });

        document
            .getElementById("lambda-search-bar")
            .insertAdjacentElement("afterend", tabs);
    }

    function createContent() {
        let content = document.getElementById("lambda-content");
        if (content) return content;

        content = document.createElement("div");
        content.id = "lambda-content";

        document
            .getElementById("lambda-tabs")
            .insertAdjacentElement("afterend", content);

        return content;
    }

    function createMainColumn() {
        let col = document.getElementById("lambda-main-col");
        if (col) return col;

        col = document.createElement("div");
        col.id = "lambda-main-col";

        createContent().appendChild(col);

        return col;
    }

    function createResultsContainer() {
        let results = document.getElementById("lambda-results");
        if (results) return results;

        results = document.createElement("div");
        results.id = "lambda-results";
        results.innerHTML = `
            <div id="lambda-skeleton" class="lambda-skeleton" aria-hidden="true">
                <div class="lambda-skeleton-row"></div>
                <div class="lambda-skeleton-row"></div>
                <div class="lambda-skeleton-row"></div>
                <div class="lambda-skeleton-row"></div>
            </div>
        `;

        createMainColumn().appendChild(results);

        // Safety net in case the query genuinely has no results.
        setTimeout(clearSkeleton, 8000);

        return results;
    }

    function clearSkeleton() {
        const skeleton = document.getElementById("lambda-skeleton");
        if (skeleton) skeleton.remove();
    }

    function createSideColumn() {
        let side = document.getElementById("lambda-side");
        if (side) return side;

        side = document.createElement("div");
        side.id = "lambda-side";

        createContent().appendChild(side);

        return side;
    }

    function esc(value) {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    // Our CSS hides Google's tree, so innerText silently falls back to
    // textContent and drags <script> bodies along with it. Clone, strip the
    // non-content nodes, then read.
    function nodeText(el) {
        if (!el) return "";

        const clone = el.cloneNode(true);
        clone.querySelectorAll("script, style, noscript, template, svg")
            .forEach(n => n.remove());

        return clone.textContent || "";
    }

    // Innermost long-text blocks of a container, as clean paragraphs.
    function extractProse(el, limit = 12) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll("script, style, noscript, template, svg, button, [aria-hidden='true'], [data-lambda-ai]")
            .forEach(n => n.remove());

        const out = [];
        const seen = new Set();

        clone.querySelectorAll("div, p, li, span, section, article, blockquote, dd, td").forEach(node => {
            const text = (node.textContent || "").replace(/\s+/g, " ").trim();
            if (text.length < 45) return;

            const hasLongChild = [...node.children].some(child =>
                (child.textContent || "").replace(/\s+/g, " ").trim().length >= 45
            );
            if (hasLongChild) return;

            if (seen.has(text)) return;

            seen.add(text);
            out.push(text);
        });

        return out.slice(0, limit);
    }

    function extractSnippet(anchor, titleText, breadcrumbText) {
        let block = anchor;

        for (let i = 0; i < 6 && block.parentElement; i++) {
            block = block.parentElement;

            const raw = nodeText(block);

            const lines = raw
                .split("\n")
                .map(l => l.trim())
                .filter(Boolean)
                .filter(l =>
                    l.length > 30 &&
                    l !== titleText &&
                    !l.includes(breadcrumbText) &&
                    !breadcrumbText.includes(l)
                );

            // Two lines reads as a fuller snippet than one.
            if (lines.length) {
                return lines.slice(0, 2).join(" ").slice(0, 340);
            }
        }

        return "";
    }

    const seenTitles = new Set();

    function buildOrganicResults() {
        const results = createResultsContainer();

        const headings = [...document.querySelectorAll("h3")]
            .filter(h3 => !h3.closest("#lambda-search-bar, #lambda-tabs, #lambda-content, [data-lambda-ai]"));

        headings.forEach(h3 => {
            const anchor = h3.closest("a[href^='http']");
            if (!anchor) return;

            const titleText = h3.textContent.trim();
            if (!titleText || seenTitles.has(titleText)) return;

            let url;
            try {
                url = new URL(anchor.href);
            } catch {
                return;
            }

            const breadcrumb =
                url.hostname.replace(/^www\./, "") +
                (url.pathname !== "/" ? " › " + url.pathname.split("/").filter(Boolean).join(" › ") : "");

            const snippet = extractSnippet(anchor, titleText, breadcrumb);

            const favicon =
                "https://www.google.com/s2/favicons?domain=" +
                encodeURIComponent(url.hostname) + "&sz=64";

            const card = document.createElement("div");
            card.className = "lambda-result";

            card.innerHTML = `
                <a class="lambda-result-url" href="${esc(anchor.href)}">
                    <img class="lambda-favicon" src="${esc(favicon)}" alt="" loading="lazy">
                    <span>${esc(breadcrumb)}</span>
                </a>
                <a class="lambda-result-title" href="${esc(anchor.href)}">${esc(titleText)}</a>
                <div class="lambda-result-snippet"></div>
            `;

            const icon = card.querySelector(".lambda-favicon");
            icon.addEventListener("error", () => { icon.style.display = "none"; });

            card.querySelector(".lambda-result-snippet").textContent = snippet;

            results.appendChild(card);
            seenTitles.add(titleText);
        });
    }

    function buildVideoResults() {
        const results = createResultsContainer();

        const headings = [...document.querySelectorAll("h3")]
            .filter(h3 => !h3.closest("#lambda-search-bar, #lambda-tabs, #lambda-content, [data-lambda-ai]"));

        headings.forEach(h3 => {
            const anchor = h3.closest("a[href^='http']");
            if (!anchor) return;

            const titleText = h3.textContent.trim();
            if (!titleText || seenTitles.has(titleText)) return;

            let url;
            try { url = new URL(anchor.href); }
            catch { return; }

            const breadcrumb =
                url.hostname.replace(/^www\./, "") +
                (url.pathname !== "/" ? " › " + url.pathname.split("/").filter(Boolean).join(" › ") : "");

            // Climb until we find the thumbnail belonging to this result.
            let container = anchor;
            let thumb = null;

            for (let i = 0; i < 6 && container.parentElement; i++) {
                container = container.parentElement;

                thumb = [...container.querySelectorAll("img")].find(img => {
                    const w = img.naturalWidth || img.width ||
                        parseInt(img.getAttribute("width") || "0", 10);
                    return w === 0 || w > 80;
                }) || null;

                if (thumb) break;
            }

            const thumbSrc = thumb
                ? (thumb.currentSrc || thumb.src || thumb.dataset.src || "")
                : "";

            const meta = extractSnippet(anchor, titleText, breadcrumb);

            const card = document.createElement("a");
            card.className = "lambda-video";
            card.href = anchor.href;
            card.target = "_blank";
            card.rel = "noopener";

            card.innerHTML = `
                <span class="lambda-video-thumb">
                    ${thumbSrc ? `<img src="${esc(thumbSrc)}" alt="" loading="lazy">` : ""}
                </span>
                <span class="lambda-video-text">
                    <span class="lambda-video-title"></span>
                    <span class="lambda-video-meta"></span>
                </span>
            `;

            card.querySelector(".lambda-video-title").textContent = titleText;
            card.querySelector(".lambda-video-meta").textContent =
                breadcrumb + (meta ? " · " + meta : "");

            results.appendChild(card);
            seenTitles.add(titleText);
        });
    }

    // Google Images ships no pagination anchors (it uses a JS "more" button),
    // so pages there are synthesised from the `start` offset.

    let lastPaginationCount = -1;

    function buildPagination() {
        // Recomputing this means an attribute-substring scan of the whole
        // document, so skip it while the result count is unchanged.
        const results = document.getElementById("lambda-results");
        const count = results ? results.children.length : 0;

        if (count === lastPaginationCount &&
            document.getElementById("lambda-pagination")) {
            return;
        }

        lastPaginationCount = count;

        const currentStart = parseInt(
            new URLSearchParams(window.location.search).get("start") || "0", 10
        ) || 0;

        const entries = [];

        if (isImagesTab()) {
            // Google Images paginates by `ijn` (0-based), 100 images per page.
            // Stable offsets, so the page numbers never shuffle while images
            // are still streaming in.
            const current = parseInt(
                new URLSearchParams(window.location.search).get("ijn") || "0", 10
            ) || 0;

            const first = Math.max(0, current - 2);

            for (let ijn = first; ijn <= current + 2; ijn++) {
                const url = new URL(window.location.href);
                url.searchParams.delete("start");

                if (ijn === 0) url.searchParams.delete("ijn");
                else url.searchParams.set("ijn", String(ijn));

                entries.push({
                    href: url.href,
                    label: String(ijn + 1),
                    active: ijn === current,
                });
            }
        } else {
            const links = [...document.querySelectorAll("a[href*='start=']")]
                .filter(a => !a.closest("#lambda-search-bar, #lambda-tabs, #lambda-content"));

            const byStart = new Map();

            links.forEach(a => {
                let url;
                try { url = new URL(a.href); }
                catch { return; }

                const start = parseInt(url.searchParams.get("start") || "0", 10);
                if (!byStart.has(start)) byStart.set(start, withNum(a.href));
            });

            if (!byStart.has(currentStart)) {
                byStart.set(currentStart, withNum(window.location.href));
            }

            if (byStart.size < 2) return;

            [...byStart.keys()].sort((a, b) => a - b).forEach(start => {
                entries.push({
                    href: byStart.get(start),
                    label: String(Math.round(start / RESULTS_PER_PAGE) + 1),
                    active: start === currentStart,
                });
            });
        }

        // Only touch the DOM when the pages actually change — otherwise the
        // rebuild would mutate the tree and re-trigger the observer forever.
        const signature = entries.map(e => `${e.href}|${e.label}|${e.active}`).join("\n");

        const existing = document.getElementById("lambda-pagination");
        if (existing && existing.dataset.signature === signature) return;
        if (existing) existing.remove();

        if (!entries.length) return;

        const bar = document.createElement("div");
        bar.id = "lambda-pagination";
        bar.dataset.signature = signature;

        entries.forEach(entry => {
            const a = document.createElement("a");
            a.href = entry.href;
            a.textContent = entry.label;
            if (entry.active) a.className = "active";
            bar.appendChild(a);
        });

        document.getElementById("lambda-results").insertAdjacentElement("afterend", bar);
    }

    const seenImageSrcs = new Set();
    const imageItems = [];

    function isBrandAsset(img) {
        const src = (img.currentSrc || img.src || "").toLowerCase();
        const alt = (img.alt || "").toLowerCase();

        return (
            alt === "google" ||
            src.includes("googlelogo") ||
            src.includes("/logos/") ||
            src.includes("gstatic.com/images/branding")
        );
    }

    function getSourceHref(img) {
        const link = img.closest("a[href^='http']");
        if (link) return link.href;

        const dataHost = img.closest("[data-lpage], [data-ru], [data-docid]");
        if (dataHost) {
            const raw = dataHost.getAttribute("data-lpage") || dataHost.getAttribute("data-ru");
            if (raw) {
                try { return decodeURIComponent(raw); }
                catch { return raw; }
            }
        }

        return null;
    }

    function findImageHost(href) {
        if (!href) return "";
        try { return new URL(href).hostname.replace(/^www\./, ""); }
        catch { return ""; }
    }

    // gstatic thumbnails accept a size hint; bump it so the preview is
    // bigger than the grid tile (falls back to the plain thumb on error).
    function bumpThumbnail(url) {
        if (!url) return url;

        if (/[?&]s=\d+/.test(url)) return url.replace(/([?&]s=)\d+/, "$11000");
        if (/=s\d+/.test(url)) return url.replace(/=s\d+/, "=s1000");

        return url;
    }

    // Google only puts the small gstatic thumbnail in the DOM; the original
    // is usually tucked away in a data-iurl attribute or an imgurl= param.
    function fullImageUrl(img) {
        const originals = [];

        const host = img.closest("[data-iurl]");
        if (host) originals.push(host.getAttribute("data-iurl"));

        if (img.dataset) originals.push(img.dataset.iurl);

        const anchor = img.closest("a[href]");
        if (anchor) {
            const match = anchor.href.match(/[?&]imgurl=([^&]+)/);
            if (match) originals.push(match[1]);
        }

        for (const raw of originals) {
            if (!raw) continue;

            let value = raw;
            try { value = decodeURIComponent(raw); } catch { /* keep raw */ }

            if (/^https?:\/\//.test(value)) return value;
        }

        const thumb = img.currentSrc || img.src || (img.dataset && img.dataset.src) || "";
        return bumpThumbnail(thumb);
    }

    function buildImageResults() {
        const results = createResultsContainer();
        results.classList.add("lambda-image-grid");

        const imgs = [...document.querySelectorAll("img")]
            .filter(img => {
                if (img.closest("#lambda-search-bar, #lambda-tabs, #lambda-content"))
                    return false;

                if (isBrandAsset(img)) return false;

                const src = img.currentSrc || img.src || img.dataset.src || img.dataset.iurl;
                if (!src || !src.startsWith("http")) return false;
                if (seenImageSrcs.has(src)) return false;

                const w = img.naturalWidth || img.width || parseInt(img.getAttribute("width") || "0", 10);
                return w === 0 || w > 60;
            });

        imgs.forEach(img => {
            const src = img.currentSrc || img.src || img.dataset.src || img.dataset.iurl;
            if (!src || seenImageSrcs.has(src)) return;

            seenImageSrcs.add(src);

            const href = getSourceHref(img) || src;
            const index = imageItems.length;

            imageItems.push({
                thumb: src,
                full: fullImageUrl(img) || src,
                title: img.alt || "",
                href,
                host: findImageHost(href),
            });

            const card = document.createElement("a");
            card.className = "lambda-image-card";
            card.href = href;
            card.target = "_blank";
            card.rel = "noopener";

            card.innerHTML = `
                <img src="${esc(src)}" alt="" loading="lazy">
                <span class="lambda-image-zoom" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                         stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="11" cy="11" r="7"></circle>
                        <path d="m20 20-3.3-3.3"></path>
                        <path d="M11 8v6M8 11h6"></path>
                    </svg>
                </span>
                <div class="lambda-image-title"></div>
                <div class="lambda-image-url"></div>
            `;

            card.querySelector(".lambda-image-title").textContent = img.alt || "";
            card.querySelector(".lambda-image-url").textContent = findImageHost(href);

            // Plain left click previews in-page; modified clicks still open
            // the source page in a new tab.
            card.addEventListener("click", event => {
                if (event.button !== 0 ||
                    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                    return;
                }

                event.preventDefault();
                openLightbox(index);
            });

            results.appendChild(card);
        });
    }


    /* =========================================================
       IMAGE LIGHTBOX
       ========================================================= */

    let lightboxIndex = 0;

    function ensureLightbox() {
        let box = document.getElementById("lambda-lightbox");
        if (box) return box;

        box = document.createElement("div");
        box.id = "lambda-lightbox";
        box.hidden = true;

        box.innerHTML = `
            <button class="lambda-lb-close" type="button" aria-label="Close">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M6 6l12 12M18 6L6 18"></path>
                </svg>
            </button>
            <button class="lambda-lb-nav lambda-lb-prev" type="button" aria-label="Previous">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="m15 6-6 6 6 6"></path>
                </svg>
            </button>
            <figure class="lambda-lb-figure">
                <img class="lambda-lb-img" alt="">
                <figcaption class="lambda-lb-cap">
                    <span class="lambda-lb-title"></span>
                    <a class="lambda-lb-source" target="_blank" rel="noopener"></a>
                </figcaption>
            </figure>
            <button class="lambda-lb-nav lambda-lb-next" type="button" aria-label="Next">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="m9 6 6 6-6 6"></path>
                </svg>
            </button>
        `;

        document.body.appendChild(box);

        box.addEventListener("click", event => {
            if (event.target === box) closeLightbox();
        });

        box.querySelector(".lambda-lb-close").addEventListener("click", closeLightbox);
        box.querySelector(".lambda-lb-prev").addEventListener("click", () => stepLightbox(-1));
        box.querySelector(".lambda-lb-next").addEventListener("click", () => stepLightbox(1));

        return box;
    }

    function renderLightbox() {
        const box = ensureLightbox();
        const item = imageItems[lightboxIndex];
        if (!item) return;

        const img = box.querySelector(".lambda-lb-img");

        // Fall back to the thumbnail if the original will not load.
        img.onerror = () => {
            if (img.src !== item.thumb) img.src = item.thumb;
        };
        img.src = item.full;

        box.querySelector(".lambda-lb-title").textContent = item.title || "";

        const source = box.querySelector(".lambda-lb-source");
        source.href = item.href;
        source.textContent = (item.host || "source") + " ↗";
    }

    function openLightbox(index) {
        lightboxIndex = index;

        const box = ensureLightbox();
        box.hidden = false;
        document.documentElement.classList.add("lambda-lb-open");

        renderLightbox();
    }

    function closeLightbox() {
        const box = document.getElementById("lambda-lightbox");
        if (box) box.hidden = true;
        document.documentElement.classList.remove("lambda-lb-open");
    }

    function stepLightbox(delta) {
        if (!imageItems.length) return;

        lightboxIndex = (lightboxIndex + delta + imageItems.length) % imageItems.length;
        renderLightbox();
    }

    document.addEventListener("keydown", event => {
        const box = document.getElementById("lambda-lightbox");
        if (!box || box.hidden) return;

        if (event.key === "Escape") closeLightbox();
        else if (event.key === "ArrowLeft") stepLightbox(-1);
        else if (event.key === "ArrowRight") stepLightbox(1);
        else return;

        event.preventDefault();
        event.stopPropagation();
    }, true);

    /* =========================================================
       AI OVERVIEW (Gemini)
       ========================================================= */

    function findAIOverview() {
        const direct = document.querySelector(
            '[data-attrid="AIOverview"], [data-attrid*="AIOverview" i], [data-attrid*="ai_overview" i], [data-attrid*="ai_mode" i]'
        );
        if (direct) return direct;

        const headings = document.querySelectorAll('[role="heading"], h1, h2, h3');

        for (const heading of headings) {
            // Google has shipped this as both "AI Overview" and "AI Mode".
            if (!/^ai\s+(overview|mode)\b/i.test(heading.textContent.trim())) continue;

            let node = heading;

            for (let i = 0; i < 10 && node.parentElement; i++) {
                node = node.parentElement;
                if (nodeText(node).length > 220) return node;
            }

            return heading.parentElement;
        }

        return null;
    }

    let aiOverviewBlock = null;

    // Find and flag the AI Overview first so the knowledge panel can exclude
    // it, then render it in a second pass (below the panel).
    function markAIOverview() {
        if (aiOverviewBlock && aiOverviewBlock.isConnected) return;

        const block = findAIOverview();
        if (!block) return;

        const text = nodeText(block).trim();
        if (text.length < 60 || text.length > 8000) return;

        aiOverviewBlock = block;
        block.setAttribute("data-lambda-ai", "1");
    }

    function buildAIOverview() {
        if (isImagesTab()) return;
        if (document.getElementById("lambda-ai")) return;
        if (!aiOverviewBlock || !aiOverviewBlock.isConnected) return;

        const paragraphs = extractProse(aiOverviewBlock);

        // Bail on header-only blocks (just "AI Overview · Share · Send feedback").
        if (paragraphs.join(" ").length < 100) return;

        const card = document.createElement("section");
        card.id = "lambda-ai";

        card.innerHTML = `
            <div class="lambda-ai-head">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2l1.9 5.6L19.5 9.5 13.9 11.4 12 17l-1.9-5.6L4.5 9.5l5.6-1.9z"></path>
                    <path d="M19 13.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"></path>
                </svg>
                <span>AI Overview</span>
            </div>
            <div class="lambda-ai-body"></div>
        `;

        const body = card.querySelector(".lambda-ai-body");

        paragraphs.forEach(text => {
            const p = document.createElement("p");
            p.textContent = text.slice(0, 600);
            body.appendChild(p);
        });

        createSideColumn().appendChild(card);
    }


    /* =========================================================
       KNOWLEDGE PANEL
       ========================================================= */

    function buildKnowledgePanel() {
        if (isImagesTab()) return;
        if (document.getElementById("lambda-kp")) return;

        const titleEl = document.querySelector('[data-attrid="title"]');
        if (!titleEl) return;

        const titleText = titleEl.textContent.trim();
        if (!titleText) return;

        let container = titleEl;
        let panelImg = null;

        for (let i = 0; i < 15 && container.parentElement; i++) {
            container = container.parentElement;
            panelImg = container.querySelector('img[id^="dimg_"]');
            if (panelImg) break;
        }

        if (!container) return;

        const imgSrc = panelImg ? (panelImg.currentSrc || panelImg.src) : "";

        const subtitleEl = container.querySelector('[data-attrid="subtitle"]');
        const subtitle = subtitleEl ? subtitleEl.textContent.trim() : "";

        // Google exposes the entity blurb as data-attrid="description" on most
        // panels; otherwise take the longest leaf spans, then prose blocks.
        const descEl = container.querySelector('[data-attrid="description"], [data-attrid$=":description"]');

        let description = descEl ? nodeText(descEl).trim() : "";

        if (!description) {
            const spans = [...container.querySelectorAll("span")]
                .filter(s => s.children.length === 0 && !s.closest("[data-lambda-ai]"))
                .map(s => s.textContent.trim())
                .filter(t => t.length > 40 && t !== titleText && t !== subtitle);

            spans.sort((a, b) => b.length - a.length);
            description = spans.slice(0, 2).join(" ");
        }

        if (!description) {
            description = extractProse(container, 4)
                .filter(t => t !== titleText && t !== subtitle)
                .slice(0, 2)
                .join(" ");
        }

        // Key facts Google exposes as data-attrid="kc:/...".
        const facts = [];
        const seenFacts = new Set();

        container.querySelectorAll("[data-attrid^='kc:/']").forEach(el => {
            const lines = nodeText(el)
                .split("\n").map(s => s.trim()).filter(Boolean);

            if (lines.length < 2) return;

            const label = lines[0];
            const value = lines.slice(1).join(" ").trim();

            if (!label || label.length > 40 || !value) return;
            if (seenFacts.has(label.toLowerCase())) return;

            seenFacts.add(label.toLowerCase());
            facts.push({ label, value });
        });

        // Every outbound link in the panel (Wikipedia, official site, ...).
        const sources = [];
        const seenHosts = new Set();

        container.querySelectorAll("a[href^='http']").forEach(a => {
            let host;
            try { host = new URL(a.href).hostname.replace(/^www\./, ""); }
            catch { return; }

            if (seenHosts.has(host)) return;
            seenHosts.add(host);

            sources.push({ host, href: a.href });
        });

        const panel = document.createElement("div");
        panel.id = "lambda-kp";

        panel.innerHTML = `
            <div class="lambda-kp-head">
                <div class="lambda-kp-title">${esc(titleText)}</div>
                ${subtitle ? `<div class="lambda-kp-sub">${esc(subtitle)}</div>` : ""}
            </div>
            ${imgSrc ? `<img class="lambda-kp-img" src="${esc(imgSrc)}" alt="">` : ""}
            <div class="lambda-kp-desc"></div>
            ${facts.length ? `
                <div class="lambda-kp-section">
                    <div class="lambda-kp-section-title">Details</div>
                    <div class="lambda-kp-facts"></div>
                </div>` : ""}
            ${sources.length ? `
                <div class="lambda-kp-section">
                    <div class="lambda-kp-section-title">Sources</div>
                    <div class="lambda-kp-sources"></div>
                </div>` : ""}
        `;

        panel.querySelector(".lambda-kp-desc").textContent = description;

        if (facts.length) {
            const list = panel.querySelector(".lambda-kp-facts");

            facts.slice(0, 8).forEach(fact => {
                const row = document.createElement("div");
                row.className = "lambda-kp-fact";

                const label = document.createElement("span");
                label.className = "lambda-kp-fact-label";
                label.textContent = fact.label;

                const value = document.createElement("span");
                value.className = "lambda-kp-fact-value";
                value.textContent = fact.value;

                row.append(label, value);
                list.appendChild(row);
            });
        }

        if (sources.length) {
            const list = panel.querySelector(".lambda-kp-sources");

            sources.slice(0, 6).forEach(source => {
                const a = document.createElement("a");
                a.className = "lambda-kp-source";
                a.href = source.href;
                a.textContent = source.host;
                list.appendChild(a);
            });
        }

        createSideColumn().appendChild(panel);
    }

    function activate() {
        createBar();
        focusSearch();
        createTabs();
        createContent();

        document.body.classList.add("lambda-mode");
        document.documentElement.classList.remove("lambda-loading");
        document.documentElement.classList.add("lambda-ready");

        const build = isImagesTab()
            ? buildImageResults
            : isVideosTab()
                ? buildVideoResults
                : buildOrganicResults;

        function rebuild() {
            markAIOverview();
            build();
            buildKnowledgePanel();
            buildAIOverview();
            buildPagination();

            if (document.querySelector("#lambda-results > :not(#lambda-skeleton)")) {
                clearSkeleton();
            }
        }

        rebuild();

        // Google mutates the DOM constantly while it streams results in.
        // Rebuilding on every mutation is what made the page feel slow, so
        // coalesce them into one pass once things settle.
        let rebuildTimer = null;

        const observer = new MutationObserver(() => {
            if (rebuildTimer) return;

            rebuildTimer = setTimeout(() => {
                rebuildTimer = null;
                rebuild();
            }, 200);
        });

        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", activate, { once: true });
    } else {
        activate();
    }
})();
