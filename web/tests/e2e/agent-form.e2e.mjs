// The agents an agent may launch, ticked in its form, in a real browser on the real server: what is offered, what is
// saved, what a predefined agent shows, and that the form opens again as it was saved.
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
const SCOUT = "1e0a0111-0000-4000-8000-000000000002";

let home;
let server;
let browser;

before(async () => {
  if (skip) return;
  home = await mkdtemp(join(tmpdir(), "littlewhale-agent-form-"));
  server = await startWebServer({ home, port: 0 });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

const api = async (method, path, body) => {
  const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  assert.ok(response.ok, `${method} ${path}: ${response.status}`);
  return response.json();
};
const agentNow = async (id) => (await api("GET", "/api/agents")).agents.find((agent) => agent.id === id);

test("the agents an agent may launch are ticked in its form, kept, and shown so again; all ticked is any", { skip }, async (t) => {
  const [lead, reader, writer, loner] = await Promise.all(["Lead", "Reader", "Writer", "Loner"].map((name) => api("POST", "/api/agents", { name })));
  await api("POST", "/api/swarms", { name: "Team", agents: [lead, reader, writer].map(({ id }) => ({ agentId: id })), subagents: { enabled: true, agentIds: [reader.id, writer.id] } });

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(server.url);
  /** Draw the Agents view on its own, over the desktop's code, and open an agent's form from it. */
  await page.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
  await page.evaluate(async () => {
    const { renderAgents } = await import("/agents.js");
    const list = Object.assign(document.createElement("ul"), { id: "agents-under-test" });
    list.style.display = "none";
    document.body.append(list);
    renderAgents(list, list);
  });
  /** Open an item of the view as a double click does. */
  const openItem = async (item) => {
    await item.waitFor({ state: "attached" });
    await item.evaluate((button) => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      button.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
    });
  };
  const form = async (id) => {
    await openItem(page.locator(`#agents-under-test [data-agent="${id}"]`));
    const win = page.locator(`[data-window-id="agent-${id}"]`);
    await win.locator('[data-field="launches"] .provider-form-note').filter({ hasText: /\S/ }).waitFor();
    return win;
  };
  const field = (win) => win.getByRole("group", { name: "Agents it may launch" });
  const ticks = (win) => field(win).getByRole("checkbox").evaluateAll((boxes) => boxes.map((box) => [box.closest("label").textContent, box.checked]));
  const confirm = async (win) => {
    await win.getByRole("button", { name: "Confirm" }).click();
    await win.waitFor({ state: "detached" });
  };

  let win = await form(reader.id);
  assert.deepEqual(await ticks(win), [["Reader", true], ["Writer", true]], "those the swarm lets be launched, all ticked until the user says otherwise");
  await field(win).getByLabel("Writer").uncheck();
  if (process.env.LITTLEWHALE_SHOTS) {
    await field(win).scrollIntoViewIfNeeded();
    await win.screenshot({ path: join(process.env.LITTLEWHALE_SHOTS, "agent-form-launches.png") });
  }
  await Promise.all([page.waitForResponse((response) => response.request().method() === "PUT"), confirm(win)]);
  assert.deepEqual((await agentNow(reader.id)).launches, [reader.id]);

  await page.waitForTimeout(300); // the view draws the saved agent
  win = await form(reader.id);
  assert.deepEqual(await ticks(win), [["Reader", true], ["Writer", false]]);
  await field(win).getByLabel("Writer").check();
  await Promise.all([page.waitForResponse((response) => response.request().method() === "PUT"), confirm(win)]);
  assert.equal((await agentNow(reader.id)).launches, undefined, "all ticked is any, and names nobody");

  win = await form(loner.id);
  assert.deepEqual(await ticks(win), []);
  assert.match(await field(win).textContent(), /It is in no swarm that lets its agents launch subagents\./);
  await confirm(win);

  for (const folder of ["LittleWhale", "Mini Coder"]) await openItem(page.locator("#agents-under-test button", { hasText: folder }).first());
  win = await form(SCOUT);
  assert.deepEqual(await ticks(win), [["Mini Scout", true], ["Mini Builder", false], ["Mini Checker", false]], "a predefined agent shows its own");
  assert.deepEqual(errors, []);
});
