// Small dependency-free SVG charts.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// slices: [{label, value, color}]
export function donut(slices, { centerLabel = "", centerValue = "", fmt = (v) => v } = {}) {
  const data = slices.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  const total = data.reduce((a, s) => a + s.value, 0);
  if (!total) return `<p class="empty">Nothing spent this month yet.</p>`;
  const r = 15.915; // circumference = 100
  let offset = 25; // start at 12 o'clock
  const gap = data.length > 1 ? 0.6 : 0;
  const segs = data.map((s) => {
    const pct = (s.value / total) * 100;
    const len = Math.max(pct - gap, 0.1);
    const seg = `<circle r="${r}" cx="21" cy="21" fill="none" stroke="${esc(s.color)}" stroke-width="5.2"
      stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${offset}"><title>${esc(s.label)}: ${esc(fmt(s.value))}</title></circle>`;
    offset -= pct;
    return seg;
  }).join("");
  const legend = data.map((s) => `
    <li><span class="dot" style="background:${esc(s.color)}"></span><span class="lg-label">${esc(s.label)}</span>
    <span class="lg-val">${esc(fmt(s.value))}</span><span class="lg-pct">${Math.round((s.value / total) * 100)}%</span></li>`).join("");
  return `
    <div class="donut-wrap">
      <svg viewBox="0 0 42 42" class="donut" role="img" aria-label="Spending by section">
        ${segs}
        <text x="21" y="20" class="donut-sub">${esc(centerLabel)}</text>
        <text x="21" y="25" class="donut-main">${esc(centerValue)}</text>
      </svg>
      <ul class="legend">${legend}</ul>
    </div>`;
}

// months: [{label, spent, saved}]
export function bars(months, { fmt = (v) => v } = {}) {
  const max = Math.max(1, ...months.flatMap((m) => [m.spent, m.saved]));
  const W = 320, H = 150, pad = 18, colW = (W - pad) / months.length, bw = Math.min(16, colW / 3);
  const cols = months.map((m, i) => {
    const x = pad + i * colW + colW / 2;
    const hs = (m.spent / max) * (H - 30), hv = (Math.max(m.saved, 0) / max) * (H - 30);
    return `
      <rect x="${x - bw - 1}" y="${H - 18 - hs}" width="${bw}" height="${hs}" rx="3" class="bar-spent"><title>${esc(m.label)} spent: ${esc(fmt(m.spent))}</title></rect>
      <rect x="${x + 1}" y="${H - 18 - hv}" width="${bw}" height="${hv}" rx="3" class="bar-saved"><title>${esc(m.label)} saved: ${esc(fmt(m.saved))}</title></rect>
      <text x="${x}" y="${H - 4}" class="bar-label">${esc(m.label)}</text>`;
  }).join("");
  return `
    <svg viewBox="0 0 ${W} ${H}" class="bars" role="img" aria-label="Spent and saved per month">
      <line x1="${pad}" x2="${W}" y1="${H - 18}" y2="${H - 18}" class="axis"/>
      ${cols}
    </svg>
    <div class="bar-legend"><span><i class="bar-spent"></i>Spent</span><span><i class="bar-saved"></i>Saved</span></div>`;
}
