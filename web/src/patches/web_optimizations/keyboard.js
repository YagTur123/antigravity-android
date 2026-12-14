/**
 * patches/web_optimizations/keyboard.js - hardware keyboard shortcuts for
 * tablet/DeX workstations (F11 fullscreen, Ctrl+Shift+D desktop mode,
 * Ctrl+Shift+W workspace switcher, Ctrl+Shift+S S-Pen dock toggle).
 */
'use strict';

function installKeyboard(global, doc) {
  try {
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

    doc.addEventListener('keydown', function (e) {
      if (!e) return;
      if (e.key === 'F11') {
        if (global.Android && (typeof global.Android.toggleFullscreen === 'function'
            || typeof global.Android.toggleFullscreenAuth === 'function')) {
          e.preventDefault();
          callNative('toggleFullscreen');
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
        } else if (k === 'M') {
          if (global.__agTabletDock && typeof global.__agTabletDock.toggleModePopover === 'function') {
            e.preventDefault();
            global.__agTabletDock.toggleModePopover();
          }
        } else if (k === 'I') {
          if (global.__agTabletDock && typeof global.__agTabletDock.toggleStatusModal === 'function') {
            e.preventDefault();
            global.__agTabletDock.toggleStatusModal();
          }
        }
      }
    }, true);
  } catch (e) {}
}
