// A chart drawn from a Chart.js v4 configuration (the `chart` tool's `show` event) as SVG, by the Web itself: the
// configuration is data, and nothing in it runs. Bar (vertical, horizontal, stacked), line (with fill), pie,
// doughnut, polar area, scatter, and bubble charts are drawn; radar, and any other type, show their data as a table.
// Colors come from each dataset when it names CSS colors, else from the palette. Shared by the browser and the tests.

const PALETTE = ["#BDAAF1", "#7FD4B4", "#F2B880", "#8FB8F2", "#F28FA9", "#D4E27F", "#B48FF2", "#7FCBD4"];
const W = 560;
const H = 300;
const PAD = { left: 48, right: 16, top: 16, bottom: 40 };
/** The types drawn as a chart; another shows as a table. */
export const DRAWN_TYPES = ["bar", "line", "pie", "doughnut", "polarArea", "scatter", "bubble"];

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** A CSS color from the configuration, only when it is a plain color: nothing else reaches the SVG. */
const colorOf = (value, index) => {
  const one = Array.isArray(value) ? value[index] : value;
  return typeof one === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\)|[a-z]{3,20})$/i.test(one.trim()) ? one.trim() : null;
};
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);
const short = (n) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : `${+n.toFixed(2)}`);

/** Nice ticks from `min` to `max`. */
function ticks(min, max, count = 5) {
  if (min === max) max = min + 1;
  const step = 10 ** Math.floor(Math.log10((max - min) / count));
  const nice = [1, 2, 5, 10].map((m) => m * step).find((s) => (max - min) / s <= count) ?? step * 10;
  const out = [];
  for (let v = Math.floor(min / nice) * nice; v <= max + nice * 1e-9; v += nice) out.push(+v.toFixed(10));
  return out;
}

/**
 * The SVG of a chart, or null when its type is not drawn or its data cannot be read.
 * @param {{ type: string, data: { labels?: unknown[], datasets?: object[] }, options?: object }} spec
 * @returns {string | null}
 */
export function chartSvg(spec) {
  const type = spec?.type;
  const datasets = Array.isArray(spec?.data?.datasets) ? spec.data.datasets.filter((set) => set && Array.isArray(set.data)) : [];
  if (!DRAWN_TYPES.includes(type) || !datasets.length) return null;
  const labels = Array.isArray(spec.data.labels) ? spec.data.labels.map((label) => (Array.isArray(label) ? label.join(" ") : String(label ?? ""))) : [];
  const legend = (names) =>
    names
      .map((name, i) => `<g transform="translate(${PAD.left + (i % 4) * 130},${H - 14 + Math.floor(i / 4) * 14})"><rect width="10" height="10" fill="${name.color}"/><text x="14" y="9">${escape(name.label).slice(0, 18)}</text></g>`)
      .join("");
  const svg = (body, height = H) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" class="chart-svg" role="img" font-size="11" fill="currentColor">${body}</svg>`;

  if (type === "pie" || type === "doughnut" || type === "polarArea") {
    const set = datasets[0];
    const values = set.data.map((value) => Math.max(0, num(value) ?? 0));
    const total = values.reduce((a, b) => a + b, 0);
    if (!total) return null;
    const cx = W / 2;
    const cy = (H - 30) / 2;
    const r = cy - 8;
    const inner = type === "doughnut" ? r * 0.55 : 0;
    const most = Math.max(...values);
    let angle = -Math.PI / 2;
    const slices = values.map((value, i) => {
      const sweep = type === "polarArea" ? (2 * Math.PI) / values.length : (value / total) * 2 * Math.PI;
      const radius = type === "polarArea" ? (r * value) / most : r;
      const [a0, a1] = [angle, angle + sweep];
      angle = a1;
      const p = (a, rr) => `${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`;
      const large = sweep > Math.PI ? 1 : 0;
      const color = colorOf(set.backgroundColor, i) ?? PALETTE[i % PALETTE.length];
      const d = sweep >= 2 * Math.PI - 1e-9
        ? `M${p(0, radius)}A${radius} ${radius} 0 1 1 ${p(Math.PI, radius)}A${radius} ${radius} 0 1 1 ${p(0, radius)}Z`
        : inner
          ? `M${p(a0, radius)}A${radius} ${radius} 0 ${large} 1 ${p(a1, radius)}L${p(a1, inner)}A${inner} ${inner} 0 ${large} 0 ${p(a0, inner)}Z`
          : `M${cx} ${cy}L${p(a0, radius)}A${radius} ${radius} 0 ${large} 1 ${p(a1, radius)}Z`;
      return `<path d="${d}" fill="${color}" stroke="#1E1E22"><title>${escape(labels[i] ?? i + 1)}: ${short(value)}</title></path>`;
    });
    return svg(`${slices.join("")}${legend(values.map((_, i) => ({ label: labels[i] ?? String(i + 1), color: colorOf(set.backgroundColor, i) ?? PALETTE[i % PALETTE.length] })))}`);
  }

  const color = (set, i) => colorOf(set.borderColor, 0) ?? colorOf(set.backgroundColor, 0) ?? PALETTE[i % PALETTE.length];
  const plot = { x: PAD.left, y: PAD.top, w: W - PAD.left - PAD.right, h: H - PAD.top - PAD.bottom };
  const names = datasets.map((set, i) => ({ label: set.label ?? `Series ${i + 1}`, color: color(set, i) }));

  if (type === "scatter" || type === "bubble") {
    const points = datasets.flatMap((set, i) => set.data.map((point) => ({ x: num(point?.x), y: num(point?.y), r: num(point?.r) ?? 3, i })).filter((point) => point.x !== null && point.y !== null));
    if (!points.length) return null;
    const xs = ticks(Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)));
    const ys = ticks(Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y)));
    const sx = (x) => plot.x + ((x - xs[0]) / (xs.at(-1) - xs[0])) * plot.w;
    const sy = (y) => plot.y + plot.h - ((y - ys[0]) / (ys.at(-1) - ys[0])) * plot.h;
    const axes = ys.map((y) => `<line x1="${plot.x}" x2="${plot.x + plot.w}" y1="${sy(y)}" y2="${sy(y)}" stroke="currentColor" opacity="0.15"/><text x="${plot.x - 6}" y="${sy(y) + 4}" text-anchor="end">${short(y)}</text>`).join("") + xs.map((x) => `<text x="${sx(x)}" y="${plot.y + plot.h + 14}" text-anchor="middle">${short(x)}</text>`).join("");
    const dots = points.map((p) => `<circle cx="${sx(p.x).toFixed(2)}" cy="${sy(p.y).toFixed(2)}" r="${Math.min(30, Math.max(2, p.r))}" fill="${names[p.i].color}" fill-opacity="0.7"><title>${short(p.x)}, ${short(p.y)}</title></circle>`).join("");
    return svg(`${axes}${dots}${legend(names)}`);
  }

  // bar and line: categories along one axis, values along the other.
  const count = Math.max(labels.length, ...datasets.map((set) => set.data.length));
  if (!count) return null;
  const cats = Array.from({ length: count }, (_, i) => labels[i] ?? String(i + 1));
  const values = datasets.map((set) => cats.map((_, i) => num(typeof set.data[i] === "object" && set.data[i] !== null ? set.data[i].y : set.data[i])));
  const stacked = Boolean(spec.options?.scales?.x?.stacked || spec.options?.scales?.y?.stacked);
  const horizontal = type === "bar" && spec.options?.indexAxis === "y";
  const sums = cats.map((_, i) => values.reduce((acc, row) => acc + Math.max(0, row[i] ?? 0), 0));
  const all = values.flat().filter((v) => v !== null);
  const top = stacked ? Math.max(0, ...sums) : Math.max(0, ...all);
  const bottom = Math.min(0, ...all);
  const scale = ticks(bottom, top);
  const [lo, hi] = [scale[0], scale.at(-1)];
  const len = horizontal ? plot.w : plot.h;
  const at = (v) => ((v - lo) / (hi - lo)) * len;
  const band = (horizontal ? plot.h : plot.w) / count;
  const grid = scale
    .map((v) =>
      horizontal
        ? `<line y1="${plot.y}" y2="${plot.y + plot.h}" x1="${plot.x + at(v)}" x2="${plot.x + at(v)}" stroke="currentColor" opacity="0.15"/><text x="${plot.x + at(v)}" y="${plot.y + plot.h + 14}" text-anchor="middle">${short(v)}</text>`
        : `<line x1="${plot.x}" x2="${plot.x + plot.w}" y1="${plot.y + plot.h - at(v)}" y2="${plot.y + plot.h - at(v)}" stroke="currentColor" opacity="0.15"/><text x="${plot.x - 6}" y="${plot.y + plot.h - at(v) + 4}" text-anchor="end">${short(v)}</text>`,
    )
    .join("");
  const catLabels = cats
    .map((cat, i) => (horizontal ? `<text x="${plot.x - 6}" y="${plot.y + band * (i + 0.5) + 4}" text-anchor="end">${escape(cat).slice(0, 10)}</text>` : `<text x="${plot.x + band * (i + 0.5)}" y="${plot.y + plot.h + 14}" text-anchor="middle">${escape(cat).slice(0, 12)}</text>`))
    .join("");
  let marks = "";
  if (type === "bar") {
    const base = cats.map(() => 0);
    datasets.forEach((set, d) => {
      cats.forEach((cat, i) => {
        const v = values[d][i];
        if (v === null) return;
        const width = stacked ? band * 0.7 : (band * 0.8) / datasets.length;
        const offset = stacked ? band * 0.15 : band * 0.1 + width * d;
        const from = stacked ? base[i] : 0;
        const to = from + v;
        if (stacked) base[i] = to;
        const [a, b] = [at(Math.min(from, to)), at(Math.max(from, to))];
        const fill = colorOf(set.backgroundColor, i) ?? names[d].color;
        marks += horizontal
          ? `<rect x="${(plot.x + a).toFixed(2)}" y="${(plot.y + band * i + offset).toFixed(2)}" width="${(b - a).toFixed(2)}" height="${width.toFixed(2)}" fill="${fill}"><title>${escape(names[d].label)} · ${escape(cat)}: ${short(v)}</title></rect>`
          : `<rect x="${(plot.x + band * i + offset).toFixed(2)}" y="${(plot.y + plot.h - b).toFixed(2)}" width="${width.toFixed(2)}" height="${(b - a).toFixed(2)}" fill="${fill}"><title>${escape(names[d].label)} · ${escape(cat)}: ${short(v)}</title></rect>`;
      });
    });
  } else {
    datasets.forEach((set, d) => {
      const pts = cats.map((_, i) => (values[d][i] === null ? null : [plot.x + band * (i + 0.5), plot.y + plot.h - at(values[d][i])])).filter(Boolean);
      if (!pts.length) return;
      const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join("");
      if (set.fill) marks += `<path d="${line}L${pts.at(-1)[0].toFixed(2)} ${(plot.y + plot.h - at(Math.max(lo, 0))).toFixed(2)}L${pts[0][0].toFixed(2)} ${(plot.y + plot.h - at(Math.max(lo, 0))).toFixed(2)}Z" fill="${names[d].color}" fill-opacity="0.25"/>`;
      marks += `<path d="${line}" fill="none" stroke="${names[d].color}" stroke-width="2"/>`;
      marks += pts.map((p, i) => `<circle cx="${p[0].toFixed(2)}" cy="${p[1].toFixed(2)}" r="3" fill="${names[d].color}"><title>${escape(names[d].label)} · ${escape(cats[i])}</title></circle>`).join("");
    });
  }
  return svg(`${grid}${catLabels}${marks}${datasets.length > 1 || datasets[0].label ? legend(names) : ""}`);
}

/** A chart's data as rows, for its table: `{ head: [...], rows: [[...]] }`. */
export function chartTable(spec) {
  const datasets = Array.isArray(spec?.data?.datasets) ? spec.data.datasets.filter((set) => set && Array.isArray(set.data)) : [];
  const labels = Array.isArray(spec?.data?.labels) ? spec.data.labels.map(String) : [];
  const count = Math.max(labels.length, ...datasets.map((set) => set.data.length), 0);
  const cell = (value) => (value && typeof value === "object" ? Object.entries(value).map(([k, v]) => `${k} ${v}`).join(", ") : String(value ?? ""));
  return {
    head: ["", ...datasets.map((set, i) => String(set.label ?? `Series ${i + 1}`))],
    rows: Array.from({ length: count }, (_, i) => [labels[i] ?? String(i + 1), ...datasets.map((set) => cell(set.data[i]))]),
  };
}
