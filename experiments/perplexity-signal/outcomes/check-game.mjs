// The fixed outcome checklist of SIGNAL-01, in headless Chrome: node check-game.mjs <pong.html> [label] [screenshot.png] --playwright=<folder of playwright-core> --chrome=<Chrome program>
// One JSON line: six items as yes | no | unknown, the first console error, and notes on how each was decided.
// Drawing calls of 2D canvases are logged, so that the ball is told from a paddle that moves by itself.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const given = Object.fromEntries(process.argv.filter((a) => a.startsWith("--")).map((a) => a.slice(2).split(/=(.*)/s).slice(0, 2)));
const [file, label = file, picture] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const { chromium } = createRequire(resolve(given.playwright, "package.json"))(resolve(given.playwright));
const out = { run: label, file: true, loads: "no", drawn: "unknown", ball_moves: "unknown", paddle_answers: "unknown", miss_scores: "unknown", play_goes_on: "unknown", first_console_error: null, notes: {} };
const finish = () => console.log(JSON.stringify(out));
if (!existsSync(file)) { console.log(JSON.stringify({ run: label, file: false })); process.exit(0); }

const hook = () => {
  const state = (window.__log = { frame: [], last: [], w: 0, h: 0 });
  const P = CanvasRenderingContext2D.prototype;
  const place = (c, x, y, w, h) => { const m = c.getTransform(); return { x: m.a * x + m.e, y: m.d * y + m.f, w: Math.abs(m.a * w), h: Math.abs(m.d * h) }; };
  const add = (c, kind, box, text) => { state.w = c.canvas.width; state.h = c.canvas.height; state.frame.push({ kind, ...box, text }); };
  const rect = (name) => { const old = P[name]; if (old) P[name] = function (x, y, w, h, ...r) { add(this, "rect", place(this, x, y, w, h)); return old.call(this, x, y, w, h, ...r); }; };
  rect("fillRect"); rect("roundRect"); rect("rect");
  const arc = P.arc; P.arc = function (x, y, r, ...a) { add(this, "arc", place(this, x - r, y - r, 2 * r, 2 * r)); return arc.call(this, x, y, r, ...a); };
  // A filled path of lines and curves, such as a paddle with round corners, counts as the rectangle around its points.
  let path = []; const begin = P.beginPath; P.beginPath = function () { path = []; return begin.call(this); };
  for (const [name, ends] of [["moveTo", [0]], ["lineTo", [0]], ["quadraticCurveTo", [0, 2]], ["bezierCurveTo", [0, 2, 4]], ["arcTo", [0, 2]]]) { const old = P[name]; P[name] = function (...a) { const b = ends.map((i) => place(this, a[i], a[i + 1], 0, 0)); path.push(...b); return old.apply(this, a); }; }
  const fill = P.fill; P.fill = function (...a) { if (path.length >= 4) { const xs = path.map((q) => q.x), ys = path.map((q) => q.y); const x = Math.min(...xs), y = Math.min(...ys); add(this, "rect", { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }); } return fill.apply(this, a); };
  for (const name of ["fillText", "strokeText"]) { const old = P[name]; P[name] = function (t, x, y, ...a) { add(this, "text", place(this, x, y, 0, 0), String(t)); return old.call(this, t, x, y, ...a); }; }
  const raf = window.requestAnimationFrame.bind(window);
  const turn = () => { if (state.frame.length) { state.last = state.frame; state.frame = []; } raf(turn); }; raf(turn);
};
const read = (page) => page.evaluate(() => {
  const s = window.__log, W = s.w, H = s.h, f = s.last;
  const boxes = f.filter((d) => d.kind !== "text" && d.w > 0 && d.h > 0 && !(d.w >= W * 0.9 && d.h >= H * 0.9));
  const paddles = boxes.filter((d) => d.kind === "rect" && d.h >= 2.5 * d.w && d.h >= H * 0.08 && d.h <= H * 0.6);
  const side = (left) => paddles.filter((d) => (left ? d.x + d.w / 2 < W * 0.2 : d.x + d.w / 2 > W * 0.8)).at(-1)?.y ?? null;
  const near = (d) => d.w <= W * 0.08 && d.w >= 3 && Math.abs(d.w - d.h) <= 0.35 * Math.max(d.w, d.h);
  const ball = boxes.filter((d) => d.kind === "arc" && near(d)).at(-1) ?? boxes.filter((d) => d.kind === "rect" && near(d) && Math.abs(d.x + d.w / 2 - W / 2) > 4).at(-1) ?? boxes.filter((d) => d.kind === "rect" && near(d)).at(-1);
  const drawn = f.filter((d) => d.kind === "text").map((d) => d.text).join("|");
  // Every paddle that is not part of the middle line, in the order it is drawn, for games whose paddles do not stand one on each side.
  const off = paddles.filter((d) => Math.abs(d.x + d.w / 2 - W / 2) > W * 0.02).filter((d, i, all) => all.findIndex((o) => Math.abs(o.x - d.x) < 4 && Math.abs(o.y - d.y) < 4 && Math.abs(o.h - d.h) < 9) === i);
  const places = off.length; const first = off.length === 2 ? off[0].y : null, second = off.length === 2 ? off[1].y : null;
  return { W, H, places, first, second, left: side(true), right: side(false), ball: ball ? { x: ball.x + ball.w / 2, y: ball.y + ball.h / 2 } : null, things: boxes.length, numbers: `${document.body.innerText}|${drawn}`.match(/\d+/g)?.join(",") ?? "", text: `${document.body.innerText}|${drawn}`.replace(/\s+/g, " ").slice(0, 300) };
});
const wait = (page, ms) => page.waitForTimeout(ms);
const apart = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null);
async function moves(page, ms = 1000) { // the ball in three looks; a serve pause in one of them does not count against it
  const seen = []; for (let i = 0; i < 4; i++) { seen.push((await read(page)).ball); await wait(page, ms / 3); }
  if (seen.every((b) => !b)) return null;
  return seen.some((b, i) => i && apart(b, seen[i - 1]) > 1);
}
async function start(page) { // gives input only while the ball stands still
  const did = [];
  const going = async () => { const yes = (await moves(page)) === true; if (yes) did.moved = true; return yes; };
  if (await going()) return did;
  const button = page.locator("button:visible, [onclick]:visible, a:visible").filter({ hasText: /start|play|begin|new game|restart|serve/i }).first();
  const steps = [
    ["button", async () => { if (await button.count()) await button.click({ timeout: 1500 }); else return false; }],
    ["click", async () => { const c = page.locator("canvas:visible").first(); const b = (await c.count()) ? await c.boundingBox() : null; await page.mouse.click(b ? b.x + b.width / 2 : 700, b ? b.y + b.height / 2 : 600); }],
    ["Space", () => page.keyboard.press("Space")], ["Enter", () => page.keyboard.press("Enter")],
  ];
  for (const [name, act] of steps) { try { if ((await act()) === false) continue; } catch { continue; } did.push(name); if (await going()) break; }
  return did;
}
const browser = await chromium.launch({ executablePath: given.chrome, headless: true, args: ["--disable-gpu", "--mute-audio"] });
try {
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1200 } });
    page.on("pageerror", (e) => (out.first_console_error ??= String(e.message).slice(0, 300)));
    page.on("console", (m) => { if (m.type() === "error") out.first_console_error ??= m.text().slice(0, 300); });
    page.on("dialog", (d) => { out.notes.dialog ??= d.message().slice(0, 120); d.accept().catch(() => {}); });
    await page.addInitScript(hook);
    await page.goto(pathToFileURL(resolve(file)).href, { waitUntil: "load", timeout: 15000 });
    await wait(page, 700); return page;
  };
  let page = await open();
  out.loads = out.first_console_error ? "no" : "yes";
  const shot = () => page.screenshot();
  const before = await shot();
  const did = await start(page); const began = did.moved || (await moves(page)); if (did.length) out.notes.start = [...did];
  const now = await read(page);
  const a = await shot(); await wait(page, 1000); const b = await shot();
  if (picture) await page.screenshot({ path: picture });
  const blank = await browser.newPage({ viewport: { width: 1400, height: 1200 } }); const empty = await blank.screenshot(); await blank.close();
  if (a.equals(empty)) out.drawn = "no";
  else if (now.left !== null && now.right !== null && now.ball) out.drawn = "yes";
  else if (now.places === 2 && now.ball) { out.drawn = "yes"; out.notes.paddle_out_of_place = true; } // two paddles stand there, one of them not at its side
  else if (!now.things && (await page.locator("canvas").count())) { out.drawn = "no"; out.notes.drawn = "a canvas is used and nothing is on it"; }
  else out.notes.drawn = `left ${now.left}, right ${now.right}, ball ${!!now.ball}; a picture is there`;
  const ball = await moves(page);
  if (ball === null) { out.ball_moves = out.drawn === "no" || (a.equals(b) && before.equals(a)) ? "no" : "unknown"; } else { out.ball_moves = began || ball ? "yes" : "no"; if (began && !ball) out.notes.ball_stood_still_later = true; }

  // 4, the keys: a paddle that stood still without keys goes up on the one key and down on the other.
  const held = {};
  for (let round = 0; round < 3 && out.paddle_answers !== "yes"; round++) for (const [up, down] of [["w", "s"], ["ArrowUp", "ArrowDown"]]) {
    await page.close(); page = await open(); await start(page);
    const way = {};
    for (const key of [up, down]) {
      if ((await moves(page, 450)) === false) await start(page);
      const p0 = await read(page); await wait(page, 200); const p1 = await read(page);
      await page.keyboard.down(key); await wait(page, 350); const p2 = await read(page); await page.keyboard.up(key); await wait(page, 100);
      for (const s of ["left", "right", "first", "second"]) if (p0[s] !== null && p2[s] !== null && Math.abs(p1[s] - p0[s]) < 0.5) (way[s] ??= {})[key] = Math.round(p2[s] - p1[s]);
    }
    for (const s of ["left", "right", "first", "second"]) if (way[s]?.[up] < 0 && way[s]?.[down] > 0) { held[s] = [...(held[s] ?? []), `${up}/${down}`]; out.paddle_answers = "yes"; }
    held.last = way;
  }
  out.notes.keys_move_a_paddle = out.paddle_answers === "yes"; out.notes.keys = held;
  // Item 4 holds for the pointer too: the same paddle goes to the height of the mouse, up and down, in two of three rounds.
  { // The place of the canvas is asked before each move, since a click or a key may scroll the page.
    const at = () => page.locator("canvas:visible").first().boundingBox({ timeout: 1000 }).catch(() => null);
    const follows = async (drag) => { const hits = { left: 0, right: 0, first: 0, second: 0 };
      if (await at()) for (let i = 0; i < 3 && Math.max(...Object.values(hits)) < 2; i++) {
        await page.close(); page = await open(); await start(page);
        if ((await moves(page, 450)) === false) await start(page);
        const go = async (part) => { const c = await at(); if (!c) return read(page); await page.mouse.move(c.x + c.width / 2, c.y + c.height * part, { steps: 4 }); await wait(page, 900); return read(page); };
        if (drag) { const c = await at(); await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2); await page.mouse.down(); }
        const high = await go(0.25); const low = await go(0.75); if (drag) await page.mouse.up();
        const want = high.H * 0.5; for (const s of ["left", "right", "first", "second"]) if (high[s] !== null && low[s] !== null && Math.abs(low[s] - high[s] - want) < want * 0.25) hits[s]++;
      } return Math.max(...Object.values(hits)) >= 2; };
    // A paddle that goes up and down as the mouse goes sideways: the same place for the same mouse, another one for another mouse.
    const sideways = async () => { const hits = { left: 0, right: 0, first: 0, second: 0 };
      if (await at()) for (let i = 0; i < 3 && Math.max(...Object.values(hits)) < 2; i++) {
        await page.close(); page = await open(); await start(page);
        const go = async (part) => { const c = await at(); if (!c) return read(page); await page.mouse.move(c.x + c.width * part, c.y + c.height / 2, { steps: 4 }); await wait(page, 700); return read(page); };
        const a = await go(0.2), b = await go(0.5), c = await go(0.2), d = await go(0.5);
        for (const s of ["left", "right", "first", "second"]) if ([a, b, c, d].every((q) => q[s] !== null) && Math.abs(a[s] - c[s]) < a.H * 0.03 && Math.abs(b[s] - d[s]) < a.H * 0.03 && Math.abs(a[s] - b[s]) > a.H * 0.15) hits[s]++;
      } if (Math.max(...Object.values(hits)) >= 2) out.notes.mouse_sideways = true; return Math.max(...Object.values(hits)) >= 2; };
    out.notes.mouse_moves_a_paddle = (await follows(false)) || (!out.notes.keys_move_a_paddle && (await sideways())) || (!out.notes.keys_move_a_paddle && (await follows(true))); }
  if (out.notes.mouse_moves_a_paddle) out.paddle_answers = "yes";
  if (out.paddle_answers !== "yes") out.paddle_answers = out.drawn !== "no" && now.left === null && now.right === null && !now.places ? "unknown" : "no";
  await page.close();

  // 5 and 6, with no input after the start, each on a fresh page. The serve is often random, so three pages are played and the majority counts.
  const points = [];
  for (let turn = 0; turn < 3; turn++) {
    page = await open(); await start(page);
    const point = { miss: "unknown", on: "unknown" }; points.push(point);
    const last = await read(page); const first = last.numbers; let left = 0; let was = last.ball; let changed = false; let stood = 0; const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      await wait(page, 100); const s = await read(page);
      if (s.ball && (s.ball.x < 0 || s.ball.x > s.W)) left++;
      // A miss that is never drawn outside the field: the ball was near a side and stands near the middle a tenth of a second later.
      else if (s.ball && was && (was.x < s.W * 0.2 || was.x > s.W * 0.8) && Math.abs(s.ball.x - s.W / 2) < s.W * 0.12) left++;
      stood = !s.ball || (was && Math.abs(s.ball.x - was.x) < 0.5) ? stood + 1 : 0;
      if (s.ball) was = s.ball;
      if (s.numbers !== first) { changed = true; Object.assign(point, { after_s: Math.round((Date.now() - t0) / 100) / 10, from: first.slice(0, 60), to: s.numbers.slice(0, 60) }); break; }
      if (stood >= 150) break; // for fifteen seconds no ball goes sideways, as when it sticks to a paddle: nothing can score any more
    }
    if (changed) {
      point.miss = "yes"; let on = null;
      for (let i = 0; i < 4 && on !== true; i++) on = await moves(page, 1200);
      point.on = on === null ? "unknown" : on ? "yes" : "no";
      if (on === false) { const d = await start(page); Object.assign(point, { input_given: [...d], moves_after_input: await moves(page) }); }
    } else {
      point.miss = left || stood >= 150 || out.ball_moves === "no" ? "no" : "unknown";
      point.why = left ? `the ball left the field ${left} times and no number changed` : stood >= 150 ? "the ball is stuck: it no longer goes sideways" : "no number changed and the ball was not seen to leave the field";
      if (out.ball_moves === "no") point.on = "no";
    }
    await page.close();
  }
  const most = (name) => ["yes", "no", "unknown"].find((v) => points.filter((q) => q[name] === v).length >= 2) ?? "unknown";
  out.miss_scores = most("miss"); out.play_goes_on = most("on"); out.notes.points = points.map(({ miss, on, ...rest }) => ({ seen: `miss ${miss}, on ${on}`, ...rest }));
} catch (e) { out.notes.stopped = String(e.message).slice(0, 200); } finally { await browser.close(); }
finish();
