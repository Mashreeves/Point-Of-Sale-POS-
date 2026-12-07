/** Touch-friendly numeric keypad binding to an <input> element. */
export function mountKeypad(container, inputEl, { maxLength = 6, onEnter = null } = {}) {
  if (!container || !inputEl) return;
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "CLR", "0", "⌫"];
  container.innerHTML = `<div class="keypad" role="group" aria-label="Numeric keypad">
    ${keys.map((k) => `<button type="button" data-key="${k}">${k}</button>`).join("")}
  </div>`;

  container.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-key]");
    if (!btn) return;
    const key = btn.dataset.key;
    if (key === "CLR") {
      inputEl.value = "";
    } else if (key === "⌫") {
      inputEl.value = inputEl.value.slice(0, -1);
    } else if (inputEl.value.length < maxLength) {
      inputEl.value += key;
    }
    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    if (key === "ENTER" && typeof onEnter === "function") onEnter();
  });
}
