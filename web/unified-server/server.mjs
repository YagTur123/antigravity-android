import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as codexAdapter from './adapters/codex.mjs';
import * as claudeAdapter from './adapters/claude.mjs';
import * as geminiAdapter from './adapters/gemini.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOST = '127.0.0.1';
const HOME_DIR = process.env.HOME || os.homedir();
const UI_DIR = path.resolve(__dirname, '../unified-ui');
const SESSIONS_DIR = path.join(HOME_DIR, '.gemini', 'antigravity-app', 'unified_chats');
const ENV_STORE_PATH = path.join(HOME_DIR, '.agy_unified_env.json');
const DEFAULT_PORT = Number.parseInt(process.env.AGY_HUB_PORT || '45165', 10) || 45165;
const PORT_FILE = process.env.AGY_HUB_PORT_FILE || path.join(HOME_DIR, 'logs', 'hub.port');
const HUB_TOKEN = (process.env.AGY_HUB_TOKEN && process.env.AGY_HUB_TOKEN.trim())
  ? process.env.AGY_HUB_TOKEN.trim()
  : crypto.randomBytes(24).toString('hex');
const HUB_TOKEN_BUF = Buffer.from(HUB_TOKEN, 'utf8');

const ADAPTERS = {
  codex: codexAdapter,
  claude: claudeAdapter,
  gemini: geminiAdapter,
};
const PROVIDER_ORDER = ['claude', 'codex', 'gemini'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// Map<requestId, { controller, sessionId }>
const activeStreams = new Map();
let boundPort = DEFAULT_PORT;

fs.mkdirSync(SESSIONS_DIR, { recursive: true });

function safeEqualToken(candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const candBuf = Buffer.from(candidate, 'utf8');
  if (candBuf.length !== HUB_TOKEN_BUF.length) return false;
  return crypto.timingSafeEqual(candBuf, HUB_TOKEN_BUF);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function extractToken(req, urlObj, allowCookie = false) {
  const headerToken = req.headers['x-agy-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const queryToken = urlObj.searchParams.get('token');
  if (queryToken && queryToken.trim()) {
    return queryToken.trim();
  }
  if (allowCookie) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.agy_hub_tok) return cookies.agy_hub_tok;
  }
  return '';
}

function loadExtraEnv() {
  try {
    const raw = fs.readFileSync(ENV_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) clean[k] = v.trim();
      }
      return clean;
    }
  } catch {
    // file absent or unreadable
  }
  return {};
}

function saveExtraEnv(updates) {
  const current = loadExtraEnv();
  const next = { ...current };
  for (const [k, v] of Object.entries(updates)) {
    if (typeof v === 'string' && v.trim()) {
      next[k] = v.trim();
    } else if (v === null) {
      delete next[k];
    }
  }
  fs.writeFileSync(ENV_STORE_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
  try { fs.chmodSync(ENV_STORE_PATH, 0o600); } catch {}
  return next;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function sanitizeSessionId(rawId) {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(trimmed)) return null;
  return trimmed;
}

function sessionPath(id) {
  return path.join(SESSIONS_DIR, `${id}.json`);
}

function createSessionObject({ id, title, provider, model, cwd } = {}) {
  const now = new Date().toISOString();
  const safeId = sanitizeSessionId(id) || `chat_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const activeProvider = (provider && (ADAPTERS[provider] || provider === 'council')) ? provider : 'claude';
  const activeModel = typeof model === 'string' && model.trim()
    ? model.trim()
    : (ADAPTERS[activeProvider]?.PROVIDER_INFO.defaultModel || 'council');
  return {
    id: safeId,
    title: (typeof title === 'string' && title.trim()) ? title.trim().slice(0, 120) : 'New Chat',
    createdAt: now,
    updatedAt: now,
    activeProvider,
    activeModel,
    lastProvider: null,
    cwd: (typeof cwd === 'string' && cwd.trim()) ? cwd.trim() : HOME_DIR,
    providerSessions: { codex: null, claude: null, gemini: null },
    messages: [],
  };
}

function readSession(id) {
  const safeId = sanitizeSessionId(id);
  if (!safeId) return null;
  try {
    const raw = fs.readFileSync(sessionPath(safeId), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.providerSessions) parsed.providerSessions = { codex: null, claude: null, gemini: null };
    if (!Array.isArray(parsed.messages)) parsed.messages = [];
    return parsed;
  } catch {
    return null;
  }
}

function writeSession(session) {
  const safeId = sanitizeSessionId(session?.id);
  if (!safeId) throw new Error('Invalid session ID');
  session.updatedAt = new Date().toISOString();
  const target = sessionPath(safeId);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(session, null, 2), 'utf8');
  fs.renameSync(tmp, target);
  return session;
}

function listSessions() {
  let files = [];
  try {
    files = fs.readdirSync(SESSIONS_DIR);
  } catch {
    return [];
  }
  const items = [];
  for (const name of files) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    const s = readSession(id);
    if (!s) continue;
    items.push({
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      activeProvider: s.activeProvider,
      activeModel: s.activeModel,
      cwd: s.cwd,
      messageCount: s.messages.length,
    });
  }
  items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return items;
}

function deleteSession(id) {
  const safeId = sanitizeSessionId(id);
  if (!safeId) return false;
  try {
    fs.unlinkSync(sessionPath(safeId));
    return true;
  } catch {
    return false;
  }
}

function checkMeshAvailable() {
  const candidates = [
    '/data/user/0/com.agy/files/usr/bin/agy-mesh-mcp',
    path.join(HOME_DIR, 'usr', 'bin', 'agy-mesh-mcp'),
    path.resolve(__dirname, '../../env/overlay/bin/agy-mesh-mcp'),
  ];
  for (const p of candidates) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return true;
    } catch {
      // continue
    }
  }
  return false;
}

async function getAllStatus() {
  const extraEnv = loadExtraEnv();
  const [codex, claude, gemini] = await Promise.all([
    codexAdapter.getStatus(extraEnv),
    claudeAdapter.getStatus(extraEnv),
    geminiAdapter.getStatus(extraEnv),
  ]);
  return {
    ok: true,
    port: boundPort,
    pid: process.pid,
    meshAvailable: checkMeshAvailable(),
    providers: { codex, claude, gemini },
  };
}

function parseMentionsAndTargets(prompt, fallbackProvider) {
  const text = String(prompt || '');
  const matches = [...text.matchAll(/(?:^|\s)@(codex|claude|gemini|all)\b/gi)];
  const targets = [];
  let isAll = false;

  for (const m of matches) {
    const tag = m[1].toLowerCase();
    if (tag === 'all') {
      isAll = true;
    } else if (!targets.includes(tag)) {
      targets.push(tag);
    }
  }

  const strippedPrompt = text.replace(/(?:^|\s)@(?:codex|claude|gemini|all)\b/gi, ' ').trim() || text.trim();

  if (isAll || fallbackProvider === 'council') {
    return { isCouncil: true, targets: [...PROVIDER_ORDER], cleanPrompt: strippedPrompt };
  }
  if (targets.length > 0) {
    return { isCouncil: targets.length > 1, targets, cleanPrompt: strippedPrompt };
  }
  const chosen = ADAPTERS[fallbackProvider] ? fallbackProvider : 'claude';
  return { isCouncil: false, targets: [chosen], cleanPrompt: text.trim() };
}

function buildHandoffPrompt(session, targetProvider, userPrompt) {
  const hasNativeResume = Boolean(session.providerSessions?.[targetProvider]);
  const switchingProvider = session.lastProvider && session.lastProvider !== targetProvider;
  const recentMessages = (session.messages || []).slice(-10, -1); // exclude just-appended user msg

  if (recentMessages.length === 0 || (hasNativeResume && !switchingProvider)) {
    return userPrompt;
  }

  const lines = [
    '[Conversation context handoff from previous turns]',
  ];
  let charCount = 0;
  for (const msg of recentMessages) {
    const roleLabel = msg.role === 'user' ? 'User' : `Assistant (${msg.provider || 'agent'})`;
    const body = String(msg.text || '').slice(0, 2000);
    const entry = `${roleLabel}: ${body}`;
    if (charCount + entry.length > 12000) break;
    lines.push(entry);
    charCount += entry.length;
  }
  lines.push('[End of context handoff]');
  lines.push('');
  lines.push(`Current user request: ${userPrompt}`);
  return lines.join('\n');
}

function writeSseEvent(res, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function handleChatStream(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }

  const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!rawPrompt) {
    sendJson(res, 400, { error: 'Prompt is required' });
    return;
  }

  let session = body.sessionId ? readSession(body.sessionId) : null;
  if (!session) {
    session = createSessionObject({
      id: body.sessionId,
      title: rawPrompt.slice(0, 48),
      provider: body.provider,
      model: body.model,
      cwd: body.cwd,
    });
  }

  if (typeof body.cwd === 'string' && body.cwd.trim()) {
    session.cwd = body.cwd.trim();
  }
  if (typeof body.provider === 'string' && (ADAPTERS[body.provider] || body.provider === 'council')) {
    session.activeProvider = body.provider;
  }
  if (typeof body.model === 'string' && body.model.trim()) {
    session.activeModel = body.model.trim();
  }
  if (session.messages.length === 0 && (!session.title || session.title === 'New Chat')) {
    session.title = rawPrompt.replace(/\s+/g, ' ').slice(0, 60);
  }

  const userMessage = {
    id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    role: 'user',
    text: rawPrompt,
    timestamp: new Date().toISOString(),
  };
  session.messages.push(userMessage);
  writeSession(session);

  const requestId = (typeof body.requestId === 'string' && body.requestId.trim())
    ? body.requestId.trim()
    : `req_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  const controller = new AbortController();
  activeStreams.set(requestId, { controller, sessionId: session.id });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) {
      res.write(': heartbeat\n\n');
    }
  }, 15000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  const onClose = () => {
    controller.abort();
  };
  req.on('close', onClose);
  res.on('close', onClose);

  writeSseEvent(res, {
    type: 'meta',
    requestId,
    sessionId: session.id,
    title: session.title,
  });

  const extraEnv = loadExtraEnv();
  const { isCouncil, targets, cleanPrompt } = parseMentionsAndTargets(rawPrompt, body.provider || session.activeProvider);
  const councilMode = body.councilMode === 'sequential' ? 'sequential' : 'parallel';

  // Determine which targets to run when in Council mode (prefer installed ones if some are missing,
  // unless none are installed in which case run all so user gets clear diagnostic per CLI).
  let runTargets = targets;
  if (isCouncil) {
    const statuses = await Promise.all(targets.map((p) => ADAPTERS[p].getStatus(extraEnv)));
    const installedTargets = statuses.filter((s) => s.installed).map((s) => s.id);
    if (installedTargets.length > 0) {
      runTargets = installedTargets;
    }
  }

  const runSingleTarget = async (providerId, promptOverride = null) => {
    const adapter = ADAPTERS[providerId];
    const requestedModel = (!isCouncil && providerId === session.activeProvider && typeof body.model === 'string' && body.model.trim())
      ? body.model.trim()
      : undefined;
    const promptToSend = promptOverride || buildHandoffPrompt(session, providerId, cleanPrompt);
    const resumeId = (!isCouncil && session.providerSessions?.[providerId]) ? session.providerSessions[providerId] : null;

    const assistantMsg = {
      id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      role: 'assistant',
      provider: providerId,
      model: requestedModel || adapter.PROVIDER_INFO.defaultModel,
      text: '',
      tools: [],
      errors: [],
      timestamp: new Date().toISOString(),
    };

    const result = await adapter.runChat({
      prompt: promptToSend,
      model: requestedModel,
      cwd: session.cwd,
      sessionId: resumeId,
      signal: controller.signal,
      env: extraEnv,
      onEvent: (evt) => {
        if (evt.type === 'session' && evt.sessionId) {
          session.providerSessions[providerId] = evt.sessionId;
        } else if (evt.type === 'token' && typeof evt.text === 'string') {
          assistantMsg.text += evt.text;
        } else if (evt.type === 'tool_start') {
          assistantMsg.tools.push({
            id: evt.toolId,
            name: evt.name,
            input: evt.input,
            output: '',
            isError: false,
            done: false,
          });
        } else if (evt.type === 'tool_end') {
          const found = assistantMsg.tools.find((t) => t.id && t.id === evt.toolId);
          if (found) {
            found.output = evt.output;
            found.isError = Boolean(evt.isError);
            found.done = true;
          } else {
            assistantMsg.tools.push({
              id: evt.toolId,
              name: evt.name,
              output: evt.output,
              isError: Boolean(evt.isError),
              done: true,
            });
          }
        } else if (evt.type === 'error' && evt.message) {
          assistantMsg.errors.push(evt.message);
        }
        writeSseEvent(res, { ...evt, requestId, sessionId: session.id });
      },
    });

    if (result?.sessionId) {
      session.providerSessions[providerId] = result.sessionId;
    }
    if (assistantMsg.text || assistantMsg.tools.length > 0 || assistantMsg.errors.length > 0) {
      session.messages.push(assistantMsg);
      session.lastProvider = providerId;
    }
    return assistantMsg;
  };

  try {
    if (isCouncil && councilMode === 'sequential') {
      let priorOutputs = [];
      for (const providerId of runTargets) {
        if (controller.signal.aborted) break;
        const seqPrompt = priorOutputs.length === 0
          ? buildHandoffPrompt(session, providerId, cleanPrompt)
          : `${buildHandoffPrompt(session, providerId, cleanPrompt)}\n\n[Previous Council responses for your review/continuation]\n${priorOutputs.join('\n\n')}`;
        const msg = await runSingleTarget(providerId, seqPrompt);
        if (msg.text) {
          priorOutputs.push(`--- ${providerId.toUpperCase()} ---\n${msg.text}`);
        }
      }
    } else {
      await Promise.all(runTargets.map((providerId) => runSingleTarget(providerId)));
    }
    writeSession(session);
  } catch (err) {
    writeSseEvent(res, {
      type: 'error',
      requestId,
      sessionId: session.id,
      message: err?.message || 'Unexpected stream error',
    });
  } finally {
    clearInterval(heartbeat);
    activeStreams.delete(requestId);
    req.off('close', onClose);
    res.off('close', onClose);
    writeSseEvent(res, {
      type: 'stream_end',
      requestId,
      sessionId: session.id,
      aborted: controller.signal.aborted,
    });
    if (!res.writableEnded) res.end();
  }
}

async function handleChatAbort(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }

  const targetReqId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
  const targetSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  let abortedCount = 0;

  for (const [reqId, entry] of activeStreams.entries()) {
    if ((targetReqId && reqId === targetReqId) || (targetSessionId && entry.sessionId === targetSessionId) || (!targetReqId && !targetSessionId)) {
      entry.controller.abort();
      abortedCount++;
    }
  }
  sendJson(res, 200, { ok: true, abortedCount });
}

async function handleAuthRun(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }

  const provider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'status';

  if (provider && !ADAPTERS[provider]) {
    sendJson(res, 400, { error: `Unknown provider: ${provider}` });
    return;
  }

  if (action === 'set_key') {
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (!apiKey) {
      sendJson(res, 400, { error: 'apiKey is required' });
      return;
    }
    if (provider === 'codex') {
      saveExtraEnv({ OPENAI_API_KEY: apiKey });
      try {
        const codexDir = path.join(HOME_DIR, '.codex');
        fs.mkdirSync(codexDir, { recursive: true });
        fs.writeFileSync(path.join(codexDir, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: apiKey }, null, 2), { mode: 0o600 });
      } catch {
        // env store already saved
      }
    } else if (provider === 'claude') {
      saveExtraEnv({ ANTHROPIC_API_KEY: apiKey });
    } else if (provider === 'gemini') {
      saveExtraEnv({ GEMINI_API_KEY: apiKey });
    }
  }

  const status = await getAllStatus();
  sendJson(res, 200, {
    ok: true,
    provider: provider || 'all',
    status: provider ? status.providers[provider] : status.providers,
  });
}

function serveStaticFile(res, relPath, extraHeaders = {}) {
  const cleanRel = relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, '');
  const resolved = path.resolve(UI_DIR, cleanRel);
  if (!resolved.startsWith(UI_DIR + path.sep) && resolved !== path.join(UI_DIR, 'index.html')) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      sendJson(res, err.code === 'ENOENT' ? 404 : 500, { error: 'File not found' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', `http://${HOST}:${boundPort}`);
    const pathname = urlObj.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (pathname.startsWith('/api/')) {
      const token = extractToken(req, urlObj, false);
      if (!safeEqualToken(token)) {
        sendJson(res, 401, { error: 'Unauthorized: invalid or missing X-AGY-Token' });
        return;
      }

      if (method === 'GET' && pathname === '/api/status') {
        const status = await getAllStatus();
        sendJson(res, 200, status);
        return;
      }

      if (pathname === '/api/sessions') {
        if (method === 'GET') {
          sendJson(res, 200, { sessions: listSessions() });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const session = writeSession(createSessionObject(body));
          sendJson(res, 201, { session });
          return;
        }
      }

      if (pathname.startsWith('/api/sessions/')) {
        const rawId = decodeURIComponent(pathname.slice('/api/sessions/'.length));
        const safeId = sanitizeSessionId(rawId);
        if (!safeId) {
          sendJson(res, 400, { error: 'Invalid session ID' });
          return;
        }
        if (method === 'GET') {
          const session = readSession(safeId);
          if (!session) {
            sendJson(res, 404, { error: 'Session not found' });
            return;
          }
          sendJson(res, 200, { session });
          return;
        }
        if (method === 'DELETE') {
          const deleted = deleteSession(safeId);
          if (!deleted) {
            sendJson(res, 404, { error: 'Session not found' });
            return;
          }
          sendJson(res, 200, { ok: true, id: safeId });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/chat/stream') {
        await handleChatStream(req, res);
        return;
      }

      if (method === 'POST' && pathname === '/api/chat/abort') {
        await handleChatAbort(req, res);
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/run') {
        await handleAuthRun(req, res);
        return;
      }

      sendJson(res, 404, { error: 'API endpoint not found' });
      return;
    }

    // UI Document & Assets
    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const token = extractToken(req, urlObj, true);
      if (!safeEqualToken(token)) {
        sendJson(res, 401, { error: 'Unauthorized: missing or invalid token' });
        return;
      }
      serveStaticFile(res, 'index.html', {
        'Set-Cookie': `agy_hub_tok=${encodeURIComponent(HUB_TOKEN)}; HttpOnly; SameSite=Strict; Path=/`,
      });
      return;
    }

    if (method === 'GET' && (pathname === '/styles.css' || pathname === '/app.js')) {
      const token = extractToken(req, urlObj, true);
      if (!safeEqualToken(token)) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      serveStaticFile(res, pathname);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, err?.statusCode || 500, { error: err?.message || 'Internal Server Error' });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

function writePortFile(port) {
  if (!PORT_FILE) return;
  try {
    fs.mkdirSync(path.dirname(PORT_FILE), { recursive: true });
    fs.writeFileSync(PORT_FILE, `${port}\n`, 'utf8');
  } catch (err) {
    console.error(`[unified-hub] failed to write port file ${PORT_FILE}:`, err.message);
  }
}

function listenOnPort(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(server.address());
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

async function start() {
  let addr;
  try {
    addr = await listenOnPort(DEFAULT_PORT);
  } catch (err) {
    if (err && err.code === 'EADDRINUSE' && DEFAULT_PORT !== 0) {
      addr = await listenOnPort(0);
    } else {
      throw err;
    }
  }
  boundPort = addr.port;
  writePortFile(boundPort);
  console.log(`[unified-hub] listening on http://${HOST}:${boundPort}`);
}

function shutdown() {
  for (const entry of activeStreams.values()) {
    entry.controller.abort();
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((err) => {
  console.error('[unified-hub] startup failed:', err);
  process.exit(1);
});
