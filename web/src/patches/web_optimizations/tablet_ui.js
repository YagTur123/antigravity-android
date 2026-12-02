/**
 * patches/web_optimizations/tablet_ui.js - 3-mode (Touch / S-Pen / Keyboard)
 * tablet UX layer: auto-detection, per-mode zoom, hover-reveal, auto-hide
 * top header on scroll, compact split-screen layout, and cascading back.
 */
'use strict';

function installTabletUi(global, doc) {
  try {
    var OVERRIDE_KEY = 'ag_input_mode_override';
    var SCALES_KEY = 'ag_mode_scales';
    var AUTOHIDE_KEY = 'ag_autohide_header';
    var DEFAULT_SCALES = { touch: 118, spen: 108, keyboard: 100 };
    var VALID_MODES = { touch: true, spen: true, keyboard: true };

    var lastPointerType = 'touch';
    var modeOverride = 'auto';
    var scales = { touch: 118, spen: 108, keyboard: 100 };
    var autoHideHeader = true;
    var lastScrollTop = 0;
    var headerEl = null;
    var headerHidden = false;

    function loadPrefs() {
      try {
        var ov = global.localStorage.getItem(OVERRIDE_KEY);
        if (ov === 'auto' || VALID_MODES[ov]) modeOverride = ov;
      } catch (e) {}
      try {
        var raw = global.localStorage.getItem(SCALES_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            ['touch', 'spen', 'keyboard'].forEach(function (k) {
              var n = Number(parsed[k]);
              if (n >= 85 && n <= 140) scales[k] = Math.round(n);
            });
          }
        }
      } catch (e) {}
      try {
        var ah = global.localStorage.getItem(AUTOHIDE_KEY);
        if (ah === '0' || ah === 'false') autoHideHeader = false;
      } catch (e) {}
    }

    function readEnv() {
      try {
        if (global.Android && typeof global.Android.getInputEnvironment === 'function') {
          var parsed = JSON.parse(global.Android.getInputEnvironment() || '{}');
          if (parsed && typeof parsed === 'object') return parsed;
        }
      } catch (e) {}
      return { dex: false, hardKeyboard: false, multiWindow: false, swDp: 800 };
    }

    function resolveMode(env) {
      if (VALID_MODES[modeOverride]) return modeOverride;
      if (env.dex || env.hardKeyboard) return 'keyboard';
      if (lastPointerType === 'pen') return 'spen';
      if (lastPointerType === 'mouse') return 'keyboard';
      return 'touch';
    }

    function applyState() {
      if (!doc || !doc.documentElement) return;
      var env = readEnv();
      var mode = resolveMode(env);
      var compact = Boolean(env.multiWindow || (global.innerWidth && global.innerWidth < 760));
      var root = doc.documentElement;
      root.dataset.agyMode = mode;
      root.dataset.agyCompact = compact ? '1' : '0';

      var scale = scales[mode] || DEFAULT_SCALES[mode] || 100;
      root.style.zoom = scale === 100 ? '' : (scale + '%');

      if (!autoHideHeader || mode === 'keyboard') {
        setHeaderHidden(false);
      }
      try {
        doc.dispatchEvent(new CustomEvent('agy:mode-changed', {
          detail: { mode: mode, override: modeOverride, scale: scale, compact: compact }
        }));
      } catch (e) {}
    }

    function injectStyles() {
      if (doc.getElementById('agy-tablet-ui-style')) return;
      var style = doc.createElement('style');
      style.id = 'agy-tablet-ui-style';
      style.textContent =
        'html[data-agy-mode="touch"] *,' +
        'html[data-agy-mode="spen"] *{-webkit-overflow-scrolling:touch;}' +
        'html[data-agy-mode="touch"] [class*="group-hover:opacity-100"],' +
        'html[data-agy-mode="touch"] [class*="hover:opacity-100"],' +
        'html[data-agy-mode="spen"] [class*="group-hover:opacity-100"],' +
        'html[data-agy-mode="spen"] [class*="hover:opacity-100"]{opacity:0.84 !important;}' +
        'html[data-agy-mode="touch"] [class*="group-hover:opacity-100"]:active,' +
        'html[data-agy-mode="spen"] [class*="group-hover:opacity-100"]:active{opacity:1 !important;}' +
        'html[data-agy-mode="touch"] header button,html[data-agy-mode="touch"] nav button,' +
        'html[data-agy-mode="touch"] aside button,html[data-agy-mode="touch"] [role="toolbar"] button{min-height:36px;min-width:36px;}' +
        'html[data-agy-mode="spen"] header button,html[data-agy-mode="spen"] nav button,' +
        'html[data-agy-mode="spen"] aside button,html[data-agy-mode="spen"] [role="toolbar"] button{min-height:32px;min-width:32px;}' +
        'html[data-agy-mode="touch"] pre,html[data-agy-mode="spen"] pre{max-width:100%;overflow-x:auto;}' +
        'html[data-agy-compact="1"] aside,html[data-agy-compact="1"] [data-sidebar]{max-width:85vw !important;}' +
        '.agy-header-transition{transition:transform .18s ease,opacity .18s ease !important;will-change:transform;}' +
        '.agy-header-hidden{transform:translateY(-100%) !important;opacity:0 !important;pointer-events:none !important;}' +
        '#agy-top-reveal{position:fixed;top:0;left:0;right:0;height:14px;z-index:2147482900;background:transparent;display:none;}' +
        'html[data-agy-mode="touch"] #agy-top-reveal,html[data-agy-mode="spen"] #agy-top-reveal{display:block;}';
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
      if (!el) return;
      if (headerHidden) el.classList.add('agy-header-hidden');
      else el.classList.remove('agy-header-hidden');
    }

    function installScrollAutoHide() {
      var reveal = doc.getElementById('agy-top-reveal');
      if (!reveal) {
        reveal = doc.createElement('div');
        reveal.id = 'agy-top-reveal';
        reveal.addEventListener('pointerdown', function () {
          setHeaderHidden(false);
        }, { passive: true });
        (doc.body || doc.documentElement).appendChild(reveal);
      }

      doc.addEventListener('scroll', function (ev) {
        if (!autoHideHeader) return;
        var mode = doc.documentElement.dataset.agyMode;
        if (mode === 'keyboard') return;
        var target = ev.target;
        if (!target || target === doc) return;
        var st = target.scrollTop;
        if (typeof st !== 'number') return;
        var delta = st - lastScrollTop;
        lastScrollTop = st;
        if (st > 40 && delta > 28 && !headerHidden) {
          setHeaderHidden(true);
        } else if ((delta < -12 || st <= 12) && headerHidden) {
          setHeaderHidden(false);
        }
      }, { capture: true, passive: true });
    }

    function handleBack() {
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
        try { active.blur(); return true; } catch (e) {}
      }
      return false;
    }

    loadPrefs();
    injectStyles();
    applyState();

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', installScrollAutoHide, { once: true });
    } else {
      installScrollAutoHide();
    }

    doc.addEventListener('pointerdown', function (e) {
      if (e && e.pointerType && e.pointerType !== lastPointerType) {
        lastPointerType = e.pointerType;
        if (modeOverride === 'auto') applyState();
      }
    }, { capture: true, passive: true });

    global.addEventListener('resize', applyState, { passive: true });
    global.addEventListener('orientationchange', applyState, { passive: true });
    global.__agOnInputEnvChanged = applyState;
    global.__agHandleBack = handleBack;

    global.__agTabletUi = {
      getState: function () {
        var env = readEnv();
        var mode = resolveMode(env);
        return {
          mode: mode,
          override: modeOverride,
          scale: scales[mode] || 100,
          autoHideHeader: autoHideHeader,
          compact: doc.documentElement.dataset.agyCompact === '1'
        };
      },
      setModeOverride: function (next) {
        if (next !== 'auto' && !VALID_MODES[next]) return;
        modeOverride = next;
        try { global.localStorage.setItem(OVERRIDE_KEY, next); } catch (e) {}
        applyState();
      },
      setScale: function (mode, pct) {
        if (!VALID_MODES[mode]) return;
        var n = Math.max(85, Math.min(140, Math.round(Number(pct) || 100)));
        scales[mode] = n;
        try { global.localStorage.setItem(SCALES_KEY, JSON.stringify(scales)); } catch (e) {}
        applyState();
      },
      setAutoHideHeader: function (enabled) {
        autoHideHeader = Boolean(enabled);
        try { global.localStorage.setItem(AUTOHIDE_KEY, autoHideHeader ? '1' : '0'); } catch (e) {}
        if (!autoHideHeader) setHeaderHidden(false);
        applyState();
      },
      toggleModePanel: function () {
        if (global.__agTabletDock && typeof global.__agTabletDock.toggleModePopover === 'function') {
          global.__agTabletDock.toggleModePopover();
        }
      }
    };
  } catch (e) {}
}
