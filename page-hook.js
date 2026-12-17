// Runs in the page's own JS world (MAIN), before Facebook's code.
// Why: when the Facebook tab is in the background, Chrome stops requestAnimationFrame and
// slows the page's timers. Facebook opens/closes its menus and the "Xác nhận" dialog with
// those, so clicks in a hidden tab never finished and unfriending failed.
// While a job runs (content.js sets data-bulk-unfriend-active on <html>), this hook:
//  - reports the page as visible/focused,
//  - runs requestAnimationFrame callbacks and due timers on "ticks" sent by content.js
//    (content.js is woken by the extension's service worker, which is not throttled).
// When no job runs, everything behaves exactly as normal.
(() => {
  if (window.__bulkUnfriendHook) return;
  window.__bulkUnfriendHook = true;

  const html = document.documentElement;
  const hiddenGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
  const stateGetter = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState').get;
  const realHidden = () => hiddenGetter.call(document);
  const active = () => html.hasAttribute('data-bulk-unfriend-active');
  const spoof = () => active() && realHidden();

  // ---- Visibility / focus ----
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => (active() ? false : realHidden()) });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (active() ? 'visible' : stateGetter.call(document)) });
  const nativeHasFocus = Document.prototype.hasFocus;
  document.hasFocus = function () { return active() || nativeHasFocus.call(this); };

  // ---- requestAnimationFrame ----
  const nRaf = window.requestAnimationFrame.bind(window);
  const nCaf = window.cancelAnimationFrame.bind(window);
  const nSetTimeout = window.setTimeout.bind(window);
  const nClearTimeout = window.clearTimeout.bind(window);
  const rafQueue = new Map(); // fake id -> callback
  let rafId = 2e9;
  let rafFallback = 0;

  function flushRaf() {
    if (!rafQueue.size) return;
    const cbs = [...rafQueue.values()];
    rafQueue.clear();
    const t = performance.now();
    for (const cb of cbs) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }); } }
  }
  window.requestAnimationFrame = function (cb) {
    if (!spoof()) return nRaf(cb);
    const id = ++rafId;
    rafQueue.set(id, cb);
    if (!rafFallback) rafFallback = nSetTimeout(() => { rafFallback = 0; flushRaf(); }, 16);
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    if (rafQueue.delete(id)) return;
    nCaf(id);
  };

  // ---- setTimeout: also fire due timers on ticks ----
  const timers = new Map(); // native id -> { due, fn, args }
  window.setTimeout = function (fn, ms, ...args) {
    if (!spoof() || typeof fn !== 'function') return nSetTimeout(fn, ms, ...args);
    let id;
    const run = () => { timers.delete(id); fn.apply(window, args); };
    id = nSetTimeout(run, ms);
    timers.set(id, { due: performance.now() + (+ms || 0), run });
    return id;
  };
  window.clearTimeout = function (id) { timers.delete(id); nClearTimeout(id); };

  function flushTimers() {
    const now = performance.now();
    for (const [id, t] of [...timers]) {
      if (t.due > now || !timers.has(id)) continue;
      nClearTimeout(id);
      try { t.run(); } catch (e) { nSetTimeout(() => { throw e; }); }
    }
  }

  document.addEventListener('__bulkUnfriendTick', () => {
    flushTimers();
    flushRaf();
  });
  // Tab visible again → hand any queued frames back right away.
  document.addEventListener('visibilitychange', () => { if (!realHidden()) flushRaf(); }, true);
})();
