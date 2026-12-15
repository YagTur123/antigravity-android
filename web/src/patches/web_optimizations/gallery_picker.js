/**
 * patches/web_optimizations/gallery_picker.js - Hardened 1:1 Antigravity
 * design-language in-app MediaStore gallery picker (v2.40.4).
 *
 * Features:
 * - Session-scoped keyset pagination + separate albums endpoint
 * - AbortController + generation counter (zero stale album/reopen races)
 * - Map-based O(1) multi-select + accessible <button> tiles + IntersectionObserver
 * - Live canonical theme sync (light | dark | amoled)
 * - Mobile bottom-sheet with swipe-to-dismiss + tablet centered modal
 * - Permission rationale / Open Settings / Android Photo Picker / Files fallback
 * - Full i18n integration via window.__agUiI18n
 */
'use strict';

function installGalleryPicker(global, doc) {
  try {
    if (global.__agGalleryPicker && global.__agGalleryPicker.__installed) return;

    var ALL_ALBUM_KEY = '__all__';
    var state = {
      open: false,
      submitting: false,
      requestId: 0,
      sessionToken: '',
      allowMultiple: true,
      allowVideo: false,
      permState: 'granted',
      albumKey: ALL_ALBUM_KEY,
      nextCursor: null,
      hasMore: false,
      loading: false,
      gen: 0,
      total: 0,
      albums: [],
      selectedOrder: [],
      selectedMap: new Map(),
      tileMap: new Map(),
      abortCtrl: null,
      albumsAbortCtrl: null,
      prevFocusEl: null,
      prevBodyOverflow: '',
      observer: null
    };

    function tr(str) {
      try {
        if (global.__agUiI18n && typeof global.__agUiI18n.translate === 'function') {
          var out = global.__agUiI18n.translate(str);
          if (out) return out;
        }
      } catch (e) {}
      return str;
    }

    function trCount(templateEn, count) {
      var s = tr(templateEn);
      return s.replace('{count}', String(count));
    }

    function resolveCanonicalTheme() {
      try {
        var root = doc.documentElement;
        var body = doc.body;
        var hasClass = function (el, cls) {
          return el && el.classList && el.classList.contains(cls);
        };
        if (hasClass(root, 'amoled') || hasClass(body, 'amoled') || hasClass(body, 'theme-amoled')
            || (root && root.getAttribute('data-theme') === 'amoled')) {
          return 'amoled';
        }
        if (hasClass(body, 'theme-light') || hasClass(root, 'light')) return 'light';
        if (hasClass(body, 'theme-dark') || hasClass(root, 'dark')) {
          var bg = global.getComputedStyle(body || root).backgroundColor || '';
          if (bg === 'rgb(0, 0, 0)') return 'amoled';
          return 'dark';
        }
        if (global.Android && typeof global.Android.getTheme === 'function') {
          var ht = global.Android.getTheme();
          if (ht === 'light') return 'light';
          if (ht === 'amoled') return 'amoled';
          if (ht === 'dark') return 'dark';
        }
        if (global.__AG_RESOLVED_THEME__ === 'light') return 'light';
        if (global.__AG_RESOLVED_THEME__ === 'dark') return 'dark';
      } catch (e) {}
      return 'dark';
    }

    function syncThemeClass() {
      var bd = doc.getElementById('agy-gal-backdrop');
      if (!bd) return;
      var theme = resolveCanonicalTheme();
      bd.classList.remove('light', 'dark', 'amoled');
      bd.classList.add(theme);
    }

    function syncViewportHeight() {
      var bd = doc.getElementById('agy-gal-backdrop');
      if (!bd) return;
      var vh = (global.visualViewport && global.visualViewport.height)
        ? Math.round(global.visualViewport.height)
        : global.innerHeight;
      if (vh > 180) {
        bd.style.setProperty('--agy-gal-vh', vh + 'px');
      }
    }

    function injectStyles() {
      if (doc.getElementById('agy-gallery-style')) return;
      var s = doc.createElement('style');
      s.id = 'agy-gallery-style';
      s.textContent =
        '#agy-gal-backdrop{' +
          '--agy-gal-surface:var(--card,#191919);' +
          '--agy-gal-fg:var(--foreground,#f4f4f5);' +
          '--agy-gal-border:var(--card-border,rgba(255,255,255,0.12));' +
          '--agy-gal-accent:var(--primary,#3b82f6);' +
          '--agy-gal-primary-bg:#f4f4f5;' +
          '--agy-gal-primary-fg:#09090b;' +
          '--agy-gal-scrim:rgba(0,0,0,0.62);' +
          '--agy-gal-vh:100dvh;' +
          'position:fixed;inset:0;z-index:2147483000;display:none;align-items:center;justify-content:center;' +
          'background:var(--agy-gal-scrim);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);' +
          'padding:16px;box-sizing:border-box;touch-action:none;' +
        '}' +
        '#agy-gal-backdrop.open{display:flex;}' +
        '#agy-gal-backdrop.light{' +
          '--agy-gal-surface:var(--card,#ffffff);' +
          '--agy-gal-fg:var(--foreground,#18181b);' +
          '--agy-gal-border:var(--card-border,rgba(0,0,0,0.12));' +
          '--agy-gal-primary-bg:#18181b;' +
          '--agy-gal-primary-fg:#ffffff;' +
          '--agy-gal-scrim:rgba(0,0,0,0.44);' +
        '}' +
        '#agy-gal-backdrop.amoled{' +
          '--agy-gal-surface:#000000;' +
          '--agy-gal-fg:#f4f4f5;' +
          '--agy-gal-border:rgba(255,255,255,0.14);' +
          '--agy-gal-scrim:rgba(0,0,0,0.82);' +
          'backdrop-filter:none;-webkit-backdrop-filter:none;' +
        '}' +
        '#agy-gal-sheet{' +
          'width:100%;max-width:740px;max-height:min(82dvh,calc(var(--agy-gal-vh) - 32px));' +
          'display:flex;flex-direction:column;overflow:hidden;' +
          'border-radius:var(--card-radius,14px);border:1px solid var(--agy-gal-border);' +
          'background:var(--agy-gal-surface);color:var(--agy-gal-fg);' +
          'box-shadow:0 18px 44px -10px rgba(0,0,0,0.62);font-family:inherit;' +
          'will-change:transform;transition:transform 0.18s ease;' +
        '}' +
        '#agy-gal-backdrop.light #agy-gal-sheet{box-shadow:0 14px 36px -10px rgba(10,10,12,0.18);}' +
        '.agy-gal-grab-zone{display:none;padding:10px 0 4px;cursor:grab;touch-action:none;flex-shrink:0;}' +
        '.agy-gal-grab{width:40px;height:4px;border-radius:999px;background:rgba(128,128,128,0.45);margin:0 auto;}' +
        '.agy-gal-hdr{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-bottom:1px solid rgba(128,128,128,0.16);flex-shrink:0;touch-action:none;}' +
        '.agy-gal-title-wrap{display:flex;align-items:center;gap:8px;min-width:0;}' +
        '.agy-gal-title{font-size:15px;font-weight:600;letter-spacing:-0.01em;}' +
        '.agy-gal-count{font-size:11px;font-weight:500;padding:2px 7px;border-radius:999px;background:rgba(128,128,128,0.16);opacity:0.85;}' +
        '.agy-gal-hdr-actions{display:flex;align-items:center;gap:6px;flex-shrink:0;}' +
        '.agy-gal-ghost{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:34px;padding:0 11px;border-radius:8px;border:1px solid rgba(128,128,128,0.26);background:transparent;color:inherit;font-size:12px;font-weight:500;cursor:pointer;}' +
        '.agy-gal-ghost:active{background:rgba(128,128,128,0.18);}' +
        '.agy-gal-close{width:34px;height:34px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid transparent;background:transparent;color:inherit;font-size:20px;line-height:1;cursor:pointer;opacity:0.78;}' +
        '.agy-gal-close:active{background:rgba(128,128,128,0.18);opacity:1;}' +
        '.agy-gal-albums{display:flex;align-items:center;gap:6px;padding:8px 14px;overflow-x:auto;border-bottom:1px solid rgba(128,128,128,0.12);flex-shrink:0;scrollbar-width:none;}' +
        '.agy-gal-albums::-webkit-scrollbar{display:none;}' +
        '.agy-gal-pill{flex-shrink:0;min-height:30px;padding:4px 11px;border-radius:999px;border:1px solid rgba(128,128,128,0.22);background:transparent;color:inherit;font-size:12px;font-weight:500;opacity:0.74;cursor:pointer;white-space:nowrap;}' +
        '.agy-gal-pill.active{background:rgba(128,128,128,0.22);border-color:rgba(128,128,128,0.48);opacity:1;font-weight:600;}' +
        '.agy-gal-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:10px 14px;-webkit-overflow-scrolling:touch;}' +
        '.agy-gal-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;}' +
        '@media (min-width:900px){.agy-gal-grid{grid-template-columns:repeat(6,minmax(0,1fr));}}' +
        '.agy-gal-tile{position:relative;display:block;width:100%;padding:0;margin:0;aspect-ratio:1/1;border-radius:8px;overflow:hidden;background:rgba(128,128,128,0.14);cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent;border:2px solid transparent;box-sizing:border-box;transition:transform .1s ease,border-color .12s ease;}' +
        '.agy-gal-tile:active{transform:scale(0.97);}' +
        '.agy-gal-tile:focus-visible{outline:2px solid var(--agy-gal-accent);outline-offset:1px;}' +
        '.agy-gal-tile.sel{border-color:var(--agy-gal-accent);}' +
        '.agy-gal-tile img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;}' +
        '.agy-gal-tile.err{display:flex;align-items:center;justify-content:center;color:rgba(128,128,128,0.65);}' +
        '.agy-gal-skel{aspect-ratio:1/1;border-radius:8px;background:rgba(128,128,128,0.14);}' +
        '.agy-gal-badge{position:absolute;top:6px;right:6px;min-width:22px;height:22px;padding:0 5px;border-radius:999px;background:rgba(16,16,20,0.68);border:1.5px solid rgba(255,255,255,0.78);color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;box-sizing:border-box;pointer-events:none;}' +
        '.agy-gal-tile.sel .agy-gal-badge{background:var(--agy-gal-accent);border-color:#fff;}' +
        '.agy-gal-dur{position:absolute;bottom:5px;right:6px;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,0.72);color:#fff;font-size:10px;font-weight:600;pointer-events:none;}' +
        '.agy-gal-sentinel{height:24px;width:100%;}' +
        '.agy-gal-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:34px 16px;gap:10px;opacity:0.88;}' +
        '.agy-gal-empty-title{font-size:14px;font-weight:600;}' +
        '.agy-gal-empty-desc{font-size:12px;opacity:0.74;max-width:340px;line-height:1.45;}' +
        '.agy-gal-empty-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;justify-content:center;}' +
        '.agy-gal-ftr{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px calc(10px + env(safe-area-inset-bottom,0px));border-top:1px solid rgba(128,128,128,0.16);flex-shrink:0;}' +
        '.agy-gal-sel-info{font-size:12px;opacity:0.8;}' +
        '.agy-gal-ftr-actions{display:flex;align-items:center;gap:8px;}' +
        '.agy-gal-primary{min-height:36px;padding:0 15px;border-radius:8px;border:none;background:var(--agy-gal-primary-bg);color:var(--agy-gal-primary-fg);font-size:12px;font-weight:600;cursor:pointer;}' +
        '.agy-gal-primary:disabled{opacity:0.38;cursor:default;}' +
        '@media (max-width:640px){' +
          '#agy-gal-backdrop{align-items:flex-end;padding:0;}' +
          '#agy-gal-sheet{max-width:100%;max-height:min(88dvh,calc(var(--agy-gal-vh) - 12px));border-radius:18px 18px 0 0;border-left:none;border-right:none;border-bottom:none;}' +
          '.agy-gal-grab-zone{display:block;}' +
          '.agy-gal-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;}' +
        '}' +
        '@media (min-width:480px) and (max-width:640px){' +
          '.agy-gal-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;}' +
        '}';
      (doc.head || doc.documentElement).appendChild(s);
    }

    function formatDur(ms) {
      var sec = Math.max(0, Math.round((ms || 0) / 1000));
      var h = Math.floor(sec / 3600);
      var m = Math.floor((sec % 3600) / 60);
      var s = sec % 60;
      if (h > 0) {
        return h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
      }
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function bindSwipeToDismiss(sheet, handleEl) {
      var dragging = false;
      var startY = 0;
      var startT = 0;
      var dy = 0;

      handleEl.addEventListener('pointerdown', function (e) {
        if (!state.open || global.innerWidth > 640) return;
        if (e.target && e.target.closest && e.target.closest('button')) return;
        dragging = true;
        startY = e.clientY;
        startT = Date.now();
        dy = 0;
        sheet.style.transition = 'none';
        try { handleEl.setPointerCapture(e.pointerId); } catch (err) {}
      });

      handleEl.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        dy = Math.max(0, e.clientY - startY);
        sheet.style.transform = 'translateY(' + dy + 'px)';
      });

      function finishDrag() {
        if (!dragging) return;
        dragging = false;
        sheet.style.transition = 'transform 0.18s ease';
        var dt = Math.max(1, Date.now() - startT);
        var velocity = dy / dt;
        if (dy > 96 || (dy > 40 && velocity > 0.55)) {
          sheet.style.transform = '';
          cancelAndClose();
        } else {
          sheet.style.transform = '';
        }
      }

      handleEl.addEventListener('pointerup', finishDrag);
      handleEl.addEventListener('pointercancel', finishDrag);
    }

    function ensureDom() {
      injectStyles();
      var backdrop = doc.getElementById('agy-gal-backdrop');
      if (backdrop) return backdrop;

      backdrop = doc.createElement('div');
      backdrop.id = 'agy-gal-backdrop';
      backdrop.innerHTML =
        '<div id="agy-gal-sheet" role="dialog" aria-modal="true" aria-label="Gallery">' +
        '  <div id="agy-gal-grab-zone" class="agy-gal-grab-zone"><div class="agy-gal-grab"></div></div>' +
        '  <div id="agy-gal-hdr" class="agy-gal-hdr">' +
        '    <div class="agy-gal-title-wrap">' +
        '      <span class="material-symbols-outlined" style="font-size:18px;opacity:0.9;">photo_library</span>' +
        '      <span id="agy-gal-title" class="agy-gal-title"></span>' +
        '      <span id="agy-gal-total" class="agy-gal-count">0</span>' +
        '    </div>' +
        '    <div class="agy-gal-hdr-actions">' +
        '      <button type="button" id="agy-gal-files-btn" class="agy-gal-ghost">' +
        '        <span class="material-symbols-outlined" style="font-size:15px;">folder_open</span>' +
        '        <span id="agy-gal-files-label"></span>' +
        '      </button>' +
        '      <button type="button" id="agy-gal-close-btn" class="agy-gal-close" aria-label="Close">&times;</button>' +
        '    </div>' +
        '  </div>' +
        '  <div id="agy-gal-albums" class="agy-gal-albums"></div>' +
        '  <div id="agy-gal-body" class="agy-gal-body"></div>' +
        '  <div class="agy-gal-ftr">' +
        '    <span id="agy-gal-sel-info" class="agy-gal-sel-info" aria-live="polite"></span>' +
        '    <div class="agy-gal-ftr-actions">' +
        '      <button type="button" id="agy-gal-clear-btn" class="agy-gal-ghost" style="display:none;"></button>' +
        '      <button type="button" id="agy-gal-attach-btn" class="agy-gal-primary" disabled></button>' +
        '    </div>' +
        '  </div>' +
        '</div>';

      doc.body.appendChild(backdrop);

      var sheet = doc.getElementById('agy-gal-sheet');
      bindSwipeToDismiss(sheet, doc.getElementById('agy-gal-grab-zone'));
      bindSwipeToDismiss(sheet, doc.getElementById('agy-gal-hdr'));

      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) cancelAndClose();
      });
      doc.getElementById('agy-gal-close-btn').addEventListener('click', cancelAndClose);
      doc.getElementById('agy-gal-files-btn').addEventListener('click', function () {
        if (state.submitting) return;
        if (global.Android && typeof global.Android.openSystemFileChooser === 'function') {
          state.submitting = true;
          try {
            global.Android.openSystemFileChooser(state.requestId);
            cleanupAndHide();
          } catch (err) {
            state.submitting = false;
          }
        }
      });
      doc.getElementById('agy-gal-clear-btn').addEventListener('click', function () {
        clearSelection();
      });
      doc.getElementById('agy-gal-attach-btn').addEventListener('click', function () {
        if (state.submitting || state.selectedOrder.length === 0) return;
        if (!(global.Android && typeof global.Android.confirmGallerySelection === 'function')) return;
        state.submitting = true;
        updateFooter();
        var payload = JSON.stringify(state.selectedOrder);
        var reqId = state.requestId;
        try {
          global.Android.confirmGallerySelection(reqId, payload);
          cleanupAndHide();
        } catch (err) {
          state.submitting = false;
          updateFooter();
        }
      });
      doc.getElementById('agy-gal-body').addEventListener('scroll', function () {
        var el = this;
        if (!state.loading && state.hasMore && (el.scrollTop + el.clientHeight >= el.scrollHeight - 280)) {
          fetchPage(false);
        }
      });

      return backdrop;
    }

    function abortFetches() {
      if (state.abortCtrl) {
        try { state.abortCtrl.abort(); } catch (e) {}
        state.abortCtrl = null;
      }
      if (state.albumsAbortCtrl) {
        try { state.albumsAbortCtrl.abort(); } catch (e) {}
        state.albumsAbortCtrl = null;
      }
    }

    function disconnectObserver() {
      if (state.observer) {
        try { state.observer.disconnect(); } catch (e) {}
        state.observer = null;
      }
    }

    function cleanupAndHide() {
      state.open = false;
      state.submitting = false;
      state.loading = false;
      state.gen++;
      state.sessionToken = '';
      state.tileMap.clear();
      state.selectedMap.clear();
      state.selectedOrder = [];
      abortFetches();
      disconnectObserver();

      var bd = doc.getElementById('agy-gal-backdrop');
      if (bd) bd.classList.remove('open');
      var bodyEl = doc.getElementById('agy-gal-body');
      if (bodyEl) bodyEl.innerHTML = '';
      var albumsEl = doc.getElementById('agy-gal-albums');
      if (albumsEl) albumsEl.innerHTML = '';

      if (doc.body) {
        doc.body.style.overflow = state.prevBodyOverflow || '';
      }
      if (state.prevFocusEl && typeof state.prevFocusEl.focus === 'function') {
        try { state.prevFocusEl.focus({ preventScroll: true }); } catch (e) {}
      }
      state.prevFocusEl = null;
    }

    function cancelAndClose() {
      if (!state.open) return;
      var reqId = state.requestId;
      cleanupAndHide();
      if (global.Android && typeof global.Android.cancelGallerySelection === 'function') {
        try { global.Android.cancelGallerySelection(reqId); } catch (e) {}
      }
    }

    function updateStaticLabels() {
      var titleEl = doc.getElementById('agy-gal-title');
      var filesLbl = doc.getElementById('agy-gal-files-label');
      var clearBtn = doc.getElementById('agy-gal-clear-btn');
      var closeBtn = doc.getElementById('agy-gal-close-btn');
      var sheet = doc.getElementById('agy-gal-sheet');
      if (titleEl) titleEl.textContent = tr('Gallery');
      if (sheet) sheet.setAttribute('aria-label', tr('Gallery'));
      if (filesLbl) filesLbl.textContent = tr('Files…');
      if (clearBtn) clearBtn.textContent = tr('Clear');
      if (closeBtn) closeBtn.setAttribute('aria-label', tr('Close'));
    }

    function updateFooter() {
      var n = state.selectedOrder.length;
      var info = doc.getElementById('agy-gal-sel-info');
      var clearBtn = doc.getElementById('agy-gal-clear-btn');
      var attachBtn = doc.getElementById('agy-gal-attach-btn');
      if (info) {
        if (n === 0) {
          info.textContent = state.allowMultiple
            ? tr(state.allowVideo ? 'Select photos and videos' : 'Select photos')
            : tr('Select a photo');
        } else {
          info.textContent = trCount('{count} selected', n);
        }
      }
      if (clearBtn) clearBtn.style.display = (n > 0 && !state.submitting) ? 'inline-flex' : 'none';
      if (attachBtn) {
        attachBtn.disabled = n === 0 || state.submitting;
        attachBtn.textContent = n > 0 ? trCount('Attach ({count})', n) : tr('Attach');
      }
    }

    function updateTileBadge(key, oneBasedIdx) {
      var tile = state.tileMap.get(key);
      if (!tile) return;
      var badge = tile.querySelector('.agy-gal-badge');
      if (oneBasedIdx > 0) {
        tile.classList.add('sel');
        tile.setAttribute('aria-pressed', 'true');
        if (badge) badge.textContent = String(oneBasedIdx);
      } else {
        tile.classList.remove('sel');
        tile.setAttribute('aria-pressed', 'false');
        if (badge) badge.textContent = '';
      }
    }

    function clearSelection() {
      var prev = state.selectedOrder.slice();
      state.selectedOrder = [];
      state.selectedMap.clear();
      for (var i = 0; i < prev.length; i++) {
        updateTileBadge(prev[i], 0);
      }
      updateFooter();
    }

    function toggleSelect(item) {
      if (state.submitting) return;
      var key = item.key;
      if (state.selectedMap.has(key)) {
        state.selectedMap.delete(key);
        var idx = state.selectedOrder.indexOf(key);
        if (idx >= 0) state.selectedOrder.splice(idx, 1);
        updateTileBadge(key, 0);
        for (var i = idx; i < state.selectedOrder.length; i++) {
          updateTileBadge(state.selectedOrder[i], i + 1);
        }
      } else {
        if (!state.allowMultiple) {
          clearSelection();
        }
        state.selectedOrder.push(key);
        state.selectedMap.set(key, true);
        updateTileBadge(key, state.selectedOrder.length);
      }
      updateFooter();
    }

    function renderSkeleton() {
      var body = doc.getElementById('agy-gal-body');
      if (!body) return;
      body.scrollTop = 0;
      var grid = doc.createElement('div');
      grid.className = 'agy-gal-grid';
      for (var i = 0; i < 15; i++) {
        var sk = doc.createElement('div');
        sk.className = 'agy-gal-skel';
        grid.appendChild(sk);
      }
      body.innerHTML = '';
      body.appendChild(grid);
    }

    function renderAlbums() {
      var wrap = doc.getElementById('agy-gal-albums');
      if (!wrap) return;
      wrap.innerHTML = '';
      state.albums.forEach(function (a) {
        var btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'agy-gal-pill' + (state.albumKey === a.key ? ' active' : '');
        var label = a.synthetic === 'all' ? tr('All')
          : (a.synthetic === 'other' ? tr('Other') : a.name);
        btn.textContent = label + ' (' + a.count + ')';
        btn.addEventListener('click', function () {
          if (state.albumKey === a.key) return;
          state.albumKey = a.key;
          var pills = wrap.querySelectorAll('.agy-gal-pill');
          for (var j = 0; j < pills.length; j++) pills[j].classList.remove('active');
          btn.classList.add('active');
          var totEl = doc.getElementById('agy-gal-total');
          if (totEl) totEl.textContent = String(a.count);
          fetchPage(true);
        });
        wrap.appendChild(btn);
      });
    }

    function renderPermissionState() {
      var body = doc.getElementById('agy-gal-body');
      var albumsWrap = doc.getElementById('agy-gal-albums');
      if (albumsWrap) albumsWrap.innerHTML = '';
      if (!body) return;

      var isSettings = state.permState === 'settings';
      var primaryLabel = isSettings ? tr('Open Settings') : tr('Grant access');
      var desc = isSettings
        ? tr('Media access was denied. Open Settings to allow access, or use the system photo picker.')
        : tr('Allow media access to browse your photos directly inside Antigravity, or use the system file picker.');

      body.innerHTML =
        '<div class="agy-gal-empty">' +
        '  <span class="material-symbols-outlined" style="font-size:34px;opacity:0.7;">perm_media</span>' +
        '  <div class="agy-gal-empty-title"></div>' +
        '  <div class="agy-gal-empty-desc"></div>' +
        '  <div class="agy-gal-empty-actions">' +
        '    <button type="button" id="agy-gal-grant-btn" class="agy-gal-primary"></button>' +
        '    <button type="button" id="agy-gal-picker-btn" class="agy-gal-ghost"></button>' +
        '    <button type="button" id="agy-gal-sys-btn" class="agy-gal-ghost"></button>' +
        '  </div>' +
        '</div>';

      body.querySelector('.agy-gal-empty-title').textContent = tr('Media access required');
      body.querySelector('.agy-gal-empty-desc').textContent = desc;
      var grantBtn = doc.getElementById('agy-gal-grant-btn');
      var pickerBtn = doc.getElementById('agy-gal-picker-btn');
      var sysBtn = doc.getElementById('agy-gal-sys-btn');
      grantBtn.textContent = primaryLabel;
      pickerBtn.textContent = tr('Open photo picker');
      sysBtn.textContent = tr('Open system files');

      grantBtn.addEventListener('click', function () {
        if (isSettings && global.Android && typeof global.Android.openAppSettings === 'function') {
          global.Android.openAppSettings();
        } else if (global.Android && typeof global.Android.requestGalleryPermission === 'function') {
          global.Android.requestGalleryPermission();
        }
      });
      pickerBtn.addEventListener('click', function () {
        if (global.Android && typeof global.Android.openSystemPhotoPicker === 'function') {
          var reqId = state.requestId;
          cleanupAndHide();
          global.Android.openSystemPhotoPicker(reqId);
        }
      });
      sysBtn.addEventListener('click', function () {
        if (global.Android && typeof global.Android.openSystemFileChooser === 'function') {
          var reqId = state.requestId;
          cleanupAndHide();
          global.Android.openSystemFileChooser(reqId);
        }
      });
    }

    function renderErrorState(message) {
      var body = doc.getElementById('agy-gal-body');
      if (!body) return;
      body.innerHTML =
        '<div class="agy-gal-empty">' +
        '  <span class="material-symbols-outlined" style="font-size:32px;opacity:0.7;">error_outline</span>' +
        '  <div class="agy-gal-empty-title"></div>' +
        '  <div class="agy-gal-empty-desc"></div>' +
        '  <div class="agy-gal-empty-actions">' +
        '    <button type="button" id="agy-gal-retry-btn" class="agy-gal-primary"></button>' +
        '    <button type="button" id="agy-gal-err-sys-btn" class="agy-gal-ghost"></button>' +
        '  </div>' +
        '</div>';
      body.querySelector('.agy-gal-empty-title').textContent = tr('Could not load media');
      body.querySelector('.agy-gal-empty-desc').textContent = message || '';
      var retryBtn = doc.getElementById('agy-gal-retry-btn');
      var sysBtn = doc.getElementById('agy-gal-err-sys-btn');
      retryBtn.textContent = tr('Try again');
      sysBtn.textContent = tr('Open system files');
      retryBtn.addEventListener('click', function () {
        fetchAlbums();
        fetchPage(true);
      });
      sysBtn.addEventListener('click', function () {
        if (global.Android && typeof global.Android.openSystemFileChooser === 'function') {
          var reqId = state.requestId;
          cleanupAndHide();
          global.Android.openSystemFileChooser(reqId);
        }
      });
    }

    function attachSentinel(body) {
      disconnectObserver();
      var old = body.querySelector('.agy-gal-sentinel');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      if (!state.hasMore) return;

      var sentinel = doc.createElement('div');
      sentinel.className = 'agy-gal-sentinel';
      body.appendChild(sentinel);

      if (typeof global.IntersectionObserver === 'function') {
        state.observer = new global.IntersectionObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting && !state.loading && state.hasMore) {
              fetchPage(false);
              break;
            }
          }
        }, { root: body, rootMargin: '260px' });
        state.observer.observe(sentinel);
      }
    }

    function appendItems(items, reset) {
      var body = doc.getElementById('agy-gal-body');
      if (!body) return;
      if (reset) {
        body.innerHTML = '';
        state.tileMap.clear();
      }

      if (reset && items.length === 0) {
        body.innerHTML =
          '<div class="agy-gal-empty">' +
          '  <span class="material-symbols-outlined" style="font-size:32px;opacity:0.65;">image_not_supported</span>' +
          '  <div class="agy-gal-empty-title"></div>' +
          '  <div class="agy-gal-empty-desc"></div>' +
          '</div>';
        body.querySelector('.agy-gal-empty-title').textContent = tr(state.allowVideo ? 'No media found' : 'No photos found');
        body.querySelector('.agy-gal-empty-desc').textContent = tr('This album is empty.');
        return;
      }

      var grid = body.querySelector('.agy-gal-grid');
      if (!grid) {
        grid = doc.createElement('div');
        grid.className = 'agy-gal-grid';
        body.appendChild(grid);
      }

      var thumbW = global.innerWidth > 640 ? 360 : 280;
      var frag = doc.createDocumentFragment();
      for (var i = 0; i < items.length; i++) {
        (function (it) {
          var tile = doc.createElement('button');
          tile.type = 'button';
          tile.className = 'agy-gal-tile';
          tile.setAttribute('data-key', it.key);
          tile.setAttribute('aria-pressed', 'false');

          var img = doc.createElement('img');
          img.loading = 'lazy';
          img.decoding = 'async';
          img.alt = '';
          img.src = '/__agy_gallery/thumb?session=' + encodeURIComponent(state.sessionToken)
            + '&key=' + encodeURIComponent(it.key)
            + '&w=' + thumbW;
          img.onerror = function () {
            tile.classList.add('err');
            if (img.parentNode) img.parentNode.removeChild(img);
            var ico = doc.createElement('span');
            ico.className = 'material-symbols-outlined';
            ico.style.fontSize = '22px';
            ico.textContent = 'broken_image';
            tile.appendChild(ico);
          };
          tile.appendChild(img);

          var badge = doc.createElement('div');
          badge.className = 'agy-gal-badge';
          tile.appendChild(badge);

          if (it.type === 'video' && it.dur > 0) {
            var dur = doc.createElement('div');
            dur.className = 'agy-gal-dur';
            dur.textContent = formatDur(it.dur);
            tile.appendChild(dur);
          }

          tile.addEventListener('click', function () { toggleSelect(it); });
          state.tileMap.set(it.key, tile);

          var selIdx = state.selectedMap.has(it.key) ? (state.selectedOrder.indexOf(it.key) + 1) : 0;
          if (selIdx > 0) {
            tile.classList.add('sel');
            tile.setAttribute('aria-pressed', 'true');
            badge.textContent = String(selIdx);
          }

          frag.appendChild(tile);
        })(items[i]);
      }
      grid.appendChild(frag);
      attachSentinel(body);
    }

    function fetchAlbums() {
      if (!state.open || !state.sessionToken) return;
      if (state.albumsAbortCtrl) {
        try { state.albumsAbortCtrl.abort(); } catch (e) {}
      }
      var ctrl = typeof global.AbortController === 'function' ? new global.AbortController() : null;
      state.albumsAbortCtrl = ctrl;
      var myGen = state.gen;
      var url = '/__agy_gallery/albums?session=' + encodeURIComponent(state.sessionToken);

      global.fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (data) {
          if (!state.open || myGen !== state.gen) return;
          if (!data || data.permission === false) return;
          if (Array.isArray(data.albums)) {
            state.albums = data.albums;
            state.total = data.total || 0;
            var totEl = doc.getElementById('agy-gal-total');
            if (totEl && state.albumKey === ALL_ALBUM_KEY) {
              totEl.textContent = String(state.total);
            }
            renderAlbums();
          }
        })
        .catch(function () {});
    }

    function fetchPage(reset) {
      if (!state.open || !state.sessionToken) return;
      if (reset) {
        state.gen++;
        state.nextCursor = null;
        state.hasMore = false;
        state.loading = false;
        if (state.abortCtrl) {
          try { state.abortCtrl.abort(); } catch (e) {}
          state.abortCtrl = null;
        }
        renderSkeleton();
      } else if (state.loading || !state.hasMore) {
        return;
      }

      state.loading = true;
      var myGen = state.gen;
      var ctrl = typeof global.AbortController === 'function' ? new global.AbortController() : null;
      state.abortCtrl = ctrl;

      var url = '/__agy_gallery/list?session=' + encodeURIComponent(state.sessionToken)
        + '&album=' + encodeURIComponent(state.albumKey)
        + '&limit=90'
        + (state.nextCursor ? ('&cursor=' + encodeURIComponent(state.nextCursor)) : '');

      global.fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (data) {
          if (!state.open || myGen !== state.gen) return;
          state.loading = false;
          if (!data) {
            renderErrorState('');
            return;
          }
          if (data.permission === false || data.error === 'permission_denied') {
            renderPermissionState();
            return;
          }
          if (data.ok === false) {
            renderErrorState('');
            return;
          }
          state.hasMore = !!data.hasMore;
          state.nextCursor = data.nextCursor || null;
          var newItems = Array.isArray(data.items) ? data.items : [];
          appendItems(newItems, reset);
        })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return;
          if (!state.open || myGen !== state.gen) return;
          state.loading = false;
          if (reset) {
            renderErrorState('');
          }
        });
    }

    function openPicker(requestId, sessionToken, allowMultiple, allowVideo, permState) {
      if (!sessionToken) return false;
      var bd = ensureDom();

      // Dismiss soft keyboard & save focus
      state.prevFocusEl = doc.activeElement;
      if (state.prevFocusEl && typeof state.prevFocusEl.blur === 'function') {
        try { state.prevFocusEl.blur(); } catch (e) {}
      }
      if (doc.body) {
        state.prevBodyOverflow = doc.body.style.overflow;
        doc.body.style.overflow = 'hidden';
      }

      state.open = true;
      state.submitting = false;
      state.requestId = Number(requestId) || 0;
      state.sessionToken = String(sessionToken);
      state.allowMultiple = allowMultiple !== false;
      state.allowVideo = !!allowVideo;
      state.permState = permState || 'granted';
      state.albumKey = ALL_ALBUM_KEY;
      state.nextCursor = null;
      state.hasMore = false;
      state.albums = [];
      state.selectedOrder = [];
      state.selectedMap.clear();
      state.tileMap.clear();

      syncThemeClass();
      syncViewportHeight();
      updateStaticLabels();
      updateFooter();

      var totEl = doc.getElementById('agy-gal-total');
      if (totEl) totEl.textContent = '0';
      bd.classList.add('open');

      if (state.permState !== 'granted') {
        renderPermissionState();
      } else {
        fetchAlbums();
        fetchPage(true);
      }
      return true;
    }

    function onPermissionState(requestId, permState) {
      if (!state.open) return;
      if (requestId && state.requestId && Number(requestId) !== state.requestId) return;
      state.permState = permState || 'ask';
      if (state.permState === 'granted') {
        fetchAlbums();
        fetchPage(true);
      } else {
        clearSelection();
        renderPermissionState();
      }
    }

    // Live theme synchronization without resetting gallery state
    if (global.MutationObserver) {
      var themeMo = new MutationObserver(function () {
        if (state.open) syncThemeClass();
      });
      if (doc.documentElement) {
        themeMo.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
      }
      if (doc.body) {
        themeMo.observe(doc.body, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
      }
    }

    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', function () {
        if (state.open) syncViewportHeight();
      });
    }
    global.addEventListener('resize', function () {
      if (state.open) syncViewportHeight();
    });

    // Android Back & Escape handling
    var prevHandleBack = global.__agHandleBack;
    global.__agHandleBack = function () {
      if (state.open) {
        cancelAndClose();
        return true;
      }
      return typeof prevHandleBack === 'function' ? !!prevHandleBack() : false;
    };

    doc.addEventListener('keydown', function (e) {
      if (state.open && e.key === 'Escape') {
        e.preventDefault();
        cancelAndClose();
      }
    });

    global.__agGalleryPicker = {
      __installed: true,
      open: openPicker,
      close: cancelAndClose,
      onPermissionState: onPermissionState
    };
  } catch (e) {
    try { console.error('[AGY GalleryPicker] install error:', e); } catch (e2) {}
  }
}
