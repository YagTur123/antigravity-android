/**
 * patches/web_optimizations/android_settings.js - adds a dedicated "Android"
 * tab inside Antigravity's native Settings navigation without polluting
 * Yhoanes v2.40.0 sections (#agy-application-settings-anchor) or official tabs
 * (App, Customizations, Automations, Browser, Developer, Running, Jetski Chat, Language).
 */
'use strict';

function installAndroidSettings(global, doc) {
  try {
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

    function isDark() {
      try {
        var bg = global.getComputedStyle(doc.documentElement).backgroundColor || '';
        var m = bg.match(/\d+/g);
        if (m && m.length >= 3) {
          return (0.299 * +m[0] + 0.587 * +m[1] + 0.114 * +m[2]) < 128;
        }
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
        '.agy-seg-btn.active{background:rgba(128,128,128,0.24);opacity:1;font-weight:600;}';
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

    function closePane() {
      var pane = doc.getElementById('agy-native-settings-pane');
      if (pane) pane.classList.remove('open');
      var navBtn = doc.getElementById('agy-settings-nav-btn');
      if (navBtn) navBtn.classList.remove('agy-nav-active');
    }

    function openPane(settingsRoot, navList) {
      injectStyles();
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

      var rect = settingsRoot ? settingsRoot.getBoundingClientRect() : { top: 0, left: 0, width: global.innerWidth, height: global.innerHeight };
      var navRect = navList ? navList.getBoundingClientRect() : { right: 0, width: 0 };
      var sideBySide = !isPhone && navRect.width > 0 && navRect.width < rect.width * 0.45;
      var leftPos = sideBySide ? Math.round(navRect.right) : Math.round(rect.left);
      var paneWidth = sideBySide ? Math.max(240, Math.round(rect.right - navRect.right)) : Math.round(rect.width);
      pane.style.cssText = 'position:fixed;top:' + Math.round(rect.top) + 'px;left:' + leftPos + 'px;width:' + paneWidth + 'px;height:' + Math.round(rect.height) + 'px;';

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
      global.fetch(global.location.origin + '/', { method: 'HEAD', cache: 'no-store' })
        .then(function () {
          statusDesc.textContent = verPrefix + ' • ' + (Date.now() - t0) + ' ms (Canlı)';
        })
        .catch(function () {
          statusDesc.textContent = verPrefix + ' • ' + (Date.now() - t0) + ' ms';
        });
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

      // 2. Label match against Yhoanes v2.40.0 + legacy Settings nav labels
      var btns = doc.querySelectorAll('button, a, [role="tab"]');
      for (i = 0; i < btns.length; i++) {
        var b = btns[i];
        if (b.id === 'agy-settings-nav-btn' || isProtectedContainer(b)) continue;
        var txt = (b.textContent || '').replace(/\s+/g, ' ').trim();
        if (NAV_LABELS[txt]) {
          var p2 = b.parentElement;
          if (p2 && p2.querySelectorAll('button, a, [role="tab"]').length >= 2) {
            return b;
          }
        }
      }

      // 3. Fallback inside nearest open settings modal/dialog
      var dialogs = doc.querySelectorAll('[role="dialog"], [aria-modal="true"]');
      for (var d = 0; d < dialogs.length; d++) {
        var dlg = dialogs[d];
        if (isProtectedContainer(dlg)) continue;
        var dlgBtns = dlg.querySelectorAll('nav button, nav a, nav [role="tab"], button, a, [role="tab"]');
        for (i = 0; i < dlgBtns.length; i++) {
          var db = dlgBtns[i];
          if (db.id === 'agy-settings-nav-btn' || isProtectedContainer(db)) continue;
          var p3 = db.parentElement;
          if (p3 && !isProtectedContainer(p3) && p3.querySelectorAll('button, a, [role="tab"]').length >= 2) {
            return db;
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

    var scanTimer = null;
    if (typeof global.MutationObserver === 'function') {
      var obs = new global.MutationObserver(function () {
        if (!scanTimer) {
          scanTimer = setTimeout(function () {
            scanTimer = null;
            if (!doc.getElementById('agy-settings-nav-btn')) {
              closePane();
              tryInjectNavTab();
            }
          }, 250);
        }
      });
      var root = doc.body || doc.documentElement;
      if (root) obs.observe(root, { childList: true, subtree: true });
    }
  } catch (e) {}
}
