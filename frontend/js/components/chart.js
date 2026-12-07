/** Zero-dependency hand-written SVG bar chart component. */
import { esc } from "../core/utils.js";

export function renderSvgBarChart(points = [], { height = 160, ariaLabel = "Chart" } = {}) {
  if (!points.length) {
    return `<div class="empty-state">No chart data for this period.</div>`;
  }
  const maxVal = Math.max(1, ...points.map((p) => Number(p.value) || 0));
  const width = Math.max(320, points.length * 56);
  const barW = 32;
  const bars = points
    .map((pt, idx) => {
      const val = Number(pt.value) || 0;
      const barH = Math.max(4, Math.round((val / maxVal) * (height - 42)));
      const x = 18 + idx * 52;
      const y = height - 26 - barH;
      return `<g>
        <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="5" fill="var(--teal)"></rect>
        <text x="${x + barW / 2}" y="${height - 8}" text-anchor="middle" font-size="11" fill="var(--mute)">${esc(pt.label)}</text>
      </g>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${esc(ariaLabel)}">${bars}</svg>`;
}
