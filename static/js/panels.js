/**
 * pgAdmin Lite – Panel / workspace layout management.
 * Handles activity bar, sidebar panels, all resizable panes,
 * workspace document tabs, and profile/sql/admin page switching.
 */
'use strict';

const Panels = (() => {
  /* ── Workspace docs ──────────────────────────────────────── */
  const DEFAULT_SQL = '-- pgAdmin Lite  ·  Press Ctrl+Enter or F5 to execute\n\n';
  const workspaceDocs = new Map([
    ['query.sql', {
      id: 'query.sql', title: 'query.sql', content: DEFAULT_SQL,
      language: 'sql', readOnly: false, closable: false, insertable: false,
      meta: 'Primary SQL editor', iconClass: 'bi-file-code',
    }],
  ]);
  let activeDocId = 'query.sql';
  let activePage  = 'sql'; // 'sql' | 'profile' | 'admin'
  window.workspaceDocs = workspaceDocs;

  /* ── Sidebar panels ──────────────────────────────────────── */
  const _sidebarPanels = ['connect', 'explorer', 'history', 'search', 'admin', 'settings'];
  let _activeSidebar   = 'explorer';

  /* ── Activity bar init ───────────────────────────────────── */
  function initActivityBar() {
    // Wire sidebar toggle buttons
    _sidebarPanels.forEach(name => {
      const btn = document.getElementById(`activityBtn-${name}`);
      if (!btn) return;
      btn.addEventListener('click', () => switchSidebarPanel(name));
    });

    // Account button → profile page
    const accountBtn = document.getElementById('activityAccountBtn');
    if (accountBtn) {
      accountBtn.addEventListener('click', () => {
        // Deactivate all sidebar buttons
        _sidebarPanels.forEach(n => document.getElementById(`activityBtn-${n}`)?.classList.remove('active'));
        accountBtn.classList.add('active');
        setWorkspacePage('profile');
      });
    }

    // Title bar copilot toggle button
    const titlebarBtn = document.getElementById('titlebarCopilotBtn');
    if (titlebarBtn) titlebarBtn.addEventListener('click', toggleAssistantPanel);

    // Close button inside assistant panel
    const closeBtn = document.getElementById('openCopilotBtn');
    if (closeBtn) closeBtn.addEventListener('click', toggleAssistantPanel);

    // Ctrl+` shortcut to toggle copilot
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault();
        toggleAssistantPanel();
      }
    });

    // Assistant login hint → profile
    const assistantLoginBtn = document.getElementById('assistantOpenProfileBtn');
    if (assistantLoginBtn) assistantLoginBtn.addEventListener('click', () => setWorkspacePage('profile'));
  }

  /* ── Switch sidebar panel ────────────────────────────────── */
  function switchSidebarPanel(name) {
    _activeSidebar = name;

    // If sidebar is closed, reopen it when switching panels
    const sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.classList.contains('sidebar--closed')) {
      const reopenTab = document.getElementById('reopenExplorerTab');
      sidebar.classList.remove('sidebar--closed');
      const handle = document.getElementById('resizeHandle');
      if (handle) handle.classList.remove('handle--hidden');
      if (reopenTab) reopenTab.hidden = true;
      let w;
      try { w = localStorage.getItem('explorerWidth'); } catch (_) {}
      if (w) {
        sidebar.style.width = w;
        document.documentElement.style.setProperty('--sidebar-w', w);
      }
      setTimeout(() => window.editor?.layout?.(), 50);
      try { localStorage.setItem('explorerClosed', '0'); } catch (_) {}
    }

    // If we're on profile page and switching to a sidebar panel, switch workspace back
    if (activePage === 'profile') {
      setWorkspacePage('sql');
    }

    _sidebarPanels.forEach(n => {
      const btn   = document.getElementById(`activityBtn-${n}`);
      const panel = document.getElementById(`sidebarPanel-${n}`);
      const active = n === name;
      if (btn)   btn.classList.toggle('active', active);
      if (panel) panel.hidden = !active;
    });

    // Also deactivate account button when a panel is selected
    document.getElementById('activityAccountBtn')?.classList.remove('active');

    if (name === 'history') QueryHistory.renderPanel('historyList');
    if (name === 'admin')   _loadAdminStats();
    if (name === 'settings' && window.lucide) window.lucide.createIcons();
  }

  /* ── Toggle Copilot assistant panel ─────────────────────── */
  function toggleAssistantPanel() {
    const panel  = document.getElementById('assistantPanel');
    const handle = document.getElementById('assistantResizeHandle');
    const btn    = document.getElementById('titlebarCopilotBtn');
    if (!panel) return;

    const isHidden = panel.classList.toggle('hidden');
    if (handle) handle.classList.toggle('hidden', isHidden);
    if (btn) btn.classList.toggle('active', !isHidden);

    // Force Monaco relayout
    setTimeout(() => window.editor?.layout?.(), 50);

    // Persist preference
    try { localStorage.setItem('copilotPanelHidden', isHidden ? '1' : '0'); } catch (_) {}
  }

  /* ── Restore copilot panel visibility from storage ───────── */
  function restoreCopilotPanelState() {
    try {
      const hidden = localStorage.getItem('copilotPanelHidden') === '1';
      const panel  = document.getElementById('assistantPanel');
      const handle = document.getElementById('assistantResizeHandle');
      const btn    = document.getElementById('titlebarCopilotBtn');
      if (hidden && panel) {
        panel.classList.add('hidden');
        if (handle) handle.classList.add('hidden');
        if (btn) btn.classList.remove('active');
      } else {
        if (btn) btn.classList.add('active');
      }
    } catch (_) {}
  }

  /* ── Admin stats loader ──────────────────────────────────── */
  async function _loadAdminStats() {
    const el = document.getElementById('adminStatsBody');
    if (!el) return;
    el.innerHTML = '<div class="tree-loading-line"><i class="bi bi-hourglass-split spin"></i> Loading…</div>';
    try {
      const data = await PG.apiGet('/api/server_stats');
      if (data.status !== 'ok') { el.innerHTML = `<div class="tree-hint error">${data.error || 'Error'}</div>`; return; }
      const s = data.stats || {};
      el.innerHTML = `
        <table class="admin-stats-table">
          <tr><td>Database</td><td>${s.current_db || '—'}</td></tr>
          <tr><td>Size</td><td>${s.db_size || '—'}</td></tr>
          <tr><td>Connections</td><td>${s.total_connections ?? '—'}</td></tr>
          <tr><td>Active Queries</td><td>${s.active_queries ?? '—'}</td></tr>
          <tr><td>Tables</td><td>${s.total_tables ?? '—'}</td></tr>
          <tr><td>Indexes</td><td>${s.total_indexes ?? '—'}</td></tr>
          <tr><td>PG Version</td><td><small>${(s.pg_version || '').split(' ').slice(0,3).join(' ')}</small></td></tr>
          <tr><td>Up since</td><td><small>${(s.uptime_since || '').split('.')[0]}</small></td></tr>
        </table>
      `;
      // Also load table sizes
      _loadTableSizes();
    } catch (e) {
      el.innerHTML = `<div class="tree-hint error">${String(e)}</div>`;
    }
  }

  async function _loadTableSizes() {
    const el = document.getElementById('tableSizesBody');
    if (!el) return;
    el.innerHTML = '<div class="tree-loading-line"><i class="bi bi-hourglass-split spin"></i> Loading…</div>';
    try {
      const data = await PG.apiGet('/api/table_sizes');
      if (data.status !== 'ok') { el.innerHTML = `<div class="tree-hint error">${data.error || 'Error'}</div>`; return; }
      const rows = data.sizes || [];
      if (!rows.length) { el.innerHTML = '<div class="tree-hint">No tables found.</div>'; return; }
      el.innerHTML = `
        <table class="admin-stats-table">
          <thead><tr><th>Table</th><th>Size</th><th>Rows</th></tr></thead>
          <tbody>${rows.slice(0,15).map(r => `<tr><td>${r.table_name || r.table || ''}</td><td>${r.table_size || r.size || ''}</td><td>${r.row_count ?? r.rows ?? ''}</td></tr>`).join('')}</tbody>
        </table>
      `;
    } catch (e) {
      el.innerHTML = `<div class="tree-hint error">${String(e)}</div>`;
    }
  }

  /* ── Sidebar resize ──────────────────────────────────────── */
  function initSidebarResize() {
    const handle   = document.getElementById('resizeHandle');
    const sidebar  = document.getElementById('sidebar');
    const activity = document.getElementById('activityBar');
    if (!handle || !sidebar) return;

    let dragging = false;
    handle.addEventListener('mousedown', e => { dragging = true; handle.classList.add('dragging'); e.preventDefault(); });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      const actW = activity?.getBoundingClientRect().width || 48;
      const w    = Math.max(200, Math.min(520, e.clientX - actW));
      sidebar.style.width = `${w}px`;
      document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
    });
    document.addEventListener('mouseup', () => {
      if (dragging) {
        dragging = false;
        handle.classList.remove('dragging');
        // Persist the resized width so reopen restores it
        try { localStorage.setItem('explorerWidth', sidebar.style.width); } catch (_) {}
      }
    });
  }

  /* ── Explorer close / reopen ─────────────────────────────── */
  function initExplorerCloseReopen() {
    const closeBtn   = document.getElementById('closeExplorerBtn');
    const reopenTab  = document.getElementById('reopenExplorerTab');
    const sidebar    = document.getElementById('sidebar');
    const handle     = document.getElementById('resizeHandle');
    if (!closeBtn || !reopenTab || !sidebar) return;

    function closeSidebar() {
      // Remember current width before closing
      const w = sidebar.getBoundingClientRect().width;
      if (w > 0) {
        try { localStorage.setItem('explorerWidth', `${w}px`); } catch (_) {}
      }
      sidebar.classList.add('sidebar--closed');
      if (handle) handle.classList.add('handle--hidden');
      reopenTab.hidden = false;
      // Trigger Monaco relayout
      setTimeout(() => window.editor?.layout?.(), 50);
      try { localStorage.setItem('explorerClosed', '1'); } catch (_) {}
    }

    function openSidebar() {
      // Restore previous width
      let w;
      try { w = localStorage.getItem('explorerWidth'); } catch (_) {}
      sidebar.classList.remove('sidebar--closed');
      if (w) {
        sidebar.style.width = w;
        document.documentElement.style.setProperty('--sidebar-w', w);
      }
      if (handle) handle.classList.remove('handle--hidden');
      reopenTab.hidden = true;
      // Trigger Monaco relayout
      setTimeout(() => window.editor?.layout?.(), 50);
      try { localStorage.setItem('explorerClosed', '0'); } catch (_) {}
    }

    closeBtn.addEventListener('click', closeSidebar);
    reopenTab.addEventListener('click', openSidebar);

    // Restore state on page load
    try {
      if (localStorage.getItem('explorerClosed') === '1') {
        closeSidebar();
      }
    } catch (_) {}

    // Lucide icon in the reopen tab
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons({ nodes: [reopenTab] });
    }
  }

  /* ── Bottom result panel resize ─────────────────────────── */
  function initBottomPanelResize() {
    const handle = document.getElementById('bottomResizeHandle');
    const panel  = document.getElementById('resultPanel');
    const area   = document.getElementById('editorArea');
    if (!handle || !panel) return;

    let dragging = false;
    handle.addEventListener('mousedown', e => { dragging = true; handle.classList.add('dragging'); e.preventDefault(); });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      const sql  = document.getElementById('sqlWorkspace');
      const rect = sql?.getBoundingClientRect();
      if (!rect) return;
      const h = Math.max(80, Math.min(rect.height - 120, rect.bottom - e.clientY));
      panel.style.height = `${h}px`;
      document.documentElement.style.setProperty('--result-h', `${h}px`);
      window.editor?.layout?.();
    });
    document.addEventListener('mouseup', () => { dragging = false; handle.classList.remove('dragging'); });
  }

  /* ── Assistant panel (right) resize ─────────────────────── */
  function initAssistantResize() {
    const handle = document.getElementById('assistantResizeHandle');
    const panel  = document.getElementById('assistantPanel');
    if (!handle || !panel) return;

    let dragging = false;
    handle.addEventListener('mousedown', e => { dragging = true; handle.classList.add('dragging'); e.preventDefault(); });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      const body  = document.getElementById('appBody');
      const rect  = body?.getBoundingClientRect();
      if (!rect) return;
      const w = Math.max(220, Math.min(520, rect.right - e.clientX));
      panel.style.width = `${w}px`;
      document.documentElement.style.setProperty('--assistant-w', `${w}px`);
      window.editor?.layout?.();
    });
    document.addEventListener('mouseup', () => { dragging = false; handle.classList.remove('dragging'); });
  }

  /* ── Result panel tabs ───────────────────────────────────── */
  function initResultTabs() {
    document.querySelectorAll('[data-result-tab]').forEach(tab => {
      tab.addEventListener('click', () => {
        const name = tab.dataset.resultTab;
        document.querySelectorAll('[data-result-tab]').forEach(t => t.classList.toggle('active', t === tab));
        document.querySelectorAll('[data-result-view]').forEach(v => v.classList.toggle('active', v.dataset.resultView === name));
      });
    });
  }

  /* ── Workspace page switching ────────────────────────────── */
  function setWorkspacePage(page) {
    if (activePage === 'sql') _syncDocFromEditor();
    activePage = page;

    const pages = { sql: 'sqlWorkspace', profile: 'profileWorkspace', admin: 'adminWorkspace' };
    Object.entries(pages).forEach(([n, id]) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (n === page) {
        el.hidden = false;
        el.style.display = '';
      } else {
        el.hidden = true;
        el.style.display = 'none';
      }
    });

    // Profile tab — handle closed state & active state
    const profileTab = document.getElementById('profileTab');
    if (profileTab) {
      if (page === 'profile') {
        delete profileTab.dataset.userClosed;
        profileTab.hidden = false;
        profileTab.style.display = '';
        profileTab.classList.remove('hidden');
      } else if (profileTab.dataset.userClosed === '1') {
        profileTab.hidden = true;
        profileTab.style.display = 'none';
        profileTab.classList.add('hidden');
      }
      profileTab.classList.toggle('active', page === 'profile');
    }

    // Query tab active state
    const queryTab = document.getElementById('queryTab');
    if (queryTab) queryTab.classList.toggle('active', page === 'sql');

    // Account button active state
    document.getElementById('activityAccountBtn')?.classList.toggle('active', page === 'profile');

    _renderTabs();
    _syncBreadcrumb();
    if (page === 'sql') _applyDocToEditor(workspaceDocs.get(activeDocId));
  }
  window.setWorkspacePage = setWorkspacePage;

  /* ── Document tabs ───────────────────────────────────────── */
  function openWorkspaceDocument({ id, title, meta, content, language = 'sql', insertable = false, readOnly = false, closable, iconClass = 'bi-file-earmark-code' } = {}) {
    if (activePage === 'sql' && activeDocId) _syncDocFromEditor();
    const docId = id || title || `doc-${Date.now()}`;
    workspaceDocs.set(docId, {
      id: docId, title: title || docId, meta: meta || title || docId,
      content: String(content ?? (docId === 'query.sql' ? DEFAULT_SQL : '-- SQL Query\n\n')),
      language, insertable: Boolean(insertable),
      readOnly: Boolean(readOnly), closable: closable !== false,
      iconClass,
    });
    if (docId === 'query.sql') {
      const qTab = document.getElementById('queryTab');
      if (qTab) qTab.hidden = false;
    }
    _hideEmptyWorkspaceState();
    activeDocId = docId;
    if (activePage !== 'sql') { setWorkspacePage('sql'); return; }
    _renderTabs();
    _applyDocToEditor(workspaceDocs.get(docId));
  }

  function activateWorkspaceDocument(docId) {
    if (!workspaceDocs.has(docId)) return;
    if (activePage === 'sql' && activeDocId) _syncDocFromEditor();
    _hideEmptyWorkspaceState();
    activeDocId = docId;
    if (activePage !== 'sql') { setWorkspacePage('sql'); return; }
    _renderTabs();
    _applyDocToEditor(workspaceDocs.get(docId));
  }

  function closeWorkspaceDocument(docId) {
    if (!workspaceDocs.has(docId)) return;
    if (activePage === 'sql' && activeDocId) _syncDocFromEditor();
    const keys     = Array.from(workspaceDocs.keys());
    const idx      = keys.indexOf(docId);
    const fallback = keys[idx - 1] || keys[idx + 1] || null;
    workspaceDocs.delete(docId);

    if (docId === 'query.sql') {
      const qTab = document.getElementById('queryTab');
      if (qTab) qTab.hidden = true;
    }

    if (fallback && workspaceDocs.has(fallback)) {
      activeDocId = fallback;
      _renderTabs();
      if (activePage === 'sql') _applyDocToEditor(workspaceDocs.get(activeDocId));
    } else {
      activeDocId = null;
      _renderTabs();
      _showEmptyWorkspaceState();
    }
  }

  function _showEmptyWorkspaceState() {
    const editorArea = document.getElementById('editorArea');
    let emptyArea = document.getElementById('emptyWorkspaceArea');
    if (!emptyArea && editorArea && editorArea.parentElement) {
      emptyArea = document.createElement('div');
      emptyArea.id = 'emptyWorkspaceArea';
      emptyArea.className = 'workspace-empty-hint';
      emptyArea.innerHTML = `
        <div class="tree-empty-card" style="margin: 40px auto; max-width: 340px;">
          <i class="bi bi-file-earmark-code tree-empty-icon"></i>
          <span class="tree-empty-title">No SQL Editor Open</span>
          <span class="tree-empty-desc">Click the <b style="color:var(--accent-blue)">+</b> button or double-click an object in Object Explorer to open a query.</span>
          <button class="btn btn-primary btn-sm" style="margin-top:8px;" onclick="Panels.openWorkspaceDocument({id:'query.sql', title:'query.sql'})">
            <i class="bi bi-plus-lg"></i> New Query Tab
          </button>
        </div>
      `;
      editorArea.parentElement.appendChild(emptyArea);
    }
    if (editorArea) editorArea.style.display = 'none';
    if (emptyArea) emptyArea.style.display = 'flex';
  }

  function _hideEmptyWorkspaceState() {
    const editorArea = document.getElementById('editorArea');
    const emptyArea = document.getElementById('emptyWorkspaceArea');
    if (editorArea) editorArea.style.display = 'flex';
    if (emptyArea) emptyArea.style.display = 'none';
  }

  /* ── Tab rendering ───────────────────────────────────────── */
  function _renderTabs() {
    const queryTab  = document.getElementById('queryTab');
    const docsWrap  = document.getElementById('workspaceDocTabs');
    const actionBtn = document.getElementById('workspaceDocActionBtn');

    if (queryTab) queryTab.classList.toggle('active', activePage === 'sql' && activeDocId === 'query.sql');

    if (docsWrap) {
      docsWrap.innerHTML = '';
      Array.from(workspaceDocs.values()).filter(d => d.id !== 'query.sql').forEach(doc => {
        const tab = document.createElement('button');
        tab.type  = 'button';
        tab.className = 'tab doc-tab' + (activePage === 'sql' && activeDocId === doc.id ? ' active' : '');
        tab.title = doc.meta || doc.title;
        tab.innerHTML = `<i class="bi ${doc.iconClass || 'bi-file-earmark-code'} tab-icon"></i><span class="tab-label">${_esc(doc.title)}</span>`;
        if (doc.closable) {
          const cb = document.createElement('button');
          cb.type = 'button'; cb.className = 'tab-close';
          cb.innerHTML = '<i class="bi bi-x-lg"></i>';
          cb.addEventListener('click', ev => { ev.stopPropagation(); closeWorkspaceDocument(doc.id); });
          tab.appendChild(cb);
        }
        tab.addEventListener('click', () => activateWorkspaceDocument(doc.id));
        docsWrap.appendChild(tab);
      });
    }

    const activeDoc = workspaceDocs.get(activeDocId);
    if (actionBtn) {
      const showInsert = activePage === 'sql' && activeDoc?.insertable;
      actionBtn.hidden   = !showInsert;
      actionBtn.disabled = !showInsert;
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function _syncDocFromEditor() {
    const doc = workspaceDocs.get(activeDocId);
    if (!doc || !window.editor) return;
    doc.content = window.editor.getValue();
    const model = window.editor.getModel?.();
    if (model?.getLanguageId) doc.language = model.getLanguageId() || doc.language;
  }

  function _applyDocToEditor(doc) {
    if (!doc || !window.editor || typeof window.editor.getValue !== 'function') return;
    const model = window.editor.getModel?.();
    if (window.monaco && model) window.monaco.editor.setModelLanguage(model, doc.language || 'sql');
    const val = String(doc.content ?? '');
    if (window.editor.getValue() !== val) window.editor.setValue(val);
    window.editor.updateOptions({ readOnly: Boolean(doc.readOnly) });
    window.editor.layout?.();
  }

  function _syncBreadcrumb() {
    const el = document.getElementById('bcDb');
    if (!el) return;
    el.textContent = activePage === 'profile' ? 'GitHub Profile'
                   : activePage === 'admin'   ? 'Server Dashboard'
                   : (PG.AppState.dbname || 'no database');
  }

  function _esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ── Bootstrap tabs ──────────────────────────────────────── */
  let _tabsInitialized = false;
  function initTabs() {
    const queryTab = document.getElementById('queryTab');
    if (queryTab && !_tabsInitialized) {
      queryTab.addEventListener('click', e => {
        if (e.target.closest('#closeQuerySqlBtn')) return;
        activateWorkspaceDocument('query.sql');
      });
    }
    const closeQuerySqlBtn = document.getElementById('closeQuerySqlBtn');
    if (closeQuerySqlBtn && !closeQuerySqlBtn._wired) {
      closeQuerySqlBtn._wired = true;
      closeQuerySqlBtn.addEventListener('click', e => {
        e.stopPropagation();
        closeWorkspaceDocument('query.sql');
      });
    }

    const profileTab = document.getElementById('profileTab');
    if (profileTab && !_tabsInitialized) {
      profileTab.addEventListener('click', e => {
        if (e.target.closest('#closeProfileTabBtn')) return;
        setWorkspacePage('profile');
      });
    }
    const closeProfileTabBtn = document.getElementById('closeProfileTabBtn');
    if (closeProfileTabBtn && !closeProfileTabBtn._wired) {
      closeProfileTabBtn._wired = true;
      closeProfileTabBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (profileTab) {
          profileTab.dataset.userClosed = '1';
          profileTab.hidden = true;
          profileTab.style.display = 'none';
          profileTab.classList.add('hidden');
        }
        setWorkspacePage('sql');
      });
    }

    const newTabBtn = document.getElementById('newTabBtn');
    if (newTabBtn && !newTabBtn._wired) {
      newTabBtn._wired = true;
      newTabBtn.addEventListener('click', () => {
        if (!workspaceDocs.has('query.sql')) {
          openWorkspaceDocument({ id: 'query.sql', title: 'query.sql' });
        } else {
          const count = workspaceDocs.size;
          const newId = `query-${count + 1}.sql`;
          openWorkspaceDocument({ id: newId, title: newId });
        }
      });
    }

    _tabsInitialized = true;
    _renderTabs();
    if (activeDocId) _applyDocToEditor(workspaceDocs.get(activeDocId));
    restoreCopilotPanelState();
  }

  return {
    initActivityBar, initSidebarResize, initBottomPanelResize,
    initAssistantResize, initResultTabs, initTabs,
    initExplorerCloseReopen,
    setWorkspacePage, switchSidebarPanel, toggleAssistantPanel,
    openWorkspaceDocument, activateWorkspaceDocument, closeWorkspaceDocument,
  };
})();

window.Panels                    = Panels;
window.openWorkspaceDocument     = opts => Panels.openWorkspaceDocument(opts);
window.activateWorkspaceDocument = id   => Panels.activateWorkspaceDocument(id);
window.closeWorkspaceDocument    = id   => Panels.closeWorkspaceDocument(id);
window.setWorkspacePage          = page => Panels.setWorkspacePage(page);
window.setWorkspacePreview       = opts => Panels.openWorkspaceDocument(opts);
