import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFIX_BIN = '/data/user/0/com.agy/files/usr/bin';

export const PROVIDER_INFO = {
  id: 'gemini',
  label: 'Gemini CLI',
  cliName: 'gemini',
  defaultModel: 'gemini-2.5-pro',
  models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3-pro-preview', 'gemini-3-flash-preview'],
};

function buildEnv(extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  const parts = (env.PATH || '').split(':').filter(Boolean);
  if (!parts.includes(PREFIX_BIN)) {
    env.PATH = parts.length ? `${PREFIX_BIN}:${env.PATH}` : PREFIX_BIN;
  }
  if (!env.AGY_MESH_DEPTH) env.AGY_MESH_DEPTH = '0';
  return env;
}

function resolveBin(name, env) {
  const parts = (env.PATH || '').split(':').filter(Boolean);
  for (const dir of parts) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // continue searching
    }
  }
  return null;
}

function execVersion(binPath, env) {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const child = spawn(binPath, ['--version'], { env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      if (!settled) {
        settled = true;
        resolve('');
      }
    }, 3000);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve('');
      }
    });
    child.on('close', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(out.trim().split(/\r?\n/)[0] || '');
      }
    });
  });
}

function checkAuth(extraEnv = {}) {
  const env = buildEnv(extraEnv);
  if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY) {
    return { authenticated: true, authMethod: 'api_key' };
  }
  const home = env.HOME || os.homedir();
  for (const rel of ['.gemini/oauth_creds.json', '.gemini/google_accounts.json']) {
    try {
      const raw = fs.readFileSync(path.join(home, rel), 'utf8').trim();
      if (raw && raw !== '{}' && raw !== '[]') {
        return { authenticated: true, authMethod: 'oauth' };
      }
    } catch {
      // ignore
    }
  }
  return { authenticated: false, authMethod: 'none' };
}

export async function getStatus(extraEnv = {}) {
  const env = buildEnv(extraEnv);
  const binPath = resolveBin(PROVIDER_INFO.cliName, env);
  const installed = Boolean(binPath);
  const version = installed ? await execVersion(binPath, env) : '';
  const auth = checkAuth(extraEnv);
  return {
    ...PROVIDER_INFO,
    installed,
    binPath,
    version,
    authenticated: auth.authenticated,
    authMethod: auth.authMethod,
    installHint: 'pkg install npm && npm install -g @google/gemini-cli && agy-fix-paths',
    loginHint: 'gemini (OAuth) or set GEMINI_API_KEY',
  };
}

function safeJsonParse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function runChat({ prompt, model, cwd, sessionId, signal, env: extraEnv = {}, onEvent }) {
  return new Promise((resolve) => {
    const emit = (evt) => {
      if (typeof onEvent === 'function') onEvent({ provider: 'gemini', ...evt });
    };

    const env = buildEnv(extraEnv);
    const binPath = resolveBin(PROVIDER_INFO.cliName, env);
    if (!binPath) {
      const msg = "Google Gemini CLI ('gemini') is not installed. Run: npm install -g @google/gemini-cli && agy-fix-paths";
      emit({ type: 'error', message: msg, code: 'ENOENT' });
      emit({ type: 'done', sessionId: sessionId || null, exitCode: 127 });
      resolve({ sessionId: sessionId || null, exitCode: 127 });
      return;
    }

    const workDir = cwd && fs.existsSync(cwd) ? cwd : (env.HOME || process.cwd());
    const cleanModel = typeof model === 'string' && model.trim() ? model.trim() : '';
    const args = ['-p', String(prompt || ''), '--output-format', 'stream-json'];
    if (cleanModel) args.push('-m', cleanModel);
    if (sessionId) args.push('--resume', sessionId);

    let activeSessionId = sessionId || null;
    let settled = false;
    let aborted = false;
    let sawError = false;
    let sawOutput = false;
    let lineBuf = '';
    let stderrBuf = '';
    let usage = null;
    const toolNamesById = new Map();

    const child = spawn(binPath, args, {
      cwd: workDir,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killChild = () => {
      if (child.killed) return;
      try { child.kill('SIGTERM'); } catch {}
      const t = setTimeout(() => {
        try { if (!child.killed) child.kill('SIGKILL'); } catch {}
      }, 1500);
      if (typeof t.unref === 'function') t.unref();
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const handleLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      const obj = safeJsonParse(line);
      if (!obj || typeof obj !== 'object') {
        sawOutput = true;
        emit({ type: 'token', text: `${rawLine}\n` });
        return;
      }

      if (obj.type === 'init' && obj.session_id) {
        activeSessionId = String(obj.session_id);
        emit({ type: 'session', sessionId: activeSessionId });
        return;
      }

      if (obj.type === 'message' && obj.role === 'assistant' && typeof obj.content === 'string') {
        sawOutput = true;
        emit({ type: 'token', text: obj.content });
        return;
      }

      if (obj.type === 'tool_use') {
        const id = obj.tool_id || `gemini_${Date.now()}`;
        const name = obj.tool_name || 'tool';
        toolNamesById.set(id, name);
        emit({ type: 'tool_start', toolId: id, name, input: obj.parameters || '' });
        return;
      }

      if (obj.type === 'tool_result') {
        const id = obj.tool_id || '';
        const name = toolNamesById.get(id) || 'tool';
        emit({
          type: 'tool_end',
          toolId: id,
          name,
          output: obj.output || obj.status || '',
          isError: obj.status === 'error',
        });
        return;
      }

      if (obj.type === 'error') {
        sawError = true;
        emit({ type: 'error', message: String(obj.message || obj.error || 'Gemini CLI error') });
        return;
      }

      if (obj.type === 'result') {
        if (obj.stats) usage = obj.stats;
        if (!sawOutput && typeof obj.response === 'string' && obj.response) {
          sawOutput = true;
          emit({ type: 'token', text: obj.response });
        }
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      lineBuf += chunk;
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk;
    });

    const finalize = (exitCode) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      if (lineBuf.trim()) handleLine(lineBuf);
      if (!aborted && exitCode !== 0 && !sawError) {
        const errText = stderrBuf.trim() || `gemini exited with code ${exitCode}`;
        emit({ type: 'error', message: errText });
      }
      emit({ type: 'done', sessionId: activeSessionId, usage, exitCode, aborted });
      resolve({ sessionId: activeSessionId, exitCode, aborted });
    };

    child.on('error', (err) => {
      sawError = true;
      emit({ type: 'error', message: err.message, code: err.code || 'SPAWN_ERROR' });
      finalize(1);
    });

    child.on('close', (code) => {
      finalize(typeof code === 'number' ? code : 1);
    });
  });
}
