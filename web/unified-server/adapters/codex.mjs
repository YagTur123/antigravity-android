import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFIX_BIN = '/data/user/0/com.agy/files/usr/bin';

export const PROVIDER_INFO = {
  id: 'codex',
  label: 'OpenAI Codex',
  cliName: 'codex',
  defaultModel: 'gpt-5.4',
  models: ['gpt-5.4', 'gpt-5.3-codex', 'o3', 'gpt-4.1'],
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
  if (env.OPENAI_API_KEY || env.CODEX_API_KEY) {
    return { authenticated: true, authMethod: 'api_key' };
  }
  const home = env.HOME || os.homedir();
  const authPath = path.join(home, '.codex', 'auth.json');
  try {
    const raw = fs.readFileSync(authPath, 'utf8').trim();
    if (raw && raw !== '{}') {
      return { authenticated: true, authMethod: 'codex_auth_json' };
    }
  } catch {
    // not logged in via auth.json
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
    installHint: 'pkg install codex',
    loginHint: 'codex login (or set OPENAI_API_KEY)',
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
      if (typeof onEvent === 'function') onEvent({ provider: 'codex', ...evt });
    };

    const env = buildEnv(extraEnv);
    const binPath = resolveBin(PROVIDER_INFO.cliName, env);
    if (!binPath) {
      const msg = "OpenAI Codex CLI ('codex') is not installed. Run: pkg install codex";
      emit({ type: 'error', message: msg, code: 'ENOENT' });
      emit({ type: 'done', sessionId: sessionId || null, exitCode: 127 });
      resolve({ sessionId: sessionId || null, exitCode: 127 });
      return;
    }

    const workDir = cwd && fs.existsSync(cwd) ? cwd : (env.HOME || process.cwd());
    const cleanModel = typeof model === 'string' && model.trim() ? model.trim() : '';
    const args = sessionId
      ? ['exec', 'resume', sessionId, '--json', '--skip-git-repo-check']
      : ['exec', '--json', '--skip-git-repo-check', '-C', workDir];
    if (cleanModel) args.push('-m', cleanModel);
    args.push('-');

    let activeSessionId = sessionId || null;
    let settled = false;
    let aborted = false;
    let sawError = false;
    let sawOutput = false;
    let lineBuf = '';
    let stderrBuf = '';
    let usage = null;

    const child = spawn(binPath, args, {
      cwd: workDir,
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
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

      if (obj.type === 'thread.started' && obj.thread_id) {
        activeSessionId = String(obj.thread_id);
        emit({ type: 'session', sessionId: activeSessionId });
        return;
      }

      if (obj.type === 'item.started' && obj.item) {
        const it = obj.item;
        if (it.type === 'command_execution' || it.type === 'mcp_tool_call' || it.type === 'web_search' || it.type === 'file_change') {
          emit({
            type: 'tool_start',
            toolId: it.id || `codex_${Date.now()}`,
            name: it.tool || it.type || 'tool',
            input: it.command || it.arguments || it.query || '',
          });
        }
        return;
      }

      if (obj.type === 'item.completed' && obj.item) {
        const it = obj.item;
        if (it.type === 'agent_message' && typeof it.text === 'string') {
          sawOutput = true;
          emit({ type: 'token', text: it.text });
        } else if (it.type === 'command_execution' || it.type === 'mcp_tool_call' || it.type === 'web_search' || it.type === 'file_change') {
          emit({
            type: 'tool_end',
            toolId: it.id || '',
            name: it.tool || it.type || 'tool',
            output: it.aggregated_output || it.output || it.status || '',
            isError: Boolean(it.exit_code && it.exit_code !== 0),
          });
        }
        return;
      }

      if (obj.type === 'turn.completed' && obj.usage) {
        usage = obj.usage;
        return;
      }

      if (obj.type === 'error' || obj.type === 'turn.failed') {
        sawError = true;
        const msg = obj.message || obj.error?.message || 'Codex turn failed';
        emit({ type: 'error', message: String(msg) });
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
        const errText = stderrBuf.trim() || `codex exited with code ${exitCode}`;
        emit({ type: 'error', message: errText });
      } else if (!aborted && exitCode === 0 && !sawOutput && stderrBuf.trim()) {
        emit({ type: 'token', text: stderrBuf.trim() });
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

    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(String(prompt || ''));
    }
  });
}
