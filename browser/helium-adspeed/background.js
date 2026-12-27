/* ---------------------------------------------------------------------------
 * λAdSpeed — service worker
 *
 * Purely a noticeboard: content scripts report "an ad is being sped up" and it
 * keeps a per-tab badge plus the state the popup asks for.
 * ------------------------------------------------------------------------ */

const key = (tabId) => `tab:${tabId}`;

function setBadge(tabId, active, host) {
  try {
    chrome.action.setBadgeText({ tabId, text: active ? "AD" : "" });
    if (active) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#D70C08" });
      chrome.action.setTitle({ tabId, title: `λAdSpeed — racing an ad on ${host}` });
    } else {
      chrome.action.setTitle({ tabId, title: "λAdSpeed" });
    }
  } catch (_) {
    /* tab is gone */
  }
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "adstate" && sender.tab) {
    const tabId = sender.tab.id;
    setBadge(tabId, !!msg.active, msg.host || "");
    if (msg.active) {
      chrome.storage.session.set({
        [key(tabId)]: { active: true, host: msg.host || "", reason: msg.reason || "", at: Date.now() },
      });
    } else {
      chrome.storage.session.remove(key(tabId));
    }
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

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(key(tabId)).catch(() => {});
});
