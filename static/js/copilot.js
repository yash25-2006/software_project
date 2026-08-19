'use strict';

const CopilotPanel = (() => {
  let _lastSql     = '';
  let _lastMessage = '';
  let _deviceUrl   = '';
  let _loginPoller = null;
  let _noticeTimer = null;

  const GEMINI_STORAGE_KEY = 'nexusdb_gemini_api_key';
  const GEMINI_MODEL       = 'gemini-3.6-flash';

  function getGeminiKey() {
    try {
      return localStorage.getItem(GEMINI_STORAGE_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  /* ── Init ────────────────────────────────────────── */
  function init() {
    _bindButtons();
    _syncPromptHeight();
    refreshStatus();
  }

  /* ── Gemini Key Connect ─────────────────────────── */
  async function connectGeminiKey() {
    const input = document.getElementById('geminiApiKeyInput');
    const key = input ? input.value.trim() : '';
    const statusEl = document.getElementById('geminiConfigStatus');
    const btn = document.getElementById('geminiConnectBtn');

    if (!key) {
      if (statusEl) {
        statusEl.textContent = 'Please enter a valid Gemini API key.';
        statusEl.className = 'gh-notice gh-notice--error';
        statusEl.hidden = false;
      }
      setNotice('Please enter a valid Gemini API key.', 'error', true);
      _updateBadges(false, GEMINI_MODEL);
      return;
    }

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="bi bi-hourglass-split spin"></i> Testing...'; }
    if (statusEl) { statusEl.textContent = 'Testing connection to Gemini API...'; statusEl.className = 'gh-notice'; statusEl.hidden = false; }

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Hello' }] }]
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.candidates && data.candidates.length > 0) {
          try { localStorage.setItem(GEMINI_STORAGE_KEY, key); } catch (_) {}
          if (statusEl) {
            statusEl.textContent = 'Successfully connected to Gemini API!';
            statusEl.className = 'gh-notice gh-notice--ok';
            statusEl.hidden = false;
          }
          setNotice('Gemini API key saved & connected!', 'ok');
          _updateBadges(true, GEMINI_MODEL);
        } else {
          throw new Error('No response candidates returned from Gemini API.');
        }
      } else {
        let errText = 'Invalid Gemini API Key or connection error.';
        try {
          const errJson = await res.json();
          if (errJson.error && errJson.error.message) {
            errText = errJson.error.message;
          }
        } catch (_) {}
        throw new Error(errText);
      }
    } catch (e) {
      if (statusEl) {
        statusEl.textContent = e.message || 'Gemini API connection failed.';
        statusEl.className = 'gh-notice gh-notice--error';
        statusEl.hidden = false;
      }
      setNotice(e.message || 'Gemini API connection failed.', 'error', true);
      _updateBadges(false, GEMINI_MODEL);
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-plug-fill"></i> Connect'; }
    }
  }

  /* ── Status ──────────────────────────────────────── */
  async function refreshStatus() {
    const key = getGeminiKey();
    const input = document.getElementById('geminiApiKeyInput');
    if (input && key && !input.value) input.value = key;

    if (!key) {
      _updateBadges(false, GEMINI_MODEL);
      return;
    }

    let isOnline = false;
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'ping' }] }]
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.candidates && data.candidates.length > 0) {
          isOnline = true;
        }
      }
    } catch (_) {}

    _updateBadges(isOnline, GEMINI_MODEL);
  }

  function _updateBadges(online, modelName = GEMINI_MODEL) {
    const badges = document.querySelectorAll('#copilotBadge, #ghHeroBadge');
    badges.forEach(b => {
      b.textContent = online ? 'ONLINE' : 'OFFLINE';
      b.className = `copilot-badge ${online ? 'copilot-badge--online' : 'copilot-badge--offline'}`;
    });

    const availability = document.getElementById('profileAvailability');
    if (availability) {
      availability.textContent = online ? 'ONLINE' : 'OFFLINE';
      availability.style.color = online ? 'var(--accent-ok)' : 'var(--text-muted)';
    }

    const modelEl = document.getElementById('profileModel');
    if (modelEl) modelEl.textContent = online ? modelName : 'Unavailable';

    const dbEl = document.getElementById('profileDatabase');
    if (dbEl) dbEl.textContent = PG.AppState?.dbname ? PG.AppState.dbname : 'No database connected';

    const statusLabel = document.getElementById('copilotStatus');
    if (statusLabel) { statusLabel.textContent = ''; statusLabel.hidden = true; }
  }

  function _extractCleanCode(text) {
    if (!text) return '';
    let raw = text.trim();

    // 1. Extract block from ```sql ... ``` or ``` ... ```
    const match = raw.match(/```(?:sql|postgresql|postgres|db|code)?\s*([\s\S]*?)\s*```/i);
    if (match && match[1]) {
      raw = match[1].trim();
    }

    // 2. Filter out conversational headers/explanations if any remain
    const lines = raw.split('\n');
    const cleanedLines = lines.filter(line => {
      const l = line.trim().toLowerCase();
      if (l.startsWith('here is') || l.startsWith('here\'s') || l.startsWith('sql query:') || l.startsWith('note:') || l.startsWith('explanation:') || l.startsWith('key concepts') || l.startsWith('since you')) {
        return false;
      }
      return true;
    });

    return cleanedLines.join('\n').trim();
  }

  /* ── Chat / generate ─────────────────────────────── */
  async function sendPrompt() {
    const promptEl = document.getElementById('copilotPrompt');
    const prompt   = promptEl ? promptEl.value.trim() : '';
    if (!prompt) { setNotice('Enter a prompt first.', 'error'); return; }

    const key = getGeminiKey();
    if (!key) {
      setNotice('Please enter and connect your Gemini API key in the AI Assistant workspace first.', 'error', true);
      if (typeof setWorkspacePage === 'function') setWorkspacePage('profile');
      return;
    }

    _setBusy(true);
    _appendHistory('user', prompt);

    const currentSql = window.editor?.getValue?.()?.trim() || '';
    let fullPrompt = prompt;
    if (currentSql) {
      fullPrompt += `\n\n[Current Editor SQL Context]:\n${currentSql}`;
    }
    fullPrompt += `\n\n[STRICT INSTRUCTION]: You are a SQL/code generator. Return ONLY executable SQL code. Do NOT include explanations, introductory sentences, notes, or markdown prose. Output code only.`;

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: fullPrompt }] }]
        })
      });

      if (!res.ok) {
        let errText = `HTTP ${res.status} ${res.statusText}`;
        try {
          const errJson = await res.json();
          if (errJson.error && errJson.error.message) {
            errText = errJson.error.message;
          }
        } catch (_) {}
        _appendHistory('assistant', errText, 'Error');
        setNotice(errText, 'error', true);
        return;
      }

      const data = await res.json();
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!rawText) {
        _appendHistory('assistant', 'No response generated from Gemini API.', GEMINI_MODEL);
        setNotice('No response generated.', 'error', true);
        return;
      }

      const cleanCode = _extractCleanCode(rawText) || rawText.trim();
      _lastMessage = cleanCode;
      _lastSql = cleanCode;

      _appendHistory('assistant', cleanCode, GEMINI_MODEL, cleanCode);

      if (cleanCode && typeof openWorkspaceDocument === 'function') {
        openWorkspaceDocument({
          id: 'copilot.sql',
          title: 'copilot.sql',
          meta: `Review, then click "Insert SQL" to use it.`,
          content: cleanCode,
          language: 'sql',
          insertable: true,
          readOnly: false,
          iconClass: 'bi-stars',
        });
      }

      setNotice('SQL generated and ready.', 'ok');
      if (promptEl) promptEl.value = '';
      _syncPromptHeight();
    } catch (e) {
      _appendHistory('assistant', String(e.message || e), 'Error');
      setNotice(String(e.message || e), 'error', true);
    } finally {
      _setBusy(false);
    }
  }

  function insertSqlToEditor(customSql) {
    const codeToInsert = (typeof customSql === 'string' && customSql) ? customSql : _lastSql;
    if (!codeToInsert) return;
    _lastSql = codeToInsert;
    const queryDoc = window.workspaceDocs?.get('query.sql');
    if (queryDoc) { queryDoc.content = codeToInsert; queryDoc.readOnly = false; }
    if (window.editor?.setValue) window.editor.setValue(codeToInsert);
    if (typeof setWorkspacePage === 'function') setWorkspacePage('sql');
    if (window.Notify) Notify.success('Code added to workspace query.sql');
  }

  /* ── Login flow ──────────────────────────────────── */
  async function startLogin() {
    if (typeof setWorkspacePage === 'function') setWorkspacePage('profile');
    setNotice('Starting GitHub login…', 'info', true);
    try {
      const data = await PG.apiPost('/api/copilot/login/start', {});
      if (data.status !== 'ok') { setNotice(data.error || 'Login failed', 'error', true); return; }
      _renderLoginState(data.login);
      if (data.login?.verification_url) window.open(data.login.verification_url, '_blank', 'noopener');
    } catch (e) { setNotice(String(e), 'error', true); }
  }

  async function checkLogin() {
    try {
      const data = await PG.apiGet('/api/copilot/login/status');
      if (data.status !== 'ok') return;
      _renderLoginState(data.login);
      if (data.login?.state === 'authenticated') {
        setNotice('GitHub login approved. Copilot is ready.', 'ok');
        await refreshStatus();
        _stopLoginPoll();
      }
    } catch (_) { /* non-critical */ }
  }

  async function cancelLogin() {
    try {
      const data = await PG.apiPost('/api/copilot/login/cancel', {});
      _renderLoginState(data.login);
      _stopLoginPoll();
    } catch (_) { /* ignore */ }
  }

  /* ── UI helpers ──────────────────────────────────── */
  function setNotice(msg, level = 'info', sticky = false) {
    const el = document.getElementById('copilotNotice');
    if (!el) return;
    if (_noticeTimer) { clearTimeout(_noticeTimer); _noticeTimer = null; }
    el.hidden   = !msg;
    el.textContent = msg || '';
    el.dataset.level = level;
    if (msg && !sticky && level !== 'error') {
      _noticeTimer = setTimeout(() => { el.hidden = true; }, 4500);
    }
  }

  function _setBusy(busy) {
    const sendBtn = document.getElementById('copilotSendBtn');
    const prompt  = document.getElementById('copilotPrompt');
    if (sendBtn) { sendBtn.disabled = busy; sendBtn.setAttribute('aria-busy', busy); }
    if (prompt)  { prompt.readOnly  = busy; }
  }

  function _appendHistory(role, text, meta = '', sqlCode = '') {
    const historyEl = document.getElementById('copilotHistory');
    const emptyEl   = document.getElementById('copilotHistoryEmpty');
    if (!historyEl || !text) return;
    if (emptyEl) emptyEl.hidden = true;

    const ts   = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const item = document.createElement('article');
    item.className = `copilot-message copilot-message--${role}`;

    const header = document.createElement('div');
    header.className = 'copilot-message-header';
    header.innerHTML = `
      <span class="copilot-message-role">${role === 'user' ? 'You' : (role === 'assistant' ? 'Copilot' : 'System')}</span>
      <span class="copilot-message-meta">${meta || ts}</span>
    `;

    const body = document.createElement('div');
    body.className = 'copilot-message-body';
    body.style.fontFamily = 'var(--font-mono, monospace)';
    body.style.whiteSpace = 'pre-wrap';
    body.textContent = text;

    item.appendChild(header);
    item.appendChild(body);

    if (role === 'assistant' && sqlCode) {
      const actionWrap = document.createElement('div');
      actionWrap.style.marginTop = '8px';
      const insertBtn = document.createElement('button');
      insertBtn.className = 'btn btn-xs btn-primary';
      insertBtn.innerHTML = '<i class="bi bi-arrow-left-square"></i> Add to Workspace';
      insertBtn.onclick = () => {
        insertSqlToEditor(sqlCode);
      };
      actionWrap.appendChild(insertBtn);
      item.appendChild(actionWrap);
    }

    historyEl.appendChild(item);
    historyEl.scrollTop = historyEl.scrollHeight;
  }

  function _renderLoginState(login) {
    const state          = login?.state || 'idle';
    const isAuth         = state === 'authenticated';
    const isPending      = state === 'pending' || state === 'starting';

    _deviceUrl = login?.verification_url || '';

    const els = {
      state:   document.getElementById('profileLoginState'),
      code:    document.getElementById('profileDeviceCode'),
      loginBtn: document.getElementById('profileLoginBtn'),
      checkBtn: document.getElementById('profileCheckLoginBtn'),
      openBtn:  document.getElementById('profileOpenDeviceBtn'),
      cancelBtn:document.getElementById('profileCancelLoginBtn'),
      headline: document.getElementById('profileLoginHeadline'),
      summary:  document.getElementById('profileLoginSummary'),
      card:     document.getElementById('profileLoginCard'),
      hint:     document.getElementById('assistantLoginHint'),
    };

    if (els.state)   els.state.textContent = isAuth ? 'GitHub login approved. Copilot is ready.' : (login?.message || '');
    if (els.code)    { els.code.textContent = login?.user_code ? `Device code: ${login.user_code}` : ''; els.code.hidden = !login?.user_code || isAuth; }
    if (els.headline) els.headline.textContent = isAuth ? 'GitHub account connected' : 'Connect GitHub Copilot';
    if (els.card)    els.card.classList.toggle('is-authenticated', isAuth);
    if (els.hint)    els.hint.hidden = isAuth || isPending;
    if (els.loginBtn) { els.loginBtn.hidden = isAuth; els.loginBtn.disabled = isAuth || isPending; }
    if (els.checkBtn) { els.checkBtn.hidden = isAuth; els.checkBtn.disabled = isAuth; }
    if (els.openBtn)  { els.openBtn.hidden = isAuth || !_deviceUrl; els.openBtn.disabled = !_deviceUrl; }
    if (els.cancelBtn){ els.cancelBtn.hidden = isAuth || !login?.running; }

    if (isPending) _startLoginPoll(); else _stopLoginPoll();
  }

  function _updateProfileCards(data) {
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('profileModel',       data.available ? (data.model || 'Unknown') : 'Unavailable');
    set('profileDatabase',    data.connected_db || 'No database connected');
    set('profileCliPath',     data.cli_path || 'CLI not found');
    set('profileAvailability', data.available ? 'Ready' : (data.reason || 'Unavailable'));
  }

  function _syncPromptHeight() {
    const el = document.getElementById('copilotPrompt');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }

  function _startLoginPoll() {
    if (_loginPoller) return;
    _loginPoller = setInterval(checkLogin, 2000);
  }

  function _stopLoginPoll() {
    if (_loginPoller) { clearInterval(_loginPoller); _loginPoller = null; }
  }

  /* ── Button bindings ─────────────────────────────── */
  function _bindButtons() {
    _on('copilotSendBtn', 'click', sendPrompt);
    _on('geminiConnectBtn', 'click', connectGeminiKey);

    const toggleBtn = document.getElementById('toggleGeminiKeyVisibility');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        const input = document.getElementById('geminiApiKeyInput');
        if (!input) return;
        const isPass = input.type === 'password';
        input.type = isPass ? 'text' : 'password';
        toggleBtn.innerHTML = `<i data-lucide="${isPass ? 'eye-off' : 'eye'}"></i>`;
        if (window.lucide?.createIcons) window.lucide.createIcons();
      });
    }

    const prompt = document.getElementById('copilotPrompt');
    if (prompt) {
      prompt.addEventListener('input',   _syncPromptHeight);
      prompt.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendPrompt(); }
      });
    }

    _on('workspaceDocActionBtn',  'click', insertSqlToEditor);
    _on('profileLoginBtn',        'click', startLogin);
    _on('profileCheckLoginBtn',   'click', checkLogin);
    _on('profileOpenDeviceBtn',   'click', () => { if (_deviceUrl) window.open(_deviceUrl, '_blank', 'noopener'); });
    _on('profileCancelLoginBtn',  'click', cancelLogin);
    _on('assistantOpenProfileBtn','click', () => typeof setWorkspacePage === 'function' && setWorkspacePage('profile'));
    _on('openCopilotBtn',         'click', () => {
      const panel = document.getElementById('assistantPanel');
      if (panel) panel.hidden = !panel.hidden;
    });
  }

  function _on(id, event, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, fn);
  }

  return { init, refreshStatus, sendPrompt, connectGeminiKey, insertSqlToEditor, setNotice };
})();

window.CopilotPanel = CopilotPanel;

// Legacy aliases
window.refreshCopilotStatus   = () => CopilotPanel.refreshStatus();
window.runCopilot              = () => CopilotPanel.sendPrompt();
window.applyCopilotSqlToEditor = () => CopilotPanel.insertSqlToEditor();
