/* ============================================================================
 *  P5R — Persona 5 Royal · theme.js
 *
 *  Design rules
 *   - Progressive enhancement: with this file disabled the theme still works
 *     (titles are styled by CSS; the library is clickable natively).
 *   - One MutationObserver per concern, scoped to the smallest stable host,
 *     coalesced into a single timer / rAF. Nothing observes <body>.
 *   - Idempotent: every injected node is tied to a live target by id, and a
 *     janitor pass removes anything whose target is gone. Re-running scan()
 *     any number of times never produces duplicates.
 *   - Leak-free: every listener / observer / timer is registered for teardown.
 *     Re-loading the script (Spicetify reload) destroys the previous instance.
 *   - No layout reads (offsetWidth, getBoundingClientRect) anywhere.
 * ========================================================================== */
(function P5R_BOOT() {
  'use strict';

  const CONFIG = {
    ransomTitles: true,     // "ransom note" page / section titles
    ransomMaxLength: 60,    // longer titles keep their normal CSS look
    menuTag: true,          // "MeNu: XXXX / The Phantoms" label
    libraryHelper: true,    // click fallback + active-playlist marker
    scanDelayMs: 50,        // title scan throttle
  };

  const KEY = '__P5R__';
  let tries = 0;
  (function waitForSpicetify() {
    if (window.Spicetify && Spicetify.Platform && Spicetify.Platform.History && document.body) {
      return start();
    }
    if (++tries > 200) return; // ~60 s, then stop polling for good
    setTimeout(waitForSpicetify, 300);
  })();

  function start() {
    // A previous instance (extension reload / hot apply) is torn down first.
    if (window[KEY] && typeof window[KEY].destroy === 'function') {
      try { window[KEY].destroy(); } catch (_) { /* stale instance, ignore */ }
    }

    const History = Spicetify.Platform.History;
    const cleanups = [];
    const addCleanup = (fn) => { cleanups.push(fn); };
    const listen = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      addCleanup(() => target.removeEventListener(type, fn, opts));
    };
    const onNavigate = (fn) => {
      // history v4 passes (location, action); v5 passes ({ location, action })
      const un = History.listen((a) => fn((a && a.location) || a));
      addCleanup(typeof un === 'function' ? un : () => {});
    };
    const asEl = (n) => (n ? (n.nodeType === 1 ? n : n.parentElement) : null);

    if (CONFIG.ransomTitles) addCleanup(initRansom());
    if (CONFIG.menuTag) addCleanup(initMenuTag());
    if (CONFIG.libraryHelper) addCleanup(initLibrary());

    listen(window, 'pagehide', destroy, { once: true });

    function destroy() {
      while (cleanups.length) {
        try { cleanups.pop()(); } catch (_) { /* keep tearing down */ }
      }
      if (window[KEY] && window[KEY].destroy === destroy) delete window[KEY];
    }
    window[KEY] = { destroy, config: CONFIG };

    /* ------------------------------------------------------------------ *
     *  1. Ransom-note titles
     *     <h1>  (kept, visually hidden, still read by screen readers)
     *     <span class="p5-ransom" aria-hidden> per-letter paper tiles </span>
     *  Invariant: a .p5-ransom exists  <=>  it directly follows a live,
     *  marked target whose data-p5r-id equals its data-p5r-for.
     * ------------------------------------------------------------------ */
    function initRansom() {
      const NESTED = 'h1, h2[class*="title-small"], .main-entityHeader-title';
      const TARGETS = '.main-view-container :is(' + NESTED + ')';
      const SKIP = '.p5-ransom, [data-encore-id="visuallyHidden"], .main-entityHeader-topbarTitle, .main-topBar-container';
      const MAIN = '.main-view-container';
      const FONTS = 4, TILES = ['white', 'black', 'red', 'black', 'white'], VARIANTS = 8;

      let uid = 0, timer = 0, mo = null, observed = null, attachTries = 0, attachTimer = 0;

      // deterministic pseudo-random: same title => same collage on every render
      const rnd = (seed) => {
        const x = Math.sin(seed * 9301 + 49297) * 233280;
        return x - Math.floor(x);
      };

      function build(text, id, kind) {
        const box = document.createElement('span');
        box.className = 'p5-ransom';
        box.dataset.p5rFor = id;
        box.dataset.src = text;
        box.dataset.kind = kind;
        box.setAttribute('aria-hidden', 'true');
        box.dataset.len = text.length > 32 ? 'long' : (text.length > 16 ? 'mid' : 'short');
        const frag = document.createDocumentFragment();
        let i = 0;
        for (const word of text.split(' ')) {          // words are flex items, letters stay inside them
          if (!word) continue;
          const w = document.createElement('span');
          w.className = 'p5-w';
          for (const ch of word) {
            const s = document.createElement('span');
            const seed = ch.codePointAt(0) + i * 7;
            s.textContent = ch;
            s.className = 'p5-ch p5-t-' + TILES[Math.floor(rnd(seed) * TILES.length)] +
              ' p5-f' + Math.floor(rnd(seed + 1) * FONTS) +
              ' p5-v' + Math.floor(rnd(seed + 2) * VARIANTS);
            w.appendChild(s);
            i++;
          }
          frag.appendChild(w);
          i++;                                          // keep the collage identical to the old per-character seeding
        }
        box.appendChild(frag);
        return box;
      }

      const kindOf = (h) =>
        h.closest('.main-entityHeader-title') ? 'hero' : (h.tagName === 'H1' ? 'page' : 'section');

      function release(h) {
        const next = h.nextElementSibling;
        if (next && next.classList.contains('p5-ransom') && next.dataset.p5rFor === h.dataset.p5rId) next.remove();
        h.classList.remove('p5-has-ransom');
        delete h.dataset.p5rProcessed;
        delete h.dataset.p5rSrc;
        delete h.dataset.p5rId;
      }

      function scan() {
        const live = new Set();

        for (const h of document.querySelectorAll(TARGETS)) {
          if (h.closest(SKIP)) continue;
          // only the innermost title (avoids a ransom for wrapper + child)
          if (h.querySelector(NESTED)) continue;

          const text = (h.textContent || '').trim().replace(/\s+/g, ' ');
          if (!text || text.length > CONFIG.ransomMaxLength) { release(h); continue; }

          live.add(h);
          if (!h.dataset.p5rId) h.dataset.p5rId = String(++uid);
          const id = h.dataset.p5rId;

          const next = h.nextElementSibling;
          const mine = next && next.classList.contains('p5-ransom') && next.dataset.p5rFor === id;
          if (mine && next.dataset.src === text) {           // fast path: nothing to do
            if (h.dataset.p5rProcessed !== 'true') { h.classList.add('p5-has-ransom'); h.dataset.p5rProcessed = 'true'; }
            continue;
          }
          if (next && next.classList.contains('p5-ransom')) next.remove(); // stale or foreign

          h.after(build(text, id, kindOf(h)));
          h.classList.add('p5-has-ransom');
          h.dataset.p5rProcessed = 'true';
          h.dataset.p5rSrc = text;
        }

        // janitor: any ransom without a live, matching, directly-preceding target
        for (const r of document.querySelectorAll('.p5-ransom')) {
          const prev = r.previousElementSibling;
          if (!prev || !live.has(prev) || prev.dataset.p5rId !== r.dataset.p5rFor) r.remove();
        }
      }

      const schedule = () => {
        if (timer) return;                       // throttle: first mutation wins, burst is coalesced
        timer = setTimeout(() => { timer = 0; scan(); }, CONFIG.scanDelayMs);
      };

      function isTitleNode(n) {
        return n.nodeType === 1 && !n.classList.contains('p5-ransom') &&
          (n.matches(NESTED) || !!n.querySelector(NESTED));
      }
      function relevant(m) {
        const t = asEl(m.target);
        if (!t || t.closest('.p5-ransom')) return false;      // our own changes
        if (t.closest(NESTED)) return true;                    // text inside a title changed
        for (const n of m.addedNodes) if (isTitleNode(n)) return true;
        for (const n of m.removedNodes) if (isTitleNode(n)) return true;
        return false;
      }

      function attach() {
        attachTimer = 0;
        const host = document.querySelector(MAIN);
        if (!host) {
          if (++attachTries < 50) attachTimer = setTimeout(attach, 400);
          return;
        }
        attachTries = 0;
        if (host === observed) return;
        if (mo) mo.disconnect();
        observed = host;
        mo = new MutationObserver((list) => {
          for (const m of list) if (relevant(m)) { schedule(); return; }
        });
        mo.observe(host, { childList: true, subtree: true, characterData: true });
        scan();
      }

      attach();
      onNavigate(() => { attach(); schedule(); });   // host can be swapped; titles change per route

      return function dispose() {
        if (mo) mo.disconnect();
        clearTimeout(timer); clearTimeout(attachTimer);
        document.querySelectorAll('.p5-ransom').forEach((n) => n.remove());
        document.querySelectorAll('[data-p5r-id]').forEach(release);
      };
    }

    /* ------------------------------------------------------------------ *
     *  2. "MeNu: XXXX / The Phantoms" tag
     *     Pop animation restarts by swapping between two identical
     *     keyframes (data-pop a/b) instead of forcing a reflow.
     * ------------------------------------------------------------------ */
    function initMenuTag() {
      const NAMES = {
        '': 'HoMe', search: 'SeaRcH', collection: 'LiBrary', playlist: 'PlayLiSt', album: 'AlBuM',
        artist: 'ArTiSt', show: 'PodCast', section: 'ShelF', queue: 'QuEuE', lyrics: 'LyRiCs',
        genre: 'GenRe', user: 'UsEr', episode: 'EpiSodE',
      };
      document.querySelectorAll('.p5-menu-tag').forEach((n) => n.remove()); // stale from older builds

      const tag = document.createElement('div');
      tag.className = 'p5-menu-tag';
      tag.setAttribute('aria-hidden', 'true');
      tag.innerHTML = '<span class="p5-menu-sub">The Phantoms</span><span class="p5-menu-main"></span>';
      document.body.appendChild(tag);
      const main = tag.querySelector('.p5-menu-main');

      let last = null;
      function set(loc) {
        const seg = ((loc && loc.pathname) || '/').split('/')[1] || '';
        const label = NAMES[seg] || (seg ? seg.charAt(0).toUpperCase() + seg.slice(1) : 'HoMe');
        if (label === last) return;
        last = label;
        main.textContent = 'MeNu: ' + label;
        tag.dataset.pop = tag.dataset.pop === 'a' ? 'b' : 'a';
      }
      set(History.location);
      onNavigate(set);

      return function dispose() { tag.remove(); };
    }

    /* ------------------------------------------------------------------ *
     *  3. Library: click fallback + active-playlist marker
     *     Styling lives in CSS. The click handler is a safety net that
     *     runs in the BUBBLE phase, after Spotify's own handlers, and is a
     *     no-op whenever the click hit a real control or already navigated.
     * ------------------------------------------------------------------ */
    function initLibrary() {
      const ROW = '.main-yourLibraryX-listItem, [data-testid="rootlist-item"]';
      const CONTROL = 'button, a, input, [role="button"], [role="menuitem"]';
      const NAV = '.Root__nav-bar';

      function uriToPath(uri) {
        const p = uri.split(':');
        if (p[1] === 'user' && p[3] === 'playlist' && p[4]) return '/playlist/' + p[4];
        if (p.includes('collection')) {
          return p.includes('your-episodes') ? '/collection/your-episodes' : '/collection/tracks';
        }
        return ['playlist', 'album', 'artist', 'show'].includes(p[1]) && p[2] ? '/' + p[1] + '/' + p[2] : null;
      }

      function rowPath(row) {
        const a = row.querySelector('a[href^="/"]');
        if (a) return a.getAttribute('href');
        const el = row.querySelector('[aria-labelledby*="spotify:"], [id*="spotify:"]');
        if (!el) return null;
        const m = (el.getAttribute('aria-labelledby') || el.id || '').match(/spotify:[^\s]+/);
        return m ? uriToPath(m[0]) : null;
      }

      function onClick(e) {
        if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        const t = asEl(e.target);
        const row = t && t.closest(ROW);
        if (!row) return;
        const ctl = t.closest(CONTROL);
        if (ctl && row.contains(ctl)) return;                    // a real control handled it natively

        const path = rowPath(row);
        if (path) {                                               // deterministic: navigate, never "click whatever"
          const here = History.location && History.location.pathname;
          if (here !== path) History.push(path);
          return;
        }
        // folders / unknown URIs: only the row's own title button, never a play button
        const open = row.querySelector('[role="button"][aria-labelledby]');
        if (open) open.click();
      }
      listen(document, 'click', onClick);

      function markActive() {
        const here = History.location && History.location.pathname;
        for (const row of document.querySelectorAll(ROW)) {
          const on = String(rowPath(row) === here);
          if (row.dataset.p5rActive !== on) row.dataset.p5rActive = on;
        }
      }

      let frame = 0, mo = null, tries = 0, retry = 0;
      const scheduleActive = () => {
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; markActive(); });
      };
      (function attachNav() {
        retry = 0;
        const nav = document.querySelector(NAV);
        if (!nav) { if (++tries < 50) retry = setTimeout(attachNav, 400); return; }
        // the list is virtualised (rows are recycled), so watch only the sidebar
        mo = new MutationObserver(scheduleActive);
        mo.observe(nav, { childList: true, subtree: true, attributes: true,
          attributeFilter: ['aria-labelledby', 'aria-rowindex'] });
        scheduleActive();
      })();
      onNavigate(scheduleActive);

      return function dispose() {
        if (mo) mo.disconnect();
        clearTimeout(retry);
        if (frame) cancelAnimationFrame(frame);
        document.querySelectorAll('[data-p5r-active]').forEach((r) => { delete r.dataset.p5rActive; });
      };
    }
  }
})();
