/**
 * Login/Group Roles Module - PostgreSQL Management UI
 * Independent module logic for handling 17 Login/Group Roles.
 */

// Structured data for all 17 PostgreSQL roles
let rolesData = [
  {
    name: "pg_checkpoint",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows executing CHECKPOINT commands on the server."
  },
  {
    name: "pg_create_subscription",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows creating logical replication subscriptions."
  },
  {
    name: "pg_database_owner",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Implicit role automatically granted to the owner of a database."
  },
  {
    name: "pg_execute_server_program",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows executing server-side programs via COPY or file functions."
  },
  {
    name: "pg_maintain",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows executing maintenance commands (VACUUM, ANALYZE, REINDEX, CLUSTER)."
  },
  {
    name: "pg_monitor",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Read-only access to server monitoring views and statistics."
  },
  {
    name: "pg_read_all_data",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Read-only access to all user data (tables, views, sequences)."
  },
  {
    name: "pg_read_all_settings",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Read-only access to all server configuration settings, including secret settings."
  },
  {
    name: "pg_read_all_stats",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Read-only access to all pg_stat_* views and statistics."
  },
  {
    name: "pg_read_server_files",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows reading files on the database server filesystem."
  },
  {
    name: "pg_signal_autovacuum_worker",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows sending signals to cancel or terminate autovacuum workers."
  },
  {
    name: "pg_signal_backend",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows sending signals to cancel queries or terminate server backend sessions."
  },
  {
    name: "pg_stat_scan_tables",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows reading table scan statistics."
  },
  {
    name: "pg_use_reserved_connections",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows using connection slots reserved via reserved_connections."
  },
  {
    name: "pg_write_all_data",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Write access to all user data (tables, views, sequences)."
  },
  {
    name: "pg_write_server_files",
    type: "Group Role",
    canLogin: false,
    superuser: false,
    createRole: false,
    createDb: false,
    replication: false,
    bypassRls: false,
    connLimit: -1,
    validUntil: "infinity",
    description: "Allows writing files on the database server filesystem."
  },
  {
    name: "postgres",
    type: "Login Role",
    canLogin: true,
    superuser: true,
    createRole: true,
    createDb: true,
    replication: true,
    bypassRls: true,
    connLimit: -1,
    validUntil: "infinity",
    description: "Default PostgreSQL administrative superuser login role."
  }
];

// Application state
const state = {
  expandedNodes: new Set(["node-servers", "node-pg18", "node-login-roles"]),
  selectedRoleId: "postgres",
  filterQuery: ""
};

// SVG Icon definitions
const icons = {
  group: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M7 14s-1 0-1-1 1-4 5-4 5 3 5 4-1 1-1 1H7zm4-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-5.784 6A2.238 2.238 0 0 1 5 13c0-1.355.68-2.75 1.936-3.72A6.325 6.325 0 0 0 5 9c-4 0-5 3-5 4s1 1 1 1h5.216zM4.5 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"/></svg>`,
  user: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M3 14s-1 0-1-1 1-4 6-4 6 3 6 4-1 1-1 1H3zm5-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/></svg>`
};

document.addEventListener("DOMContentLoaded", () => {
  initTree();
  initSearch();
  initTabs();
  fetchLiveRoles();
  renderSelectedRoleDetails();
});

/**
 * Fetch live roles from Flask backend if available
 */
async function fetchLiveRoles() {
  try {
    const res = await fetch('/api/roles');
    if (!res.ok) return;
    const data = await res.json();
    if (data.status === 'ok' && Array.isArray(data.roles) && data.roles.length > 0) {
      // Format roles from API if present
      const liveRoles = data.roles.map(r => ({
        name: r.rolname || r.name,
        type: r.type || (r.rolcanlogin || r.canLogin ? "Login Role" : "Group Role"),
        canLogin: r.rolcanlogin !== undefined ? Boolean(r.rolcanlogin) : Boolean(r.canLogin),
        superuser: r.rolsuper !== undefined ? Boolean(r.rolsuper) : Boolean(r.superuser),
        createRole: r.rolcreaterole !== undefined ? Boolean(r.rolcreaterole) : Boolean(r.createRole),
        createDb: r.rolcreatedb !== undefined ? Boolean(r.rolcreatedb) : Boolean(r.createDb),
        replication: r.rolreplication !== undefined ? Boolean(r.rolreplication) : Boolean(r.replication),
        bypassRls: r.rolbypassrls !== undefined ? Boolean(r.rolbypassrls) : Boolean(r.bypassRls),
        connLimit: r.connLimit !== undefined ? r.connLimit : -1,
        validUntil: r.validUntil || "infinity",
        description: r.description || `${r.rolname || r.name} role.`
      }));
      if (liveRoles.length > 0) {
        rolesData = liveRoles;
        renderRolesList();
        renderSelectedRoleDetails();
      }
    }
  } catch (e) {
    // Rely on static 17 roles fallback
  }

  // Update status label
  try {
    const statusRes = await fetch('/api/status');
    if (statusRes.ok) {
      const statusData = await statusRes.json();
      const label = document.getElementById('conn-status-label');
      if (label && statusData.connected) {
        label.textContent = `Connected to PostgreSQL (${statusData.host || 'localhost'}:${statusData.port || 5432})`;
      } else if (label) {
        label.textContent = 'Disconnected (Showing default system roles)';
      }
    }
  } catch (_) {}
}

/**
 * Initialize Object Explorer Tree event listeners & initial rendering
 */
function initTree() {
  const treeContainer = document.getElementById("tree-container");
  if (!treeContainer) return;

  // Handle tree click events (carets and row selections)
  treeContainer.addEventListener("click", (e) => {
    const row = e.target.closest(".tree-row");
    if (!row) return;

    const nodeId = row.dataset.nodeId;
    const isRole = row.dataset.isRole === "true";
    const roleName = row.dataset.roleName;

    // Caret click for expand/collapse
    if (e.target.closest(".caret")) {
      e.stopPropagation();
      toggleNode(nodeId);
      return;
    }

    // Role selection click
    if (isRole && roleName) {
      selectRole(roleName);
    } else {
      // Non-role node click toggles expansion
      toggleNode(nodeId);
    }
  });

  renderRolesList();
}

/**
 * Toggle node expanded state
 */
function toggleNode(nodeId) {
  if (!nodeId) return;

  const childrenContainer = document.getElementById(`children-${nodeId}`);
  const caret = document.getElementById(`caret-${nodeId}`);

  if (state.expandedNodes.has(nodeId)) {
    state.expandedNodes.delete(nodeId);
    if (childrenContainer) childrenContainer.classList.remove("expanded");
    if (caret) caret.classList.remove("expanded");
  } else {
    state.expandedNodes.add(nodeId);
    if (childrenContainer) childrenContainer.classList.add("expanded");
    if (caret) caret.classList.add("expanded");
  }
}

/**
 * Select role and highlight it
 */
function selectRole(roleName) {
  state.selectedRoleId = roleName;

  // Clear previous selections
  document.querySelectorAll(".tree-row").forEach((row) => {
    row.classList.remove("selected");
  });

  // Highlight selected role row
  const targetRow = document.querySelector(`.tree-row[data-role-name="${roleName}"]`);
  if (targetRow) {
    targetRow.classList.add("selected");
  }

  renderSelectedRoleDetails();
}

/**
 * Render dynamic list of roles under Login/Group Roles node
 */
function renderRolesList() {
  const rolesContainer = document.getElementById("children-node-login-roles");
  if (!rolesContainer) return;

  rolesContainer.innerHTML = "";

  const query = state.filterQuery.toLowerCase().trim();
  const filteredRoles = rolesData.filter((r) => r.name.toLowerCase().includes(query));

  filteredRoles.forEach((role) => {
    const li = document.createElement("li");
    li.className = "tree-node";

    const isSelected = state.selectedRoleId === role.name;
    const isLoginRole = role.type === "Login Role";
    const iconSvg = isLoginRole ? icons.user : icons.group;

    li.innerHTML = `
      <div class="tree-row ${isSelected ? "selected" : ""}" data-node-id="role-${role.name}" data-is-role="true" data-role-name="${role.name}">
        <span class="caret empty">▶</span>
        <span class="node-icon">${iconSvg}</span>
        <span class="node-label">${role.name}</span>
      </div>
    `;

    rolesContainer.appendChild(li);
  });

  // Update counter in parent node label
  const rolesCountBadge = document.getElementById("roles-count");
  if (rolesCountBadge) {
    rolesCountBadge.textContent = `(${filteredRoles.length})`;
  }
}

/**
 * Initialize role search filter
 */
function initSearch() {
  const searchInput = document.getElementById("role-search");
  if (!searchInput) return;

  searchInput.addEventListener("input", (e) => {
    state.filterQuery = e.target.value;
    
    // Ensure Login/Group Roles node is expanded during search
    if (state.filterQuery.trim() !== "" && !state.expandedNodes.has("node-login-roles")) {
      state.expandedNodes.add("node-login-roles");
      const children = document.getElementById("children-node-login-roles");
      const caret = document.getElementById("caret-node-login-roles");
      if (children) children.classList.add("expanded");
      if (caret) caret.classList.add("expanded");
    }

    renderRolesList();
  });
}

/**
 * Initialize tab switching (Properties vs SQL)
 */
function initTabs() {
  const tabBtns = document.querySelectorAll(".tab-btn");
  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tabTarget = btn.dataset.tab;
      
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));

      btn.classList.add("active");
      const targetPane = document.getElementById(`tab-${tabTarget}`);
      if (targetPane) targetPane.classList.add("active");
    });
  });
}

/**
 * Render details pane for currently selected role
 */
function renderSelectedRoleDetails() {
  const role = rolesData.find((r) => r.name === state.selectedRoleId);
  const detailContainer = document.querySelector(".main-content");
  const emptyState = document.getElementById("empty-state");

  if (!role) {
    if (emptyState) emptyState.style.display = "flex";
    return;
  }

  if (emptyState) emptyState.style.display = "none";

  // Update Breadcrumb & Header
  const detailRoleName = document.getElementById("detail-role-name");
  if (detailRoleName) detailRoleName.textContent = role.name;
  
  const typeTag = document.getElementById("detail-role-type-tag");
  if (typeTag) {
    typeTag.textContent = role.type;
    if (role.type === "Login Role") {
      typeTag.className = "role-type-tag login";
    } else {
      typeTag.className = "role-type-tag";
    }
  }

  // Helper function for Yes/No badges
  const renderBadge = (val) => {
    return val
      ? `<span class="badge badge-yes">✓ Yes</span>`
      : `<span class="badge badge-no">✕ No</span>`;
  };

  // Populate Properties Tab
  const setElText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  const setElHTML = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };

  setElText("prop-name", role.name);
  setElText("prop-type", role.type);
  setElHTML("prop-can-login", renderBadge(role.canLogin));
  setElHTML("prop-superuser", renderBadge(role.superuser));
  setElHTML("prop-create-role", renderBadge(role.createRole));
  setElHTML("prop-create-db", renderBadge(role.createDb));
  setElHTML("prop-replication", renderBadge(role.replication));
  setElHTML("prop-bypass-rls", renderBadge(role.bypassRls));
  setElText("prop-conn-limit", role.connLimit === -1 ? "-1 (Unlimited)" : role.connLimit);
  setElText("prop-valid-until", role.validUntil);
  setElText("prop-description", role.description);

  // Populate SQL Tab
  const sqlCodeBlock = document.getElementById("sql-code");
  if (sqlCodeBlock) {
    sqlCodeBlock.innerHTML = generateRoleSQL(role);
  }
}

/**
 * Generate PostgreSQL DDL SQL snippet for selected role
 */
function generateRoleSQL(role) {
  if (role.type === "Login Role") {
    return `<span class="sql-comment">-- Role: ${role.name}</span>
<span class="sql-comment">-- DROP ROLE IF EXISTS ${role.name};</span>

<span class="sql-keyword">CREATE ROLE</span> <span class="sql-identifier">"${role.name}"</span> <span class="sql-keyword">WITH</span>
  <span class="sql-keyword">LOGIN</span>
  <span class="sql-keyword">${role.superuser ? 'SUPERUSER' : 'NOSUPERUSER'}</span>
  <span class="sql-keyword">${role.createDb ? 'CREATEDB' : 'NOCREATEDB'}</span>
  <span class="sql-keyword">${role.createRole ? 'CREATEROLE' : 'NOCREATEROLE'}</span>
  <span class="sql-keyword">INHERIT</span>
  <span class="sql-keyword">${role.replication ? 'REPLICATION' : 'NOREPLICATION'}</span>
  <span class="sql-keyword">${role.bypassRls ? 'BYPASSRLS' : 'NOBYPASSRLS'}</span>
  <span class="sql-keyword">CONNECTION LIMIT</span> ${role.connLimit};

<span class="sql-keyword">COMMENT ON ROLE</span> <span class="sql-identifier">"${role.name}"</span> <span class="sql-keyword">IS</span> '${role.description}';`;
  } else {
    return `<span class="sql-comment">-- Group Role: ${role.name}</span>
<span class="sql-comment">-- Predefined system role in PostgreSQL</span>

<span class="sql-keyword">GRANT</span> <span class="sql-identifier">"${role.name}"</span> <span class="sql-keyword">TO</span> <span class="sql-identifier">"postgres"</span>;

<span class="sql-keyword">COMMENT ON ROLE</span> <span class="sql-identifier">"${role.name}"</span> <span class="sql-keyword">IS</span> '${role.description}';`;
  }
}
