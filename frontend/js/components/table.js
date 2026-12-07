/** Accessible table renderer with clean empty states. */
import { esc } from "../core/utils.js";

export function renderDataTable({ columns, rows, emptyMessage = "No records found yet." }) {
  if (!rows || rows.length === 0) {
    return `<div class="table-wrap"><div class="empty-state">${esc(emptyMessage)}</div></div>`;
  }
  const thead = columns
    .map((c) => `<th class="${c.numeric ? "n" : ""}">${esc(c.label)}</th>`)
    .join("");
  const tbody = rows
    .map((row) => {
      const cells = columns
        .map((c) => {
          const content = typeof c.render === "function" ? c.render(row) : esc(row[c.key] ?? "");
          return `<td class="${c.numeric ? "n" : ""}">${content}</td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  return `<div class="table-wrap"><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></div>`;
}
