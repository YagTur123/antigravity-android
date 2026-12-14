package com.agy.core;

import android.content.Context;
import android.util.Log;

import com.agy.install.WebAssetsInstaller;
import com.agy.util.ErrorText;
import com.agy.util.IoUtil;
import com.agy.util.ProcessUtils;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Supervises the local Node.js Unified Multi-CLI Hub ({@code server.mjs} on
 * {@code 127.0.0.1:45165}). Performs preflight verification, clears stale
 * {@code logs/hub.port}, generates a per-session {@code X-AGY-Token}, probes
 * {@code /api/status}, and notifies {@link FallbackListener} on failure so
 * {@link CoreServerService} can fall back cleanly to Legacy AGY without
 * ever showing a blank screen.
 */
public final class UnifiedHubSupervisor {

    private static final String TAG = "UnifiedHubSupervisor";
    public static final int DEFAULT_HUB_PORT = 45165;
    private static final long STARTUP_TIMEOUT_MS = 12_000L;
    private static final int PROBE_CONNECT_TIMEOUT_MS = 400;
    private static final int PROBE_READ_TIMEOUT_MS = 800;
    private static final int MAX_HUB_RESTARTS = 3;

    public interface FallbackListener {
        void onFallbackToLegacy(String reason);
    }

    private final Context appContext;
    private final OpenUrlWatcher openUrlWatcher;
    private final FallbackListener fallbackListener;
    private final AtomicBoolean fallbackFired = new AtomicBoolean(false);

    private volatile Process process;
    private volatile boolean stopping = false;
    private Thread worker;

    public UnifiedHubSupervisor(Context context, OpenUrlWatcher openUrlWatcher,
                                FallbackListener fallbackListener) {
        this.appContext = context.getApplicationContext();
        this.openUrlWatcher = openUrlWatcher;
        this.fallbackListener = fallbackListener;
    }

    /**
     * Checks that unified web assets are installed, {@code $PREFIX/bin/node} is
     * executable, and {@code $HOME/web/unified-server/server.mjs} exists.
     */
    public static boolean preflight(Context context) {
        if (context == null) {
            return false;
        }
        Context appCtx = context.getApplicationContext();
        if (!WebAssetsInstaller.ensureInstalled(appCtx)) {
            Log.w(TAG, "preflight failed: unified web assets unavailable");
            return false;
        }
        File filesDir = appCtx.getFilesDir();
        File nodeBin = new File(filesDir, "usr/bin/node");
        if (!nodeBin.isFile() || !nodeBin.canExecute()) {
            Log.w(TAG, "preflight failed: node binary missing or not executable at " + nodeBin);
            return false;
        }
        File serverMjs = WebAssetsInstaller.serverEntry(appCtx);
        if (!serverMjs.isFile() || !serverMjs.canRead()) {
            Log.w(TAG, "preflight failed: server.mjs missing at " + serverMjs);
            return false;
        }
        return true;
    }

    public static boolean probeStatus(int port, String token) {
        if (port <= 0 || port > 65535) {
            return false;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://127.0.0.1:" + port + "/api/status");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(PROBE_CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(PROBE_READ_TIMEOUT_MS);
            conn.setUseCaches(false);
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("X-AGY-Token", token);
            }
            return conn.getResponseCode() == 200;
        } catch (Exception ignored) {
            return false;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    public void start() {
        stopping = false;
        fallbackFired.set(false);
        worker = new Thread(this::runHub, "UnifiedHubThread");
        worker.start();
    }

    public void stop() {
        stopping = true;
        Process proc = this.process;
        this.process = null;
        destroyProcess(proc);
        clearStalePortFile(new File(appContext.getFilesDir(), "logs/hub.port"));
        CoreRuntimeState.hubPort = 0;
        CoreRuntimeState.hubToken = "";
        if (worker != null) {
            worker.interrupt();
        }
    }

    private void runHub() {
        File filesDir = appContext.getFilesDir();
        File portFile = new File(filesDir, "logs/hub.port");
        int attempt = 0;
        while (!stopping) {
            Writer log = openHubLog(filesDir);
            try {
                CoreRuntimeState.lastError = null;
                CoreRuntimeState.restarting = false;
                if (!preflight(appContext)) {
                    writeLogLine(log, "Unified Hub preflight failed; falling back to legacy UI.");
                    triggerFallback("Unified Hub preflight failed");
                    break;
                }
                clearStalePortFile(portFile);
                String sessionToken = generateToken();
                Process proc = launchNodeProcess(filesDir, portFile, sessionToken);
                this.process = proc;

                final Writer streamWriter = log;
                Thread streamer = new Thread(() -> streamLog(proc, streamWriter), "UnifiedHubStreamThread");
                streamer.setDaemon(true);
                streamer.start();

                int readyPort = waitForReady(proc, portFile, sessionToken, log);
                if (readyPort <= 0) {
                    destroyProcess(proc);
                    this.process = null;
                    if (stopping) {
                        break;
                    }
                    writeLogLine(log, "Unified Hub did not become ready within "
                            + STARTUP_TIMEOUT_MS + "ms; falling back to legacy UI.");
                    triggerFallback("Unified Hub startup failed or timed out");
                    break;
                }

                long readyAt = System.currentTimeMillis();
                try {
                    proc.waitFor();
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                }
                this.process = null;
                if (stopping) {
                    break;
                }

                int code = ProcessUtils.exitCode(proc);
                if (System.currentTimeMillis() - readyAt >= CoreRestartPolicy.SUSTAINED_READY_MS) {
                    attempt = 0;
                }
                CoreRuntimeState.serverUrl = null;
                CoreRuntimeState.hubPort = 0;
                CoreRuntimeState.hubToken = "";
                attempt++;
                if (attempt > MAX_HUB_RESTARTS) {
                    writeLogLine(log, "Unified Hub crashed " + MAX_HUB_RESTARTS
                            + " times (last exit code " + code + "); falling back to legacy UI.");
                    triggerFallback("Unified Hub exited repeatedly (code " + code + ")");
                    break;
                }
                long delay = CoreRestartPolicy.delayFor(attempt);
                CoreRuntimeState.restarting = true;
                CoreRuntimeState.lastError = "Unified Hub exited unexpectedly (code " + code
                        + "); restarting in " + (delay / 1000) + "s (attempt "
                        + attempt + "/" + MAX_HUB_RESTARTS + ")";
                Log.w(TAG, CoreRuntimeState.lastError);
                writeLogLine(log, CoreRuntimeState.lastError);
                CoreLogWriter.closeQuietly(log);
                log = null;
                sleepInterruptible(delay);
            } catch (Exception e) {
                if (stopping) {
                    break;
                }
                Log.e(TAG, "Unified Hub launch error", e);
                writeLogLine(log, "Unified Hub launch error: " + ErrorText.describe(e));
                triggerFallback("Unified Hub launch error: " + ErrorText.describe(e));
                break;
            } finally {
                CoreLogWriter.closeQuietly(log);
            }
        }
    }

    private Process launchNodeProcess(File filesDir, File portFile, String sessionToken) throws IOException {
        File prefix = new File(filesDir, "usr");
        File prefixBin = new File(prefix, "bin");
        File prefixLib = new File(prefix, "lib");
        File tmpDir = new File(prefix, "tmp");
        if (!tmpDir.isDirectory()) {
            tmpDir.mkdirs();
        }
        File logsDir = portFile.getParentFile();
        if (logsDir != null && !logsDir.isDirectory()) {
            logsDir.mkdirs();
        }

        File nodeBin = new File(prefixBin, "node");
        File serverMjs = WebAssetsInstaller.serverEntry(appContext);

        ProcessBuilder pb = new ProcessBuilder(nodeBin.getAbsolutePath(), serverMjs.getAbsolutePath());
        pb.directory(filesDir);
        pb.redirectErrorStream(true);

        Map<String, String> env = pb.environment();
        String homePath = filesDir.getAbsolutePath();
        String prefixPath = prefix.getAbsolutePath();
        File runtimeBin = new File(filesDir, "runtime/bin");
        File appDataDir = new File(filesDir, ".gemini/antigravity-app");
        File appDataBin = new File(appDataDir, "bin");
        File localBin = new File(filesDir, ".local/bin");

        env.put("HOME", homePath);
        env.put("PREFIX", prefixPath);
        env.put("TMPDIR", tmpDir.isDirectory() ? tmpDir.getAbsolutePath() : appContext.getCacheDir().getAbsolutePath());
        env.put("ANTIGRAVITY_APP_DATA_DIR", appDataDir.getAbsolutePath());
        env.put("LD_LIBRARY_PATH", prefixLib.getAbsolutePath());

        File goDns = new File(prefixLib, "libagy-go-dns.so");
        File termuxExec = new File(prefixLib, "libtermux-exec.so");
        if (goDns.isFile() && termuxExec.isFile()) {
            env.put("LD_PRELOAD", goDns.getAbsolutePath() + ":" + termuxExec.getAbsolutePath());
        } else if (termuxExec.isFile()) {
            env.put("LD_PRELOAD", termuxExec.getAbsolutePath());
        } else if (goDns.isFile()) {
            env.put("LD_PRELOAD", goDns.getAbsolutePath());
        } else {
            env.remove("LD_PRELOAD");
        }

        env.put("PATH", prefixBin.getAbsolutePath()
                + ":" + runtimeBin.getAbsolutePath()
                + ":" + appDataBin.getAbsolutePath()
                + ":" + localBin.getAbsolutePath()
                + ":/system/bin");
        env.put("LANG", "C.UTF-8");
        env.put("LC_ALL", "C.UTF-8");

        File openSslCnf = new File(prefix, "etc/tls/openssl.cnf");
        if (openSslCnf.isFile()) {
            env.put("OPENSSL_CONF", openSslCnf.getAbsolutePath());
        }
        File certPem = new File(prefix, "etc/tls/cert.pem");
        if (certPem.isFile()) {
            env.put("SSL_CERT_FILE", certPem.getAbsolutePath());
            env.put("CURL_CA_BUNDLE", certPem.getAbsolutePath());
        }

        env.put("AGY_HUB_PORT", String.valueOf(DEFAULT_HUB_PORT));
        env.put("AGY_HUB_PORT_FILE", portFile.getAbsolutePath());
        env.put("AGY_HUB_TOKEN", sessionToken);
        env.put("AGY_MESH_MCP", new File(prefixBin, "agy-mesh-mcp").getAbsolutePath());

        return pb.start();
    }

    private int waitForReady(Process proc, File portFile, String sessionToken, Writer log) {
        long start = System.currentTimeMillis();
        while (System.currentTimeMillis() - start < STARTUP_TIMEOUT_MS) {
            if (stopping) {
                return -1;
            }
            if (!ProcessUtils.isAlive(proc)) {
                int code = ProcessUtils.exitCode(proc);
                ProcessUtils.sleep(150);
                writeLogLine(log, "Unified Hub exited before ready (exit code " + code + ")");
                return -1;
            }
            int port = resolveCandidatePort(portFile);
            if (probeStatus(port, sessionToken)) {
                // Publish mode/port/token BEFORE serverUrl so MainActivity never observes partial state.
                CoreRuntimeState.effectiveUiMode = CoreRuntimeState.UI_MODE_UNIFIED;
                CoreRuntimeState.hubPort = port;
                CoreRuntimeState.hubToken = sessionToken;
                CoreRuntimeState.lastError = null;
                CoreRuntimeState.restarting = false;
                CoreRuntimeState.readyGeneration++;
                CoreRuntimeState.serverUrl = "http://127.0.0.1:" + port + "/";
                Log.i(TAG, "Unified Hub ready on http://127.0.0.1:" + port + "/");
                writeLogLine(log, "Unified Hub ready on http://127.0.0.1:" + port + "/");
                return port;
            }
            ProcessUtils.sleep(100);
        }
        return -1;
    }

    private int resolveCandidatePort(File portFile) {
        if (portFile != null && portFile.isFile() && portFile.length() > 0 && portFile.length() <= 32) {
            try (FileInputStream in = new FileInputStream(portFile)) {
                String raw = IoUtil.readAll(in, "UTF-8").trim();
                int parsed = Integer.parseInt(raw);
                if (parsed > 0 && parsed <= 65535) {
                    return parsed;
                }
            } catch (Throwable ignored) {
            }
        }
        return DEFAULT_HUB_PORT;
    }

    private void streamLog(Process proc, Writer log) {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                Log.d(TAG, line);
                writeLogLine(log, line);
                if (openUrlWatcher != null) {
                    openUrlWatcher.handleStreamLine(line);
                }
            }
        } catch (Exception e) {
            if (!stopping) {
                Log.w(TAG, "hub log stream ended", e);
            }
        }
    }

    private void triggerFallback(String reason) {
        if (stopping) {
            return;
        }
        if (fallbackFired.compareAndSet(false, true) && fallbackListener != null) {
            fallbackListener.onFallbackToLegacy(reason);
        }
    }

    private static Writer openHubLog(File filesDir) {
        try {
            File dir = new File(filesDir, "logs");
            if (!dir.isDirectory()) {
                dir.mkdirs();
            }
            return new OutputStreamWriter(
                    new FileOutputStream(new File(dir, "hub.log"), false),
                    StandardCharsets.UTF_8);
        } catch (Exception e) {
            Log.w(TAG, "cannot open hub.log", e);
            return null;
        }
    }

    private static void writeLogLine(Writer log, String line) {
        CoreLogWriter.writeLine(log, line);
    }

    private static void clearStalePortFile(File portFile) {
        if (portFile != null && portFile.exists()) {
            portFile.delete();
        }
    }

    private static String generateToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        char[] hex = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            out[i * 2] = hex[v >>> 4];
            out[i * 2 + 1] = hex[v & 0x0F];
        }
        return new String(out);
    }

    private void sleepInterruptible(long ms) {
        long end = System.currentTimeMillis() + ms;
        while (!stopping) {
            long left = end - System.currentTimeMillis();
            if (left <= 0) {
                return;
            }
            ProcessUtils.sleep(Math.min(left, 250));
        }
    }

    private static void destroyProcess(Process proc) {
        if (proc == null) {
            return;
        }
        try {
            proc.destroy();
            long deadline = System.currentTimeMillis() + 300L;
            while (ProcessUtils.isAlive(proc) && System.currentTimeMillis() < deadline) {
                ProcessUtils.sleep(50);
            }
            if (ProcessUtils.isAlive(proc)) {
                proc.destroyForcibly();
            }
        } catch (Throwable ignored) {
        }
    }
}
