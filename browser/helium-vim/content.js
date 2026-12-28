/* ---------------------------------------------------------------------------
 * λVim — vim-style keyboard scrolling
 *
 *   j / k     scroll down / up
 *   h / l     scroll left / right
 *   d / u     half a page down / up
 *   g g       jump to the top
 *   G         jump to the bottom
 *
 * Arrow keys are deliberately left alone: the browser already scrolls with
 * them, and taking them over would break every widget that uses them (selects,
 * radio groups, sliders, video seeking). Only the vim keys are ours.
 *
 * Two escapes from a page that wants j/k for itself (YouTube's seek keys are
 * the obvious one): the popup's per-site switch, and "Suspend in this tab".
 *
 * Runs in the top frame only — a keypress inside an iframe belongs to the
 * iframe, and scrolling the parent from there would be a surprise.
 * ------------------------------------------------------------------------ */
(() => {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    smooth: true,
    step: 70,
    glide: 240, // ms to get ~95 % of the way there
    halfKeys: true,
    sites: {},
  };

  const host = location.hostname;
  let cfg = { ...DEFAULTS };
  let suspended = false; // this tab only, until it is reloaded
  let pendingG = 0;

  /* ── allowed here? ─────────────────────────────────────────────────── */

  function active() {
    return cfg.enabled !== false && !suspended && cfg.sites[host] !== false;
  }

  /* ── typing? ───────────────────────────────────────────────────────── */

  function typing(el) {
    if (!el || el.nodeType !== 1) return false;

    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;

    const role = el.getAttribute('role');
    return role === 'textbox' || role === 'searchbox' || role === 'combobox';
  }

  /* ── the scroll animator ───────────────────────────────────────────── */

  const scroller = () => document.scrollingElement || document.documentElement;

  let raf = 0;
  let running = false;
  let lastFrame = 0;
  let tgtX = 0;
  let tgtY = 0;

  /* The glide setting is "milliseconds to roughly 95 % of the way", which is
     three time constants of an exponential approach. */
  function tau() {
    const g = Number(cfg.glide);
    const ms = Number.isFinite(g) ? Math.max(60, Math.min(600, g)) : DEFAULTS.glide;
    return ms / 3;
  }

  function maxScroll() {
    const s = scroller();
    return {
      x: Math.max(0, s.scrollWidth - s.clientWidth),
      y: Math.max(0, s.scrollHeight - s.clientHeight),
    };
  }

  /* `behavior: "instant"` is doing real work here. On a page that sets
     `scroll-behavior: smooth` in CSS, a plain `scrollTop = y` write starts its
     *own* animation, and one of those per frame is exactly what "the scrolling
     isn't smooth" looks like. The explicit behavior overrides the CSS and
     makes every frame land where we put it. */
  function write(x, y) {
    scroller().scrollTo({ left: x, top: y, behavior: 'instant' });
  }

  function frame(now) {
    const s = scroller();

    /* Clamp a long gap (tab was in the background) so the page does not lurch. */
    const dt = Math.min(50, Math.max(0, now - lastFrame));
    lastFrame = now;

    /* The DOM is the truth: this absorbs the browser clamping us at the end of
       the page, and anything else that moved the scroll position. */
    const curX = s.scrollLeft;
    const curY = s.scrollTop;

    /* Time-corrected, so the feel is identical on 60 Hz and 144 Hz. */
    const k = 1 - Math.exp(-dt / tau());
    const nx = curX + (tgtX - curX) * k;
    const ny = curY + (tgtY - curY) * k;

    write(nx, ny);

    if (Math.abs(tgtX - nx) < 0.4 && Math.abs(tgtY - ny) < 0.4) {
      write(tgtX, tgtY);
      raf = 0;
      running = false;
      return;
    }

    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    running = false;
  }

  /* `by` and `to` only ever move the *target*. The animator chases it, so a
     held key keeps pushing the target further out and the page glides after it
     instead of restarting an animation per keypress. */
  function by(dx, dy) {
    const s = scroller();

    if (cfg.smooth === false) {
      s.scrollTo({ left: s.scrollLeft + dx, top: s.scrollTop + dy, behavior: 'instant' });
      return;
    }

    const max = maxScroll();

    if (!running) {
      tgtX = s.scrollLeft;
      tgtY = s.scrollTop;
      running = true;
      lastFrame = performance.now();
    }

    tgtX = Math.min(max.x, Math.max(0, tgtX + dx));
    tgtY = Math.min(max.y, Math.max(0, tgtY + dy));

    if (!raf) raf = requestAnimationFrame(frame);
  }

  function to(top) {
    const s = scroller();

    if (cfg.smooth === false) {
      s.scrollTo({ top, behavior: 'instant' });
      return;
    }

    const max = maxScroll();

    if (!running) {
      tgtX = s.scrollLeft;
      tgtY = s.scrollTop;
      running = true;
      lastFrame = performance.now();
    }

    tgtY = Math.min(max.y, Math.max(0, top));

    if (!raf) raf = requestAnimationFrame(frame);
  }

  /* A manual scroll — wheel, touch, dragging the bar — wins over ours. */
  for (const ev of ['wheel', 'touchstart', 'mousedown']) {
    addEventListener(ev, stop, { passive: true, capture: true });
  }

  /* The browser's own scroll keys cancel ours too, so pressing PageDown in the
     middle of a glide does not end up in a tug of war. */
  const NATIVE_KEYS = new Set([
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar',
  ]);

  addEventListener('keydown', (e) => {
    if (NATIVE_KEYS.has(e.key)) stop();
  }, true);

  /* ── keys ──────────────────────────────────────────────────────────── */

  function stepSize() {
    const n = Number(cfg.step);
    return Math.max(10, Math.min(400, Number.isFinite(n) ? n : DEFAULTS.step));
  }

  function onKey(e) {
    if (!active()) return;
    if (e.defaultPrevented) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (typing(e.target) || typing(document.activeElement)) return;

    const step = stepSize();
    const key = e.key;

    /* A held key should keep moving, but at a calmer pace than the raw repeat
       rate would give — otherwise a second of held `j` crosses the page. */
    const held = e.repeat ? 0.6 : 1;

    if (key === 'j') by(0, step * held);
    else if (key === 'k') by(0, -step * held);
    else if (key === 'h') by(-step * held, 0);
    else if (key === 'l') by(step * held, 0);
    else if (key === 'd' && cfg.halfKeys !== false) {
      if (e.repeat) return;
      by(0, innerHeight * 0.5);
    } else if (key === 'u' && cfg.halfKeys !== false) {
      if (e.repeat) return;
      by(0, -innerHeight * 0.5);
    } else if (key === 'G') {
      if (e.repeat) return;
      to(scroller().scrollHeight);
    } else if (key === 'g') {
      if (e.repeat) return;
      const now = Date.now();
      if (now - pendingG < 600) {
        pendingG = 0;
        to(0);
      } else {
        /* Wait for the second g before claiming the key. */
        pendingG = now;
        return;
      }
    } else return;

    e.preventDefault();
  }

  addEventListener('keydown', onKey, true);

  /* ── settings ──────────────────────────────────────────────────────── */

  function merge(patch) {
    Object.assign(cfg, patch);
    if (!cfg.sites) cfg.sites = {};
  }

  chrome.storage.sync
    .get(DEFAULTS)
    .then(merge)
    .catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const patch = {};
    for (const key of Object.keys(changes)) patch[key] = changes[key].newValue;
    merge(patch);
  });

  /* ── the popup ─────────────────────────────────────────────────────── */

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'vim-state') {
      respond({ active: active(), suspended, host, enabled: cfg.enabled !== false });
      return;
    }

    if (msg.type === 'vim-suspend') {
      suspended = !!msg.value;
      if (suspended) stop();
      respond({ active: active(), suspended, host, enabled: cfg.enabled !== false });
      return;
    }
  });
})();
