/**
 * patches/web_optimizations/viewport.js - keep --agy-vvh / --agy-vvw honest
 * while the soft keyboard opens or visualViewport scrolls/resizes.
 */
'use strict';

function installViewport(global, doc) {
  try {
    if (!global || !doc) return;
    if (global.__agViewportInstalled) return;
    global.__agViewportInstalled = true;

    var rafId = 0;
    var timerId = 0;

    function syncViewport() {
      if (!doc || !doc.documentElement) return;
      var vv = global.visualViewport;
      var h = (vv && vv.height) ? vv.height : global.innerHeight;
      var w = (vv && vv.width) ? vv.width : global.innerWidth;
      if (h) doc.documentElement.style.setProperty('--agy-vvh', Math.round(h) + 'px');
      if (w) doc.documentElement.style.setProperty('--agy-vvw', Math.round(w) + 'px');
    }

    function scheduleSync() {
      if (rafId || timerId) return;
      if (typeof global.requestAnimationFrame === 'function') {
        rafId = global.requestAnimationFrame(function () {
          rafId = 0;
          syncViewport();
        });
      } else {
        timerId = global.setTimeout(function () {
          timerId = 0;
          syncViewport();
        }, 16);
      }
    }

    syncViewport();

    var vv = global.visualViewport;
    if (vv) {
      vv.addEventListener('resize', scheduleSync, { passive: true });
      vv.addEventListener('scroll', scheduleSync, { passive: true });
    }
    global.addEventListener('resize', scheduleSync, { passive: true });
    global.addEventListener('orientationchange', scheduleSync, { passive: true });

    global.__agViewportTeardown = function () {
      if (rafId && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId) {
        global.clearTimeout(timerId);
        timerId = 0;
      }
      if (vv) {
        vv.removeEventListener('resize', scheduleSync);
        vv.removeEventListener('scroll', scheduleSync);
      }
      global.removeEventListener('resize', scheduleSync);
      global.removeEventListener('orientationchange', scheduleSync);
      global.__agViewportInstalled = false;
    };
  } catch (e) {}
}
