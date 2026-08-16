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

/* ── Window Servers module for Register & Properties ─────────────────────── */
window.Servers = (() => {
  let _wiredInputs = false;

  function switchTab(tabName) {
    const modal = document.getElementById('serverModal');
    if (!modal) return;
    modal.querySelectorAll('.dialog-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    modal.querySelectorAll('.dialog-tab-panel').forEach(panel => {
      panel.hidden = (panel.id !== `tabPanel-${tabName}`);
    });
  }

  function validateForm() {
    const nameInput = document.getElementById('serverFormName');
    const hostInput = document.getElementById('serverFormHost');
    const errBanner = document.getElementById('serverFormErrorBanner');
    const errText   = document.getElementById('serverFormErrorText');
    const saveBtn   = document.getElementById('serverFormSaveBtn');

    const nameVal = nameInput ? nameInput.value.trim() : '';
    const hostVal = hostInput ? hostInput.value.trim() : '';

    if (!nameVal) {
      if (errBanner && errText) {
        errText.textContent = "'Name' cannot be empty.";
        errBanner.hidden = false;
      }
      if (nameInput) nameInput.style.borderColor = 'var(--accent-err)';
      if (saveBtn) saveBtn.disabled = true;
      return false;
    }

    if (!hostVal) {
      if (errBanner && errText) {
        errText.textContent = "'Host name/address' cannot be empty.";
        errBanner.hidden = false;
      }
      if (hostInput) hostInput.style.borderColor = 'var(--accent-err)';
      if (saveBtn) saveBtn.disabled = true;
      return false;
    }

    if (nameInput) nameInput.style.borderColor = '';
    if (hostInput) hostInput.style.borderColor = '';
    if (errBanner) errBanner.hidden = true;
    if (saveBtn) saveBtn.disabled = false;
    return true;
  }

  function _wireInputs() {
    if (_wiredInputs) return;
    _wiredInputs = true;

    ['serverFormName', 'serverFormHost'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', validateForm);
    });

    const bgPicker = document.getElementById('serverFormBgColor');
    const bgHex    = document.getElementById('serverFormBgHex');
    if (bgPicker && bgHex) {
      bgPicker.addEventListener('input', () => { bgHex.value = bgPicker.value; });
      bgHex.addEventListener('input', () => { if (/^#[0-9A-F]{6}$/i.test(bgHex.value)) bgPicker.value = bgHex.value; });
    }

    const fgPicker = document.getElementById('serverFormFgColor');
    const fgHex    = document.getElementById('serverFormFgHex');
    if (fgPicker && fgHex) {
      fgPicker.addEventListener('input', () => { fgHex.value = fgPicker.value; });
      fgHex.addEventListener('input', () => { if (/^#[0-9A-F]{6}$/i.test(fgHex.value)) fgPicker.value = fgHex.value; });
    }
  }

  function resetModal() {
    const nameEl = document.getElementById('serverFormName');
    if (nameEl) nameEl.value = 'localhost:5432';

    const groupEl = document.getElementById('serverFormGroup');
    if (groupEl) groupEl.value = 'Servers';

    const bgCol = document.getElementById('serverFormBgColor');
    if (bgCol) bgCol.value = '#181b21';
    const bgHex = document.getElementById('serverFormBgHex');
    if (bgHex) bgHex.value = '#181b21';

    const fgCol = document.getElementById('serverFormFgColor');
    if (fgCol) fgCol.value = '#ffffff';
    const fgHex = document.getElementById('serverFormFgHex');
    if (fgHex) fgHex.value = '#ffffff';

    const connNow = document.getElementById('serverFormConnectNow');
    if (connNow) connNow.checked = true;

    const comm = document.getElementById('serverFormComments');
    if (comm) comm.value = '';

    const host = document.getElementById('serverFormHost');
    if (host) host.value = 'localhost';

    const port = document.getElementById('serverFormPort');
    if (port) port.value = '5432';

    const db = document.getElementById('serverFormDb');
    if (db) db.value = 'postgres';

    const user = document.getElementById('serverFormUser');
    if (user) user.value = 'postgres';

    const pass = document.getElementById('serverFormPassword');
    if (pass) pass.value = '';

    const savePass = document.getElementById('serverFormSavePassword');
    if (savePass) savePass.checked = true;

    const ssl = document.getElementById('serverFormSslMode');
    if (ssl) ssl.value = 'prefer';

    switchTab('general');
    validateForm();
  }

  function openModal(sv) {
    const modal = document.getElementById('serverModal');
    if (!modal) return;

    _wireInputs();

    if (sv) {
      document.getElementById('serverFormName').value     = sv.label || `${sv.host}:${sv.port || 5432}`;
      document.getElementById('serverFormHost').value     = sv.host  || 'localhost';
      document.getElementById('serverFormPort').value     = sv.port  || 5432;
      document.getElementById('serverFormDb').value       = sv.dbname || sv.database || 'postgres';
      document.getElementById('serverFormUser').value     = sv.user  || sv.username || 'postgres';
      document.getElementById('serverFormPassword').value = sv.password || '';
    } else {
      resetModal();
    }

    switchTab('general');
    validateForm();

    modal.hidden = false;
    modal.classList.add('modal--open');
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function closeModal() {
    const modal = document.getElementById('serverModal');
    if (!modal) return;
    modal.hidden = true;
    modal.classList.remove('modal--open');
  }

  async function submitModal() {
    if (!validateForm()) return;

    const label    = document.getElementById('serverFormName')?.value.trim() || 'localhost:5432';
    const host     = document.getElementById('serverFormHost')?.value.trim() || 'localhost';
    const port     = parseInt(document.getElementById('serverFormPort')?.value, 10) || 5432;
    const dbname   = document.getElementById('serverFormDb')?.value.trim() || 'postgres';
    const user     = document.getElementById('serverFormUser')?.value.trim() || 'postgres';
    const password = document.getElementById('serverFormPassword')?.value || '';
    const sslmode  = document.getElementById('serverFormSslMode')?.value || 'prefer';
    const connectNow = document.getElementById('serverFormConnectNow')?.checked ?? true;

    const saveBtn  = document.getElementById('serverFormSaveBtn');
    const errBanner = document.getElementById('serverFormErrorBanner');
    const errText   = document.getElementById('serverFormErrorText');

    if (saveBtn) saveBtn.disabled = true;
    if (errBanner) errBanner.hidden = true;

    try {
      if (connectNow) {
        const data = await PG.apiPost('/api/connect', { host, port, dbname, user, password, sslmode });
        if (data.status === 'ok') {
          PG.AppState.connected = true;
          PG.AppState.dbname    = dbname;
          PG.AppState.host      = host;
          PG.AppState.port      = port;
          PG.AppState.user      = user;

          const statusDb = document.getElementById('statusDb');
          if (statusDb) statusDb.textContent = 'Connected';
          const statusDot = document.getElementById('statusDot');
          if (statusDot) statusDot.className = 'status-dot status-dot--ok';

          if (typeof Connections !== 'undefined' && typeof Connections.save === 'function') {
            await Connections.save({ label, host, port, database: dbname, username: user, password });
          }

          Notify.success(`Registered and connected server "${label}"`);
          closeModal();
          if (typeof ObjectTree !== 'undefined' && typeof ObjectTree.load === 'function') {
            await ObjectTree.load();
          }
        } else {
          if (errBanner && errText) {
            errText.textContent = data.error || 'Connection failed';
            errBanner.hidden = false;
          }
        }
      } else {
        if (typeof Connections !== 'undefined' && typeof Connections.save === 'function') {
          await Connections.save({ label, host, port, database: dbname, username: user, password });
        }
        Notify.success(`Registered server "${label}"`);
        closeModal();
        if (typeof ObjectTree !== 'undefined' && typeof ObjectTree.load === 'function') {
          await ObjectTree.load();
        }
      }
    } catch (e) {
      if (errBanner && errText) {
        errText.textContent = String(e);
        errBanner.hidden = false;
      }
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function openProperties(sv, isConnected) {
    const modal = document.getElementById('serverPropsModal');
    if (!modal) return;
    const label = sv?.label || (sv?.host ? `${sv.host}:${sv.port || 5432}` : 'localhost:5432');
    const host  = sv?.host || 'localhost';
    const port  = sv?.port || 5432;
    const db    = sv?.dbname || sv?.database || 'postgres';
    const user  = sv?.user || sv?.username || 'postgres';

    document.getElementById('serverPropsSubtitle').textContent = label;
    document.getElementById('propServerName').textContent      = label;
    document.getElementById('propServerHost').textContent      = host;
    document.getElementById('propServerPort').textContent      = String(port);
    document.getElementById('propServerDb').textContent        = db;
    document.getElementById('propServerUser').textContent      = user;
    document.getElementById('propServerStatus').textContent    = isConnected ? '🟢 Connected' : '⚪ Disconnected';

    modal.hidden = false;
    modal.classList.add('modal--open');
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  return { switchTab, validateForm, resetModal, openModal, closeModal, submitModal, openProperties };
})();
