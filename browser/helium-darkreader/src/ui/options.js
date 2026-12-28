/* λDark — options page */

(() => {
    'use strict';

    const SLIDERS = ['brightness', 'contrast', 'sepia', 'grayscale', 'dimImages'];
    const $ = id => document.getElementById(id);

    let settings = LD.resolveSettings(null);
    let theme = LD.FALLBACK_THEME;
    let statusTimer = 0;

    /* ── theme painting ───────────────────────────────────────────────── */

    function mix(from, to, amount) {
        return {
            r: from.r + (to.r - from.r) * amount,
            g: from.g + (to.g - from.g) * amount,
            b: from.b + (to.b - from.b) * amount,
        };
    }

    function paint() {
        const style = document.documentElement.style;
        style.setProperty('--surface', LD.toHex(theme.background));
        style.setProperty('--container', LD.toHex(theme.surface));
        style.setProperty('--raised', LD.toHex(mix(theme.surface, theme.text, 0.08)));
        style.setProperty('--text', LD.toHex(theme.text));
        style.setProperty('--accent', LD.toHex(theme.accent));
        style.setProperty('--on-accent', LD.luminance(theme.accent) > 0.5 ? '#000000' : '#ffffff');
        style.setProperty('--muted', LD.toHex(mix(theme.text, theme.background, 0.4)));
        style.setProperty('--outline', LD.toHex(mix(theme.surface, theme.text, 0.28)));
    }

    /* ── small helpers ────────────────────────────────────────────────── */

    function setStatus(message) {
        $('io-status').textContent = message;

        if (statusTimer) clearTimeout(statusTimer);
        if (message) statusTimer = setTimeout(() => { $('io-status').textContent = ''; }, 4000);
    }

    function selectCell(options, value, onChange) {
        const cell = document.createElement('td');
        const select = document.createElement('select');

        for (const [optionValue, label] of options) {
            const option = document.createElement('option');
            option.value = optionValue;
            option.textContent = label;
            select.appendChild(option);
        }

        select.value = value;
        select.addEventListener('change', () => onChange(select.value));
        cell.appendChild(select);
        return cell;
    }

    /* ── rendering ────────────────────────────────────────────────────── */

    function renderStatus() {
        $('status-mode').textContent = theme.mode === 'dark'
            ? 'Noctalia is in dark mode, so pages are darkened.'
            : 'Noctalia is in light mode, so pages are left alone.';

        $('status-colours').textContent = [
            ['surface', theme.background],
            ['text', theme.text],
            ['accent', theme.accent],
        ].map(([name, colour]) => name + ' ' + LD.toHex(colour)).join('    ');

        const swatches = $('swatches');
        swatches.textContent = '';
        for (const colour of [theme.background, theme.text, theme.accent]) {
            const dot = document.createElement('span');
            dot.style.background = LD.toHex(colour);
            swatches.appendChild(dot);
        }

        const warning = $('theme-warning');
        const idle = settings.followNoctalia && theme.mode === 'light';
        warning.textContent = idle
            ? 'Following Noctalia is on and Noctalia is light, so nothing is darkened right now.'
            : '';
        warning.classList.toggle('warn', idle);
    }

    function renderSites() {
        const body = document.querySelector('#sites tbody');
        body.textContent = '';

        const hosts = Object.keys(settings.sites).sort();

        if (!hosts.length) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = 4;
            cell.className = 'empty';
            cell.textContent = 'No overrides — every site uses the settings above.';
            row.appendChild(cell);
            body.appendChild(row);
            return;
        }

        for (const host of hosts) {
            const override = settings.sites[host];
            const row = document.createElement('tr');

            const name = document.createElement('td');
            name.className = 'host';
            name.textContent = host;
            row.appendChild(name);

            row.appendChild(selectCell(
                [['', 'default'], ['true', 'on'], ['false', 'off']],
                override.enabled === undefined ? '' : String(override.enabled),
                value => updateSite(host, 'enabled', value === '' ? undefined : value === 'true'),
            ));

            row.appendChild(selectCell(
                [['', 'default'], ['dynamic', 'dynamic'], ['static', 'static'], ['filter', 'filter']],
                override.mode || '',
                value => updateSite(host, 'mode', value || undefined),
            ));

            const actions = document.createElement('td');
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'icon';
            remove.textContent = 'Remove';
            remove.addEventListener('click', () => updateSite(host, null, undefined, true));
            actions.appendChild(remove);
            row.appendChild(actions);

            body.appendChild(row);
        }
    }

    function render() {
        paint();

        $('enabled').checked = settings.enabled;
        $('followNoctalia').checked = settings.followNoctalia;
        $('spoofColorScheme').checked = settings.spoofColorScheme;

        for (const radio of document.querySelectorAll('input[name="mode"]')) {
            radio.checked = radio.value === settings.mode;
        }

        for (const key of SLIDERS) {
            $(key).value = settings[key];
            $(key + '-out').textContent = settings[key] + '%';
        }

        renderStatus();
        renderSites();
    }

    /* ── writing ──────────────────────────────────────────────────────── */

    async function save(patch) {
        settings = LD.resolveSettings(Object.assign({}, settings, patch));
        render();
        await chrome.storage.local.set({ [LD.KEY_SETTINGS]: settings });
    }

    async function updateSite(host, key, value, remove) {
        const sites = Object.assign({}, settings.sites);

        if (remove) {
            delete sites[host];
        } else {
            const override = Object.assign({}, sites[host]);
            if (value === undefined) delete override[key];
            else override[key] = value;

            if (Object.keys(override).length) sites[host] = override;
            else delete sites[host];
        }

        await save({ sites });
    }

    /* ── wiring ───────────────────────────────────────────────────────── */

    $('enabled').addEventListener('change', event => save({ enabled: event.target.checked }));
    $('followNoctalia').addEventListener('change', event => save({ followNoctalia: event.target.checked }));
    $('spoofColorScheme').addEventListener('change', event => save({ spoofColorScheme: event.target.checked }));

    for (const radio of document.querySelectorAll('input[name="mode"]')) {
        radio.addEventListener('change', () => {
            if (radio.checked) save({ mode: radio.value });
        });
    }

    for (const key of SLIDERS) {
        $(key).addEventListener('input', event => {
            $(key + '-out').textContent = event.target.value + '%';
        });
        $(key).addEventListener('change', event => {
            save({ [key]: Number(event.target.value) });
        });
    }

    $('add-site').addEventListener('submit', event => {
        event.preventDefault();

        const raw = $('add-host').value.trim();
        if (!raw) return;

        const host = LD.hostOf(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
        if (!host) {
            setStatus('That does not look like a hostname.');
            return;
        }

        const sites = Object.assign({}, settings.sites);
        const override = Object.assign({}, sites[host]);

        const enabled = $('add-enabled').value;
        if (enabled !== '') override.enabled = enabled === 'true';

        const mode = $('add-mode').value;
        if (mode) override.mode = mode;

        sites[host] = override;

        $('add-host').value = '';
        $('add-enabled').value = '';
        $('add-mode').value = '';

        save({ sites });
    });

    $('refresh-theme').addEventListener('click', async () => {
        $('theme-status').textContent = 'Re-reading…';

        try {
            const response = await chrome.runtime.sendMessage({ type: 'refresh-theme' });
            if (response && response.theme) {
                theme = response.theme;
                render();
                $('theme-status').textContent = 'Re-read from Noctalia.';
            } else {
                $('theme-status').textContent =
                    'Nothing to read — is ~/.config/scripts/system/noctalia-browser-theme installed?';
            }
        } catch {
            $('theme-status').textContent = 'Could not reach the service worker.';
        }
    });

    $('export').addEventListener('click', () => {
        $('io').value = JSON.stringify(settings, null, 2);
        setStatus('Settings written into the box below.');
    });

    $('import').addEventListener('click', async () => {
        let parsed;
        try {
            parsed = JSON.parse($('io').value);
        } catch {
            setStatus('That is not valid JSON.');
            return;
        }

        await save(parsed);
        setStatus('Settings imported.');
    });

    $('reset').addEventListener('click', async () => {
        if (!confirm('Reset every λDark setting, including per-site overrides?')) return;

        settings = LD.resolveSettings(null);
        await chrome.storage.local.set({ [LD.KEY_SETTINGS]: settings });
        render();
        setStatus('Everything is back to the defaults.');
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes[LD.KEY_SETTINGS]) settings = LD.resolveSettings(changes[LD.KEY_SETTINGS].newValue);
        if (changes[LD.KEY_THEME] && changes[LD.KEY_THEME].newValue) theme = changes[LD.KEY_THEME].newValue;
        render();
    });

    /* ── start ────────────────────────────────────────────────────────── */

    async function init() {
        const stored = await chrome.storage.local.get([LD.KEY_SETTINGS, LD.KEY_THEME]);
        settings = LD.resolveSettings(stored[LD.KEY_SETTINGS]);
        theme = stored[LD.KEY_THEME] || LD.FALLBACK_THEME;
        render();

        try {
            const response = await chrome.runtime.sendMessage({ type: 'refresh-theme' });
            if (response && response.theme) {
                theme = response.theme;
                render();
            }
        } catch {
            /* no Noctalia running — the stored palette is still shown */
        }
    }

    init();
})();
