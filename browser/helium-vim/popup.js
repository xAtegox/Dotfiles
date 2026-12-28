/* ---------------------------------------------------------------------------
 * λVim — popup
 * ------------------------------------------------------------------------ */

const DEFAULTS = {
  enabled: true,
  smooth: true,
  step: 70,
  glide: 240,
  halfKeys: true,
  sites: {},
};

const $ = (id) => document.getElementById(id);

let cfg = { ...DEFAULTS };
let tabId = null;
let host = "";
let suspended = false;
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

function render() {
  $("enabled").checked = cfg.enabled !== false;
  $("smooth").checked = cfg.smooth !== false;
  $("halfKeys").checked = cfg.halfKeys !== false;
  $("step").value = String(cfg.step);
  $("step-out").textContent = String(cfg.step);
  $("glide").value = String(cfg.glide);
  $("glide-out").textContent = cfg.glide + " ms";

  $("siteoff").checked = !!host && cfg.sites[host] === false;
  $("host").textContent = host || "this site";

  $("suspend").textContent = suspended ? "Resume in this tab" : "Suspend in this tab";
  $("suspend").classList.toggle("on", suspended);
  $("suspend").disabled = !reachable;

  document.querySelector("main").classList.toggle("off", cfg.enabled === false);

  if (!host && !reachable) {
    $("siteoff").disabled = true;
    $("siteoff").closest(".row").style.opacity = "0.4";
  } else {
    $("siteoff").disabled = false;
    $("siteoff").closest(".row").style.opacity = "";
  }

  const footer = $("status");
  if (cfg.enabled === false) {
    footer.textContent = "Off everywhere";
    footer.className = "off";
  } else if (suspended) {
    footer.textContent = "Suspended in this tab — reload to bring it back";
    footer.className = "off";
  } else if (host && cfg.sites[host] === false) {
    footer.textContent = `Off on ${host}`;
    footer.className = "off";
  } else if (reachable) {
    footer.textContent = "Active — j/k · h/l · d/u · gg/G";
    footer.className = "ready";
  } else {
    footer.textContent = "Not a website — nothing to scroll";
    footer.className = "off";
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

/* ── talking to the page ──────────────────────────────────────────────── */

async function ask() {
  if (tabId == null) return null;
  try {
    const state = await chrome.tabs.sendMessage(tabId, { type: "vim-state" });
    if (state) {
      reachable = true;
      suspended = !!state.suspended;
      if (state.host) host = state.host;
    }
    return state;
  } catch (_) {
    reachable = false;
    return null;
  }
}

/* ── wiring ───────────────────────────────────────────────────────────── */

function wire() {
  $("enabled").addEventListener("change", () => save({ enabled: $("enabled").checked }));
  $("smooth").addEventListener("change", () => save({ smooth: $("smooth").checked }));
  $("halfKeys").addEventListener("change", () => save({ halfKeys: $("halfKeys").checked }));

  $("step").addEventListener("input", (e) => {
    $("step-out").textContent = e.target.value;
  });
  $("step").addEventListener("change", (e) => save({ step: Number(e.target.value) }));

  $("glide").addEventListener("input", (e) => {
    $("glide-out").textContent = e.target.value + " ms";
  });
  $("glide").addEventListener("change", (e) => save({ glide: Number(e.target.value) }));

  $("siteoff").addEventListener("change", () => {
    const sites = { ...cfg.sites };
    if ($("siteoff").checked) sites[host] = false;
    else delete sites[host];
    save({ sites });
  });

  $("suspend").addEventListener("click", async () => {
    if (tabId == null) return;
    try {
      const state = await chrome.tabs.sendMessage(tabId, { type: "vim-suspend", value: !suspended });
      if (state) suspended = !!state.suspended;
    } catch (_) {
      reachable = false;
    }
    render();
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

  await ask();
  render();
})();
