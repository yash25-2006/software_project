/**
 * pgAdmin Lite – Query History panel.
 *
 * Renders history in the sidebar panel and handles re-loading entries
 * into the main SQL editor.
 */

'use strict';

const QueryHistory = (() => {
  const STORAGE_KEY = 'pg_query_history';

  /* ── Fetch from backend ──────────────────────────── */
  async function load() {
    try {
      const data = await PG.apiGet('/api/history', { limit: 100 });
      if (data.status === 'ok') return data.history || [];
    } catch (_) { /* fall through */ }
    return [];
  }

  /* ── Save a new entry ────────────────────────────── */
  async function add(entry) {
    try {
      await PG.apiPost('/api/history', entry);
    } catch (_) { /* non-critical */ }
  }

  /* ── Render into the history panel ──────────────── */
  async function renderPanel(containerId = 'historyList') {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '<div class="history-loading"><i class="bi bi-hourglass-split"></i> Loading…</div>';
    const entries = await load();
    container.innerHTML = '';

    if (!entries.length) {
      container.innerHTML = '<div class="history-empty">No queries yet. Executed queries will appear here.</div>';
      return;
    }

    entries.forEach(entry => {
      const item = document.createElement('div');
      item.className = `history-item history-item--${entry.status === 'error' ? 'error' : 'ok'}`;

      const sql = (entry.sql || '').split('\n').slice(0, 3).join(' ').trim();
      const preview = sql.length > 120 ? sql.slice(0, 120) + '…' : sql;

      item.innerHTML = `
        <div class="history-item-meta">
          <span class="history-item-db">${_esc(entry.dbname || '')}</span>
          <span class="history-item-ts">${_relTime(entry.timestamp)}</span>
          ${entry.duration_ms != null ? `<span class="history-item-dur">${entry.duration_ms}ms</span>` : ''}
          ${entry.row_count != null ? `<span class="history-item-rows">${entry.row_count} rows</span>` : ''}
          ${entry.status === 'error' ? '<span class="history-item-err-badge">ERROR</span>' : ''}
        </div>
        <pre class="history-item-sql">${_esc(preview)}</pre>
      `;

      item.addEventListener('click', () => _loadIntoEditor(entry.sql));
      item.addEventListener('contextmenu', e => {
        e.preventDefault();
        _showHistoryMenu(e.pageX, e.pageY, entry);
      });

      container.appendChild(item);
    });
  }

  /* ── Load SQL into the main editor ──────────────── */
  function _loadIntoEditor(sql) {
    if (window.editor && typeof window.editor.setValue === 'function') {
      const queryDoc = window.workspaceDocs && window.workspaceDocs.get('query.sql');
      if (queryDoc) {
        queryDoc.content = sql;
        queryDoc.readOnly = false;
      }
      window.editor.setValue(sql);
      // Focus back on the editor
      window.editor.focus();
      // Switch to SQL panel if needed
      if (typeof window.setWorkspacePage === 'function') {
        window.setWorkspacePage('sql');
      }
      Notify.info('Query loaded from logs');
    }
  }

  /* ── Context menu for a history entry ───────────── */
  function _showHistoryMenu(x, y, entry) {
    const menu = document.getElementById('ctxMenu');
    if (!menu) return;
    menu.innerHTML = '';
    menu.style.display = 'block';
    menu.style.left = x + 'px';
    menu.style.top  = y + 'px';

    const addItem = (label, fn) => {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.addEventListener('click', () => { fn(); _hideMenu(); });
      menu.appendChild(btn);
    };

    addItem('Load into editor', () => _loadIntoEditor(entry.sql));
    addItem('Copy SQL', () => navigator.clipboard?.writeText(entry.sql));
    addItem('Delete this entry', async () => {
      if (entry.id) {
        await PG.apiDelete(`/api/history/${entry.id}`);
        renderPanel();
      }
    });

    const hide = () => { _hideMenu(); document.removeEventListener('click', hide); };
    setTimeout(() => document.addEventListener('click', hide), 10);
  }

  function _hideMenu() {
    const menu = document.getElementById('ctxMenu');
    if (menu) menu.style.display = 'none';
  }

  /* ── Helpers ─────────────────────────────────────── */
  function _relTime(iso) {
    if (!iso) return '';
    try {
      const diff = Date.now() - new Date(iso).getTime();
      if (diff < 60_000) return 'just now';
      if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
      if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
      return new Date(iso).toLocaleDateString();
    } catch (_) { return iso; }
  }

  function _esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  return { load, add, renderPanel };
})();

window.QueryHistory = QueryHistory;
