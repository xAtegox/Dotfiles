/* ---------------------------------------------------------------------------
 * λAdSpeed — content script
 *
 * Watches every <video>/<audio> element on the page. When one of them is
 * playing an advertisement it is (a) pushed to a high playback rate so it
 * races past and (b) muted, then the user's own speed / mute state is put back
 * when the ad is over.
 *
 * Ad detection is per-site where the site gives us something reliable
 * (YouTube, Spotify) and heuristic elsewhere (ad containers, Google IMA,
 * video.js, JW Player, Plyr, players that show a "skip" button, ad-server
 * frames and ad-looking stream URLs).
 * ------------------------------------------------------------------------ */
(() => {
  "use strict";

  if (window.__lambdaAdSpeedLoaded) return;
  window.__lambdaAdSpeedLoaded = true;

  /* ---------------------------------------------------------------- config */

  const DEFAULTS = {
    enabled: true,
    rate: 16,
    mute: true,
    skip: true,
    jump: false,
    timers: true,
    dismiss: true,
    sites: {},
    debug: false,
  };
  let cfg = { ...DEFAULTS };

  const FAST_MS = 60; // poll rate while an ad is being sped up
  const SLOW_MS = 350; // poll rate while idle
  const CLICK_COOLDOWN_MS = 700; // don't hammer the same skip button

  /* ------------------------------------------------------------ host info */

  const HOST = location.hostname;

  const IS_YOUTUBE = /(^|\.)youtube(-nocookie)?\.com$/.test(HOST);
  const IS_SPOTIFY = /(^|\.)spotify\.com$/.test(HOST);

  /* A frame served by an ad server is nothing but ad. */
  const AD_HOST_RE =
    /(doubleclick|googlesyndication|googleadservices|adservice|2mdn|imasdk|adsystem|adnxs|pubmatic|rubiconproject|criteo|taboola|outbrain|smartadserver|teads|spotx|freewheel|innovid|springserve|yieldmo|sharethrough|3lift|casalemedia|openx|districtm|adform|flashtalking|aniview|primis|connatix|unrulymedia|vungle|smaato|mopub|adcolony|chartboost|supersonicads|loopme|adpushup|mediavine|venatus|snigel|nitropay|playwire|magsrv|exoclick|youradexchange|monetag|popads|propellerads|adsterra|onclck|profitableratecpm|highperformanceformat|hilltopads|clickadu|adcash)/i;

  const AD_FRAME = AD_HOST_RE.test(HOST);

  /* --------------------------------------------------- per-site selectors */

  /* YouTube in-stream ad UI. Banner/overlay ads ("ad-showing" without any of
   * these) are deliberately ignored: the content video keeps playing during
   * those, so speeding it up would speed up the video you came to watch. */
  const YT_AD_UI = [
    ".ytp-ad-player-overlay",
    ".ytp-ad-player-overlay-layout",
    ".ytp-ad-player-inline-ad",
    ".ytp-ad-preview-container",
    ".ytp-ad-duration-remaining",
    ".ytp-ad-text",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad-button",
  ].join(",");

  const YT_SKIP_BUTTON = [
    ".ytp-ad-skip-button-modern",
    ".ytp-ad-skip-button",
    ".ytp-skip-ad-button",
  ].join(",");

  const SPOTIFY_AD_MARKER = [
    '[data-testid="context-item-info-ad-title"]',
    '[data-testid="context-item-info-ad-subtitle"]',
    '[data-testid="ad-link"]',
    '[data-testid="advertisement-text"]',
    '[data-testid="ad-badge"]',
  ].join(",");

  const SPOTIFY_AD_RE =
    /advertisement|sponsored|anuncio|publicit|werbung|reclame|pubblicit|広告|광고|广告|廣告|赞助|贊助/i;

  /* NOVA (novahd.cc) pauses a midroll on an "AD-FREE NOVA" offer whose
   * countdown is wall-clock driven. Its action row holds the subscribe link
   * (an <a>) and one tonal <button> — "Keep watching with ads" — which resumes
   * the film immediately. Matching the button, never the link, means the
   * subscribe control can never be pressed by mistake. */
  const OFFER_DECLINE = ".promo-break .promo-break-actions button.nv-btn--tonal";

  /* --------------------------------------------------- generic heuristics */

  /* Tokens that mean "ad" when they appear as a whole word in an id/class. */
  const AD_TOKEN_RE =
    /(^|[^a-z0-9])(ad|ads|adv|advert|adverts|advertise|advertising|advertisement|adslot|preroll|commercial|sponsored|sponsor|ima|vast|vpaid|doubleclick|googlesyndication|googleads)([^a-z0-9]|$)/i;

  /* …but "no-ads", "ad-free", "adblock" and friends mean the opposite. */
  const AD_NEGATIVE_RE =
    /(no|non|without|free|block|blocker|blocked|skip|skipped)[-_]?(ads?|advert\w*)|(ads?|advert\w*)[-_]?(free|less|block\w*|remov\w*)/gi;

  const AD_SRC_RE =
    /(^|[/_.-])(ads?|adv|advert\w*|preroll|pre-roll|vast|vpaid|ima|adbreak|ad-break|commercial)([/_.-]|$)/i;

  /* A button whose class says "skip" (ad-skip-btn, vjs-ad-skip-button, …). */
  const SKIP_RE = /(^|[^a-z])skip([^a-z]|$)/i;

  /* …or whose *label* is a skip control. Kept narrow so "Skip to content",
   * "Skip navigation" and friends can never match. */
  const SKIP_LABEL_RE =
    /^\s*skip(\s*(ad|ads|this ad|the ad|an[uú]ncio|publicit[eé]|werbung|広告|광고|广告|廣告|reclame|pubblicit[aà]))?\s*[→»>]?\s*$/i;

  const MAX_DEPTH = 8;

  /* --------------------------------------------------------------- state */

  const tracked = new Set(); // media elements currently being sped up
  const baseline = { rate: 1, muted: false }; // the user's own playback state
  const clickedAt = new WeakMap(); // skip buttons already pressed
  let adActive = false;
  let lastReason = "";
  let timer = null;
  let lastDebug = 0;

  /* ----------------------------------------------------------- utilities */

  function text(el) {
    return (el && typeof el.className === "string" ? el.className : "") + " " + (el && el.id ? el.id : "");
  }

  function tokenHit(s) {
    if (typeof s !== "string" || !s) return false;
    return AD_TOKEN_RE.test(s.replace(AD_NEGATIVE_RE, " "));
  }

  function visible(el) {
    return !!(el && el.getClientRects && el.getClientRects().length);
  }

  function describe(el) {
    if (!el || !el.tagName) return "?";
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (cls ? "." + cls : "");
  }

  function rate() {
    const r = Number(cfg.rate) || 1;
    return Math.min(16, Math.max(1, r));
  }

  function disabledHere() {
    if (!cfg.enabled) return true;
    return cfg.sites && cfg.sites[HOST] === false;
  }

  /* ------------------------------------------------------- ad detection */

  /* Walk up from a media element looking for an "ad"-ish container. */
  function adAncestor(el) {
    let node = el;
    let depth = 0;
    while (node && node !== document.documentElement && depth < MAX_DEPTH) {
      if (tokenHit(text(node))) return node;
      node = node.parentElement;
      depth++;
    }
    return null;
  }

  /* Custom players often show a skip button next to a video whose container
   * has no ad-ish name at all. Nothing else in a player has a "skip" control. */
  function playerAdViaSkip(el) {
    let node = el.parentElement;
    let depth = 0;
    while (node && node !== document.body && node !== document.documentElement && depth < 5) {
      for (const btn of node.querySelectorAll('button, [role="button"]')) {
        if (looksLikeSkip(btn)) return node;
      }
      node = node.parentElement;
      depth++;
    }
    return null;
  }

  function looksLikeAdUrl(url) {
    return !!url && AD_SRC_RE.test(url);
  }

  /* Why a media element counts as an ad — "" means it does not. */
  function adReason(el) {
    if (AD_FRAME) return "ad-server frame";
    const container = adAncestor(el);
    if (container) return "ad container " + describe(container);
    if (looksLikeAdUrl(el.currentSrc || el.src)) return "ad-like stream url";
    const player = playerAdViaSkip(el);
    if (player) return "skip button in " + describe(player);
    return "";
  }

  /* YouTube: is an in-stream ad on screen right now? */
  function youtubeAd(player) {
    if (!player) return false;
    if (player.classList.contains("ad-interrupting")) return true;
    return player.classList.contains("ad-showing") && !!player.querySelector(YT_AD_UI);
  }

  function spotifyAd() {
    if (document.querySelector(SPOTIFY_AD_MARKER)) return true;
    const widget = document.querySelector('[data-testid="now-playing-widget"]');
    if (widget && SPOTIFY_AD_RE.test(widget.getAttribute("aria-label") || "")) return true;
    return SPOTIFY_AD_RE.test(document.title || "");
  }

  /* Returns a Map of media element -> reason it is an advertisement. */
  function collectAds() {
    const ads = new Map();
    const media = document.querySelectorAll("video, audio");
    if (!media.length) return ads;

    if (IS_YOUTUBE) {
      /* Only YouTube's own signals are used here — the generic heuristics
       * would also fire on banner ads (the player carries an "ad-showing"
       * class), and those must not touch the content video. */
      const player = document.querySelector("#movie_player");
      if (youtubeAd(player)) {
        const video = player.querySelector("video.html5-main-video") || player.querySelector("video");
        if (video) ads.set(video, "youtube in-stream ad");
      }
      return ads;
    }

    if (IS_SPOTIFY && spotifyAd()) {
      for (const el of media) ads.set(el, "spotify advertisement");
      return ads;
    }

    for (const el of media) {
      const reason = adReason(el);
      if (reason) ads.set(el, reason);
    }
    return ads;
  }

  /* ------------------------------------------------------ skip buttons */

  function clickOnce(el) {
    const now = Date.now();
    if ((clickedAt.get(el) || 0) > now - CLICK_COOLDOWN_MS) return false;
    clickedAt.set(el, now);
    el.click();
    return true;
  }

  /* Only ever presses a *button* that is labelled "skip" (or starts with it):
   * anything else inside an ad — the badge, the click-through overlay, the
   * advertiser link, the mute button — must never be clicked. */
  function looksLikeSkip(el) {
    if (el.tagName === "A" && el.hasAttribute("href")) return false;
    const cls = String(el.className || "");
    if (SKIP_RE.test(cls)) return true;
    const label = (el.textContent || "").trim();
    return label.length <= 24 && SKIP_LABEL_RE.test(label);
  }

  function clickSkipIn(container) {
    if (!container || !container.querySelectorAll) return false;
    for (const el of container.querySelectorAll('button, [role="button"]')) {
      if (el.disabled || !visible(el)) continue;
      if (!looksLikeSkip(el)) continue;
      if (clickOnce(el)) return true;
    }
    return false;
  }

  /* The skip control is usually a sibling of the media element (NOVA's
   * `.promo-ad` puts it next to `<video class="promo-ad-media">`, YouTube puts
   * it in the player chrome), so look in the ad container and a couple of
   * levels above it — never inside the media element itself. */
  function clickSkipFor(el) {
    let node = adAncestor(el);
    if (node === el) node = el.parentElement;
    for (let level = 0; level < 3 && node && node !== document.body; level++) {
      if (clickSkipIn(node)) return;
      node = node.parentElement;
    }
    /* YouTube's skip button lives in the player chrome, not in an ad box. */
    const player = document.querySelector("#movie_player");
    if (player) {
      const btn = player.querySelector(YT_SKIP_BUTTON);
      if (btn && !btn.disabled && visible(btn)) clickOnce(btn);
    }
  }

  /* ------------------------------------------------- wall-clock ad timers */

  /* Ask the MAIN-world clock.js to run the page's Date.now() at the ad speed.
   * The event is re-sent on every tick (clock.js ignores a value it is already
   * at), so a rate that is set before that script is listening still lands on
   * the next tick instead of being lost. */
  function setClock(mult) {
    try {
      window.dispatchEvent(new CustomEvent("λadspeed:clock", { detail: mult }));
    } catch (_) {
      /* no page world to talk to */
    }
  }

  /* Press "Keep watching with ads" so a midroll's ad-free offer resumes the
   * film at once instead of counting down. The subscribe control is a link, so
   * the tonal button here is unambiguous. */
  function dismissOffer() {
    const el = document.querySelector(OFFER_DECLINE);
    if (!el || el.disabled || !visible(el)) return false;
    return clickOnce(el);
  }

  /* ------------------------------------------------- apply / restore state */

  function onRateChange(event) {
    const el = event.target;
    if (!tracked.has(el)) return;
    if (el.playbackRate !== rate()) {
      try {
        el.playbackRate = rate();
      } catch (_) {
        /* element refuses the rate; nothing to do */
      }
    }
  }

  function onVolumeChange(event) {
    const el = event.target;
    if (!tracked.has(el)) return;
    if (cfg.mute && el.muted !== true) el.muted = true;
  }

  /* 16× is the highest playbackRate Chrome accepts, so "faster than 16×"
   * means moving the playhead instead: park the ad at its last frame and let
   * the player fire its own "ended". Duration is unknown on some streams, in
   * which case nudge the playhead forward instead. */
  function jumpToEnd(el) {
    const duration = el.duration;
    try {
      if (Number.isFinite(duration) && duration > 0) {
        const target = duration - 0.1;
        if (el.currentTime < target) el.currentTime = target;
      } else {
        el.currentTime = (el.currentTime || 0) + 3;
      }
    } catch (_) {
      /* not seekable — the playback rate is all we get */
    }
  }

  function speedUp(el) {
    if (!tracked.has(el)) {
      tracked.add(el);
      el.addEventListener("ratechange", onRateChange, true);
      el.addEventListener("volumechange", onVolumeChange, true);
    }
    if (cfg.mute && el.muted !== true) el.muted = true;
    const want = rate();
    if (el.playbackRate !== want) {
      try {
        el.playbackRate = want;
      } catch (_) {
        /* ignore */
      }
    }
    if (cfg.jump) jumpToEnd(el);
  }

  function restore(el) {
    tracked.delete(el);
    el.removeEventListener("ratechange", onRateChange, true);
    el.removeEventListener("volumechange", onVolumeChange, true);
    try {
      if (el.playbackRate !== baseline.rate) el.playbackRate = baseline.rate;
    } catch (_) {
      /* ignore */
    }
    if (el.muted !== baseline.muted) el.muted = baseline.muted;
  }

  function primaryMedia() {
    let best = null;
    let bestArea = -1;
    for (const el of document.querySelectorAll("video, audio")) {
      if (el.paused) continue;
      const area = el.videoWidth ? el.videoWidth * el.videoHeight : 1;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best;
  }

  /* ------------------------------------------------------------- main loop */

  function report() {
    try {
      chrome.runtime.sendMessage({
        type: "adstate",
        active: adActive,
        host: HOST,
        reason: adActive ? lastReason : "",
      });
    } catch (_) {
      /* extension context gone */
    }
  }

  function debugLog(ads) {
    const now = Date.now();
    if (now - lastDebug < 1500) return;
    lastDebug = now;
    const inventory = [...document.querySelectorAll("video, audio")].map((el) => ({
      element: describe(el),
      ad: ads.get(el) || adReason(el) || "no",
      rate: el.playbackRate,
      muted: el.muted,
      paused: el.paused,
      src: String(el.currentSrc || el.src || "").slice(0, 90),
    }));
    console.debug(
      `[λAdSpeed] ${HOST} — ${ads.size} ad media, baseline ${baseline.rate}×/${baseline.muted ? "muted" : "unmuted"}`,
      inventory,
    );
  }

  function tick() {
    const off = disabledHere();
    const ads = off ? new Map() : collectAds();

    for (const [el, reason] of ads) {
      speedUp(el);
      if (cfg.skip) clickSkipFor(el);
      lastReason = reason;
    }
    for (const el of [...tracked]) if (!ads.has(el)) restore(el);

    if (!ads.size) {
      /* Remember what the user is actually watching at, so the ad's speed
       * and mute state can be undone afterwards. */
      const el = primaryMedia();
      if (el && el.playbackRate > 0) {
        baseline.rate = el.playbackRate;
        baseline.muted = el.muted;
      }
    }

    const active = ads.size > 0;
    if (active !== adActive) {
      adActive = active;
      report();
    }

    /* Wall-clock ad timers (skip waits, break countdowns) run on the page's
     * own Date.now(); clock.js in the MAIN world makes it tick at ad speed
     * while an ad is on screen and hands it back to real time afterwards. */
    setClock(active && !off && cfg.timers ? rate() : 1);
    if (!off && cfg.dismiss) dismissOffer();

    if (cfg.debug) debugLog(ads);

    schedule(ads.size ? FAST_MS : SLOW_MS);
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
  }

  let kickQueued = false;
  function kick() {
    if (kickQueued) return;
    kickQueued = true;
    setTimeout(() => {
      kickQueued = false;
      tick();
    }, 0);
  }

  /* --------------------------------------------------------------- wiring */

  function loadConfig() {
    try {
      chrome.storage.sync.get(DEFAULTS, (stored) => {
        if (chrome.runtime.lastError) return;
        cfg = { ...DEFAULTS, ...stored };
        kick();
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "sync") return;
        for (const key of Object.keys(changes)) cfg[key] = changes[key].newValue;
        if (!cfg.sites) cfg.sites = {};
        kick();
      });
    } catch (_) {
      /* no storage access: run with defaults */
    }
  }

  function observe() {
    const root = document.documentElement;
    if (!root) return;
    /* Class changes are how most players announce "an ad is playing", and the
     * ad container itself appears/disappears as nodes. React to both at once. */
    new MutationObserver(kick).observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "src", "style"],
    });
  }

  function start() {
    loadConfig();
    if (document.documentElement) observe();
    else document.addEventListener("DOMContentLoaded", observe, { once: true });
    tick();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
    /* Still run early: preroll ads often start before DOMContentLoaded. */
    tick();
  } else {
    start();
  }
})();
