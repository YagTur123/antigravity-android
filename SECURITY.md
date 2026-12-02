# Security Policy

## Architecture & Threat Model

- **Loopback-Only Services:** The embedded `language_server` (`127.0.0.1:45157` / `45158`) and `SystemGatewayServer` (`127.0.0.1:45160` / `45161`) bind exclusively to loopback (`127.0.0.1`). No services listen on `0.0.0.0` or external interfaces.
- **Dynamic CSRF & Bridge Tokens:** `start_core.sh` and `web/src/core/csrf.js` generate per-session random tokens (`secrets.token_hex(24)` / `crypto.getRandomValues`) and enforce `; Secure` cookies over HTTPS. Sensitive `@JavascriptInterface` methods in `AndroidBridge.java` require `blobBridgeToken` verified via constant-time `MessageDigest.isEqual`.
- **Log Redaction:** `SensitiveDataRedactor.java` redacts `csrf_token`, `auth_token`, `oauth_token`, `client_secret`, `authorization`, and `cookie` values before writing logs.
- **Standard-Only Releases:** Official CI releases publish only the standard `antigravity.apk` (`NO_BYPASS=1`) with cryptographic `SHA256SUMS.txt` verification.
- **`targetSdkVersion 28` Rationale:** Android 10+ enforces W^X (`execute` restrictions on app data directories). `targetSdkVersion 28` is intentionally used so the bare-metal `language_server` + `glibc` loader can execute from `files/runtime/bin` without PRoot/chroot.

## Reporting a Vulnerability

Please open a private security advisory on GitHub (`YagTur123/antigravity-android`) or an issue without posting sensitive tokens/credentials.
