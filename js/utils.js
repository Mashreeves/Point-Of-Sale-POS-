/**
 * Shared utilities. No DOM side effects.
 * Money rule: all amounts are integer shillings (KES). Never store or calculate
 * with floats; format only for display.
 */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function money(shillings) {
  const n = Math.round(Number(shillings) || 0);
  return 'KSh ' + n.toLocaleString('en-KE');
}

/** Escape user text before inserting into HTML. */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

/** Integer shillings from an input value. Returns null if not a valid non-negative integer. */
export function parseShillings(value) {
  if (value === '' || value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  return n;
}

/** Positive integer (for qty/stock). */
export function parsePositiveInt(value) {
  const n = parseShillings(value);
  if (n === null || n < 1) return null;
  return n;
}

export function uid() {
  // Stable enough for localStorage IDs; backend will assign real IDs.
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

export function nowISO() {
  return new Date().toISOString();
}

export function todayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fmtDateTime(ts) {
  return new Date(ts).toLocaleString('en-KE', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' });
}

export function isValidPhone(phone) {
  return /^(07|01)\d{8}$/.test(String(phone || '').trim());
}

export function normalizePhone(phone) {
  return String(phone || '').trim();
}

export function debounce(fn, ms = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** Simple pub/sub event bus. */
export function createBus() {
  const listeners = new Map();
  return {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => this.off(event, fn);
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    emit(event, payload) {
      listeners.get(event)?.forEach((fn) => fn(payload));
    },
  };
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
