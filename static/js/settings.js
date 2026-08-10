'use strict';
/**
 * pgAdmin Lite — Settings module
 * Manages editor preferences, persists to localStorage, and syncs UI controls.
 */
const Settings = (() => {
  const DEFAULTS = {
    fontSize:       14,
    wordWrap:       true,
    minimap:        true,
    lineNumbers:    true,
    ligatures:      true,
    autoReconnect:  true,
    queryTimeout:   30,
    showCopilot:    true,
    compactTree:    false,
  };
  const KEY = 'pg_settings';

  /* ── Persistence ─────────────────────────────────────────── */
  function load() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch (_) { return { ...DEFAULTS }; }
  }

  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {}
  }

  /* ── Apply settings to editor + DOM ─────────────────────── */
  function apply(s) {
    // Monaco editor options
    if (window.editor && typeof window.editor.updateOptions === 'function') {
      window.editor.updateOptions({
        fontSize:     s.fontSize,
        wordWrap:     s.wordWrap ? 'on' : 'off',
        minimap:      { enabled: Boolean(s.minimap) },
        lineNumbers:  s.lineNumbers ? 'on' : 'off',
        fontLigatures: Boolean(s.ligatures),
      });
    }

    // Compact tree class
    document.body.classList.toggle('compact-tree', Boolean(s.compactTree));

    // Copilot panel visibility
    const panel  = document.getElementById('assistantPanel');
    const handle = document.getElementById('assistantResizeHandle');
    const tbBtn  = document.getElementById('titlebarCopilotBtn');
    if (panel) {
      const shouldHide = !s.showCopilot;
      panel.classList.toggle('hidden', shouldHide);
      if (handle) handle.classList.toggle('hidden', shouldHide);
      if (tbBtn)  tbBtn.classList.toggle('active', !shouldHide);
      // Also update localStorage state used by restoreCopilotPanelState
      try { localStorage.setItem('copilotPanelHidden', shouldHide ? '1' : '0'); } catch (_) {}
    }

    // Sync UI controls
    _setVal('fontSizeVal', s.fontSize);
    _setCheck('settingWordWrap',       s.wordWrap);
    _setCheck('settingMinimap',        s.minimap);
    _setCheck('settingLineNumbers',    s.lineNumbers);
    _setCheck('settingLigatures',      s.ligatures);
    _setCheck('settingAutoReconnect',  s.autoReconnect);
    _setCheck('settingShowCopilot',    s.showCopilot);
    _setCheck('settingCompactTree',    s.compactTree);
    const tEl = document.getElementById('settingQueryTimeout');
    if (tEl) tEl.value = s.queryTimeout;

    // Relayout Monaco if font size changed
    window.editor?.layout?.();
  }

  function _setCheck(id, val) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  }

  function _setVal(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  /* ── Sidebar panel control ──────────────────────────────── */
  function openModal() {
    if (typeof Panels !== 'undefined' && typeof Panels.switchSidebarPanel === 'function') {
      Panels.switchSidebarPanel('settings');
    }
  }

  function closeModal() {
    if (typeof Panels !== 'undefined' && typeof Panels.switchSidebarPanel === 'function') {
      Panels.switchSidebarPanel('explorer');
    }
  }

  function toggleModal() {
    const btn = document.getElementById('activityBtn-settings');
    if (btn && btn.classList.contains('active')) {
      closeModal();
    } else {
      openModal();
    }
  }

  /* ── Init: bind all controls ────────────────────────────── */
  function init() {
    const s = load();
    apply(s);

    // Font size stepper
    document.getElementById('fontSizeDown')?.addEventListener('click', () => _step(-1));
    document.getElementById('fontSizeUp')  ?.addEventListener('click', () => _step(1));

    // Toggle checkboxes
    [
      'settingWordWrap', 'settingMinimap', 'settingLineNumbers',
      'settingLigatures', 'settingAutoReconnect', 'settingShowCopilot', 'settingCompactTree',
    ].forEach(id => {
      document.getElementById(id)?.addEventListener('change', _persist);
    });

    // Query timeout number input
    document.getElementById('settingQueryTimeout')?.addEventListener('change', _persist);
  }

  function _step(delta) {
    const s = load();
    s.fontSize = Math.max(10, Math.min(24, (s.fontSize || 14) + delta));
    save(s);
    apply(s);
  }

  function _persist() {
    const s = load();
    s.wordWrap      = document.getElementById('settingWordWrap')      ?.checked ?? s.wordWrap;
    s.minimap       = document.getElementById('settingMinimap')       ?.checked ?? s.minimap;
    s.lineNumbers   = document.getElementById('settingLineNumbers')   ?.checked ?? s.lineNumbers;
    s.ligatures     = document.getElementById('settingLigatures')     ?.checked ?? s.ligatures;
    s.autoReconnect = document.getElementById('settingAutoReconnect') ?.checked ?? s.autoReconnect;
    s.showCopilot   = document.getElementById('settingShowCopilot')   ?.checked ?? s.showCopilot;
    s.compactTree   = document.getElementById('settingCompactTree')   ?.checked ?? s.compactTree;
    const tEl = document.getElementById('settingQueryTimeout');
    if (tEl) s.queryTimeout = parseInt(tEl.value, 10) || 30;
    save(s);
    apply(s);
  }

  /* ── Reset to defaults ───────────────────────────────────── */
  function reset() {
    save({ ...DEFAULTS });
    apply({ ...DEFAULTS });
    if (window.Notify) Notify.success('Settings reset to defaults');
  }

  /* ── Public surface ──────────────────────────────────────── */
  return { init, reset, load, save, apply, openModal, closeModal, toggleModal, open: openModal, close: closeModal, showModal: openModal, hideModal: closeModal };
})();

window.Settings = Settings;
