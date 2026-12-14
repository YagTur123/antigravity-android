# Security Policy

## Architecture & Threat Model

- **Loopback-Only Services:** The embedded `language_server` (`127.0.0.1:45157` / `45158`) and `UsbOtgBridgeServer` (`127.0.0.1:45159`, TCP tunnels `45160..45198` with per-session Bearer token) bind exclusively to loopback (`127.0.0.1`). No services listen on `0.0.0.0` or external interfaces.
- **Dynamic CSRF & Capability-Wrapped Bridge Tokens:** `RuntimeManager`, `core/tools/start-antigravity` (`secrets.token_hex(24)`), and `web/src/core/csrf.js` (`crypto.getRandomValues` + `; Secure` cookie flag over HTTPS) enforce per-session random CSRF tokens. Privileged `@JavascriptInterface` methods in `AndroidBridge.java` require `bridgeAuthToken` verified via constant-time `MessageDigest.isEqual` and wrapped into a frozen `window.Android` capability facade by `AppHtmlInjector.java`.
- **Path & Credential Safety:** `BackupManager.java` and `ChatTransferManager.java` enforce `PathSafety.isInside` zip-slip/symlink traversal checks and exclude sensitive credentials (`token.json`, `.netrc`, private keys, `plugin_data`) during chat/backup transfers.
- **Log Redaction:** `SensitiveDataRedactor.java` redacts `csrf_token`, `auth_token`, `oauth_token`, `client_secret`, `authorization`, and `cookie` values before writing logs.
- **Standard-Only Releases:** Official CI releases publish only the standard `antigravity.apk` with cryptographic `SHA256SUMS.txt` verification.
- **`targetSdkVersion 28` Rationale:** Android 10+ enforces W^X (`execute` restrictions on app data directories). `targetSdkVersion 28` is intentionally used so the bare-metal `language_server` + `glibc` loader can execute from `files/runtime/bin` without PRoot/chroot.

## Reporting a Vulnerability

Please open a private security advisory on GitHub or an issue without posting sensitive tokens or credentials.
