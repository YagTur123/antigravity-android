/**
 * patches/web_optimizations/android_settings.js - injects an "Android"
 * settings section directly into Antigravity's native Settings view using
 * the app's own neutral design language.
 */
'use strict';

function installAndroidSettings(global, doc) {
  try {
    function injectStyles() {
      if (doc.getElementById('agy-native-settings-style')) return;
      var style = doc.createElement('style');
      style.id = 'agy-native-settings-style';
      style.textContent =
        '#agy-native-settings-section{margin-top:24px;padding-top:20px;border-top:1px solid rgba(128,128,128,0.22);display:flex;flex-direction:column;gap:16px;color:inherit;font-family:inherit;}' +
        '.agy-set-group{display:flex;flex-direction:column;gap:10px;}' +
        '.agy-set-heading{font-size:13px;font-weight:600;letter-spacing:0.01em;opacity:0.9;}' +
        '.agy-set-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid rgba(128,128,128,0.12);}' +
        '.agy-set-meta{display:flex;flex-direction:column;gap:2px;min-width:0;}' +
        '.agy-set-title{font-size:13px;font-weight:500;}' +
        '.agy-set-desc{font-size:12px;opacity:0.62;line-height:1.35;}' +
        '.agy-sw{position:relative;width:36px;height:20px;border-radius:999px;border:1px solid rgba(128,128,128,0.35);background:rgba(128,128,128,0.22);cursor:pointer;flex-shrink:0;transition:background .15s,border-color .15s;padding:0;}' +
        '.agy-sw::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:999px;background:currentColor;opacity:0.85;transition:transform .15s;}' +
        '.agy-sw.on{background:rgba(255,255,255,0.22);border-color:rgba(255,255,255,0.45);}' +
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

    function buildSection() {
      var ui = global.__agTabletUi;
      var dock = global.__agTabletDock;
      var st = ui ? ui.getState() : { mode: 'phone', override: 'auto', autoHideHeader: true, amoled: false, env: {} };
      var isPhone = Boolean(st.env && st.env.phone);

      var sec = doc.createElement('div');
      sec.id = 'agy-native-settings-section';

      // 1. Appearance
      var g1 = doc.createElement('div');
      g1.className = 'agy-set-group';
      var h1 = doc.createElement('div');
      h1.className = 'agy-set-heading';
      h1.textContent = 'Android — Görünüm';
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

      var fsOn = Boolean(global.Android && global.Android.isFullscreen && global.Android.isFullscreen());
      g1.appendChild(makeRow(
        'Tam Ekran (Immersive)',
        'Durum ve navigasyon çubuklarını gizler.',
        makeSwitch(fsOn, function (v) { if (global.Android && global.Android.setFullscreen) global.Android.setFullscreen(v); })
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
      sec.appendChild(g1);

      // 2. Chats & Workspace
      var g2 = doc.createElement('div');
      g2.className = 'agy-set-group';
      var h2 = doc.createElement('div');
      h2.className = 'agy-set-heading';
      h2.textContent = 'Android — Sohbet & Proje';
      g2.appendChild(h2);

      var acts2 = doc.createElement('div');
      acts2.className = 'agy-set-actions';
      acts2.appendChild(makeBtn('Termux Senkronize Et', function () {
        if (global.Android && global.Android.syncFromTermux) global.Android.syncFromTermux();
      }));
      acts2.appendChild(makeBtn('Klasör İçe Aktar', function () {
        if (global.Android && global.Android.importChatsFromFolder) global.Android.importChatsFromFolder();
      }));
      acts2.appendChild(makeBtn('Dosya İçe Aktar', function () {
        if (global.Android && global.Android.importChatsFromFile) global.Android.importChatsFromFile();
      }));
      acts2.appendChild(makeBtn('Yedekle (.zip)', function () {
        if (global.Android && global.Android.exportChatsBackup) global.Android.exportChatsBackup();
      }));
      acts2.appendChild(makeBtn('Proje Klasörü', function () {
        if (dock && dock.toggleWorkspaceModal) dock.toggleWorkspaceModal();
      }));
      g2.appendChild(acts2);
      sec.appendChild(g2);

      // 3. Background & Engine
      var g3 = doc.createElement('div');
      g3.className = 'agy-set-group';
      var h3 = doc.createElement('div');
      h3.className = 'agy-set-heading';
      h3.textContent = 'Android — Arka Plan & Motor';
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

      var statusDesc = doc.createElement('span');
      statusDesc.textContent = 'App v2.9.2 • Core v2.37.0 • Ölçülüyor...';
      var acts3 = doc.createElement('div');
      acts3.className = 'agy-set-actions';
      acts3.appendChild(makeBtn('Pil Kısıtlamasını Kaldır', function () {
        if (global.Android && global.Android.requestIgnoreBatteryOptimizations) {
          global.Android.requestIgnoreBatteryOptimizations();
        }
      }));
      acts3.appendChild(makeBtn('Çekirdeği Yenile', function () {
        if (global.Android && global.Android.restartCore) global.Android.restartCore();
      }));
      acts3.appendChild(makeBtn('Arayüzü Yenile', function () { global.location.reload(); }));
      g3.appendChild(makeRow('Yerel Motor Durumu', '', null));
      g3.lastChild.querySelector('.agy-set-meta').appendChild(statusDesc);
      g3.appendChild(acts3);
      sec.appendChild(g3);

      var t0 = Date.now();
      global.fetch(global.location.origin + '/', { method: 'HEAD', cache: 'no-store' })
        .then(function () {
          statusDesc.textContent = 'App v2.9.2 • Core v2.37.0 • ' + (Date.now() - t0) + ' ms (Canlı)';
        })
        .catch(function () {
          statusDesc.textContent = 'App v2.9.2 • Core v2.37.0 • ' + (Date.now() - t0) + ' ms';
        });

      return sec;
    }

    function tryInjectIntoSettings() {
      if (doc.getElementById('agy-native-settings-section')) return;
      var headings = doc.querySelectorAll('h1, h2, h3, [role="heading"]');
      var anchor = null;
      for (var i = 0; i < headings.length; i++) {
        var txt = (headings[i].textContent || '').trim();
        if (txt === 'Appearance' || txt === 'Notifications' || txt === 'Model Credits' || txt === 'General') {
          anchor = headings[i];
          break;
        }
      }
      if (!anchor) return;
      var container = anchor.closest('[role="dialog"]') || anchor.closest('main') || anchor.parentElement;
      if (!container) return;
      injectStyles();
      container.appendChild(buildSection());
    }

    var scanTimer = null;
    if (typeof global.MutationObserver === 'function') {
      var obs = new global.MutationObserver(function () {
        if (!scanTimer) {
          scanTimer = setTimeout(function () {
            scanTimer = null;
            tryInjectIntoSettings();
          }, 300);
        }
      });
      var root = doc.body || doc.documentElement;
      if (root) obs.observe(root, { childList: true, subtree: true });
    }
  } catch (e) {}
}
