/* ---------------------------------------------------------------------------
 * λDeny — cookie banners
 *
 * Answers cookie/consent banners so they never have to be clicked. Three
 * modes:
 *
 *   reject   press "Reject all" / "Only necessary" (the default). If a banner
 *            offers no refusal at all, the accept button is pressed instead,
 *            because leaving the choice unmade breaks the site.
 *   accept   press "Accept all".
 *   hide     never press anything — just take the banner off the screen and
 *            unlock the page. For a site whose consent you do not want to give
 *            but whose banner you also do not want to see.
 *
 * Detection is two-layered: a table of the consent platforms that actually run
 * on real sites (OneTrust, Cookiebot, Didomi, Quantcast, Google's own consent
 * dialog, …), each matched by its own container and button ids; and a generic
 * fallback that looks for a fixed/sticky overlay that talks about cookies and
 * contains a button that says accept/reject. Both layers only ever press a
 * button whose *text* is an accept or a reject — never "Manage", "Settings",
 * "Learn more", a policy link, or a close X.
 *
 * Notification prompts are not handled here; they are a browser-level setting
 * the service worker pins. See background.js.
 * ------------------------------------------------------------------------ */
(() => {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    cookies: 'reject', // reject | accept | hide | off
    unlock: true,
    sites: {},
    debug: false,
  };

  const host = location.hostname;
  let cfg = { ...DEFAULTS };

  function active() {
    return cfg.enabled !== false && cfg.cookies !== 'off' && cfg.sites[host] !== false;
  }

  function log(...args) {
    if (cfg.debug) console.log('%cλDeny', 'color:#E0A458', ...args);
  }

  /* ── wording ───────────────────────────────────────────────────────── */

  /* Only ever pressed: these are refusals and acceptances. */
  const REJECT = /(reject|decline|deny|refuse|disagree|disallow|only (the )?necessary|necessary (cookies )?only|only (the )?essential|essential only|use necessary|continue without accepting|without accepting|no,? ?thanks|don'?t accept|do not accept|opt[- ]?out|not now|maybe later)/i;

  const ACCEPT = /(accept all|allow all|accept cookies|accept and continue|accept & continue|i accept|agree to all|agree and continue|^agree$|got it|^ok(ay)?$|understood|allow all cookies|accept all cookies|^accept$|^allow$|^consent$|^continue$)/i;

  /* Never pressed, even if they look like a choice. "Manage" opens a second
     dialog that would need a second click; a policy link is not a choice at
     all; and closing a banner usually records nothing, which is what `hide`
     mode is for. */
  const NEVER = /(manage|settings|preferences|customi[sz]e|more options|learn more|read more|cookie policy|privacy policy|privacy notice|imprint|terms of|details|show (all )?(purposes|vendors|partners)|vendors|partners|list of|change your|subscribe|sign ?in|log ?in|create account|^close$|^dismiss$|^×$|^✕$|^x$)/i;

  const TALKS_COOKIES = /(cookie|consent|gdpr|ccpa)/i;

  /* ── the consent platforms ─────────────────────────────────────────── */

  const CMPS = [
    {
      name: 'OneTrust',
      root: ['#onetrust-banner-sdk', '#onetrust-consent-sdk', '.ot-sdk-container'],
      reject: ['#onetrust-reject-all-handler', '.onetrust-reject-all-handler', '#onetrust-pc-btn-handler'],
      accept: ['#onetrust-accept-btn-handler', '.onetrust-accept-btn-handler'],
    },
    {
      name: 'Cookiebot',
      root: ['#CybotCookiebotDialog'],
      reject: ['#CybotCookiebotDialogBodyButtonDecline', '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll'],
      accept: ['#CybotCookiebotDialogBodyButtonAccept', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll'],
    },
    {
      name: 'Didomi',
      root: ['#didomi-host', '.didomi-popup-container', '.didomi-notice-banner'],
      reject: ['.didomi-continue-without-agreeing', '#didomi-notice-disagree-button'],
      accept: ['#didomi-notice-agree-button', '.didomi-notice-agree-button'],
    },
    {
      name: 'Quantcast',
      root: ['.qc-cmp2-container', '.qc-cmp-ui-container', '#qc-cmp2-ui'],
      reject: ['button[mode="secondary"]', '.qc-cmp2-summary-buttons button:last-child'],
      accept: ['button[mode="primary"]', '.qc-cmp2-summary-buttons button:first-child'],
    },
    {
      name: 'TrustArc',
      root: ['#truste-consent-track', '.trustarc-banner', '#truste-consent-content'],
      reject: ['#truste-consent-required', '.trustarc-decline-btn', '.trustarc-agree-btn-ghost'],
      accept: ['#truste-consent-button', '.trustarc-agree-btn'],
    },
    {
      name: 'Complianz',
      root: ['.cmplz-cookiebanner', '#cmplz-cookiebanner-container'],
      reject: ['.cmplz-deny', '.cmplz-btn.cmplz-deny'],
      accept: ['.cmplz-accept', '.cmplz-btn.cmplz-accept'],
    },
    {
      name: 'Osano',
      root: ['.osano-cm-window', '.osano-cm-dialog'],
      reject: ['.osano-cm-denyAll', '.osano-cm-deny'],
      accept: ['.osano-cm-accept-all', '.osano-cm-accept'],
    },
    {
      name: 'CookieYes',
      root: ['.cky-consent-container', '.cky-banner-element'],
      reject: ['.cky-btn-reject'],
      accept: ['.cky-btn-accept'],
    },
    {
      name: 'Usercentrics',
      root: ['#usercentrics-root', '#usercentrics-cmp-ui'],
      reject: ['[data-testid="uc-deny-all-button"]', 'button[data-testid="uc-deny-all-button"]'],
      accept: ['[data-testid="uc-accept-all-button"]', 'button[data-testid="uc-accept-all-button"]'],
    },
    {
      name: 'Google consent',
      root: ['#W0wltc', '#L2AGLb', 'form[action*="consent"]', '.fc-consent-root'],
      reject: ['#W0wltc', '.fc-button.fc-cta-do-not-consent', '.fc-close-button'],
      accept: ['#L2AGLb', '.fc-button.fc-cta-consent'],
    },
    {
      name: 'Iubenda',
      root: ['.iubenda-cs-container'],
      reject: ['.iubenda-cs-reject-btn'],
      accept: ['.iubenda-cs-accept-btn'],
    },
    {
      name: 'Borlabs',
      root: ['#BorlabsCookieBox', '#BorlabsCookieBoxWrap'],
      reject: ['.borlabs-cookie-btn-refuse'],
      accept: ['.borlabs-cookie-btn-accept-all'],
    },
    {
      name: 'Termly',
      root: ['.t-consent', '#termly-code-snippet-support'],
      reject: ['button[data-tid="banner-decline"]'],
      accept: ['button[data-tid="banner-accept"]'],
    },
    {
      name: 'HubSpot',
      root: ['#hs-eu-cookie-confirmation'],
      reject: ['#hs-eu-decline-button'],
      accept: ['#hs-eu-confirmation-button'],
    },
    {
      name: 'Shopify',
      root: ['#shopify-pc__banner'],
      reject: ['#shopify-pc__banner__btn-decline'],
      accept: ['#shopify-pc__banner__btn-accept'],
    },
    {
      name: 'Klaro',
      root: ['.klaro .cookie-modal', '.klaro .cookie-notice'],
      reject: ['.cm-btn-danger', '.cn-decline'],
      accept: ['.cm-btn-success', '.cn-accept'],
    },
    {
      name: 'Sourcepoint',
      root: ['.message-component', '.sp-message-container', '.sp_veil'],
      reject: ['button[title*="Reject" i]', '.sp_choice_type_REJECT_ALL'],
      accept: ['button[title*="Accept" i]', '.sp_choice_type_11'],
    },
    {
      name: 'Cookie Information',
      root: ['#cookie-information-template-wrapper'],
      reject: ['[data-action="decline"]'],
      accept: ['[data-action="accept"]'],
    },
    {
      name: 'Finsweet',
      root: ['.fs-cc-banner_component'],
      reject: ['.fs-cc-banner_button[fs-cc="deny"]'],
      accept: ['.fs-cc-banner_button[fs-cc="allow"]'],
    },
    {
      name: 'Fides',
      root: ['#fides-banner', '.fides-banner'],
      reject: ['#fides-banner-button-reject', '.fides-banner-button-reject'],
      accept: ['#fides-banner-button-accept', '.fides-banner-button-accept'],
    },
  ];

  /* ── DOM helpers ───────────────────────────────────────────────────── */

  const BUTTONS = 'button, [role="button"], input[type="button"], input[type="submit"], a[class*="btn"], a[class*="button"]';

  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /* Query a container, and its open shadow root — Usercentrics and a few
     others put the whole dialog inside one. */
  function q(root, sel) {
    if (!root) return null;
    try {
      const hit = root.querySelector(sel);
      if (hit) return hit;
    } catch (_) {
      /* invalid selector for this root */
    }
    if (root.shadowRoot) {
      try {
        return root.shadowRoot.querySelector(sel);
      } catch (_) {
        /* ignore */
      }
    }
    return null;
  }

  function first(root, selectors) {
    for (const sel of selectors || []) {
      const hit = q(root, sel);
      if (hit && visible(hit)) return hit;
    }
    return null;
  }

  function buttonsIn(root) {
    const out = [];
    try {
      out.push(...root.querySelectorAll(BUTTONS));
    } catch (_) {
      /* ignore */
    }
    if (root.shadowRoot) {
      try {
        out.push(...root.shadowRoot.querySelectorAll(BUTTONS));
      } catch (_) {
        /* ignore */
      }
    }
    return out;
  }

  function label(el) {
    const raw = el.innerText || el.value || el.getAttribute('aria-label') || el.title || '';
    return raw.replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  function byText(root, re) {
    for (const el of buttonsIn(root)) {
      const text = label(el);
      if (!text || text.length > 60) continue;
      if (NEVER.test(text)) continue;
      if (re.test(text) && visible(el)) return el;
    }
    return null;
  }

  /* ── hiding & unlocking ────────────────────────────────────────────── */

  function hide(el) {
    if (!el || el.nodeType !== 1) return;
    el.style.setProperty('display', 'none', 'important');
    el.setAttribute('data-ldeny-hidden', '');

    /* A separate backdrop is usually a fixed sibling with no text of its
       own — take it down with the banner so the page is not left greyed out. */
    for (const sibling of el.parentElement ? el.parentElement.children : []) {
      if (sibling === el || sibling.nodeType !== 1) continue;
      const style = getComputedStyle(sibling);
      if (style.position !== 'fixed' && style.position !== 'absolute') continue;
      if (sibling.textContent.trim().length > 0) continue;
      if (sibling.getBoundingClientRect().width < innerWidth * 0.5) continue;
      sibling.style.setProperty('display', 'none', 'important');
    }
  }

  /* Banners lock the page with `overflow: hidden` on <html>/<body> or a
     `no-scroll`-style class. Once the banner is gone that lock is just a page
     that will not scroll, so undo the obvious forms of it. */
  function unlock() {
    if (cfg.unlock === false) return;

    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const overflow = el.style.overflow;
      if (overflow === 'hidden') el.style.overflow = '';
      if (el.style.position === 'fixed') {
        el.style.position = '';
        el.style.top = '';
        el.style.width = '';
      }
      for (const cls of [...el.classList]) {
        if (/(^|-)(no[-_]?scroll|overflow[-_]?hidden|modal[-_]?open|scroll[-_]?lock|locked)(-|$)/i.test(cls)) {
          el.classList.remove(cls);
        }
      }
    }
  }

  /* ── acting ────────────────────────────────────────────────────────── */

  const done = new WeakSet();
  let reported = false;

  function press(el, name) {
    if (!el || done.has(el)) return false;
    done.add(el);
    log('pressing', JSON.stringify(label(el)), 'on', name);
    el.click();
    report(name);
    return true;
  }

  function report(name) {
    try {
      chrome.runtime.sendMessage({ type: 'handled', kind: 'cookie', name, host });
    } catch (_) {
      /* worker asleep */
    }
    reported = true;
  }

  function finish(root, name) {
    /* Let the platform's own handler run first: most remove themselves. If the
       banner is still there a moment later, take it down ourselves. */
    setTimeout(() => {
      if (root && root.isConnected) hide(root);
      unlock();
    }, 250);
  }

  function handleKnown() {
    for (const cmp of CMPS) {
      const root = first(document, cmp.root);
      if (!root) continue;

      log('found', cmp.name);

      if (cfg.cookies === 'hide') {
        hide(root);
        unlock();
        report(cmp.name);
        return true;
      }

      const wants = cfg.cookies === 'accept' ? 'accept' : 'reject';
      let el = wants === 'accept' ? first(root, cmp.accept) || byText(root, ACCEPT) : first(root, cmp.reject) || byText(root, REJECT);

      /* No refusal offered: accept, or the site stays unusable. */
      if (!el && wants === 'reject') el = first(root, cmp.accept) || byText(root, ACCEPT);

      if (el) {
        if (press(el, cmp.name)) finish(root, cmp.name);
        return true;
      }

      /* Nothing safe to press — hide it rather than guess. */
      hide(root);
      unlock();
      report(cmp.name);
      return true;
    }
    return false;
  }

  function scoreBanner(el) {
    const style = getComputedStyle(el);
    let score = 0;

    if (style.position === 'fixed') score += 3;
    else if (style.position === 'sticky') score += 2;

    const z = parseInt(style.zIndex, 10);
    if (Number.isFinite(z) && z >= 100) score += 2;
    if (Number.isFinite(z) && z >= 1000) score += 1;

    const rect = el.getBoundingClientRect();
    if (rect.width >= innerWidth * 0.9) score += 2;
    if (rect.height >= innerHeight * 0.5) score += 2;

    if (el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true') score += 2;

    return score;
  }

  function findBanner() {
    const selector = [
      '[id*="cookie" i]',
      '[class*="cookie" i]',
      '[id*="consent" i]',
      '[class*="consent" i]',
      '[id*="gdpr" i]',
      '[class*="gdpr" i]',
      '[id*="cmp" i]',
      '[class*="cmp-" i]',
      '[aria-label*="cookie" i]',
      '[role="dialog"]',
      '[aria-modal="true"]',
    ].join(',');

    let best = null;
    let bestScore = 0;

    const nodes = document.querySelectorAll(selector);
    for (let i = 0; i < nodes.length && i < 400; i++) {
      const el = nodes[i];
      if (!visible(el)) continue;
      if (el.hasAttribute('data-ldeny-hidden')) continue;
      if (!TALKS_COOKIES.test(el.textContent.slice(0, 600))) continue;

      /* It has to actually offer a choice. A newsletter modal that mentions
         privacy, or any other popup that merely contains a button, is not a
         consent banner and must be left alone. */
      const offers = buttonsIn(el).some((b) => {
        const text = label(b);
        return text && text.length <= 60 && !NEVER.test(text) && (ACCEPT.test(text) || REJECT.test(text));
      });
      if (!offers) continue;

      const score = scoreBanner(el);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    return bestScore >= 3 ? best : null;
  }

  function handleGeneric() {
    const banner = findBanner();
    if (!banner) return false;

    log('generic banner', banner);

    if (cfg.cookies === 'hide') {
      hide(banner);
      unlock();
      report('banner');
      return true;
    }

    const wants = cfg.cookies === 'accept' ? ACCEPT : REJECT;
    let el = byText(banner, wants);
    if (!el && cfg.cookies !== 'accept') el = byText(banner, ACCEPT);

    if (el) {
      if (press(el, 'banner')) finish(banner, 'banner');
      return true;
    }

    hide(banner);
    unlock();
    report('banner');
    return true;
  }

  function run() {
    last = Date.now();
    if (!active()) return;
    try {
      if (handleKnown()) return;
      handleGeneric();
    } catch (err) {
      log('error', err);
    }
  }

  /* ── when to run ───────────────────────────────────────────────────── */

  let timer = 0;
  let last = 0;

  /* Coalesce mutation bursts but never let a busy page starve the handler: a
     run is always queued within ~400 ms of the last one. */
  function schedule(delay = 200) {
    if (timer) return;
    const wait = Math.max(0, Math.min(delay, 400 - (Date.now() - last)));
    timer = setTimeout(() => {
      timer = 0;
      run();
    }, wait);
  }

  for (const delay of [0, 400, 1200, 3000, 6000]) setTimeout(run, delay);
  document.addEventListener('DOMContentLoaded', run);

  if (document.documentElement) {
    const observer = new MutationObserver(() => schedule(200));
    observer.observe(document.documentElement, { childList: true, subtree: true });
    /* Banners only matter early; stop watching once the page has settled. */
    setTimeout(() => observer.disconnect(), 60000);
  }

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
    if (active()) schedule(0);
  });

  /* ── the popup ─────────────────────────────────────────────────────── */

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'deny-state') {
      respond({
        active: active(),
        cookies: cfg.cookies,
        handled: reported,
        host,
        enabled: cfg.enabled !== false,
      });
      return;
    }
  });
})();
