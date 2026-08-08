/**
 * pgAdmin Lite – Monaco editor setup, SQL execution, and keyboard shortcuts.
 */

'use strict';

const SqlEditor = (() => {
  let _initialized = false;

  /* ── Monaco initialization ───────────────────────── */
  function init() {
    if (_initialized) return;
    _initialized = true;
    _bindButtons();
    _bindKeyboard();
    window.addEventListener('pg-editor-ready', () => {
      _bindEditorKeyboard();
      _syncCursorStatus();
    });
  }

  /* ── Execute SQL ─────────────────────────────────── */
  async function executeSql(sql, options = {}) {
    if (!sql || !sql.trim()) {
      Notify.warn('Nothing to execute');
      return;
    }

    const dbname = options.dbname || PG.AppState.activeDbname || PG.AppState.dbname || '';
    setStatus('running');
    _setRunBusy(true);

    const t0 = performance.now();
    _showPanelView('grid');
    DataGrid.clear('gridContainer');

    // Show a spinner message
    const gridEl = document.getElementById('gridContainer');
    if (gridEl) gridEl.innerHTML = '<div class="grid-running"><i class="bi bi-hourglass-split spin"></i> Running…</div>';

    try {
      const payload = { sql };
      if (dbname) payload.dbname = dbname;
      const data = await PG.apiPost('/api/execute', payload);
      const duration = Math.round(performance.now() - t0);

      if (data.status === 'ok') {
        const result = data.result;
        PG.AppState.lastResult   = result;
        PG.AppState.lastQuerySql = sql;
        PG.AppState.queryDuration = duration;

        DataGrid.render(result, 'gridContainer');
        _updateStatusBar(result, duration);
        setStatus('ok');

        // Persist to history
        await QueryHistory.add({
          sql,
          dbname,
          duration_ms: duration,
          row_count: result?.rows?.length ?? null,
          status: 'ok',
          timestamp: new Date().toISOString(),
        });
        PG.EventBus.emit('query:success', { result, sql, duration });

      } else {
        _showError(data.error || 'Query failed');
        setStatus('error');
        await QueryHistory.add({
          sql, dbname,
          duration_ms: Math.round(performance.now() - t0),
          status: 'error',
          error: data.error,
          timestamp: new Date().toISOString(),
        });
        PG.EventBus.emit('query:error', { error: data.error, sql });
      }
    } catch (e) {
      _showError(String(e));
      setStatus('error');
    } finally {
      _setRunBusy(false);
    }
  }

  /* ── EXPLAIN ─────────────────────────────────────── */
  async function explainSql(sql, analyze = false) {
    if (!sql || !sql.trim()) { Notify.warn('Nothing to explain'); return; }
    const dbname = PG.AppState.activeDbname || PG.AppState.dbname || '';
    _showPanelView('explain');
    const container = document.getElementById('explainContainer');
    if (container) container.innerHTML = '<div class="grid-running"><i class="bi bi-hourglass-split spin"></i> Generating plan…</div>';

    try {
      const data = await PG.apiPost('/api/explain', { sql, dbname, analyze });
      if (data.status === 'ok') {
        DataGrid.renderExplain(data.plan, 'explainContainer');
        Notify.info(analyze ? 'EXPLAIN ANALYZE complete' : 'EXPLAIN complete');
      } else {
        if (container) container.innerHTML = `<pre class="grid-message error">${_esc(data.error || 'Failed')}</pre>`;
        Notify.error(data.error || 'EXPLAIN failed');
      }
    } catch (e) {
      if (container) container.innerHTML = `<pre class="grid-message error">${_esc(String(e))}</pre>`;
      Notify.error(String(e));
    }
  }

  /* ── Format SQL ──────────────────────────────────── */
  async function formatSql() {
    if (!window.editor) return;
    const sql = window.editor.getValue();
    if (!sql.trim()) return;
    try {
      const data = await PG.apiPost('/api/format_sql', { sql });
      if (data.status === 'ok' && data.sql) {
        window.editor.setValue(data.sql);
        Notify.success('SQL formatted');
      }
    } catch (e) {
      Notify.error('Format failed: ' + e.message);
    }
  }

  /* ── Button bindings ─────────────────────────────── */
  function _bindButtons() {
    _on('execBtn', 'click', async () => {
      const sql = _getActiveSql();
      await executeSql(sql);
    });

    _on('runSelectionBtn', 'click', async () => {
      const sel = _getSelection();
      await executeSql(sel || _getActiveSql());
    });

    _on('explainBtn', 'click', async () => {
      const sql = _getSelection() || _getActiveSql();
      await explainSql(sql, false);
    });

    _on('explainAnalyzeBtn', 'click', async () => {
      const sql = _getSelection() || _getActiveSql();
      await explainSql(sql, true);
    });

    _on('formatBtn', 'click', formatSql);

    _on('newTabBtn', 'click', () => {
      const id = `query-${Date.now()}.sql`;
      if (typeof openWorkspaceDocument === 'function') {
        openWorkspaceDocument({ id, title: id, content: '-- New query\n\n', language: 'sql', readOnly: false, closable: true });
      }
    });
  }

  /* ── Keyboard ────────────────────────────────────── */
  function _bindKeyboard() {
    document.addEventListener('keydown', async e => {
      const ctrl = e.ctrlKey || e.metaKey;
      // F5 or Ctrl+Enter = run
      if (e.key === 'F5' || (ctrl && e.key === 'Enter')) {
        e.preventDefault();
        const sql = _getSelection() || _getActiveSql();
        await executeSql(sql);
      }
      // F8 = run selection
      if (e.key === 'F8') {
        e.preventDefault();
        const sql = _getSelection() || _getActiveSql();
        await executeSql(sql);
      }
      // Ctrl+Shift+E = explain
      if (ctrl && e.shiftKey && e.key === 'E') {
        e.preventDefault();
        const sql = _getSelection() || _getActiveSql();
        await explainSql(sql, false);
      }
      // Ctrl+Shift+F = format
      if (ctrl && e.shiftKey && e.key === 'F') {
        e.preventDefault();
        await formatSql();
      }
    });
  }

  function _bindEditorKeyboard() {
    if (!window.editor || !window.monaco) return;
    // Add Ctrl+Enter action inside Monaco
    window.editor.addCommand(window.monaco.KeyMod.CtrlCmd | window.monaco.KeyCode.Enter, async () => {
      const sql = _getSelection() || _getActiveSql();
      await executeSql(sql);
    });
    // Track cursor changes for status bar
    window.editor.onDidChangeCursorPosition(() => _syncCursorStatus());
  }

  /* ── Status helpers ──────────────────────────────── */
  function setStatus(state) {
    const dot = document.getElementById('statusDot');
    if (!dot) return;
    dot.className = `status-dot status-dot--${state}`;
  }

  function _updateStatusBar(result, duration) {
    const rows = result?.rows?.length ?? 0;
    const msg  = result?.message;

    const rowEl   = document.getElementById('statusRows');
    const timeEl  = document.getElementById('statusQueryTime');
    const msgEl   = document.getElementById('messagesOutput');

    if (rowEl)  rowEl.textContent  = msg ? msg : `${rows} row${rows !== 1 ? 's' : ''}`;
    if (timeEl) timeEl.textContent = `${duration}ms`;
    if (msgEl)  msgEl.textContent  = msg || (rows > 0 ? `Query returned ${rows} rows in ${duration}ms` : `Query OK in ${duration}ms`);
  }

  function _showError(err) {
    DataGrid.clear('gridContainer');
    const gridEl = document.getElementById('gridContainer');
    if (gridEl) gridEl.innerHTML = `<pre class="grid-message grid-message--error">${_esc(err)}</pre>`;
    _showPanelView('grid');

    const msgEl = document.getElementById('messagesOutput');
    if (msgEl) msgEl.textContent = 'ERROR: ' + err;

    const rowEl = document.getElementById('statusRows');
    if (rowEl) rowEl.textContent = 'Error';

    Notify.error(err.slice(0, 200));
  }

  function _syncCursorStatus() {
    const cursor = window.editor?.getPosition?.();
    if (!cursor) return;
    const el = document.getElementById('statusCursor');
    if (el) el.textContent = `Ln ${cursor.lineNumber}, Col ${cursor.column}`;
  }

  /* ── Helpers ─────────────────────────────────────── */
  function _getActiveSql() {
    if (window.editor && typeof window.editor.getValue === 'function') {
      return window.editor.getValue();
    }
    return '';
  }

  function _getSelection() {
    if (!window.editor) return '';
    const sel = window.editor.getSelection?.();
    if (!sel || sel.isEmpty()) return '';
    return window.editor.getModel?.()?.getValueInRange(sel) || '';
  }

  function _showPanelView(name) {
    document.querySelectorAll('[data-result-tab]').forEach(t =>
      t.classList.toggle('active', t.dataset.resultTab === name));
    document.querySelectorAll('[data-result-view]').forEach(v =>
      v.classList.toggle('active', v.dataset.resultView === name));
  }

  function _setRunBusy(busy) {
    const btn = document.getElementById('execBtn');
    if (btn) {
      btn.disabled = busy;
      btn.innerHTML = busy
        ? '<i class="bi bi-hourglass-split spin"></i> Running…'
        : '<i class="bi bi-play-fill"></i> Run';
    }
  }

  function _on(id, event, fn) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, fn);
  }

  function _esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  return { init, executeSql, explainSql, formatSql, setStatus };
})();

window.SqlEditor = SqlEditor;
