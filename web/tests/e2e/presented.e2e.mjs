// A finished page handed over in a run's journal, in a real browser on the real server and engine, against the
// engine's scripted model: a harness writes a game and presents it; the game runs at once from the file on disk,
// sandboxed; it goes on where it was while messages arrive around it; and its links open, download, and copy the real
// file and open its folder in the file manager, or give the folder to copy where there is none. The browser is a
// Chrome or Chromium of this machine, driven by the Playwright of DeepSeek Harness: without either, it is skipped.
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { call, say, startScriptedModel, systemText } from "../../../engine/testing/scripted-model/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { clickInFrame } from "./frame-click.mjs";
import { askedOfFileManager, startWebServer } from "./web-server.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;

/** A game as a small model writes one: a counter each click raises, and what its origin may not reach. */
const GAME = `<!doctype html><html><head><title>Blocks</title></head><body>
<button id="play" onclick="count.textContent = Number(count.textContent) + 1">Drop</button><output id="count">0</output><p id="storage"></p><p id="outside"></p>
<script>
const count = document.getElementById("count");
const note = (id, text) => (document.getElementById(id).textContent = text);
try { localStorage.x = 1; note("storage", "storage"); } catch { note("storage", "no storage"); }
try { parent.document.title; note("outside", parent === window ? "alone" : "reached"); } catch { note("outside", "kept apart"); }
</script></body></html>`;
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));

let home;
let server;
let browser;
let model;
let run;
let folder;
const kept = { DISPLAY: process.env.DISPLAY, WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY };

const api = async (method, path, body) => {
  const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const answer = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
  return answer;
};
async function answered(text) {
  for (const end = Date.now() + 120_000; Date.now() < end; ) {
    const last = (await api("GET", `/api/runs/${run.id}`)).messages.at(-1);
    if (last?.error) throw new Error(`The harness failed: ${last.text}`);
    if (last?.text === text) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`The harness never answered "${text}".`);
}

before(async () => {
  if (skip) return;
  home = await mkdtemp(join(tmpdir(), "littlewhale-presented-"));
  model = await startScriptedModel({
    models: {
      lead: {
        contextWindow: 32_000,
        maxOutput: 4096,
        script: [call("write", { file_path: "out/blocks.html", content: GAME }), call("present", { files: [{ path: "out/blocks.html", description: "The game." }] }), say("The game is ready."), say("Glad you like it."), say("You are welcome.")],
      },
    },
    routes: [{ match: isTitle, respond: say("A game") }],
  });
  server = await startWebServer({ home, port: 0 });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const agent = await api("POST", "/api/agents", { name: "Maker", models: [{ providerId: provider.id, modelId: "lead" }], prompts: [{ text: "You make games." }], tools: ["vendor/deepseek-harness/files/write.json", "vendor/deepseek-harness/other/present.json"] });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const harness = await api("POST", "/api/harnesses", { name: "Maker", swarmIds: [swarm.id] });
  const workflow = await api("POST", "/api/workflows", {
    name: "Games",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: harness.id, label: "Maker", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  });
  run = await api("POST", "/api/runs", { workflowId: workflow.id, name: "Games", logGroup: { name: "Games" }, environment: { name: "Games" } });
  folder = join(await realpath(join(home, "environments", "Games")), "out");
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Make a falling-block game." });
  await answered("The game is ready.");
});
after(async () => {
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await browser?.close();
  await server?.close();
  await model?.close();
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** The run's journal in a browser of its own. */
async function journal(t) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(server.url);
  await page.evaluate(async (id) => void (await import("/run-view.js")).openRunView(id), run.id);
  const frame = page.locator(".run-chat-thread iframe");
  await frame.waitFor();
  return { page, frame, game: page.frameLocator(".run-chat-thread iframe") };
}

test("a presented game runs at once in the journal, sandboxed, and goes on while messages arrive", { skip }, async (t) => {
  const { page, frame, game } = await journal(t);
  assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
  await clickInFrame(game.locator("#play"));
  await clickInFrame(game.locator("#play"));
  assert.equal(await game.locator("#count").textContent(), "2");
  assert.equal(await game.locator("#storage").textContent(), "no storage");
  assert.equal(await game.locator("#outside").textContent(), "kept apart");
  const box = await frame.boundingBox();
  await api("POST", `/api/runs/${run.id}/messages`, { text: "I like it." });
  await page.locator(".run-chat-thread").getByText("Glad you like it.").waitFor();
  assert.equal(await game.locator("#count").textContent(), "2", "the game did not start over");
  assert.ok(Math.abs((await frame.boundingBox()).y - box.y) < 2, "the game stayed under the user's hand");
  await clickInFrame(game.locator("#play"));
  assert.equal(await game.locator("#count").textContent(), "3");
  assert.deepEqual(page.errors, []);
});

test("shown as a chat, the newest message is last and in sight, and the game goes on there too", { skip }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(server.url);
  await page.evaluate(async (id) => {
    const [{ openWindow }, { desktop }, { mountRun }] = await Promise.all([import("/window.js"), import("/desktops.js"), import("/run-view.js")]);
    const holder = document.createElement("div");
    openWindow({ id: "chat", title: "Chat", host: desktop() }).querySelector(".window-body").append(holder);
    mountRun(holder, id, { chat: true });
  }, run.id);
  const chat = page.locator('[data-window-id="chat"]');
  const game = chat.frameLocator("iframe");
  await clickInFrame(game.locator("#play"));
  assert.equal(await game.locator("#count").textContent(), "1");
  await chat.getByLabel("Message").fill("Thank you.");
  await chat.getByLabel("Message").press("Enter");
  const last = chat.locator(".run-chat-thread > li").last();
  await last.getByText("You are welcome.").waitFor();
  assert.equal(await game.locator("#count").textContent(), "1", "the game did not start over");
  const below = await chat.locator(".run-chat-log").evaluate((log) => log.querySelector(".run-chat-thread > li:last-child").getBoundingClientRect().bottom - log.getBoundingClientRect().bottom);
  assert.ok(below <= 1, `the answer is in sight, not ${below} pixels below`);
});

test("its links open, download, and copy the real file", { skip }, async (t) => {
  const { page } = await journal(t);
  const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "blocks.html" }).click()]);
  await tab.locator("#play").click();
  assert.equal(await tab.locator("#count").textContent(), "1");
  assert.equal(await tab.locator("#storage").textContent(), "no storage", "a tab of its own is sandboxed too");
  assert.equal(await tab.evaluate(() => origin), "null");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download" }).click()]);
  assert.equal(download.suggestedFilename(), "blocks.html");
  assert.equal(await readFile(await download.path(), "utf8"), await readFile(join(folder, "blocks.html"), "utf8"));
  await page.getByRole("button", { name: "Copy code" }).click();
  await page.getByText("The page's code is copied.").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), GAME);
});

test("its folder opens in the computer's file manager", { skip: skip || (process.platform === "win32" && "the stand-in for Windows's file manager notes nothing") }, async (t) => {
  const { page } = await journal(t);
  process.env.DISPLAY = ":99"; // Linux opens a folder only on a desktop
  await Promise.all([page.waitForResponse((response) => response.url().endsWith("/folder") && response.ok()), page.getByRole("button", { name: "Open folder" }).click()]);
  assert.deepEqual(askedOfFileManager().at(-1), process.platform === "darwin" ? ["-R", join(folder, "blocks.html")] : [folder]);
  assert.equal(await page.locator(".run-shown-said").isVisible(), false, "there is nothing to say");
});

test("its folder is given to copy where there is no file manager", { skip: skip || (process.platform !== "linux" && "macOS and Windows always have a desktop") }, async (t) => {
  const { page } = await journal(t);
  delete process.env.DISPLAY;
  delete process.env.WAYLAND_DISPLAY;
  await page.getByRole("button", { name: "Open folder" }).click();
  await page.getByText("has no desktop").waitFor();
  assert.equal(await page.locator(".run-shown-said code").textContent(), folder);
  await page.getByRole("button", { name: "Copy the path" }).click();
  await page.getByText("Copied.").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), folder);
});
