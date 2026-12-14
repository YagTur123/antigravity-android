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
