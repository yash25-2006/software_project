async function postJson(url, data) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return res.json();
}

let lastCopilotSql = '';
let lastCopilotMessage = '';
let copilotDeviceUrl = '';
let copilotLoginPoller = null;
let copilotNoticeTimer = null;
let activeWorkspacePage = 'sql';
const DEFAULT_QUERY_SQL = '-- pgadmin-lite SQL Console\n-- Press Ctrl+Enter or click Run to execute\n\n';
const workspaceDocs = new Map([
  ['query.sql', {
    id: 'query.sql',
    title: 'query.sql',
    content: DEFAULT_QUERY_SQL,
    language: 'sql',
    readOnly: false,
    closable: false,
    insertable: false,
    meta: 'Primary SQL editor',
    iconClass: 'bi-file-code',
  }],
]);
let activeWorkspaceDocId = 'query.sql';

function formatCopilotTimestamp(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function appendCopilotHistory(role, text, meta = '', preview = '') {
  const historyEl = document.getElementById('copilotHistory');
  const emptyEl = document.getElementById('copilotHistoryEmpty');
  if (!historyEl || !text) return;

  if (emptyEl) emptyEl.hidden = true;

  const item = document.createElement('article');
  item.className = `copilot-message ${role}`;

  const header = document.createElement('div');
  header.className = 'copilot-message-header';

  const label = document.createElement('span');
  label.className = 'copilot-message-role';
  label.textContent = role === 'user' ? 'You' : (role === 'assistant' ? 'Copilot' : 'Workspace');
  header.appendChild(label);

  const metaEl = document.createElement('span');
  metaEl.className = 'copilot-message-meta';
  metaEl.textContent = meta || formatCopilotTimestamp();
  header.appendChild(metaEl);

  const body = document.createElement('div');
  body.className = 'copilot-message-body';
  body.textContent = text;

  item.appendChild(header);
  item.appendChild(body);

  if (preview) {
    const previewEl = document.createElement('pre');
    previewEl.className = 'copilot-message-preview';
    previewEl.textContent = preview;
    item.appendChild(previewEl);
  }

  historyEl.appendChild(item);
  historyEl.scrollTop = historyEl.scrollHeight;
}

function previewSqlSnippet(sql, maxLines = 6) {
  return String(sql || '')
    .split(/\r?\n/)
    .slice(0, maxLines)
    .join('\n')
    .trim();
}

function setCopilotComposerBusy(isBusy) {
  const promptEl = document.getElementById('copilotPrompt');
  const sendBtn = document.getElementById('copilotSendBtn');
  if (promptEl) {
    promptEl.readOnly = isBusy;
    promptEl.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }
  if (sendBtn) {
    sendBtn.disabled = isBusy;
    sendBtn.setAttribute('aria-busy', isBusy ? 'true' : 'false');
  }
}

function syncCopilotPromptHeight() {
  const promptEl = document.getElementById('copilotPrompt');
  if (!promptEl) return;
  promptEl.style.height = 'auto';
  promptEl.style.height = `${Math.min(promptEl.scrollHeight, 220)}px`;
}

function syncWorkspaceEditorsLayout() {
  window.requestAnimationFrame(() => {
    if (window.editor && typeof window.editor.layout === 'function') window.editor.layout();
  });
}

function getWorkspaceDoc(docId) {
  return workspaceDocs.get(docId);
}

function syncActiveWorkspaceDocFromEditor() {
  const activeDoc = getWorkspaceDoc(activeWorkspaceDocId);
  if (!activeDoc || !window.editor || typeof window.editor.getValue !== 'function') return;
  activeDoc.content = window.editor.getValue();
  const model = window.editor.getModel && window.editor.getModel();
  if (model && typeof model.getLanguageId === 'function') {
    activeDoc.language = model.getLanguageId() || activeDoc.language;
  }
}

function applyWorkspaceDocToEditor(doc) {
  if (!doc || !window.editor || typeof window.editor.setValue !== 'function') return;
  const model = window.editor.getModel && window.editor.getModel();
  if (window.monaco && model) {
    window.monaco.editor.setModelLanguage(model, doc.language || 'plaintext');
  }
  const nextContent = String(doc.content == null ? '' : doc.content);
  if (window.editor.getValue() !== nextContent) {
    window.editor.setValue(nextContent);
  }
  window.editor.updateOptions({
    readOnly: Boolean(doc.readOnly),
    renderLineHighlight: doc.readOnly ? 'none' : 'gutter',
  });
  syncWorkspaceEditorsLayout();
}

function updateWorkspaceDocActionButton() {
  const actionBtn = document.getElementById('workspaceDocActionBtn');
  const activeDoc = getWorkspaceDoc(activeWorkspaceDocId);
  if (!actionBtn) return;
  const showInsert = activeWorkspacePage === 'sql' && activeDoc && activeDoc.insertable;
  actionBtn.hidden = !showInsert;
  actionBtn.disabled = !showInsert;
}

function renderWorkspaceTabs() {
  const queryTab = document.getElementById('queryTab');
  const docsWrap = document.getElementById('workspaceDocTabs');

  if (queryTab) {
    queryTab.classList.toggle('active', activeWorkspacePage === 'sql' && activeWorkspaceDocId === 'query.sql');
  }

  if (!docsWrap) {
    updateWorkspaceDocActionButton();
    return;
  }

  docsWrap.innerHTML = '';

  Array.from(workspaceDocs.values())
    .filter((doc) => doc.id !== 'query.sql')
    .forEach((doc) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'tab doc-tab';
      if (activeWorkspacePage === 'sql' && activeWorkspaceDocId === doc.id) {
        tab.classList.add('active');
      }
      tab.dataset.docId = doc.id;
      tab.title = doc.meta || doc.title;

      const icon = document.createElement('i');
      icon.className = `bi ${doc.iconClass || 'bi-file-earmark-code'} tab-icon`;
      tab.appendChild(icon);

      const label = document.createElement('span');
      label.className = 'tab-label';
      label.textContent = doc.title;
      tab.appendChild(label);

      if (doc.closable !== false) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'tab-close';
        closeBtn.setAttribute('aria-label', `Close ${doc.title}`);
        closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
        closeBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          closeWorkspaceDocument(doc.id);
        });
        tab.appendChild(closeBtn);
      }

      tab.addEventListener('click', () => activateWorkspaceDocument(doc.id));
      docsWrap.appendChild(tab);
    });

  updateWorkspaceDocActionButton();
}

function activateWorkspaceDocument(docId) {
  if (!workspaceDocs.has(docId)) return;
  if (activeWorkspacePage === 'sql') {
    syncActiveWorkspaceDocFromEditor();
  }
  activeWorkspaceDocId = docId;
  if (activeWorkspacePage !== 'sql') {
    setWorkspacePage('sql');
    return;
  }
  renderWorkspaceTabs();
  applyWorkspaceDocToEditor(getWorkspaceDoc(docId));
}

function openWorkspaceDocument({ id, title, meta, content, language = 'sql', insertable = false, readOnly = true, iconClass = 'bi-file-earmark-code' } = {}) {
  if (activeWorkspacePage === 'sql') {
    syncActiveWorkspaceDocFromEditor();
  }

  const docId = id || title || `doc-${Date.now()}`;
  workspaceDocs.set(docId, {
    id: docId,
    title: title || docId,
    meta: meta || title || docId,
    content: String(content == null ? '' : content),
    language,
    insertable: Boolean(insertable),
    readOnly: Boolean(readOnly),
    closable: docId !== 'query.sql',
    iconClass,
  });
  activeWorkspaceDocId = docId;

  if (activeWorkspacePage !== 'sql') {
    setWorkspacePage('sql');
    return;
  }

  renderWorkspaceTabs();
  applyWorkspaceDocToEditor(getWorkspaceDoc(docId));
}

function closeWorkspaceDocument(docId) {
  if (docId === 'query.sql' || !workspaceDocs.has(docId)) return;
  if (activeWorkspacePage === 'sql') {
    syncActiveWorkspaceDocFromEditor();
  }

  const docOrder = Array.from(workspaceDocs.keys());
  const currentIndex = docOrder.indexOf(docId);
  const fallbackId = docOrder[currentIndex - 1] || docOrder[currentIndex + 1] || 'query.sql';

  workspaceDocs.delete(docId);

  if (activeWorkspaceDocId === docId) {
    activeWorkspaceDocId = workspaceDocs.has(fallbackId) ? fallbackId : 'query.sql';
  }

  renderWorkspaceTabs();
  if (activeWorkspacePage === 'sql') {
    applyWorkspaceDocToEditor(getWorkspaceDoc(activeWorkspaceDocId));
  }
}

function bootstrapWorkspaceTabs() {
  const queryDoc = getWorkspaceDoc('query.sql');
  if (queryDoc && window.editor && typeof window.editor.getValue === 'function') {
    queryDoc.content = window.editor.getValue() || DEFAULT_QUERY_SQL;
  }
  renderWorkspaceTabs();
  if (activeWorkspacePage === 'sql') {
    applyWorkspaceDocToEditor(getWorkspaceDoc(activeWorkspaceDocId));
  }
}

function setCopilotNotice(message, level = 'info', sticky = false) {
  const noticeEl = document.getElementById('copilotNotice');
  if (!noticeEl) return;
  if (copilotNoticeTimer) {
    clearTimeout(copilotNoticeTimer);
    copilotNoticeTimer = null;
  }
  noticeEl.hidden = !message;
  noticeEl.textContent = message || '';
  noticeEl.dataset.level = level;
  if (message && !sticky && level !== 'error') {
    copilotNoticeTimer = window.setTimeout(() => {
      noticeEl.hidden = true;
      noticeEl.textContent = '';
    }, 4200);
  }
}

function syncWorkspaceBreadcrumb(label) {
  const bcDb = document.getElementById('bcDb');
  if (!bcDb) return;
  if (label) bcDb.dataset.dbLabel = label;
  const currentLabel = bcDb.dataset.dbLabel || 'no database';
  bcDb.textContent = activeWorkspacePage === 'profile' ? 'profile' : currentLabel;
}

function setWorkspacePage(page) {
  if (activeWorkspacePage === 'sql') {
    syncActiveWorkspaceDocFromEditor();
  }
  activeWorkspacePage = page;
  const sqlWorkspace = document.getElementById('sqlWorkspace');
  const profileWorkspace = document.getElementById('profileWorkspace');
  const main = document.getElementById('main');
  const explorerBtn = document.getElementById('activityExplorerBtn');
  const accountBtn = document.getElementById('activityAccountBtn');
  const profileTab = document.getElementById('profileTab');

  if (sqlWorkspace) sqlWorkspace.hidden = page !== 'sql';
  if (profileWorkspace) profileWorkspace.hidden = page !== 'profile';
  if (main) main.classList.toggle('profile-mode', page === 'profile');
  if (explorerBtn) explorerBtn.classList.toggle('active', page !== 'profile');
  if (accountBtn) accountBtn.classList.toggle('active', page === 'profile');
  if (profileTab) {
    profileTab.hidden = page !== 'profile';
    profileTab.classList.toggle('active', page === 'profile');
  }
  renderWorkspaceTabs();
  syncWorkspaceBreadcrumb();
  if (page === 'sql') {
    applyWorkspaceDocToEditor(getWorkspaceDoc(activeWorkspaceDocId));
  }
}

function setWorkspacePreview({ id, title, meta, content, language = 'sql', insertable = false, readOnly = true, iconClass = 'bi-file-earmark-code' } = {}) {
  openWorkspaceDocument({
    id: id || title || `doc-${Date.now()}`,
    title,
    meta,
    content,
    language,
    insertable,
    readOnly,
    iconClass,
  });
}

function clearWorkspacePreview() {
  closeWorkspaceDocument(activeWorkspaceDocId);
}

function applyCopilotSqlToEditor() {
  if (!window.editor || typeof window.editor.setValue !== 'function') return;
  const activeDoc = getWorkspaceDoc(activeWorkspaceDocId);
  if (activeDoc && activeDoc.insertable && activeWorkspacePage === 'sql') {
    syncActiveWorkspaceDocFromEditor();
    lastCopilotSql = activeDoc.content;
  }
  if (!lastCopilotSql) return;

  const queryDoc = getWorkspaceDoc('query.sql');
  if (queryDoc) {
    queryDoc.content = lastCopilotSql;
    queryDoc.readOnly = false;
    queryDoc.insertable = false;
  }
  activeWorkspaceDocId = 'query.sql';
  setWorkspacePage('sql');
  setResultTab('output');
  document.getElementById('resultPre').textContent = 'Inserted Copilot SQL into the query editor.';
  appendCopilotHistory('system', 'Inserted the generated SQL into query.sql.', 'Workspace');
}

function updateProfileStatus(data) {
  const modelEl = document.getElementById('profileModel');
  const dbEl = document.getElementById('profileDatabase');
  const cliEl = document.getElementById('profileCliPath');
  const availabilityEl = document.getElementById('profileAvailability');
  if (modelEl) modelEl.textContent = data && data.available ? (data.model || 'unknown') : (data && data.model ? data.model : 'Unavailable');
  if (dbEl) dbEl.textContent = data && data.connected_db ? data.connected_db : 'No database connected';
  if (cliEl) cliEl.textContent = data && data.cli_path ? data.cli_path : 'CLI not found';
  if (availabilityEl) availabilityEl.textContent = data && data.available ? 'Ready' : (data && data.reason ? data.reason : 'Unavailable');
  syncWorkspaceBreadcrumb((data && data.connected_db) || getFieldValue('dbname') || 'no database');
}

function setCopilotLoginPolling(enabled) {
  if (enabled) {
    if (!copilotLoginPoller) {
      copilotLoginPoller = setInterval(() => {
        refreshCopilotLoginStatus();
      }, 2000);
    }
    return;
  }
  if (copilotLoginPoller) {
    clearInterval(copilotLoginPoller);
    copilotLoginPoller = null;
  }
}

function renderCopilotLoginState(login) {
  const stateEl = document.getElementById('profileLoginState');
  const codeEl = document.getElementById('profileDeviceCode');
  const loginBtn = document.getElementById('profileLoginBtn');
  const checkBtn = document.getElementById('profileCheckLoginBtn');
  const openBtn = document.getElementById('profileOpenDeviceBtn');
  const cancelBtn = document.getElementById('profileCancelLoginBtn');
  const headlineEl = document.getElementById('profileLoginHeadline');
  const summaryEl = document.getElementById('profileLoginSummary');
  const loginCard = document.getElementById('profileLoginCard');
  const assistantLoginHint = document.getElementById('assistantLoginHint');
  if (!stateEl || !codeEl || !loginBtn || !checkBtn || !openBtn || !cancelBtn) return;

  const state = login && login.state ? login.state : 'idle';
  const message = login && login.message ? login.message : 'Click GitHub Login to start device approval.';
  const userCode = login && login.user_code ? login.user_code : '';
  const isAuthenticated = state === 'authenticated';
  const isPending = state === 'pending' || state === 'starting';

  copilotDeviceUrl = login && login.verification_url ? login.verification_url : '';
  if (headlineEl) headlineEl.textContent = isAuthenticated ? 'GitHub account connected' : 'Connect GitHub Copilot';
  if (summaryEl) {
    summaryEl.textContent = isAuthenticated
      ? 'This workspace is already using your existing Copilot login. Open this page only when you want to review account status.'
      : 'Use device approval once, then the app will reuse your GitHub Copilot login automatically.';
  }
  if (loginCard) loginCard.classList.toggle('is-authenticated', isAuthenticated);
  if (assistantLoginHint) assistantLoginHint.hidden = isAuthenticated || isPending;
  stateEl.textContent = isAuthenticated ? 'GitHub login approved. Copilot is ready.' : message;
  codeEl.textContent = userCode ? `Device code: ${userCode}` : '';
  codeEl.hidden = !userCode || isAuthenticated;
  loginBtn.disabled = isAuthenticated || isPending;
  loginBtn.innerHTML = `<i class="bi bi-github"></i> ${isAuthenticated ? 'GitHub Connected' : 'GitHub Login'}`;
  loginBtn.hidden = isAuthenticated;
  checkBtn.disabled = isAuthenticated;
  checkBtn.hidden = isAuthenticated;
  openBtn.disabled = !copilotDeviceUrl;
  openBtn.hidden = isAuthenticated || !copilotDeviceUrl;
  cancelBtn.hidden = isAuthenticated || !(login && login.running);

  if (isPending) {
    setCopilotLoginPolling(true);
  } else {
    setCopilotLoginPolling(false);
  }
}

async function refreshCopilotLoginStatus() {
  try {
    const res = await fetch('/api/copilot/login/status');
    const data = await res.json();
    if (data.status !== 'ok') return;
    renderCopilotLoginState(data.login);
    if (data.login && data.login.state === 'authenticated') {
      setCopilotNotice('GitHub login approved. Copilot is ready.', 'ok');
      await refreshCopilotStatus();
    }
  } catch (e) {
    setCopilotNotice(String(e), 'error', true);
  }
}

async function startCopilotLogin() {
  const statusEl = document.getElementById('copilotStatus');
  setWorkspacePage('profile');
  if (statusEl) statusEl.textContent = 'Starting GitHub login...';
  setCopilotNotice('Opening GitHub device approval flow...', 'info', true);

  try {
    const data = await postJson('/api/copilot/login/start', {});
    if (data.status !== 'ok') {
      if (statusEl) statusEl.textContent = 'Login unavailable';
      setCopilotNotice(data.error || JSON.stringify(data, null, 2), 'error', true);
      return;
    }

    renderCopilotLoginState(data.login);
    if (statusEl) statusEl.textContent = 'GitHub approval required';
    setCopilotNotice(
      data.login && data.login.user_code
        ? `Open ${data.login.verification_url} and enter code ${data.login.user_code}.`
        : (data.login && data.login.message ? data.login.message : 'GitHub login started.'),
      'info',
      true,
    );
    if (data.login && data.login.verification_url) {
      window.open(data.login.verification_url, '_blank', 'noopener');
    }
  } catch (e) {
    if (statusEl) statusEl.textContent = 'Login request failed';
    setCopilotNotice(String(e), 'error', true);
  }
}

async function cancelCopilotLogin() {
  try {
    const data = await postJson('/api/copilot/login/cancel', {});
    if (data.status !== 'ok') {
      setCopilotNotice(data.error || JSON.stringify(data, null, 2), 'error', true);
      return;
    }
    renderCopilotLoginState(data.login);
    setCopilotNotice(data.login && data.login.message ? data.login.message : 'GitHub login cancelled.', 'info', true);
    await refreshCopilotStatus();
  } catch (e) {
    setCopilotNotice(String(e), 'error', true);
  }
}

function setResultTab(tabName) {
  document.querySelectorAll('[data-result-tab]').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.resultTab === tabName);
  });
  document.querySelectorAll('[data-result-view]').forEach((view) => {
    view.classList.toggle('active', view.dataset.resultView === tabName);
  });
}

async function refreshCopilotStatus() {
  const statusEl = document.getElementById('copilotStatus');
  if (!statusEl) return;
  statusEl.textContent = 'Checking SDK availability...';
  try {
    const res = await fetch('/api/copilot/status');
    const data = await res.json();
    if (data.status !== 'ok') {
      statusEl.textContent = 'Copilot status unavailable';
      return;
    }
    renderCopilotLoginState(data.login || null);
    updateProfileStatus(data);
    if (data.available) {
      if (data.login && data.login.state === 'authenticated') {
        statusEl.textContent = `Copilot ready, model ${data.model}${data.connected_db ? `, db ${data.connected_db}` : ''}`;
      } else if (data.login && data.login.state === 'pending') {
        statusEl.textContent = 'GitHub approval pending';
      } else {
        statusEl.textContent = `SDK ready, model ${data.model}${data.connected_db ? `, db ${data.connected_db}` : ''}`;
      }
    } else {
      statusEl.textContent = data.reason || 'Copilot SDK is not installed';
    }
  } catch (e) {
    updateProfileStatus({ available: false, reason: 'Copilot status unavailable' });
    statusEl.textContent = 'Copilot status unavailable';
  }
}

async function runCopilot() {
  const promptEl = document.getElementById('copilotPrompt');
  const statusEl = document.getElementById('copilotStatus');
  if (!statusEl) return;

  const prompt = promptEl ? promptEl.value.trim() : '';
  const currentSql = (window.editor && typeof window.editor.getValue === 'function') ? window.editor.getValue().trim() : '';

  if (!prompt) {
    setCopilotNotice('Enter a prompt before calling Copilot.', 'error', true);
    focusCopilotPanel();
    return;
  }

  lastCopilotSql = '';
  lastCopilotMessage = '';
  appendCopilotHistory('user', prompt, formatCopilotTimestamp());
  setCopilotComposerBusy(true);
  focusCopilotPanel();
  statusEl.textContent = 'Waiting for Copilot...';
  setCopilotNotice('Copilot is working. Output will open in a new editor tab.', 'info', true);

  try {
    const data = await postJson('/api/copilot/chat', {
      mode: 'generate_sql',
      prompt,
      current_sql: currentSql
    });

    if (data.status !== 'ok') {
      statusEl.textContent = 'Copilot unavailable';
      appendCopilotHistory('assistant', data.error || 'Copilot is unavailable right now.', 'Request failed');
      setCopilotNotice(data.error || JSON.stringify(data, null, 2), 'error', true);
      await refreshCopilotStatus();
      return;
    }

    lastCopilotSql = data.sql || '';
    lastCopilotMessage = data.message || '';
    statusEl.textContent = `Response ready from ${data.model}`;
    setWorkspacePreview({
      id: data.sql ? 'copilot.sql' : 'copilot.response',
      title: data.sql ? 'copilot.sql' : 'copilot.response',
      meta: data.sql
        ? `Generated by ${data.model}. Review it in the tab, then insert it into query.sql if you want to run it.`
        : `Response from ${data.model}. The editor tab shows the latest Copilot answer.`,
      content: data.sql || data.message || 'Copilot returned an empty response.',
      language: data.sql ? 'sql' : 'plaintext',
      insertable: Boolean(data.sql),
      readOnly: !data.sql,
      iconClass: data.sql ? 'bi-stars' : 'bi-chat-square-text',
    });
    appendCopilotHistory(
      'assistant',
      data.sql
        ? 'Generated SQL and opened it in a new editor tab.'
        : 'Opened the latest Copilot response in a new editor tab.',
      data.model || formatCopilotTimestamp(),
      data.sql ? previewSqlSnippet(data.sql) : previewSqlSnippet(data.message, 5),
    );
    if (promptEl) {
      promptEl.value = '';
      syncCopilotPromptHeight();
    }
    setCopilotNotice(data.sql ? 'Copilot SQL opened in a new editor tab.' : 'Copilot response opened in a new editor tab.', 'ok');
  } catch (e) {
    statusEl.textContent = 'Copilot request failed';
    appendCopilotHistory('assistant', String(e), 'Request failed');
    setCopilotNotice(String(e), 'error', true);
  } finally {
    setCopilotComposerBusy(false);
    if (promptEl) promptEl.focus();
  }
}

// Wait for an element to exist in the DOM (returns element or null)
function waitForElement(selector, timeout = 2000) {
  return new Promise((resolve) => {
    const el = document.querySelector(selector);
    if (el) return resolve(el);
    const start = Date.now();
    const iv = setInterval(() => {
      const e = document.querySelector(selector);
      if (e) {
        clearInterval(iv);
        return resolve(e);
      }
      if (Date.now() - start > timeout) {
        clearInterval(iv);
        return resolve(null);
      }
    }, 100);
  });
}

// Track expanded node paths so tree can be refreshed without collapsing
const expandedPaths = new Set();

// Read connect form values safely (fallback to individual inputs)
function getConnectPayload() {
  const form = document.getElementById('connectForm');
  if (form instanceof HTMLFormElement) {
    try {
      const fd = new FormData(form);
      return Object.fromEntries(fd.entries());
    } catch (e) {
      // fallback to manual read
    }
  }
  // manual fallback: read inputs by name
  const pick = (name) => (document.querySelector('#connectForm [name=' + name + ']') || document.querySelector('[name=' + name + ']'))?.value || '';
  return {
    host: pick('host'),
    port: pick('port'),
    dbname: pick('dbname'),
    user: pick('user'),
    password: pick('password')
  };
}

// Safely read a field's value whether inside #connectForm or standalone
function getFieldValue(name) {
  const el = document.querySelector('#connectForm [name=' + name + ']') || document.querySelector('[name=' + name + ']');
  return el ? el.value : '';
}

// Unified connect handler: connect, show status, optionally remember credentials, and load tree
const connectBtn = document.getElementById('connectBtn');
if (connectBtn) connectBtn.addEventListener('click', async () => {
  const payload = getConnectPayload();
  const status = document.getElementById('connectStatus');
  if (status) {
    status.textContent = 'Connecting...';
    status.classList.remove('ok', 'err');
  }
  try {
    const data = await postJson('/connect', payload);
    if (data.status === 'ok') {
      if (status) {
        status.textContent = 'Connected';
        status.classList.add('ok');
      }
      const remember = (document.getElementById('rememberCred') && document.getElementById('rememberCred').checked) || false;
      if (remember) saveCredsLocally(payload);
      setTimeout(loadTree, 300);
    } else {
      if (status) {
        status.textContent = 'Error: ' + (data.error || JSON.stringify(data));
        status.classList.add('err');
      }
    }
  } catch (e) {
    if (status) {
      status.textContent = 'Error: ' + e;
      status.classList.add('err');
    }
  }
});

// Save credentials to localStorage when remember is checked
function saveCredsLocally(payload) {
  try {
    const toSave = {
      host: payload.host || '',
      port: payload.port || '',
      dbname: payload.dbname || '',
      user: payload.user || '',
      password: payload.password || ''
    };
    localStorage.setItem('pgadmin_lite_creds', JSON.stringify(toSave));
  } catch (e) {
    console.warn('Could not save credentials locally', e);
  }
}

function clearSavedCreds() {
  localStorage.removeItem('pgadmin_lite_creds');
  const status = document.getElementById('connectStatus');
  status.textContent = 'Saved credentials cleared';
}

const clearSavedBtn = document.getElementById('clearSavedBtn');
if (clearSavedBtn) clearSavedBtn.addEventListener('click', (ev) => {
  ev.preventDefault();
  clearSavedCreds();
});

// Attempt local-storage auto-connect if saved credentials exist
async function tryLocalCredConnect() {
  try {
    const raw = localStorage.getItem('pgadmin_lite_creds');
    if (!raw) return false;
    const creds = JSON.parse(raw);
    // populate form (wait briefly for form to exist)
    const form = await waitForElement('#connectForm', 1500);
    if (form) {
      if (creds.host) {
        const f = form.querySelector('[name=host]'); if (f) f.value = creds.host;
      }
      if (creds.port) {
        const f = form.querySelector('[name=port]'); if (f) f.value = creds.port;
      }
      if (creds.dbname) {
        const f = form.querySelector('[name=dbname]'); if (f) f.value = creds.dbname;
      }
      if (creds.user) {
        const f = form.querySelector('[name=user]'); if (f) f.value = creds.user;
      }
      if (creds.password) {
        const f = form.querySelector('[name=password]'); if (f) f.value = creds.password;
      }
    } else {
      // fallback: set inputs directly if present elsewhere
      document.querySelector('[name=host]') && (document.querySelector('[name=host]').value = creds.host || '');
      document.querySelector('[name=port]') && (document.querySelector('[name=port]').value = creds.port || '');
      document.querySelector('[name=dbname]') && (document.querySelector('[name=dbname]').value = creds.dbname || '');
      document.querySelector('[name=user]') && (document.querySelector('[name=user]').value = creds.user || '');
      document.querySelector('[name=password]') && (document.querySelector('[name=password]').value = creds.password || '');
    }
    // try connect
    const status = document.getElementById('connectStatus');
    status.textContent = 'Connecting with saved credentials...';
    const res = await postJson('/connect', creds);
    if (res && res.status === 'ok') {
      status.textContent = 'Connected (saved)';
      setTimeout(loadTree, 200);
      return true;
    } else {
      status.textContent = 'Saved credentials failed: ' + (res && res.error ? res.error : '');
      return false;
    }
  } catch (e) {
    console.warn('Local connect failed', e);
    return false;
  }
}

let lastQuerySql = '';
let lastQueryResult = null;

function downloadResultCsvFromResult(result, filename = 'result.csv') {
  if (!result || !result.columns || !Array.isArray(result.rows)) {
    alert('No tabular result available to download.');
    return;
  }
  const cols = result.columns;
  const rows = result.rows || [];
  const quoted = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    if (s.includes('"') || s.includes(',') || s.includes('\n')) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  };
  const lines = [cols.join(',')].concat(rows.map(r => cols.map(c => quoted(r[c])).join(',')));
  const csv = lines.join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function renderResult(result, sql) {
  lastQueryResult = result;
  lastQuerySql = sql || lastQuerySql;
  setResultTab('output');
  const resultBody = document.getElementById('resultBody');
  if (!resultBody) return;
  resultBody.innerHTML = '';
  if (result && result.columns && Array.isArray(result.rows)) {
    const container = document.createElement('div');
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.gap = '6px';

    const toolbar = document.createElement('div');
    toolbar.style.display = 'flex';
    toolbar.style.justifyContent = 'flex-end';
    const dl = document.createElement('button');
    dl.className = 'tab-btn';
    dl.textContent = 'Download CSV';
    dl.addEventListener('click', () => {
      downloadResultCsvFromResult(result, 'query_result.csv');
    });
    toolbar.appendChild(dl);
    container.appendChild(toolbar);

    const tableWrap = document.createElement('div');
    tableWrap.style.overflow = 'auto';
    tableWrap.style.maxHeight = '360px';
    const table = document.createElement('table');
    table.className = 'table table-sm';
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    result.columns.forEach(c => { const th = document.createElement('th'); th.textContent = c; htr.appendChild(th); });
    thead.appendChild(htr); table.appendChild(thead);
    const tbody = document.createElement('tbody');
    result.rows.forEach(r => {
      const tr = document.createElement('tr');
      result.columns.forEach(c => { const td = document.createElement('td'); const v = r[c]; td.textContent = v === null || v === undefined ? '' : String(v); tr.appendChild(td); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    container.appendChild(tableWrap);
    resultBody.appendChild(container);
  } else if (result && result.message) {
    const pre = document.getElementById('resultPre');
    if (pre) pre.textContent = result.message;
  } else {
    const pre = document.getElementById('resultPre');
    if (pre) pre.textContent = JSON.stringify(result, null, 2);
  }
}

const execBtn = document.getElementById('execBtn');
if (execBtn) execBtn.addEventListener('click', async () => {
  const pre = document.getElementById('resultPre');
  const sql = (window.editor && typeof window.editor.getValue === 'function') ? window.editor.getValue() : (document.getElementById('sqlInput') ? document.getElementById('sqlInput').value : '');
  if (pre) pre.textContent = 'Running...';
  try {
    const res = await postJson('/api/execute', { sql });
    if (res.status === 'ok') {
      renderResult(res.result, sql);
    } else {
      if (pre) pre.textContent = 'Error: ' + (res.error || JSON.stringify(res));
    }
  } catch (e) {
    if (pre) pre.textContent = 'Error: ' + e;
  }
});

const tablesBtn = document.getElementById('tablesBtn');
if (tablesBtn) tablesBtn.addEventListener('click', async () => {
  const pre = document.getElementById('resultPre');
  setResultTab('output');
  pre.textContent = 'Listing tables...';
  try {
    const res = await fetch('/api/tables');
    const data = await res.json();
    if (data.status === 'ok') pre.textContent = JSON.stringify(data.tables, null, 2);
    else pre.textContent = 'Error: ' + (data.error || JSON.stringify(data));
  } catch (e) {
    pre.textContent = 'Error: ' + e;
  }
});

// --- Tree rendering ---
function makeNode(item) {
  const el = document.createElement('div');
  el.className = 'tree-node';
  // ensure a stable path for this node
  const path = item._path || item.name;
  el.dataset.path = path;
  // store type on element for expansion logic
  el.dataset.type = item.type || '';
  const label = document.createElement('div');
  label.className = 'label-row';
  label.style.cursor = 'pointer';
  const icon = document.createElement('i');
  icon.className = 'bi';
  // choose icon class by type
  switch (item.type) {
    case 'server': icon.className += ' bi-hdd-stack-fill tree-icon-server'; break;
    case 'database': icon.className += ' bi-database-fill tree-icon-database'; break;
    case 'schema': icon.className += ' bi-diagram-3-fill tree-icon-schema'; break;
    case 'table': icon.className += ' bi-table tree-icon-table'; break;
    case 'view': icon.className += ' bi-eye-fill tree-icon-view'; break;
    case 'function': icon.className += ' bi-gear-fill tree-icon-function'; break;
    case 'procedure': icon.className += ' bi-gear-fill tree-icon-function'; break;
    case 'trigger': icon.className += ' bi-bell-fill tree-icon-trigger'; break;
    case 'folder': icon.className += ' bi-folder-fill tree-icon-folder'; break;
    case 'extension': icon.className += ' bi-plug-fill'; break;
    default: icon.className += ' bi-question-circle';
  }
  const nameSpan = document.createElement('div');
  nameSpan.textContent = item.name;
  nameSpan.className = 'small';
  label.appendChild(icon);
  label.appendChild(nameSpan);
  el.appendChild(label);
  // If children is null -> lazy-load on expand (used for database nodes)
  if (item.children === null) {
    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'children';
    const placeholder = document.createElement('div');
    placeholder.className = 'small text-muted';
    placeholder.textContent = 'Click to load';
    childrenWrap.appendChild(placeholder);
    label.addEventListener('click', async (ev) => {
      ev.preventDefault();
      const expanded = el.classList.toggle('expanded');
      if (expanded) expandedPaths.add(path); else expandedPaths.delete(path);
      if (expanded && !el._loaded) {
        // load children depending on node type
        if (item.type === 'database') {
          console.debug('[tree] click: loading database children', {path, db: item.name});
          await loadDatabaseChildren(el, item.name, placeholder);
          // after loading, expand all children recursively for this database
          await expandNodeRecursively(el);
        } else if (item.type === 'table') {
          // table node stored schema via _schema property
          await loadTableChildren(el, getFieldValue('dbname') || '', item._schema, item.name, placeholder);
          // also fetch and show DDL for this table in a new editor tab
          try {
            const dbname = getFieldValue('dbname') || '';
            const res = await fetch('/api/table_def?dbname=' + encodeURIComponent(dbname) + '&schema=' + encodeURIComponent(item._schema || '') + '&table=' + encodeURIComponent(item.name));
            const data = await res.json();
            if (data.status === 'ok') {
              setWorkspacePreview({
                id: `table:${item._schema || 'public'}.${item.name}`,
                title: `${item.name}.sql`,
                meta: `Table definition for ${item._schema || 'public'}.${item.name}`,
                content: data.ddl || '',
                language: 'sql',
                insertable: false,
                readOnly: true,
                iconClass: 'bi-table',
              });
              document.getElementById('resultPre').textContent = `Opened table definition for ${item.name} in a new editor tab.`;
            } else document.getElementById('resultPre').textContent = 'Error: ' + (data.error || JSON.stringify(data));
          } catch (e) {
            document.getElementById('resultPre').textContent = 'Error: ' + e;
          }
        }
      }
    });
    el.appendChild(childrenWrap);
    // restore expansion state for lazy nodes
    if (expandedPaths.has(path)) {
      el.classList.add('expanded');
      if (!el._loaded) {
        setTimeout(() => {
          if (item.type === 'database') {
              loadDatabaseChildren(el, item.name, childrenWrap.querySelector('.small.text-muted'))
            } else if (item.type === 'table') {
              loadTableChildren(el, getFieldValue('dbname') || '', item._schema, item.name, childrenWrap.querySelector('.small.text-muted'))
            }
        }, 50);
      }
    }
  } else if (item.children && item.children.length) {
    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'children';
    item.children.forEach(ch => {
      // propagate schema name to children where relevant
      if (item._schema) ch._schema = item._schema;
      if (item.type === 'schema') ch._schema = item.name;
      // propagate path to children for expansion persistence
      ch._path = (path ? path + '/' : '') + ch.name;
      childrenWrap.appendChild(makeNode(ch));
    });
    label.addEventListener('click', (ev) => {
      ev.preventDefault();
      const now = el.classList.toggle('expanded');
      if (now) expandedPaths.add(path); else expandedPaths.delete(path);
    });
    el.appendChild(childrenWrap);
    // restore expansion state for this node if it was expanded previously
    if (expandedPaths.has(path)) el.classList.add('expanded');
  } else {
    // leaf click -> show details or run simple query
    label.addEventListener('click', async () => {
      const pre = document.getElementById('resultPre');
      // special types
      if (item.type === 'rows' && item.info) {
        await loadRows(item.info);
        return;
      }
      if (item.type === 'column' && item.info) {
        pre.textContent = JSON.stringify(item.info, null, 2);
        return;
      }
      if (item.type === 'function') {
        const dbname = getFieldValue('dbname') || '';
        const schema = item._schema || '';
        pre.textContent = 'Loading function...';
        try {
          const qs = new URLSearchParams();
          qs.set('dbname', dbname);
          qs.set('schema', schema);
          if (item._oid) qs.set('oid', item._oid);
          else qs.set('function', item._base || item.name);
          const res = await fetch('/api/function_def?' + qs.toString());
          const data = await res.json();
          if (data.status === 'ok') {
            const definition = data.definition || 'No definition found';
            setWorkspacePreview({
              id: `function:${schema || 'public'}.${item._base || item.name}`,
              title: `${item._base || item.name}.sql`,
              meta: `Function definition from schema ${schema || 'public'}`,
              content: definition,
              language: 'sql',
              insertable: false,
              readOnly: true,
              iconClass: 'bi-braces',
            });
            pre.textContent = `Opened function definition for ${item._base || item.name} in a new editor tab.`;
          }
          else pre.textContent = 'Error: ' + (data.error || JSON.stringify(data));
        } catch (e) { pre.textContent = 'Error: ' + e }
        return;
      }
      if (item.type === 'procedure') {
        const dbname = getFieldValue('dbname') || '';
        const schema = item._schema || '';
        const name = item.name;
        pre.textContent = 'Loading procedure...';
        try {
          const res = await fetch('/api/procedure_def?dbname=' + encodeURIComponent(dbname) + '&schema=' + encodeURIComponent(schema) + '&name=' + encodeURIComponent(name));
          const data = await res.json();
          if (data.status === 'ok') {
            const txt = (data.definitions || []).join('\n\n') || 'No definition found';
            setWorkspacePreview({
              id: `procedure:${schema || 'public'}.${name}`,
              title: `${name}.sql`,
              meta: `Procedure definition from schema ${schema || 'public'}`,
              content: txt,
              language: 'sql',
              insertable: false,
              readOnly: true,
              iconClass: 'bi-gear-wide-connected',
            });
            pre.textContent = `Opened procedure definition for ${name} in a new editor tab.`;
          } else pre.textContent = 'Error: ' + (data.error || JSON.stringify(data));
        } catch (e) { pre.textContent = 'Error: ' + e }
        return;
      }
      pre.textContent = `Selected: ${item.type} ${item.name}`;
    });
    // right-click context menu
    label.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      showContextMenu(ev.pageX, ev.pageY, item, el);
    });
  }
  return el;

  }


function showContextMenu(x, y, item, nodeEl) {
  const menu = document.getElementById('ctxMenu');
  menu.innerHTML = '';
  const addItem = (label, cb) => {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.addEventListener('click', () => { cb(); hideContextMenu(); });
    menu.appendChild(btn);
  };
  addItem('Refresh', async () => {
    // refresh children
    if (nodeEl && nodeEl.querySelector('.children')) {
      const placeholder = nodeEl.querySelector('.children > div');
      if (item.type === 'database') await loadDatabaseChildren(nodeEl, item.name, placeholder);
      else if (item.type === 'table') await loadTableChildren(nodeEl, getFieldValue('dbname') || '', item._schema, item.name, placeholder);
    }
  });
  if (item.type === 'table') {
    addItem('View Data', () => loadRows({dbname: getFieldValue('dbname') || '', schema: item._schema, table: item.name}));
    addItem('Export CSV', () => {
      const dbname = getFieldValue('dbname') || '';
      const url = '/api/table_rows_csv?dbname=' + encodeURIComponent(dbname) + '&schema=' + encodeURIComponent(item._schema || '') + '&table=' + encodeURIComponent(item.name);
      window.open(url, '_blank');
    });
    addItem('Drop Table', async () => {
      if (!confirm('Drop table ' + item.name + '?')) return;
      const sql = `DROP TABLE ${item._schema ? '"'+item._schema+'".' : ''}"${item.name}"`;
      const res = await postJson('/api/execute', { sql });
      alert(JSON.stringify(res));
      // refresh the tree to reflect change
      setTimeout(loadTree, 300);
    });
      addItem('Truncate Table', async () => {
        if (!confirm('Truncate table ' + item.name + '?')) return;
        const sql = `TRUNCATE TABLE ${item._schema ? '"'+item._schema+'".' : ''}"${item.name}"`;
        const res = await postJson('/api/execute', { sql });
        alert(JSON.stringify(res));
        setTimeout(loadTableChildren, 300);
        setTimeout(loadTree, 500);
      });
      addItem('Show DDL', async () => {
        const dbname = getFieldValue('dbname') || '';
        const res = await fetch('/api/table_def?dbname=' + encodeURIComponent(dbname) + '&schema=' + encodeURIComponent(item._schema || '') + '&table=' + encodeURIComponent(item.name));
        const data = await res.json();
        if (data.status === 'ok') {
          setWorkspacePreview({
            id: `table:${item._schema || 'public'}.${item.name}`,
            title: `${item.name}.sql`,
            meta: `Table definition for ${item._schema || 'public'}.${item.name}`,
            content: data.ddl || '',
            language: 'sql',
            insertable: false,
            readOnly: true,
            iconClass: 'bi-table',
          });
          document.getElementById('resultPre').textContent = `Opened table definition for ${item.name} in a new editor tab.`;
        } else alert('Error: ' + (data.error || JSON.stringify(data)));
      });
  }
    if (item.type === 'procedure') {
    addItem('View Definition', async () => {
      const dbname = getFieldValue('dbname') || '';
      const qs = new URLSearchParams();
      qs.set('dbname', dbname);
      qs.set('schema', item._schema || '');
      if (item._oid) qs.set('oid', item._oid); else qs.set('name', item.name);
      const res = await fetch('/api/procedure_def?' + qs.toString());
      const data = await res.json();
      if (data.status === 'ok') {
        const txt = (data.definitions || []).join('\n\n');
        setWorkspacePreview({
          id: `procedure:${item._schema || 'public'}.${item.name}`,
          title: `${item.name}.sql`,
          meta: `Procedure definition from schema ${item._schema || 'public'}`,
          content: txt,
          language: 'sql',
          insertable: false,
          readOnly: true,
          iconClass: 'bi-gear-wide-connected',
        });
        document.getElementById('resultPre').textContent = `Opened procedure definition for ${item.name} in a new editor tab.`;
      } else {
        alert('Error: ' + (data.error || JSON.stringify(data)));
      }
    });
    addItem('Edit Procedure', async () => {
      const dbname = getFieldValue('dbname') || '';
      const modal = new bootstrap.Modal(document.getElementById('procModal'));
      document.getElementById('procDbName').value = dbname;
      const qs = new URLSearchParams();
      qs.set('dbname', dbname);
      qs.set('schema', item._schema || '');
      if (item._oid) qs.set('oid', item._oid); else qs.set('name', item.name);
      const res = await fetch('/api/procedure_def?' + qs.toString());
      const data = await res.json();
      document.getElementById('procEditor').value = (data.status === 'ok' && data.definitions.length) ? data.definitions.join('\n\n') : ('-- procedure ' + item.name + '\n');
      document.getElementById('procModalTitle').textContent = 'Edit: ' + item.name;
      modal.show();
      document.getElementById('procSaveBtn').onclick = async () => {
        const sql = document.getElementById('procEditor').value;
        const out = await postJson('/api/create_procedure', { dbname, sql });
        alert(JSON.stringify(out));
        modal.hide();
        // refresh tree so new/updated procedure appears
        setTimeout(loadTree, 400);
      };
    });
    addItem('Create Procedure', async () => {
      const dbname = getFieldValue('dbname') || '';
      const modal = new bootstrap.Modal(document.getElementById('procModal'));
      document.getElementById('procDbName').value = dbname;
      document.getElementById('procEditor').value = '-- write CREATE PROCEDURE ... here';
      document.getElementById('procModalTitle').textContent = 'Create Procedure';
      modal.show();
      document.getElementById('procSaveBtn').onclick = async () => {
        const sql = document.getElementById('procEditor').value;
        const out = await postJson('/api/create_procedure', { dbname, sql });
        alert(JSON.stringify(out));
        modal.hide();
      };
    });
    addItem('Drop Procedure', async () => {
      if (!confirm('Drop procedure ' + item.name + '?')) return;
      const dbname = getFieldValue('dbname') || '';
      const res = await postJson('/api/drop_procedure', { dbname, schema: item._schema, name: item.name });
      alert(JSON.stringify(res));
      setTimeout(loadTree, 400);
    });
  }
  addItem('Run SQL...', async () => {
    const sql = prompt('Enter SQL to run on connected DB');
    if (!sql) return;
    const res = await postJson('/api/execute', { sql });
    document.getElementById('resultPre').textContent = JSON.stringify(res, null, 2);
  });
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  menu.style.display = 'block';
}

function hideContextMenu(){
  const menu = document.getElementById('ctxMenu');
  menu.style.display = 'none';
}

window.addEventListener('click', hideContextMenu);

async function loadTree() {
  const container = document.getElementById('treeContainer');
  container.textContent = 'Loading server...';
  try {
    const res = await fetch('/api/server_databases');
    const data = await res.json();
    if (data.status !== 'ok') {
      container.textContent = 'Error: ' + (data.error || JSON.stringify(data));
      return;
    }
    container.textContent = '';
    // show connected credentials in status bar
    const statusDbEl = document.getElementById('statusDb');
    if (statusDbEl) {
      const host = getFieldValue('host') || 'server';
      const db = getFieldValue('dbname') || '';
      const user = getFieldValue('user') || '';
      statusDbEl.textContent = user ? `${user}@${host}${db ? '/'+db : ''}` : `${host}${db ? '/'+db : ''}`;
    }

    const serverNode = { name: (getFieldValue('host') || 'server'), type: 'server', children: [], _path: 'server' };
    data.databases.forEach(db => {
      serverNode.children.push({ name: db, type: 'database', children: null, _loaded: false, _path: 'server/' + db });
    });
    container.appendChild(makeNode(serverNode));
    // if user provided a specific dbname in the connect form, auto-expand that database's entire subtree
    const targetDb = getFieldValue('dbname') || '';
    if (targetDb) {
      setTimeout(async () => {
        const serverEl = container.querySelector('[data-path="server"]');
        if (!serverEl) return;
        const dbEl = serverEl.querySelector('[data-path="server/' + targetDb + '"]');
        if (dbEl) {
          const label = dbEl.querySelector('.label-row');
          if (label && !dbEl.classList.contains('expanded')) {
            label.click();
            await waitForLoaded(dbEl);
          }
          await expandNodeRecursively(dbEl);
        } else {
          // fallback: expand all if specific db not found
          expandAll().catch(err => console.warn('expandAll failed', err));
        }
      }, 250);
    } else {
      // Auto-expand small servers fully, otherwise expand only a few DBs to avoid heavy load
      const AUTO_EXPAND_LIMIT = 6;
      if (data.databases.length <= AUTO_EXPAND_LIMIT) {
        setTimeout(() => { expandAll().catch(err => console.warn('expandAll failed', err)); }, 200);
      } else {
        setTimeout(async () => {
          try {
            const container = document.getElementById('treeContainer');
            if (!container) return;
            const serverEl = container.querySelector('[data-path="server"]');
            if (!serverEl) return;
            const dbNodes = serverEl.querySelectorAll(':scope > .children > .tree-node');
            for (let i = 0; i < Math.min(3, dbNodes.length); i++) {
              const label = dbNodes[i].querySelector('.label-row');
              if (label && !dbNodes[i].classList.contains('expanded')) {
                label.click();
                await waitForLoaded(dbNodes[i]);
              }
            }
          } catch (e) { console.warn('limited expand failed', e); }
        }, 200);
      }
    }
  } catch (e) {
    container.textContent = 'Error: ' + e;
  }
}

// Recursively expand all lazy children under server
async function expandAll() {
  const container = document.getElementById('treeContainer');
  const serverEl = container.querySelector('[data-path="server"]');
  if (!serverEl) return;
  // expand each direct child (databases)
  const dbNodes = serverEl.querySelectorAll(':scope > .children > .tree-node');
  for (const dbNode of dbNodes) {
    const label = dbNode.querySelector('.label-row');
    if (!dbNode.classList.contains('expanded')) {
      label.click();
      await waitForLoaded(dbNode);
    }
    await expandNodeRecursively(dbNode);
  }
}

function waitForLoaded(el, timeout = 5000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      if (el._loaded) return resolve(true);
      if (Date.now() - start > timeout) return resolve(false);
      setTimeout(check, 120);
    };
    check();
  });
}

async function expandNodeRecursively(nodeEl) {
  // find direct children tree-node elements
  const children = nodeEl.querySelectorAll(':scope > .children > .tree-node');
  for (const ch of children) {
    const chType = ch.dataset.type || '';
    // if this child has a children wrapper (folder or lazy), expand it
    const childrenWrap = ch.querySelector('.children');
    const label = ch.querySelector('.label-row');
    if (childrenWrap) {
      // do not recursively auto-expand tables; show them but keep their children collapsed
      if (chType === 'table') {
        // ensure table node is present but not expanded
        ch.classList.remove('expanded');
        continue;
      }
      if (!ch.classList.contains('expanded')) {
        label.click();
        await waitForLoaded(ch);
      }
      // recurse into non-table nodes
      await expandNodeRecursively(ch);
    }
  }
}

async function loadDatabaseChildren(nodeEl, dbName, placeholder) {
  // fetch /api/db_tree?dbname=...
  // show loading in the placeholder but append children into the .children wrapper
  try {
    if (placeholder) placeholder.textContent = 'Loading ' + dbName + '...';
  } catch (e) { /* ignore */ }
  try {
    const res = await fetch('/api/db_tree?dbname=' + encodeURIComponent(dbName));
    const text = await res.text();
    console.debug('[api] /api/db_tree response text:', text.slice(0, 200));
    let data;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!data) {
      console.error('Invalid JSON from /api/db_tree', text);
      if (placeholder) placeholder.textContent = 'Error: invalid response';
      return;
    }
    if (data.status !== 'ok') {
      console.error('/api/db_tree error', data);
      if (placeholder) placeholder.textContent = 'Error: ' + (data.error || JSON.stringify(data));
      return;
    }
    // replace placeholder with real children into the direct .children wrapper
    const childrenWrap = nodeEl.querySelector(':scope > .children') || (placeholder && placeholder.parentElement);
    if (!childrenWrap) {
      console.warn('No .children wrapper found for node', nodeEl);
      if (placeholder) placeholder.textContent = 'Error: internal DOM structure';
      return;
    }
    childrenWrap.textContent = '';
    if (!data.tree || !Array.isArray(data.tree.children)) {
      console.warn('No tree children in response', data);
      if (placeholder) placeholder.textContent = 'No objects found';
      nodeEl._loaded = true;
      return;
    }
    data.tree.children.forEach(ch => {
      // set child paths so expansion state can be preserved
      ch._path = (nodeEl.dataset.path ? nodeEl.dataset.path + '/' : '') + ch.name;
      childrenWrap.appendChild(makeNode(ch));
    });
    console.debug('[tree] appended children for', dbName, 'count=', data.tree.children.length);
    // mark as loaded
    nodeEl._loaded = true;
  } catch (e) {
    console.error('loadDatabaseChildren failed', e);
    if (placeholder) placeholder.textContent = 'Error: ' + e;
  }
}


async function loadTableChildren(nodeEl, dbName, schema, table, placeholder) {
  if (placeholder) placeholder.textContent = 'Loading table info...';
  try {
    const res = await fetch('/api/table_children?dbname=' + encodeURIComponent(dbName) + '&schema=' + encodeURIComponent(schema) + '&table=' + encodeURIComponent(table));
    const data = await res.json();
    if (data.status !== 'ok') {
      if (placeholder) placeholder.textContent = 'Error: ' + (data.error || JSON.stringify(data));
      return;
    }
    // append children into the node's .children wrapper (not into the placeholder div)
    const childrenWrap = nodeEl.querySelector('.children') || (placeholder && placeholder.parentElement);
    if (!childrenWrap) return;
    childrenWrap.textContent = '';
    const colsNode = document.createElement('div');
    colsNode.appendChild(makeNode({name: 'Columns', type: 'folder', children: data.columns.map(c => ({name: c.name + ' : ' + c.type, type: 'column', info: c}))}));
    childrenWrap.appendChild(colsNode);

    const idxNode = document.createElement('div');
    idxNode.appendChild(makeNode({name: 'Indexes', type: 'folder', children: data.indexes.map(i => ({name: i.name, type: 'index', info: i}))}));
    childrenWrap.appendChild(idxNode);

    const consNode = document.createElement('div');
    consNode.appendChild(makeNode({name: 'Constraints', type: 'folder', children: data.constraints.map(c => ({name: c.name, type: 'constraint', info: c}))}));
    childrenWrap.appendChild(consNode);

    const sampleNode = document.createElement('div');
    sampleNode.appendChild(makeNode({name: 'Sample Rows', type: 'rows', info: {dbname: dbName, schema, table}}));
    childrenWrap.appendChild(sampleNode);

    nodeEl._loaded = true;
  } catch (e) {
    if (placeholder) placeholder.textContent = 'Error: ' + e;
  }
}

async function loadRows(info) {
  const pre = document.getElementById('resultPre');
  setResultTab('output');
  pre.textContent = 'Loading rows...';
  try {
    const res = await fetch('/api/table_rows?dbname=' + encodeURIComponent(info.dbname) + '&schema=' + encodeURIComponent(info.schema) + '&table=' + encodeURIComponent(info.table) + '&limit=100');
    const data = await res.json();
    if (data.status !== 'ok') {
      pre.textContent = 'Error: ' + (data.error || JSON.stringify(data));
      return;
    }
    pre.textContent = JSON.stringify(data.rows, null, 2);
  } catch (e) {
    pre.textContent = 'Error: ' + e;
  }
}

document.querySelectorAll('[data-result-tab]').forEach((tab) => {
  tab.addEventListener('click', () => setResultTab(tab.dataset.resultTab));
});

window.addEventListener('pg-editor-ready', () => bootstrapWorkspaceTabs());
if (window.editor) bootstrapWorkspaceTabs();

const openCopilotBtn = document.getElementById('openCopilotBtn');
if (openCopilotBtn) {
  openCopilotBtn.addEventListener('click', () => {
    activateWorkspaceDocument(activeWorkspaceDocId);
    focusCopilotPanel();
  });
}

const queryTab = document.getElementById('queryTab');
if (queryTab) queryTab.addEventListener('click', () => activateWorkspaceDocument('query.sql'));

const refreshExplorerBtn = document.getElementById('refreshExplorerBtn');
if (refreshExplorerBtn) refreshExplorerBtn.addEventListener('click', () => loadTree());

const activityExplorerBtn = document.getElementById('activityExplorerBtn');
const activityDbConnBtn = document.getElementById('activityDbConnBtn');

function showExplorerPanel(view) {
  const connectForm = document.getElementById('connectForm');
  const treeHeader = document.getElementById('treeHeader');
  const treePanel = document.getElementById('tree-panel');
  if (view === 'conn') {
    if (connectForm) connectForm.hidden = false;
    if (treeHeader) treeHeader.hidden = true;
    if (treePanel) treePanel.hidden = true;
    if (activityDbConnBtn) activityDbConnBtn.classList.add('active');
    if (activityExplorerBtn) activityExplorerBtn.classList.remove('active');
  } else {
    if (connectForm) connectForm.hidden = true;
    if (treeHeader) treeHeader.hidden = false;
    if (treePanel) treePanel.hidden = false;
    if (activityDbConnBtn) activityDbConnBtn.classList.remove('active');
    if (activityExplorerBtn) activityExplorerBtn.classList.add('active');
  }
}

if (activityExplorerBtn) activityExplorerBtn.addEventListener('click', () => {
  showExplorerPanel('tree');
});

if (activityDbConnBtn) activityDbConnBtn.addEventListener('click', () => {
  showExplorerPanel('conn');
  const first = document.querySelector('#connectForm [name=host]');
  if (first) first.focus();
});

const activityAccountBtn = document.getElementById('activityAccountBtn');
if (activityAccountBtn) activityAccountBtn.addEventListener('click', () => setWorkspacePage('profile'));

const assistantOpenProfileBtn = document.getElementById('assistantOpenProfileBtn');
if (assistantOpenProfileBtn) assistantOpenProfileBtn.addEventListener('click', () => setWorkspacePage('profile'));

const profileTab = document.getElementById('profileTab');
if (profileTab) profileTab.addEventListener('click', () => setWorkspacePage('profile'));

const workspaceDocActionBtn = document.getElementById('workspaceDocActionBtn');
if (workspaceDocActionBtn) workspaceDocActionBtn.addEventListener('click', () => applyCopilotSqlToEditor());

function focusCopilotPanel() {
  const panel = document.getElementById('assistantPanel');
  const promptEl = document.getElementById('copilotPrompt');
  if (panel) {
    panel.classList.remove('attention');
    void panel.offsetWidth;
    panel.classList.add('attention');
    window.setTimeout(() => panel.classList.remove('attention'), 1200);
  }
  if (promptEl) promptEl.focus();
}

const copilotSendBtn = document.getElementById('copilotSendBtn');
if (copilotSendBtn) copilotSendBtn.addEventListener('click', () => runCopilot());

const profileLoginBtn = document.getElementById('profileLoginBtn');
if (profileLoginBtn) profileLoginBtn.addEventListener('click', () => startCopilotLogin());

const profileOpenDeviceBtn = document.getElementById('profileOpenDeviceBtn');
if (profileOpenDeviceBtn) {
  profileOpenDeviceBtn.addEventListener('click', () => {
    if (!copilotDeviceUrl) return;
    window.open(copilotDeviceUrl, '_blank', 'noopener');
  });
}

const profileCheckLoginBtn = document.getElementById('profileCheckLoginBtn');
if (profileCheckLoginBtn) profileCheckLoginBtn.addEventListener('click', () => refreshCopilotLoginStatus());

const profileCancelLoginBtn = document.getElementById('profileCancelLoginBtn');
if (profileCancelLoginBtn) profileCancelLoginBtn.addEventListener('click', () => cancelCopilotLogin());

const copilotPrompt = document.getElementById('copilotPrompt');
if (copilotPrompt) {
  syncCopilotPromptHeight();
  copilotPrompt.addEventListener('input', () => syncCopilotPromptHeight());
  copilotPrompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      runCopilot();
    }
  });
}

refreshCopilotStatus();

// Tree loading is handled by the connect handler; no duplicate listener needed.

// Do not auto-load tree on page load unless server reports connected.
async function checkAutoStatusAndLoad() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (data && data.connected) {
      // populate connect form with discovered values
      const form = document.getElementById('connectForm');
      if (data.host) form.querySelector('[name=host]').value = data.host;
        if (data.port) form.querySelector('[name=port]').value = data.port;
        if (data.dbname) form.querySelector('[name=dbname]').value = data.dbname;
        if (data.user) form.querySelector('[name=user]').value = data.user;
        // load tree automatically
        setTimeout(loadTree, 200);
      const status = document.getElementById('connectStatus');
      status.textContent = `Connected to ${data.host || 'server'} / ${data.dbname || ''}`;
    }
  } catch (e) {
    // ignore
  }
}

window.addEventListener('load', async () => {
  setWorkspacePage('sql');
  bootstrapWorkspaceTabs();
  // ensure explorer shows the Database Explorer view by default
  try { showExplorerPanel('tree'); } catch (e) { /* ignore if not ready */ }
  // Try local saved credentials first, then fallback to server status auto-connect
  const ok = await tryLocalCredConnect();
  if (!ok) await checkAutoStatusAndLoad();
});
