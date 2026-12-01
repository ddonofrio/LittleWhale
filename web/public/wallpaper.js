// The desktop wallpaper: public/assets/LittleWhale.svg as animated ASCII on a canvas.
const COLS = 96;
const FONT = 'Consolas, "Courier New", monospace';
const CELL_ASPECT = 2; // a monospace cell is about twice as tall as it is wide
const ROWS = Math.round(COLS / CELL_ASPECT);
const GLYPHS = {
  body: "#%&@$80BWM",
  light: "*+=:;~^",
  white: "oO0@*",
  edge: ".,:'`",
};
const LIGHT = [221, 221, 221]; // --lw-light: white glyphs use the UI white, not pure white
const OPACITY = 0.5; // the whale is drawn at half opacity
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const canvas = document.getElementById("wallpaper");
const ctx = canvas.getContext("2d");
const cells = await sample("/assets/LittleWhale.svg");
const bounds = cells.reduce(
  (b, c) => ({
    minCol: Math.min(b.minCol, c.col),
    maxCol: Math.max(b.maxCol, c.col),
    minRow: Math.min(b.minRow, c.row),
    maxRow: Math.max(b.maxRow, c.row),
  }),
  { minCol: COLS, maxCol: 0, minRow: ROWS, maxRow: 0 },
);

let cellW = 0;
let cellH = 0;
let originX = 0;
let originY = 0;

function resize() {
  const dpr = devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const size = Math.min(innerWidth * 0.455, innerHeight * 0.43 * CELL_ASPECT);
  cellW = size / COLS;
  cellH = cellW * CELL_ASPECT;
  // Center the drawn whale itself, not the SVG's square canvas around it.
  originX = innerWidth / 2 - ((bounds.minCol + bounds.maxCol + 1) / 2) * cellW;
  originY = innerHeight / 2 - ((bounds.minRow + bounds.maxRow + 1) / 2) * cellH;
  ctx.font = `bold ${cellH * 0.95}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
}

/** Rasterize the SVG and reduce it to one classified, colored cell per character. */
async function sample(url) {
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error(`LittleWhale: could not load ${url}`));
    img.src = url;
  });
  const scale = 6;
  const w = COLS * scale;
  const h = ROWS * scale;
  const off = document.createElement("canvas"); // plain canvas: works in every browser, unlike OffscreenCanvas
  off.width = w;
  off.height = h;
  const octx = off.getContext("2d", { willReadFrequently: true });
  octx.drawImage(img, 0, 0, w, h);
  const data = octx.getImageData(0, 0, w, h).data;
  const out = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      let r = 0, g = 0, b = 0, n = 0, hits = 0;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const i = ((row * scale + y) * w + col * scale + x) * 4;
          n++;
          if (data[i] + data[i + 1] + data[i + 2] < 60) continue; // black backdrop
          r += data[i]; g += data[i + 1]; b += data[i + 2]; hits++;
        }
      }
      if (hits / n < 0.2) continue;
      r /= hits; g /= hits; b /= hits;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const kind = hits / n < 0.55 ? "edge" : lum > 225 ? "white" : lum > 140 ? "light" : "body";
      out.push({ col, row, kind, color: kind === "white" ? LIGHT : [r, g, b], seed: Math.random(), glyph: pick(kind) });
    }
  }
  return out;
}

function pick(kind) {
  const set = GLYPHS[kind];
  return set[(Math.random() * set.length) | 0];
}

function draw(t) {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const bob = Math.sin(t * 1.1) * cellH * 0.6;
  const spoutPhase = (t * 0.45) % 1; // the spout rises and fades once per cycle
  for (const c of cells) {
    const u = c.col / COLS;
    const v = c.row / ROWS;
    let dx = 0;
    let dy = bob;
    let alpha = 1;

    // Tail: sway, stronger toward the tip.
    if (u < 0.36) {
      const k = (0.36 - u) / 0.36;
      dy += Math.sin(t * 2.2 - u * 6) * cellH * 1.6 * k * k;
    }
    // Spout: rises from the head and fades out.
    if (v < 0.25 && u > 0.55 && u < 0.85) {
      const reveal = (0.25 - v) / 0.25;
      alpha = Math.max(0, Math.min(1, (spoutPhase * 1.6 - reveal) * 4)) * (1 - spoutPhase);
      dy -= spoutPhase * cellH * 2;
      dx += Math.sin(t * 6 + c.row) * cellW * 0.15;
    }
    if (alpha <= 0.01) continue;

    // Characters churn now and then, like streaming code.
    if (Math.random() < 0.012) c.glyph = pick(c.kind);

    // A diagonal shimmer passes across the body.
    const wave = Math.sin(t * 2.4 - (u + v) * 9 + c.seed);
    const glow = 1 + 0.22 * wave;
    const [r, g, b] = c.color.map((x) => Math.min(255, x * glow));
    ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${alpha * OPACITY})`;
    ctx.fillText(
      c.glyph,
      originX + (c.col + 0.5) * cellW + dx,
      originY + (c.row + 0.5) * cellH + dy,
    );
  }
}

addEventListener("resize", resize);
resize();
if (reduceMotion) {
  draw(0.6);
} else {
  const loop = (ms) => {
    draw(ms / 1000);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
