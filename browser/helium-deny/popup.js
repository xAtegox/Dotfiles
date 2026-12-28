/* ---------------------------------------------------------------------------
 * λDeny — popup
 * ------------------------------------------------------------------------ */

const DEFAULTS = {
  enabled: true,
  cookies: 'reject',
  notifications: true,
  unlock: true,
  sites: {},
  debug: false,
};

const COOKIE_HINTS = {
  reject: 'Presses “Reject all” / “Only necessary”. Accepts only if a banner offers no refusal.',
  accept: 'Presses “Accept all”.',
  hide: 'Never presses anything — just removes the banner and unlocks the page.',
  off: 'Cookie banners are left alone.',
};

const $ = (id) => document.getElementById(id);

let cfg = { ...DEFAULTS };
let tabId = null;
let host = "";
let handled = false;
let reachable = false;

/* ── Noctalia palette ─────────────────────────────────────────────────── */

function luminance(hex) {
  const raw = hex.replace("#", "");
  const full = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return 0;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

async function paint() {
  let text = "";
  try {
    text = await (await fetch(chrome.runtime.getURL("noctalia-theme.conf"))).text();
  } catch (_) {
    return; // no Noctalia file — the CSS fallbacks stand
  }

  const read = (key) => {
    const match = text.match(new RegExp("^[ \\t]*" + key + "[ \\t]+(\\S+)", "m"));
    return match ? match[1] : null;
  };

  const style = document.documentElement.style;
  const bg = read("background");
  const fg = read("foreground");
  const surface = read("surface_container");
  const accent = read("accent");

  if (bg) style.setProperty("--surface", bg);
  if (surface || bg) style.setProperty("--container", surface || bg);
  if (fg) style.setProperty("--text", fg);
  if (accent) {
    style.setProperty("--accent", accent);
    style.setProperty("--on-accent", luminance(accent) > 0.5 ? "#000000" : "#ffffff");
  }
}

/* ── rendering ────────────────────────────────────────────────────────── */

function siteState() {
  if (!host) return "default";
  if (cfg.sites[host] === false) return "off";
  if (cfg.sites[host] === true) return "on";
  return "default";
}

function render() {
  $("enabled").checked = cfg.enabled !== false;
  $("notifications").checked = cfg.notifications !== false;
  $("unlock").checked = cfg.unlock !== false;
  $("debug").checked = cfg.debug === true;

  for (const button of $("cookie-group").children) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === cfg.cookies));
  }
  $("cookie-hint").textContent = COOKIE_HINTS[cfg.cookies] || "";

  $("host").textContent = host || "this site";
  const state = siteState();
  for (const button of $("site-group").children) {
    button.setAttribute("aria-pressed", String(button.dataset.site === state));
  }
  $("site-group").querySelectorAll("button").forEach((b) => {
    b.disabled = !host;
  });

  document.querySelector("main").classList.toggle("off", cfg.enabled === false);

  const footer = $("status");
  if (cfg.enabled === false) {
    footer.textContent = "Off everywhere";
    footer.className = "";
  } else if (host && cfg.sites[host] === false) {
    footer.textContent = `Off on ${host}`;
    footer.className = "";
  } else if (handled) {
    footer.textContent = "Answered a prompt on this page";
    footer.className = "active";
  } else if (reachable) {
    const parts = [];
    if (cfg.cookies !== "off") parts.push("cookie banners");
    if (cfg.notifications !== false) parts.push("notification prompts");
    footer.textContent = parts.length ? `Watching for ${parts.join(" and ")}…` : "Nothing to do";
    footer.className = parts.length ? "ready" : "";
  } else {
    footer.textContent = "Not a website";
    footer.className = "";
  }
}

/* ── writing ──────────────────────────────────────────────────────────── */

async function save(patch) {
  Object.assign(cfg, patch);
  render();
  try {
    await chrome.storage.sync.set(patch);
  } catch (_) {
    /* ignore */
  }
}

function setSite(state) {
  const sites = { ...cfg.sites };
  if (state === "default") delete sites[host];
  else sites[host] = state === "on";
  save({ sites });
}

/* ── talking to the page ──────────────────────────────────────────────── */

async function ask() {
  if (tabId == null) return;
  try {
    const state = await chrome.tabs.sendMessage(tabId, { type: "deny-state" });
    if (state) {
      reachable = true;
      handled = !!state.handled;
      if (state.host) host = state.host;
    }
  } catch (_) {
    reachable = false;
  }
}

async function status() {
  if (tabId != null) {
    try {
      const state = await chrome.runtime.sendMessage({ type: "getstate", tabId });
      if (state && state.kind === "cookie") handled = true;
    } catch (_) {
      /* worker asleep */
    }
  }
  render();
  setTimeout(status, 800);
}

/* ── wiring ───────────────────────────────────────────────────────────── */

function wire() {
  $("enabled").addEventListener("change", () => save({ enabled: $("enabled").checked }));
  $("notifications").addEventListener("change", () => save({ notifications: $("notifications").checked }));
  $("unlock").addEventListener("change", () => save({ unlock: $("unlock").checked }));
  $("debug").addEventListener("change", () => save({ debug: $("debug").checked }));

  $("cookie-group").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) save({ cookies: button.dataset.mode });
  });

  $("site-group").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button && !button.disabled) setSite(button.dataset.site);
  });
}

/* ── start ────────────────────────────────────────────────────────────── */

(async function init() {
  try {
    cfg = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  } catch (_) {
    /* keep defaults */
  }
  if (!cfg.sites) cfg.sites = {};

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id != null) tabId = tab.id;
    if (tab && tab.url && /^https?:/i.test(tab.url)) host = new URL(tab.url).hostname;
  } catch (_) {
    /* no tab access */
  }

  render();
  wire();
  paint();

  /* Make sure the notification block matches the switches right now. */
  try {
    await chrome.runtime.sendMessage({ type: "apply-notifications" });
  } catch (_) {
    /* worker asleep */
  }

  await ask();
  status();
})();
