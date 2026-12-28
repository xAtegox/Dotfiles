/* ---------------------------------------------------------------------------
 * λAdSpeed — wall-clock accelerator (MAIN world)
 *
 * Plenty of ad breaks are paced by the *wall clock*, not by the ad video: a
 * "Skip in 10 s" wait, a "your film resumes in 20 s" countdown, an
 * image-only promo that just counts up. Those are all measured with
 * `Date.now()`, which no amount of `playbackRate` can touch — the ad races
 * past and the timer still crawls.
 *
 * This script runs in the page's own JavaScript world (see `world: "MAIN"` in
 * the manifest) so it can replace `Date.now()` with one that advances at the
 * ad speed while an ad is on screen. The content script asks for a speed by
 * dispatching a `λadspeed:clock` event; a rate of 1 means real time.
 *
 * The clock is only ever re-anchored forwards, so it never runs backwards —
 * code that measures `Date.now() - start` just sees time move faster.
 * ------------------------------------------------------------------------ */
(() => {
  "use strict";

  if (window.__lambdaAdSpeedClock) return;
  window.__lambdaAdSpeedClock = true;

  const nativeNow = Date.now; // unbound: Date.now ignores `this`
  let anchorReal = nativeNow();
  let anchorVirtual = anchorReal;
  let mult = 1;

  function virtualNow() {
    return anchorVirtual + (nativeNow() - anchorReal) * mult;
  }

  function setMult(next) {
    if (!Number.isFinite(next) || next < 1) next = 1;
    next = Math.min(16, next);
    if (next === mult) return;
    /* Re-anchor before every change so the clock stays continuous. */
    anchorVirtual = virtualNow();
    anchorReal = nativeNow();
    mult = next;
  }

  Date.now = virtualNow;

  window.addEventListener("λadspeed:clock", (event) => {
    setMult(Number(event && event.detail));
  });
})();
