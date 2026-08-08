/**
 * pgAdmin Lite – GitHub Copilot integration panel.
 *
 * Handles the Copilot chat panel, login flow, history, and SQL injection.
 * All copilot-related state lives here.
 */

'use strict';

const CopilotPanel = (() => {
  let _lastSql     = '';
  let _lastMessage = '';
  let _deviceUrl   = '';
  let _loginPoller = null;
  let _noticeTimer = null;

  /* ── Init ────────────────────────────────────────── */
  function init() {
    _bindButtons();
    _syncPromptHeight();
    refreshStatus();
  }

  /* ── Status ──────────────────────────────────────── */
  async function refreshStatus() {
    const el = document.getElementById('copilotStatus');
    if (el) el.textContent = 'Checking SDK…';
    try {
      const data = await PG.apiGet('/api/copilot/status');
      if (data.status !== 'ok') { if (el) el.textContent = 'Unavailable'; return; }
      _renderLoginState(data.login || null);
      _updateProfileCards(data);
      if (data.available) {
        if (el) el.textContent = `${data.model || 'Copilot'} ready${data.connected_db ? ' · ' + data.connected_db : ''}`;
      } else {
        if (el) el.textContent = data.reason || 'SDK not installed';
      }
    } catch (_) {
      if (el) el.textContent = 'Status unavailable';
    }
  }

  /* ── Chat / generate ─────────────────────────────── */
  async function sendPrompt() {
    const promptEl = document.getElementById('copilotPrompt');
    const prompt   = promptEl ? promptEl.value.trim() : '';
    if (!prompt) { setNotice('Enter a prompt first.', 'error'); return; }

    const currentSql = window.editor?.getValue?.()?.trim() || '';
    _setBusy(true);
    _appendHistory('user', prompt);

    try {
      const data = await PG.apiPost('/api/copilot/chat', { mode: 'generate_sql', prompt, current_sql: currentSql });
      if (data.status !== 'ok') {
        _appendHistory('assistant', data.error || 'Copilot unavailable.', 'Error');
        setNotice(data.error || 'Request failed', 'error', true);
        return;
      }

      _lastSql     = data.sql || '';
      _lastMessage = data.message || '';
      _appendHistory('assistant', data.message || 'SQL generated.', data.model || 'Copilot', data.sql || '');

      if (typeof openWorkspaceDocument === 'function') {
        openWorkspaceDocument({
          id: data.sql ? 'copilot.sql' : 'copilot.response',
          title: data.sql ? 'copilot.sql' : 'copilot.response',
          meta: data.sql ? `Review, then click "Insert SQL" to use it.` : `Copilot response`,
          content: data.sql || data.message || '',
          language: data.sql ? 'sql' : 'plaintext',
          insertable: Boolean(data.sql),
          readOnly: !data.sql,
          iconClass: data.sql ? 'bi-stars' : 'bi-chat-square-text',
        });
      }

      setNotice(data.sql ? 'SQL generated. Review the new tab.' : 'Response ready.', 'ok');
      if (promptEl) promptEl.value = '';
      _syncPromptHeight();
    } catch (e) {
      _appendHistory('assistant', String(e), 'Error');
      setNotice(String(e), 'error', true);
    } finally {
      _setBusy(false);
    }
  }

  function insertSqlToEditor() {
    if (!_lastSql) return;
    const queryDoc = window.workspaceDocs?.get('query.sql');
    if (queryDoc) { queryDoc.content = _lastSql; queryDoc.readOnly = false; }
    if (window.editor?.setValue) window.editor.setValue(_lastSql);
    if (typeof setWorkspacePage === 'function') setWorkspacePage('sql');
    Notify.success('Copilot SQL inserted into query.sql');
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

  function _appendHistory(role, text, meta = '', preview = '') {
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
    body.textContent = text;

    item.appendChild(header);
    item.appendChild(body);

    if (preview) {
      const pre = document.createElement('pre');
      pre.className = 'copilot-message-preview';
      pre.textContent = preview.split('\n').slice(0, 6).join('\n');
      item.appendChild(pre);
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

  return { init, refreshStatus, sendPrompt, insertSqlToEditor, setNotice };
})();

window.CopilotPanel = CopilotPanel;

// Legacy aliases
window.refreshCopilotStatus   = () => CopilotPanel.refreshStatus();
window.runCopilot              = () => CopilotPanel.sendPrompt();
window.applyCopilotSqlToEditor = () => CopilotPanel.insertSqlToEditor();
