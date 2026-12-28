/* =========================================================
   λDark — service worker
   =========================================================
   Three small jobs, none of them on the page's critical path:

     * read the Noctalia theme file and publish it to storage, so every frame
       and the popup get it from one place
     * fetch cross-origin stylesheets for the static engine, which the page
       itself is not allowed to read
     * keep a right-click "toggle on this site" entry around
   ========================================================= */

importScripts('color.js', 'settings.js', 'noctalia.js');

const MENU_ID = 'ld-toggle-site';
const MAX_CSS_BYTES = 4 * 1024 * 1024;

/* ── Noctalia theme ──────────────────────────────────────────────────── */

async function readThemeFile() {
    const url = chrome.runtime.getURL(LD.NOCTALIA_FILE) + '?t=' + Date.now();
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('noctalia-theme.conf: ' + response.status);
    return response.text();
}

async function refreshTheme() {
    let theme;
    try {
        theme = LD.parseNoctalia(await readThemeFile());
    } catch {
        return null; // Noctalia is not running; the fallback theme stands in
    }

    const stored = await chrome.storage.local.get(LD.KEY_THEME);
    if (LD.themesEqual(stored[LD.KEY_THEME], theme)) return theme;

    await chrome.storage.local.set({ [LD.KEY_THEME]: theme });
    return theme;
}

/* ── cross-origin CSS for the static engine ──────────────────────────── */

async function fetchText(url) {
    if (!/^https?:/i.test(url)) throw new Error('refused');

    const response = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
    if (!response.ok) throw new Error(String(response.status));

    return (await response.text()).slice(0, MAX_CSS_BYTES);
}

/* ── site toggle ─────────────────────────────────────────────────────── */

async function toggleSite(url) {
    const host = LD.hostOf(url || '');
    if (!host) return;

    const stored = await chrome.storage.local.get(LD.KEY_SETTINGS);
    const settings = LD.resolveSettings(stored[LD.KEY_SETTINGS]);
    const override = settings.sites[host] || {};
    const current = override.enabled === undefined ? settings.enabled : override.enabled;

    settings.sites[host] = Object.assign({}, override, { enabled: !current });
    await chrome.storage.local.set({ [LD.KEY_SETTINGS]: settings });
}

function installMenu() {
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: MENU_ID,
            title: 'Toggle λDark on this site',
            contexts: ['page'],
        });
    });
}

/* ── wiring ──────────────────────────────────────────────────────────── */

chrome.runtime.onInstalled.addListener(async () => {
    const stored = await chrome.storage.local.get(LD.KEY_SETTINGS);
    if (!stored[LD.KEY_SETTINGS]) {
        await chrome.storage.local.set({ [LD.KEY_SETTINGS]: LD.DEFAULT_SETTINGS });
    }

    installMenu();
    refreshTheme();
});

chrome.runtime.onStartup.addListener(() => {
    refreshTheme();
});

chrome.contextMenus.onClicked.addListener(info => {
    if (info.menuItemId === MENU_ID) toggleSite(info.pageUrl);
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'fetch-text') {
        fetchText(message.url)
            .then(text => respond({ text }))
            .catch(() => respond(null));
        return true;
    }

    if (message.type === 'refresh-theme') {
        refreshTheme().then(theme => respond({ theme }));
        return true;
    }

    return false;
});
