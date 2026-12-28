/* λDark — popup */

(() => {
    'use strict';

    const MODE_HINTS = {
        dynamic: 'Follows the DOM as it changes. Cheapest, but blind to :hover rules.',
        static: 'Rewrites the page\'s own stylesheets, so :hover and ::before come too. Heavier on load.',
        filter: 'One invert filter on the whole page. Instant, crudest colours.',
    };

    const SLIDERS = ['brightness', 'contrast', 'sepia', 'grayscale', 'dimImages'];

    const $ = id => document.getElementById(id);

    let settings = LD.resolveSettings(null);
    let theme = LD.FALLBACK_THEME;
    let host = '';

    /* ── helpers ──────────────────────────────────────────────────────── */

    function mix(from, to, amount) {
        return {
            r: from.r + (to.r - from.r) * amount,
            g: from.g + (to.g - from.g) * amount,
            b: from.b + (to.b - from.b) * amount,
        };
    }

    /* Paint the popup with the desktop's own colours. */
    function paint() {
        const style = document.documentElement.style;
        style.setProperty('--surface', LD.toHex(theme.background));
        style.setProperty('--container', LD.toHex(theme.surface));
        style.setProperty('--text', LD.toHex(theme.text));
        style.setProperty('--accent', LD.toHex(theme.accent));
        style.setProperty('--on-accent', LD.luminance(theme.accent) > 0.5 ? '#000000' : '#ffffff');
        style.setProperty('--muted', LD.toHex(mix(theme.text, theme.background, 0.4)));
        style.setProperty('--outline', LD.toHex(mix(theme.surface, theme.text, 0.28)));
    }

    function render() {
        paint();

        $('noctalia-mode').textContent = 'noctalia: ' + theme.mode;
        $('enabled').checked = settings.enabled;
        $('followNoctalia').checked = settings.followNoctalia;
        $('spoofColorScheme').checked = settings.spoofColorScheme;

        for (const button of $('mode-group').children) {
            button.setAttribute('aria-pressed', String(button.dataset.mode === settings.mode));
        }
        $('mode-hint').textContent = MODE_HINTS[settings.mode] || '';

        for (const key of SLIDERS) {
            $(key).value = settings[key];
            $(key + '-out').textContent = settings[key] + '%';
        }

        $('site-host').textContent = host || 'not a website';

        const override = LD.siteOverride(settings, host);
        const state = !override || override.enabled === undefined
            ? 'default'
            : override.enabled ? 'on' : 'off';

        for (const button of $('site-group').children) {
            button.setAttribute('aria-pressed', String(button.dataset.site === state));
        }

        const notes = [];
        if (settings.followNoctalia) {
            notes.push(theme.mode === 'dark'
                ? 'Noctalia is dark, so pages are darkened.'
                : 'Noctalia is light, so pages are left alone.');
        }
        if (!settings.enabled) notes.push('Switched off everywhere.');
        else if (!LD.isActive(LD.resolveSite(settings, host), theme)) notes.push('Inactive here.');

        $('site-hint').textContent = notes.join(' ');

        const line = $('theme-line');
        line.textContent = '';
        for (const colour of [theme.background, theme.text, theme.accent]) {
            const dot = document.createElement('span');
            dot.className = 'swatch';
            dot.style.background = LD.toHex(colour);
            line.appendChild(dot);
        }
        line.append(
            ' ' + LD.toHex(theme.background) + ' · ' + LD.toHex(theme.text) +
            ' · ' + LD.toHex(theme.accent)
        );
    }

    /* ── writing ──────────────────────────────────────────────────────── */

    async function save(patch) {
        settings = LD.resolveSettings(Object.assign({}, settings, patch));
        render();
        await chrome.storage.local.set({ [LD.KEY_SETTINGS]: settings });
    }

    function setSite(state) {
        const sites = Object.assign({}, settings.sites);
        const override = Object.assign({}, sites[host]);

        if (state === 'default') delete override.enabled;
        else override.enabled = state === 'on';

        if (Object.keys(override).length) sites[host] = override;
        else delete sites[host];

        save({ sites });
    }

    /* ── wiring ───────────────────────────────────────────────────────── */

    $('enabled').addEventListener('change', event => save({ enabled: event.target.checked }));
    $('followNoctalia').addEventListener('change', event => save({ followNoctalia: event.target.checked }));
    $('spoofColorScheme').addEventListener('change', event => save({ spoofColorScheme: event.target.checked }));

    $('mode-group').addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button) save({ mode: button.dataset.mode });
    });

    $('site-group').addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button) setSite(button.dataset.site);
    });

    for (const key of SLIDERS) {
        /* Live readout while dragging, one storage write when released. */
        $(key).addEventListener('input', event => {
            $(key + '-out').textContent = event.target.value + '%';
        });
        $(key).addEventListener('change', event => {
            save({ [key]: Number(event.target.value) });
        });
    }

    $('reset-adjustments').addEventListener('click', () => save({
        brightness: 100,
        contrast: 100,
        sepia: 0,
        grayscale: 0,
        dimImages: 0,
    }));

    $('open-options').addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
        window.close();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes[LD.KEY_SETTINGS]) settings = LD.resolveSettings(changes[LD.KEY_SETTINGS].newValue);
        if (changes[LD.KEY_THEME] && changes[LD.KEY_THEME].newValue) theme = changes[LD.KEY_THEME].newValue;
        render();
    });

    /* ── start ────────────────────────────────────────────────────────── */

    async function init() {
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            host = LD.hostOf((tab && tab.url) || '');
        } catch {
            host = '';
        }

        const stored = await chrome.storage.local.get([LD.KEY_SETTINGS, LD.KEY_THEME]);
        settings = LD.resolveSettings(stored[LD.KEY_SETTINGS]);
        theme = stored[LD.KEY_THEME] || LD.FALLBACK_THEME;
        render();

        /* Ask the worker for a fresh palette so the swatches are never stale. */
        try {
            const response = await chrome.runtime.sendMessage({ type: 'refresh-theme' });
            if (response && response.theme) {
                theme = response.theme;
                render();
            }
        } catch {
            /* worker asleep and no Noctalia — the stored theme still stands */
        }
    }

    init();
})();
