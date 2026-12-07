/** Accessible modal dialog manager using native <dialog>. */
import { esc } from "../core/utils.js";

export function showDialog(title, bodyHtml) {
  const dlg = document.getElementById("dlg");
  const body = document.getElementById("dbody");
  if (!dlg || !body) return;
  body.innerHTML = `<h2 id="dlg-title" style="margin:0 0 10px">${esc(title)}</h2>${bodyHtml}`;
  if (!dlg.open) dlg.showModal();
}

export function closeDialog() {
  const dlg = document.getElementById("dlg");
  if (dlg && dlg.open) dlg.close();
}

export function renderErrorBox(err) {
  if (!err) return "";
  const msg = esc(err.message || String(err));
  const fix = err.howToFix ? `<small>${esc(err.howToFix)}</small>` : "";
  return `<div class="error-box" role="alert"><strong>${msg}</strong>${fix}</div>`;
}
