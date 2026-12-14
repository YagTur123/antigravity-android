/**
 * patches/web_optimizations/tablet_ui.js - 3-mode (Touch / S-Pen / Keyboard)
 * full-fit tablet UX layer: zero-zoom full viewport fit, mode HUD toast,
 * AMOLED pure black mode, hover-reveal, auto-hide top header, keyboard
 * composer protection, and cascading back navigation.
 */
'use strict';

function installTabletUi(global, doc) {
  try {
    if (!global || !doc) return;
    if (global.__agTabletUi && global.__agTabletUi._installed) return;

    var OVERRIDE_KEY = 'ag_input_mode_override';
    var AUTOHIDE_KEY = 'ag_autohide_header';
    var AMOLED_KEY = 'ag_amoled_mode';
    var VALID_MODES = { phone: true, tablet: true, keyboard: true };
    var MODE_LABELS = {
      phone: 'Telefon Modu (Kompakt)',
      tablet: 'Tablet Modu (Parmak & S-Pen)',
      keyboard: 'Klavye Modu • 1:1 PC'
    };

    var lastPointerType = 'tablet';
    var lastPenOrTouchMs = 0;
    var modeOverride = 'auto';
    var autoHideHeader = true;
    var amoledMode = false;
    var lastResolvedMode = null;
    var lastScrollTop = 0;
    var headerEl = null;
    var headerHidden = false;
    var toastTimer = null;
    var isComposing = false;
    var stateRafId = 0;
    var stateTimerId = 0;
    var checkTimer = null;
    var taskObserver = null;
    var vvTimerId = null;
    var scrollInstalled = false;
    var tornDown = false;

    function callNative(name) {
      var a = global.Android;
      if (!a) return undefined;
      var args = Array.prototype.slice.call(arguments, 1);
      if (typeof a[name] === 'function') return a[name].apply(a, args);
      var authName = name + 'Auth';
      if (typeof a[authName] === 'function') {
        var tok = global.__AG_NATIVE_AUTH_TOKEN__ || (global.__APP_CONFIG__ && global.__APP_CONFIG__.nativeAuthToken) || '';
        return a[authName].apply(a, [tok].concat(args));
      }
      return undefined;
    }

    function loadPrefs() {
      try {
        var ov = global.localStorage.getItem(OVERRIDE_KEY);
        if (ov === 'touch' || ov === 'spen') ov = 'tablet';
        if (ov === 'auto' || VALID_MODES[ov]) modeOverride = ov;
      } catch (e) {}
      try {
        var ah = global.localStorage.getItem(AUTOHIDE_KEY);
        if (ah === '0' || ah === 'false') autoHideHeader = false;
      } catch (e) {}
      try {
        var am = global.localStorage.getItem(AMOLED_KEY);
        if (am === '1' || am === 'true') amoledMode = true;
      } catch (e) {}
    }

    function readEnv() {
      try {
        var raw = callNative('getInputEnvironment');
        if (raw) {
          var parsed = JSON.parse(raw || '{}');
          if (parsed && typeof parsed === 'object') return parsed;
        }
      } catch (e) {}
      return { dex: false, hardKeyboard: false, multiWindow: false, swDp: 800 };
    }

    function resolveMode(env) {
      if (VALID_MODES[modeOverride]) return modeOverride;
      if (env.dex || env.hardKeyboard) return 'keyboard';
      if (env.phone) return 'phone';
      if (lastPointerType === 'mouse') return 'keyboard';
      return 'tablet';
    }

    function showToast(text) {
      if (!doc || !doc.body || !text) return;
      var el = doc.getElementById('agy-mode-toast');
      if (!el) {
        el = doc.createElement('div');
        el.id = 'agy-mode-toast';
        doc.body.appendChild(el);
      }
      el.textContent = text;
      el.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        el.classList.remove('show');
      }, 1600);
    }

    function applyState() {
      if (!doc || !doc.documentElement) return;
      var env = readEnv();
      var mode = resolveMode(env);
      var compact = Boolean(env.multiWindow || (global.innerWidth && global.innerWidth < 760));
      var root = doc.documentElement;
      root.dataset.agyMode = mode;
      root.dataset.agyCompact = compact ? '1' : '0';
      root.dataset.agyAmoled = amoledMode ? '1' : '0';
      root.style.zoom = '';

      if (lastResolvedMode !== null && lastResolvedMode !== mode) {
        showToast(MODE_LABELS[mode] || mode);
      }
      lastResolvedMode = mode;

      if (!autoHideHeader || mode === 'keyboard' || mode === 'phone') {
        setHeaderHidden(false);
      }
      try {
        doc.dispatchEvent(new CustomEvent('agy:mode-changed', {
          detail: { mode: mode, override: modeOverride, amoled: amoledMode, compact: compact, env: env }
        }));
      } catch (e) {}
    }

    function injectStyles() {
      if (doc.getElementById('agy-tablet-ui-style')) return;
      var style = doc.createElement('style');
      style.id = 'agy-tablet-ui-style';
      style.textContent =
        'html,body{max-width:100vw;overflow-x:hidden;}' +
        'html[data-agy-mode="tablet"] *{-webkit-overflow-scrolling:touch;}' +
        'html[data-agy-mode="tablet"] [class*="group-hover:opacity-100"],' +
        'html[data-agy-mode="tablet"] [class*="hover:opacity-100"]{opacity:0.84 !important;}' +
        'html[data-agy-mode="tablet"] [class*="group-hover:opacity-100"]:active{opacity:1 !important;}' +
        'html[data-agy-mode="tablet"] pre,html[data-agy-mode="phone"] pre,html[data-agy-mode="phone"] code{max-width:100%;overflow-x:auto;}' +
        'html[data-agy-mode="phone"] table{display:block;max-width:100%;overflow-x:auto;}' +
        'html[data-agy-mode="phone"] *{-webkit-overflow-scrolling:touch;}' +
        'html[data-agy-mode="phone"] [class*="group-hover:opacity-100"],html[data-agy-mode="phone"] [class*="hover:opacity-100"]{opacity:0.88 !important;}' +
        'html[data-agy-mode="phone"] [class*="group-hover:opacity-100"]:active{opacity:1 !important;}' +
        'html[data-agy-mode="phone"] aside,html[data-agy-mode="phone"] [data-sidebar]{max-width:82vw !important;}' +
        'html[data-agy-mode="tablet"] button,html[data-agy-mode="tablet"] [role="button"],html[data-agy-mode="phone"] button,html[data-agy-mode="phone"] [role="button"]{-webkit-user-select:none;user-select:none;}' +
        'html[data-agy-compact="1"] aside,html[data-agy-compact="1"] [data-sidebar]{max-width:85vw !important;}' +
        'html[data-agy-amoled="1"],html[data-agy-amoled="1"] body,html[data-agy-amoled="1"] main,' +
        'html[data-agy-amoled="1"] aside,html[data-agy-amoled="1"] header,html[data-agy-amoled="1"] nav,' +
        'html[data-agy-amoled="1"] [class*="bg-zinc-9"],html[data-agy-amoled="1"] [class*="bg-neutral-9"],' +
        'html[data-agy-amoled="1"] [class*="bg-slate-9"],html[data-agy-amoled="1"] [class*="bg-gray-9"]{' +
        'background-color:#000000 !important;border-color:rgba(255,255,255,0.12) !important;}' +
        '.agy-header-transition{transition:transform .18s ease,opacity .18s ease !important;will-change:transform;}' +
        '.agy-header-hidden{transform:translateY(-100%) !important;opacity:0 !important;pointer-events:none !important;}' +
        '#agy-top-reveal{position:fixed;top:0;left:0;right:0;height:14px;z-index:2147482900;background:transparent;display:none;pointer-events:none;}' +
        '#agy-top-reveal.active{pointer-events:auto;}' +
        'html[data-agy-mode="tablet"] #agy-top-reveal{display:block;}' +
        '#agy-mode-toast{position:fixed;top:14px;left:50%;transform:translate(-50%,-16px);z-index:2147483200;padding:6px 14px;border-radius:999px;background:rgba(24,24,27,0.88);color:#f4f4f5;border:1px solid rgba(255,255,255,0.14);font-family:system-ui,-apple-system,sans-serif;font-size:12px;font-weight:600;backdrop-filter:blur(10px);pointer-events:none;opacity:0;transition:opacity .18s ease,transform .18s ease;box-shadow:0 6px 20px rgba(0,0,0,0.32);}' +
        '#agy-mode-toast.show{opacity:1;transform:translate(-50%,0);}';
      (doc.head || doc.documentElement).appendChild(style);
    }

    function findTopHeader() {
      if (headerEl && doc.contains(headerEl)) return headerEl;
      var candidates = doc.querySelectorAll('header, [role="banner"]');
      for (var i = 0; i < candidates.length; i++) {
        var r = candidates[i].getBoundingClientRect();
        if (r.height > 24 && r.height <= 72 && r.top >= -4 && r.top <= 20 && r.width > 200) {
          headerEl = candidates[i];
          headerEl.classList.add('agy-header-transition');
          return headerEl;
        }
      }
      return null;
    }

    function setHeaderHidden(hidden) {
      var el = findTopHeader();
      headerHidden = Boolean(hidden);
      var reveal = doc.getElementById('agy-top-reveal');
      if (reveal) {
        if (headerHidden) reveal.classList.add('active');
        else reveal.classList.remove('active');
      }
      if (!el) return;
      if (headerHidden) el.classList.add('agy-header-hidden');
      else el.classList.remove('agy-header-hidden');
    }

    function onRevealPointerDown() {
      setHeaderHidden(false);
    }

    function onDocScroll(ev) {
      if (!autoHideHeader) return;
      var mode = doc.documentElement.dataset.agyMode;
      if (mode === 'keyboard') return;
      var target = ev.target;
      if (!target || target === doc) return;
      if (!target.scrollHeight || target.scrollHeight <= target.clientHeight + 80) return;
      var st = target.scrollTop;
      if (typeof st !== 'number') return;
      var delta = st - lastScrollTop;
      lastScrollTop = st;
      if (st > 40 && delta > 28 && !headerHidden) {
        setHeaderHidden(true);
      } else if ((delta < -12 || st <= 12) && headerHidden) {
        setHeaderHidden(false);
      }
    }

    function installScrollAutoHide() {
      if (tornDown) return;
      var reveal = doc.getElementById('agy-top-reveal');
      if (!reveal) {
        reveal = doc.createElement('div');
        reveal.id = 'agy-top-reveal';
        reveal.addEventListener('pointerdown', onRevealPointerDown, { passive: true });
        (doc.body || doc.documentElement).appendChild(reveal);
      }
      if (!scrollInstalled) {
        scrollInstalled = true;
        doc.addEventListener('scroll', onDocScroll, { capture: true, passive: true });
      }
    }

    function onVisualViewportResize() {
      try {
        var vv = global.visualViewport;
        if (vv && global.innerHeight - vv.height > 120) {
          var active = doc.activeElement;
          if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
            if (vvTimerId) clearTimeout(vvTimerId);
            vvTimerId = setTimeout(function () {
              vvTimerId = null;
              try { active.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
            }, 80);
          }
        }
      } catch (e) {}
    }

    function installKeyboardComposerGuard() {
      if (!global.visualViewport) return;
      global.visualViewport.addEventListener('resize', onVisualViewportResize, { passive: true });
    }

    function handleBack() {
      var androidPane = doc.getElementById('agy-native-settings-pane');
      if (androidPane && androidPane.classList.contains('open')) {
        androidPane.classList.remove('open');
        var navBtn = doc.getElementById('agy-settings-nav-btn');
        if (navBtn) navBtn.classList.remove('agy-nav-active');
        return true;
      }
      var chatModal = doc.getElementById('agy-chat-backdrop');
      if (chatModal && chatModal.classList.contains('open')) {
        chatModal.classList.remove('open');
        return true;
      }
      var status = doc.getElementById('agy-status-backdrop');
      if (status && status.classList.contains('open')) {
        status.classList.remove('open');
        return true;
      }
      var ws = doc.getElementById('agy-ws-backdrop');
      if (ws && ws.classList.contains('open')) {
        ws.classList.remove('open');
        return true;
      }
      var pop = doc.getElementById('agy-mode-popover');
      if (pop && pop.classList.contains('open')) {
        pop.classList.remove('open');
        return true;
      }
      var dock = doc.getElementById('agy-dock-wrap');
      if (dock && dock.classList.contains('open')) {
        dock.classList.remove('open');
        return true;
      }
      var dialog = doc.querySelector('[role="dialog"], [aria-modal="true"]');
      if (dialog) {
        try {
          doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
          return true;
        } catch (e) {}
      }
      var active = doc.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
        if (isComposing) {
          return true;
        }
        try { active.blur(); return true; } catch (e) {}
      }
      return false;
    }

    function installTaskCompletionNotifier() {
      if (typeof global.MutationObserver !== 'function') return;
      var wasGenerating = false;
      var genStartMs = 0;

      function check() {
        checkTimer = null;
        if (tornDown) return;
        var stopBtn = doc.querySelector('button[aria-label*="Stop" i], button[aria-label*="Cancel" i], button[title*="Stop" i]');
        var isGen = Boolean(stopBtn);
        if (isGen && !wasGenerating) {
          wasGenerating = true;
          genStartMs = Date.now();
        } else if (!isGen && wasGenerating) {
          wasGenerating = false;
          var elapsed = Date.now() - genStartMs;
          var enabled = true;
          try { enabled = global.localStorage.getItem('ag_bg_notify') !== '0'; } catch (e) {}
          if (enabled && elapsed >= 4000) {
            callNative('notifyTaskComplete', 'Antigravity Görevi Tamamlandı', 'Yanıt hazır — görüntülemek için dokunun.');
          }
        }
      }

      taskObserver = new global.MutationObserver(function () {
        if (!checkTimer && !tornDown) checkTimer = setTimeout(check, 1500);
      });
      var target = doc.body || doc.documentElement;
      if (target) taskObserver.observe(target, { childList: true, subtree: true });
    }

    function onCompositionStart() {
      isComposing = true;
    }

    function onCompositionEnd() {
      isComposing = false;
    }

    function scheduleApplyState() {
      if (tornDown || stateRafId || stateTimerId) return;
      if (typeof global.requestAnimationFrame === 'function') {
        stateRafId = global.requestAnimationFrame(function () {
          stateRafId = 0;
          if (!tornDown) applyState();
        });
      } else {
        stateTimerId = global.setTimeout(function () {
          stateTimerId = 0;
          if (!tornDown) applyState();
        }, 16);
      }
    }

    loadPrefs();
    injectStyles();
    applyState();
    installKeyboardComposerGuard();
    installTaskCompletionNotifier();

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', installScrollAutoHide, { once: true });
    } else {
      installScrollAutoHide();
    }

    function handlePointerSignal(e) {
      if (!e || !e.pointerType) return;
      var pt = e.pointerType;
      var now = Date.now();
      if (pt === 'pen' || pt === 'touch') {
        lastPenOrTouchMs = now;
        if (lastPointerType !== 'tablet') {
          lastPointerType = 'tablet';
          if (modeOverride === 'auto') applyState();
        }
      } else if (pt === 'mouse') {
        if (now - lastPenOrTouchMs < 1500) return;
        if (lastPointerType !== 'mouse') {
          lastPointerType = 'mouse';
          if (modeOverride === 'auto') applyState();
        }
      }
    }

    doc.addEventListener('pointerdown', handlePointerSignal, { capture: true, passive: true });
    doc.addEventListener('compositionstart', onCompositionStart, { capture: true, passive: true });
    doc.addEventListener('compositionend', onCompositionEnd, { capture: true, passive: true });
    doc.addEventListener('focusout', onCompositionEnd, { capture: true, passive: true });

    global.addEventListener('resize', scheduleApplyState, { passive: true });
    global.addEventListener('orientationchange', scheduleApplyState, { passive: true });
    global.__agOnInputEnvChanged = applyState;
    global.__agHandleBack = handleBack;

    function teardown() {
      if (tornDown) return;
      tornDown = true;
      if (stateRafId && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(stateRafId);
        stateRafId = 0;
      }
      if (stateTimerId) {
        global.clearTimeout(stateTimerId);
        stateTimerId = 0;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      if (vvTimerId) {
        clearTimeout(vvTimerId);
        vvTimerId = null;
      }
      if (checkTimer) {
        clearTimeout(checkTimer);
        checkTimer = null;
      }
      if (taskObserver) {
        try { taskObserver.disconnect(); } catch (e) {}
        taskObserver = null;
      }
      if (scrollInstalled) {
        doc.removeEventListener('scroll', onDocScroll, true);
        scrollInstalled = false;
      }
      var reveal = doc.getElementById('agy-top-reveal');
      if (reveal) reveal.removeEventListener('pointerdown', onRevealPointerDown);
      if (global.visualViewport) {
        global.visualViewport.removeEventListener('resize', onVisualViewportResize);
      }
      doc.removeEventListener('DOMContentLoaded', installScrollAutoHide);
      doc.removeEventListener('pointerdown', handlePointerSignal, true);
      doc.removeEventListener('compositionstart', onCompositionStart, true);
      doc.removeEventListener('compositionend', onCompositionEnd, true);
      doc.removeEventListener('focusout', onCompositionEnd, true);
      global.removeEventListener('resize', scheduleApplyState);
      global.removeEventListener('orientationchange', scheduleApplyState);
      if (global.__agOnInputEnvChanged === applyState) global.__agOnInputEnvChanged = undefined;
      if (global.__agHandleBack === handleBack) global.__agHandleBack = undefined;
      if (global.__agTabletUi) global.__agTabletUi._installed = false;
    }

    global.__agTabletUi = {
      _installed: true,
      teardown: teardown,
      getState: function () {
        var env = readEnv();
        var mode = resolveMode(env);
        return {
          mode: mode,
          override: modeOverride,
          autoHideHeader: autoHideHeader,
          amoled: amoledMode,
          compact: doc.documentElement.dataset.agyCompact === '1',
          env: env
        };
      },
      setModeOverride: function (next) {
        if (next !== 'auto' && !VALID_MODES[next]) return;
        modeOverride = next;
        try { global.localStorage.setItem(OVERRIDE_KEY, next); } catch (e) {}
        applyState();
        if (next === 'auto') showToast('Otomatik Mod');
      },
      setAutoHideHeader: function (enabled) {
        autoHideHeader = Boolean(enabled);
        try { global.localStorage.setItem(AUTOHIDE_KEY, autoHideHeader ? '1' : '0'); } catch (e) {}
        if (!autoHideHeader) setHeaderHidden(false);
        applyState();
      },
      setAmoled: function (enabled) {
        amoledMode = Boolean(enabled);
        try { global.localStorage.setItem(AMOLED_KEY, amoledMode ? '1' : '0'); } catch (e) {}
        applyState();
        showToast(amoledMode ? 'AMOLED Siyah Açık' : 'AMOLED Siyah Kapalı');
      },
      showToast: showToast,
      toggleModePanel: function () {
        if (global.__agTabletDock && typeof global.__agTabletDock.toggleModePopover === 'function') {
          global.__agTabletDock.toggleModePopover();
        }
      }
    };
  } catch (e) {}
}
