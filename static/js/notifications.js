/**
 * pgAdmin Lite – Toast notification system.
 *
 * Usage:
 *   Notify.success('Connected to mydb');
 *   Notify.error('Query failed: syntax error');
 *   Notify.info('Loading schema…');
 *   Notify.warn('Large result set – showing first 1000 rows');
 */

'use strict';

const Notify = (() => {
  let container;

  function ensureContainer() {
    if (!container) {
      container = document.getElementById('notificationsContainer');
    }
    if (!container) {
      container = document.createElement('div');
      container.id = 'notificationsContainer';
      container.className = 'notifications-container';
      document.body.appendChild(container);
    }
    return container;
  }

  /**
   * @param {string} message
   * @param {'info'|'success'|'warn'|'error'} level
   * @param {number} [duration=5000] ms – 0 = sticky
   */
  function show(message, level = 'info', duration = 5000) {
    const c = ensureContainer();

    const toast = document.createElement('div');
    toast.className = `notification notification--${level}`;
    toast.setAttribute('role', 'alert');

    const iconMap = {
      info: 'bi-info-circle-fill',
      success: 'bi-check-circle-fill',
      warn: 'bi-exclamation-triangle-fill',
      error: 'bi-x-circle-fill',
    };

    toast.innerHTML = `
      <i class="bi ${iconMap[level] || iconMap.info} notification__icon"></i>
      <span class="notification__msg">${escapeHtml(message)}</span>
      <button class="notification__close" aria-label="Dismiss"><i class="bi bi-x"></i></button>
    `;

    toast.querySelector('.notification__close').addEventListener('click', () => dismiss(toast));
    c.appendChild(toast);

    // Trigger animation
    requestAnimationFrame(() => toast.classList.add('notification--visible'));

    if (duration > 0) {
      setTimeout(() => dismiss(toast), duration);
    }

    return toast;
  }

  function dismiss(toast) {
    if (!toast.isConnected) return;
    toast.classList.remove('notification--visible');
    toast.classList.add('notification--hiding');
    // Fallback: force-remove after transition time in case transitionend doesn't fire
    const fallback = setTimeout(() => toast.remove(), 400);
    toast.addEventListener('transitionend', () => { clearTimeout(fallback); toast.remove(); }, { once: true });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return {
    info:    (msg, dur) => show(msg, 'info', dur),
    success: (msg, dur) => show(msg, 'success', dur),
    warn:    (msg, dur) => show(msg, 'warn', dur),
    error:   (msg, dur = 5000) => show(msg, 'error', dur),
    show,
  };
})();

window.Notify = Notify;
