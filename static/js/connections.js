/**
 * pgAdmin Lite – Saved connection profiles.
 *
 * Exposes window.Connections:
 *   .init()        – load profiles on startup
 *   .save(profile) – create/update a saved profile
 *   .remove(id)    – delete a saved profile
 *   .get(id)       – retrieve one profile by id
 *   .getAll()      – retrieve all profiles
 */

'use strict';

window.Connections = (() => {
  let _profiles = [];

  // ── Lifecycle ──────────────────────────────────────────────────────────

  async function init() {
    try {
      const data = await PG.apiGet('/api/connections');
      if (data.status === 'ok') {
        _profiles = data.connections || [];
        _renderSelect();
      }
    } catch (e) {
      console.warn('[Connections] load failed:', e);
    }
    _wireSelect();
  }

  // ── Public actions ─────────────────────────────────────────────────────

  async function save(profile) {
    try {
      const data = await PG.apiPost('/api/connections', profile);
      if (data.status === 'ok') {
        const list = await PG.apiGet('/api/connections');
        _profiles = list.connections || [];
        _renderSelect();
        return { ok: true, id: data.id };
      }
      return { ok: false, error: data.error };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  async function remove(id) {
    if (!id) return;
    try {
      await PG.apiDelete(`/api/connections/${encodeURIComponent(id)}`);
      _profiles = _profiles.filter(p => p.id !== id);
      _renderSelect();
    } catch (e) {
      console.warn('[Connections] delete failed:', e);
    }
  }

  function get(id) {
    return _profiles.find(p => p.id === id) || null;
  }

  function getAll() {
    return _profiles;
  }

  // ── Render ─────────────────────────────────────────────────────────────

  function _renderSelect() {
    const wrap = document.getElementById('savedConnsWrap');
    const sel  = document.getElementById('savedConnsSelect');
    if (!sel || !wrap) return;

    if (_profiles.length === 0) {
      wrap.hidden = true;
      return;
    }

    wrap.hidden = false;
    const prev  = sel.value;
    sel.innerHTML = '<option value="">— select saved —</option>';
    _profiles.forEach(p => {
      const opt       = document.createElement('option');
      opt.value       = p.id || '';
      opt.textContent = p.label || `${p.host}/${p.database}`;
      sel.appendChild(opt);
    });
    if (prev) sel.value = prev;
  }

  function _wireSelect() {
    const sel    = document.getElementById('savedConnsSelect');
    const delBtn = document.getElementById('deleteSavedConnBtn');

    if (sel && !sel.dataset.wired) {
      sel.dataset.wired = '1';
      sel.addEventListener('change', () => {
        const p = get(sel.value);
        if (!p) return;
        PG.setFieldValue('host',     p.host     || 'localhost');
        PG.setFieldValue('port',     p.port     || '5432');
        PG.setFieldValue('dbname',   p.database || '');
        PG.setFieldValue('user',     p.username || '');
        PG.setFieldValue('password', p.password || '');
        const rememberEl = document.getElementById('rememberCred');
        if (rememberEl) rememberEl.checked = true;
      });
    }

    if (delBtn && !delBtn.dataset.wired) {
      delBtn.dataset.wired = '1';
      delBtn.addEventListener('click', async () => {
        const id = sel?.value;
        if (!id) { Notify.warn('Select a saved connection to delete'); return; }
        await remove(id);
        ['host', 'port', 'dbname', 'user', 'password'].forEach(n =>
          PG.setFieldValue(n, n === 'host' ? 'localhost' : n === 'port' ? '5432' : '')
        );
        if (sel) sel.value = '';
        Notify.info('Saved connection removed');
      });
    }
  }

  // ── Expose ─────────────────────────────────────────────────────────────

  return { init, save, remove, get, getAll };
})();
