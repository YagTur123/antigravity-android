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
