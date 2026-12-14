import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFIX_BIN = '/data/user/0/com.agy/files/usr/bin';

export const PROVIDER_INFO = {
  id: 'claude',
  label: 'Claude Code',
  cliName: 'claude',
  defaultModel: 'claude-sonnet-4-6',
  models: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5', 'sonnet', 'opus'],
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
  if (env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_OAUTH_TOKEN) {
    return { authenticated: true, authMethod: env.ANTHROPIC_API_KEY ? 'api_key' : 'oauth_token' };
  }
  const home = env.HOME || os.homedir();
  const credsPath = path.join(home, '.claude', '.credentials.json');
  try {
    const raw = fs.readFileSync(credsPath, 'utf8').trim();
    if (raw && raw !== '{}') {
      return { authenticated: true, authMethod: 'claude_credentials' };
    }
  } catch {
    // ignore
  }
  const claudeJson = path.join(home, '.claude.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(claudeJson, 'utf8'));
    if (parsed && (parsed.oauthAccount || parsed.primaryApiKey)) {
      return { authenticated: true, authMethod: 'claude_json' };
    }
  } catch {
    // ignore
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
    installHint: 'pkg install npm && npm install -g @anthropic-ai/claude-code && agy-fix-paths',
    loginHint: 'claude login (or set ANTHROPIC_API_KEY)',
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
      if (typeof onEvent === 'function') onEvent({ provider: 'claude', ...evt });
    };

    const env = buildEnv(extraEnv);
    const binPath = resolveBin(PROVIDER_INFO.cliName, env);
    if (!binPath) {
      const msg = "Claude Code CLI ('claude') is not installed. Run: npm install -g @anthropic-ai/claude-code && agy-fix-paths";
      emit({ type: 'error', message: msg, code: 'ENOENT' });
      emit({ type: 'done', sessionId: sessionId || null, exitCode: 127 });
      resolve({ sessionId: sessionId || null, exitCode: 127 });
      return;
    }

    const workDir = cwd && fs.existsSync(cwd) ? cwd : (env.HOME || process.cwd());
    const cleanModel = typeof model === 'string' && model.trim() ? model.trim() : '';
    const args = ['-p', '--verbose', '--output-format', 'stream-json'];
    if (cleanModel) args.push('--model', cleanModel);
    if (sessionId) args.push('--resume', sessionId);

    let activeSessionId = sessionId || null;
    let settled = false;
    let aborted = false;
    let sawError = false;
    let streamedDeltaText = false;
    let emittedAnyText = false;
    let lineBuf = '';
    let stderrBuf = '';
    let usage = null;
    const toolNamesById = new Map();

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
        emittedAnyText = true;
        emit({ type: 'token', text: `${rawLine}\n` });
        return;
      }

      if (obj.session_id && obj.session_id !== activeSessionId) {
        activeSessionId = String(obj.session_id);
        emit({ type: 'session', sessionId: activeSessionId });
      }

      if (obj.type === 'stream_event' && obj.event) {
        const ev = obj.event;
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
          streamedDeltaText = true;
          emittedAnyText = true;
          emit({ type: 'token', text: ev.delta.text });
        } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
          const id = ev.content_block.id || `claude_${Date.now()}`;
          const name = ev.content_block.name || 'tool';
          toolNamesById.set(id, name);
          emit({ type: 'tool_start', toolId: id, name, input: ev.content_block.input || '' });
        }
        return;
      }

      if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
        for (const block of obj.message.content) {
          if (!block || typeof block !== 'object') continue;
          if (block.type === 'text' && typeof block.text === 'string' && !streamedDeltaText) {
            emittedAnyText = true;
            emit({ type: 'token', text: block.text });
          } else if (block.type === 'tool_use') {
            const id = block.id || `claude_${Date.now()}`;
            const name = block.name || 'tool';
            if (!toolNamesById.has(id)) {
              toolNamesById.set(id, name);
              emit({ type: 'tool_start', toolId: id, name, input: block.input || '' });
            }
          }
        }
        return;
      }

      if (obj.type === 'user' && obj.message && Array.isArray(obj.message.content)) {
        for (const block of obj.message.content) {
          if (block && block.type === 'tool_result') {
            const id = block.tool_use_id || '';
            const name = toolNamesById.get(id) || 'tool';
            const outText =
              typeof block.content === 'string'
                ? block.content
                : Array.isArray(block.content)
                  ? block.content.map((c) => c?.text || '').filter(Boolean).join('\n')
                  : '';
            emit({
              type: 'tool_end',
              toolId: id,
              name,
              output: outText,
              isError: Boolean(block.is_error),
            });
          }
        }
        return;
      }

      if (obj.type === 'result') {
        if (obj.usage) usage = obj.usage;
        if (obj.is_error) {
          sawError = true;
          emit({ type: 'error', message: String(obj.result || 'Claude Code error') });
        } else if (!emittedAnyText && typeof obj.result === 'string' && obj.result) {
          emittedAnyText = true;
          emit({ type: 'token', text: obj.result });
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
        const errText = stderrBuf.trim() || `claude exited with code ${exitCode}`;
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

    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(String(prompt || ''));
    }
  });
}
