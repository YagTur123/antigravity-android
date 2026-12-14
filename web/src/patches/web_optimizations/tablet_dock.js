/**
 * patches/web_optimizations/tablet_dock.js - lightweight, theme-aware S-Pen /
 * mouse hover dock and quick workspace switcher for tablet & DeX workflows.
 */
'use strict';

function installTabletDock(global, doc) {
  try {
    if (!global || !doc) return;
    if (global.__agTabletDock && global.__agTabletDock._installed) return;

    var DOCK_HIDDEN_KEY = 'ag_dock_hidden';
    var WORKSPACES_KEY = 'ag_recent_workspaces';
    var QUICK_BAR_KEY = 'ag_quick_bar';
    var DEFAULT_WORKSPACES = [
      '/storage/emulated/0',
      '/data/data/com.termux/files/home'
    ];
    var isComposing = false;
    var pendingSlashTimer = null;
    var activeDirRestore = null;
    var activeDirTimer = null;
    var statusPingCtrl = null;
    var statusPingTimer = null;
    var spenNearTimer = null;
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

    function hasNative(name) {
      var a = global.Android;
      return Boolean(a && (typeof a[name] === 'function' || typeof a[name + 'Auth'] === 'function'));
    }

    function getAppVerLabel() {
      try {
        if (global.Android && typeof global.Android.getAppVersion === 'function') {
          var v = global.Android.getAppVersion();
          if (v) return 'v' + String(v).replace(/^v/i, '');
        }
      } catch (e) {}
      return 'v2.40.1';
    }

    function parseBgDark(el) {
      if (!el) return null;
      var bg = global.getComputedStyle(el).backgroundColor || '';
      var m = bg.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/i);
      if (!m) return null;
      var alpha = 1;
      if (m[4] !== undefined) {
        alpha = m[4].indexOf('%') !== -1 ? (parseFloat(m[4]) / 100) : parseFloat(m[4]);
      }
      if (isNaN(alpha) || alpha <= 0.05) return null;
      return (0.299 * parseFloat(m[1]) + 0.587 * parseFloat(m[2]) + 0.114 * parseFloat(m[3])) < 128;
    }

    function isDark() {
      try {
        var htmlDark = parseBgDark(doc.documentElement);
        if (htmlDark !== null) return htmlDark;
        var bodyDark = parseBgDark(doc.body);
        if (bodyDark !== null) return bodyDark;
        if (global.__AG_RESOLVED_THEME__) return global.__AG_RESOLVED_THEME__ === 'dark';
        if (doc.documentElement && doc.documentElement.classList && doc.documentElement.classList.contains('dark')) return true;
      } catch (e) {}
      return true;
    }

    function safeCopyText(text) {
      try {
        if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
          var p = global.navigator.clipboard.writeText(text);
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      } catch (e) {}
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
        '#agy-dock-wrap{position:fixed;right:0;top:50%;transform:translateY(-50%);z-index:2147483000;display:flex;align-items:center;font-family:system-ui,-apple-system,sans-serif;opacity:0;pointer-events:none;transition:opacity .2s ease;}' +
        '#agy-dock-wrap.spen-near,#agy-dock-wrap.open{opacity:1;pointer-events:auto;}' +
        '#agy-dock-handle{width:12px;height:68px;border-radius:8px 0 0 8px;background:rgba(99,102,241,0.65);cursor:pointer;transition:width .15s,background .15s;}' +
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
        '#agy-ws-add{padding:8px 12px;border-radius:8px;border:none;background:#4f46e5;color:#fff;font-size:13px;cursor:pointer;}' +
        'html[data-agy-mode="touch"] #agy-dock-handle{width:14px;height:68px;}' +
        'html[data-agy-mode="spen"] #agy-dock-handle{width:10px;height:64px;background:rgba(99,102,241,0.65);}' +
        '#agy-mode-popover{position:fixed;right:52px;top:50%;transform:translateY(-50%);z-index:2147483050;width:240px;padding:12px;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,0.38);display:none;flex-direction:column;gap:10px;font-family:system-ui,-apple-system,sans-serif;font-size:12px;}' +
        '#agy-mode-popover.open{display:flex;}' +
        '#agy-mode-popover.dark{background:#18181b;color:#f4f4f5;border:1px solid #27272a;}' +
        '#agy-mode-popover.light{background:#ffffff;color:#18181b;border:1px solid #e4e4e7;}' +
        '.agy-mode-pills{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;}' +
        '.agy-mode-pill{padding:6px 8px;border-radius:8px;border:1px solid rgba(128,128,128,0.3);background:transparent;color:inherit;cursor:pointer;font-size:12px;}' +
        '.agy-mode-pill.active{background:#4f46e5;border-color:#4f46e5;color:#fff;font-weight:600;}' +
        '.agy-ws-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border-radius:999px;background:rgba(79,70,229,0.16);color:inherit;font-size:11px;margin-bottom:8px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
        '#agy-ws-pick{padding:8px 12px;border-radius:8px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-size:13px;cursor:pointer;width:100%;margin-top:10px;text-align:center;}' +
        '#agy-quick-bar{position:fixed;top:10px;right:56px;z-index:2147482950;display:none;align-items:center;gap:6px;padding:6px 8px;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,0.3);backdrop-filter:blur(10px);font-family:system-ui,-apple-system,sans-serif;}' +
        '#agy-quick-bar.open{display:flex;}' +
        '#agy-quick-bar.dark{background:rgba(24,24,27,0.9);color:#f4f4f5;border:1px solid rgba(255,255,255,0.12);}' +
        '#agy-quick-bar.light{background:rgba(255,255,255,0.94);color:#18181b;border:1px solid rgba(0,0,0,0.12);}' +
        '.agy-qb-btn{padding:5px 10px;border-radius:999px;border:1px solid rgba(128,128,128,0.28);background:transparent;color:inherit;font-size:12px;font-weight:500;cursor:pointer;}' +
        '.agy-qb-btn:active{background:#4f46e5;border-color:#4f46e5;color:#fff;}' +
        '#agy-status-backdrop{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,0.5);display:none;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;}' +
        '#agy-status-backdrop.open{display:flex;}' +
        '#agy-status-modal{width:min(380px,90vw);border-radius:12px;padding:16px;box-shadow:0 16px 40px rgba(0,0,0,0.4);font-size:13px;}' +
        '#agy-status-modal.dark{background:#18181b;color:#f4f4f5;border:1px solid #27272a;}' +
        '#agy-status-modal.light{background:#ffffff;color:#18181b;border:1px solid #e4e4e7;}' +
        '.agy-st-row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(128,128,128,0.15);}' +
        '#agy-chat-backdrop{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,0.5);display:none;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;}' +
        '#agy-chat-backdrop.open{display:flex;}' +
        '#agy-chat-modal{width:min(400px,90vw);border-radius:12px;padding:16px;box-shadow:0 16px 40px rgba(0,0,0,0.4);display:flex;flex-direction:column;gap:8px;font-size:13px;}' +
        '#agy-chat-modal.dark{background:#18181b;color:#f4f4f5;border:1px solid #27272a;}' +
        '#agy-chat-modal.light{background:#ffffff;color:#18181b;border:1px solid #e4e4e7;}' +
        '.agy-chat-btn{padding:10px 12px;border-radius:8px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-size:13px;cursor:pointer;text-align:left;}' +
        '.agy-chat-btn:active{background:rgba(79,70,229,0.2);}' +
        'html[data-agy-mode="phone"] #agy-dock-wrap{display:none !important;}';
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
      // Input Mode & Display
      addBtn('Giriş Modu & Görünüm (Ctrl+Shift+M)', '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M7 20h10"/><path d="M9 16v4"/><path d="M15 16v4"/>', toggleModePopover);
      // Engine Status HUD
      addBtn('Motor Durumu (Ctrl+Shift+I)', '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>', toggleStatusModal);
      // Old Chats Import / Export
      addBtn('Eski Sohbetler & Yedek', '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>', toggleChatTransferModal);
      // Terminal Toggle (Ctrl+`)
      addBtn('Toggle Terminal (Ctrl+`)', '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>', function () {
        try {
          doc.dispatchEvent(new KeyboardEvent('keydown', { key: '`', code: 'Backquote', ctrlKey: true, bubbles: true }));
        } catch (e) {}
      });
      // Desktop Mode
      addBtn('Desktop Mode (Ctrl+Shift+D)', '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>', function () {
        if (hasNative('isDesktopMode') && hasNative('setDesktopMode')) {
          callNative('setDesktopMode', !callNative('isDesktopMode'));
          global.location.reload();
        }
      });
      // Fullscreen (F11)
      addBtn('Fullscreen (F11)', '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>', function () {
        callNative('toggleFullscreen');
      });
      // Reload
      addBtn('Reload UI', '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>', function () {
        global.location.reload();
      });
      // Close Dock Panel
      addBtn('Dock\'u Kapat', '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', function () {
        wrap.classList.remove('open');
      });

      wrap.appendChild(handle);
      wrap.appendChild(panel);

      function openDock() {
        panel.className = isDark() ? 'dark' : 'light';
        wrap.classList.add('open');
      }
      function showSpenNear() {
        wrap.classList.add('spen-near');
        if (spenNearTimer) clearTimeout(spenNearTimer);
        spenNearTimer = setTimeout(function () {
          spenNearTimer = null;
          if (!wrap.classList.contains('open')) {
            wrap.classList.remove('spen-near');
          }
        }, 4000);
      }

      function onDocPointerMove(e) {
        if (e && e.pointerType === 'pen') showSpenNear();
      }

      function onDocPointerDown(e) {
        if (e && e.pointerType === 'pen') showSpenNear();
        var t = e && e.target;
        var pop = doc.getElementById('agy-mode-popover');
        if (pop && pop.classList.contains('open')) {
          if (!pop.contains(t) && !wrap.contains(t)) {
            pop.classList.remove('open');
          }
        }
        if (wrap.classList.contains('open')) {
          if (!wrap.contains(t) && !(pop && pop.contains(t))) {
            wrap.classList.remove('open');
          }
        }
      }

      doc.addEventListener('pointermove', onDocPointerMove, { capture: true, passive: true });
      doc.addEventListener('pointerdown', onDocPointerDown, { capture: true, passive: true });
      wrap._agyCleanupListeners = function () {
        doc.removeEventListener('pointermove', onDocPointerMove, true);
        doc.removeEventListener('pointerdown', onDocPointerDown, true);
      };

      handle.addEventListener('pointerenter', function (e) {
        if (e && e.pointerType === 'pen') openDock();
      });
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
      title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:6px;';
      title.textContent = 'Workspace Switcher';
      modal.appendChild(title);

      var curRoot = (global.__APP_CONFIG__ && global.__APP_CONFIG__.workspaceRoot) || list[0] || '';
      if (curRoot) {
        var chip = doc.createElement('div');
        chip.className = 'agy-ws-chip';
        chip.textContent = 'Aktif: ' + (curRoot.split('/').pop() || curRoot);
        modal.appendChild(chip);
      }

      list.forEach(function (path) {
        var row = doc.createElement('div');
        row.className = 'agy-ws-row';
        var span = doc.createElement('span');
        span.textContent = path;
        row.appendChild(span);
        row.addEventListener('click', function () {
          if (global.__APP_CONFIG__) global.__APP_CONFIG__.workspaceRoot = path;
          safeCopyText(path);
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

      if (hasNative('openDirectoryPicker')) {
        var pickBtn = doc.createElement('button');
        pickBtn.id = 'agy-ws-pick';
        pickBtn.type = 'button';
        pickBtn.textContent = '📁 Android Klasör Seç';
        pickBtn.addEventListener('click', function () {
          if (activeDirRestore) activeDirRestore();
          var prevCb = global.__onDirectoryPicked;
          var wrapped;
          var restore = function () {
            if (activeDirTimer) {
              clearTimeout(activeDirTimer);
              activeDirTimer = null;
            }
            if (global.__onDirectoryPicked === wrapped) {
              global.__onDirectoryPicked = prevCb;
            }
            if (activeDirRestore === restore) {
              activeDirRestore = null;
            }
          };
          wrapped = function (pickedPath) {
            restore();
            try { handleDockDirectoryPicked(pickedPath); } catch (e) {}
          };
          activeDirRestore = restore;
          global.__onDirectoryPicked = wrapped;
          activeDirTimer = setTimeout(restore, 120000);
          try {
            callNative('openDirectoryPicker');
          } catch (e) {
            restore();
          }
        });
        modal.appendChild(pickBtn);
      }

      backdrop.appendChild(modal);
      return backdrop;
    }

    function toggleWorkspaceModal() {
      var backdrop = renderWorkspaceModal();
      backdrop.classList.toggle('open');
    }

    function renderModePopover() {
      var pop = doc.getElementById('agy-mode-popover');
      if (!pop) {
        pop = doc.createElement('div');
        pop.id = 'agy-mode-popover';
        (doc.body || doc.documentElement).appendChild(pop);
      }
      var ui = global.__agTabletUi;
      var st = ui ? ui.getState() : { mode: 'touch', override: 'auto', autoHideHeader: true, amoled: false };
      pop.className = (pop.classList.contains('open') ? 'open ' : '') + (isDark() ? 'dark' : 'light');
      pop.innerHTML = '';

      var hdr = doc.createElement('div');
      hdr.style.cssText = 'font-weight:600;font-size:13px;';
      hdr.textContent = 'Giriş Modu (' + st.mode.toUpperCase() + ')';
      pop.appendChild(hdr);

      var pills = doc.createElement('div');
      pills.className = 'agy-mode-pills';
      [['auto', 'Otomatik'], ['tablet', 'Tablet'], ['keyboard', 'Klavye']].forEach(function (item) {
        var btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'agy-mode-pill' + (st.override === item[0] ? ' active' : '');
        btn.textContent = item[1];
        btn.addEventListener('click', function () {
          if (ui) ui.setModeOverride(item[0]);
          renderModePopover();
        });
        pills.appendChild(btn);
      });
      pop.appendChild(pills);

      function addToggle(labelText, checked, onChange) {
        var row = doc.createElement('label');
        row.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;';
        var cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.addEventListener('change', function () { onChange(cb.checked); });
        var txt = doc.createElement('span');
        txt.textContent = labelText;
        row.appendChild(cb);
        row.appendChild(txt);
        pop.appendChild(row);
      }

      addToggle('Üst çubuğu kaydırınca gizle', st.autoHideHeader, function (v) {
        if (ui) ui.setAutoHideHeader(v);
      });
      addToggle('AMOLED Siyah (OLED)', Boolean(st.amoled), function (v) {
        if (ui) ui.setAmoled(v);
      });
      addToggle('Hızlı Slash Çubuğu', isQuickBarEnabled(), function (v) {
        setQuickBarVisible(v);
      });
      var bgNotify = true;
      try { bgNotify = global.localStorage.getItem('ag_bg_notify') !== '0'; } catch (e) {}
      addToggle('Arka plan bildirimleri', bgNotify, function (v) {
        try { global.localStorage.setItem('ag_bg_notify', v ? '1' : '0'); } catch (e) {}
      });

      return pop;
    }

    function toggleModePopover() {
      var pop = renderModePopover();
      pop.classList.toggle('open');
    }

    function isQuickBarEnabled() {
      try { return global.localStorage.getItem(QUICK_BAR_KEY) === '1'; } catch (e) { return false; }
    }

    function performInsertSlash(el, cmd) {
      if (!el || !doc.contains(el)) return;
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        var val = el.value || '';
        var start = typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
        var end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
        var needSpace = start > 0 && !/\s$/.test(val.slice(0, start));
        var insertText = (needSpace ? ' ' : '') + cmd + ' ';
        if (typeof el.setRangeText === 'function') {
          el.setRangeText(insertText, start, end, 'end');
        } else {
          var proto = el.tagName === 'INPUT'
            ? (global.HTMLInputElement && global.HTMLInputElement.prototype)
            : (global.HTMLTextAreaElement && global.HTMLTextAreaElement.prototype);
          var desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
          var next = val.slice(0, start) + insertText + val.slice(end);
          if (desc && desc.set) desc.set.call(el, next);
          else el.value = next;
          if (typeof el.setSelectionRange === 'function') {
            var pos = start + insertText.length;
            el.setSelectionRange(pos, pos);
          }
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (el.isContentEditable) {
        try {
          var sel = global.getSelection && global.getSelection();
          if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
            doc.execCommand('insertText', false, cmd + ' ');
          } else {
            var range = doc.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            if (sel) {
              sel.removeAllRanges();
              sel.addRange(range);
            }
            doc.execCommand('insertText', false, cmd + ' ');
          }
        } catch (e) {}
      }
    }

    function insertSlashCommand(cmd) {
      if (cmd === 'Esc') {
        try {
          doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        } catch (e) {}
        return;
      }
      var el = doc.activeElement;
      if (!el || (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT' && !el.isContentEditable)) {
        el = doc.querySelector('textarea, [contenteditable="true"]');
      }
      if (!el) return;
      if (isComposing) {
        if (pendingSlashTimer) {
          clearTimeout(pendingSlashTimer);
          pendingSlashTimer = null;
        }
        var fired = false;
        var runAfter = function () {
          if (fired) return;
          fired = true;
          doc.removeEventListener('compositionend', runAfter, true);
          if (pendingSlashTimer) {
            clearTimeout(pendingSlashTimer);
            pendingSlashTimer = null;
          }
          isComposing = false;
          performInsertSlash(el, cmd);
        };
        doc.addEventListener('compositionend', runAfter, true);
        pendingSlashTimer = setTimeout(runAfter, 160);
        return;
      }
      performInsertSlash(el, cmd);
    }

    function renderQuickBar() {
      var bar = doc.getElementById('agy-quick-bar');
      if (!bar) {
        bar = doc.createElement('div');
        bar.id = 'agy-quick-bar';
        ['/plan', '/goal', '/grill-me', '/compact', 'Esc'].forEach(function (cmd) {
          var b = doc.createElement('button');
          b.type = 'button';
          b.className = 'agy-qb-btn';
          b.textContent = cmd;
          b.addEventListener('click', function () { insertSlashCommand(cmd); });
          bar.appendChild(b);
        });
        (doc.body || doc.documentElement).appendChild(bar);
      }
      bar.className = (isQuickBarEnabled() ? 'open ' : '') + (isDark() ? 'dark' : 'light');
    }

    function setQuickBarVisible(visible) {
      try { global.localStorage.setItem(QUICK_BAR_KEY, visible ? '1' : '0'); } catch (e) {}
      renderQuickBar();
    }

    function toggleStatusModal() {
      var backdrop = doc.getElementById('agy-status-backdrop');
      if (!backdrop) {
        backdrop = doc.createElement('div');
        backdrop.id = 'agy-status-backdrop';
        backdrop.addEventListener('click', function (e) {
          if (e.target === backdrop) backdrop.classList.remove('open');
        });
        (doc.body || doc.documentElement).appendChild(backdrop);
      }
      if (backdrop.classList.contains('open')) {
        backdrop.classList.remove('open');
        return;
      }
      var ui = global.__agTabletUi;
      var st = ui ? ui.getState() : { mode: 'touch', compact: false, env: {} };
      var dark = isDark();
      backdrop.innerHTML = '';
      var modal = doc.createElement('div');
      modal.id = 'agy-status-modal';
      modal.className = dark ? 'dark' : 'light';

      var title = doc.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:10px;';
      title.textContent = 'Antigravity Engine HUD';
      modal.appendChild(title);

      var rows = [
        ['App Sürümü', getAppVerLabel() + ' (S25 & Tablet)'],
        ['Core Motor', 'v2.40.0 (Local ARM64)'],
        ['Giriş Modu', st.mode.toUpperCase() + (st.compact ? ' • Kompakt' : '')],
        ['Ekran', global.innerWidth + ' x ' + global.innerHeight + ' px'],
        ['DeX / Klavye', ((st.env && st.env.dex) ? 'DeX' : 'Tablet') + ' / ' + ((st.env && st.env.hardKeyboard) ? 'Fiziksel' : 'Sanal')]
      ];
      rows.forEach(function (r) {
        var row = doc.createElement('div');
        row.className = 'agy-st-row';
        var labelSpan = doc.createElement('span');
        labelSpan.style.opacity = '0.7';
        labelSpan.textContent = r[0];
        var valStrong = doc.createElement('strong');
        valStrong.textContent = String(r[1]);
        row.appendChild(labelSpan);
        row.appendChild(valStrong);
        modal.appendChild(row);
      });

      var pingRow = doc.createElement('div');
      pingRow.className = 'agy-st-row';
      var pingLbl = doc.createElement('span');
      pingLbl.style.opacity = '0.7';
      pingLbl.textContent = 'Yerel Ping';
      var pingVal = doc.createElement('strong');
      pingVal.id = 'agy-ping-val';
      pingVal.textContent = 'Ölçülüyor...';
      pingRow.appendChild(pingLbl);
      pingRow.appendChild(pingVal);
      modal.appendChild(pingRow);

      backdrop.appendChild(modal);
      backdrop.classList.add('open');

      if (statusPingTimer) {
        clearTimeout(statusPingTimer);
        statusPingTimer = null;
      }
      if (statusPingCtrl) {
        try { statusPingCtrl.abort(); } catch (e) {}
        statusPingCtrl = null;
      }
      var t0 = Date.now();
      var ctrl = typeof global.AbortController === 'function' ? new global.AbortController() : null;
      statusPingCtrl = ctrl;
      var fetchOpts = { method: 'HEAD', cache: 'no-store' };
      if (ctrl) {
        fetchOpts.signal = ctrl.signal;
        statusPingTimer = setTimeout(function () {
          statusPingTimer = null;
          try { ctrl.abort(); } catch (e) {}
        }, 3000);
      }
      global.fetch(global.location.origin + '/', fetchOpts)
        .then(function () {
          if (statusPingTimer) { clearTimeout(statusPingTimer); statusPingTimer = null; }
          if (statusPingCtrl === ctrl) statusPingCtrl = null;
          var el = doc.getElementById('agy-ping-val');
          if (el) el.textContent = (Date.now() - t0) + ' ms (Canlı)';
        })
        .catch(function () {
          if (statusPingTimer) { clearTimeout(statusPingTimer); statusPingTimer = null; }
          if (statusPingCtrl === ctrl) statusPingCtrl = null;
          var el = doc.getElementById('agy-ping-val');
          if (el) el.textContent = (Date.now() - t0) + ' ms';
        });
    }

    function toggleChatTransferModal() {
      var backdrop = doc.getElementById('agy-chat-backdrop');
      if (!backdrop) {
        backdrop = doc.createElement('div');
        backdrop.id = 'agy-chat-backdrop';
        backdrop.addEventListener('click', function (e) {
          if (e.target === backdrop) backdrop.classList.remove('open');
        });
        (doc.body || doc.documentElement).appendChild(backdrop);
      }
      if (backdrop.classList.contains('open')) {
        backdrop.classList.remove('open');
        return;
      }
      backdrop.innerHTML = '';
      var modal = doc.createElement('div');
      modal.id = 'agy-chat-modal';
      modal.className = isDark() ? 'dark' : 'light';

      var title = doc.createElement('div');
      title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:4px;';
      title.textContent = 'Eski Sohbetler & Yedek';
      modal.appendChild(title);

      var statusLine = doc.createElement('div');
      statusLine.id = 'agy-chat-status';
      statusLine.style.cssText = 'font-size:12px;opacity:0.78;margin-bottom:4px;';
      statusLine.textContent = 'PC (~/.gemini/antigravity), Termux veya yedek .zip/.db/.pb dosyalarını aktarabilirsiniz.';
      modal.appendChild(statusLine);

      function addAction(label, fn) {
        var b = doc.createElement('button');
        b.type = 'button';
        b.className = 'agy-chat-btn';
        b.textContent = label;
        b.addEventListener('click', fn);
        modal.appendChild(b);
      }

      addAction('🔄 Termux\'tan Otomatik Aktar (Sohbet + Skill + MCP)', function () {
        if (hasNative('syncFromTermux')) {
          statusLine.textContent = 'Termux verileri (/storage/emulated/0/AntigravitySync) aktarılıyor...';
          callNative('syncFromTermux');
        }
      });
      addAction('📁 Klasörden İçe Aktar (PC / Termux)', function () {
        if (hasNative('importChatsFromFolder')) {
          statusLine.textContent = 'Klasör seçiliyor...';
          callNative('importChatsFromFolder');
        }
      });
      addAction('🗜️ Dosyadan İçe Aktar (.zip / .db / .pb)', function () {
        if (hasNative('importChatsFromFile')) {
          statusLine.textContent = 'Dosya seçiliyor...';
          callNative('importChatsFromFile');
        }
      });
      addAction('📤 Sohbetleri Yedekle (.zip)', function () {
        if (hasNative('exportChatsBackup')) {
          statusLine.textContent = 'Yedek oluşturuluyor...';
          callNative('exportChatsBackup');
        }
      });

      backdrop.appendChild(modal);
      backdrop.classList.add('open');
    }

    var prevTransferCb = (typeof global.__onChatTransferDone === 'function' && !global.__onChatTransferDone.__agyDockWrapped)
      ? global.__onChatTransferDone
      : null;

    function onChatTransferDoneHandler(rawRes) {
      var res = rawRes;
      if (typeof res === 'string') {
        try { res = JSON.parse(res); } catch (e) { res = null; }
      }
      var stEl = doc.getElementById('agy-chat-status');
      if (!res || !res.ok) {
        var errMsg = (res && res.error) ? String(res.error) : 'İşlem başarısız.';
        if (stEl) stEl.textContent = 'Hata: ' + errMsg;
        if (global.__agTabletUi && typeof global.__agTabletUi.showToast === 'function') {
          global.__agTabletUi.showToast(errMsg);
        }
      } else {
        var msg;
        if (res.mode === 'export') {
          msg = 'Yedek kaydedildi (' + (res.files || 0) + ' dosya): ' + (res.path || '');
        } else {
          msg = (res.imported || 0) + ' dosya içe aktarıldı' + (res.skipped ? ' (' + res.skipped + ' mevcut atlandı)' : '') + '.';
        }
        if (stEl) stEl.textContent = msg;
        if (global.__agTabletUi && typeof global.__agTabletUi.showToast === 'function') {
          global.__agTabletUi.showToast(res.mode === 'export' ? 'Yedek kaydedildi' : ((res.imported || 0) + ' sohbet aktarıldı'));
        }
      }
      if (typeof prevTransferCb === 'function') {
        try { prevTransferCb.call(this, rawRes); } catch (e) {}
      }
    }
    onChatTransferDoneHandler.__agyDockWrapped = true;
    global.__onChatTransferDone = onChatTransferDoneHandler;

    function handleDockDirectoryPicked(pickedPath) {
      if (!pickedPath) return;
      var cur = getWorkspaces().filter(function (x) { return x !== pickedPath; });
      cur.unshift(pickedPath);
      saveWorkspaces(cur.slice(0, 8));
      if (global.__APP_CONFIG__) global.__APP_CONFIG__.workspaceRoot = pickedPath;
      safeCopyText(pickedPath);
      try { doc.dispatchEvent(new CustomEvent('agy:workspace-selected', { detail: { path: pickedPath } })); } catch (e) {}
      var ws = doc.getElementById('agy-ws-backdrop');
      if (ws) ws.classList.remove('open');
      if (global.__agTabletUi && typeof global.__agTabletUi.showToast === 'function') {
        global.__agTabletUi.showToast('Workspace: ' + (pickedPath.split('/').pop() || pickedPath));
      }
    }

    function onCompositionStart() { isComposing = true; }
    function onCompositionEnd() { isComposing = false; }

    doc.addEventListener('compositionstart', onCompositionStart, { capture: true, passive: true });
    doc.addEventListener('compositionend', onCompositionEnd, { capture: true, passive: true });
    doc.addEventListener('focusout', onCompositionEnd, { capture: true, passive: true });

    function initDockAndBar() {
      if (tornDown) return;
      createDock();
      renderQuickBar();
    }

    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', initDockAndBar, { once: true });
    } else {
      initDockAndBar();
    }

    function teardown() {
      if (tornDown) return;
      tornDown = true;
      if (activeDirRestore) activeDirRestore();
      if (pendingSlashTimer) { clearTimeout(pendingSlashTimer); pendingSlashTimer = null; }
      if (spenNearTimer) { clearTimeout(spenNearTimer); spenNearTimer = null; }
      if (statusPingTimer) { clearTimeout(statusPingTimer); statusPingTimer = null; }
      if (statusPingCtrl) { try { statusPingCtrl.abort(); } catch (e) {} statusPingCtrl = null; }
      var wrap = doc.getElementById('agy-dock-wrap');
      if (wrap && wrap._agyCleanupListeners) wrap._agyCleanupListeners();
      doc.removeEventListener('DOMContentLoaded', initDockAndBar);
      doc.removeEventListener('compositionstart', onCompositionStart, true);
      doc.removeEventListener('compositionend', onCompositionEnd, true);
      doc.removeEventListener('focusout', onCompositionEnd, true);
      if (global.__onChatTransferDone === onChatTransferDoneHandler) {
        global.__onChatTransferDone = prevTransferCb || undefined;
      }
      if (global.__agTabletDock) global.__agTabletDock._installed = false;
    }

    global.__agTabletDock = {
      _installed: true,
      teardown: teardown,
      toggleDock: toggleDock,
      toggleWorkspaceModal: toggleWorkspaceModal,
      toggleModePopover: toggleModePopover,
      toggleStatusModal: toggleStatusModal,
      setQuickBarVisible: setQuickBarVisible
    };
  } catch (e) {}
}
