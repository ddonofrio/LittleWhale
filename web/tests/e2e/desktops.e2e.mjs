// LittleWhale's desktops in a real browser, on the real server: the User View opens first, Advanced View is on its
// left with the icons, each desktop keeps its windows, the switcher works by mouse, keyboard, and touch, reduced
// motion shows the other desktop at once, a run that finishes while another desktop is shown changes nothing there,
// and a third desktop is only one more entry. The browser is a Chrome or Chromium of this machine, driven by the
// Playwright of DeepSeek Harness: without either, the tests are skipped and say so.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { startWebServer } from "./web-server.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;

const SHOWN = '.desktop[data-place="shown"]';
let home;
let server;
let browser;

before(async () => {
  if (skip) return;
  home = await mkdtemp(join(tmpdir(), "littlewhale-desktops-"));
  server = await startWebServer({ home, port: 0 });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** Open LittleWhale in a browser of its own, once Advanced View has its icons. */
async function open(t, options = {}, prepare = async () => {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await prepare(page);
  await page.goto(server.url);
  await page.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
  return page;
}
const shown = (page) => page.locator(SHOWN).getAttribute("data-desktop-id");
const settled = (page) => page.waitForFunction(() => !document.getAnimations().some((one) => one.transitionProperty === "transform"));
async function step(page, key) {
  await page.keyboard.press(`Control+Alt+${key}`);
  await settled(page);
}

test("LittleWhale opens on User View, and the keyboard goes left to Advanced View and back", { skip }, async (t) => {
  const page = await open(t);
  assert.equal(await shown(page), "user");
  assert.equal(await page.getByRole("button", { name: "Mini Coder", exact: true }).isVisible(), true);
  assert.equal(await page.locator('[data-desktop-id="user"]').innerText(), "Mini Coder", "User View shows its icons and no other text");
  assert.equal(await page.locator('[data-icon-id="my-little-whale"]').isVisible(), false);
  await step(page, "ArrowRight");
  assert.equal(await shown(page), "user", "there is nothing to the right");
  await step(page, "ArrowLeft");
  assert.equal(await shown(page), "advanced");
  assert.equal(await page.locator('[data-icon-id="my-little-whale"]').isVisible(), true);
  assert.equal(await page.getByRole("button", { name: "Mini Coder", exact: true }).isVisible(), false);
  await step(page, "ArrowRight");
  assert.equal(await shown(page), "user");
  assert.deepEqual(page.errors, []);
});

test("a window stays as it was left while another desktop is shown, and does not follow", { skip }, async (t) => {
  const page = await open(t);
  await step(page, "ArrowLeft");
  await page.locator('[data-icon-id="my-little-whale"]').click();
  const win = page.locator('[data-window-id="my-little-whale"]');
  await win.locator(".sidebar").waitFor();
  await page.waitForTimeout(250);
  const bar = await win.locator(".window-bar").boundingBox();
  await page.mouse.move(bar.x + 200, bar.y + 20);
  await page.mouse.down();
  await page.mouse.move(bar.x + 260, bar.y + 60);
  await page.mouse.up();
  await win.evaluate((el) => (el.mark = "the same element"));
  const left = await win.boundingBox();
  await step(page, "ArrowRight");
  assert.equal(await win.isVisible(), false);
  assert.equal(await page.locator(`${SHOWN} .window`).count(), 0);
  await step(page, "ArrowLeft");
  assert.equal(await win.isVisible(), true);
  assert.deepEqual(await win.boundingBox(), left);
  assert.equal(await win.evaluate((el) => el.mark), "the same element");
  assert.equal(await win.evaluate((el) => el.contains(document.activeElement)), true, "the focus is back in the window");
  await page.keyboard.press("Escape");
  await win.waitFor({ state: "detached" });
});

test("windows open on the desktop shown, and asking for one open elsewhere goes to it", { skip }, async (t) => {
  const page = await open(t);
  const openHere = (id) =>
    page.evaluate(async (id) => {
      const [{ openWindow }, { desktop }] = await Promise.all([import("/window.js"), import("/desktops.js")]);
      openWindow({ id, title: id, host: desktop() });
    }, id);
  await openHere("first");
  assert.equal(await page.locator('[data-desktop-id="user"] [data-window-id="first"]').isVisible(), true);
  await step(page, "ArrowLeft");
  await openHere("second");
  assert.equal(await page.locator('[data-desktop-id="advanced"] [data-window-id="second"]').isVisible(), true);
  await openHere("first");
  await settled(page);
  assert.equal(await shown(page), "user");
  assert.equal(await page.locator('[data-window-id="first"]').count(), 1);
});

test("the switcher shows the desktops' names on hover, and a click on one goes there", { skip }, async (t) => {
  const page = await open(t);
  const names = page.locator(".desktop-switcher-list");
  assert.equal(await names.isVisible(), false);
  await page.locator(".desktop-switcher-handle").hover();
  assert.deepEqual(await names.getByRole("button").allTextContents(), ["Advanced View", "User View"]);
  assert.equal(await names.getByRole("button", { name: "User View" }).getAttribute("aria-current"), "true");
  await names.getByRole("button", { name: "Advanced View" }).click();
  await settled(page);
  assert.equal(await shown(page), "advanced");
  assert.equal(await names.isVisible(), false);
});

test("the switcher works with the keyboard alone, and Escape closes it", { skip }, async (t) => {
  const page = await open(t);
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(".desktop-switcher-handle").evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  const names = page.locator(".desktop-switcher-list");
  assert.equal(await names.isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await names.isVisible(), false);
  assert.equal(await page.locator(".desktop-switcher-handle").evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await settled(page);
  assert.equal(await shown(page), "advanced");
});

test("the switcher works by touch", { skip }, async (t) => {
  const page = await open(t, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await page.locator(".desktop-switcher-handle").tap();
  await page.locator(".desktop-switcher-list").getByRole("button", { name: "Advanced View" }).tap();
  await settled(page);
  assert.equal(await shown(page), "advanced");
  await page.locator('[data-icon-id="my-little-whale"]').tap();
  assert.equal(await page.locator('[data-window-id="my-little-whale"]').isVisible(), true);
  await page.locator(".desktop-switcher-handle").tap();
  await page.locator(".desktop-switcher-list").getByRole("button", { name: "User View" }).tap();
  await settled(page);
  assert.equal(await shown(page), "user");
});

test("the desktops slide toward the target's side, and reduced motion shows it at once", { skip }, async (t) => {
  /** Where both desktops are at the switch and a little into it, in widths of the page. */
  const slide = (page) =>
    page.evaluate(async () => {
      const { desktops } = await import("/desktops.js");
      const at = (id) => desktops.host(id).getBoundingClientRect().left / innerWidth;
      desktops.show("advanced");
      const start = [at("advanced"), at("user")];
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { start, later: [at("advanced"), at("user")] };
    });
  const moving = await slide(await open(t));
  assert.deepEqual(moving.start, [-1, 0]);
  assert.ok(moving.later[0] > -1 && moving.later[1] > 0, `both moved right: ${moving.later}`);
  const still = await slide(await open(t, { reducedMotion: "reduce" }));
  assert.deepEqual(still.start, [0, 1]);
});

test("a run that finishes while User View is shown opens its window on Advanced View and marks it", { skip }, async (t) => {
  let status = "running";
  const run = () => ({ id: "r1", name: "Report", workflowId: "w1", workflow: { name: "Report", nodes: [], edges: [] }, status, startedAt: new Date().toISOString(), messages: [], waitingOn: [], interactions: [] });
  const page = await open(t, {}, (page) => page.route("**/api/runs", (route) => route.fulfill({ json: { runs: [run()] } })));
  await page.locator('[data-icon-id="run-r1"]').waitFor({ state: "attached" });
  status = "finished";
  await page.evaluate(() => document.dispatchEvent(new Event("runs-changed")));
  const win = page.locator('[data-desktop-id="advanced"] [data-window-id="run-view-r1"]');
  await win.waitFor({ state: "attached" });
  assert.equal(await shown(page), "user");
  assert.equal(await page.locator(`${SHOWN} .window`).count(), 0);
  assert.equal(await page.locator(".desktop-switcher").getAttribute("data-attention"), "true");
  assert.match(await page.locator(".desktop-switcher [role=status]").textContent(), /Advanced View/);
  await step(page, "ArrowLeft");
  assert.equal(await win.isVisible(), true);
  assert.equal(await win.evaluate((el) => el.contains(document.activeElement)), true);
  assert.equal(await page.locator(".desktop-switcher").getAttribute("data-attention"), null);
});

test("one more desktop is one more entry: it gets its place, its name in the switcher, and its slide", { skip }, async (t) => {
  const page = await open(t);
  await page.evaluate(async () => {
    const { desktops } = await import("/desktops.js");
    desktops.add({ id: "third", label: "Third View", render: (host) => (host.textContent = "Third") });
  });
  await step(page, "ArrowRight");
  assert.equal(await shown(page), "third");
  await page.locator(".desktop-switcher-handle").hover();
  assert.deepEqual(await page.locator(".desktop-switcher-list").getByRole("button").allTextContents(), ["Advanced View", "User View", "Third View"]);
});
