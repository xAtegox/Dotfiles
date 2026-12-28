# Vim

Vim-style keyboard scrolling for Helium (and any Chromium browser).

`j`/`k` move down and up, `h`/`l` move sideways, `d`/`u` move half a page, and
`gg`/`G` jump to the ends. Scrolling is animated, so a tap glides instead of
jumping and a held key accelerates into one smooth motion.

Arrow keys are left exactly as they were. They already scroll, and taking them
over would break every widget that uses them — selects, radio groups, sliders,
video seeking. Only the vim keys belong to the extension.

## Install

1. Open Helium (or Chromium/Chrome) and go to `helium://extensions` /
   `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder:
   `…/dotfiles/browser/helium-vim`

## Keys

| Key | Action |
| --- | ------ |
| `j` | Scroll down one step |
| `k` | Scroll up one step |
| `h` | Scroll left |
| `l` | Scroll right |
| `d` | Half a page down |
| `u` | Half a page up |
| `g` `g` | Jump to the top |
| `G` | Jump to the bottom |

Arrow keys, `PageUp`/`PageDown`, `Home`/`End`, and `Space` are untouched and
behave as the browser made them.

## Usage

Click the Vim toolbar icon:

| Setting | Default | What it does |
| ------- | ------- | ------------ |
| On/off switch | on | Master switch, everywhere |
| Smooth scrolling | on | Animate the scroll instead of jumping. Off makes each key a plain instant `scrollBy` |
| Half-page keys (`d`/`u`) | on | Turn `d`/`u` off on pages that use them for something else |
| Step | 70 px | How far one `j`/`k`/`h`/`l` travels (20–240) |
| Glide | 240 ms | How long the animation takes to settle (80–600). Lower is snappier, higher is a longer float |
| Disable on *site* | off | Turn Vim off for one hostname only, for good |
| Suspend in this tab | — | Turn it off until this tab is reloaded |

**Suspend in this tab** is the quick escape. **Disable on *this site*** is the
permanent one.

## Sites that want the keys themselves

`j`, `k` and `l` are YouTube's own seek and play/pause keys, and a few other
players bind them too. Vim takes the key at the capture phase, so on those
sites it wins and the player's shortcut stops working.

That is what the two switches above are for: open the popup on YouTube and hit
**Disable on *youtube.com***, and the native shortcuts come back on every
YouTube page from then on. Nothing is special-cased in the code — the same
switch works on any site that binds these keys.

The extension never acts while you are typing: `INPUT`, `TEXTAREA`, `SELECT`,
anything `contenteditable`, and any `role="textbox"`/`"searchbox"`/`"combobox"`
are left alone, so `j` in a search box types a `j`. Keys pressed with
`Ctrl`/`Alt`/`Cmd` held are ignored too, so browser and site shortcuts still
work.

## How it works

One content script in the top frame only — a keypress inside an iframe belongs
to that iframe, and scrolling the parent from there would be a surprise.

```
keydown (capture)
  ├─ ignore if: not active here · already defaultPrevented · Ctrl/Alt/Cmd held
  │             · IME composing · focus is in a text field
  ├─ map the key to a delta
  ├─ push the delta onto a scroll target
  └─ rAF: ease the page toward the target, time-corrected
```

The target, not the position, is what accumulates: holding `j` keeps pushing
the target further out, so the page glides after it instead of restarting a
fresh animation on every key repeat. Three details are what make it feel right:

* **Every frame is written with `behavior: "instant"`.** On a page that sets
  `scroll-behavior: smooth` in CSS, a plain `scrollTop = y` write starts the
  browser's *own* animation — one per frame, all fighting each other. The
  explicit behavior overrides the CSS, so each frame lands exactly where it is
  put.
* **The easing is time-corrected** (`1 - e^(-dt/τ)`, not a fixed fraction per
  frame), so the feel is identical on a 60 Hz and a 144 Hz display. The Glide
  setting is the time to ~95 % of the way, i.e. three time constants.
* **The DOM is re-read every frame** rather than tracked in JS, so the browser
  clamping us at the end of the page — or anything else that scrolls — cannot
  desync the animation.

A held key also moves at 0.6× the raw repeat rate, because the OS repeat rate
alone would cross a whole page in about a second.

Any manual scroll — wheel, touch, dragging the scrollbar — cancels the
animation, as does pressing one of the browser's own scroll keys
(`↑` `↓` `PageUp` `PageDown` `Home` `End` `Space`), so the extension never
fights your hand or the browser.

`gg` is a two-key sequence: the first `g` starts a 600 ms window and is *not*
claimed, so a page that uses `g` alone still gets it; the second `g` within the
window jumps to the top.

## Files

| File | Purpose |
| ---- | ------- |
| `manifest.json` | MV3 manifest (`storage`, `activeTab`; content script on `<all_urls>`, top frame only) |
| `content.js` | Key handling, the scroll animator, per-site decisions, the popup's channel |
| `popup.html/.css/.js` | Settings UI, themed from the Noctalia palette |
| `noctalia-theme.conf` | Symlink → `~/.local/state/noctalia/browser-theme.conf`, read by the popup |
| `icons/` | down-chevron icon (16/48/128) |
