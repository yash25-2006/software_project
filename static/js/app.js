/**
 * pgAdmin Lite – Main application bootstrap.
 *
 * Wires all modules together after the DOM is ready.
 * Load order: api.js → notifications.js → panels.js → grid.js →
 *             history.js → tree.js → editor.js → copilot.js → palette.js → app.js
 */

'use strict';

/* ── Clock ───────────────────────────────────────────── */
function startClock() {
  const el = document.getElementById('statusTime');
  if (!el) return;
  const tick = () => { el.textContent = new Date().toTimeString().slice(0, 8); };
  tick();
  setInterval(tick, 1000);
}

/* ── Connection form ─────────────────────────────────── */
function initConnectionForm() {
  const connectBtn = document.getElementById('connectBtn');
  const clearBtn   = document.getElementById('clearSavedBtn');
  const statusEl   = document.getElementById('connectStatus');

  if (connectBtn) {
    connectBtn.addEventListener('click', async () => {
      const host     = PG.getFieldValue('host') || 'localhost';
      const port     = PG.getFieldValue('port') || '5432';
      const dbname   = PG.getFieldValue('dbname');
      const user     = PG.getFieldValue('user');
      const password = PG.getFieldValue('password');
      const remember = document.getElementById('rememberCred')?.checked;

      if (!dbname) { Notify.warn('Enter a database name'); return; }

      connectBtn.disabled = true;
      connectBtn.innerHTML = '<i class="bi bi-hourglass-split spin"></i> Connecting…';
      if (statusEl) { statusEl.textContent = 'Connecting…'; statusEl.className = ''; }

      try {
        const data = await PG.apiPost('/api/connect', { host, port: parseInt(port), dbname, user, password });
        if (data.status === 'ok') {
          PG.AppState.connected = true;
          PG.AppState.dbname    = dbname;
          PG.AppState.host      = host;
          PG.AppState.port      = parseInt(port);
          PG.AppState.user      = user;

          if (statusEl) { statusEl.textContent = `Connected to ${dbname}`; statusEl.className = 'ok'; }
          Notify.success(`Connected to ${dbname}@${host}`);

          // Update status bar
          const statusDb = document.getElementById('statusDb');
          if (statusDb) statusDb.textContent = 'Connected';
          const statusDot = document.getElementById('statusDot');
          if (statusDot) statusDot.className = 'status-dot status-dot--ok';
          SqlEditor.setStatus('ok');

          // Update explorer badge
          const badge = document.getElementById('connectStatusBadge');
          if (badge) badge.textContent = `${dbname}@${host}`;

          // Save connection if checkbox is checked
          if (remember) {
            const result = await Connections.save({
              label:    `${host}/${dbname}`,
              host, port: parseInt(port),
              database: dbname, username: user, password,
            });
            if (result.ok) {
              Notify.success('Connection saved');
            } else {
              Notify.warn(`Could not save connection: ${result.error}`);
            }
          }

          // Load tree then switch to explorer
          await ObjectTree.load();
          Panels.switchSidebarPanel('explorer');
          PG.EventBus.emit('db:connected', { dbname, host, port });
        } else {
          if (statusEl) { statusEl.textContent = data.error || 'Connection failed'; statusEl.className = 'err'; }
          Notify.error(data.error || 'Connection failed');
        }
      } catch (e) {
        if (statusEl) { statusEl.textContent = String(e); statusEl.className = 'err'; }
        Notify.error(String(e));
      } finally {
        connectBtn.disabled = false;
        connectBtn.innerHTML = '<i class="bi bi-plug-fill"></i> Connect';
      }
    });
  }

  // Clear button: remove selected saved connection (or all if none selected)
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      const sel = document.getElementById('savedConnsSelect');
      const id  = sel?.value;
      if (id) {
        await Connections.remove(id);
        sel.value = '';
      }
      ['host', 'port', 'dbname', 'user', 'password'].forEach(n =>
        PG.setFieldValue(n, n === 'host' ? 'localhost' : n === 'port' ? '5432' : '')
      );
      const rememberEl = document.getElementById('rememberCred');
      if (rememberEl) rememberEl.checked = false;
      Notify.info('Saved connection removed');
    });
  }

  // Allow Enter in the form
  const form = document.getElementById('connectForm');
  if (form) {
    form.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); connectBtn?.click(); }
    });
  }
}

/* ── Check existing connection on load ───────────────── */
async function checkExistingConnection() {
  try {
    const data = await PG.apiGet('/api/status');
    if (data.status === 'ok' && data.connected) {
      PG.AppState.connected = true;
      PG.AppState.dbname    = data.dbname || '';
      PG.AppState.host      = data.host   || '';
      PG.AppState.port      = data.port   || 5432;

      const statusDb = document.getElementById('statusDb');
      if (statusDb) statusDb.textContent = 'Connected';
      const statusDot = document.getElementById('statusDot');
      if (statusDot) statusDot.className = 'status-dot status-dot--ok';

      const statusEl = document.getElementById('connectStatus');
      if (statusEl) { statusEl.textContent = `Connected to ${data.dbname}`; statusEl.className = 'ok'; }

      // Pre-fill form fields
      if (data.host)   PG.setFieldValue('host', data.host);
      if (data.port)   PG.setFieldValue('port', String(data.port));
      if (data.dbname) PG.setFieldValue('dbname', data.dbname);
      if (data.user)   PG.setFieldValue('user', data.user);
    }
  } catch (_) { /* not connected yet */ }
  await ObjectTree.load();
}

/* ── Search sidebar ──────────────────────────────────── */
function initSearchPanel() {
  const input    = document.getElementById('globalSearchInput');
  const results  = document.getElementById('globalSearchResults');
  if (!input || !results) return;

  let debounce;
  input.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => _runSearch(input.value.trim(), results), 250);
  });
}

async function _runSearch(q, container) {
  if (!q) { container.innerHTML = ''; return; }
  container.innerHTML = '<div class="tree-loading-line">Searching…</div>';
  try {
    const data = await PG.apiGet('/api/search', { q });
    if (data.status !== 'ok' || !data.results?.length) {
      container.innerHTML = '<div class="history-empty">No results</div>';
      return;
    }
    container.innerHTML = '';
    data.results.forEach(r => {
      const el = document.createElement('div');
      el.className = 'search-result-item';
      el.innerHTML = `<i class="bi ${_searchIcon(r.type)}"></i><span class="search-result-name">${r.schema ? r.schema + '.' : ''}${r.name}</span><span class="search-result-type">${r.type}</span>`;
      el.addEventListener('click', () => {
        if (typeof openWorkspaceDocument === 'function') {
          Notify.info(`Selected ${r.type}: ${r.name}`);
        }
      });
      container.appendChild(el);
    });
  } catch (_) {
    container.innerHTML = '<div class="tree-hint error">Search failed</div>';
  }
}

function _searchIcon(type) {
  const map = { table: 'bi-table', view: 'bi-eye-fill', function: 'bi-braces', procedure: 'bi-gear-fill' };
  return map[type] || 'bi-circle';
}

/* ── Register Command Palette commands ───────────────── */
function registerCommands() {
  CommandPalette.register({ id: 'run-query',       label: 'Run Query',            icon: 'bi-play-fill',           shortcut: 'F5',           run: () => SqlEditor.executeSql(window.editor?.getValue?.() || '') });
  CommandPalette.register({ id: 'run-selection',    label: 'Run Selection',        icon: 'bi-play-circle',         shortcut: 'F8',           run: () => { const s = _getEditorSelection(); SqlEditor.executeSql(s || window.editor?.getValue?.() || ''); } });
  CommandPalette.register({ id: 'explain-query',    label: 'Explain Query',        icon: 'bi-diagram-3',           shortcut: 'Ctrl+Shift+E', run: () => SqlEditor.explainSql(window.editor?.getValue?.() || '') });
  CommandPalette.register({ id: 'explain-analyze',  label: 'Explain Analyze',      icon: 'bi-diagram-3-fill',                               run: () => SqlEditor.explainSql(window.editor?.getValue?.() || '', true) });
  CommandPalette.register({ id: 'format-sql',       label: 'Format SQL',           icon: 'bi-text-left',           shortcut: 'Ctrl+Shift+F', run: () => SqlEditor.formatSql() });
  CommandPalette.register({ id: 'new-tab',          label: 'New SQL Tab',          icon: 'bi-plus-lg',             run: () => openWorkspaceDocument({ id: `q-${Date.now()}.sql`, title: `query-${Date.now()}.sql`, content: '-- New query\n\n', language: 'sql', readOnly: false, closable: true }) });
  CommandPalette.register({ id: 'connect-db',       label: 'Connect to Database',  icon: 'bi-plug-fill',           run: () => { document.getElementById('activityBtn-explorer')?.click(); document.getElementById('connectBtn')?.scrollIntoView(); } });
  CommandPalette.register({ id: 'refresh-tree',     label: 'Refresh Explorer',     icon: 'bi-arrow-clockwise',     run: () => ObjectTree.load() });
  CommandPalette.register({ id: 'open-history',     label: 'Open Query Logs',      icon: 'bi-clock-history',       run: () => Panels.switchSidebarPanel('history') });
  CommandPalette.register({ id: 'open-admin',       label: 'Open Server Dashboard',icon: 'bi-bar-chart-fill',      run: () => Panels.switchSidebarPanel('admin') });
  CommandPalette.register({ id: 'open-profile',     label: 'GitHub Copilot Profile',icon:'bi-person-circle',       run: () => typeof setWorkspacePage === 'function' && setWorkspacePage('profile') });
  CommandPalette.register({ id: 'export-csv',       label: 'Export Results as CSV',icon: 'bi-filetype-csv',        run: () => DataGrid._exportCsv?.() });
  CommandPalette.register({ id: 'clear-history',    label: 'Clear Query Logs',     icon: 'bi-trash',               run: async () => { await PG.apiDelete('/api/history'); QueryHistory.renderPanel('historyList'); Notify.success('Logs cleared'); } });

  // Dynamic provider: tables / functions
  CommandPalette.registerProvider(async () => {
    if (!PG.AppState.connected) return [];
    try {
      const data = await PG.apiGet('/api/tables');
      if (data.status !== 'ok') return [];
      return (data.tables || []).map(t => ({
        type: 'table',
        id: `table:${t.schema}.${t.table}`,
        label: `${t.schema}.${t.table}`,
        description: 'Table',
        icon: 'bi-table',
        run: () => SqlEditor.executeSql(`SELECT * FROM "${t.schema}"."${t.table}" LIMIT 100`),
      }));
    } catch (_) { return []; }
  });
}

function _getEditorSelection() {
  if (!window.editor) return '';
  const sel = window.editor.getSelection?.();
  if (!sel || sel.isEmpty()) return '';
  return window.editor.getModel?.()?.getValueInRange(sel) || '';
}

/* ── Tables quick button ─────────────────────────────── */
function initTablesBtn() {
  const btn = document.getElementById('tablesBtn');
  if (btn) btn.addEventListener('click', async () => {
    const data = await PG.apiGet('/api/tables');
    if (data.status === 'ok') {
      const sql = (data.tables || []).map(t => `-- ${t.schema}.${t.table}`).join('\n');
      Notify.info(`${(data.tables || []).length} tables found. See query history.`);
    }
  });
}

/* ── Active queries refresh button ──────────────────── */
function initAdminPanel() {
  const refreshActiveBtn = document.getElementById('refreshActiveQueriesBtn');
  if (refreshActiveBtn) {
    refreshActiveBtn.addEventListener('click', async () => {
      const container = document.getElementById('activeQueriesBody');
      if (!container) return;
      container.innerHTML = '<div class="tree-loading-line">Loading…</div>';
      const data = await PG.apiGet('/api/active_queries');
      if (data.status !== 'ok') { container.innerHTML = `<div class="tree-hint error">${data.error || 'Error'}</div>`; return; }
      const queries = data.queries || [];
      if (!queries.length) { container.innerHTML = '<div class="history-empty">No active queries</div>'; return; }
      container.innerHTML = '';
      queries.forEach(q => {
        const el = document.createElement('div');
        el.className = 'active-query-item';
        el.innerHTML = `
          <div class="aq-meta"><span class="aq-pid">PID ${q.pid}</span><span class="aq-user">${q.usename || ''}</span><span class="aq-state aq-state--${q.state || 'idle'}">${q.state || ''}</span></div>
          <pre class="aq-sql">${String(q.query || '').slice(0, 200)}</pre>
        `;
        container.appendChild(el);
      });
    });
  }
}

/* ── Init on DOM ready ───────────────────────────────── */
document.addEventListener('DOMContentLoaded', async () => {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
  startClock();
  Panels.initActivityBar();
  Panels.initSidebarResize();
  Panels.initExplorerCloseReopen();
  Panels.initBottomPanelResize();
  Panels.initAssistantResize();
  Panels.initResultTabs();
  Panels.initTabs();
  ObjectTree.init('treeContainer');
  SqlEditor.init();
  CopilotPanel.init();
  if (typeof Settings    !== 'undefined') Settings.init();

  // Load saved connection profiles from Google Sheets (or localStorage fallback)
  if (typeof Connections !== 'undefined') await Connections.init();

  initConnectionForm();
  initSearchPanel();
  initTablesBtn();
  initAdminPanel();
  
  // Surgically added Histogram Init!
  initHistogramPanel();
  
  registerCommands();

  // Check if already connected from server, and force a seamless auto-connect if not!
  checkExistingConnection().then(() => {
    if (!PG.AppState.connected) {
      const connectBtn = document.getElementById('connectBtn');
      if (connectBtn) {
        console.log("Initiating Zero-Click Startup...");
        connectBtn.click(); // Automatically clicks connect for the customer
      }
    }
  });
  
  // Register command palette trigger button
  const cpBtn = document.getElementById('commandPaletteBtn');
  if (cpBtn) cpBtn.addEventListener('click', () => CommandPalette.open());

  // Profile tab click
  const profileTab = document.getElementById('profileTab');
  if (profileTab) profileTab.addEventListener('click', () => Panels.setWorkspacePage('profile'));
});

// Listen for Monaco ready event to finalize setup
window.addEventListener('pg-editor-ready', () => {
  Panels.initTabs(); // re-render after editor is ready
  CopilotPanel.refreshStatus();
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
});

/* ── THE NUCLEAR OVERRIDE: Histogram Panel ──────────── */
// Listen to ALL sidebar buttons to handle proper hiding and cache clearing
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.activity-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const histPanel = document.getElementById('sidebarPanel-histogram');
      const histBody = document.getElementById('histogramBody');
      
      if (btn.id === 'activityBtn-histogram') {
        // If they click Histogram, open it and fetch data
        forceOpenHistogram();
      } else {
        // If they click ANY OTHER TAB (like Object Explorer):
        // 1. Hide the histogram panel so they don't stack
        if (histPanel) histPanel.hidden = true;
        // 2. Clear the cache immediately
        if (histBody) histBody.innerHTML = '<div class="tree-hint">Click the Histogram icon to load data...</div>';
      }
    });
  });
});

async function forceOpenHistogram() {
  // 1. FORCE THE UI
  document.querySelectorAll('.sidebar-panel').forEach(p => p.hidden = true);
  document.querySelectorAll('.activity-btn').forEach(btn => btn.classList.remove('active'));
  
  const histBtn = document.getElementById('activityBtn-histogram');
  if (histBtn) histBtn.classList.add('active');
  
  const histPanel = document.getElementById('sidebarPanel-histogram');
  if (histPanel) histPanel.hidden = false;

  // 2. FETCH THE DATA
  const container = document.getElementById('histogramBody');
  if (!container) return; 
  
  container.innerHTML = '<div class="tree-loading-line">Fetching table connections...</div>';
  
  try {
    const dbInputField = document.getElementById('dbname');
    const activeDb = (dbInputField && dbInputField.value) ? dbInputField.value : 'postgres';
    
    const data = await PG.apiGet(`/api/histogram?dbname=${encodeURIComponent(activeDb)}`);
    
    if (data.status !== 'ok') { 
      container.innerHTML = `<div class="tree-hint error" style="color: red;">Backend Error: ${data.error}</div>`; 
      return; 
    }
    
    const rows = data.data || [];
    if (!rows.length) { 
      container.innerHTML = '<div class="history-empty">No table connections (Foreign Keys) found.</div>'; 
      return; 
    }
    
    // 3. DRAW THE BRACKETS
    container.innerHTML = '';
    rows.forEach(row => {
      let connList = [];
      if (Array.isArray(row.connections)) {
        connList = row.connections;
      } else if (typeof row.connections === 'string') {
        connList = row.connections.replace(/[{}]/g, '').split(',').map(s => s.trim().replace(/"/g, ''));
      }

      const el = document.createElement('div');
      el.style.marginBottom = '10px';
      el.innerHTML = `
        <div style="display: flex; align-items: center; padding: 15px 10px; border-bottom: 1px solid var(--border-color);">
          <div style="display: flex; flex-direction: column; text-align: right; font-weight: 600; color: var(--text-color);">
            ${connList.map(c => `<div style="padding: 2px 0;">${c}</div>`).join('')}
          </div>
          <div style="font-size: 50px; font-weight: 200; margin: 0 15px; color: var(--accent-color); display: flex; align-items: center; line-height: 0.5;">
            }
          </div>
          <div style="color: var(--text-muted); font-size: 14px; font-weight: 600;">
            <i data-lucide="table" style="width: 14px; height: 14px; margin-right: 4px;"></i>
            ${row.file_name}
          </div>
        </div>
      `;
      container.appendChild(el);
    });
    
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
    
  } catch (e) {
    container.innerHTML = `<div class="tree-hint error" style="color: red;">${String(e)}</div>`;
  }
}