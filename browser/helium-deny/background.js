/* ---------------------------------------------------------------------------
 * λDeny — service worker
 *
 * Two jobs:
 *
 *   1. Notification prompts. These are a browser-level setting, not something
 *      a page script can be trusted about, so they are not faked in the page.
 *      `contentSettings.notifications = block` makes the browser itself answer
 *      `Notification.permission` with "denied" and refuse every
 *      `requestPermission()` without ever showing the prompt. Turning the
 *      switch off calls `clear()`, which hands the site back the normal
 *      ask-once behaviour.
 *
 *   2. The badge. Content scripts report what they answered on a page; the
 *      worker keeps a per-tab "×" badge and the line the popup reads.
 * ------------------------------------------------------------------------ */

const DEFAULTS = {
  enabled: true,
  notifications: true,
};

const key = (tabId) => `tab:${tabId}`;

/* ── notification prompts ─────────────────────────────────────────────── */

async function applyNotifications() {
  let cfg;
  try {
    cfg = await chrome.storage.sync.get(DEFAULTS);
  } catch (_) {
    return;
  }

  const want = cfg.enabled !== false && cfg.notifications !== false;

  try {
    if (want) {
      await chrome.contentSettings.notifications.set({
        primaryPattern: "<all_urls>",
        setting: "block",
      });
    } else {
      await chrome.contentSettings.notifications.clear({});
    }
  } catch (_) {
    /* the content setting is unavailable — nothing to do */
  }
}

chrome.runtime.onInstalled.addListener(applyNotifications);
chrome.runtime.onStartup.addListener(applyNotifications);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  if (changes.enabled || changes.notifications) applyNotifications();
});

/* Re-assert on demand (the popup asks when it opens, so a switch flipped in
   another profile or a wiped setting does not leave the prompt un-blocked). */
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "apply-notifications") {
    applyNotifications().then(() => respond({ ok: true })).catch(() => respond({ ok: false }));
    return true;
  }

  if (msg.type === "handled" && sender.tab) {
    const tabId = sender.tab.id;
    setBadge(tabId, msg.host || "");
    chrome.storage.session
      .set({ [key(tabId)]: { kind: msg.kind || "", name: msg.name || "", host: msg.host || "", at: Date.now() } })
      .catch(() => {});
    return;
  }

  if (msg.type === "getstate" && typeof msg.tabId === "number") {
    chrome.storage.session
      .get(key(msg.tabId))
      .then((all) => respond(all[key(msg.tabId)] || null))
      .catch(() => respond(null));
    return true; // reply asynchronously
  }
});

/* ── badge ────────────────────────────────────────────────────────────── */

function setBadge(tabId, host) {
  try {
    chrome.action.setBadgeText({ tabId, text: "×" });
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#E0A458" });
    chrome.action.setTitle({ tabId, title: `λDeny — answered a prompt on ${host}` });
  } catch (_) {
    /* tab is gone */
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(key(tabId)).catch(() => {});
});

/* A fresh navigation starts clean: the "×" belonged to the last page. */
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'loading') return;
  try {
    chrome.action.setBadgeText({ tabId, text: '' });
  } catch (_) {
    /* tab is gone */
  }
  chrome.storage.session.remove(key(tabId)).catch(() => {});
});
