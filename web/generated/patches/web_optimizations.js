(function(){
/**
 * patches/web_optimizations/taps.js - kill the 300ms double-tap delay.
 */
'use strict';

function installTaps(doc) {
  try {
    var style = doc.createElement('style');
    style.setAttribute('data-agy', 'web-optimizations');
    style.textContent =
      'html,body{overscroll-behavior:contain;}' +
      'button,a,[role="button"],input,select,textarea{touch-action:manipulation;}';
    (doc.head || doc.documentElement).appendChild(style);
  } catch (e) {}
}

/**
 * patches/web_optimizations/viewport.js - keep --agy-vvh honest while the
 * soft keyboard opens.
 */
function installViewport(global, doc) {
  try {
    function syncViewport() {
      if (!doc || !doc.documentElement) return;
      var vv = global.visualViewport;
      var h = (vv && vv.height) ? vv.height : global.innerHeight;
      var w = (vv && vv.width) ? vv.width : global.innerWidth;
      if (h) doc.documentElement.style.setProperty('--agy-vvh', Math.round(h) + 'px');
      if (w) doc.documentElement.style.setProperty('--agy-vvw', Math.round(w) + 'px');
    }
    syncViewport();
    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', syncViewport, { passive: true });
    }
    global.addEventListener('orientationchange', syncViewport, { passive: true });
  } catch (e) {}
}

/**
 * patches/web_optimizations/gpu.js - GPU-accelerate scroll/animation surfaces
 * and isolate layout for lists.
 */
function installGpu(doc) {
  try {
    if (!doc.querySelector('style[data-agy="gpu-acceleration"]')) {
      var gpu = doc.createElement('style');
      gpu.setAttribute('data-agy', 'gpu-acceleration');
      // Promote ONLY the real scroll containers. Never inline <code>/<pre>:
      // per-element layers explode on Mali and saturate RenderThread.
      gpu.textContent =
        'main, [data-testid="chat-container"], .scrollable {' +
        ' transform: translateZ(0);' +
        ' -webkit-overflow-scrolling: touch; }' +
        '[role="listitem"], .message-row, .artifact-viewer {' +
        ' contain: layout style; }' +
        '*{ -webkit-tap-highlight-color: transparent; }';
      (doc.head || doc.documentElement).appendChild(gpu);
    }
  } catch (e) {}
}

/**
 * patches/web_optimizations/keyboard.js - hardware keyboard shortcuts for
 * tablet/DeX workstations (F11 fullscreen, Ctrl+Shift+D desktop mode,
 * Ctrl+Shift+W workspace switcher, Ctrl+Shift+S S-Pen dock toggle).
 */
'use strict';

function installKeyboard(global, doc) {
  try {
    doc.addEventListener('keydown', function (e) {
      if (!e) return;
      if (e.key === 'F11') {
        if (global.Android && typeof global.Android.toggleFullscreen === 'function') {
          e.preventDefault();
          global.Android.toggleFullscreen();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey) {
        var k = (e.key || '').toUpperCase();
        if (k === 'D') {
          if (global.Android && typeof global.Android.isDesktopMode === 'function'
              && typeof global.Android.setDesktopMode === 'function') {
            e.preventDefault();
            global.Android.setDesktopMode(!global.Android.isDesktopMode());
            global.location.reload();
          }
        } else if (k === 'W') {
          if (global.__agWebOptimizations && typeof global.__agWebOptimizations.toggleWorkspaceModal === 'function') {
            e.preventDefault();
            global.__agWebOptimizations.toggleWorkspaceModal();
          }
        } else if (k === 'S') {
          if (global.__agWebOptimizations && typeof global.__agWebOptimizations.toggleDock === 'function') {
            e.preventDefault();
            global.__agWebOptimizations.toggleDock();
          }
        }
      }
    }, true);
  } catch (e) {}
}

/**
 * patches/web_optimizations/tablet_dock.js - lightweight, theme-aware S-Pen /
 * mouse hover dock and quick workspace switcher for tablet & DeX workflows.
 */
'use strict';

function installTabletDock(global, doc) {
  try {
    var DOCK_HIDDEN_KEY = 'ag_dock_hidden';
    var WORKSPACES_KEY = 'ag_recent_workspaces';
    var DEFAULT_WORKSPACES = [
      '/storage/emulated/0',
      '/data/data/com.termux/files/home'
    ];

    function isDark() {
      try {
        var bg = global.getComputedStyle(doc.documentElement).backgroundColor || '';
        var m = bg.match(/\d+/g);
        if (m && m.length >= 3) {
          var lum = (0.299 * +m[0] + 0.587 * +m[1] + 0.114 * +m[2]);
          return lum < 128;
        }
      } catch (e) {}
      return true;
    }

    function getWorkspaces() {
      try {
        var raw = global.localStorage.getItem(WORKSPACES_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch (e) {}
      return DEFAULT_WORKSPACES.slice();
    }

    function saveWorkspaces(list) {
      try {
        global.localStorage.setItem(WORKSPACES_KEY, JSON.stringify(list));
      } catch (e) {}
    }

    function injectStyles() {
      if (doc.getElementById('agy-tablet-dock-style')) return;
      var style = doc.createElement('style');
      style.id = 'agy-tablet-dock-style';
      style.textContent =
        '#agy-dock-wrap{position:fixed;right:0;top:50%;transform:translateY(-50%);z-index:2147483000;display:flex;align-items:center;font-family:system-ui,-apple-system,sans-serif;}' +
        '#agy-dock-handle{width:8px;height:56px;border-radius:6px 0 0 6px;background:rgba(128,128,128,0.45);cursor:pointer;transition:width .15s,background .15s;}' +
        '#agy-dock-wrap:hover #agy-dock-handle,#agy-dock-wrap.open #agy-dock-handle{width:4px;background:rgba(99,102,241,0.85);}' +
        '#agy-dock-panel{display:none;flex-direction:column;gap:6px;padding:8px 6px;border-radius:12px 0 0 12px;box-shadow:0 8px 24px rgba(0,0,0,0.28);backdrop-filter:blur(10px);}' +
        '#agy-dock-wrap.open #agy-dock-panel{display:flex;}' +
        '#agy-dock-panel.dark{background:rgba(24,24,27,0.92);color:#e4e4e7;border:1px solid rgba(255,255,255,0.12);border-right:none;}' +
        '#agy-dock-panel.light{background:rgba(255,255,255,0.94);color:#18181b;border:1px solid rgba(0,0,0,0.12);border-right:none;}' +
        '.agy-dock-btn{width:34px;height:34px;border:none;border-radius:8px;background:transparent;color:inherit;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;}' +
        '.agy-dock-btn:hover{background:rgba(128,128,128,0.2);}' +
        '#agy-ws-backdrop{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,0.5);display:none;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;}' +
        '#agy-ws-backdrop.open{display:flex;}' +
        '#agy-ws-modal{width:min(420px,90vw);border-radius:12px;padding:16px;box-shadow:0 16px 40px rgba(0,0,0,0.4);}' +
        '#agy-ws-modal.dark{background:#18181b;color:#f4f4f5;border:1px solid #27272a;}' +
        '#agy-ws-modal.light{background:#ffffff;color:#18181b;border:1px solid #e4e4e7;}' +
        '.agy-ws-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:8px;margin-top:6px;cursor:pointer;font-size:13px;word-break:break-all;}' +
        '.agy-ws-row:hover{background:rgba(128,128,128,0.16);}' +
        '#agy-ws-input-row{display:flex;gap:6px;margin-top:12px;}' +
        '#agy-ws-input{flex:1;padding:8px 10px;border-radius:8px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-size:13px;}' +
        '#agy-ws-add{padding:8px 12px;border-radius:8px;border:none;background:#4f46e5;color:#fff;font-size:13px;cursor:pointer;}';
      (doc.head || doc.documentElement).appendChild(style);
    }

    function svgIcon(pathD) {
      return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + pathD + '</svg>';
    }

    function createDock() {
      if (doc.getElementById('agy-dock-wrap')) return;
      injectStyles();

      var wrap = doc.createElement('div');
      wrap.id = 'agy-dock-wrap';

      var handle = doc.createElement('div');
      handle.id = 'agy-dock-handle';
      handle.title = 'Tablet / S-Pen Quick Dock (Ctrl+Shift+S)';

      var panel = doc.createElement('div');
      panel.id = 'agy-dock-panel';
      panel.className = isDark() ? 'dark' : 'light';

      function addBtn(title, pathD, onClick) {
        var b = doc.createElement('button');
        b.className = 'agy-dock-btn';
        b.type = 'button';
        b.title = title;
        b.innerHTML = svgIcon(pathD);
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          onClick();
        });
        panel.appendChild(b);
      }

      // Workspace Switcher
      addBtn('Workspaces (Ctrl+Shift+W)', '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>', toggleWorkspaceModal);
      // Terminal Toggle (Ctrl+`)
      addBtn('Toggle Terminal (Ctrl+`)', '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>', function () {
        try {
          doc.dispatchEvent(new KeyboardEvent('keydown', { key: '`', code: 'Backquote', ctrlKey: true, bubbles: true }));
        } catch (e) {}
      });
      // Desktop Mode
      addBtn('Desktop Mode (Ctrl+Shift+D)', '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>', function () {
        if (global.Android && typeof global.Android.isDesktopMode === 'function' && typeof global.Android.setDesktopMode === 'function') {
          global.Android.setDesktopMode(!global.Android.isDesktopMode());
          global.location.reload();
        }
      });
      // Fullscreen (F11)
      addBtn('Fullscreen (F11)', '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>', function () {
        if (global.Android && typeof global.Android.toggleFullscreen === 'function') {
          global.Android.toggleFullscreen();
        }
      });
      // Reload
      addBtn('Reload UI', '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>', function () {
        global.location.reload();
      });
      // Hide Dock
      addBtn('Hide Dock (Ctrl+Shift+S)', '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', function () {
        setDockHidden(true);
      });

      wrap.appendChild(handle);
      wrap.appendChild(panel);

      var closeTimer = null;
      function openDock() {
        if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
        panel.className = isDark() ? 'dark' : 'light';
        wrap.classList.add('open');
      }
      function scheduleClose() {
        if (closeTimer) clearTimeout(closeTimer);
        closeTimer = setTimeout(function () { wrap.classList.remove('open'); }, 600);
      }

      wrap.addEventListener('pointerenter', function (e) {
        if (e && (e.pointerType === 'pen' || e.pointerType === 'mouse')) openDock();
      });
      wrap.addEventListener('pointerleave', scheduleClose);
      handle.addEventListener('click', function (e) {
        e.stopPropagation();
        if (wrap.classList.contains('open')) wrap.classList.remove('open');
        else openDock();
      });

      try {
        if (global.localStorage.getItem(DOCK_HIDDEN_KEY) === '1') {
          wrap.style.display = 'none';
        }
      } catch (e) {}

      (doc.body || doc.documentElement).appendChild(wrap);
    }

    function setDockHidden(hidden) {
      var wrap = doc.getElementById('agy-dock-wrap');
      if (wrap) wrap.style.display = hidden ? 'none' : 'flex';
      try { global.localStorage.setItem(DOCK_HIDDEN_KEY, hidden ? '1' : '0'); } catch (e) {}
    }

    function toggleDock() {
      var wrap = doc.getElementById('agy-dock-wrap');
      if (!wrap) return;
      var currentlyHidden = wrap.style.display === 'none';
      setDockHidden(!currentlyHidden);
    }

    function renderWorkspaceModal() {
      var backdrop = doc.getElementById('agy-ws-backdrop');
      if (!backdrop) {
        backdrop = doc.createElement('div');
        backdrop.id = 'agy-ws-backdrop';
        backdrop.addEventListener('click', function (e) {
          if (e.target === backdrop) backdrop.classList.remove('open');
        });
        (doc.body || doc.documentElement).appendChild(backdrop);
      }
      var dark = isDark();
      var list = getWorkspaces();
      backdrop.innerHTML = '';
      var modal = doc.createElement('div');
      modal.id = 'agy-ws-modal';
      modal.className = dark ? 'dark' : 'light';

      var title = doc.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:8px;';
      title.textContent = 'Workspace Switcher';
      modal.appendChild(title);

      list.forEach(function (path) {
        var row = doc.createElement('div');
        row.className = 'agy-ws-row';
        var span = doc.createElement('span');
        span.textContent = path;
        row.appendChild(span);
        row.addEventListener('click', function () {
          if (global.__APP_CONFIG__) global.__APP_CONFIG__.workspaceRoot = path;
          try { if (global.navigator && global.navigator.clipboard) global.navigator.clipboard.writeText(path); } catch (e) {}
          try { doc.dispatchEvent(new CustomEvent('agy:workspace-selected', { detail: { path: path } })); } catch (e) {}
          backdrop.classList.remove('open');
        });
        modal.appendChild(row);
      });

      var inputRow = doc.createElement('div');
      inputRow.id = 'agy-ws-input-row';
      var input = doc.createElement('input');
      input.id = 'agy-ws-input';
      input.placeholder = '/storage/emulated/0/Projects/...';
      var addBtn = doc.createElement('button');
      addBtn.id = 'agy-ws-add';
      addBtn.type = 'button';
      addBtn.textContent = 'Add';
      addBtn.addEventListener('click', function () {
        var v = (input.value || '').trim();
        if (!v) return;
        var cur = getWorkspaces().filter(function (x) { return x !== v; });
        cur.unshift(v);
        saveWorkspaces(cur.slice(0, 8));
        renderWorkspaceModal();
      });
      inputRow.appendChild(input);
      inputRow.appendChild(addBtn);
      modal.appendChild(inputRow);

      backdrop.appendChild(modal);
      return backdrop;
    }

    function toggleWorkspaceModal() {
      var backdrop = renderWorkspaceModal();
      backdrop.classList.toggle('open');
    }

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', createDock, { once: true });
    } else {
      createDock();
    }

    global.__agTabletDock = {
      toggleDock: toggleDock,
      toggleWorkspaceModal: toggleWorkspaceModal
    };
  } catch (e) {}
}

/**
 * patches/web_optimizations/public-api.js - install and expose.
 */
var global = window;

if (global.__AG_WEB_OPTIMIZATIONS__) return;
global.__AG_WEB_OPTIMIZATIONS__ = true;

var doc = global.document;
if (!doc) return;

installTaps(doc);
installViewport(global, doc);
installGpu(doc);
installKeyboard(global, doc);
installTabletDock(global, doc);

global.__agWebOptimizations = {
  installed: true,
  toggleDock: function () {
    if (global.__agTabletDock) global.__agTabletDock.toggleDock();
  },
  toggleWorkspaceModal: function () {
    if (global.__agTabletDock) global.__agTabletDock.toggleWorkspaceModal();
  }
};


})();
