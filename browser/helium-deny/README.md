# λDeny

Two kinds of interruption, answered before you ever see them:

- **Notification prompts** — the browser-level "example.com wants to send you
  notifications" bubble. λDeny pins the setting to *block*, so the prompt is
  never shown and the page is told "denied" by the browser itself.
- **Cookie / consent banners** — the "We value your privacy" bar. λDeny finds
  the refusal button and presses it, or accepts, or just takes the banner off
  the screen, depending on the mode.

It rejects by default. Accepting is one click away if you want it.

## Install

1. Open Helium (or Chromium/Chrome) and go to `helium://extensions` /
   `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder:
   `…/dotfiles/browser/helium-deny`

## Cookie modes

| Mode | What it does |
| ---- | ------------ |
| **Reject** *(default)* | Presses the banner's own refusal — "Reject all", "Only necessary", "Continue without accepting". If a banner offers **no** refusal at all, the accept button is pressed instead, because leaving the choice unmade leaves the site broken. |
| **Accept** | Presses "Accept all". |
| **Hide** | Never presses anything. Just removes the banner from the page and unlocks the scroll. For a site whose consent you do not want to give, but whose banner you also do not want to see. |
| **Off** | Banners are left alone. |

Reject is the default because accepting-all is what makes a banner vanish *and*
what hands the site your tracking consent. Where a banner offers a real
refusal, refusing costs nothing.

## Other settings

| Setting | Default | What it does |
| ------- | ------- | ------------ |
| On/off switch | on | Master switch, everywhere |
| Block notification prompts | on | Pins `contentSettings.notifications` to *block* for every site |
| Unlock the page after a banner | on | Removes the `overflow: hidden` / `no-scroll` lock banners leave behind, so the page scrolls again |
| On *this site* | Default | Default / On / Off for one hostname |
| Log detection to console | off | Print what was found (and what was pressed) to the page console |

## How notifications are denied

Not by faking anything in the page. The service worker sets
`chrome.contentSettings.notifications` to `block` for `<all_urls>`, which is the
same switch `helium://settings/content/notifications` exposes. The browser then
answers for you: `Notification.permission` reads `"denied"` and every
`Notification.requestPermission()` resolves to `"denied"` without a prompt ever
appearing.

That matters because it cannot be worked around from the page's side, and
because turning the switch **off** calls `contentSettings.clear()` — the site
gets its normal ask-once behaviour back. Nothing is left shimmed in the page.

## How banners are found

Two layers, in order.

**Known platforms** — a table of the consent managers that actually run on real
sites, each matched by its own container and button ids, so the right button is
pressed with no guessing:

OneTrust · Cookiebot · Didomi · Quantcast · TrustArc · Complianz · Osano ·
CookieYes · Usercentrics · Google's own consent dialog and Funding Choices ·
Iubenda · Borlabs · Termly · HubSpot · Shopify · Klaro · Sourcepoint · Cookie
Information · Finsweet · Fides

Containers inside an open shadow root (Usercentrics does this) are searched too.

**Generic fallback** — for anything not in the table: a fixed or sticky overlay
that talks about cookies/consent, is high on the stack or covers the viewport,
and **offers an accept or reject button**. If no such button exists it is not a
consent banner and is left completely alone — a newsletter modal that merely
mentions "privacy", or any other popup, is never touched.

## What is never pressed

Only a button whose *text* is an accept or a refusal is ever clicked. The
following are always skipped, however they are labelled or styled:

`Manage` · `Settings` · `Preferences` · `Customize` · `More options` ·
`Learn more` · `Read more` · `Cookie policy` · `Privacy policy` · `Terms` ·
`Show purposes/vendors/partners` · `Subscribe` · `Sign in` · `Close` / `×`

So the extension never opens a second "manage preferences" dialog, never
follows a policy link, and never closes a banner in a way that records nothing —
which is exactly what **Hide** mode is for, and it does that by removing the
element rather than clicking anything.

After a button is pressed, the banner is given a moment to remove itself; if it
is still there 250 ms later λDeny takes it down and releases the page's scroll
lock.

## Limitations

- **A refusal that does not exist cannot be refused.** Some banners ship only
  "Accept" and "Manage". Reject mode presses accept in that case (see above); if
  you would rather give no consent at all, use **Hide** on that site.
- **`Manage`-only flows** are deliberately not followed — refusing there would
  mean clicking through a preferences dialog, which is fragile and easy to get
  wrong.
- **A banner drawn inside a closed shadow root** cannot be reached at all.
- **The notification block is global, not per-site.** `contentSettings` has no
  per-site switch in the popup; use Helium's own
  `helium://settings/content/notifications` if you want one site to be able to
  ask.
- **It is a click, not a policy.** A site that shows a banner and ignores its
  own buttons (rare) will simply keep the banner; Hide mode is the answer there.

## Files

| File | Purpose |
| ---- | ------- |
| `manifest.json` | MV3 manifest (`storage`, `contentSettings`, `activeTab`; content script on `<all_urls>`, all frames) |
| `background.js` | Pins `contentSettings.notifications`, keeps the per-tab badge and the popup's state |
| `content.js` | Banner detection, button choice, hiding, scroll unlock |
| `popup.html/.css/.js` | Settings UI, themed from the Noctalia palette |
| `noctalia-theme.conf` | Symlink → `~/.local/state/noctalia/browser-theme.conf`, read by the popup |
| `icons/` | λ icon (16/48/128) |
