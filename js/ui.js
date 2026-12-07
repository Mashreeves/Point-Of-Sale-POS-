import { $ } from './utils.js';

let toastTimer;
export function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

export function showDialog(html) {
  const dlg = $('#dlg');
  const body = $('#dbody');
  body.innerHTML = html;
  if (!dlg.open) dlg.showModal();
  return dlg;
}

export function closeDialog() {
  const dlg = $('#dlg');
  if (dlg?.open) dlg.close();
}

export function isDialogOpen() {
  return Boolean($('#dlg')?.open);
}
