# Dark

Dark Reader-style dark mode for Helium (and any Chromium browser), with the
light/dark decision made by **Noctalia** instead of by the browser.

When Noctalia is in dark mode, pages are darkened. When it is in light mode,
the extension stays completely out of the way — no stylesheet, no DOM
touching, nothing. Flip the desktop theme and every open tab follows within a
couple of seconds, without a reload.

It is written from scratch, not a repackaged Dark Reader, and is built around
one rule: **do as little work as possible, and only on the elements that
actually need it.**

---

## How the Noctalia link works

An extension cannot run shell commands, so the theme is published as a small
key/value file instead:

```
~/.local/state/noctalia/browser-theme.conf      ← written by the hook script
        ↓ symlinked into this directory
dotfiles/browser/helium-darkreader/noctalia-theme.conf
        ↓ web_accessible_resources
chrome-extension://…/noctalia-theme.conf        ← fetched by the extension
```

The extension reads **only the `mode` line** from it. Noctalia still decides
whether pages are darkened, but the palette in the file is ignored: pages are
painted with the extension's own neutral dark surface (`color.js`), so a
darkened page looks the same whatever wallpaper produced the current theme.
(Other extensions — helium-search, helium-vim, helium-deny — do read the
palette, which is why the hook script still writes it.)

`~/.config/scripts/system/noctalia-browser-theme` writes that file. It takes
the resolved mode from `noctalia msg theme-mode-get` and the palette from the
active palette file's `dark` or `light` section (`~/.config/noctalia/palettes/…`
for a custom palette, `~/.local/state/noctalia/community-palettes/…` for a
community one). It is wired into three hooks in
`~/.config/noctalia/config.toml`:

| Hook | Why |
| --- | --- |
| `theme_mode_changed` | light/dark flip |
| `colors_changed` | wallpaper palette resolved, so the colour-using extensions repaint |
| `started` | the file always exists, even before the first flip |

The palette is read from the palette file rather than from `kitty/themes/bar.conf`
for a reason worth knowing about. `bar.conf` *is* the rendered truth, but it is
re-written a moment **after** `theme_mode_changed` fires — and that hook can
fire more than once per toggle, with the last firing still landing before the
template is rewritten. Reading `bar.conf` there catches the previous mode's
palette, and the file ends up saying `mode dark` next to a light surface.

That matters because the file's mode has to agree with its palette for the
extensions that *do* use the colours: they darken onto `background` and lighten
text onto the same value, so a dark mode paired with a light surface would paint
light text on a near-white page. The palette file is keyed by mode and written
before the templates run, so it has no such race. `bar.conf` is kept as the
fallback for palette sources with no readable file (builtin, wallpaper), and is
given a short grace period to catch up before being trusted. Whatever the
source, the last step re-derives the mode from the surface colour, so a mode
that disagrees with its own palette cannot be written at all.

The top frame polls the file every 2s (a local file read, essentially free) and
publishes the result to `chrome.storage.local`; every other frame — including
cross-origin iframes — just listens for the storage change. So a page with
twenty frames still costs one read per poll.

---

## The three engines

Pick one globally, or per site, in the popup or the options page.

### Dynamic — the default

Walks the DOM and, for each element, asks what colour it *actually resolved
to*, then tags it:

```html
<div data-ld="bg fg" style="--ld-bg: rgb(33,36,37); --ld-fg: rgb(199,200,200)">
```

and one shared stylesheet turns those variables back into real properties.
Only elements whose colours change are tagged, so most of a modern page keeps
its own cascade untouched. Five things make it cheap:

* **Batched reads and writes.** Every element in a batch is read before
  anything is written, so a page costs one style recalculation per batch
  instead of one per element.
* **Inheritance is not recomputed.** A child that resolved to the same colour
  as its parent's *effective* colour — the override when there is one — is
  already covered by the parent and is skipped entirely. Comparing against the
  effective colour rather than the raw one is what makes that safe: a child
  that merely declares the same value as its parent is not inheriting anything
  and still has to be processed.
* **The override is stripped before each read.** This is what makes it
  self-correcting: a site that changes a colour later is *seen* changing it,
  instead of us reading back our own value and deciding nothing happened. It is
  also why an element that already resolves to a dark colour is never tagged —
  which is how a natively dark site is left alone.
* **Work is scoped to the surface.** Text is only lightened, and graphics only
  inverted, on a surface the engine actually darkened. On a page that was
  already dark nothing is touched at all.
* **Idle scheduling.** Work runs in ~5 ms chunks inside `requestIdleCallback`,
  debounced 60 ms behind DOM mutations.

Its blind spot is anything the DOM walker cannot see: `:hover`, `:focus`,
`::before`, `::selection`.

### Static

Rewrites the page's own stylesheets into a dark stylesheet, adopted *after*
them. Because the rewritten rules keep the original selectors and carry no
`!important`, the cascade behaves exactly as the author intended — a more
specific page rule still wins, and so does a page rule that is already
`!important`. Nothing here can fight the page.

What it buys is fidelity for everything dynamic mode misses: `:hover`,
`:focus`, pseudo-elements, `@media` blocks. Cross-origin stylesheets cannot be
read from the page, so they are fetched through the service worker and
rewritten the same way.

Its limits: it only sees stylesheets, so inline `style` attributes are
untouched, and it has to parse every rule on the page.

### Filter

One `invert(1) hue-rotate(180deg)` on `<html>`, then the same filter again on
every media element so photographs and video come back the right way up. The
background is pre-inverted, so the page lands on the extension's neutral dark
surface rather than on black.

Effectively free — no DOM walking, no style recalculation — and the crudest
result: brand colours shift, and background images set from a class rather than
an inline style get inverted with everything else.

---

## Measured cost

On a deliberately heavy test page — 12,000 elements, mixed backgrounds, borders,
gradients and SVG:

| | Dynamic | Static |
| --- | --- | --- |
| Light page | 81 ms of CPU, worst batch 4.2 ms, ~12,000 elements tagged | full stylesheet parse |
| Already-dark page | 60 ms of CPU, **0 elements tagged** | — |

The dynamic engine's work is spread across idle callbacks, so no single task
comes close to the 50 ms long-task threshold — the page never janks. The
adjustment sliders are a `filter` on `<html>` and are omitted entirely at their
defaults, because even a no-op filter would promote the whole page onto its own
compositing layer.

## Known limitations

* **A colour declared inline with `!important` wins.** `style="color:#000
  !important"` outranks any stylesheet, including ours, so that text stays dark
  on a dark surface. Dark Reader has the same limitation. Ordinary inline
  styles are fine — ours is `!important`, theirs is not.
* **`prefers-color-scheme` can only be steered for JavaScript.** The
  extension patches `matchMedia` in the page's own world, so a site that picks
  its theme in JS follows Noctalia. A site that picks its theme purely from a
  CSS `@media (prefers-color-scheme: dark)` block cannot be steered from an
  extension at all — it follows the browser's own preference. If that leaves it
  light, the engine darkens it the ordinary way.
* **The extension only ever darkens.** A page that is already dark is left
  alone; on a light desktop nothing is lightened either. That is intentional —
  it is what "do as little as possible" means — but it does mean a site with a
  dark theme stays dark while the rest of the desktop is light.
* **Mid-tone surfaces are left where the author put them.** A colour is only
  moved when it is clearly on one side or the other, so a `#777` background
  stays `#777` and its black text stays black — which is 6.8:1, perfectly
  readable. Lightening that text instead would have put it at 2.7:1. Text is
  only lightened on a surface the engine actually darkened, and graphics are
  only inverted on one too; on an already-dark page, inverting would ring every
  divider and icon in white.
* **Static mode ignores inline styles** (that is dynamic mode's job).
* **Closed shadow roots** (`attachShadow({mode: 'closed'})`) cannot be reached.

---

## Installing

1. Make sure the hook script is in place and executable:

   ```
   ls -l ~/.config/scripts/system/noctalia-browser-theme
   ```

   and that the symlink resolves:

   ```
   cat ~/Linux_Config/dotfiles/browser/helium-darkreader/noctalia-theme.conf
   ```

   If it does not exist yet, run the script once — it writes the file and the
   symlink then points at something real:

   ```
   ~/.config/scripts/system/noctalia-browser-theme
   ```

2. In Helium, open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked**, and select:

   ```
   ~/Linux_Config/dotfiles/browser/helium-darkreader
   ```

3. If you still have the store Dark Reader installed, switch it off — two
   extensions fighting over the same pages will look worse than either alone.

---

## Layout

```
manifest.json                  MV3 manifest
noctalia-theme.conf            symlink → ~/.local/state/noctalia/browser-theme.conf
src/
  color.js                     colour parsing, RGB/HSL, the three mappings
  settings.js                  defaults, per-site override resolution
  noctalia.js                  parses the theme file
  sheet.js                     shared constructable stylesheet + filter helpers
  dynamic.js                   the default engine
  static.js                    stylesheet rewriting engine
  filter.js                    invert-filter engine
  engine.js                    picks one engine and swaps it on mode changes
  content.js                   per-frame decisions, Noctalia polling
  main-world.js                prefers-color-scheme shim, shadow-root announcements
  background.js                theme refresh, cross-origin CSS fetch, context menu
  ui/                          popup + options page
```
