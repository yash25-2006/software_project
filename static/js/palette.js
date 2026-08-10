/**
 * pgAdmin Lite – Command Palette  (Ctrl+Shift+P / F1)
 *
 * Commands are registered via CommandPalette.register({ id, label, icon, run }).
 * Dynamic items (tables, functions) are injected at open time via providers.
 */

'use strict';

const CommandPalette = (() => {
  const _commands = new Map();
  const _providers = [];
  let _el, _input, _list, _open = false;
  let _items = [], _filtered = [], _cursor = -1;

  /* ── Public API ─────────────────────────────────── */
  function register(cmd) {
    _commands.set(cmd.id, cmd);
  }

  function registerProvider(fn) {
    _providers.push(fn);
  }

  async function open(prefill = '') {
    _ensure();
    _open = true;
    _el.hidden = false;
    requestAnimationFrame(() => _el.classList.add('palette--open'));
    _input.value = prefill;
    _input.focus();
    await _rebuildItems();
    _filter(prefill);
  }

  function close() {
    if (!_open) return;
    _open = false;
    _el.classList.remove('palette--open');
    setTimeout(() => { if (!_open) _el.hidden = true; }, 180);
  }

  function toggle() { _open ? close() : open(); }

  /* ── Internal ────────────────────────────────────── */
  function _ensure() {
    if (_el) return;

    _el = document.getElementById('commandPalette');
    if (!_el) {
      _el = document.createElement('div');
      _el.id = 'commandPalette';
      _el.className = 'palette-overlay';
      _el.hidden = true;
      _el.innerHTML = `
        <div class="palette-backdrop"></div>
        <div class="palette-box">
          <div class="palette-search-row">
            <i class="bi bi-search palette-search-icon"></i>
            <input id="paletteInput" class="palette-input" placeholder="Type a command or search…" autocomplete="off" spellcheck="false">
          </div>
          <ul id="paletteList" class="palette-list" role="listbox"></ul>
          <div class="palette-footer">
            <span><kbd>↑↓</kbd> navigate</span>
            <span><kbd>Enter</kbd> run</span>
            <span><kbd>Esc</kbd> close</span>
          </div>
        </div>
      `;
      document.body.appendChild(_el);
    }

    _input = document.getElementById('paletteInput');
    _list  = document.getElementById('paletteList');

    const backdrop = _el.querySelector('.palette-backdrop');
    if (backdrop) backdrop.addEventListener('click', close);

    const triggerBtn = document.getElementById('commandPaletteBtn');
    if (triggerBtn) {
      triggerBtn.addEventListener('click', e => {
        e.stopPropagation();
        toggle();
      });
    }

    document.addEventListener('click', e => {
      if (_open && !_el.contains(e.target) && !triggerBtn?.contains(e.target)) {
        close();
      }
    });

    _input.addEventListener('input', () => _filter(_input.value));
    _input.addEventListener('keydown', _onKey);
  }

  async function _rebuildItems() {
    _items = Array.from(_commands.values()).map(c => ({
      type: 'command',
      id: c.id,
      label: c.label,
      description: c.description || '',
      icon: c.icon || 'bi-terminal',
      run: c.run,
      shortcut: c.shortcut || '',
    }));

    for (const provider of _providers) {
      try {
        const extras = await provider();
        _items.push(...(extras || []));
      } catch (_) { /* provider failed, skip */ }
    }
  }

  function _filter(query) {
    const q = query.trim().toLowerCase().replace(/^[>#@]/, '');
    _filtered = q
      ? _items.filter(i =>
          i.label.toLowerCase().includes(q) ||
          (i.description && i.description.toLowerCase().includes(q))
        )
      : _items.slice(0, 60);

    _cursor = _filtered.length ? 0 : -1;
    _render();
  }

  function _render() {
    _list.innerHTML = '';
    if (!_filtered.length) {
      _list.innerHTML = '<li class="palette-empty">No results</li>';
      return;
    }
    _filtered.slice(0, 60).forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'palette-item' + (idx === _cursor ? ' palette-item--active' : '');
      li.setAttribute('role', 'option');
      li.innerHTML = `
        <i class="bi ${item.icon} palette-item-icon"></i>
        <span class="palette-item-label">${_hl(item.label, _input.value)}</span>
        ${item.description ? `<span class="palette-item-desc">${item.description}</span>` : ''}
        ${item.shortcut ? `<kbd class="palette-item-kbd">${item.shortcut}</kbd>` : ''}
      `;
      li.addEventListener('mousedown', e => { e.preventDefault(); _run(idx); });
      li.addEventListener('mousemove', () => { _cursor = idx; _render(); });
      _list.appendChild(li);
    });
  }

  function _hl(label, query) {
    if (!query) return _esc(label);
    const q = query.trim().replace(/^[>#@]/, '');
    if (!q) return _esc(label);
    const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return _esc(label).replace(re, '<mark>$1</mark>');
  }

  function _esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function _onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); _move(1); return; }
    if (e.key === 'ArrowUp')   { e.preventDefault(); _move(-1); return; }
    if (e.key === 'Enter')     { e.preventDefault(); if (_cursor >= 0) _run(_cursor); return; }
  }

  function _move(delta) {
    if (!_filtered.length) return;
    _cursor = (_cursor + delta + _filtered.length) % _filtered.length;
    _render();
    _list.children[_cursor]?.scrollIntoView({ block: 'nearest' });
  }

  function _run(idx) {
    const item = _filtered[idx];
    if (!item) return;
    close();
    try { item.run(item); } catch (e) { Notify.error('Command failed: ' + e.message); }
  }

  /* ── Keyboard shortcut ───────────────────────────── */
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'P') {
      e.preventDefault();
      toggle();
    }
    if (e.key === 'F1') {
      e.preventDefault();
      open();
    }
  });

  /* ── Auto-initialize on load ─────────────────────── */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _ensure);
  } else {
    _ensure();
  }

  return { register, registerProvider, open, close, toggle, init: _ensure };
})();

window.CommandPalette = CommandPalette;
