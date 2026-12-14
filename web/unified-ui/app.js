(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const TOKEN = params.get('token') || '';
  const HOST_THEME = params.get('hostTheme') || '';

  const LANG = (() => {
    const raw =
      (window.__AG_RESOLVED_LANG__) ||
      (window.Android && typeof window.Android.getResolvedAppLanguage === 'function' ? window.Android.getResolvedAppLanguage() : '') ||
      navigator.language ||
      'en';
    return String(raw).toLowerCase().startsWith('tr') ? 'tr' : 'en';
  })();

  const I18N = {
    en: {
      newChat: 'New Chat',
      workspace: 'Workspace',
      browse: 'Folder',
      history: 'History',
      theme: 'Theme',
      cliStatus: 'CLI & Mesh Status',
      legacyUi: 'Legacy AGY (Google UI)',
      welcomeTitle: 'One Chat. Every CLI Agent.',
      welcomeSub: 'Switch seamlessly between Claude Code, OpenAI Codex, and Gemini CLI—or mention @all for Council mode.',
      quickCouncil: 'Compare all 3 models side-by-side',
      quickClaude: 'Deep codebase analysis & planning',
      quickCodex: 'Targeted implementation & fixes',
      stop: 'Stop',
      ready: 'Ready',
      needsAuth: 'Needs Auth',
      notInstalled: 'Not Installed',
      copy: 'Copy',
      copied: 'Copied',
      regen: 'Regenerate',
      council: 'Council (All 3)',
      parallel: 'Parallel',
      sequential: 'Sequential',
      saveKey: 'Save Key',
      saved: 'Saved',
      noLegacyBridge: 'Legacy UI switch is only available inside the Android app.',
    },
    tr: {
      newChat: 'Yeni Sohbet',
      workspace: 'Çalışma Klasörü',
      browse: 'Seç',
      history: 'Geçmiş',
      theme: 'Tema',
      cliStatus: 'CLI & Mesh Durumu',
      legacyUi: 'Legacy AGY (Google Arayüzü)',
      welcomeTitle: 'Tek Sohbet. Tüm CLI Ajanları.',
      welcomeSub: 'Claude Code, OpenAI Codex ve Gemini CLI arasında geçiş yapın veya Konsey modu için @all yazın.',
      quickCouncil: '3 modeli yan yana karşılaştır',
      quickClaude: 'Derin kod analizi ve planlama',
      quickCodex: 'Hedefli geliştirme ve düzeltme',
      stop: 'Durdur',
      ready: 'Hazır',
      needsAuth: 'Giriş Gerekli',
      notInstalled: 'Kurulu Değil',
      copy: 'Kopyala',
      copied: 'Kopyalandı',
      regen: 'Yeniden Üret',
      council: 'Konsey (3 Model)',
      parallel: 'Paralel',
      sequential: 'Sıralı',
      saveKey: 'Anahtar Kaydet',
      saved: 'Kaydedildi',
      noLegacyBridge: 'Legacy arayüz geçişi yalnızca Android uygulaması içinde kullanılabilir.',
    },
  };

  function t(key) {
    return (I18N[LANG] && I18N[LANG][key]) || I18N.en[key] || key;
  }

  const state = {
    sessions: [],
    currentSession: null,
    status: null,
    provider: 'claude',
    model: 'claude-sonnet-4-6',
    councilMode: 'parallel',
    cwd: '~',
    streaming: false,
    activeRequestId: null,
    abortCtrl: null,
    isComposing: false,
    lastUserPrompt: '',
  };

  const els = {
    drawer: document.getElementById('drawer'),
    drawerBackdrop: document.getElementById('drawerBackdrop'),
    menuBtn: document.getElementById('menuBtn'),
    closeDrawerBtn: document.getElementById('closeDrawerBtn'),
    newChatBtn: document.getElementById('newChatBtn'),
    topNewChatBtn: document.getElementById('topNewChatBtn'),
    workspacePathLabel: document.getElementById('workspacePathLabel'),
    pickFolderBtn: document.getElementById('pickFolderBtn'),
    sessionList: document.getElementById('sessionList'),
    cliStatusBtn: document.getElementById('cliStatusBtn'),
    statusBadgeBtn: document.getElementById('statusBadgeBtn'),
    legacySwitchBtn: document.getElementById('legacySwitchBtn'),
    modelSelectorBtn: document.getElementById('modelSelectorBtn'),
    activeProviderDot: document.getElementById('activeProviderDot'),
    activeModelLabel: document.getElementById('activeModelLabel'),
    modelPopover: document.getElementById('modelPopover'),
    modelMenuContent: document.getElementById('modelMenuContent'),
    chatStream: document.getElementById('chatStream'),
    emptyState: document.getElementById('emptyState'),
    messagesContainer: document.getElementById('messagesContainer'),
    promptInput: document.getElementById('promptInput'),
    sendBtn: document.getElementById('sendBtn'),
    stopBtn: document.getElementById('stopBtn'),
    regenBtn: document.getElementById('regenBtn'),
    councilModeBtn: document.getElementById('councilModeBtn'),
    councilModeLabel: document.getElementById('councilModeLabel'),
    statusModal: document.getElementById('statusModal'),
    statusModalBody: document.getElementById('statusModalBody'),
    closeModalBtn: document.getElementById('closeModalBtn'),
  };

  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (key) node.textContent = t(key);
    });
    els.councilModeLabel.textContent = t(state.councilMode);
  }

  function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (TOKEN) headers.set('X-AGY-Token', TOKEN);
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...options, headers });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderMarkdown(rawText) {
    const text = String(rawText || '');
    const segments = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let m;

    while ((m = fenceRe.exec(text)) !== null) {
      if (m.index > lastIdx) {
        segments.push({ type: 'text', value: text.slice(lastIdx, m.index) });
      }
      segments.push({ type: 'code', lang: m[1] || 'text', value: m[2] });
      lastIdx = fenceRe.lastIndex;
    }
    if (lastIdx < text.length) {
      segments.push({ type: 'text', value: text.slice(lastIdx) });
    }

    return segments
      .map((seg) => {
        if (seg.type === 'code') {
          const lang = escapeHtml(seg.lang);
          const code = escapeHtml(seg.value);
          return `<div class="code-block"><div class="code-hdr"><span>${lang}</span><button class="mini-btn copy-code-btn" type="button">${escapeHtml(t('copy'))}</button></div><pre><code>${code}</code></pre></div>`;
        }
        return formatInlineMarkdown(seg.value);
      })
      .join('');
  }

  function formatInlineMarkdown(chunk) {
    const lines = chunk.split(/\r?\n/);
    const out = [];
    let inList = false;

    const closeList = () => {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
    };

    const inlineFmt = (s) => {
      let esc = escapeHtml(s);
      esc = esc.replace(/`([^`]+)`/g, '<code>$1</code>');
      esc = esc.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      esc = esc.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      esc = esc.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      return esc;
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }
      if (/^###\s+/.test(trimmed)) {
        closeList();
        out.push(`<h3>${inlineFmt(trimmed.replace(/^###\s+/, ''))}</h3>`);
      } else if (/^##\s+/.test(trimmed)) {
        closeList();
        out.push(`<h2>${inlineFmt(trimmed.replace(/^##\s+/, ''))}</h2>`);
      } else if (/^#\s+/.test(trimmed)) {
        closeList();
        out.push(`<h1>${inlineFmt(trimmed.replace(/^#\s+/, ''))}</h1>`);
      } else if (/^>\s?/.test(trimmed)) {
        closeList();
        out.push(`<blockquote>${inlineFmt(trimmed.replace(/^>\s?/, ''))}</blockquote>`);
      } else if (/^[-*]\s+/.test(trimmed)) {
        if (!inList) {
          out.push('<ul>');
          inList = true;
        }
        out.push(`<li>${inlineFmt(trimmed.replace(/^[-*]\s+/, ''))}</li>`);
      } else {
        closeList();
        out.push(`<p>${inlineFmt(line)}</p>`);
      }
    }
    closeList();
    return out.join('');
  }

  function setTheme(themeName, notifyNative = true) {
    const valid = ['dark', 'amoled', 'light'].includes(themeName) ? themeName : 'dark';
    document.documentElement.setAttribute('data-theme', valid);
    try { localStorage.setItem('agy_unified_theme', valid); } catch {}
    document.querySelectorAll('.theme-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-theme-choice') === valid);
    });
    if (notifyNative && window.Android) {
      const nativeMode = valid === 'light' ? 'light' : 'dark';
      if (typeof window.Android.setThemeByUser === 'function') {
        try { window.Android.setThemeByUser(nativeMode); } catch {}
      }
    }
  }

  function initTheme() {
    let saved = '';
    try { saved = localStorage.getItem('agy_unified_theme') || ''; } catch {}
    if (saved) {
      setTheme(saved, false);
      return;
    }
    if (HOST_THEME === 'light' || HOST_THEME === 'dark') {
      setTheme(HOST_THEME, false);
      return;
    }
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    setTheme(prefersDark ? 'dark' : 'light', false);
  }

  function openDrawer() {
    els.drawer.classList.add('open');
    els.drawerBackdrop.classList.remove('hidden');
  }

  function closeDrawer() {
    els.drawer.classList.remove('open');
    els.drawerBackdrop.classList.add('hidden');
  }

  function providerStatusClass(pInfo) {
    if (!pInfo) return 'dot-warn';
    if (!pInfo.installed) return 'dot-err';
    if (!pInfo.authenticated) return 'dot-warn';
    return 'dot-ok';
  }

  function providerBadge(pInfo) {
    if (!pInfo || !pInfo.installed) return `<span class="badge badge-err">${escapeHtml(t('notInstalled'))}</span>`;
    if (!pInfo.authenticated) return `<span class="badge badge-warn">${escapeHtml(t('needsAuth'))}</span>`;
    return `<span class="badge badge-ok">${escapeHtml(t('ready'))}</span>`;
  }

  function updateModelSelectorLabel() {
    if (state.provider === 'council') {
      els.activeModelLabel.textContent = `${t('council')} · ${t(state.councilMode)}`;
      const anyReady = state.status && Object.values(state.status.providers || {}).some((p) => p.installed);
      els.activeProviderDot.className = `status-dot ${anyReady ? 'dot-ok' : 'dot-warn'}`;
      return;
    }
    const pInfo = state.status?.providers?.[state.provider];
    const label = pInfo ? pInfo.label : state.provider;
    els.activeModelLabel.textContent = `${label} · ${state.model}`;
    els.activeProviderDot.className = `status-dot ${providerStatusClass(pInfo)}`;
  }

  function renderModelPopover() {
    const providers = state.status?.providers || {};
    const html = [];

    html.push(`<div class="model-group-hdr"><span>${escapeHtml(t('council'))}</span></div>`);
    html.push(
      `<button class="model-option ${state.provider === 'council' ? 'selected' : ''}" data-provider="council" data-model="council" type="button">
        <span>@all — Codex + Claude + Gemini</span>
        <span class="badge badge-ok">${escapeHtml(t(state.councilMode))}</span>
      </button>`
    );

    for (const id of ['claude', 'codex', 'gemini']) {
      const p = providers[id] || { id, label: id, models: [], installed: false, authenticated: false };
      html.push(`<div class="model-group-hdr"><span>${escapeHtml(p.label)}</span>${providerBadge(p)}</div>`);
      for (const m of p.models || []) {
        const selected = state.provider === id && state.model === m;
        html.push(
          `<button class="model-option ${selected ? 'selected' : ''}" data-provider="${escapeHtml(id)}" data-model="${escapeHtml(m)}" type="button">
            <span>${escapeHtml(m)}</span>
            ${selected ? '<span>✓</span>' : ''}
          </button>`
        );
      }
    }
    els.modelMenuContent.innerHTML = html.join('');
  }

  async function refreshStatus() {
    try {
      const res = await apiFetch('/api/status');
      if (!res.ok) return;
      state.status = await res.json();
      updateModelSelectorLabel();
      renderModelPopover();
    } catch {
      // ignore transient startup polling error
    }
  }

  async function refreshSessions() {
    try {
      const res = await apiFetch('/api/sessions');
      if (!res.ok) return;
      const data = await res.json();
      state.sessions = data.sessions || [];
      renderSessionList();
    } catch {
      // ignore
    }
  }

  function renderSessionList() {
    const curId = state.currentSession?.id || '';
    if (!state.sessions.length) {
      els.sessionList.innerHTML = `<div class="cli-meta" style="padding:8px 4px;">No saved chats yet.</div>`;
      return;
    }
    els.sessionList.innerHTML = state.sessions
      .map(
        (s) => `
      <div class="session-item ${s.id === curId ? 'active' : ''}" data-session-id="${escapeHtml(s.id)}" role="listitem">
        <span class="session-title">${escapeHtml(s.title || 'Chat')}</span>
        <button class="session-del" data-del-id="${escapeHtml(s.id)}" type="button" title="Delete">✕</button>
      </div>`
      )
      .join('');
  }

  async function loadSession(id) {
    try {
      const res = await apiFetch(`/api/sessions/${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const data = await res.json();
      state.currentSession = data.session;
      if (data.session.activeProvider) state.provider = data.session.activeProvider;
      if (data.session.activeModel) state.model = data.session.activeModel;
      if (data.session.cwd) updateWorkspaceLabel(data.session.cwd);
      updateModelSelectorLabel();
      renderSessionList();
      renderMessages();
      closeDrawer();
    } catch {
      // ignore
    }
  }

  function startNewChat() {
    state.currentSession = null;
    state.lastUserPrompt = '';
    els.messagesContainer.innerHTML = '';
    els.emptyState.classList.remove('hidden');
    els.regenBtn.classList.add('hidden');
    renderSessionList();
    closeDrawer();
  }

  function updateWorkspaceLabel(cwd) {
    if (!cwd) return;
    state.cwd = cwd;
    els.workspacePathLabel.textContent = cwd;
    els.workspacePathLabel.title = cwd;
  }

  function renderToolCard(tool) {
    const statusText = tool.done ? (tool.isError ? 'error' : 'done') : 'running...';
    const detail = [
      tool.input ? `Input:\n${typeof tool.input === 'string' ? tool.input : JSON.stringify(tool.input, null, 2)}` : '',
      tool.output ? `Output:\n${typeof tool.output === 'string' ? tool.output : JSON.stringify(tool.output, null, 2)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    return `<details class="tool-card"><summary><span>🔧 ${escapeHtml(tool.name || 'tool')}</span><span>${escapeHtml(statusText)}</span></summary>${detail ? `<pre>${escapeHtml(detail)}</pre>` : ''}</details>`;
  }

  function createAssistantDom(msg) {
    const wrapper = document.createElement('div');
    wrapper.className = 'msg msg-assistant';
    if (msg.id) wrapper.dataset.msgId = msg.id;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.innerHTML = `<span class="provider-pill">${escapeHtml(msg.provider || 'agent')}</span><span>${escapeHtml(msg.model || '')}</span>`;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    const toolsDiv = document.createElement('div');
    toolsDiv.className = 'tools-wrap';

    const mdDiv = document.createElement('div');
    mdDiv.className = 'md-body';

    const errDiv = document.createElement('div');
    errDiv.className = 'error-banner hidden';

    bubble.appendChild(toolsDiv);
    bubble.appendChild(mdDiv);
    bubble.appendChild(errDiv);

    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    actions.innerHTML = `<button class="mini-btn copy-msg-btn" type="button">${escapeHtml(t('copy'))}</button>`;

    wrapper.appendChild(meta);
    wrapper.appendChild(bubble);
    wrapper.appendChild(actions);

    updateAssistantDom(wrapper, msg);
    return wrapper;
  }

  function updateAssistantDom(wrapper, msg) {
    const toolsDiv = wrapper.querySelector('.tools-wrap');
    const mdDiv = wrapper.querySelector('.md-body');
    const errDiv = wrapper.querySelector('.error-banner');
    if (msg.tools && msg.tools.length) {
      toolsDiv.innerHTML = msg.tools.map(renderToolCard).join('');
    } else {
      toolsDiv.innerHTML = '';
    }
    mdDiv.innerHTML = msg.text ? renderMarkdown(msg.text) : (msg.streaming ? '<span class="cli-meta">Thinking…</span>' : '');
    if (msg.errors && msg.errors.length) {
      errDiv.textContent = msg.errors.join('\n');
      errDiv.classList.remove('hidden');
    } else {
      errDiv.classList.add('hidden');
    }
    wrapper._rawText = msg.text || '';
  }

  function renderMessages() {
    const msgs = state.currentSession?.messages || [];
    els.messagesContainer.innerHTML = '';
    if (!msgs.length) {
      els.emptyState.classList.remove('hidden');
      els.regenBtn.classList.add('hidden');
      return;
    }
    els.emptyState.classList.add('hidden');
    let lastUser = '';

    for (const msg of msgs) {
      if (msg.role === 'user') {
        lastUser = msg.text || '';
        const div = document.createElement('div');
        div.className = 'msg msg-user';
        div.innerHTML = `<div class="msg-bubble">${escapeHtml(msg.text || '')}</div>`;
        els.messagesContainer.appendChild(div);
      } else {
        els.messagesContainer.appendChild(createAssistantDom(msg));
      }
    }
    state.lastUserPrompt = lastUser;
    els.regenBtn.classList.toggle('hidden', !lastUser || state.streaming);
    scrollToBottom();
  }

  function scrollToBottom() {
    els.chatStream.scrollTop = els.chatStream.scrollHeight;
  }

  function setStreaming(active) {
    state.streaming = active;
    els.sendBtn.classList.toggle('hidden', active);
    els.stopBtn.classList.toggle('hidden', !active);
    els.regenBtn.classList.toggle('hidden', active || !state.lastUserPrompt);
  }

  function notifyAgentHeartbeat() {
    if (window.Android && typeof window.Android.reportAgentActivity === 'function') {
      try { window.Android.reportAgentActivity(); } catch {}
    }
  }

  async function sendPrompt(promptText) {
    const text = String(promptText || '').trim();
    if (!text || state.streaming) return;

    state.lastUserPrompt = text;
    els.emptyState.classList.add('hidden');

    const userEl = document.createElement('div');
    userEl.className = 'msg msg-user';
    userEl.innerHTML = `<div class="msg-bubble">${escapeHtml(text)}</div>`;
    els.messagesContainer.appendChild(userEl);
    scrollToBottom();

    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    state.activeRequestId = requestId;
    state.abortCtrl = new AbortController();
    setStreaming(true);
    notifyAgentHeartbeat();

    const heartbeatTimer = setInterval(notifyAgentHeartbeat, 10000);
    const liveBubbles = new Map();

    const getOrCreateBubble = (providerId) => {
      const key = providerId || state.provider;
      if (liveBubbles.has(key)) return liveBubbles.get(key);
      const modelObj = {
        provider: key,
        model: state.provider === key ? state.model : (state.status?.providers?.[key]?.defaultModel || ''),
        text: '',
        tools: [],
        errors: [],
        streaming: true,
      };
      const dom = createAssistantDom(modelObj);
      els.messagesContainer.appendChild(dom);
      const entry = { model: modelObj, dom };
      liveBubbles.set(key, entry);
      scrollToBottom();
      return entry;
    };

    try {
      const res = await apiFetch('/api/chat/stream', {
        method: 'POST',
        signal: state.abortCtrl.signal,
        body: JSON.stringify({
          requestId,
          sessionId: state.currentSession?.id || undefined,
          prompt: text,
          provider: state.provider,
          model: state.provider === 'council' ? undefined : state.model,
          councilMode: state.councilMode,
          cwd: state.cwd !== '~' ? state.cwd : undefined,
        }),
      });

      if (!res.ok || !res.body) {
        const errBody = await res.text();
        throw new Error(errBody || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';

        for (const chunk of parts) {
          for (const line of chunk.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            let evt;
            try { evt = JSON.parse(jsonStr); } catch { continue; }

            if (evt.type === 'meta' && evt.sessionId) {
              if (!state.currentSession) {
                state.currentSession = { id: evt.sessionId, title: evt.title || 'Chat', messages: [] };
              }
              continue;
            }
            if (evt.type === 'stream_end') {
              for (const entry of liveBubbles.values()) {
                entry.model.streaming = false;
                updateAssistantDom(entry.dom, entry.model);
              }
              continue;
            }
            const entry = getOrCreateBubble(evt.provider);
            if (evt.type === 'token' && evt.text) {
              entry.model.text += evt.text;
            } else if (evt.type === 'tool_start') {
              entry.model.tools.push({ id: evt.toolId, name: evt.name, input: evt.input, output: '', done: false });
            } else if (evt.type === 'tool_end') {
              const tItem = entry.model.tools.find((x) => x.id && x.id === evt.toolId);
              if (tItem) {
                tItem.output = evt.output;
                tItem.isError = Boolean(evt.isError);
                tItem.done = true;
              }
            } else if (evt.type === 'error' && evt.message) {
              entry.model.errors.push(evt.message);
            } else if (evt.type === 'done') {
              entry.model.streaming = false;
            }
            updateAssistantDom(entry.dom, entry.model);
            scrollToBottom();
          }
        }
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        const entry = getOrCreateBubble(state.provider === 'council' ? 'claude' : state.provider);
        entry.model.streaming = false;
        entry.model.errors.push(err?.message || 'Stream failed');
        updateAssistantDom(entry.dom, entry.model);
      }
    } finally {
      clearInterval(heartbeatTimer);
      setStreaming(false);
      state.activeRequestId = null;
      state.abortCtrl = null;
      if (state.currentSession?.id) {
        await loadSession(state.currentSession.id);
      }
      await refreshSessions();
    }
  }

  async function abortActiveStream() {
    if (!state.streaming) return;
    try {
      await apiFetch('/api/chat/abort', {
        method: 'POST',
        body: JSON.stringify({
          requestId: state.activeRequestId,
          sessionId: state.currentSession?.id,
        }),
      });
    } catch {}
    if (state.abortCtrl) state.abortCtrl.abort();
  }

  async function openStatusModal() {
    els.statusModal.classList.remove('hidden');
    els.statusModalBody.innerHTML = '<div class="cli-meta">Checking CLIs…</div>';
    await refreshStatus();
    const providers = state.status?.providers || {};
    const cards = ['claude', 'codex', 'gemini'].map((id) => {
      const p = providers[id];
      if (!p) return '';
      return `
        <div class="cli-card">
          <div class="cli-card-top">
            <strong>${escapeHtml(p.label)}</strong>
            ${providerBadge(p)}
          </div>
          <div class="cli-meta">${p.installed ? `v${escapeHtml(p.version || 'installed')} · ${escapeHtml(p.binPath || '')}` : `Install: ${escapeHtml(p.installHint)}`}</div>
          <div class="cli-meta">Auth: ${escapeHtml(p.authMethod || 'none')} (${escapeHtml(p.loginHint)})</div>
          <div class="key-form">
            <input class="key-input" type="password" placeholder="API key (${escapeHtml(id)})" data-key-provider="${escapeHtml(id)}" />
            <button class="chip-btn save-key-btn" type="button" data-save-provider="${escapeHtml(id)}">${escapeHtml(t('saveKey'))}</button>
          </div>
        </div>
      `;
    });
    cards.push(`
      <div class="cli-card">
        <div class="cli-card-top">
          <strong>agy-mesh-mcp</strong>
          ${state.status?.meshAvailable ? `<span class="badge badge-ok">${escapeHtml(t('ready'))}</span>` : `<span class="badge badge-warn">Overlay</span>`}
        </div>
        <div class="cli-meta">Hub: 127.0.0.1:${escapeHtml(state.status?.port || '')} · PID ${escapeHtml(state.status?.pid || '')}</div>
      </div>
    `);
    els.statusModalBody.innerHTML = cards.join('');
  }

  function closeStatusModal() {
    els.statusModal.classList.add('hidden');
  }

  function autoResizeInput() {
    els.promptInput.style.height = 'auto';
    els.promptInput.style.height = `${Math.min(els.promptInput.scrollHeight, 140)}px`;
  }

  // Event bindings
  els.menuBtn.addEventListener('click', openDrawer);
  els.closeDrawerBtn.addEventListener('click', closeDrawer);
  els.drawerBackdrop.addEventListener('click', closeDrawer);
  els.newChatBtn.addEventListener('click', startNewChat);
  els.topNewChatBtn.addEventListener('click', startNewChat);
  els.cliStatusBtn.addEventListener('click', () => { closeDrawer(); openStatusModal(); });
  els.statusBadgeBtn.addEventListener('click', openStatusModal);
  els.closeModalBtn.addEventListener('click', closeStatusModal);
  els.statusModal.addEventListener('click', (e) => {
    if (e.target === els.statusModal) closeStatusModal();
  });

  els.statusModalBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('.save-key-btn');
    if (!btn) return;
    const prov = btn.getAttribute('data-save-provider');
    const input = els.statusModalBody.querySelector(`input[data-key-provider="${prov}"]`);
    const apiKey = input ? input.value.trim() : '';
    if (!apiKey) return;
    btn.disabled = true;
    try {
      await apiFetch('/api/auth/run', {
        method: 'POST',
        body: JSON.stringify({ provider: prov, action: 'set_key', apiKey }),
      });
      input.value = '';
      btn.textContent = t('saved');
      await openStatusModal();
    } finally {
      btn.disabled = false;
    }
  });

  els.pickFolderBtn.addEventListener('click', () => {
    if (window.Android && typeof window.Android.openDirectoryPicker === 'function') {
      window.Android.openDirectoryPicker();
    } else {
      const manual = window.prompt('Workspace directory path:', state.cwd);
      if (manual && manual.trim()) updateWorkspaceLabel(manual.trim());
    }
  });

  window.__onDirectoryPicked = function (pickedPath) {
    if (typeof pickedPath === 'string' && pickedPath.trim()) {
      updateWorkspaceLabel(pickedPath.trim());
    }
  };

  els.legacySwitchBtn.addEventListener('click', () => {
    if (window.Android && typeof window.Android.setUiMode === 'function') {
      window.Android.setUiMode('legacy');
    } else {
      window.alert(t('noLegacyBridge'));
    }
  });

  document.querySelectorAll('.theme-pill').forEach((btn) => {
    btn.addEventListener('click', () => setTheme(btn.getAttribute('data-theme-choice'), true));
  });

  els.modelSelectorBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = !els.modelPopover.classList.contains('hidden');
    els.modelPopover.classList.toggle('hidden', open);
    els.modelSelectorBtn.setAttribute('aria-expanded', String(!open));
  });

  document.addEventListener('click', (e) => {
    if (!els.modelPopover.classList.contains('hidden') && !e.target.closest('.model-selector-wrap')) {
      els.modelPopover.classList.add('hidden');
      els.modelSelectorBtn.setAttribute('aria-expanded', 'false');
    }
  });

  els.modelMenuContent.addEventListener('click', (e) => {
    const opt = e.target.closest('.model-option');
    if (!opt) return;
    state.provider = opt.getAttribute('data-provider') || 'claude';
    state.model = opt.getAttribute('data-model') || 'claude-sonnet-4-6';
    updateModelSelectorLabel();
    renderModelPopover();
    els.modelPopover.classList.add('hidden');
    els.modelSelectorBtn.setAttribute('aria-expanded', 'false');
  });

  els.sessionList.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('.session-del');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-del-id');
      await apiFetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (state.currentSession?.id === id) startNewChat();
      await refreshSessions();
      return;
    }
    const item = e.target.closest('.session-item');
    if (item) {
      await loadSession(item.getAttribute('data-session-id'));
    }
  });

  document.querySelectorAll('.quick-card').forEach((card) => {
    card.addEventListener('click', () => {
      const p = card.getAttribute('data-prompt') || '';
      if (p) sendPrompt(p);
    });
  });

  document.querySelectorAll('.mention-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const m = chip.getAttribute('data-mention') || '';
      const cur = els.promptInput.value;
      els.promptInput.value = cur.startsWith('@') ? `${m}${cur.replace(/^@\S+\s*/, '')}` : `${m}${cur}`;
      autoResizeInput();
      els.promptInput.focus();
    });
  });

  els.councilModeBtn.addEventListener('click', () => {
    state.councilMode = state.councilMode === 'parallel' ? 'sequential' : 'parallel';
    els.councilModeLabel.textContent = t(state.councilMode);
    updateModelSelectorLabel();
  });

  els.messagesContainer.addEventListener('click', async (e) => {
    const codeBtn = e.target.closest('.copy-code-btn');
    if (codeBtn) {
      const code = codeBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
      try { await navigator.clipboard.writeText(code); } catch {}
      codeBtn.textContent = t('copied');
      setTimeout(() => { codeBtn.textContent = t('copy'); }, 1200);
      return;
    }
    const msgBtn = e.target.closest('.copy-msg-btn');
    if (msgBtn) {
      const raw = msgBtn.closest('.msg-assistant')?._rawText || '';
      try { await navigator.clipboard.writeText(raw); } catch {}
      msgBtn.textContent = t('copied');
      setTimeout(() => { msgBtn.textContent = t('copy'); }, 1200);
    }
  });

  els.promptInput.addEventListener('compositionstart', () => { state.isComposing = true; });
  els.promptInput.addEventListener('compositionend', () => { state.isComposing = false; });
  els.promptInput.addEventListener('input', autoResizeInput);
  els.promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !state.isComposing && !e.isComposing) {
      e.preventDefault();
      const val = els.promptInput.value;
      if (val.trim()) {
        els.promptInput.value = '';
        autoResizeInput();
        sendPrompt(val);
      }
    }
  });

  els.sendBtn.addEventListener('click', () => {
    const val = els.promptInput.value;
    if (val.trim()) {
      els.promptInput.value = '';
      autoResizeInput();
      sendPrompt(val);
    }
  });

  els.stopBtn.addEventListener('click', abortActiveStream);
  els.regenBtn.addEventListener('click', () => {
    if (state.lastUserPrompt && !state.streaming) {
      sendPrompt(state.lastUserPrompt);
    }
  });

  // Mobile IME / visualViewport keeping stream scrolled smoothly
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
      document.documentElement.style.setProperty('--app-vh', `${window.visualViewport.height}px`);
      scrollToBottom();
    });
  }

  // Android hardware back handler
  window.__agHandleBack = function () {
    if (!els.statusModal.classList.contains('hidden')) {
      closeStatusModal();
      return true;
    }
    if (!els.modelPopover.classList.contains('hidden')) {
      els.modelPopover.classList.add('hidden');
      return true;
    }
    if (els.drawer.classList.contains('open')) {
      closeDrawer();
      return true;
    }
    if (state.streaming) {
      abortActiveStream();
      return true;
    }
    return false;
  };

  // Init
  applyI18n();
  initTheme();
  updateModelSelectorLabel();
  Promise.all([refreshStatus(), refreshSessions()]).finally(() => {
    if (window.Android && typeof window.Android.onUiReady === 'function') {
      try { window.Android.onUiReady(); } catch {}
    }
  });
})();
