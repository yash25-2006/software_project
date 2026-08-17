/**
 * pgAdmin Lite – Object Browser Tree
 *
 * Mirrors pgAdmin 4's Browser panel hierarchy:
 *
 *   Servers (root group)
 *    └─ <Server name>  [connected / disconnected badge]
 *          ├─ Databases
 *          │    └─ <database>
 *          │         └─ Schemas
 *          │              └─ <schema>
 *          │                   ├─ Tables
 *          │                   ├─ Views
 *          │                   ├─ Functions
 *          │                   ├─ Procedures
 *          │                   ├─ Triggers
 *          │                   └─ Sequences
 *          ├─ Login/Group Roles
 *          └─ Tablespaces
 *
 * Right-click menus match pgAdmin 4 context menus.
 */

'use strict';

const ObjectTree = (() => {
  let _container = null;
  let _expandedPaths = new Set();

  // Track which server_id is currently "connected" in the Flask session
  let _connectedServerId = null;

  /* ── Persist expand state ────────────────────────────── */
  const _STORAGE_KEY = 'pgadmin_lite_tree_expanded';
  function _saveExpanded() {
    try { localStorage.setItem(_STORAGE_KEY, JSON.stringify([..._expandedPaths])); } catch (_) {}
  }
  function _restoreExpanded() {
    try {
      const s = localStorage.getItem(_STORAGE_KEY);
      if (s) _expandedPaths = new Set(JSON.parse(s));
    } catch (_) {}
  }

  let _lastFocusedLabelRow = null;

  /* ── Selection Helper ────────────────────────────────── */
  function _selectNode(label, el, focus = false) {
    if (_container) {
      _container.querySelectorAll('.label-row.active, .tree-node.active, .label-row[aria-selected="true"]').forEach(n => {
        n.classList.remove('active');
        if (n.hasAttribute('aria-selected')) n.setAttribute('aria-selected', 'false');
      });
    }
    if (label) {
      label.classList.add('active');
      label.setAttribute('aria-selected', 'true');
      _lastFocusedLabelRow = label;
      if (focus) {
        label.focus();
        try { label.scrollIntoView({ block: 'nearest' }); } catch (_) {}
      }
    }
    if (el) el.classList.add('active');
  }

  /* ── Visible Nodes Helper for Keyboard Traversal ─────── */
  function _getVisibleRows() {
    if (!_container) return [];
    const rows = Array.from(_container.querySelectorAll('.label-row'));
    return rows.filter(row => {
      let curr = row;
      while (curr && curr !== _container) {
        if (curr.style && curr.style.display === 'none') return false;
        if (curr.classList.contains('children')) {
          const parentNode = curr.parentElement;
          if (parentNode && !parentNode.classList.contains('expanded')) return false;
        }
        curr = curr.parentElement;
      }
      return true;
    });
  }

  /* ── Init ────────────────────────────────────────────── */
  let _serversRootNode = null;

  function _ensureServersRoot() {
    if (!_container) return null;
    if (!_serversRootNode) {
      _serversRootNode = _makeGroupNode('Servers', 'bi-server', 'tree-icon-server-group');
    }
    if (!_container.contains(_serversRootNode.el)) {
      _container.innerHTML = '';
      _container.appendChild(_serversRootNode.el);
    }
    return _serversRootNode;
  }

  function init(containerId = 'treeContainer') {
    _container = document.getElementById(containerId);
    if (!_container) return;
    _restoreExpanded();

    _bindKeyboardNavigation();

    // Render permanent Servers root node immediately so it is visible from the start
    _ensureServersRoot();

    const btn = document.getElementById('refreshExplorerBtn');
    if (btn) {
      btn.addEventListener('click', async () => {
        const icon = btn.querySelector('i, svg');
        if (icon) icon.classList.add('spin');
        await load();
        if (icon) icon.classList.remove('spin');
      });
    }

    const filterInput = document.getElementById('treeFilterInput');
    const clearBtn   = document.getElementById('treeFilterClearBtn');

    if (filterInput) {
      filterInput.addEventListener('input', e => {
        const q = e.target.value.trim();
        if (clearBtn) clearBtn.style.display = q ? 'inline-flex' : 'none';
        _filterTree(q);
      });

      filterInput.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
          filterInput.value = '';
          if (clearBtn) clearBtn.style.display = 'none';
          _filterTree('');
          filterInput.blur();
        }
      });
    }

    // Delegated contextmenu listener on tree container for PostgreSQL right-click handling
    _container.addEventListener('contextmenu', e => {
      const row = e.target.closest('.label-row');
      const node = e.target.closest('.tree-node');
      if (!row || !node) return;

      e.preventDefault();
      e.stopPropagation();

      _selectNode(row, node, true);
      _handleTreeContextMenu(e, row, node);
    });

    // Populate server children asynchronously
    load();
  }

  function _bindKeyboardNavigation() {
    if (!_container) return;
    _container.setAttribute('tabindex', '0');
    _container.setAttribute('role', 'tree');
    _container.setAttribute('aria-label', 'Object explorer');

    _container.addEventListener('keydown', e => {
      const activeEl = document.activeElement;
      const tag = activeEl ? activeEl.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' ||
          (activeEl && activeEl.closest && (activeEl.closest('.monaco-editor') || activeEl.closest('#commandPaletteModal')))) {
        return;
      }

      const visibleRows = _getVisibleRows();
      if (!visibleRows.length) return;

      let activeIndex = visibleRows.findIndex(r => r.classList.contains('active') || r === activeEl);
      if (activeIndex === -1 && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        activeIndex = 0;
      }

      const currentLabel = visibleRows[activeIndex];
      const currentNode  = currentLabel ? currentLabel.closest('.tree-node') : null;

      switch (e.key) {
        case 'ArrowDown': {
          e.preventDefault();
          const nextIndex = Math.min(activeIndex + 1, visibleRows.length - 1);
          const nextRow = visibleRows[nextIndex];
          if (nextRow) _selectNode(nextRow, nextRow.closest('.tree-node'), true);
          break;
        }
        case 'ArrowUp': {
          e.preventDefault();
          const prevIndex = Math.max(activeIndex - 1, 0);
          const prevRow = visibleRows[prevIndex];
          if (prevRow) _selectNode(prevRow, prevRow.closest('.tree-node'), true);
          break;
        }
        case 'ArrowRight': {
          if (!currentNode || !currentLabel) break;
          const isExpandable = ['folder', 'schema', 'view', 'database', 'server'].includes(currentNode.dataset.type);
          if (isExpandable) {
            e.preventDefault();
            if (!currentNode.classList.contains('expanded')) {
              const caret = currentLabel.querySelector('.tree-caret, .object-tree-toggle');
              if (caret) caret.click();
              else currentLabel.click();
            } else {
              const childWrap = currentNode.querySelector('.children');
              if (childWrap) {
                const firstChildRow = childWrap.querySelector('.label-row');
                if (firstChildRow) _selectNode(firstChildRow, firstChildRow.closest('.tree-node'), true);
              }
            }
          }
          break;
        }
        case 'ArrowLeft': {
          if (!currentNode || !currentLabel) break;
          e.preventDefault();
          if (currentNode.classList.contains('expanded')) {
            const caret = currentLabel.querySelector('.tree-caret, .object-tree-toggle');
            if (caret) caret.click();
            else currentLabel.click();
          } else {
            const parentChildrenWrap = currentNode.parentElement;
            if (parentChildrenWrap && parentChildrenWrap.classList.contains('children')) {
              const parentNode = parentChildrenWrap.closest('.tree-node');
              if (parentNode) {
                const parentLabel = parentNode.querySelector('.label-row');
                if (parentLabel) _selectNode(parentLabel, parentNode, true);
              }
            }
          }
          break;
        }
        case 'Home': {
          e.preventDefault();
          const firstRow = visibleRows[0];
          if (firstRow) _selectNode(firstRow, firstRow.closest('.tree-node'), true);
          break;
        }
        case 'End': {
          e.preventDefault();
          const lastRow = visibleRows[visibleRows.length - 1];
          if (lastRow) _selectNode(lastRow, lastRow.closest('.tree-node'), true);
          break;
        }
        case 'Enter': {
          if (!currentLabel) break;
          e.preventDefault();
          currentLabel.click();
          break;
        }
        case 'Escape': {
          const menu = document.getElementById('ctxMenu');
          if (menu && menu.style.display !== 'none') {
            e.preventDefault();
            _hideCtxMenu();
          }
          break;
        }
      }
    });

    // Global keyboard shortcuts: F5, Alt+Shift+D, Alt+Shift+S, Alt+Shift+Q, Alt+Shift+E
    document.addEventListener('keydown', e => {
      const activeEl = document.activeElement;
      const tag = activeEl ? activeEl.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' ||
          (activeEl && activeEl.closest && (activeEl.closest('.monaco-editor') || activeEl.closest('#commandPaletteModal')))) {
        return;
      }

      if (e.altKey && e.shiftKey) {
        const key = (e.key || '').toUpperCase();
        if (key === 'S') { e.preventDefault(); _actionSearchObjects(); return; }
        if (key === 'Q') { e.preventDefault(); _actionQueryTool(); return; }
        if (key === 'D') {
          e.preventDefault();
          const selNode = document.querySelector('.tree-node.active');
          if (selNode) {
            const type = selNode.dataset.type || 'object';
            const name = selNode.dataset.name || 'selected';
            const dbname = selNode.dataset.dbname || PG.AppState.dbname || 'postgres';
            let schema = selNode.dataset.schema || 'public';
            const schemaNode = selNode.closest('.tree-node[data-type="schema"]');
            if (schemaNode) schema = schemaNode.dataset.name || 'public';
            _actionDrop(type, name, schema, dbname);
          }
          return;
        }
        if (key === 'E') {
          e.preventDefault();
          const selNode = document.querySelector('.tree-node.active');
          if (selNode) {
            const type = selNode.dataset.type || 'object';
            const name = selNode.dataset.name || 'selected';
            const dbname = selNode.dataset.dbname || PG.AppState.dbname || 'postgres';
            let schema = selNode.dataset.schema || 'public';
            const schemaNode = selNode.closest('.tree-node[data-type="schema"]');
            if (schemaNode) schema = schemaNode.dataset.name || 'public';
            _actionProperties(type, name, schema, dbname);
          }
          return;
        }
      }

      if (e.key === 'F5') {
        e.preventDefault();
        const selNode = document.querySelector('.tree-node.active');
        if (selNode) {
          const row = selNode.querySelector('.label-row');
          _actionRefresh(selNode, row);
        } else {
          load();
        }
      }
    });
  }

  function _filterTree(rawQuery) {
    if (!_container) return;
    const query = (rawQuery || '').trim().toLowerCase();
    const nodes = _container.querySelectorAll('.tree-node');

    if (!query) {
      nodes.forEach(n => {
        n.style.display = '';
        _restoreLabelHtml(n);
        if (_expandedPaths.has(n.dataset.name)) n.classList.add('expanded');
        else n.classList.remove('expanded');
      });
      return;
    }

    nodes.forEach(n => {
      const name = (n.dataset.name || '').toLowerCase();
      const match = name.includes(query);
      const childMatch = _hasMatchingChild(n, query);
      const show = match || childMatch;
      n.style.display = show ? '' : 'none';

      if (show) {
        if (childMatch) n.classList.add('expanded');
        if (match) _highlightLabelHtml(n, rawQuery.trim());
        else _restoreLabelHtml(n);
      } else {
        _restoreLabelHtml(n);
      }
    });
  }

  function _hasMatchingChild(node, query) {
    const children = node.querySelectorAll('.tree-node');
    for (let i = 0; i < children.length; i++) {
      if ((children[i].dataset.name || '').toLowerCase().includes(query)) return true;
    }
    return false;
  }

  function _highlightLabelHtml(node, query) {
    const labelSpan = node.querySelector('.tree-label');
    if (!labelSpan) return;
    if (!node._rawLabelText) node._rawLabelText = labelSpan.textContent;
    const orig = node._rawLabelText;
    if (!query) {
      labelSpan.textContent = orig;
      return;
    }
    const idx = orig.toLowerCase().indexOf(query.toLowerCase());
    if (idx >= 0) {
      const before = _esc(orig.slice(0, idx));
      const match = _esc(orig.slice(idx, idx + query.length));
      const after = _esc(orig.slice(idx + query.length));
      labelSpan.innerHTML = `${before}<mark class="tree-match">${match}</mark>${after}`;
    } else {
      labelSpan.textContent = orig;
    }
  }

  function _restoreLabelHtml(node) {
    const labelSpan = node.querySelector('.tree-label');
    if (!labelSpan) return;
    if (node._rawLabelText) {
      labelSpan.textContent = node._rawLabelText;
    }
  }

  /* ── Load ────────────────────────────────────────────── */
  async function load() {
    if (!_container) return;
    const root = _ensureServersRoot();

    // Get registered servers
    let servers = [];
    try {
      const s = await PG.apiGet('/api/servers');
      if (s.status === 'ok') servers = s.servers || [];
    } catch (_) {}

    // Include saved connection profiles if any
    if (typeof Connections !== 'undefined' && typeof Connections.getAll === 'function') {
      const savedConns = Connections.getAll() || [];
      savedConns.forEach(sc => {
        const label = sc.label || `${sc.host || 'localhost'}:${sc.port || 5432}`;
        const exists = servers.some(sv => (sv.host === sc.host && String(sv.port || 5432) === String(sc.port || 5432)));
        if (!exists) {
          servers.push({
            id: sc.id || null,
            label: label,
            host: sc.host || 'localhost',
            port: sc.port || 5432,
            user: sc.username || 'postgres',
            dbname: sc.database || 'postgres'
          });
        }
      });
    }

    // Get current session connection (if any)
    let sessionCfg = null;
    try {
      const st = await PG.apiGet('/api/status');
      if (st.connected) sessionCfg = st;
    } catch (_) {}

    const childWrap = root.childWrap;
    childWrap.innerHTML = '';

    // Registered / Saved servers
    servers.forEach(sv => {
      const isConn = sessionCfg && (sv.host === sessionCfg.host) &&
                     (String(sv.port || 5432) === String(sessionCfg.port));
      const svNode = _makeServerNode(sv, isConn ? sessionCfg : null);
      childWrap.appendChild(svNode);
    });

    // If connected via session and no matching server in list
    if (sessionCfg) {
      const alreadyShown = servers.some(sv =>
        sv.host === sessionCfg.host && String(sv.port || 5432) === String(sessionCfg.port));
      if (!alreadyShown) {
        const adHoc = { id: null, label: `${sessionCfg.host}:${sessionCfg.port}`, host: sessionCfg.host, port: sessionCfg.port, user: sessionCfg.user };
        childWrap.appendChild(_makeServerNode(adHoc, sessionCfg));
      }
    }

    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  /* ── Group Node (e.g. "Servers") ─────────────────────── */
  function _makeGroupNode(name, iconClass, colorClass) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-group';
    el.dataset.type = 'group';
    el.dataset.name = name;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex = 0;

    const caret = _mkEl('i', `bi bi-chevron-right tree-caret`);
    const icon  = _mkEl('i', `bi ${iconClass} tree-icon ${colorClass}`);
    const span  = _mkEl('span', 'tree-label');
    span.textContent = name;

    label.append(caret, icon, span);

    // Right-click: Create / Connect Server
    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Create Server', icon: 'bi-plus-circle-fill', fn: () => Servers.openModal() },
        { label: 'Connect to Server', icon: 'bi-plug-fill', fn: () => {
          if (typeof Panels !== 'undefined') Panels.switchSidebarPanel('connect');
        }},
        { sep: true },
        { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => load() },
      ]);
    });
    caret.addEventListener('click', e => {
      e.stopPropagation();
      _selectNode(label, el);
      _toggleExpanded(el);
    });
    label.addEventListener('click', () => {
      _selectNode(label, el);
      _toggleExpanded(el);
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });

    const childWrap = document.createElement('div');
    childWrap.className = 'children';

    el.appendChild(label);
    el.appendChild(childWrap);
    return { el, childWrap };
  }

  /* ── Server Node ─────────────────────────────────────── */
  function _makeServerNode(sv, sessionCfg) {
    const el = document.createElement('div');
    el.className = 'tree-node';
    el.dataset.type      = 'server';
    el.dataset.serverId  = sv.id || '';
    el.dataset.name      = sv.label || `${sv.host || 'localhost'}:${sv.port || 5432}`;
    el.dataset.host      = sv.host || 'localhost';
    el.dataset.port      = String(sv.port || 5432);
    el.dataset.user      = sv.user || sv.username || 'postgres';
    el.dataset.dbname    = sv.dbname || sv.database || 'postgres';
    el._svData           = sv;
    const connected = !!sessionCfg;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex = 0;

    const caret   = _mkEl('i', 'bi bi-chevron-right tree-caret');
    const icon    = _mkEl('i', `bi bi-hdd-network-fill tree-icon tree-icon-server`);
    const nameEl  = _mkEl('span', 'tree-label');
    nameEl.textContent = sv.label || `${sv.host}:${sv.port || 5432}`;

    const badge = _mkEl('span', `sv-badge sv-badge--${connected ? 'connected' : 'disconnected'}`);
    badge.textContent = connected ? '' : '';
    badge.title = connected ? 'Connected' : 'Not connected';

    label.append(caret, icon, nameEl, badge);
    el.appendChild(label);

    const childWrap = document.createElement('div');
    childWrap.className = 'children';
    el.appendChild(childWrap);

    // Context menu
    const _handleServerContextMenu = e => {
      e.preventDefault();
      e.stopPropagation();
      _selectNode(label, el, true);
      const isConn = el.classList.contains('sv-connected');
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Register', icon: 'bi-plus-circle', fn: () => Servers.openModal() },
        { sep: true },
        { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: async () => {
            el._loaded = false;
            el.classList.remove('expanded');
            _expandedPaths.delete(el.dataset.name);
            await load();
          }
        },
        { label: 'Properties', icon: 'bi-info-circle', fn: () => Servers.openProperties(sv, isConn) },
      ]);
    };

    label.addEventListener('contextmenu', _handleServerContextMenu);
    el.addEventListener('contextmenu', e => {
      if (e.target.closest('.children') && e.target.closest('.children') !== childWrap) return;
      _handleServerContextMenu(e);
    });

    if (connected) {
      el.classList.add('sv-connected');
      badge.className = 'sv-badge sv-badge--connected';
      badge.title = 'Connected';
    }

    caret.addEventListener('click', async e => {
      e.stopPropagation();
      _selectNode(label, el);
      const isConn = el.classList.contains('sv-connected');
      if (!isConn && !el._loaded) {
        await _connectServer(sv, el, badge, childWrap);
        return;
      }
      _toggleLazy(el, childWrap, () => _loadServerChildren(sv, childWrap, sessionCfg));
    });

    // Click to expand / connect
    label.addEventListener('click', async () => {
      _selectNode(label, el);
      const isConn = el.classList.contains('sv-connected');
      if (!isConn && !el._loaded) {
        // Try to connect
        await _connectServer(sv, el, badge, childWrap);
        return;
      }
      _toggleLazy(el, childWrap, () => _loadServerChildren(sv, childWrap, sessionCfg));
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });

    // If previously expanded by user, restore expanded state
    if (_expandedPaths.has(el.dataset.name)) {
      _toggleLazy(el, childWrap, () => _loadServerChildren(sv, childWrap, sessionCfg));
    }

    return el;
  }

  async function _connectServer(sv, el, badge, childWrap) {
    // First, try server-side keyring (if registered server)
    const label = el.querySelector('.label-row');
    label.style.opacity = '0.6';
    try {
      const body = { host: sv.host, port: sv.port || 5432, dbname: sv.dbname || 'postgres', user: sv.user, sslmode: sv.sslmode };
      if (sv.id) body.server_id = sv.id;
      const res = await PG.apiPost('/api/connect', body);
      label.style.opacity = '';
      if (res.status === 'ok') {
        el.classList.add('sv-connected');
        badge.className = 'sv-badge sv-badge--connected';
        badge.title = 'Connected';
        PG.AppState.connected = true;
        PG.AppState.host = sv.host; PG.AppState.port = sv.port;
        const sd = document.getElementById('statusDb');
        if (sd) sd.textContent = `${sv.dbname || 'postgres'}@${sv.host}:${sv.port || 5432}`;
        Notify.success('Connected to ' + (sv.label || sv.host));
        _toggleLazy(el, childWrap, () => _loadServerChildren(sv, childWrap, null));
      } else {
        // Password needed: open modal
        Notify.warn(res.error || 'Password required');
        if (typeof Servers !== 'undefined') Servers.openModal(sv.id ? Servers.get(sv.id) || sv : sv);
      }
    } catch (e) {
      label.style.opacity = '';
      Servers.openModal(sv.id ? Servers.get(sv.id) || sv : sv);
    }
  }

  async function _disconnectServer(el, badge, childWrap) {
    await PG.apiPost('/api/disconnect', {});
    el.classList.remove('sv-connected', 'expanded');
    badge.className = 'sv-badge sv-badge--disconnected';
    badge.title = 'Not connected';
    childWrap.innerHTML = '';
    el._loaded = false;
    PG.AppState.connected = false;
    const sd = document.getElementById('statusDb');
    if (sd) sd.textContent = 'Not connected';
    Notify.info('Disconnected');
  }

  /* ── Server children: Databases / Roles / Tablespaces ── */
  async function _loadServerChildren(sv, childWrap, sessionCfg) {
    childWrap.innerHTML = '<div class="tree-loading-line"><i class="bi bi-hourglass-split spin"></i> Loading…</div>';

    // Databases folder
    const dbFolder = _makeLazyFolder('Databases', 'bi-folder2-open', 'tree-icon-folder',
      async (wrap) => _loadDatabasesFolder(sv, wrap, sessionCfg));
    childWrap.innerHTML = '';
    childWrap.appendChild(dbFolder);

    // Login/Group Roles folder (lazy)
    const rolesFolder = _makeLazyFolder('Login/Group Roles', 'bi-people-fill', 'tree-icon-role',
      async (wrap) => _loadRoles(wrap));
    const rolesLabel = rolesFolder.querySelector('.label-row');
    if (rolesLabel) {
      rolesLabel.addEventListener('contextmenu', e => {
        e.preventDefault();
        _showCtxMenu(e.pageX, e.pageY, [
          { label: 'Open Login/Group Roles UI…', icon: 'bi-person-badge', fn: () => window.open('/login-group-roles', '_blank') },
          { sep: true },
          { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => {
            rolesFolder._loaded = false; rolesFolder.classList.remove('expanded'); rolesLabel.click();
          }},
        ]);
      });
    }
    childWrap.appendChild(rolesFolder);


    // Tablespaces folder (lazy)
    childWrap.appendChild(_makeLazyFolder('Tablespaces', 'bi-device-hdd', 'tree-icon-tablespace',
      async (wrap) => _loadTablespaces(wrap)));
  }

  async function _loadDatabasesFolder(sv, wrap, sessionCfg) {
    wrap.innerHTML = '<div class="tree-loading-line"><i class="bi bi-hourglass-split spin"></i></div>';
    try {
      let dbs = [];
      if (sv.id) {
        const r = await PG.apiGet(`/api/servers/${encodeURIComponent(sv.id)}/databases`);
        dbs = r.status === 'ok' ? (r.databases || []) : [];
        if (r.status !== 'ok' && r.error) {
          // Try fallback to session connection
          const r2 = await PG.apiGet('/api/server_databases');
          dbs = r2.status === 'ok' ? (r2.databases || []) : [];
        }
      } else {
        const r = await PG.apiGet('/api/server_databases');
        dbs = r.status === 'ok' ? (r.databases || []) : [];
      }
      wrap.innerHTML = '';
      if (!dbs.length) { wrap.innerHTML = '<div class="tree-loading-line" style="color:var(--text-muted)">No databases found</div>'; return; }
      dbs.forEach(db => {
        wrap.appendChild(_makeDatabaseNode(db, sv));
      });

      // Right-click on Databases folder: Create Database
      const folderLabel = wrap.parentElement?.querySelector('.label-row');
      if (folderLabel && !folderLabel._ctxWired) {
        folderLabel._ctxWired = true;
        folderLabel.addEventListener('contextmenu', e => {
          e.preventDefault();
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create Database…', icon: 'bi-database-add', fn: () => _openCreateDbModal(sv) },
            { sep: true },
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => {
              const folderEl = folderLabel.closest('.tree-node');
              if (folderEl) { folderEl._loaded = false; folderEl.classList.remove('expanded'); folderLabel.click(); }
            }},
          ]);
        });
      }
    } catch (e) {
      wrap.innerHTML = `<div class="tree-hint error">${_esc(String(e))}</div>`;
    }
  }

  async function _loadRoles(wrap) {
    try {
      const r = await PG.apiGet('/api/roles');
      wrap.innerHTML = '';
      if (r.status !== 'ok' || !r.roles?.length) {
        wrap.innerHTML = '<div class="tree-loading-line" style="color:var(--text-muted)">—</div>'; return;
      }
      r.roles.forEach(role => {
        const leaf = _leafNode(role.name, role.canLogin ? 'login-role' : 'group-role', null);
        const label = leaf.querySelector('.label-row');
        if (label) {
          label.addEventListener('contextmenu', e => {
            e.preventDefault();
            _showCtxMenu(e.pageX, e.pageY, [
              { label: `Properties (${role.name})…`, icon: 'bi-person-badge', fn: () => window.open('/login-group-roles', '_blank') },
              { label: 'Generate DDL SQL', icon: 'bi-code-square', fn: () => window.open('/login-group-roles', '_blank') },
            ]);
          });
          label.addEventListener('dblclick', () => {
            window.open('/login-group-roles', '_blank');
          });
        }
        wrap.appendChild(leaf);
      });
    } catch (_) {
      wrap.innerHTML = '<div class="tree-loading-line" style="color:var(--text-muted)">—</div>';
    }
  }


  async function _loadTablespaces(wrap) {
    try {
      const r = await PG.apiGet('/api/tablespaces');
      wrap.innerHTML = '';
      if (r.status !== 'ok' || !r.tablespaces?.length) {
        wrap.innerHTML = '<div class="tree-loading-line" style="color:var(--text-muted)">—</div>'; return;
      }
      r.tablespaces.forEach(ts => {
        wrap.appendChild(_leafNode(ts.name || ts, 'tablespace', null));
      });
    } catch (_) {
      wrap.innerHTML = '<div class="tree-loading-line" style="color:var(--text-muted)">—</div>';
    }
  }

  /* ── Database Node ───────────────────────────────────── */
  function _makeDatabaseNode(dbname, sv) {
    const el = document.createElement('div');
    el.className = 'tree-node';
    el.dataset.type   = 'database';
    el.dataset.name   = dbname;
    el.dataset.dbname = dbname;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    const icon   = _mkEl('i', 'bi bi-database-fill tree-icon tree-icon-database');
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = dbname;

    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const childWrap = document.createElement('div');
    childWrap.className = 'children';
    el.appendChild(childWrap);

    // Context menu
    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Query Tool', icon: 'bi-terminal-fill', fn: () => {
          if (typeof Panels !== 'undefined') Panels.switchSidebarPanel('connect');
          document.getElementById('dbname') && (document.getElementById('dbname').value = dbname);
          Notify.info(`Set active database to "${dbname}"`);
        }},
        { sep: true },
        { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => { el._loaded = false; el.classList.remove('expanded'); label.click(); } },
        { sep: true },
        { label: 'Drop Database…', icon: 'bi-trash-fill', fn: () => _dropDatabase(dbname) },
      ]);
    });

    label.addEventListener('click', () => {
      _selectNode(label, el);
      _toggleLazy(el, childWrap, () => _loadDatabase(dbname, childWrap));
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });

    return el;
  }

  async function _loadDatabase(dbname, childWrap) {
    childWrap.innerHTML = '<div class="tree-loading-line"><i class="bi bi-hourglass-split spin"></i></div>';
    try {
      const r = await PG.apiGet('/api/db_tree', { dbname });
      childWrap.innerHTML = '';
      if (r.status !== 'ok') { childWrap.innerHTML = `<div class="tree-hint error">${_esc(r.error || 'Failed')}</div>`; return; }
      (r.tree?.children || []).forEach(ch => {
        ch._dbname = dbname;
        childWrap.appendChild(_makeNodeFromItem(ch, dbname));
      });
    } catch (e) {
      childWrap.innerHTML = `<div class="tree-hint error">${_esc(String(e))}</div>`;
    }
  }

  function _makeTableLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type   = 'table';
    el.dataset.name   = item.name;
    el.dataset.dbname = dbname;
    el.dataset.schema = item._schema || 'public';
    el._itemData      = item;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;
    label.style.cursor = 'pointer';

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    caret.style.visibility = 'hidden';
    const icon   = _mkEl('i', `bi bi-table tree-icon tree-icon-table`);
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _selectNode(label, el, true);
      _handleTreeContextMenu(e, label, el);
    });

    label.addEventListener('click', () => {
      _selectNode(label, el);
      _onTableClick(item, dbname, el, null);
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });
    return el;
  }

  function _makeLazyLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node';
    el.dataset.type   = item.type;
    el.dataset.name   = item.name;
    el.dataset.dbname = dbname;
    el.dataset.schema = item._schema || 'public';
    el._itemData      = item;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    const icon   = _mkEl('i', `bi ${_iconClass(item.type)} tree-icon ${_iconColorClass(item.type)}`);
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const childWrap = document.createElement('div');
    childWrap.className = 'children';
    el.appendChild(childWrap);

    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _selectNode(label, el, true);
      _handleTreeContextMenu(e, label, el);
    });

    caret.addEventListener('click', e => {
      e.stopPropagation();
      _selectNode(label, el);
      const activeDb = dbname || item._dbname || PG.AppState.dbname || 'postgres';
      _toggleLazy(el, childWrap, () => _loadTableColumns(item, activeDb, childWrap));
    });

    label.addEventListener('click', () => {
      _selectNode(label, el);
      if (item.type === 'table' || item.type === 'view') {
        _onTableClick(item, dbname, el, childWrap);
      } else {
        _toggleLazy(el, childWrap, () => _loadTableColumns(item, dbname, childWrap));
      }
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });
    return el;
  }

  async function _onTableClick(item, dbname, el, childWrap) {
    const activeDb = dbname || item._dbname || PG.AppState.dbname || 'postgres';
    
    // Resolve schema safely
    let schema = item._schema || el?.dataset?.schema;
    if (!schema && el) {
      const schemaNode = el.closest('.tree-node[data-type="schema"]');
      if (schemaNode) schema = schemaNode.dataset.name;
    }
    schema = schema || 'public';

    const tableName = item.name;
    const safeSchema = `"${schema.replace(/"/g, '""')}"`;
    const safeTable = `"${tableName.replace(/"/g, '""')}"`;
    const fullTableName = `${safeSchema}.${safeTable}`;
    const generatedSql = `SELECT *\nFROM ${fullTableName};`;

    // 1. Highlight clicked table node using existing active behavior
    if (el) _selectNode(el.querySelector?.('.label-row'), el);
    PG.EventBus.emit('tree:select', item);

    // 2. Ensure SQL workspace page is active & activate existing query.sql editor tab
    if (typeof Panels !== 'undefined') {
      if (typeof Panels.setWorkspacePage === 'function') Panels.setWorkspacePage('sql');
      if (typeof Panels.activateWorkspaceDocument === 'function') Panels.activateWorkspaceDocument('query.sql');
    }

    // 3. Populate existing query.sql editor with SELECT * FROM "schema"."table";
    const queryDoc = window.workspaceDocs?.get?.('query.sql');
    if (queryDoc) {
      queryDoc.content = generatedSql;
      queryDoc.meta = `${schema}.${tableName}`;
    }
    if (window.editor && typeof window.editor.setValue === 'function') {
      window.editor.setValue(generatedSql);
    }

    // 4. Update breadcrumb header
    const bcDb = document.getElementById('bcDb');
    if (bcDb) {
      const iconCls = item.type === 'view' ? 'bi-eye-fill' : 'bi-table';
      bcDb.innerHTML = `<i class="bi ${iconCls}" style="color:var(--accent-blue);"></i> <strong style="color:var(--text-primary); font-size:12px;">${_esc(tableName)}</strong> <span style="color:var(--text-muted); font-size:11px; margin-left:6px;">(${_esc(schema)}.${_esc(tableName)})</span>`;
    }

    // 5. Automatically execute generated SELECT query & populate existing Table results section
    if (typeof SqlEditor !== 'undefined' && typeof SqlEditor.executeSql === 'function') {
      await SqlEditor.executeSql(generatedSql, { dbname: activeDb });
    } else {
      try {
        const res = await PG.apiPost('/api/execute', { sql: generatedSql, dbname: activeDb });
        if (res.status === 'ok' && res.result) {
          DataGrid.render(res.result, 'gridContainer');
          document.querySelectorAll('[data-result-tab]').forEach(t => t.classList.toggle('active', t.getAttribute('data-result-tab') === 'grid'));
          document.querySelectorAll('.result-view').forEach(v => v.classList.toggle('active', v.getAttribute('data-result-view') === 'grid'));
          const statusRows = document.getElementById('statusRows');
          if (statusRows) statusRows.textContent = `${res.result.rows?.length || 0} rows`;
        } else {
          Notify.error(res.error || 'Failed to execute table query');
        }
      } catch (e) {
        Notify.error(String(e));
      }
    }

    // 6. Lazy-expand column info inside tree node if not already loaded
    if (childWrap && el && !el.classList.contains('expanded')) {
      _toggleLazy(el, childWrap, () => _loadTableColumns(item, activeDb, childWrap));
    }
  }

  async function _loadTableColumns(item, dbname, childWrap) {
    childWrap.innerHTML = '<div class="tree-loading-line"><i class="bi bi-hourglass-split spin"></i></div>';
    try {
      const r = await PG.apiGet('/api/table_children', { dbname, schema: item._schema || 'public', table: item.name });
      childWrap.innerHTML = '';
      if (r.status !== 'ok') { childWrap.innerHTML = `<div class="tree-hint error">${_esc(r.error || 'Error')}</div>`; return; }

      // Columns
      if (r.columns?.length) {
        childWrap.appendChild(_sectionHeader(`Columns (${r.columns.length})`));
        r.columns.forEach(col => {
          childWrap.appendChild(_leafNode(
            `${col.name}  ${col.type || ''}${col.nullable === 'NO' ? ' ✕' : ''}`,
            'column', null));
        });
      }
      // Constraints
      if (r.constraints?.length) {
        childWrap.appendChild(_sectionHeader(`Constraints (${r.constraints.length})`));
        r.constraints.forEach(c => childWrap.appendChild(_leafNode(c.name, 'constraint', null)));
      }
      // Indexes
      if (r.indexes?.length) {
        childWrap.appendChild(_sectionHeader(`Indexes (${r.indexes.length})`));
        r.indexes.forEach(i => childWrap.appendChild(_leafNode(i.name, 'index', null)));
      }
      // Rules
      if (r.rules?.length) {
        childWrap.appendChild(_sectionHeader(`Rules (${r.rules.length})`));
        r.rules.forEach(rl => childWrap.appendChild(_leafNode(rl.name, 'rule', null)));
      }
      // Triggers
      if (r.triggers?.length) {
        childWrap.appendChild(_sectionHeader(`Triggers (${r.triggers.length})`));
        r.triggers.forEach(tr => childWrap.appendChild(_leafNode(tr.name, 'trigger', null)));
      }
      // Policies
      if (r.policies?.length) {
        childWrap.appendChild(_sectionHeader(`Policies (${r.policies.length})`));
        r.policies.forEach(p => childWrap.appendChild(_leafNode(p.name, 'policy', null)));
      }
    } catch (e) {
      childWrap.innerHTML = `<div class="tree-hint error">${_esc(String(e))}</div>`;
    }
  }

  /* ── Extension leaf (click/double-click → show DDL) ──── */
  function _makeExtensionLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type   = 'extension';
    el.dataset.name   = item.name;
    el.dataset.dbname = dbname;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;
    label.style.cursor = 'pointer';

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    caret.style.visibility = 'hidden';
    const icon   = _mkEl('i', 'bi bi-puzzle-fill tree-icon tree-icon-extension');
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const showDef = async () => {
      _selectNode(label, el);
      try {
        const r = await PG.apiGet('/api/extension_def', { dbname, name: item.name });
        const ddl = r.definition || '';
        if (r.status === 'ok' && ddl && typeof openWorkspaceDocument === 'function') {
          openWorkspaceDocument({ id: `ext:${item.name}`, title: `${item.name}.sql`, content: ddl, language: 'sql', readOnly: true, iconClass: 'bi-puzzle-fill' });
        } else {
          Notify.info(`Extension "${item.name}" (version: ${item._version || 'unknown'})`);
        }
      } catch (e) { Notify.error(String(e)); }
    };

    label.addEventListener('click', () => _selectNode(label, el));
    label.addEventListener('dblclick', showDef);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') showDef(); });
    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _selectNode(label, el);
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'View Definition', icon: 'bi-code-square', fn: showDef },
        { sep: true },
        { label: 'Drop Extension…', icon: 'bi-trash-fill', fn: async () => {
          if (!confirm(`Drop Extension "${item.name}"?`)) return;
          let r = await PG.apiPost('/api/run_sql', { sql: `DROP EXTENSION "${item.name}"`, dbname });
          if (r.status !== 'ok' && r.error && (r.error.includes('depends on') || r.error.includes('dependent'))) {
            if (confirm(`Extension "${item.name}" has dependencies:\n\n${r.error}\n\nDo you want to DROP with CASCADE?`)) {
              r = await PG.apiPost('/api/run_sql', { sql: `DROP EXTENSION "${item.name}" CASCADE`, dbname });
            }
          }
          if (r.status === 'ok') { Notify.success(`Dropped extension "${item.name}"`); load(); }
          else Notify.error(r.error || 'Failed');
        }},
      ]);
    });
    return el;
  }

  /* ── FDW leaf ────────────────────────────────────────── */
  function _makeFdwLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type   = 'fdw';
    el.dataset.name   = item.name;
    el.dataset.dbname = dbname;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;
    label.style.cursor = 'pointer';

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    caret.style.visibility = 'hidden';
    const icon   = _mkEl('i', 'bi bi-box-arrow-up-right tree-icon tree-icon-extension');
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const showDef = async () => {
      _selectNode(label, el);
      try {
        const r = await PG.apiGet('/api/fdw_def', { dbname, name: item.name });
        const ddl = r.definition || '';
        if (r.status === 'ok' && ddl && typeof openWorkspaceDocument === 'function') {
          openWorkspaceDocument({ id: `fdw:${item.name}`, title: `${item.name}.sql`, content: ddl, language: 'sql', readOnly: true, iconClass: 'bi-box-arrow-up-right' });
        } else {
          Notify.info(`Foreign Data Wrapper "${item.name}"`);
        }
      } catch (e) { Notify.error(String(e)); }
    };

    label.addEventListener('click', () => _selectNode(label, el));
    label.addEventListener('dblclick', showDef);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') showDef(); });
    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _selectNode(label, el);
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'View Definition', icon: 'bi-code-square', fn: showDef },
        { sep: true },
        { label: 'Drop Foreign Data Wrapper…', icon: 'bi-trash-fill', fn: async () => {
          if (!confirm(`Drop Foreign Data Wrapper "${item.name}"?`)) return;
          let r = await PG.apiPost('/api/run_sql', { sql: `DROP FOREIGN DATA WRAPPER "${item.name}"`, dbname });
          if (r.status !== 'ok' && r.error && (r.error.includes('depends on') || r.error.includes('dependent'))) {
            if (confirm(`FDW "${item.name}" has dependencies:\n\n${r.error}\n\nDo you want to DROP with CASCADE?`)) {
              r = await PG.apiPost('/api/run_sql', { sql: `DROP FOREIGN DATA WRAPPER "${item.name}" CASCADE`, dbname });
            }
          }
          if (r.status === 'ok') { Notify.success(`Dropped FDW "${item.name}"`); load(); }
          else Notify.error(r.error || 'Failed');
        }},
      ]);
    });
    return el;
  }

  /* ── Language leaf ───────────────────────────────────── */
  function _makeLanguageLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type   = 'language';
    el.dataset.name   = item.name;
    el.dataset.dbname = dbname;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;
    label.style.cursor = 'pointer';

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    caret.style.visibility = 'hidden';
    const icon   = _mkEl('i', 'bi bi-code-slash tree-icon tree-icon-function');
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const showDef = async () => {
      _selectNode(label, el);
      try {
        const r = await PG.apiGet('/api/language_def', { dbname, name: item.name });
        const ddl = r.definition || '';
        if (r.status === 'ok' && ddl && typeof openWorkspaceDocument === 'function') {
          openWorkspaceDocument({ id: `lang:${item.name}`, title: `${item.name}.sql`, content: ddl, language: 'sql', readOnly: true, iconClass: 'bi-code-slash' });
        } else {
          Notify.info(`Language "${item.name}"`);
        }
      } catch (e) { Notify.error(String(e)); }
    };

    label.addEventListener('click', () => _selectNode(label, el));
    label.addEventListener('dblclick', showDef);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') showDef(); });
    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _selectNode(label, el);
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'View Definition', icon: 'bi-code-square', fn: showDef },
        { sep: true },
        { label: 'Drop Language…', icon: 'bi-trash-fill', fn: async () => {
          if (!confirm(`Drop Language "${item.name}"?`)) return;
          let r = await PG.apiPost('/api/run_sql', { sql: `DROP PROCEDURAL LANGUAGE "${item.name}"`, dbname });
          if (r.status !== 'ok' && r.error && (r.error.includes('depends on') || r.error.includes('dependent'))) {
            if (confirm(`Language "${item.name}" has dependencies:\n\n${r.error}\n\nDo you want to DROP with CASCADE?`)) {
              r = await PG.apiPost('/api/run_sql', { sql: `DROP PROCEDURAL LANGUAGE "${item.name}" CASCADE`, dbname });
            }
          }
          if (r.status === 'ok') { Notify.success(`Dropped Language "${item.name}"`); load(); }
          else Notify.error(r.error || 'Failed');
        }},
      ]);
    });
    return el;
  }

  /* ── Generic node factory ────────────────────────────── */
  function _makeNodeFromItem(item, dbname) {
    item._dbname = item._dbname || dbname;
    // Folders and schemas are always expandable, even when empty
    if (item.type === 'folder' || item.type === 'schema') return _makeEagerFolder(item, dbname);
    // Tables: non-expandable leaf (shows table name only, no caret, no child metadata)
    if (item.type === 'table') return _makeTableLeaf(item, dbname);
    // Views: lazy-expandable (loads columns on click)
    if (item.type === 'view')  return _makeLazyLeaf(item, dbname);
    // Functions, procedures: interactive leaf (shows DDL)
    if (item.type === 'function' || item.type === 'procedure') return _makeFunctionLeaf(item, dbname);
    // Triggers: interactive leaf (shows DDL)
    if (item.type === 'trigger') return _makeTriggerLeaf(item, dbname);
    // Extensions, FDWs, Languages: interactive leaf (shows DDL)
    if (item.type === 'extension') return _makeExtensionLeaf(item, dbname);
    if (item.type === 'fdw')       return _makeFdwLeaf(item, dbname);
    if (item.type === 'language')  return _makeLanguageLeaf(item, dbname);
    // Fallback leaf
    return _leafNode(item.name, item.type, item);
  }

  /* ── Category icon helpers ───────────────────────────── */
  function _categoryIconClass(folderName) {
    return ({
      'Aggregates':             'bi-calculator',
      'Collations':             'bi-translate',
      'Domains':                'bi-bounding-box-circles',
      'FTS Configurations':     'bi-card-text',
      'FTS Dictionaries':        'bi-book',
      'FTS Parsers':             'bi-code-square',
      'FTS Templates':           'bi-file-earmark-code',
      'Foreign Tables':         'bi-table',
      'Functions':              'bi-braces',
      'Materialized Views':     'bi-eye-slash-fill',
      'Operators':              'bi-asterisk',
      'Procedures':             'bi-gear-wide-connected',
      'Sequences':              'bi-arrow-repeat',
      'Tables':                 'bi-table',
      'Trigger Functions':      'bi-lightning',
      'Types':                  'bi-input-cursor-text',
      'Views':                  'bi-eye-fill',
      'Triggers':               'bi-lightning-fill',
      'Extensions':             'bi-puzzle-fill',
      'Schemas':                'bi-diagram-3-fill',
      'Catalogs':               'bi-journals',
      'Foreign Data Wrappers':  'bi-box-arrow-up-right',
      'Foreign Servers':        'bi-hdd-stack',
      'Languages':              'bi-code-slash',
      'Publications':           'bi-journal-arrow-up',
      'Subscriptions':          'bi-journal-arrow-down',
      'Indexes':                'bi-sort-alpha-down',
      'Constraints':            'bi-shield-check',
      'Rules':                  'bi-sliders',
      'Policies':               'bi-shield-lock',
    })[folderName] || 'bi-folder-fill';
  }
  function _categoryColorClass(folderName) {
    return ({
      'Tables':                 'tree-icon-table',
      'Foreign Tables':         'tree-icon-table',
      'Views':                  'tree-icon-view',
      'Materialized Views':     'tree-icon-view',
      'Functions':              'tree-icon-function',
      'Procedures':             'tree-icon-procedure',
      'Trigger Functions':      'tree-icon-trigger',
      'Triggers':               'tree-icon-trigger',
      'Sequences':              'tree-icon-sequence',
      'Extensions':             'tree-icon-extension',
      'Schemas':                'tree-icon-schema',
      'Catalogs':               'tree-icon-schema',
      'Types':                  'tree-icon-type',
      'Domains':                'tree-icon-type',
      'Collations':             'tree-icon-type',
      'FTS Configurations':     'tree-icon-function',
      'FTS Dictionaries':        'tree-icon-function',
      'FTS Parsers':             'tree-icon-function',
      'FTS Templates':           'tree-icon-function',
      'Aggregates':             'tree-icon-function',
      'Operators':              'tree-icon-function',
      'Foreign Data Wrappers':  'tree-icon-extension',
      'Foreign Servers':        'tree-icon-server',
      'Languages':              'tree-icon-function',
      'Publications':           'tree-icon-view',
      'Subscriptions':          'tree-icon-view',
    })[folderName] || 'tree-icon-folder';
  }

  function _makeEagerFolder(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node';
    el.dataset.type = item.type || 'folder';
    el.dataset.name = item.name;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    // Use category-specific icon for named folders (Tables, Functions, etc.)
    const ic = item.type === 'folder' ? _categoryIconClass(item.name) : _iconClass(item.type);
    const cc = item.type === 'folder' ? _categoryColorClass(item.name) : _iconColorClass(item.type);
    const icon   = _mkEl('i', `bi ${ic} tree-icon ${cc}`);
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const childWrap = document.createElement('div');
    childWrap.className = 'children';
    const kids = Array.isArray(item.children) ? item.children : [];
    kids.forEach(ch => {
      ch._dbname  = dbname;
      ch._schema  = item.type === 'schema' ? item.name : (item._schema || ch._schema);
      childWrap.appendChild(_makeNodeFromItem(ch, dbname));
    });
    if (!kids.length) {
      const empty = document.createElement('div');
      empty.className = 'tree-loading-line';
      empty.style.color = 'var(--text-muted)';
      empty.textContent = '(empty)';
      childWrap.appendChild(empty);
    }
    el.appendChild(childWrap);

    label.addEventListener('click', () => {
      _selectNode(label, el);
      _toggleExpanded(el);
      _saveExpanded();
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });

    if (_expandedPaths.has(el.dataset.name)) el.classList.add('expanded');
    return el;
  }

  /* ── Function / Procedure leaf (click → show DDL) ────── */
  function _makeFunctionLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type  = item.type;
    el.dataset.name  = item.name;
    el.dataset.dbname = dbname;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;
    label.style.cursor = 'pointer';

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    caret.style.visibility = 'hidden';
    const icon   = _mkEl('i', `bi ${_iconClass(item.type)} tree-icon ${_iconColorClass(item.type)}`);
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const schema = item._schema || 'public';
    const baseName = item.name.replace(/\(.*\)$/, '');

    label.addEventListener('click', async () => {
      document.querySelectorAll('.tree-node.active').forEach(n => n.classList.remove('active'));
      el.classList.add('active');
      try {
        const r = await PG.apiGet('/api/function_def', { dbname, schema, function: baseName });
        const ddl = r.definition || r.def || '';
        if (r.status === 'ok' && ddl) {
          if (typeof window.openWorkspaceDocument === 'function')
            window.openWorkspaceDocument({ id: `fn:${schema}.${item.name}`, title: `${item.name}.sql`, content: ddl, language: 'sql', readOnly: true, iconClass: 'bi-braces' });
        } else {
          Notify.error(r.error || 'No definition found');
        }
      } catch (e) { Notify.error(String(e)); }
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });
    label.addEventListener('contextmenu', e => {
      e.preventDefault();
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'View Definition', icon: 'bi-braces', fn: () => label.click() },
        { sep: true },
        { label: `Drop ${item.type}…`, icon: 'bi-trash-fill', fn: async () => {
          if (!confirm(`Drop ${item.type} "${schema}"."${item.name}"?`)) return;
          const r = await PG.apiPost('/api/run_sql', { sql: `DROP ${item.type.toUpperCase()} IF EXISTS "${schema}"."${baseName}" CASCADE`, dbname });
          if (r.status === 'ok') { Notify.success(`Dropped ${item.name}`); load(); }
          else Notify.error(r.error || 'Failed');
        }},
      ]);
    });
    return el;
  }

  /* ── Trigger leaf (click → show DDL) ────────────────── */
  function _makeTriggerLeaf(item, dbname) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type  = 'trigger';
    el.dataset.name  = item.name;
    el.dataset.dbname = dbname;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;
    label.style.cursor = 'pointer';

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    caret.style.visibility = 'hidden';
    const icon   = _mkEl('i', `bi bi-lightning-fill tree-icon tree-icon-trigger`);
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = item.name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const schema = item._schema || 'public';

    label.addEventListener('click', async () => {
      document.querySelectorAll('.tree-node.active').forEach(n => n.classList.remove('active'));
      el.classList.add('active');
      try {
        const r = await PG.apiGet('/api/trigger_def', { dbname, schema, name: item.name });
        const ddl = r.def || r.definition || '';
        if (r.status === 'ok' && ddl) {
          if (typeof window.openWorkspaceDocument === 'function')
            window.openWorkspaceDocument({ id: `trig:${schema}.${item.name}`, title: `${item.name}.sql`, content: ddl, language: 'sql', readOnly: true, iconClass: 'bi-lightning-fill' });
        } else {
          Notify.error(r.error || 'No definition found');
        }
      } catch (e) { Notify.error(String(e)); }
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });
    return el;
  }

  /* ── Lazy folder helper ──────────────────────────────── */
  function _makeLazyFolder(name, iconClass, colorClass, loader) {
    const el = document.createElement('div');
    el.className = 'tree-node';
    el.dataset.type = 'folder';
    el.dataset.name = name;

    const label = document.createElement('div');
    label.className = 'label-row';
    label.tabIndex  = 0;

    const caret  = _mkEl('i', 'bi bi-chevron-right tree-caret');
    const icon   = _mkEl('i', `bi ${iconClass} tree-icon ${colorClass}`);
    const nameEl = _mkEl('span', 'tree-label');
    nameEl.textContent = name;
    label.append(caret, icon, nameEl);
    el.appendChild(label);

    const childWrap = document.createElement('div');
    childWrap.className = 'children';
    el.appendChild(childWrap);

    caret.addEventListener('click', e => {
      e.stopPropagation();
      _selectNode(label, el);
      _toggleLazy(el, childWrap, loader);
    });

    label.addEventListener('click', () => {
      _selectNode(label, el);
      _toggleLazy(el, childWrap, loader);
    });
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') label.click(); });
    return el;
  }

  /* ── Tree state helpers ──────────────────────────────── */
  function _toggleExpanded(el) {
    const exp = el.classList.toggle('expanded');
    if (exp) _expandedPaths.add(el.dataset.name);
    else     _expandedPaths.delete(el.dataset.name);
    _saveExpanded();
  }

  function _expandNode(el) {
    el.classList.add('expanded');
    if (el.dataset.name) _expandedPaths.add(el.dataset.name);
  }

  function _toggleLazy(el, childWrap, loader) {
    const nowExp = el.classList.toggle('expanded');
    if (nowExp) _expandedPaths.add(el.dataset.name);
    else        _expandedPaths.delete(el.dataset.name);
    _saveExpanded();

    if (nowExp && !el._loaded) {
      el._loaded = true;
      loader(childWrap);
    }
  }

  /* ── Action Handlers ───────────────────────────────────── */
  function _actionRefresh(node, row) {
    if (node) {
      node._loaded = false;
      node.classList.remove('expanded');
      _expandedPaths.delete(node.dataset.name);
      const label = row || node.querySelector('.label-row');
      if (label) label.click();
    } else {
      load();
    }
    Notify.info('Refreshed tree node');
  }

  function _actionSearchObjects() {
    if (typeof Panels !== 'undefined' && typeof Panels.switchSidebarPanel === 'function') {
      Panels.switchSidebarPanel('search');
    }
    const input = document.getElementById('globalSearchInput') || document.getElementById('treeFilterInput');
    if (input) {
      input.focus();
      if (input.select) input.select();
    }
  }

  function _actionPsqlTool(dbname) {
    const db = dbname || PG.AppState.dbname || 'postgres';
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `psql:${db}`,
        title: `PSQL (${db})`,
        content: `-- PSQL Interactive Tool Connected to [${db}]\n-- Type \\? for help, \\d for tables\n\nSELECT current_database(), current_user;\n`,
        language: 'sql',
        readOnly: false,
        iconClass: 'bi-terminal-fill'
      });
    }
    Notify.info(`Opened PSQL Tool for database "${db}"`);
  }

  function _actionQueryTool(dbname, schema) {
    const db = dbname || PG.AppState.dbname || 'postgres';
    const s = schema || 'public';
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `query:${db}`,
        title: `query_${db}.sql`,
        content: '',
        language: 'sql',
        readOnly: false,
        iconClass: 'bi-database'
      });
    } else if (typeof Panels !== 'undefined' && typeof Panels.setWorkspacePage === 'function') {
      Panels.setWorkspacePage('sql');
    }
  }

  function _actionCreate(objectType, schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';

    if (objectType === 'Procedures' && typeof document !== 'undefined' && document.getElementById('procModal')) {
      const modal = document.getElementById('procModal');
      document.getElementById('procDbName').value = db;
      document.getElementById('procEditor').value = `CREATE OR REPLACE PROCEDURE "${s}".new_procedure()\nLANGUAGE plpgsql\nAS $$\nBEGIN\n  -- Procedure body\nEND;\n$$;`;
      modal.hidden = false;
      return;
    }

    const templates = {
      'Aggregates': `CREATE AGGREGATE "${s}".my_aggregate (\n  sfunc = numeric_add,\n  stype = numeric\n);\n`,
      'Collations': `CREATE COLLATION "${s}".my_collation (\n  provider = icu,\n  locale = 'en-US'\n);\n`,
      'Domains': `CREATE DOMAIN "${s}".my_domain AS text\n  CHECK (VALUE IS NOT NULL);\n`,
      'FTS Configurations': `CREATE TEXT SEARCH CONFIGURATION "${s}".my_fts (COPY = english);\n`,
      'FTS Dictionaries': `CREATE TEXT SEARCH DICTIONARY "${s}".my_fts_dict (\n  TEMPLATE = simple\n);\n`,
      'FTS Parsers': `CREATE TEXT SEARCH PARSER "${s}".my_fts_parser (\n  START = prsd_start,\n  GETTOKEN = prsd_nexttoken,\n  END = prsd_end,\n  LEXTYPES = prsd_lextype\n);\n`,
      'FTS Templates': `CREATE TEXT SEARCH TEMPLATE "${s}".my_fts_template (\n  LEXIZE = dsimple_lexize\n);\n`,
      'Foreign Data Wrappers': `CREATE FOREIGN DATA WRAPPER my_fdw;\n`,
      'Functions': `CREATE OR REPLACE FUNCTION "${s}".my_function()\nRETURNS void\nLANGUAGE plpgsql\nAS $$\nBEGIN\n  -- Function body\nEND;\n$$;\n`,
      'Group Roles': `CREATE ROLE my_group_role WITH\n  NOLOGIN\n  NOSUPERUSER\n  INHERIT\n  NOCREATEDB\n  NOCREATEROLE;\n`,
      'Languages': `CREATE PROCEDURAL LANGUAGE my_language;\n`,
      'Materialized Views': `CREATE MATERIALIZED VIEW "${s}".my_matview AS\nSELECT 1 AS id;\n`,
      'Sequences': `CREATE SEQUENCE "${s}".my_sequence\n  INCREMENT 1\n  START 1;\n`,
      'Schemas': `CREATE SCHEMA my_schema;\n`,
      'Public': `CREATE TABLE "public".new_table (\n  id SERIAL PRIMARY KEY\n);\n`,
      'Tables': `CREATE TABLE "${s}".my_table (\n  id SERIAL PRIMARY KEY,\n  name VARCHAR(255),\n  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);\n`,
      'Types': `CREATE TYPE "${s}".my_type AS ENUM ('active', 'inactive', 'pending');\n`,
      'Views': `CREATE VIEW "${s}".my_view AS\nSELECT 1 AS id;\n`,
      'Extensions': `CREATE EXTENSION IF NOT EXISTS "uuid-ossp";\n`,
      'Event Triggers': `CREATE EVENT TRIGGER my_event_trigger\n  ON ddl_command_start\n  EXECUTE FUNCTION my_trigger_func();\n`,
      'Foreign Tables': `CREATE FOREIGN TABLE "${s}".my_foreign_table (\n  id integer\n) SERVER my_server;\n`,
      'Foreign Servers': `CREATE SERVER my_server\n  FOREIGN DATA WRAPPER fdw_name;\n`,
      'Procedures': `CREATE OR REPLACE PROCEDURE "${s}".my_procedure()\nLANGUAGE plpgsql\nAS $$\nBEGIN\n  -- Procedure body\nEND;\n$$;\n`
    };

    const sql = templates[objectType] || `CREATE ${objectType.toUpperCase()} new_object;\n`;
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `create:${objectType}:${Date.now()}`,
        title: `Create ${objectType}.sql`,
        content: sql,
        language: 'sql',
        readOnly: false,
        iconClass: 'bi-plus-circle'
      });
    }
  }

  function _actionGrantWizard(objectType, name, schema) {
    const s = schema || 'public';
    const obj = name ? `"${s}"."${name}"` : `ALL ${objectType.toUpperCase()} IN SCHEMA "${s}"`;
    const sql = `-- Grant Wizard for ${objectType} ${obj}\nGRANT ALL ON ${obj} TO postgres;\n`;
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `grant:${Date.now()}`,
        title: `Grant Wizard - ${objectType}.sql`,
        content: sql,
        language: 'sql',
        readOnly: false,
        iconClass: 'bi-shield-lock'
      });
    }
  }

  function _actionDrop(objectType, name, schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    if (!confirm(`Are you sure you want to DROP ${objectType} "${s}"."${name}"?`)) return;
    PG.apiPost('/api/run_sql', { sql: `DROP ${objectType.toUpperCase()} "${s}"."${name}" CASCADE;`, dbname: db })
      .then(r => {
        if (r.status === 'ok') {
          Notify.success(`Dropped ${objectType} "${name}"`);
          load();
        } else {
          Notify.error(r.error || `Failed to drop ${name}`);
        }
      })
      .catch(e => Notify.error(String(e)));
  }

  async function _actionTruncate(tableName, schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    const safeSchema = `"${s.replace(/"/g, '""')}"`;
    const safeTable = `"${tableName.replace(/"/g, '""')}"`;
    const sql = `TRUNCATE TABLE ${safeSchema}.${safeTable} RESTART IDENTITY CASCADE;`;
    try {
      const res = await PG.apiPost('/api/execute', { sql, dbname: db });
      if (res.status === 'ok') {
        Notify.success(`Truncated table "${tableName}"`);
        const bcDb = document.getElementById('bcDb');
        if (bcDb && bcDb.textContent.includes(tableName)) {
          DataGrid.render({ columns: [], rows: [] }, 'gridContainer');
          const statusRows = document.getElementById('statusRows');
          if (statusRows) statusRows.textContent = '0 rows';
        }
      } else {
        Notify.error(res.error || `Failed to truncate table "${tableName}"`);
      }
    } catch (e) {
      Notify.error(`Truncate failed: ${String(e)}`);
    }
  }

  async function _actionDeleteTable(tableName, schema, dbname, node) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    const safeSchema = `"${s.replace(/"/g, '""')}"`;
    const safeTable = `"${tableName.replace(/"/g, '""')}"`;
    const sql = `DROP TABLE IF EXISTS ${safeSchema}.${safeTable} CASCADE;`;
    try {
      const res = await PG.apiPost('/api/execute', { sql, dbname: db });
      if (res.status === 'ok') {
        Notify.success(`Deleted table "${tableName}"`);
        if (node && node.parentNode) {
          node.remove();
        }
        load();
      } else {
        Notify.error(res.error || `Failed to delete table "${tableName}"`);
      }
    } catch (e) {
      Notify.error(`Delete table failed: ${String(e)}`);
    }
  }

  async function _actionTableScript(tableName, schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    try {
      const r = await PG.apiGet('/api/table_def', { dbname: db, schema: s, table: tableName });
      const ddl = (r.status === 'ok' && r.ddl) ? r.ddl : `CREATE TABLE "${s}"."${tableName}" (\n  -- Table definition\n);\n`;

      if (typeof Panels !== 'undefined') {
        if (typeof Panels.setWorkspacePage === 'function') Panels.setWorkspacePage('sql');
        if (typeof Panels.activateWorkspaceDocument === 'function') Panels.activateWorkspaceDocument('query.sql');
      }
      const queryDoc = window.workspaceDocs?.get?.('query.sql');
      if (queryDoc) {
        queryDoc.content = ddl;
        queryDoc.meta = `${s}.${tableName}`;
      }
      if (window.editor && typeof window.editor.setValue === 'function') {
        window.editor.setValue(ddl);
      }
      Notify.success(`Loaded script for table "${tableName}"`);
    } catch (e) {
      Notify.error(`Failed to load script for "${tableName}": ${String(e)}`);
    }
  }

  function _actionCreateScript(schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    const sql = `-- CREATE Script for Schema "${s}"\nCREATE SCHEMA IF NOT EXISTS "${s}";\n`;
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `script:${s}:${Date.now()}`,
        title: `CREATE_${s}.sql`,
        content: sql,
        language: 'sql',
        readOnly: false,
        iconClass: 'bi-file-earmark-code'
      });
    }
  }

  function _actionErdForSchema(schema) {
    const s = schema || 'public';
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `erd:${s}`,
        title: `ERD (${s})`,
        content: `-- ERD Diagram for Schema "${s}"\n`,
        language: 'sql',
        readOnly: true,
        iconClass: 'bi-diagram-3'
      });
    }
  }

  function _actionMaintenance(schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `maint:${s}`,
        title: `Maintenance (${s}).sql`,
        content: `-- PostgreSQL Maintenance for Schema "${s}"\nVACUUM (VERBOSE, ANALYZE);\nREINDEX SCHEMA "${s}";\n`,
        language: 'sql',
        readOnly: false,
        iconClass: 'bi-wrench'
      });
    }
  }

  function _actionBackup(schema, dbname) {
    const s = schema || 'public';
    Notify.info(`Initiating Backup for schema "${s}"...`);
  }

  function _actionRestore(schema, dbname) {
    const s = schema || 'public';
    Notify.info(`Initiating Restore for schema "${s}"...`);
  }

  function _actionProperties(objectType, name, schema, dbname) {
    const s = schema || 'public';
    const db = dbname || PG.AppState.dbname || 'postgres';
    if (typeof openWorkspaceDocument === 'function') {
      openWorkspaceDocument({
        id: `props:${s}.${name || objectType}`,
        title: `Properties - ${name || objectType}`,
        content: `-- Properties for ${objectType} "${name || s}"\n-- Database: ${db}\n-- Schema: ${s}\n-- Owner: postgres\n`,
        language: 'sql',
        readOnly: true,
        iconClass: 'bi-info-circle'
      });
    }
  }

  /* ── Central PostgreSQL Context Menu Router ───────────── */
  function _handleTreeContextMenu(e, row, node) {
    const nodeType = node.dataset.type;
    const nodeName = node.dataset.name || '';
    const dbname   = node.dataset.dbname || PG.AppState.dbname || 'postgres';

    let schema = node.dataset.schema || 'public';
    const schemaNode = node.closest('.tree-node[data-type="schema"]');
    if (schemaNode) {
      schema = schemaNode.dataset.name || 'public';
    }

    // 1. Server Node
    if (nodeType === 'server') {
      const isConn = node.classList.contains('sv-connected');
      const sv = node._svData || { id: node.dataset.serverId || '', label: nodeName, host: node.dataset.host || 'localhost', port: parseInt(node.dataset.port || 5432, 10), user: node.dataset.user || 'postgres', dbname };
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Register', icon: 'bi-plus-circle', fn: () => Servers.openModal(sv) },
        { sep: true },
        { label: 'Refresh', icon: 'bi-arrow-clockwise', shortcut: 'F5', fn: () => _actionRefresh(node, row) },
        { label: 'Properties', icon: 'bi-info-circle', shortcut: 'Alt+Shift+E', fn: () => Servers.openProperties(sv, isConn) },
      ]);
      return;
    }

    // 2. Group Node (Servers)
    if (nodeType === 'group') {
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Create Server', icon: 'bi-plus-circle-fill', fn: () => Servers.openModal() },
        { sep: true },
        { label: 'Refresh', icon: 'bi-arrow-clockwise', shortcut: 'F5', fn: () => load() },
      ]);
      return;
    }

    // 3. Database Node
    if (nodeType === 'database') {
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Query Tool', icon: 'bi-terminal-fill', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(nodeName) },
        { sep: true },
        { label: 'Refresh', icon: 'bi-arrow-clockwise', shortcut: 'F5', fn: () => _actionRefresh(node, row) },
        { sep: true },
        { label: 'Drop Database…', icon: 'bi-trash-fill', shortcut: 'Alt+Shift+D', fn: () => _dropDatabase(nodeName) },
      ]);
      return;
    }

    // 4. Schema Node
    if (nodeType === 'schema') {
      if (nodeName.toLowerCase() === 'public') {
        // 17. Public Schema
        _showCtxMenu(e.pageX, e.pageY, [
          { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate('Public', 'public', dbname) },
          { label: 'Drop', icon: 'bi-trash-fill', shortcut: 'Alt+Shift+D', fn: () => _actionDrop('Schema', 'public', 'public', dbname) },
          { label: 'Refresh', icon: 'bi-arrow-clockwise', shortcut: 'F5', fn: () => _actionRefresh(node, row) },
          { label: 'Restore', icon: 'bi-box-arrow-in-down', fn: () => _actionRestore('public', dbname) },
          { label: 'Backup', icon: 'bi-box-arrow-up', fn: () => _actionBackup('public', dbname) },
          { label: 'CREATE Script', icon: 'bi-file-earmark-code', fn: () => _actionCreateScript('public', dbname) },
          { label: 'ERD For Schema', icon: 'bi-diagram-3', fn: () => _actionErdForSchema('public') },
          { label: 'Maintenance...', icon: 'bi-wrench', fn: () => _actionMaintenance('public', dbname) },
          { label: 'Grant Wizard', icon: 'bi-shield-lock', fn: () => _actionGrantWizard('Schema', 'public', 'public') },
          { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
          { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
          { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, 'public') },
          { label: 'Properties...', icon: 'bi-info-circle', shortcut: 'Alt+Shift+E', fn: () => _actionProperties('Schema', 'public', 'public', dbname) },
        ]);
        return;
      } else {
        // 16. Generic Schemas
        _showCtxMenu(e.pageX, e.pageY, [
          { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate('Schemas', nodeName, dbname) },
          { label: 'Refresh', icon: 'bi-arrow-clockwise', shortcut: 'F5', fn: () => _actionRefresh(node, row) },
          { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
          { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
          { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, nodeName) },
        ]);
        return;
      }
    }

    // 5. Individual Table
    if (nodeType === 'table') {
      // 19. Individual Table
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'Reload', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
        { label: 'Truncate', icon: 'bi-x-circle', fn: () => _actionTruncate(nodeName, schema, dbname) },
        { label: 'Delete Table', icon: 'bi-trash-fill', fn: () => _actionDeleteTable(nodeName, schema, dbname, node) },
        { label: 'Script', icon: 'bi-plus-circle', fn: () => _actionTableScript(nodeName, schema, dbname) },
        { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
      ]);
      return;
    }

    // 6. Individual View
    if (nodeType === 'view') {
      _showCtxMenu(e.pageX, e.pageY, [
        { label: 'View/Edit Rows', icon: 'bi-table', fn: () => _onTableClick({ name: nodeName, type: 'view', _schema: schema }, dbname, node, node.querySelector('.children') || document.createElement('div')) },
        { label: 'View DDL', icon: 'bi-code-square', fn: async () => {
          const r = await PG.apiGet('/api/table_def', { dbname, schema, table: nodeName });
          if (r.status === 'ok' && typeof openWorkspaceDocument === 'function')
            openWorkspaceDocument({ id: `ddl:${schema}.${nodeName}`, title: `${nodeName}.sql`, content: r.ddl || '', language: 'sql', readOnly: true, iconClass: 'bi-code-square' });
        }},
        { sep: true },
        { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
        { label: 'Drop View…', icon: 'bi-trash-fill', shortcut: 'Alt+Shift+D', fn: () => _actionDrop('View', nodeName, schema, dbname) }
      ]);
      return;
    }

    // 7. Folders
    if (nodeType === 'folder') {
      switch (nodeName) {
        case 'Aggregates':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Refresh', icon: 'bi-arrow-clockwise', shortcut: 'F5', fn: () => _actionRefresh(node, row) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Catalogs':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Collations':
        case 'Domains':
        case 'FTS Configurations':
        case 'FTS Dictionaries':
        case 'FTS Parsers':
        case 'FTS Templates':
        case 'Foreign Data Wrappers':
        case 'Languages':
        case 'Types':
        case 'Extensions':
        case 'Event Triggers':
        case 'Foreign Tables':
        case 'Foreign Servers':
        case 'Procedures':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate(nodeName, schema, dbname) },
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Functions':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate('Functions', schema, dbname) },
            { label: 'Grant Wizard', icon: 'bi-shield-lock', fn: () => _actionGrantWizard('Functions', '', schema) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Group Roles':
        case 'Login/Group Roles':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate('Group Roles', schema, dbname) },
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Grant Wizard', icon: 'bi-shield-lock', fn: () => _actionGrantWizard('Group Roles', '', schema) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Materialized Views':
        case 'Views':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate(nodeName, schema, dbname) },
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Grant Wizard', icon: 'bi-shield-lock', fn: () => _actionGrantWizard(nodeName, '', schema) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Operators':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Sequences':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create →', icon: 'bi-plus-circle', fn: () => _actionCreate('Sequences', schema, dbname) },
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Grant Wizard', icon: 'bi-shield-lock', fn: () => _actionGrantWizard('Sequences', '', schema) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Schemas':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate('Schemas', schema, dbname) },
            { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
            { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;

        case 'Tables':
          _showCtxMenu(e.pageX, e.pageY, [
            { label: 'Reload', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
            { label: 'Truncate', icon: 'bi-x-circle', fn: () => _actionTruncate('tables', schema, dbname) },
            { label: 'Create', icon: 'bi-plus-circle', fn: () => _actionCreate('Tables', schema, dbname) },
            { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
          ]);
          return;
      }
    }

    // Default object context menu fallback
    _showCtxMenu(e.pageX, e.pageY, [
      { label: 'Refresh', icon: 'bi-arrow-clockwise', fn: () => _actionRefresh(node, row) },
      { label: 'Search Objects...', icon: 'bi-search', shortcut: 'Alt+Shift+S', fn: () => _actionSearchObjects() },
      { label: 'PSQL Tool', icon: 'bi-terminal', fn: () => _actionPsqlTool(dbname) },
      { label: 'Query Tool', icon: 'bi-code-square', shortcut: 'Alt+Shift+Q', fn: () => _actionQueryTool(dbname, schema) },
      { sep: true },
      { label: `Drop ${nodeType}…`, icon: 'bi-trash-fill', shortcut: 'Alt+Shift+D', fn: () => _actionDrop(nodeType, nodeName, schema, dbname) }
    ]);
  }

  /* ── Context menu renderer ───────────────────────────── */
  function _showCtxMenu(x, y, items) {
    const menu = document.getElementById('ctxMenu');
    if (!menu) return;
    menu.className = 'context-menu ctx-menu';
    menu.innerHTML = '';
    menu.style.display = 'block';
    menu.style.zIndex = '99999';
    menu.removeAttribute('hidden');

    items.forEach(item => {
      if (item.sep) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        menu.appendChild(sep);
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      let iconHtml = item.icon ? `<i class="bi ${item.icon}"></i> ` : '<i class="bi bi-circle" style="opacity:0"></i> ';
      let labelText = item.label;
      let isArrowSubmenu = false;
      if (labelText === 'Create →') {
        labelText = 'Create';
        isArrowSubmenu = true;
      }
      let html = `${iconHtml}<span>${_esc(labelText)}</span>`;
      if (isArrowSubmenu) {
        html += `<span class="ctx-shortcut">→</span>`;
      } else if (item.shortcut) {
        html += `<span class="ctx-shortcut">${_esc(item.shortcut)}</span>`;
      }
      btn.innerHTML = html;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        _hideCtxMenu();
        if (typeof item.fn === 'function') item.fn();
      });
      menu.appendChild(btn);
    });

    // Viewport overflow boundary check
    const menuWidth  = menu.offsetWidth || 190;
    const menuHeight = menu.offsetHeight || 220;
    const winWidth   = window.innerWidth;
    const winHeight  = window.innerHeight;

    if (x + menuWidth > winWidth)   x = Math.max(10, winWidth - menuWidth - 10);
    if (y + menuHeight > winHeight) y = Math.max(10, winHeight - menuHeight - 10);

    menu.style.left = x + 'px';
    menu.style.top  = y + 'px';

    const onDocClick = (e) => {
      if (!menu.contains(e.target)) {
        _hideCtxMenu();
        document.removeEventListener('click', onDocClick);
      }
    };
    setTimeout(() => document.addEventListener('click', onDocClick), 10);
  }

  function _hideCtxMenu() {
    const menu = document.getElementById('ctxMenu');
    if (menu) menu.style.display = 'none';
    if (_lastFocusedLabelRow) {
      try { _lastFocusedLabelRow.focus(); } catch (_) {}
    }
  }

  function _tableCtxMenu(x, y, item, dbname) {
    const schema = item._schema || 'public';
    const kind = item.type === 'view' ? 'VIEW' : 'TABLE';
    _showCtxMenu(x, y, [
      { label: 'View/Edit Rows', icon: 'bi-table', fn: () => _onTableClick(item, dbname, document.querySelector(`.tree-node[data-name="${item.name}"][data-type="${item.type}"]`) || {}, document.createElement('div')) },
      { label: 'View DDL', icon: 'bi-code-square', fn: async () => {
        const r = await PG.apiGet('/api/table_def', { dbname, schema, table: item.name });
        if (r.status === 'ok' && typeof openWorkspaceDocument === 'function')
          openWorkspaceDocument({ id: `ddl:${schema}.${item.name}`, title: `${item.name}.sql`, content: r.ddl || '', language: 'sql', readOnly: true, iconClass: 'bi-code-square' });
      }},
      { sep: true },
      { label: 'SELECT 100 rows', icon: 'bi-play-fill', fn: () => {
        if (window.editor) window.editor.setValue(`SELECT * FROM "${schema}"."${item.name}" LIMIT 100;\n`);
      }},
      { sep: true },
      { label: `Drop ${item.type}…`, icon: 'bi-trash-fill', fn: async () => {
        if (!confirm(`Drop ${item.type} "${schema}"."${item.name}"?`)) return;
        let r = await PG.apiPost('/api/run_sql', { sql: `DROP ${kind} "${schema}"."${item.name}"`, dbname });
        if (r.status !== 'ok' && r.error && (r.error.includes('depends on') || r.error.includes('dependent'))) {
          if (confirm(`Object "${schema}.${item.name}" has dependencies:\n\n${r.error}\n\nDo you want to DROP with CASCADE?`)) {
            r = await PG.apiPost('/api/run_sql', { sql: `DROP ${kind} "${schema}"."${item.name}" CASCADE`, dbname });
          }
        }
        if (r.status === 'ok') { Notify.success(`Dropped ${item.name}`); load(); }
        else Notify.error(r.error || 'Failed');
      }},
    ]);
  }

  /* ── Create Database modal ───────────────────────────── */
  function _openCreateDbModal(sv) {
    const modal = document.getElementById('createDbModal');
    if (!modal) return;
    document.getElementById('newDbName').value  = '';
    document.getElementById('newDbOwner').value = '';
    document.getElementById('createDbStatus').textContent = '';

    modal.hidden = false;
    modal.classList.add('open');

    document.getElementById('createDbCancelBtn').onclick = () => { modal.hidden = true; modal.classList.remove('open'); };
    document.getElementById('createDbBtn').onclick = async () => {
      const dbname = document.getElementById('newDbName').value.trim();
      if (!dbname) { document.getElementById('createDbStatus').textContent = 'Database name is required.'; return; }
      const btn = document.getElementById('createDbBtn');
      btn.disabled = true;
      try {
        const r = await PG.apiPost('/api/create_database', { dbname, owner: document.getElementById('newDbOwner').value.trim(), server_id: sv?.id || null });
        if (r.status === 'ok') {
          Notify.success(`Database "${dbname}" created`);
          modal.hidden = true; modal.classList.remove('open');
          // Reload tree
          load();
        } else {
          document.getElementById('createDbStatus').textContent = r.error || 'Failed';
        }
      } catch (e) { document.getElementById('createDbStatus').textContent = String(e); }
      btn.disabled = false;
    };
    modal.onclick = e => { if (e.target === modal) { modal.hidden = true; modal.classList.remove('open'); } };
  }

  async function _dropDatabase(dbname) {
    if (!confirm(`Drop database "${dbname}"? This CANNOT be undone.`)) return;
    const r = await PG.apiPost('/api/drop_database', { dbname });
    if (r.status === 'ok') { Notify.success(`Dropped "${dbname}"`); load(); }
    else Notify.error(r.error || 'Failed');
  }

  /* ── Leaf / section helpers ──────────────────────────── */
  function _leafNode(name, type, item) {
    const el = document.createElement('div');
    el.className = 'tree-node tree-leaf';
    el.dataset.type = type;
    el.dataset.name = name;
    el.innerHTML = `<div class="label-row" tabindex="0">
      <i class="bi bi-chevron-right tree-caret" style="visibility:hidden"></i>
      <i class="bi ${_iconClass(type)} tree-icon ${_iconColorClass(type)}"></i>
      <span class="tree-label">${_esc(name)}</span>
    </div>`;
    const label = el.querySelector('.label-row');
    if (label) {
      label.addEventListener('click', () => _selectNode(label, el));
    }
    return el;
  }

  function _sectionHeader(text) {
    const el = document.createElement('div');
    el.className = 'tree-section-hdr';
    el.textContent = text;
    return el;
  }

  /* ── Icon helpers ────────────────────────────────────── */
  function _iconClass(type) {
    return ({
      server:           'bi-hdd-network-fill',
      database:         'bi-database-fill',
      schema:           'bi-diagram-3-fill',
      folder:           'bi-folder-fill',
      table:            'bi-table',
      view:             'bi-eye-fill',
      function:         'bi-braces',
      procedure:        'bi-gear-wide-connected',
      trigger:          'bi-lightning-fill',
      sequence:         'bi-arrow-repeat',
      extension:        'bi-puzzle-fill',
      type:             'bi-input-cursor-text',
      domain:           'bi-bounding-box-circles',
      fdw:              'bi-box-arrow-up-right',
      foreign_server:   'bi-hdd-stack',
      language:         'bi-code-slash',
      publication:      'bi-journal-arrow-up',
      subscription:     'bi-journal-arrow-down',
      column:           'bi-layout-three-columns',
      index:            'bi-sort-alpha-down',
      constraint:       'bi-shield-check',
      rule:             'bi-sliders',
      policy:           'bi-shield-lock',
      'login-role':     'bi-person-fill',
      'group-role':     'bi-people-fill',
      tablespace:       'bi-device-hdd',
    })[type] || 'bi-circle-fill';
  }

  function _iconColorClass(type) {
    return ({
      server:           'tree-icon-server',
      database:         'tree-icon-database',
      schema:           'tree-icon-schema',
      folder:           'tree-icon-folder',
      table:            'tree-icon-table',
      view:             'tree-icon-view',
      function:         'tree-icon-function',
      procedure:        'tree-icon-function',
      trigger:          'tree-icon-trigger',
      sequence:         'tree-icon-sequence',
      extension:        'tree-icon-extension',
      type:             'tree-icon-type',
      domain:           'tree-icon-type',
      column:           'tree-icon-column',
      'login-role':     'tree-icon-role',
      'group-role':     'tree-icon-role',
      tablespace:       'tree-icon-tablespace',
    })[type] || '';
  }

  function _mkEl(tag, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  }

  function _esc(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  return { init, load };
})();

// End of tree.js
