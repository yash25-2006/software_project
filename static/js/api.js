/**
 * pgAdmin Lite – Shared API helpers and application state.
 * All modules import from this file via the global `PG` object.
 */

'use strict';

/* ── Application state ───────────────────────────────── */
const AppState = {
  connected: false,
  dbname: '',
  activeDbname: '',   // currently selected DB for query execution
  host: '',
  port: 5432,
  user: '',
  lastResult: null,
  lastQuerySql: '',
  queryDuration: null,
};

/* ── Minimal event bus ───────────────────────────────── */
const EventBus = (() => {
  const listeners = {};
  return {
    on(event, fn) {
      (listeners[event] = listeners[event] || []).push(fn);
    },
    off(event, fn) {
      if (listeners[event]) listeners[event] = listeners[event].filter(f => f !== fn);
    },
    emit(event, data) {
      (listeners[event] || []).slice().forEach(fn => fn(data));
    },
  };
})();

/* ── HTTP helpers ────────────────────────────────────── */
async function _safeParseJson(res) {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text();
    return { status: 'error', error: `Server returned non-JSON response (${res.status}): ${text.slice(0, 100)}` };
  }
  return res.json();
}

async function apiPost(url, data) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return _safeParseJson(res);
}

async function apiGet(url, params = {}) {
  const qs = new URLSearchParams(params);
  const full = qs.toString() ? `${url}?${qs}` : url;
  const res = await fetch(full);
  return _safeParseJson(res);
}

async function apiDelete(url, params = {}) {
  const qs = new URLSearchParams(params);
  const full = qs.toString() ? `${url}?${qs}` : url;
  const res = await fetch(full, { method: 'DELETE' });
  return _safeParseJson(res);
}

/* ── DOM convenience ─────────────────────────────────── */
function getFieldValue(name) {
  const el = document.querySelector(`[name="${name}"]`);
  return el ? el.value.trim() : '';
}

function setFieldValue(name, value) {
  const el = document.querySelector(`[name="${name}"]`);
  if (el) el.value = value;
}

/* ── Expose on window ────────────────────────────────── */
window.PG = {
  AppState,
  EventBus,
  apiPost,
  apiGet,
  apiDelete,
  getFieldValue,
  setFieldValue,
};

// Legacy alias used in older code paths
window.postJson = apiPost;
