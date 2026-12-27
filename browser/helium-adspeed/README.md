# λAdSpeed

A Helium / Chromium extension that makes video and audio ads **race past** and
**stay silent**, then puts your own playback settings back when the ad is over.

- Every ad that plays through a `<video>` / `<audio>` element is pushed to a
  high playback rate (up to 16×) so a 30 s spot is gone in a couple of seconds.
- Ads are muted for their whole duration — your volume, your mute state and
  your chosen playback speed come back untouched afterwards.
- “Skip ad” buttons are clicked as soon as they appear (optional).
- The toolbar icon shows a red **AD** badge while something is being raced, and
  the popup has a per-site off switch for anything it gets wrong.

## Install

1. Open Helium (or Chromium/Chrome) and go to `helium://extensions` /
   `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder:
   `…/dotfiles/browser/helium-adspeed`

## Usage

Click the λAdSpeed toolbar icon:

| Setting | Default | What it does |
| ------- | ------- | ------------ |
| On/off switch | on | Master switch, everywhere |
| Ad speed | 16× | How fast ads go: 2× / 4× / 8× / 16× (Chrome's maximum playback rate) or **Instant** (16× *and* jump to the end) |
| Mute ads | on | Silence the ad for its duration |
| Click “Skip ad” buttons | on | Press skip/close buttons inside ad players |
| Log detection to console | off | Print what was seen (and why) to the page console |
| Disable on *site* | off | Turn the extension off for one hostname only |

The status line at the bottom says whether an ad is being raced right now, and
**why it was flagged** — e.g. `Ad racing past at 16×, muted — ad container
div.ad-player`. If a site's ad slips past it, that line (or the console log)
tells you what the extension saw.

### Faster than 16× — the “Instant” mode

Chrome clamps `HTMLMediaElement.playbackRate` to **16×**; no extension can set
it higher. To go faster, **Instant** additionally moves the playhead: every
tick while an ad is on screen it parks the ad at its last frame
(`currentTime = duration − 0.1`) and lets the player fire its own `ended`
event. Ads with no known duration (live/streamed creatives) get nudged forward
instead. Measured on a 30 s unskippable YouTube-style ad:

| Mode | Ad gone after |
| ---- | -------------- |
| 16× | ~1.9 s |
| **Instant** | **~0.3 s** |

Instant is the same thing ad-skip extensions call “skip the ad instantly”. If a
player refuses seeks, it silently falls back to 16×.

## How it works

A content script runs in every frame of every page. It watches the page for
media elements that are playing an advertisement, and for those elements only:

```
ad detected
  ├─ save the user's own rate / muted state (tracked continuously)
  ├─ el.playbackRate = 16   ← re-applied on ratechange and every 60 ms
  ├─ el.muted = true        ← re-applied on volumechange and every 60 ms
  └─ click the player's skip button, if any
ad over
  └─ restore the saved rate and muted state
```

Polling is 60 ms while an ad is on screen and 350 ms when idle, plus a
`MutationObserver` so an ad is caught the moment the player announces it.

### Ad detection

| Site | Signal |
| ---- | ------ |
| **YouTube** | In-stream ads only: `#movie_player.ad-showing` / `.ad-interrupting` **plus** an in-stream ad UI element (`.ytp-ad-player-overlay`, `.ytp-ad-skip-button…`). A `.ytp-ad-skip-button` is clicked as soon as it appears, and the whole ad pod (Ad 1 of 2, 2 of 2…) is raced one ad at a time. Banner/overlay ads (`ad-showing` with no in-stream UI) are ignored on purpose — the video you actually want to watch keeps playing under those, and it must not be sped up or muted. |
| **Spotify (web)** | `[data-testid="context-item-info-ad-title"]` / `-subtitle` / `ad-link` / `advertisement-text` / `ad-badge`, the now-playing widget's `aria-label`, or the page title. |
| **Custom players** (NOVA, most “watch” sites) | Any `<video>`/`<audio>` inside a container whose id/class has a whole-word `ad`/`ads`/`advert`/`preroll`/`commercial`/`sponsored`/`vast`/`vpaid`/`ima` token — e.g. NOVA's `<div class="promo-ad"><video class="promo-ad-media">`, or `<div class="ad-player"><video class="player-video">` — **or** inside a player that shows a “skip” button, even when nothing is named “ad”. |
| **Off-the-shelf players** | Google IMA (`.ima-ad-container`), video.js contrib-ads (`.vjs-ad-playing`, `.vjs-ad-container`), JW Player (`.jw-flag-ads`), Plyr. Streams whose URL path looks like an ad (`/ads/…`, `preroll.mp4`) count too. |
| **Ad-server frames** | Any frame served from an ad host (`doubleclick`, `googlesyndication`, `imasdk`, `adnxs`, `criteo`, `taboola`, `magsrv`, `youradexchange`, `monetag`, `popads`, …) is treated as all-ad. |

Two deliberate safety nets against speeding up the thing you actually wanted to
watch: look-alike names (`no-ads`, `ad-free`, `adblock`) never match, and the
generic rules never apply to YouTube's own player.

Skip buttons are only ever pressed when the element is a **button whose class
contains “skip”** (or whose label is exactly a skip control, like “Skip ad →”)
inside the ad container or a couple of levels above it. Ad badges, click-through
overlays, advertiser links and the player's own mute button are never clicked.

### What this does to a real ad break

Take NOVA's `SponsorAdPlayer` break — a 7–40 s promo video in
`<div class="promo-ad"><video class="promo-ad-media">` with a
`promo-ad-skip` button that only appears once `max(video.currentTime,
wall-clock seconds) >= skipAfter`:

- at 16× the video reaches `skipAfter` in a fraction of a second, so the skip
  button appears almost immediately — and gets clicked;
- if the promo is shorter than `skipAfter` there is no skip button at all, and
  the video simply plays out in ~0.5 s instead of ~8 s.

Measured on a faithful reproduction of that markup: an 8 s promo ends **0.7 s**
after the break starts; a 40 s promo ends after **~1.1 s** (via the skip
button), or **~0.6 s** with Instant. An image-only promo
(`<img class="promo-ad-media">`, driven by a wall-clock timer) has no media
element and cannot be sped up.

## Limitations

- **Popunder / new-tab ads** (PopAds, Monetag, ExoClick…) are not media in the
  page you are watching, so there is nothing to speed up or mute. Use a
  blocklist for those — Helium already ships uBlock Origin.
- **Spotify:** muting is reliable; the speed-up depends on Spotify's player
  accepting a `playbackRate` change on its audio element. If it fights back,
  you still get a silent ad instead of a fast one.
- **Sites that draw ads into their own canvas/EME pipeline** (no real media
  element) can't be sped up at all.
- If a site's ad markup has no recognisable signal, use the popup's
  **Disable on this site** switch rather than leaving it to guess — and turn on
  **Log detection to console** first to see what was found.
- Restoring *unmutes* you if the ad started while you were unmuted. If you mute
  the tab yourself *during* an ad, the ad ending will unmute you — the state is
  sampled continuously up to the moment the ad starts.
- Detection depends on site markup, which changes; selectors are kept together
  at the top of `content.js` so they are easy to update.

## Files

| File | Purpose |
| ---- | ------- |
| `manifest.json` | MV3 manifest (`storage`, `activeTab`; content script on `<all_urls>`, all frames) |
| `content.js` | Ad detection, speed-up, mute, restore, skip clicking |
| `background.js` | Per-tab **AD** badge and the state the popup reads |
| `popup.html/.css/.js` | Settings UI |
| `icons/` | λ icon (16/48/128) |
