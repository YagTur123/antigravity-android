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
installToolbarPrefs(global, doc);
installKeyboard(global, doc);
installTabletUi(global, doc);
installTabletDock(global, doc);
installAndroidSettings(global, doc);
installGalleryPicker(global, doc);

global.__agWebOptimizations = {
  installed: true,
  tabletUi: global.__agTabletUi,
  toggleDock: function () {
    if (global.__agTabletDock) global.__agTabletDock.toggleDock();
  },
  toggleWorkspaceModal: function () {
    if (global.__agTabletDock) global.__agTabletDock.toggleWorkspaceModal();
  }
};
