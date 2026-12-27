/* =========================================================
   Search — new tab behaviour
   ========================================================= */

const form = document.getElementById("search");
const input = document.getElementById("query");
const badge = document.getElementById("engine-badge");


/* =========================================================
   Search engines / bang prefixes
   ========================================================= */

const ENGINES = {
  g:   { name: "google",      url: "https://www.google.com/search?q=" },
  ddg: { name: "duckduckgo",  url: "https://duckduckgo.com/?q=" },
  yt:  { name: "youtube",     url: "https://www.youtube.com/results?search_query=" },
  gh:  { name: "github",      url: "https://github.com/search?q=" },
  w:   { name: "wikipedia",   url: "https://en.wikipedia.org/w/index.php?search=" },
  a:   { name: "arch wiki",   url: "https://wiki.archlinux.org/index.php?search=" },
  so:  { name: "stackoverflow", url: "https://stackoverflow.com/search?q=" },
  r:   { name: "reddit",      url: "https://www.reddit.com/search/?q=" },
  npm: { name: "npm",         url: "https://www.npmjs.com/search?q=" },
};

const DEFAULT_ENGINE = ENGINES.g;

function engineFor(raw) {
  const match = raw.match(/^!([a-z]+)\s+(.*)$/i);
  const engine = match && ENGINES[match[1].toLowerCase()];

  if (engine) {
    return { engine, term: match[2].trim() };
  }

  return { engine: DEFAULT_ENGINE, term: raw.trim() };
}

function updateBadge() {
  const match = input.value.match(/^!([a-z]+)(?:\s|$)/i);
  const engine = match && ENGINES[match[1].toLowerCase()];

  if (engine) {
    badge.textContent = engine.name;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();

  const { engine, term } = engineFor(input.value);
  if (!term) return;

  window.location.href = engine.url + encodeURIComponent(term);
});

input.addEventListener("input", updateBadge);

input.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    input.value = "";
    updateBadge();
  }
});


/* =========================================================
   Clock
   ========================================================= */

const clockTime = document.getElementById("clock-time");
const clockDate = document.getElementById("clock-date");

function tick() {
  const now = new Date();

  clockTime.textContent = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  clockDate.textContent = now.toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

tick();
setInterval(tick, 1000);


/* =========================================================
   Banner logo
   ========================================================= */

if (window.LambdaLogo) {
  window.LambdaLogo.mount(document.getElementById("logo"));
}


/* =========================================================
   pywal live reload
   =========================================================
   wal-colors.css is a symlink to ~/.cache/wal/colors.css. When
   pywal regenerates the palette the file is rewritten on disk,
   but the <link> in index.html was loaded once at page load.
   Poll it with a cache-busting query string and keep a <style>
   element (appended after the <link>, so it wins the cascade)
   in sync so the colours hot-swap without closing the tab. */

const WAL_POLL_MS = 3000;
let walStyle = null;

async function loadWalColors() {
  try {
    const res = await fetch("wal-colors.css?t=" + Date.now());
    if (!res.ok) return;

    const css = await res.text();

    if (!walStyle) {
      walStyle = document.createElement("style");
      walStyle.id = "wal-live-colors";
      document.head.appendChild(walStyle);
    }

    if (walStyle.textContent !== css) {
      walStyle.textContent = css;
    }
  } catch {
    /* keep whatever colours we already have */
  }
}

loadWalColors();
setInterval(loadWalColors, WAL_POLL_MS);


/* =========================================================
   Focus handling
   =========================================================
   The omnibox always wins on a chrome_url_overrides new-tab page,
   so index.html first re-enters itself as a normal navigation
   (`?focus`) — see the inline script in <head>. After that the
   page is allowed to focus its own field. Re-assert it on the
   usual events plus a short burst to cover the load race. */

function stealFocus() {
  if (document.visibilityState !== "visible") return;
  if (document.hasFocus() && document.activeElement === input) return;

  input.focus({ preventScroll: true });
}

window.addEventListener("focus", stealFocus);
window.addEventListener("pageshow", stealFocus);
window.addEventListener("load", stealFocus);
document.addEventListener("visibilitychange", stealFocus);

const focusBurst = setInterval(stealFocus, 120);
setTimeout(() => clearInterval(focusBurst), 5000);


/* =========================================================
   Focus rescue
   =========================================================
   The `?focus` redirect usually lets the page take focus from the
   omnibox, but Chromium occasionally re-asserts the omnibox and the
   toolbar stays put. If this page never gained focus at all, fall back to
   the documented trick: open the page as a real tab and drop this one.

   One-shot (`rescued` param) so it can never loop, and it only fires when
   the page has never been focused — so it will not interrupt typing if the
   page did come up focused. */

const focusParams = new URLSearchParams(location.search);

if (focusParams.has("focus") && !focusParams.has("rescued")) {
  let everFocused = document.hasFocus();

  window.addEventListener("focus", () => { everFocused = true; });
  document.addEventListener("pointerdown", () => { everFocused = true; });

  setTimeout(() => {
    if (everFocused) return;
    if (document.visibilityState !== "visible") return;
    if (document.hasFocus()) return;
    if (typeof chrome === "undefined" || !chrome.tabs) return;

    const url = new URL(location.href);
    url.searchParams.set("rescued", "1");

    chrome.tabs.getCurrent((tab) => {
      if (!tab || tab.id === undefined) return;

      chrome.tabs.create({ url: url.href, active: true }, () => {
        chrome.tabs.remove(tab.id);
      });
    });
  }, 1500);
}
