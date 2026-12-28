/* ---------------------------------------------------------------------------
 * λAdSpeed — popup
 * ------------------------------------------------------------------------ */

const DEFAULTS = {
  enabled: true,
  rate: 16,
  mute: true,
  skip: true,
  jump: false,
  timers: true,
  dismiss: true,
  sites: {},
  debug: false,
};

const $ = (id) => document.getElementById(id);

let cfg = { ...DEFAULTS };
let tabId = null;
let host = "";

function rateLabel() {
  if (cfg.jump === true) return "Instant";
  const r = Math.min(16, Math.max(1, Number(cfg.rate) || 16));
  return `${r}×`;
}

function render() {
  $("enabled").checked = cfg.enabled !== false;
  $("rate").value = cfg.jump === true ? "instant" : String(Math.min(16, Math.max(2, Number(cfg.rate) || 16)));
  $("mute").checked = cfg.mute !== false;
  $("skip").checked = cfg.skip !== false;
  $("timers").checked = cfg.timers !== false;
  $("dismiss").checked = cfg.dismiss !== false;
  $("debug").checked = cfg.debug === true;
  $("siteoff").checked = !!host && cfg.sites[host] === false;
  $("host").textContent = host || "this site";
  document.querySelector("main").classList.toggle("off", cfg.enabled === false);
}

async function save(patch) {
  Object.assign(cfg, patch);
  render();
  try {
    await chrome.storage.sync.set(patch);
  } catch (_) {
    /* ignore */
  }
}

function wire() {
  $("enabled").addEventListener("change", () => save({ enabled: $("enabled").checked }));
  $("rate").addEventListener("change", () => {
    const value = $("rate").value;
    if (value === "instant") save({ rate: 16, jump: true });
    else save({ rate: Number(value), jump: false });
  });
  $("mute").addEventListener("change", () => save({ mute: $("mute").checked }));
  $("skip").addEventListener("change", () => save({ skip: $("skip").checked }));
  $("timers").addEventListener("change", () => save({ timers: $("timers").checked }));
  $("dismiss").addEventListener("change", () => save({ dismiss: $("dismiss").checked }));
  $("debug").addEventListener("change", () => save({ debug: $("debug").checked }));

  $("siteoff").addEventListener("change", () => {
    const sites = { ...cfg.sites };
    if ($("siteoff").checked) sites[host] = false;
    else delete sites[host];
    save({ sites });
  });

  if (!host) {
    $("siteoff").disabled = true;
    $("siteoff").closest(".row").style.opacity = "0.4";
  }
}

async function status() {
  const footer = $("status");

  if (cfg.enabled === false) {
    footer.textContent = "Off everywhere";
    footer.className = "";
  } else if (host && cfg.sites[host] === false) {
    footer.textContent = `Off on ${host}`;
    footer.className = "";
  } else if (tabId != null) {
    let state = null;
    try {
      state = await chrome.runtime.sendMessage({ type: "getstate", tabId });
    } catch (_) {
      /* worker asleep / no reply */
    }
    if (state && state.active) {
      footer.textContent = `${cfg.jump === true ? "Ad jumped to its end" : `Ad racing past at ${rateLabel()}`}${
        cfg.mute !== false ? ", muted" : ""
      }${
        state.reason ? ` — ${state.reason}` : ""
      }`;
      footer.className = "active";
    } else {
      footer.textContent = "Watching for ads…";
      footer.className = "ready";
    }
  } else {
    footer.textContent = "Watching for ads…";
    footer.className = "ready";
  }

  setTimeout(status, 600);
}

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
  status();
})();
