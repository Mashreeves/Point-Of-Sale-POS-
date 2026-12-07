import { renderSvgBarChart } from "../../components/chart.js";

export const reportsModule = {
  async render(container) {
    container.innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="page-title">Reports, Z-Reports &amp; Accounting Lite</h1>
          <p class="page-sub">Hand-rendered SVG charts, profit &amp; loss, VAT summaries, and CSV/Excel/PDF exports.</p>
        </div>
      </div>
      <div class="card">
        <h2>Hourly Activity Preview (SVG Component Ready)</h2>
        ${renderSvgBarChart(
          [
            { label: "08:00", value: 0 },
            { label: "10:00", value: 0 },
            { label: "12:00", value: 0 },
            { label: "14:00", value: 0 },
            { label: "16:00", value: 0 },
            { label: "18:00", value: 0 },
          ],
          { ariaLabel: "Hourly sales chart preview" }
        )}
      </div>
    `;
  },
};
