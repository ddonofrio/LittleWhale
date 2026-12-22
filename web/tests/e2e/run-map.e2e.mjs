// The map of a run in a real browser, on the real server and engine, against the engine's scripted model: Mini Coder's
// lead launches subagents one after another until they do not fit in a small window; each is reached by panning with the
// mouse, the wheel, the keys, and touch; a click still selects; and in a larger window all of them are in the area
// again. The browser is a Chrome or Chromium of this machine, driven by the Playwright of DeepSeek Harness: without
// either, the tests are skipped and say so.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { call, say, startScriptedModel, toolNames, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { MINI_CODER_WORKFLOW } from "../../public/mini-coder-setup.js";
import { startWebServer } from "./web-server.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;
const RUN_MS = 180_000; // a runtime starts slowly when the end-to-end tests run side by side
const SUBAGENTS = 14;
const HELD = 9; // the lead waits here until the test lets it go on, so that agents arrive while the map is looked at

let release;
const released = new Promise((resolve) => (release = resolve));
/** The lead launches one subagent after another, each with a task of its own; a subagent answers at once. */
function team(request) {
  if (!toolNames(request).includes("subagent")) return say("Changed: nothing.");
  const done = toolResults(request).length;
  if (done >= SUBAGENTS) return say("All steps are done.");
  return call("subagent", { description: `step ${done + 1}`, agent: "mini-builder", prompt: `Goal: step ${done + 1}.` }, done === HELD ? { until: () => released } : {});
}

let model;
let home;
let server;
let browser;
let run;

const api = async (method, path, body) => {
  const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const answer = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
  return answer;
};

before(async () => {
  if (skip) return;
  model = await startScriptedModel({ models: { "qwen-small": { contextWindow: 32_000 } }, routes: [{ match: () => true, respond: team }] });
  home = await mkdtemp(join(tmpdir(), "littlewhale-run-map-"));
  server = await startWebServer({ home, port: 0 });
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  await api("PUT", `/api/workflows/${MINI_CODER_WORKFLOW}/options`, { model: { providerId: provider.id, modelId: "qwen-small" } });
  run = await api("POST", "/api/runs", { workflowId: MINI_CODER_WORKFLOW, name: "Steps", logGroup: { name: "Steps" }, environment: { name: "Steps" } });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Do every step." });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
});
after(async () => {
  release();
  await browser?.close();
  await server?.close();
  await model?.close();
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** Open the run's window on Advanced View, in a browser of its own. */
async function openMap(t, viewport, options = {}) {
  const context = await browser.newContext({ viewport, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(server.url);
  await page.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
  await page.evaluate(async (id) => (await import("/run-view.js")).openRunView(id), run.id);
  const win = page.locator(`[data-window-id="run-view-${run.id}"]`);
  const map = win.locator(".run-canvas");
  const agents = map.locator(".run-agent");
  await win.locator(".run-node").first().waitFor({ state: "attached" });
  return { page, win, map, agents };
}
const waitForAgents = (page, count) => page.waitForFunction((n) => document.querySelectorAll(".run-canvas .run-agent").length >= n, count, { timeout: RUN_MS });

/** What of the map is in sight now: its scroll, and the agents wholly inside its area, by their task. */
const sight = (map) =>
  map.evaluate((el) => {
    const area = el.getBoundingClientRect();
    const seen = [...el.querySelectorAll(".run-agent")].filter((agent) => {
      const box = agent.getBoundingClientRect();
      return box.left >= area.left && box.right <= area.right && box.top >= area.top && box.bottom <= area.bottom;
    });
    return { left: el.scrollLeft, top: el.scrollTop, seen: seen.map((agent) => agent.dataset.session), all: el.querySelectorAll(".run-agent").length };
  });
/** A point of the map's background, clear of every box. */
const background = (map, side) =>
  map.evaluate((el, from) => {
    const area = el.getBoundingClientRect();
    const rows = [...Array(Math.floor(area.height / 6) - 4).keys()].map((n) => (from === "bottom" ? area.bottom - 20 - n * 6 : area.top + 10 + n * 6));
    for (const y of rows) for (let x = area.left + 6; x < area.right - 24; x += 6) if (!document.elementFromPoint(x, y)?.closest(".run-node, .run-agent, .run-edge")) return { x, y };
    return null;
  }, side);
/** Wait until the map is still: the browser scrolls by the wheel and the keys over some frames. */
const settled = (map) =>
  map.evaluate(async (el) => {
    for (let still = 0, last = null; still < 10; still = last === el.scrollTop ? still + 1 : 0) {
      last = el.scrollTop;
      await new Promise(requestAnimationFrame);
    }
  });
/** Pan down with `step` until every agent has been in sight, or the map is at its end; returns how many were. */
async function reachAll(map, step) {
  const reached = new Set();
  for (;;) {
    const now = await sight(map);
    for (const id of now.seen) reached.add(id);
    if (reached.size === now.all || (await map.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1))) return reached.size;
    await step();
    await map.page().waitForFunction((top) => document.querySelector(".run-canvas").scrollTop > top, now.top, { timeout: 10_000 });
    await settled(map);
  }
}

test("agents that arrive while the map is panned leave what is looked at in its place", { skip }, async (t) => {
  const { page, map, agents } = await openMap(t, { width: 900, height: 480 });
  await waitForAgents(page, HELD + 1);
  await map.hover();
  await page.mouse.wheel(0, 90);
  await page.waitForFunction(() => document.querySelector(".run-canvas").scrollTop > 40);
  await settled(map);
  const id = (await sight(map)).seen[0];
  const place = () => map.locator(`[data-session="${id}"]`).boundingBox();
  const before = [await place(), (await sight(map)).top];
  release();
  await waitForAgents(page, SUBAGENTS + 1);
  assert.deepEqual([await place(), (await sight(map)).top], before);
  assert.equal(await agents.count(), SUBAGENTS + 1);
  assert.deepEqual(page.errors, []);
});

test("in a small window every agent is reached by dragging the background, by the wheel, and by the keys, and a click selects", { skip }, async (t) => {
  release();
  const { page, win, map } = await openMap(t, { width: 900, height: 480 });
  await waitForAgents(page, SUBAGENTS + 1);
  const start = await sight(map);
  assert.ok(start.seen.length < start.all, "the agents do not fit in this window");
  const beside = await map.evaluate((el) => [...el.querySelectorAll(".run-agent")].filter((agent) => agent.getBoundingClientRect().right > el.getBoundingClientRect().right || agent.getBoundingClientRect().left < el.getBoundingClientRect().left).length);
  assert.equal(beside, 0, "they go on downward, never to the side");
  const home = () => map.evaluate((el) => (el.scrollTop = 0));

  // The mouse: the background follows it, and letting go leaves the selection as it was.
  await map.locator(".run-agent.lead").click();
  const drag = async () => {
    const from = await background(map, "bottom");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y - 60, { steps: 4 });
    await page.mouse.move(from.x, from.y - 120, { steps: 4 });
    await page.mouse.up();
  };
  assert.equal(await reachAll(map, drag), start.all);
  assert.equal(await map.locator(".run-agent.lead.selected").count(), 1, "a drag selects nothing and deselects nothing");
  const down = (await sight(map)).top;
  const at = await background(map, "top");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 50, { steps: 5 });
  assert.equal((await sight(map)).top, down - 50, "the map goes with the pointer");
  await page.mouse.up();

  await home();
  await map.hover();
  assert.equal(await reachAll(map, () => page.mouse.wheel(0, 100)), start.all);

  // The keys, from the map itself: Tab reaches it, and no key is taken from the agents in it.
  await home();
  const spot = await background(map, "top");
  await page.mouse.click(spot.x, spot.y);
  assert.equal(await map.evaluate((el) => document.activeElement === el), true);
  assert.equal(await map.locator(".selected").count(), 0, "a click on the background selects nothing");
  assert.equal(await reachAll(map, () => page.keyboard.press("ArrowDown")), start.all);
  await page.keyboard.press("Home");
  await page.waitForFunction(() => document.querySelector(".run-canvas").scrollTop === 0);
  await settled(map); // a key pressed while the browser still ends the last scroll may be lost

  // An agent far down is selected by a click, and the journal is its own.
  await page.keyboard.press("End");
  await page.waitForFunction((top) => document.querySelector(".run-canvas").scrollTop > top, 0);
  await settled(map);
  const last = map.locator(".run-agent", { hasText: `step ${SUBAGENTS}` });
  await last.click();
  await map.locator(".run-agent.selected", { hasText: `step ${SUBAGENTS}` }).waitFor();
  await win.locator(".run-chat-thread", { hasText: `Goal: step ${SUBAGENTS}.` }).waitFor();
  assert.deepEqual(page.errors, []);
});

test("a window made larger holds every agent again, a folded panel's room included, and nothing covers anything", { skip }, async (t) => {
  release();
  const { page, win, map } = await openMap(t, { width: 1900, height: 1100 });
  await waitForAgents(page, SUBAGENTS + 1);
  const resize = async (dx, dy) => {
    const box = await win.locator('.window-resize[data-edge="se"]').boundingBox();
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
    await page.mouse.up();
    await settled(map);
  };
  const whole = async (what) => {
    const now = await sight(map);
    assert.equal(now.seen.length, now.all, what);
    assert.equal(await map.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth), true, `${what}: nothing is left to pan`);
    const boxes = await map.locator(".run-agent, .run-node").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${what}: two boxes overlap`);
  };
  await whole("at first");
  await resize(-600, -420);
  const small = await sight(map);
  assert.ok(small.seen.length < small.all, "too small for all of them");
  await resize(600, 420);
  await whole("larger again");
  const nodes = () => map.locator(".run-node").evaluateAll((all) => all.map((el) => [el.style.left, el.style.top]));
  const placed = await nodes();
  await win.getByRole("button", { name: "Fold the journal" }).click();
  await settled(map);
  await whole("with the journal folded");
  assert.deepEqual(await nodes(), placed, "the workflow's nodes stay where the user placed them");
  assert.deepEqual(page.errors, []);
});

test("on a phone, a finger moves the map", { skip }, async (t) => {
  release();
  const { page, win, map } = await openMap(t, { width: 390, height: 560 }, { hasTouch: true, isMobile: true });
  await win.getByRole("button", { name: "Canvas" }).tap();
  await waitForAgents(page, SUBAGENTS + 1);
  const cdp = await page.context().newCDPSession(page);
  const swipe = async () => {
    const from = await background(map, "bottom");
    await cdp.send("Input.synthesizeScrollGesture", { x: Math.round(from.x), y: Math.round(from.y), yDistance: -130, gestureSourceType: "touch", speed: 1600 });
  };
  const { all } = await sight(map);
  assert.equal(await reachAll(map, swipe), all);
  assert.deepEqual(page.errors, []);
});
