# Uygulama Planı: Unified Multi-CLI Chat & 3-Way Agent Mesh (`antigravity-android`)

## Amaç

`antigravity-android` uygulamasındaki kapalı kaynaklı Google Jetski/AGY sohbet arayüzünü (`web/main.js` + `language_server` zorunluluğu), **tamamen kendi yazdığımız, açık kaynaklı, hafif ve tüm modellere bağlanabilen tek bir sohbet arayüzü ve yerel orkestratör** ile değiştirmek.

Bu mimari ile:
1. **Asıl sohbet ekranında tek bir model seçiciden** **Gemini CLI**, **OpenAI Codex CLI** ve **Anthropic Claude Code CLI** modellerinin tamamı seçilip aynı sohbet akışında kullanılabilecek.
2. **Aynı sohbet içinde model değiştirilebilecek** (ör. 1. turda Claude Opus, 2. turda Codex GPT-5.4, 3. turda Gemini Pro — orkestratör bağlamı otomatik aktarır).
3. **3 CLI birbirleriyle konuşabilecek:**
   - **MCP Mesh (Araç Düzeyinde):** Her CLI diğer ikisini MCP aracı (`ask_codex`, `ask_claude`, `ask_gemini`) olarak çağırıp görev devredebilir, kod inceletebilir veya ikinci görüş alabilir.
   - **Sohbet İçi `@mention` / Konsey Modu (Arayüz Düzeyinde):** Tek mesajda `@codex`, `@claude`, `@gemini` veya `@all` yazarak modelleri paralel çalıştırabilir ya da birbirlerinin çıktısını yorumlatabilirsin.
4. **Opsiyonel Geri Dönüş (Legacy AGY):** Ayarlar'dan tek dokunuşla eski Google AGY arayüzüne (`https://127.0.0.1:45157`) geçebilme seçeneği korunacak (varsayılan: yeni **Unified Chat UI**).

---

## Mimari Genel Bakış

```mermaid
flowchart TB
    WV["Android WebView<br/>Bizim Açık Kaynak Unified Chat UI<br/>(Tek Model Seçici · @mention · Markdown · Login)"]
    AB["AndroidBridge (Java)<br/>Tema, Klasör Seçici, Galeri, Bildirim, Geri Tuşu"]
    SVC["CoreServerService (Foreground Service)<br/>agy-hub-server.mjs yaşam döngüsü + WakeLock"]
    HUB["agy-hub-server.mjs (Node.js · 127.0.0.1:45165)<br/>Auth Token · SSE Streaming · Session Store · Context Bridge"]
    MESH["agy-mesh-mcp (MCP Stdio Router)<br/>ask_codex / ask_claude / ask_gemini + AGY_MESH_DEPTH<=2"]
    C1["OpenAI Codex CLI<br/>codex exec --json"]
    C2["Claude Code CLI<br/>claude -p --output-format stream-json"]
    C3["Gemini CLI<br/>gemini -p --output-format stream-json"]

    WV <-->|"Same-Origin HTTP + SSE"| HUB
    WV <-->|"Native Hooks"| AB
    SVC --> HUB
    HUB --> C1
    HUB --> C2
    HUB --> C3
    C1 <--> MESH
    C2 <--> MESH
    C3 <--> MESH
    MESH -.-> C1
    MESH -.-> C2
    MESH -.-> C3
```

**Neden yerel Node.js sunucusu (`127.0.0.1:45165`)?**
- Cihazda `node v24.23.0` kurulu ve `app/src/main/res/xml/network_security_config.xml` `127.0.0.1` cleartext trafiğine zaten izin veriyor.
- Gerçek **SSE canlı akış**, anlık durdurma (`abort`), ortak sohbet geçmişi ve uygulama içi CLI login akışı temiz şekilde çalışır.
- Eski Google AGY arayüzü de silinmez: Ayarlar'dan tek anahtarla **"Legacy AGY"** moduna dönülebilir.

---

## 1. Alt Katman: 3 CLI Kurulumu & 3'lü MCP Ağı (`$PREFIX`)

1. **CLI Kurulumları (`$PREFIX/bin`):**
   - `pkg install codex npm` (`codex 0.174.0` ARM64 + `npm`)
   - `npm install -g @anthropic-ai/claude-code @google/gemini-cli`
   - `agy-fix-paths` (Android shebang düzeltmesi)
2. **Yeni MCP Yönlendiricisi (`$PREFIX/bin/agy-mesh-mcp`, kaynak: `env/overlay/usr/bin/agy-mesh-mcp`):**
   - Tek dosyalık hafif Node.js MCP (`stdio`, JSON-RPC 2.0) sunucusu.
   - 3 araç sunar: `ask_codex`, `ask_claude`, `ask_gemini` (`prompt`, `model?`, `cwd?`).
   - **Sonsuz döngü koruması:** `AGY_MESH_DEPTH` sayacı ile en fazla 2 derinlikte zincirleme çağrıya izin verir, timeout durumunda alt süreci temizce kapatır.
3. **3'lü MCP Kaydı:**
   - `~/.codex/config.toml` → `[mcp_servers.agy_mesh]` (`agy-mesh-mcp --caller codex`)
   - `~/.claude.json` → `agy_mesh` (`agy-mesh-mcp --caller claude`)
   - `~/.gemini/settings.json` ve `~/.gemini/config/mcp_config.json` → `agy_mesh` (`agy-mesh-mcp --caller gemini`)

---

## 2. Yerel Orkestratör Sunucusu (`web/unified-server/`)

- **`web/unified-server/server.mjs`** *(NEW)*:
  - `127.0.0.1:45165` (fallback + `logs/hub.port`), per-session rastgele `X-AGY-Token` doğrulaması.
  - `GET /api/status`: 3 CLI'ın kurulu/giriş yapılmış durumu, sürümleri ve model listeleri.
  - `GET/POST/DELETE /api/sessions`: Birleşik sohbet geçmişi (`$HOME/.gemini/antigravity-app/unified_chats/`).
  - `POST /api/chat/stream`: SSE canlı akış.
    - **Aynı sohbette model değiştirme:** Sağlayıcı aynıysa yerel `--resume` / `exec resume` oturumu sürdürülür; sağlayıcı değişirse (ör. Claude → Codex → Gemini) son mesaj bağlamı otomatik yeni CLI'a aktarılır.
    - **`@mention` / Konsey modu:** Tek mesajda `@codex`, `@claude`, `@gemini` veya `@all` ile birden fazla modeli paralel veya sırayla (ör. *Plan → Kod → İnceleme*) çalıştırma.
  - `POST /api/chat/abort`: Çalışan süreci anında kesme.
  - `POST /api/auth/run`: CLI giriş akışlarını / API anahtarı kaydını doğrudan arayüzden yönetme.
- **`web/unified-server/adapters/{codex,claude,gemini}.mjs`** *(NEW)*:
  - Her CLI için shell enjeksiyonsuz `spawn` adaptörü ve `stream-json` / `--json` çıktılarını ortak SSE event şemasına (`token`, `tool_start`, `tool_end`, `session`, `error`, `done`) çeviren parser.

---

## 3. Yeni Açık Kaynak Unified Chat UI (`web/unified-ui/`)

- **`web/unified-ui/{index.html,styles.css,app.js}`** *(NEW)*:
  - **Birleşik Model Seçici:** Tek menüde tüm modeller gruplanır (**Codex**, **Claude Code**, **Gemini**, **Konsey / All 3**), yanlarında canlı durum rozeti (Hazır / Giriş Gerekli).
  - **Ana Sohbet Akışı:** Canlı streaming Markdown, kopyalanabilir kod blokları, daraltılabilir **araç ve ajan-arası konuşma kartları** (*"Claude → Codex (MCP)"*), `@codex / @claude / @gemini / @all` tamamlama, Durdur/Yeniden Üret.
  - **Sol Çekmece & Ayarlar:** Sohbet geçmişi, klasör seçici (`AndroidBridge.openDirectoryPicker()`), Dark / Light / AMOLED tema, CLI Giriş/Durum ekranı, **"Legacy AGY (Google UI)"** geçiş anahtarı.
  - Galaxy S25 mobil IME klavye, Android geri tuşu (`window.__agHandleBack`) ve DeX/tablet görünümüyle tam uyumlu.

---

## 4. Android Host Entegrasyonu (`app/src/main/java/com/agy/`)

- **`app/src/main/java/com/agy/core/UnifiedHubSupervisor.java`** *(NEW)*: `node $HOME/web/unified-server/server.mjs` sürecini yönetir, rastgele token üretir, çökmede yeniden başlatır.
- **`app/src/main/java/com/agy/core/CoreServerService.java`** *(MODIFY)*: `UnifiedHubSupervisor`'ı başlatır. Varsayılan `"unified"` modda ağır Google `language_server`'ı boşuna çalıştırmaz (RAM/pil tasarrufu); yalnızca `"legacy"` mod seçilirse başlatır.
- **`app/src/main/java/com/agy/ui/webview/AppLoader.java`** *(MODIFY)*: `"unified"` modda `http://127.0.0.1:<hubPort>/?token=<token>&hostTheme=<theme>` yükler; `"legacy"` modda mevcut Google arayüzünü korur.
- **`app/src/main/java/com/agy/bridge/AndroidBridge.java`** *(MODIFY)*: `getUiMode()` / `setUiMode(String mode)` ekler.
- **`modules/builder/`** *(MODIFY)*: `web/unified-server/` ve `web/unified-ui/` dosyalarını APK asset paketine dahil eder. *(Not: On-device APK derlemek için `pkg install openjdk-21` gerekir.)*

---

## Doğrulama Planı

1. **CLI & MCP Mesh Testi:**
   ```bash
   codex --version && claude --version && gemini --version
   node --check "$PREFIX/bin/agy-mesh-mcp"
   ```
   - `agy-mesh-mcp` JSON-RPC `initialize` + `tools/list` + `AGY_MESH_DEPTH=2` derinlik sınırı testi.
2. **Orkestratör Testi:**
   ```bash
   node --check web/unified-server/server.mjs
   ```
   - `/api/status`, `/api/sessions`, `/api/chat/stream` `curl` testleri.
3. **APK Derleme & Test:**
   ```bash
   bash test_all_modules.sh
   bash build.sh --dev --fast
   ```
   - `dist/antigravity-dev.apk` üretimi ve `rish -c "pm install -r dist/antigravity-dev.apk"` kurulumu.
