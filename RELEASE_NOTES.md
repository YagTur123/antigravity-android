# Antigravity for Android v2.40.1 — Merged Edition (`Yhoanes v2.40.1` + `YagTur123` Custom Suite)

## Highlights

- **Yhoanes `v2.40.1` Core & Workbench Base:** Built on `language_server` `v2.40.0` (`ARM64` native Bionic), Rust `agy-box` multicall engine, `Craft Anything + Ghidra 12.1.4`, `AGY Video Studio`, `UsbOtgBridgeServer`, `BackupManager`, `PowerPrefs`, 6-language UI (`EN/ES/RU/AR/ZH-CN/ZH-TW`), `pdfjs-dist` viewer, in-app OTA updater, and `libagy-go-dns.so`.
- **Dedicated `Android` Settings Tab (`android_settings.js`):** Adapted for v2.40.0 Settings navigation (`App`, `Customizations`, `Automations`, `Browser`, `Developer`, `Running`, `Jetski Chat`, `Language`) while keeping all `#agy-application-settings-anchor` bridge sections intact.
- **Galaxy S25 Compact Phone Mode & 3-Mode Tablet/S-Pen UI:** Auto-detects `swDp < 600` phones vs tablets/DeX (`DesktopModePrefs`, `tablet_ui.js`, `tablet_dock.js`), adding S-Pen hover dock, AMOLED pure black mode, Quick Slash Bar (`/plan`, `/goal`, `/grill-me`, `/compact`, `Esc`), auto-hide header, Mode HUD toast, and IME resize fix.
- **Keyboard Shortcuts & Cascading Back:** Hardware shortcuts (`keyboard.js`: `F11` fullscreen, `Ctrl+Shift+D/W/S/M/I`) and 3-tier back navigation (`window.__agHandleBack` → `BackNavigator` → double-back exit).
- **Chat Transfer & Serialized Startup Termux Auto-Sync (`ChatTransferManager`):** Imports/exports chats, skills, MCP configs, and `agyhub_summaries_proto.pb` / `jetbox_summaries_proto.pb` (`.zip`/`.db`/`.pb`/folder) with `PathSafety` zip-slip and credential protections, plus automatic startup sync from `/storage/emulated/0/AntigravitySync`.
- **Background Audio/Timers & Task Notifications (`TaskNotifier`):** Preserves live WebView timers/audio on pause (`agy:host-pause`), adds `FOREGROUND_SERVICE_MICROPHONE` (`dataSync|microphone`), and sends high-priority notifications (`agy_task_done`, id `4201`) when background agent tasks complete.
- **VPN DNS Priority & Security Hardening:** `DnsCollector` prioritizes `1.1.1.1` / `8.8.8.8` over active VPNs (`NetworkConfigWriter` removes `rotate` and adds `options timeout:1 attempts:1`), `csrf.js` adds `crypto.getRandomValues` fallback + `; Secure` cookie flag, `endpoints.js` maps `?port=` to `core_https`, `core/tools/start-antigravity` generates dynamic CSRF tokens, and [`SECURITY.md`](SECURITY.md) documents the threat model.

---

# Antigravity for Android v2.9.3 — Dedicated `Android` Settings Tab

- **Dedicated `Android` Settings Tab:** Moved all Android controls out of `Appearance`/`Notifications`/`Models` into their own dedicated **`Android`** tab inside Antigravity's Settings navigation (`← Geri` & Back-gesture aware).

---

# Antigravity for Android v2.9.2 — Native Settings Integration & Battery Exemption

- **Zero Floating Phone Clutter:** Removed the floating `⋮` button and bottom sheet on phones for a 100% clean Antigravity UI.
- **Native-Styled `Android` Settings Section:** Embedded AMOLED Black, Quick Slash Bar, Fullscreen, Input Mode (tablet), Termux/Folder/File Chat Sync, Backup, Background Notifications, Battery Optimization Exemption, Core Restart, and live `v2.37.0` Engine Status directly inside Antigravity's own Settings screen using its neutral design language.

---

# Antigravity for Android v2.9.1 — Background Voice & Stream Keepalive

- **Background Voice & Audio Fix:** Removed `WebView.onPause()` / `pauseTimers()` in `WebViewLifecycle` and added `FOREGROUND_SERVICE_MICROPHONE` (`dataSync|microphone`) to `CoreServerService` so voice calls, mic capture, and agent streams stay alive in the background.

---

# Antigravity for Android v2.9.0 — Galaxy S25 Compact Phone + Tablet Edition

- **Galaxy S25 Phone Mode (`swDp < 600`):** Automatically disables S-Pen dock, keyboard shortcuts clutter, and aggressive immersive fullscreen (keeping status/nav bar safe for punch-hole cameras and native `adjustResize` IME without double padding).
- **Compact Phone Bottom Sheet:** Added a minimal floating menu button (`⋮`) opening a thumb-friendly bottom sheet for Workspaces, Chat Import/Export, Engine HUD, and AMOLED Black.

---

# Antigravity for Android v2.8.4 — Fix Termux Chat Index Path (`antigravity-app`)

- **Termux Chat Index Fix:** Aligned `ChatTransferManager` and `agy-sync-apk` to `.gemini/antigravity-app` and `app_data_dir = 'antigravity-app'` (matching `--app_data_dir antigravity-app` on `language_server`), and serialized startup sync before `CoreServiceLauncher.start()` to eliminate SQLite WAL/SHM races.

---

# Antigravity for Android v2.8.3 — Microphone & Audio Capture Support

- **Microphone & Voice Mode Access:** Added `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` permissions and WebView `onPermissionRequest` handling for `127.0.0.1`/`localhost` so voice dictation and audio capture work natively.

---

# Antigravity for Android v2.8.2 — Conversation Index Sync, Unified Tablet Mode & S-Pen Dock

- **Old Conversation Index Sync:** `agy-sync-apk` and `ChatTransferManager` now sync `conversation_summaries.db` (rewriting `app_data_dir` to `antigravity-app-standalone`) and `jetbox_summaries_proto.pb` so all existing Termux/PC conversations appear in the sidebar.
- **Unified `Tablet` Mode:** Merged Finger & S-Pen into a single `Tablet` mode (`tablet` | `keyboard`), eliminating keyboard/stylus mode conflicts.
- **S-Pen-Only Pinned Dock:** The right-edge dock handle now appears only when S-Pen hovers near the screen (4s grace), and once opened stays pinned open until tapped outside or closed.

---

# Antigravity for Android v2.8.1 — Auto Termux Sync, Skills/MCPs & S-Pen Fix

- **Auto Termux Sync (`/storage/emulated/0/AntigravitySync`):** Automatically imports chats, `skills/`, `mcp/`, `rules/`, `GEMINI.md`, `MEMORY.md`, and `settings.json` from Termux on startup and via 1-tap button in **Eski Sohbetler & Yedek**.
- **S-Pen Mode Fix:** Disabled Android/One UI stylus handwriting hijack on WebView (`setAutoHandwritingEnabled(false)`), ignored synthetic `mouse` events after `pen`/`touch` (preventing S-Pen from flipping to Keyboard mode), added Air View `pointermove` detection, and stabilized S-Pen dock hover.

---

# Antigravity for Android v2.8.0 — Old Chat Import/Export & Background Notifications

- **Import Old Chats & Export Backup (`ChatTransferManager`):** Import Antigravity chats (`conversations/`, `brain/`, `annotations/`) from a PC/Termux folder (`ACTION_OPEN_DOCUMENT_TREE`) or `.zip`/`.db`/`.pb` files (`ACTION_OPEN_DOCUMENT`, zip-slip protected), or export all chats to `Downloads/antigravity-chats-*.zip`. Automatically refreshes core on import.
- **Background Task Completion Notifications (`TaskNotifier`):** Sends a high-priority local Android notification when a long-running agent generation (`>= 4s`) finishes while the app is in the background (toggleable in Mode Popover).

---

# Antigravity for Android v2.7.1 — Keyboard & UI Bugfix Release

- **Soft Keyboard Resize Fix (Android Bug 5497):** Added `ViewTreeObserver` IME height tracking in `MainActivity` so `adjustResize` works cleanly even in Immersive Fullscreen.
- **Zero-Pinch & Focus Stability:** Disabled WebView zoom controls, locked `textZoom=100`, disabled `loadWithOverviewMode`, added `user-scalable=no, interactive-widget=resizes-content`, and guarded `requestFocus()` against focus jumps.
- **Web UI Fixes:** Removed `transform: translateZ(0)` from `gpu.js` (fixed `position: fixed` menu offsets), made `#agy-top-reveal` `pointer-events: none` unless header is hidden, removed button `min-width/min-height` inflation, preserved `window.__onDirectoryPicked` chaining, and moved Quick Slash Bar to `top: 10px; right: 56px`.

---

# Antigravity for Android v2.7.0 — Video Showcase & Full-Fit Tablet Workstation

- **Zero-Zoom Full-Fit UI:** Removed CSS zoom scaling so every panel, button, and toolbar fits cleanly on screen in all 3 modes (`Touch`, `S-Pen`, `Keyboard`).
- **Mode Switch HUD Toast & AMOLED Black:** Added top-center mode transition pill (`Parmak Modu` / `S-Pen Modu` / `Klavye Modu • 1:1 PC`), pure `#000000` AMOLED toggle, and soft-keyboard composer scroll protection.
- **Native Android Folder Picker (`📁 Klasör Seç`):** Wired `Android.openDirectoryPicker()` into Workspace Switcher with automatic recent-list saving.
- **Quick Slash Bar & Live Engine HUD:** Added toggleable `/plan`, `/goal`, `/grill-me`, `/compact`, `Esc` floating bar and live Engine Status modal (`v2.37.0` Core + local ping ms, `Ctrl+Shift+I`).

---

# Antigravity for Android v2.6.2 — 3-Mode Tablet UI

- **3-Mode Input Engine (`Touch` / `S-Pen` / `Keyboard`):** Auto-detects pointer type, Samsung DeX, and hardware keyboard; keeps `Keyboard` mode 1:1 PC Antigravity while applying ergonomic scaling (`118%` Touch / `108%` S-Pen), hover-button reveal, and compact split-screen layout on tablet.
- **Immersive Fullscreen & Auto-Hide Header:** Launches directly in Immersive Sticky Fullscreen (swipe from top for status bar) and auto-hides the top header on downward scroll in Touch/S-Pen modes.
- **Cascading Back & Mode Popover:** Back gesture/button closes modals → dialogs → soft keyboard → double-back exit; added live Mode & Zoom slider popover + Workspace chip to `tablet_dock.js`.

---

# Antigravity for Android v2.6.1 — v2.37.0 Web UI Bundle

- **Web UI Upgrade (`v2.37.0`):** Extracted and bundled the official `v2.37.0` `main.js`, `compiled_tailwind.css`, `jetbox.css`, and `prism_bundle.js` from `language_server` (`--subclient_type hub`), bringing full Orchestrator + sub-agent UI support.

---

# Antigravity for Android v2.6.0 — Core v2.37.0 Upgrade

- **Core Upgrade (`v2.37.0`):** Upgraded embedded `language_server` to official Antigravity App `v2.37.0` (Linux ARM64) for latest models, orchestrators, and workflows.
- **Patch Compatibility:** Updated `sigill_handler`, `resolv_redirect`, and `crash_suppressor` in `modules/patches/` to support `v2.37.0` ELF layout.

---

# Antigravity for Android v2.5.2 — IPv4-First HTTPS Proxy Tunnel

- **IPv6 `no route to host` Fix:** Added an IPv4-first HTTP `CONNECT` tunnel in `SystemGatewayServer` (`127.0.0.1:45160`) and routed `language_server` outbound HTTPS through `HTTPS_PROXY`, resolving `connect: no route to host` on IPv4-only VPN tunnels.

---

# Antigravity for Android v2.5.1 — VPN DNS Fix

- **VPN & Fallback DNS Fix:** `DnsCollector` now detects `TRANSPORT_VPN` and prioritizes `1.1.1.1` / `8.8.8.8` before ISP DNS servers, and always appends public fallback DNS servers. `NetworkConfigWriter` drops `rotate` so the prioritized nameserver is tried first, preventing `oauth2.googleapis.com` DNS `i/o timeout` over VPN tunnels.

---

# Antigravity for Android v2.5.0 — Tablet & DeX Workstation Edition

## Release Packages

| Package | Application ID | Runtime Port | Description |
| :--- | :--- | :--- | :--- |
| **`antigravity.apk`** | `com.agy` | 45157 | Standard clean release with original Google account checks. |
| **`SHA256SUMS.txt`** | — | — | Cryptographic SHA-256 checksums. |

## What's New in v2.5.0

- **Auto Desktop Mode on Tablets:** `DesktopModePrefs` automatically enables Desktop Mode on devices with `smallestScreenWidthDp >= 600` (e.g., Galaxy Tab S9 FE, Samsung DeX) while preserving explicit user toggles.
- **Hardware Keyboard Shortcuts & Native Fullscreen:** `F11` toggles sticky immersive fullscreen via `AndroidBridge`; `Ctrl+Shift+D` toggles Desktop Mode; `Ctrl+Shift+W` opens the Workspace Switcher; `Ctrl+Shift+S` toggles the quick dock.
- **S-Pen / Mouse Hover Quick Dock & Workspace Switcher:** Lightweight, theme-aware edge dock inside WebView with instant access to Workspace Switcher, Terminal (`Ctrl+\``), Desktop Mode, Fullscreen, and Reload.
- **Viewport & Overscroll Polish:** `viewport.js` syncs `--agy-vvh` and `--agy-vvw` on `visualViewport` resize and `orientationchange`; `taps.js` adds `overscroll-behavior: contain`.
- **Security Hardening:** Dynamic per-session CSRF tokens (`secrets.token_hex(24)` in `start_core.sh`, `crypto.getRandomValues` + `; Secure` cookie flag in `csrf.js`), HTTPS loopback fix in `endpoints.js`, and `SECURITY.md`.

---

# Antigravity for Android v2.4.1

## Спецификация пакетов релиза

| Файл пакета | Идентификатор приложения | Порт рантайма | Описание |
| :--- | :--- | :--- | :--- |
| **`antigravity.apk`** | `com.agy` | 45157 | Стандартная редакция с оригинальными проверками Google (чистая версия без модификаций кода аутентификации). |
| **`antigravity-region-bypass.apk`** | `com.agy` | 45157 | Редакция с обходом проверки учетных записей (позволяет авторизоваться под аккаунтами, блокируемыми со стороны Google; требует наличия сетевого туннеля/VPN). |
| **`SHA256SUMS.txt`** | — | — | Криптографические контрольные суммы бинарных файлов. |

---

## Изменения и исправления (v2.4.1)

### 1. Поддержка встроенного веб-терминала и спавнера PTY (PR #19)
* **Низкоуровневый бинарный патч PTY-шеллы:** Устранено аварийное завершение терминала из-за отсутствия `/bin/bash` на Android. Реализован модульный бинарный патч с сохранением длины строки (`/bin/bash` ➔ `/bin///sh`, ровно 9 байт), безопасно перенаправляющий запросы спавнера ядра в системный шелл Android без сдвига смещений ELF-секций.
* **Приоритетная иерархия `$SHELL` в супервизоре процесса (`CoreEnvironment`):** Вместо жестко заданного `runtime/bin/bash` выстроена отказоустойчивая цепочка разрешения шелла:
  1. `$PREFIX/bin/bash` (полноценный bash окружения пользователя со всей поддержкой `.bashrc`, автодополнения и истории);
  2. `runtime/bin/bash` (встроенный bridge-рантайм);
  3. `/system/bin/sh` (гарантированный системный шелл Android).
* **Эмуляция терминала и база `terminfo`:** В окружение процесса добавлен экспорт `TERM=xterm-256color` и автоматическое подключение каталога `TERMINFO` из `$PREFIX/share/terminfo`, что предотвращает артефакты и искажения цветов и управляющих последовательностей ANSI в интерактивных консольных программах (`nano`, `htop`, mc).

### 2. Повышение стабильности локальной сборки пакетов (AAPT)
* В этапы сборки ресурсов `modules/builder/02_r_java.sh` и `modules/builder/06_package.sh` добавлен экспорт `export ANDROID_DATA="${ANDROID_DATA:-/data}"`. Это устраняет сбои компилятора `aapt` с кодом `SIGABRT (134)` при сборке APK непосредственно внутри ARM64 Android userspace.

---

## Ранее реализованные ключевые возможности (v2.4.0)

### 1. Безопасность и изоляция данных (Issue #6)
* Из релизных сборок полностью удален атрибут `android:debuggable="true"`.
* Устранена уязвимость, позволявшая локальному пользователю или стороннему приложению через `run-as com.agy` считывать OAuth-токены сессий и внутренние файлы конфигурации.
* Флаг отладки изолирован исключительно в dev-сборке (`com.agy.dev`).

### 2. Системный диалог выбора файлов (Issue #8)
* Устаревший ограниченный интерфейс Storage Access Framework (SAF) заменен на нативный системный Intent-селектор Android.
* Обеспечен прямой доступ к файлам, изображениям, видео и архивам из Галереи, Google Фото и любых сторонних файловых менеджеров.
* Реализовано автоматическое сохранение постоянных разрешений на чтение (`Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION`).

### 3. Совместимость с процессорами архитектуры ARMv8.0-A
* Добавлена библиотека динамической эмуляции атомарных инструкций `liblse_compat.so` и низкоуровневый перехватчик `sigill_handler`.
* Устранены аварийные завершения с кодом `SIGILL: illegal instruction` на устройствах с чипсетами Qualcomm Snapdragon 680/685 (Cortex-A53 / Redmi Note 12).

### 4. Оптимизация авторизации OAuth
* Полностью устранен дисковый опрос (polling с интервалом 80 мс) и создание промежуточных файлов при входе в учетную запись.
* Захват URL авторизации переведен на прямой перехват стандартного потока вывода ядра (stdout) с мгновенной отправкой Intent в системный браузер.

### 5. Аппаратный интерфейс фонарика
* Добавлена консольная утилита управления вспышкой камеры: `torch on` / `torch off`.

### 6. Фоновый планировщик задач (`agy-daemon`)
* Реализован системный микро-демон (<10 МБ RAM, 0% CPU в режиме ожидания) для выполнения отложенных и периодических задач по расписанию (cron, интервалы).
* Добавлена поддержка отслеживания изменений файлов и отправка нативных уведомлений в панель Android через `agy-notify`.

### 7. Диагностика запуска ядра
* В интерфейс ошибки инициализации сервера добавлены действия «Copy Logs» и «Save Logs» для быстрого экспорта журнала сбоя в буфер обмена или файл.

### 8. Модульная структура конвейера сборки
* Исходный код разнесен по изолированным модулям: `modules/patches`, `modules/runner`, `modules/builder`.
* Внедрена аргументная передача параметров компиляторам `@java_sources.txt` и `@class_files.txt`, исключающая ошибку переполнения буфера командной строки ядра Linux (`ARG_MAX` / `E2BIG`).

---

## Обновление и совместимость

Все сборки подписаны постоянным ключом проекта. Обновление устанавливается поверх предыдущих версий 2.x без удаления приложения. Пользовательские проекты в каталоге `Documents`, рабочее окружение и сессии полностью сохраняются.
