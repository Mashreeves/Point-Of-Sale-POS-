/** ARIA live status toast banner. */
let toastTimer = null;

export function toast(message, durationMs = 3400) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = String(message || "");
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), durationMs);
}
