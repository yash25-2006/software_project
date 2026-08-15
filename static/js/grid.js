/**
 * pgAdmin Lite – Results data grid.
 *
 * Renders query results as a sortable, filterable, paginated table.
 * Also handles EXPLAIN plan rendering.
 */

'use strict';

const DataGrid = (() => {
  const PAGE_SIZE = 200;
  let _state = { columns: [], rows: [], page: 0, sort: null, sortDir: 1, filter: '' };

  /* ── Public ──────────────────────────────────────── */
  function render(result, containerId = 'gridContainer') {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!result || !result.columns) {
      _renderMessage(container, result?.message || 'No results');
      return;
    }

    _state = {
      columns: result.columns,
      rows: result.rows || [],
      page: 0,
      sort: null,
      sortDir: 1,
      filter: '',
    };

    _buildGrid(container);
  }

  function clear(containerId = 'gridContainer') {
    const container = document.getElementById(containerId);
    if (container) container.innerHTML = '';
  }

  /* ── Grid builder ────────────────────────────────── */
  function _buildGrid(container) {
    container.innerHTML = '';

    const toolbar = _makeToolbar();
    container.appendChild(toolbar);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'grid-table-wrap';
    container.appendChild(tableWrap);

    const pager = document.createElement('div');
    pager.className = 'grid-pager';
    pager.id = 'gridPager';
    container.appendChild(pager);

    _renderTable(tableWrap, pager);
  }

  function _makeToolbar() {
    const bar = document.createElement('div');
    bar.className = 'grid-toolbar';

    const filterInput = document.createElement('input');
    filterInput.className = 'grid-filter-input';
    filterInput.placeholder = 'Filter rows…';
    filterInput.addEventListener('input', () => {
      _state.filter = filterInput.value.toLowerCase();
      _state.page = 0;
      const tw = document.querySelector('.grid-table-wrap');
      const pg = document.getElementById('gridPager');
      if (tw && pg) _renderTable(tw, pg);
    });
    bar.appendChild(filterInput);

    const rowCount = document.createElement('span');
    rowCount.className = 'grid-row-count';
    rowCount.id = 'gridRowCount';
    rowCount.textContent = `${_state.rows.length} rows`;
    bar.appendChild(rowCount);

    const spacer = document.createElement('span');
    spacer.style.flex = '1';
    bar.appendChild(spacer);

    const csvBtn = _btn('bi-download', '', () => _exportCsv(), 'Export as CSV');
    const jsonBtn = _btn('bi-braces', '', () => _exportJson(), 'Export as JSON');
    bar.appendChild(csvBtn);
    bar.appendChild(jsonBtn);

    return bar;
  }

  function _renderTable(tableWrap, pager) {
    const filtered = _applyFilter(_state.rows, _state.filter);
    const sorted   = _applySort(filtered, _state.sort, _state.sortDir);
    const total    = sorted.length;
    const pages    = Math.max(1, Math.ceil(total / PAGE_SIZE));
    _state.page    = Math.min(_state.page, pages - 1);
    const slice    = sorted.slice(_state.page * PAGE_SIZE, (_state.page + 1) * PAGE_SIZE);

    // Row count
    const rc = document.getElementById('gridRowCount');
    if (rc) rc.textContent = total === _state.rows.length
      ? `${total} rows`
      : `${total} / ${_state.rows.length} rows`;

    tableWrap.innerHTML = '';
    const table = document.createElement('table');
    table.className = 'data-grid';

    // Header
    const thead = table.createTHead();
    const hrow  = thead.insertRow();
    // Row number column
    const thNum = document.createElement('th');
    thNum.className = 'grid-th grid-th-num';
    thNum.textContent = '#';
    hrow.appendChild(thNum);

    _state.columns.forEach(col => {
      const th = document.createElement('th');
      th.className = 'grid-th';
      th.dataset.col = col;
      th.title = `Sort by ${col}`;
      th.innerHTML = `<span class="grid-th-label">${_esc(col)}</span><i class="bi bi-arrow-down-up grid-sort-icon"></i>`;
      if (_state.sort === col) {
        th.classList.add(_state.sortDir === 1 ? 'sort-asc' : 'sort-desc');
        th.querySelector('.grid-sort-icon').className =
          `bi ${_state.sortDir === 1 ? 'bi-arrow-up' : 'bi-arrow-down'} grid-sort-icon`;
      }
      th.addEventListener('click', () => {
        if (_state.sort === col) {
          _state.sortDir *= -1;
        } else {
          _state.sort = col;
          _state.sortDir = 1;
        }
        _renderTable(tableWrap, pager);
      });
      hrow.appendChild(th);
    });

    // Body
    const tbody = table.createTBody();
    const offset = _state.page * PAGE_SIZE;
    if (slice.length === 0) {
      const tr = tbody.insertRow();
      const td = tr.insertCell();
      td.colSpan = _state.columns.length + 1;
      td.className = 'grid-cell grid-empty-cell';
      td.style.textAlign = 'center';
      td.style.padding = '20px';
      td.style.color = 'var(--text-muted)';
      td.style.fontStyle = 'italic';
      td.textContent = 'No rows found.';
    } else {
      slice.forEach((row, i) => {
        const tr = tbody.insertRow();
        tr.className = i % 2 === 0 ? 'grid-row-even' : 'grid-row-odd';

        // Row number
        const tdNum = tr.insertCell();
        tdNum.className = 'grid-cell grid-cell-num';
        tdNum.textContent = offset + i + 1;

        _state.columns.forEach(col => {
          const td = tr.insertCell();
          td.className = 'grid-cell';
          const v = row[col];
          if (v === null || v === undefined) {
            td.innerHTML = '<span class="grid-null">NULL</span>';
          } else {
            const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
            td.textContent = str.length > 300 ? str.slice(0, 300) + '…' : str;
            if (str.length > 300) td.title = str;
          }
        });
      });
    }

    table.appendChild(thead);
    table.appendChild(tbody);
    tableWrap.appendChild(table);

    // Pager
    _renderPager(pager, pages, total);
  }

  function _renderPager(pager, pages, total) {
    pager.innerHTML = '';
    if (pages <= 1) return;

    const info = document.createElement('span');
    info.className = 'grid-pager-info';
    const from = _state.page * PAGE_SIZE + 1;
    const to   = Math.min((_state.page + 1) * PAGE_SIZE, total);
    info.textContent = `${from}–${to} of ${total}`;
    pager.appendChild(info);

    const prevBtn = _btn('bi-chevron-left', '', () => { _state.page--; _rerenderTable(); });
    prevBtn.disabled = _state.page === 0;
    prevBtn.className = 'grid-pager-btn';
    pager.appendChild(prevBtn);

    const pageInfo = document.createElement('span');
    pageInfo.className = 'grid-pager-page';
    pageInfo.textContent = `Page ${_state.page + 1} / ${pages}`;
    pager.appendChild(pageInfo);

    const nextBtn = _btn('bi-chevron-right', '', () => { _state.page++; _rerenderTable(); });
    nextBtn.disabled = _state.page >= pages - 1;
    nextBtn.className = 'grid-pager-btn';
    pager.appendChild(nextBtn);
  }

  function _rerenderTable() {
    const tw = document.querySelector('.grid-table-wrap');
    const pg = document.getElementById('gridPager');
    if (tw && pg) _renderTable(tw, pg);
  }

  function _renderMessage(container, msg) {
    container.innerHTML = `<pre class="grid-message">${_esc(String(msg))}</pre>`;
  }

  /* ── EXPLAIN renderer ────────────────────────────── */
  function renderExplain(plan, containerId = 'explainContainer') {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';

    if (!plan || !Array.isArray(plan)) {
      container.innerHTML = '<p class="grid-message">No plan available.</p>';
      return;
    }

    const root = plan[0]?.Plan || plan[0];
    if (!root) {
      container.innerHTML = `<pre class="grid-message">${_esc(JSON.stringify(plan, null, 2))}</pre>`;
      return;
    }

    const totalCost = root['Total Cost'] || 0;
    const wrap = document.createElement('div');
    wrap.className = 'explain-tree';
    wrap.appendChild(_buildExplainNode(root, totalCost, 0));
    container.appendChild(wrap);
  }

  function _buildExplainNode(node, totalCost, depth) {
    const el = document.createElement('div');
    el.className = 'explain-node';
    el.style.marginLeft = `${depth * 20}px`;

    const cost = node['Total Cost'] || 0;
    const pct  = totalCost > 0 ? Math.round((cost / totalCost) * 100) : 0;
    const rows = node['Plan Rows'] || 0;
    const actual = node['Actual Rows'];
    const time = node['Actual Total Time'];

    const bar = document.createElement('div');
    bar.className = 'explain-bar-row';
    bar.innerHTML = `
      <span class="explain-node-type">${_esc(node['Node Type'] || 'Unknown')}</span>
      <div class="explain-cost-bar"><div class="explain-cost-fill" style="width:${pct}%"></div></div>
      <span class="explain-cost-label">${pct}%</span>
      <span class="explain-meta">cost=${cost.toFixed(2)} rows≈${rows}${actual !== undefined ? ` actual=${actual}` : ''}${time !== undefined ? ` time=${time.toFixed(2)}ms` : ''}</span>
    `;
    el.appendChild(bar);

    // Additional details
    const details = [];
    if (node['Relation Name']) details.push(`on ${node['Schema'] ? node['Schema'] + '.' : ''}${node['Relation Name']}`);
    if (node['Alias'] && node['Alias'] !== node['Relation Name']) details.push(`as ${node['Alias']}`);
    if (node['Index Name']) details.push(`index: ${node['Index Name']}`);
    if (node['Filter']) details.push(`filter: ${node['Filter']}`);
    if (node['Join Filter']) details.push(`join filter: ${node['Join Filter']}`);
    if (node['Hash Cond']) details.push(`hash cond: ${node['Hash Cond']}`);
    if (node['Sort Key']) details.push(`sort: ${node['Sort Key'].join(', ')}`);

    if (details.length) {
      const d = document.createElement('div');
      d.className = 'explain-details';
      d.textContent = details.join('  ·  ');
      el.appendChild(d);
    }

    (node.Plans || []).forEach(child => el.appendChild(_buildExplainNode(child, totalCost, 0)));
    return el;
  }

  /* ── Helpers ─────────────────────────────────────── */
  function _applyFilter(rows, filter) {
    if (!filter) return rows;
    return rows.filter(row =>
      Object.values(row).some(v => v !== null && String(v).toLowerCase().includes(filter))
    );
  }

  function _applySort(rows, col, dir) {
    if (!col) return rows;
    return [...rows].sort((a, b) => {
      const av = a[col], bv = b[col];
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (!isNaN(av) && !isNaN(bv)) return (Number(av) - Number(bv)) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  }

  function _btn(icon, label, onClick, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'grid-toolbar-btn';
    if (title) b.title = title;
    b.innerHTML = `<i class="bi ${icon}"></i>${label ? ' ' + label : ''}`;
    b.addEventListener('click', onClick);
    return b;
  }

  function _esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function _exportCsv() {
    const { columns, rows } = _state;
    const quote = s => {
      s = String(s ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [columns.join(','), ...rows.map(r => columns.map(c => quote(r[c])).join(','))];
    _download(lines.join('\n'), 'query_result.csv', 'text/csv');
  }

  function _exportJson() {
    _download(JSON.stringify(_state.rows, null, 2), 'query_result.json', 'application/json');
  }

  function _download(content, filename, mime) {
    const blob = new Blob([content], { type: mime + ';charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  return { render, clear, renderExplain };
})();

window.DataGrid = DataGrid;
