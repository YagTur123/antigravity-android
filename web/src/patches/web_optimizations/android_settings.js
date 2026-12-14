/**
 * patches/web_optimizations/android_settings.js - adds a dedicated "Android"
 * tab inside Antigravity's native Settings navigation without polluting
 * Yhoanes v2.40.0 sections (#agy-application-settings-anchor) or official tabs
 * (App, Customizations, Automations, Browser, Developer, Running, Jetski Chat, Language).
 */
'use strict';

function installAndroidSettings(global, doc) {
  try {
    if (!global || !doc) return;
    if (global.__agAndroidSettings && global.__agAndroidSettings.__installed) return;

    var NAV_LABELS = {
      'App': true,
      'Application': true,
      'Customizations': true,
      'Automations': true,
      'Browser': true,
      'Developer': true,
      'Running': true,
      'Jetski Chat': true,
      'Language': true,
      'General': true,
      'Appearance': true,
      'Notifications': true,
      'Account': true,
      'Models': true
    };
    var hasOwn = Object.prototype.hasOwnProperty;
    var activePaneCtx = null;
    var activePingCtrl = null;
    var activePingTimer = null;
    var activeHubCtrl = null;
    var activeHubTimer = null;
    var vpRafId = 0;
    var scanTimer = null;
    var domObserver = null;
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

    function getVersionLabel() {
      var appVer = 'v2.40.1';
      try {
        if (global.Android && typeof global.Android.getAppVersion === 'function') {
          var v = global.Android.getAppVersion();
          if (v) appVer = 'v' + String(v).replace(/^v/i, '');
        }
      } catch (e) {}
      return 'App ' + appVer + ' • Core v2.40.0';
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

    function injectStyles() {
      if (doc.getElementById('agy-native-settings-style')) return;
      var style = doc.createElement('style');
      style.id = 'agy-native-settings-style';
      style.textContent =
        '#agy-settings-nav-btn.agy-nav-active{background:rgba(128,128,128,0.2) !important;font-weight:600;}' +
        '#agy-native-settings-pane{display:none;flex-direction:column;gap:16px;overflow-y:auto;padding:20px;box-sizing:border-box;z-index:2147482800;}' +
        '#agy-native-settings-pane.open{display:flex;}' +
        '#agy-native-settings-pane.dark{background:#09090b;color:#f4f4f5;}' +
        '#agy-native-settings-pane.light{background:#ffffff;color:#18181b;}' +
        '.agy-pane-hdr{display:flex;align-items:center;gap:10px;padding-bottom:12px;border-bottom:1px solid rgba(128,128,128,0.2);font-size:16px;font-weight:600;}' +
        '.agy-pane-back{padding:4px 8px;border-radius:6px;border:1px solid rgba(128,128,128,0.28);background:transparent;color:inherit;font-size:12px;cursor:pointer;}' +
        '.agy-set-group{display:flex;flex-direction:column;gap:8px;}' +
        '.agy-set-heading{font-size:13px;font-weight:600;letter-spacing:0.01em;opacity:0.9;}' +
        '.agy-set-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid rgba(128,128,128,0.12);}' +
        '.agy-set-meta{display:flex;flex-direction:column;gap:2px;min-width:0;}' +
        '.agy-set-title{font-size:13px;font-weight:500;}' +
        '.agy-set-desc{font-size:12px;opacity:0.62;line-height:1.35;}' +
        '.agy-sw{position:relative;width:36px;height:20px;border-radius:999px;border:1px solid rgba(128,128,128,0.35);background:rgba(128,128,128,0.22);cursor:pointer;flex-shrink:0;transition:background .15s,border-color .15s;padding:0;}' +
        '.agy-sw::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:999px;background:currentColor;opacity:0.85;transition:transform .15s;}' +
        '.agy-sw.on{background:rgba(128,128,128,0.42);border-color:rgba(128,128,128,0.7);}' +
        '.agy-sw.on::after{transform:translateX(16px);opacity:1;}' +
        '.agy-set-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:4px;}' +
        '.agy-set-btn{padding:6px 11px;border-radius:6px;border:1px solid rgba(128,128,128,0.28);background:transparent;color:inherit;font-size:12px;font-weight:500;cursor:pointer;}' +
        '.agy-set-btn:active{background:rgba(128,128,128,0.18);}' +
        '.agy-seg{display:inline-flex;border:1px solid rgba(128,128,128,0.28);border-radius:6px;overflow:hidden;flex-shrink:0;}' +
        '.agy-seg-btn{padding:4px 9px;border:none;background:transparent;color:inherit;font-size:11px;cursor:pointer;opacity:0.7;}' +
        '.agy-seg-btn.active{background:rgba(128,128,128,0.24);opacity:1;font-weight:600;}' +
        '.agy-badges{display:flex;flex-wrap:wrap;gap:6px;padding-top:2px;}' +
        '.agy-badge{display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:500;border:1px solid rgba(128,128,128,0.28);opacity:0.85;}' +
        '.agy-badge.ok{border-color:rgba(34,197,94,0.5);background:rgba(34,197,94,0.14);opacity:1;}' +
        '.agy-badge.warn{border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.12);}' +
        '.agy-badge-dot{width:6px;height:6px;border-radius:999px;background:currentColor;}';
      (doc.head || doc.documentElement).appendChild(style);
    }

    function makeSwitch(initial, onToggle) {
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-sw' + (initial ? ' on' : '');
      btn.setAttribute('role', 'switch');
      btn.setAttribute('aria-checked', initial ? 'true' : 'false');
      btn.addEventListener('click', function () {
        var next = !btn.classList.contains('on');
        btn.classList.toggle('on', next);
        btn.setAttribute('aria-checked', next ? 'true' : 'false');
        onToggle(next);
      });
      return btn;
    }

    function makeRow(title, desc, control) {
      var row = doc.createElement('div');
      row.className = 'agy-set-row';
      var meta = doc.createElement('div');
      meta.className = 'agy-set-meta';
      var t = doc.createElement('div');
      t.className = 'agy-set-title';
      t.textContent = title;
      meta.appendChild(t);
      if (desc) {
        var d = doc.createElement('div');
        d.className = 'agy-set-desc';
        d.textContent = desc;
        meta.appendChild(d);
      }
      row.appendChild(meta);
      if (control) row.appendChild(control);
      return row;
    }

    function makeBtn(label, onClick) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'agy-set-btn';
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    }

    function abortActiveProbes() {
      if (activePingTimer) { clearTimeout(activePingTimer); activePingTimer = null; }
      if (activePingCtrl) { try { activePingCtrl.abort(); } catch (e) {} activePingCtrl = null; }
      if (activeHubTimer) { clearTimeout(activeHubTimer); activeHubTimer = null; }
      if (activeHubCtrl) { try { activeHubCtrl.abort(); } catch (e) {} activeHubCtrl = null; }
    }

    function positionPane() {
      if (!activePaneCtx) return;
      var pane = doc.getElementById('agy-native-settings-pane');
      if (!pane || !pane.classList.contains('open')) return;
      var vv = global.visualViewport;
      var vpWidth = (vv && vv.width) ? vv.width : global.innerWidth;
      var vpHeight = (vv && vv.height) ? vv.height : global.innerHeight;
      var vpTop = (vv && vv.offsetTop) ? vv.offsetTop : 0;
      var vpLeft = (vv && vv.offsetLeft) ? vv.offsetLeft : 0;
      var settingsRoot = activePaneCtx.settingsRoot;
      var navList = activePaneCtx.navList;
      var isPhone = activePaneCtx.isPhone;
      var rect = (settingsRoot && doc.contains(settingsRoot))
        ? settingsRoot.getBoundingClientRect()
        : { top: vpTop, left: vpLeft, width: vpWidth, height: vpHeight, right: vpLeft + vpWidth };
      var navRect = (navList && doc.contains(navList))
        ? navList.getBoundingClientRect()
        : { right: 0, width: 0 };
      var sideBySide = !isPhone && navRect.width > 0 && navRect.width < rect.width * 0.45;
      var leftPos = sideBySide ? Math.round(navRect.right) : Math.round(rect.left);
      var paneWidth = sideBySide ? Math.max(240, Math.round(rect.right - navRect.right)) : Math.round(rect.width);
      var topPos = Math.max(vpTop, Math.round(rect.top));
      var maxAvailH = Math.max(160, Math.round(vpTop + vpHeight - topPos));
      var paneHeight = Math.min(Math.round(rect.height || vpHeight), maxAvailH);
      pane.style.cssText = 'position:fixed;top:' + topPos + 'px;left:' + leftPos + 'px;width:' + paneWidth + 'px;height:' + paneHeight + 'px;';
    }

    function schedulePositionPane() {
      if (tornDown || !activePaneCtx || vpRafId) return;
      if (typeof global.requestAnimationFrame === 'function') {
        vpRafId = global.requestAnimationFrame(function () {
          vpRafId = 0;
          positionPane();
        });
      } else {
        positionPane();
      }
    }

    function closePane() {
      activePaneCtx = null;
      abortActiveProbes();
      var pane = doc.getElementById('agy-native-settings-pane');
      if (pane) pane.classList.remove('open');
      var navBtn = doc.getElementById('agy-settings-nav-btn');
      if (navBtn) navBtn.classList.remove('agy-nav-active');
    }

    function makeStatusBadge(labelText, stateClass) {
      var b = doc.createElement('span');
      b.className = 'agy-badge' + (stateClass ? ' ' + stateClass : '');
      var dot = doc.createElement('span');
      dot.className = 'agy-badge-dot';
      var txt = doc.createElement('span');
      txt.textContent = labelText;
      b.appendChild(dot);
      b.appendChild(txt);
      return { el: b, textEl: txt };
    }

    function openPane(settingsRoot, navList) {
      injectStyles();
      abortActiveProbes();
      var ui = global.__agTabletUi;
      var dock = global.__agTabletDock;
      var st = ui ? ui.getState() : { mode: 'phone', override: 'auto', autoHideHeader: true, amoled: false, env: {} };
      var isPhone = Boolean(st.env && st.env.phone);

      var pane = doc.getElementById('agy-native-settings-pane');
      if (!pane) {
        pane = doc.createElement('div');
        pane.id = 'agy-native-settings-pane';
      }
      pane.className = 'open ' + (isDark() ? 'dark' : 'light');
      pane.innerHTML = '';

      activePaneCtx = { settingsRoot: settingsRoot, navList: navList, isPhone: isPhone };
      positionPane();

      var hdr = doc.createElement('div');
      hdr.className = 'agy-pane-hdr';
      var backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'agy-pane-back';
      backBtn.textContent = '← Geri';
      backBtn.addEventListener('click', closePane);
      hdr.appendChild(backBtn);
      var hdrTitle = doc.createElement('span');
      hdrTitle.textContent = 'Android';
      hdr.appendChild(hdrTitle);
      pane.appendChild(hdr);

      var g1 = doc.createElement('div');
      g1.className = 'agy-set-group';
      var h1 = doc.createElement('div');
      h1.className = 'agy-set-heading';
      h1.textContent = 'Görünüm';
      g1.appendChild(h1);
      g1.appendChild(makeRow(
        'AMOLED Siyah (OLED)',
        'Karanlık temada arka planı saf #000000 siyaha çeker.',
        makeSwitch(Boolean(st.amoled), function (v) { if (ui) ui.setAmoled(v); })
      ));
      var qbOn = false;
      try { qbOn = global.localStorage.getItem('ag_quick_bar') === '1'; } catch (e) {}
      g1.appendChild(makeRow(
        'Hızlı Slash Çubuğu',
        'Tek dokunuşla /plan, /goal, /grill-me, /compact ve Esc gönderir.',
        makeSwitch(qbOn, function (v) { if (dock && dock.setQuickBarVisible) dock.setQuickBarVisible(v); })
      ));
      var fsOn = Boolean(callNative('isFullscreen'));
      g1.appendChild(makeRow(
        'Tam Ekran (Immersive)',
        'Durum ve navigasyon çubuklarını gizler.',
        makeSwitch(fsOn, function (v) { callNative('setFullscreen', v); })
      ));
      if (!isPhone) {
        var seg = doc.createElement('div');
        seg.className = 'agy-seg';
        [['auto', 'Otomatik'], ['tablet', 'Tablet'], ['keyboard', 'Klavye']].forEach(function (item) {
          var sb = doc.createElement('button');
          sb.type = 'button';
          sb.className = 'agy-seg-btn' + (st.override === item[0] ? ' active' : '');
          sb.textContent = item[1];
          sb.addEventListener('click', function () {
            if (ui) ui.setModeOverride(item[0]);
            var all = seg.querySelectorAll('.agy-seg-btn');
            for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
            sb.classList.add('active');
          });
          seg.appendChild(sb);
        });
        g1.appendChild(makeRow('Giriş Modu', 'Tablet (Parmak & S-Pen) veya 1:1 PC Klavye düzeni.', seg));
        g1.appendChild(makeRow(
          'Üst Çubuğu Kaydırınca Gizle',
          'Aşağı kaydırırken dikey okuma alanını genişletir.',
          makeSwitch(Boolean(st.autoHideHeader), function (v) { if (ui) ui.setAutoHideHeader(v); })
        ));
      }
      pane.appendChild(g1);

      var g2 = doc.createElement('div');
      g2.className = 'agy-set-group';
      var h2 = doc.createElement('div');
      h2.className = 'agy-set-heading';
      h2.textContent = 'Sohbet & Proje';
      g2.appendChild(h2);
      var acts2 = doc.createElement('div');
      acts2.className = 'agy-set-actions';
      acts2.appendChild(makeBtn('Termux Senkronize Et', function () {
        callNative('syncFromTermux');
      }));
      acts2.appendChild(makeBtn('Klasör İçe Aktar', function () {
        callNative('importChatsFromFolder');
      }));
      acts2.appendChild(makeBtn('Dosya İçe Aktar', function () {
        callNative('importChatsFromFile');
      }));
      acts2.appendChild(makeBtn('Yedekle (.zip)', function () {
        callNative('exportChatsBackup');
      }));
      acts2.appendChild(makeBtn('Proje Klasörü', function () {
        closePane();
        if (dock && dock.toggleWorkspaceModal) dock.toggleWorkspaceModal();
      }));
      g2.appendChild(acts2);
      pane.appendChild(g2);

      var g3 = doc.createElement('div');
      g3.className = 'agy-set-group';
      var h3 = doc.createElement('div');
      h3.className = 'agy-set-heading';
      h3.textContent = 'Arka Plan & Motor';
      g3.appendChild(h3);

      var curUiMode = 'legacy';
      try {
        var rawMode = callNative('getUiMode');
        if (rawMode && String(rawMode).toLowerCase() === 'unified') curUiMode = 'unified';
      } catch (e) {}
      var uiModeSeg = doc.createElement('div');
      uiModeSeg.className = 'agy-seg';
      [['legacy', 'Legacy AGY'], ['unified', 'Unified Multi-CLI']].forEach(function (item) {
        var mb = doc.createElement('button');
        mb.type = 'button';
        mb.className = 'agy-seg-btn' + (curUiMode === item[0] ? ' active' : '');
        mb.textContent = item[1];
        mb.addEventListener('click', function () {
          var nextMode = item[0];
          if (nextMode === curUiMode) return;
          var res = callNative('setUiMode', nextMode);
          if (res === false) {
            if (ui && ui.showToast) ui.showToast('Mod değiştirilemedi');
            return;
          }
          curUiMode = nextMode;
          var all = uiModeSeg.querySelectorAll('.agy-seg-btn');
          for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
          mb.classList.add('active');
          if (ui && ui.showToast) {
            ui.showToast(nextMode === 'unified'
              ? 'Unified Multi-CLI moduna geçiliyor...'
              : 'Legacy AGY moduna geçiliyor...');
          }
        });
        uiModeSeg.appendChild(mb);
      });
      g3.appendChild(makeRow(
        'Arayüz Modu / UI Mode',
        'Legacy AGY veya Unified Multi-CLI (Codex / Claude / Gemini) arasında geçiş yapar. Mod değişimi arayüzü yeniler.',
        uiModeSeg
      ));

      var bgNotify = true;
      try { bgNotify = global.localStorage.getItem('ag_bg_notify') !== '0'; } catch (e) {}
      g3.appendChild(makeRow(
        'Arka Plan Görev Bildirimleri',
        'Uzun ajan yanıtları arka planda tamamlandığında bildirim gönderir.',
        makeSwitch(bgNotify, function (v) {
          try { global.localStorage.setItem('ag_bg_notify', v ? '1' : '0'); } catch (e) {}
        })
      ));
      var verPrefix = getVersionLabel();
      var statusDesc = doc.createElement('span');
      statusDesc.textContent = verPrefix + ' • Ölçülüyor...';
      var statusRow = makeRow('Yerel Motor Durumu', '', null);
      statusRow.querySelector('.agy-set-meta').appendChild(statusDesc);

      var badgesWrap = doc.createElement('div');
      badgesWrap.className = 'agy-badges';
      var shizukuOk = false;
      try {
        shizukuOk = Boolean(callNative('shizukuAvailable') || (global.__APP_CONFIG__ && global.__APP_CONFIG__.shizukuAvailable));
      } catch (e) {}
      var shizukuBadge = makeStatusBadge('Shizuku: ' + (shizukuOk ? 'Aktif' : 'Pasif'), shizukuOk ? 'ok' : '');
      var hubBadge = makeStatusBadge('Hub: Kontrol ediliyor...', '');
      badgesWrap.appendChild(shizukuBadge.el);
      badgesWrap.appendChild(hubBadge.el);
      statusRow.querySelector('.agy-set-meta').appendChild(badgesWrap);

      g3.appendChild(statusRow);
      var acts3 = doc.createElement('div');
      acts3.className = 'agy-set-actions';
      acts3.appendChild(makeBtn('Pil Kısıtlamasını Kaldır', function () {
        callNative('requestIgnoreBatteryOptimizations');
      }));
      acts3.appendChild(makeBtn('Çekirdeği Yenile', function () {
        callNative('restartCore');
      }));
      acts3.appendChild(makeBtn('Arayüzü Yenile', function () { global.location.reload(); }));
      g3.appendChild(acts3);
      pane.appendChild(g3);

      (doc.body || doc.documentElement).appendChild(pane);

      var navBtn = doc.getElementById('agy-settings-nav-btn');
      if (navBtn) navBtn.classList.add('agy-nav-active');

      var t0 = Date.now();
      var pingCtrl = typeof global.AbortController === 'function' ? new global.AbortController() : null;
      activePingCtrl = pingCtrl;
      var pingOpts = { method: 'HEAD', cache: 'no-store' };
      if (pingCtrl) {
        pingOpts.signal = pingCtrl.signal;
        activePingTimer = setTimeout(function () {
          activePingTimer = null;
          try { pingCtrl.abort(); } catch (e) {}
        }, 3000);
      }
      global.fetch(global.location.origin + '/', pingOpts)
        .then(function () {
          if (activePingTimer) { clearTimeout(activePingTimer); activePingTimer = null; }
          if (activePingCtrl === pingCtrl) activePingCtrl = null;
          statusDesc.textContent = verPrefix + ' • ' + (Date.now() - t0) + ' ms (Canlı)';
        })
        .catch(function () {
          if (activePingTimer) { clearTimeout(activePingTimer); activePingTimer = null; }
          if (activePingCtrl === pingCtrl) activePingCtrl = null;
          statusDesc.textContent = verPrefix + ' • ' + (Date.now() - t0) + ' ms';
        });

      var nativeHubReady = callNative('isHubReady');
      if (typeof nativeHubReady === 'boolean') {
        hubBadge.el.className = 'agy-badge ' + (nativeHubReady ? 'ok' : 'warn');
        hubBadge.textEl.textContent = 'Hub: ' + (nativeHubReady ? 'Çalışıyor' : 'Beklemede');
      } else {
        var hubPort = (global.__APP_CONFIG__ && global.__APP_CONFIG__.hubPort)
          || (global.__AG_ENDPOINTS__ && global.__AG_ENDPOINTS__.hubPort)
          || 45165;
        var hubUrl = (global.location.port === String(hubPort))
          ? '/api/status'
          : ('http://127.0.0.1:' + hubPort + '/api/status');
        var hubCtrl = typeof global.AbortController === 'function' ? new global.AbortController() : null;
        activeHubCtrl = hubCtrl;
        var hubOpts = { method: 'GET', cache: 'no-store' };
        if (hubCtrl) {
          hubOpts.signal = hubCtrl.signal;
          activeHubTimer = setTimeout(function () {
            activeHubTimer = null;
            try { hubCtrl.abort(); } catch (e) {}
          }, 2500);
        }
        global.fetch(hubUrl, hubOpts)
          .then(function (resp) {
            if (activeHubTimer) { clearTimeout(activeHubTimer); activeHubTimer = null; }
            if (activeHubCtrl === hubCtrl) activeHubCtrl = null;
            var up = Boolean(resp && (resp.ok || resp.status === 401));
            hubBadge.el.className = 'agy-badge ' + (up ? 'ok' : 'warn');
            hubBadge.textEl.textContent = 'Hub: ' + (up ? 'Çalışıyor' : 'Beklemede');
          })
          .catch(function () {
            if (activeHubTimer) { clearTimeout(activeHubTimer); activeHubTimer = null; }
            if (activeHubCtrl === hubCtrl) activeHubCtrl = null;
            hubBadge.el.className = 'agy-badge';
            hubBadge.textEl.textContent = 'Hub: Beklemede';
          });
      }
    }

    function isProtectedContainer(el) {
      if (!el || !el.closest) return false;
      return Boolean(el.closest('#agy-application-settings-anchor, #agy-native-settings-pane'));
    }

    function findSettingsNavRef() {
      var i;
      // 1. Stable v2.40.0 data-testid selector (immune to i18n translations)
      var testIdBtns = doc.querySelectorAll('[data-testid^="settings-nav-item-"]');
      for (i = 0; i < testIdBtns.length; i++) {
        var el = testIdBtns[i];
        if (el.id === 'agy-settings-nav-btn' || el.id === 'agy-application-settings-anchor' || isProtectedContainer(el)) {
          continue;
        }
        var p1 = el.parentElement;
        if (p1 && p1.querySelectorAll('[data-testid^="settings-nav-item-"]').length >= 2) {
          return el;
        }
      }

      // 2. Scan inside open settings modal/dialog containers first (avoids full-DOM scans)
      var dialogs = doc.querySelectorAll('[role="dialog"], [aria-modal="true"]');
      for (var d = 0; d < dialogs.length; d++) {
        var dlg = dialogs[d];
        if (isProtectedContainer(dlg)) continue;
        var dlgBtns = dlg.querySelectorAll('nav button, nav a, nav [role="tab"], button, a, [role="tab"]');
        for (i = 0; i < dlgBtns.length; i++) {
          var db = dlgBtns[i];
          if (db.id === 'agy-settings-nav-btn' || isProtectedContainer(db)) continue;
          var txt = (db.textContent || '').replace(/\s+/g, ' ').trim();
          if (hasOwn.call(NAV_LABELS, txt)) {
            var p2 = db.parentElement;
            if (p2 && !isProtectedContainer(p2) && p2.querySelectorAll('button, a, [role="tab"]').length >= 2) {
              return db;
            }
          }
        }
        // Fallback inside dialog nav if labels were localized
        for (i = 0; i < dlgBtns.length; i++) {
          var fb = dlgBtns[i];
          if (fb.id === 'agy-settings-nav-btn' || isProtectedContainer(fb)) continue;
          var p3 = fb.parentElement;
          if (p3 && !isProtectedContainer(p3) && p3.querySelectorAll('button, a, [role="tab"]').length >= 2) {
            return fb;
          }
        }
      }

      // 3. Targeted nav/tablist fallback for non-dialog settings routes
      var navBtns = doc.querySelectorAll('nav button, nav a, [role="tablist"] [role="tab"]');
      for (i = 0; i < navBtns.length; i++) {
        var nb = navBtns[i];
        if (nb.id === 'agy-settings-nav-btn' || isProtectedContainer(nb)) continue;
        var ntxt = (nb.textContent || '').replace(/\s+/g, ' ').trim();
        if (hasOwn.call(NAV_LABELS, ntxt)) {
          var p4 = nb.parentElement;
          if (p4 && !isProtectedContainer(p4) && p4.querySelectorAll('button, a, [role="tab"]').length >= 2) {
            return nb;
          }
        }
      }
      return null;
    }

    function tryInjectNavTab() {
      if (doc.getElementById('agy-settings-nav-btn')) return;
      var refBtn = findSettingsNavRef();
      if (!refBtn || !refBtn.parentElement) return;
      var navList = refBtn.parentElement;
      if (isProtectedContainer(navList)) return;
      var settingsRoot = navList.closest('[role="dialog"], [aria-modal="true"]') || navList.closest('main') || navList.parentElement;

      injectStyles();
      var navBtn = doc.createElement('button');
      navBtn.id = 'agy-settings-nav-btn';
      navBtn.type = 'button';
      navBtn.setAttribute('data-testid', 'settings-nav-item-agy-android');
      navBtn.className = refBtn.className || '';
      navBtn.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;margin-right:8px;">' +
        '<rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>' +
        '<span>Android</span>';

      navBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openPane(settingsRoot, navList);
      });

      if (!navList.dataset.agyBound) {
        navList.dataset.agyBound = '1';
        navList.addEventListener('click', function (ev) {
          var clicked = ev.target && ev.target.closest ? ev.target.closest('button, a, [role="tab"]') : null;
          if (clicked && clicked !== navBtn) closePane();
        }, true);
      }

      navList.appendChild(navBtn);
    }

    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', schedulePositionPane, { passive: true });
      global.visualViewport.addEventListener('scroll', schedulePositionPane, { passive: true });
    }
    global.addEventListener('resize', schedulePositionPane, { passive: true });

    function hasRelevantMutation(mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var mut = mutations[i];
        if (!mut) continue;
        if (mut.target && isProtectedContainer(mut.target)) continue;
        if (mut.addedNodes && mut.addedNodes.length > 0) {
          for (var j = 0; j < mut.addedNodes.length; j++) {
            if (mut.addedNodes[j].nodeType === 1) return true;
          }
        }
        if (mut.removedNodes && mut.removedNodes.length > 0) {
          var pane = doc.getElementById('agy-native-settings-pane');
          if (pane && pane.classList.contains('open')) return true;
        }
      }
      return false;
    }

    function scheduleScan() {
      if (tornDown) return;
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = setTimeout(function () {
        scanTimer = null;
        if (tornDown) return;
        if (!doc.getElementById('agy-settings-nav-btn')) {
          closePane();
          if (doc.querySelector('[data-testid^="settings-nav-item-"], [role="dialog"], [aria-modal="true"], nav, [role="tablist"]')) {
            tryInjectNavTab();
          }
        }
      }, 250);
    }

    if (!doc.getElementById('agy-settings-nav-btn')
        && doc.querySelector('[data-testid^="settings-nav-item-"], [role="dialog"], [aria-modal="true"]')) {
      tryInjectNavTab();
    }

    if (typeof global.MutationObserver === 'function') {
      domObserver = new global.MutationObserver(function (mutations) {
        if (tornDown) return;
        if (doc.getElementById('agy-settings-nav-btn')) return;
        if (!hasRelevantMutation(mutations)) return;
        scheduleScan();
      });
      var root = doc.body || doc.documentElement;
      if (root) domObserver.observe(root, { childList: true, subtree: true });
    }

    function teardown() {
      if (tornDown) return;
      tornDown = true;
      closePane();
      if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
      if (vpRafId && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(vpRafId);
        vpRafId = 0;
      }
      if (domObserver) {
        try { domObserver.disconnect(); } catch (e) {}
        domObserver = null;
      }
      if (global.visualViewport) {
        global.visualViewport.removeEventListener('resize', schedulePositionPane);
        global.visualViewport.removeEventListener('scroll', schedulePositionPane);
      }
      global.removeEventListener('resize', schedulePositionPane);
      if (global.__agAndroidSettings) global.__agAndroidSettings.__installed = false;
    }

    global.__agAndroidSettings = {
      __installed: true,
      teardown: teardown,
      closePane: closePane
    };
  } catch (e) {}
}
