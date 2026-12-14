/**
 * core/csrf.js - CSRF token resolution and cookie sync.
 *
 * Sources (first hit wins): explicit global, meta tag, generated fallback.
 * Publishes `csrfToken`/`csrf_token` cookies that main.js and native read.
 */
function fallbackCsrfToken() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      var hex = '';
      for (var i = 0; i < bytes.length; i++) {
        hex += ('0' + bytes[i].toString(16)).slice(-2);
      }
      return hex;
    }
  } catch (e) {}
  return Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2);
}

function readCsrf() {
  try {
    if (window.__AG_CSRF__) return String(window.__AG_CSRF__);
    var m = document.querySelector('meta[name="csrf-token"], meta[name="csrfToken"]');
    if (m && m.getAttribute('content')) return m.getAttribute('content');
  } catch (e) {}
  if (!CONFIG.csrfToken) {
    CONFIG.csrfToken = fallbackCsrfToken();
  }
  return CONFIG.csrfToken;
}

function syncCsrf() {
  var token = readCsrf();
  CONFIG.csrfToken = token;
  CONFIG.csrf_token = token;
  try {
    if (global.__APP_CONFIG__ && typeof global.__APP_CONFIG__ === 'object') {
      global.__APP_CONFIG__.csrfToken = token;
    }
    if (global.localStorage) {
      global.localStorage.setItem('agy_session_csrf_token', token);
    }
  } catch (e) {}
  try {
    if (document && document.cookie !== undefined) {
      var secureAttr = (window.location && window.location.protocol === 'https:') ? '; Secure' : '';
      document.cookie = 'csrfToken=' + token + '; path=/; SameSite=Lax' + secureAttr;
      document.cookie = 'csrf_token=' + token + '; path=/; SameSite=Lax' + secureAttr;
    }
  } catch (e) {}
  return token;
}

syncCsrf();
