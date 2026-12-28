/* =========================================================
   Dark — colour maths
   =========================================================
   Everything the engines need to turn a light page dark: parsing computed
   colours, converting between RGB and HSL, and the three mappings that
   decide what a colour becomes.

   The mappings are deliberately asymmetric:

     * backgrounds only move *light* colours into a dark band
     * text only moves *dark* colours into a light band
     * graphics (icons, borders, shadows) invert whichever way they lean

   A colour already sitting on the right side is left alone. That single rule
   does most of the heavy lifting: a natively dark site never gets darkened
   twice, and any element the walker has not tagged simply keeps the page's
   own styling.
   ========================================================= */

(function (LD) {
    'use strict';

    const HEX_RE = /^#([0-9a-f]{3,8})$/i;
    const FUNC_RE = /^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;
    const SRGB_RE = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/i;

    /* Matches a url(...) first so colour-looking text inside a URL is never
       rewritten, then the colour syntaxes that can appear in authored CSS. */
    const TOKEN_RE = /url\([^)]*\)|(#[0-9a-f]{3,8}\b|rgba?\([^()]*\)|hsla?\([^()]*\)|color\([^()]*\))/gi;

    let canvas = null;
    let canvasReady = false;

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    /* Canvas 2D normalises every colour syntax the browser understands
       (named colours, hsl(), oklab(), …) down to hex or rgba(). Needed
       because the static engine reads authored CSS, which does not use the
       same notation as the computed values the dynamic engine sees.
       Returns null when the value is not a colour. */
    function normalize(text) {
        if (typeof document === 'undefined') return null;

        if (!canvasReady) {
            canvasReady = true;
            try {
                canvas = document.createElement('canvas').getContext('2d');
            } catch {
                canvas = null;
            }
        }
        if (!canvas) return null;

        const value = String(text).trim();
        if (!value) return null;

        /* An invalid assignment silently leaves the previous value, so probe
           twice with different sentinels to tell "not a colour" apart from
           "a colour that happens to equal the sentinel". */
        canvas.fillStyle = '#000000';
        canvas.fillStyle = value;
        const first = canvas.fillStyle;
        canvas.fillStyle = '#ffffff';
        canvas.fillStyle = value;
        if (canvas.fillStyle !== first) return null;

        return first;
    }

    function parse(text) {
        if (!text) return null;

        const value = String(text).trim();
        if (!value || value === 'transparent' || value === 'none') return null;

        let match = value.match(HEX_RE);
        if (match) {
            let hex = match[1];
            if (hex.length === 3 || hex.length === 4) {
                hex = hex.split('').map(c => c + c).join('');
            }
            if (hex.length !== 6 && hex.length !== 8) return null;
            return {
                r: parseInt(hex.slice(0, 2), 16),
                g: parseInt(hex.slice(2, 4), 16),
                b: parseInt(hex.slice(4, 6), 16),
                a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
            };
        }

        match = value.match(FUNC_RE);
        if (match) {
            const channel = (raw, scale) =>
                raw.endsWith('%') ? (parseFloat(raw) * scale) / 100 : parseFloat(raw);
            return {
                r: channel(match[1], 255),
                g: channel(match[2], 255),
                b: channel(match[3], 255),
                a: match[4] === undefined ? 1 : channel(match[4], 1),
            };
        }

        match = value.match(SRGB_RE);
        if (match) {
            return {
                r: parseFloat(match[1]) * 255,
                g: parseFloat(match[2]) * 255,
                b: parseFloat(match[3]) * 255,
                a: match[4] === undefined ? 1 : parseFloat(match[4]),
            };
        }

        return null;
    }

    /* Computed colours occasionally come back in a syntax the regexes above
       do not cover (oklab()/oklch() on newer Chrome). The canvas normaliser
       is the safety net. */
    function parseAny(text) {
        const direct = parse(text);
        if (direct) return direct;
        const normalised = normalize(text);
        return normalised ? parse(normalised) : null;
    }

    function format(color, alpha) {
        const a = alpha === undefined ? color.a : alpha;
        const r = Math.round(clamp(color.r, 0, 255));
        const g = Math.round(clamp(color.g, 0, 255));
        const b = Math.round(clamp(color.b, 0, 255));
        if (a === undefined || a === null || a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
        return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
    }

    function toHex(color) {
        const part = value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
        return '#' + part(color.r) + part(color.g) + part(color.b);
    }

    function withAlpha(color, alpha) {
        return { r: color.r, g: color.g, b: color.b, a: alpha };
    }

    function invert(color) {
        return { r: 255 - color.r, g: 255 - color.g, b: 255 - color.b, a: color.a };
    }

    /* Perceptual-ish luminance, 0 (black) → 1 (white). */
    function luminance(color) {
        return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255;
    }

    function rgbToHsl(r, g, b) {
        r /= 255;
        g /= 255;
        b /= 255;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const lightness = (max + min) / 2;

        if (max === min) return [0, 0, lightness];

        const delta = max - min;
        const saturation = lightness > 0.5
            ? delta / (2 - max - min)
            : delta / (max + min);

        let hue;
        if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
        else if (max === g) hue = (b - r) / delta + 2;
        else hue = (r - g) / delta + 4;

        return [hue * 60, saturation, lightness];
    }

    function hslToRgb(hue, saturation, lightness) {
        const h = (((hue % 360) + 360) % 360) / 360;

        if (saturation === 0) {
            const value = lightness * 255;
            return { r: value, g: value, b: value };
        }

        const q = lightness < 0.5
            ? lightness * (1 + saturation)
            : lightness + saturation - lightness * saturation;
        const p = 2 * lightness - q;

        const channel = t => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };

        return {
            r: channel(h + 1 / 3) * 255,
            g: channel(h) * 255,
            b: channel(h - 1 / 3) * 255,
        };
    }

    /* Light background → dark background. Null when the colour is already
       dark enough to leave alone. */
    function darkBackground(color, theme) {
        const light = luminance(color);
        if (light <= 0.5) return null;

        const [hue, saturation] = rgbToHsl(color.r, color.g, color.b);

        /* Whites and near-whites are by far the most common background, and
           they are the one place where matching Noctalia exactly matters:
           the page then sits on the same surface as every other app. */
        if (saturation < 0.12 && light > 0.9) return withAlpha(theme.background, color.a);

        /* Everything else keeps its hue but lands in a narrow dark band, so a
           pale yellow callout still reads as yellow without glowing. */
        const amount = Math.min(1, (light - 0.5) / 0.5);
        const rgb = hslToRgb(hue, Math.min(0.5, saturation * 0.55), 0.06 + amount * 0.13);

        return { r: rgb.r, g: rgb.g, b: rgb.b, a: color.a };
    }

    /* Dark text → light text. Null when the colour is already light. */
    function darkForeground(color, theme) {
        const light = luminance(color);
        if (light >= 0.5) return null;

        const [hue, saturation] = rgbToHsl(color.r, color.g, color.b);

        /* Neutral near-blacks — #000, #333, the usual body text — snap to
           Noctalia's on_surface, so ordinary prose matches the desktop
           exactly instead of landing a couple of levels off. */
        if (saturation < 0.12 && light < 0.25) return withAlpha(theme.text, color.a);

        const amount = Math.min(1, light / 0.5);
        const rgb = hslToRgb(hue, Math.min(1, saturation * 0.85), 0.95 - amount * 0.4);

        return { r: rgb.r, g: rgb.g, b: rgb.b, a: color.a };
    }

    /* Borders, icons, SVG fills and CSS variables: we cannot tell whether the
       colour sits on a background or a foreground, so invert whichever way
       it leans. That preserves the contrast relationship the author chose. */
    function darkGraphic(color, theme) {
        return darkForeground(color, theme) || darkBackground(color, theme);
    }

    /* Rewrites every colour inside a compound value — gradients, shadows,
       shorthand properties. Returns null when nothing changed so callers can
       leave the declaration completely untouched. */
    function mapTokens(value, theme, mapper) {
        if (!value || value === 'none') return null;

        let changed = false;
        const out = value.replace(TOKEN_RE, (match, token) => {
            if (!token) return match; // a url(...) segment

            const color = parseAny(token);
            if (!color || color.a < 0.02) return match;

            const mapped = mapper(color, theme);
            if (!mapped) return match;

            changed = true;
            return format(mapped);
        });

        return changed ? out : null;
    }

    LD.parse = parse;
    LD.parseAny = parseAny;
    LD.normalize = normalize;
    LD.format = format;
    LD.toHex = toHex;
    LD.withAlpha = withAlpha;
    LD.invert = invert;
    LD.luminance = luminance;
    LD.rgbToHsl = rgbToHsl;
    LD.hslToRgb = hslToRgb;
    LD.darkBackground = darkBackground;
    LD.darkForeground = darkForeground;
    LD.darkGraphic = darkGraphic;
    LD.mapTokens = mapTokens;

    /* The extension does not follow the desktop's pywal palette. Noctalia is
       still consulted for the dark/light decision, but pages (and this UI) are
       painted with these built-in neutral colours instead of whatever colours
       the current wallpaper produced — so darkening a light page always lands
       on the same neutral dark, and the result does not shift every time the
       wallpaper changes.

       Only `dark` is ever applied to pages: on a light desktop the engines are
       not run at all. The `light` entry exists so the popup and options pages
       have a matching palette to paint themselves with. */
    LD.THEMES = {
        dark: {
            background: { r: 0x21, g: 0x24, b: 0x25 },
            text: { r: 0xc7, g: 0xc8, b: 0xc8 },
            surface: { r: 0x30, g: 0x33, b: 0x34 },
            accent: { r: 0xbe, g: 0xc0, b: 0xb2 },
        },
        light: {
            background: { r: 0xff, g: 0xff, b: 0xff },
            text: { r: 0x1f, g: 0x23, b: 0x28 },
            surface: { r: 0xf2, g: 0xf3, b: 0xf5 },
            accent: { r: 0x3a, g: 0x5a, b: 0x8a },
        },
    };

    /* Build the theme object the engines and UI expect, for a given mode. */
    LD.themeForMode = function (mode) {
        const resolved = mode === 'light' ? 'light' : 'dark';
        const palette = LD.THEMES[resolved];

        return {
            mode: resolved,
            background: palette.background,
            text: palette.text,
            surface: palette.surface,
            accent: palette.accent,
        };
    };

    /* Used until the Noctalia mode has been read, and whenever Noctalia is not
       running at all. */
    LD.FALLBACK_THEME = LD.themeForMode('dark');
})(globalThis.LD || (globalThis.LD = {}));
