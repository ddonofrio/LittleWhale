// Mini Coder in a real browser, on the real server and engine, against the engine's scripted model: from User View with
// no provider to a game made by a subagent and played in the chat; the provider, the model, and the run are the ones Advanced View
// shows; and with those in place nothing is asked again. The browser is a Chrome or Chromium of this machine, driven by
// the Playwright of DeepSeek Harness: without either, the tests are skipped and say so.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { call, say, startScriptedModel, toolNames, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { MINI_CODER_WORKFLOW } from "../../public/mini-coder-setup.js";
import { startWebServer } from "./web-server.mjs";
import { clickInFrame } from "./frame-click.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;
const ANSWER_MS = 90_000; // a runtime starts slowly when the end-to-end tests run side by side

const GAME = `<!doctype html><title>Blocks</title><button id="play" onclick="count.textContent = Number(count.textContent) + 1">Drop</button><output id="count">0</output>`;
/** The team as the script plays it: the lead has the game made by a builder and presents it; anything else it answers. */
function team(request) {
  const done = toolResults(request).length;
  const tools = toolNames(request);
  if (tools.includes("write")) return done ? say("Changed: blocks.html, new") : call("write", { file_path: "blocks.html", content: GAME });
  if (!tools.includes("subagent") || !JSON.stringify(request.body).includes("puzzle")) return say("Heard: another task.");
  return [call("subagent", { description: "make the game", agent: "mini-builder", prompt: "Goal: a game in blocks.html." }), call("present", { files: [{ path: "blocks.html", description: "The game" }] })][done] ?? say("Heard: a puzzle game.");
}
const model = await startScriptedModel({
  models: { "qwen-small": { contextWindow: 32_000 }, "llama-small": { contextWindow: 32_000 } },
  routes: [{ match: () => true, respond: team }],
});
const single = await startScriptedModel({ models: { "gemma-small": { contextWindow: 32_000 } }, routes: [{ match: () => true, respond: say("Hello.") }] });
let home;
let server;
let browser;

before(async () => {
  if (skip) return;
  home = await mkdtemp(join(tmpdir(), "littlewhale-mini-coder-"));
  server = await startWebServer({ home, port: 0 });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
});
after(async () => {
  await browser?.close();
  await server?.close();
  await Promise.all([model.close(), single.close()]);
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

const api = async (method, path, body) => {
  const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  assert.ok(response.ok, `${method} ${path}: ${response.status}`);
  return response.json();
};
const keptOptions = async () => (await api("GET", "/api/workflows")).workflows.find((item) => item.id === MINI_CODER_WORKFLOW).options;
const keptModel = async () => (await keptOptions()).model;
/** The folder a run works in. */
const folderOf = async (run) => (await api("GET", "/api/environments")).environments.find((item) => item.id === run.environmentId).folder;
const runs = async () => (await api("GET", "/api/runs")).runs.filter((run) => run.workflowId === MINI_CODER_WORKFLOW);

/** Open LittleWhale in a browser of its own, and Mini Coder from its shortcut. */
async function openChat(t, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...options });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(server.url);
  await page.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
  await page.getByRole("button", { name: /^Mini Coder/ }).click();
  const win = page.locator('[data-desktop-id="user"] [data-window-id="mini-coder"]');
  await win.getByLabel("Message").waitFor();
  const panel = win.locator(".mini-coder-panel");
  return { page, win, panel, send: win.getByRole("button", { name: "Send" }), box: win.getByLabel("Message"), note: win.locator(".mini-coder-note") };
}
const answered = (win, text) => win.locator(".run-message.from-harness", { hasText: text }).first().waitFor({ timeout: ANSWER_MS });

test("with no provider, the chat opens at once and a provider and model are set up in its footer", { skip }, async (t) => {
  const { page, win, panel, send, box, note } = await openChat(t);
  assert.equal(await page.locator('.desktop[data-place="shown"]').getAttribute("data-desktop-id"), "user");
  assert.equal(await panel.isVisible(), false, "nothing covers the chat until the user asks");
  assert.equal(await win.getByLabel("Provider", { exact: true }).isVisible(), false);
  assert.equal(await win.locator('[data-action="model"]').isVisible(), false);
  await note.getByText("Mini Coder needs a model.").waitFor();
  await box.fill("Create a playable falling-block puzzle game.");
  assert.equal(await send.isDisabled(), true);

  // Sending too soon opens what is missing, and keeps the message.
  await box.press("Enter");
  await panel.getByPlaceholder("Search providers").waitFor();
  await panel.getByRole("button", { name: "Custom Provider" }).click();
  await panel.getByLabel("Name").fill("My computer");
  await panel.getByLabel("Base URL").fill("localhost:1234/v1");
  await panel.getByRole("button", { name: "Connect" }).click();
  await panel.getByText("Check that the base URL starts with http://").waitFor();
  assert.deepEqual((await api("GET", "/api/providers")).providers, []);

  // An address nothing answers at is said, and corrected in the same form.
  await panel.getByLabel("Base URL").fill("http://127.0.0.1:9/v1");
  await panel.getByRole("button", { name: "Connect" }).click();
  await panel.getByText("did not connect: could not reach the provider").waitFor();
  await panel.getByLabel("Base URL").fill(model.baseURL);
  await panel.getByRole("button", { name: "Connect" }).click();
  const search = panel.getByPlaceholder("Search models by name or vendor");
  await search.waitFor();
  assert.equal(await panel.getByRole("option").count(), 2);
  assert.equal(await send.isDisabled(), true);
  await search.fill("qwen");
  await search.press("Enter");
  await panel.waitFor({ state: "hidden" });

  // What was chosen is LittleWhale's own: one saved provider, and the workflow's Model option.
  const { providers } = await api("GET", "/api/providers");
  assert.deepEqual(providers.map((item) => [item.name, item.kind, item.baseURL]), [["My computer", "custom", model.baseURL]]);
  assert.deepEqual([(await keptModel()).providerId, (await keptModel()).modelId], [providers[0].id, "qwen-small"]);
  await page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);
  assert.equal(await box.inputValue(), "Create a playable falling-block puzzle game.");
  assert.deepEqual(await runs(), [], "nothing runs before the first message");

  // The model's settings open here, without going to another desktop.
  await win.getByRole("button", { name: "Model settings" }).click();
  const settings = page.locator('[data-desktop-id="user"] .window', { has: page.locator(".model-settings") });
  await settings.waitFor();
  await settings.getByRole("button", { name: "Close" }).click();
  await settings.waitFor({ state: "detached" });

  await box.press("Enter");
  await answered(win, "Heard: a puzzle game.");
  assert.equal(await win.locator(".run-message.from-user").count(), 1);
  const [run] = await runs();
  assert.equal(run.messages[0].text, "Create a playable falling-block puzzle game.");

  // A fresh subagent made the game, on the same model; it runs in the chat, with links to its file.
  const builder = model.requestsFor("qwen-small").find((request) => toolNames(request).includes("write"));
  assert.doesNotMatch(JSON.stringify(builder.body.messages), /puzzle/, "it sees its brief, not the conversation");
  const game = win.frameLocator(".run-chat-thread iframe");
  await clickInFrame(game.locator("#play"));
  assert.equal(await game.locator("#count").textContent(), "1");
  for (const name of ["blocks.html", "Download"]) await win.getByRole("link", { name }).waitFor();
  await win.getByRole("button", { name: "Open folder" }).waitFor();

  // The answer is in the chat the user is in: no window opened by itself, and no desktop asks for them.
  assert.equal(await page.locator('[data-desktop-id="advanced"] .window').count(), 0);
  assert.equal(await page.locator(".desktop-switcher").getAttribute("data-attention"), null);

  // Advanced View has the same run, provider, and model.
  await page.locator(".desktop-switcher-handle").hover();
  await page.locator(".desktop-switcher-list").getByRole("button", { name: "Advanced View" }).click();
  const icon = page.locator(`[data-icon-id="run-${run.id}"]`);
  await icon.waitFor();
  await icon.click();
  const settingsOfRun = page.locator(`[data-window-id="run-${MINI_CODER_WORKFLOW}"]`);
  await settingsOfRun.locator(".workflow-model .chip", { hasText: "qwen-small" }).waitFor();
  assert.match(await settingsOfRun.locator(".workflow-model .chip").textContent(), /My computer/);
  await settingsOfRun.locator('[data-action="view"]').click();
  const canvas = page.locator(`[data-window-id="run-view-${run.id}"]`);
  await canvas.locator(".run-node[data-kind=harness]").waitFor();
  await canvas.locator(".run-message", { hasText: "Heard: a puzzle game." }).waitFor();
  assert.deepEqual(page.errors, []);
});

test("with a provider and a model in place, the chat goes on, and a new one asks nothing", { skip }, async (t) => {
  const [before] = await runs();
  const { page, win, panel, send, box } = await openChat(t);
  await win.locator(".run-message", { hasText: "Heard: a puzzle game." }).waitFor();
  await win.locator('[data-action="model"]', { hasText: "qwen-small" }).waitFor();
  assert.equal(await win.getByLabel("Provider", { exact: true }).evaluate((el) => el.selectedOptions[0].text), "My computer");
  await win.getByRole("button", { name: "New chat" }).click();
  await win.getByRole("heading", { name: "What do you want to build?" }).waitFor();
  await page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);
  assert.equal(await panel.isVisible(), false);
  await box.fill("Something else.");
  await send.click();
  await answered(win, "Heard: another task.");
  const now = await runs();
  assert.equal(now.length, 2);
  assert.equal(now.find((run) => run.id === before.id).status, "stopped");
  const next = now.find((run) => run.id !== before.id);
  assert.notEqual(next.environmentId, before.environmentId, "each chat has a folder of its own");
  assert.deepEqual(page.errors, []);
});

test("another provider is added and one is picked in the footer; its only model is chosen, and the next chat uses it", { skip }, async (t) => {
  const { page, win, panel, note } = await openChat(t);
  await win.getByRole("button", { name: "Add a provider" }).click();
  await panel.getByRole("button", { name: "Custom Provider" }).click();
  await panel.getByLabel("Name").fill("Other server");
  await panel.getByLabel("Base URL").fill(single.baseURL);
  await panel.getByRole("button", { name: "Connect" }).click();
  await panel.waitFor({ state: "hidden" });
  await win.locator('[data-action="model"]', { hasText: "gemma-small" }).waitFor();
  assert.equal((await keptModel()).modelId, "gemma-small");
  await note.getByText("This chat goes on with qwen-small. gemma-small answers from the next chat.").waitFor();

  await win.getByLabel("Provider", { exact: true }).selectOption({ label: "My computer" });
  await panel.getByRole("option", { name: /llama-small/ }).click();
  await win.locator('[data-action="model"]', { hasText: "llama-small" }).waitFor();
  assert.equal((await keptModel()).modelId, "llama-small");
  // Escape closes a panel and leaves the chat's window open.
  await win.locator('[data-action="model"]').click();
  await panel.waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(await win.getByRole("button", { name: "New chat" }).count(), 1);
  assert.deepEqual(page.errors, []);
});

test("a folder chosen in the footer is where the next chats work, until a new folder each chat is asked for again", { skip }, async (t) => {
  const project = join(await realpath(await mkdtemp(join(tmpdir(), "littlewhale-project-"))), "my-project");
  await mkdir(project);
  t.after(() => rm(dirname(project), { recursive: true, force: true }));
  const { page, win, panel, send, box, note } = await openChat(t);
  const folder = win.locator('[data-action="folder"]');
  const fresh = async (text) => {
    await win.getByRole("button", { name: "New chat" }).click();
    await win.getByRole("heading", { name: "What do you want to build?" }).waitFor();
    await box.fill(text);
    await page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);
    await send.click();
  };
  const latest = async () => (await runs()).find((run) => run.status === "running");
  await folder.getByText("New folder").waitFor();

  // One click opens the picker, which starts at the user's own folder; walking there is the picker's, so it is told where.
  await page.route("**/api/folders?path=~", (route) => route.continue({ url: `${server.url}/api/folders?path=${encodeURIComponent(dirname(project))}` }));
  await folder.click();
  await panel.getByRole("button", { name: "my-project" }).click();
  await panel.locator(".folder-picker-path").getByText(project, { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Use this folder" }).click();
  await panel.waitFor({ state: "hidden" });
  await folder.getByText("my-project").waitFor();
  assert.equal(await folder.getAttribute("title"), project);
  assert.equal((await keptOptions()).folder, project);
  await note.getByText("The next chat works in my-project.").waitFor();
  assert.notEqual(await folderOf(await latest()), project, "the chat in progress stays where it is");

  // What the next chat's agents write lands there, and another chat shares the same environment.
  await fresh("Create a puzzle in this project.");
  await answered(win, "Heard: a puzzle game.");
  const first = await latest();
  assert.equal(await folderOf(first), project);
  assert.equal(await readFile(join(project, "blocks.html"), "utf8"), GAME);
  await fresh("Something else.");
  await answered(win, "Heard: another task.");
  assert.equal((await latest()).environmentId, first.environmentId);

  // It is still chosen when the chat is opened again. Once it is gone the footer says so, and nothing is launched.
  await win.getByRole("button", { name: "New chat" }).click();
  await page.reload();
  await page.getByRole("button", { name: /^Mini Coder/ }).click();
  await folder.getByText("my-project").waitFor();
  await page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);
  await rm(project, { recursive: true });
  const count = (await runs()).length;
  await box.fill("Is it there?");
  await send.click();
  await note.getByText(`${project} cannot be found.`).waitFor();
  assert.equal(await box.inputValue(), "Is it there?");
  assert.equal((await runs()).length, count);

  // Back to a new folder each chat, from the note.
  await note.getByRole("button", { name: "Use a new folder each chat" }).click();
  await folder.getByText("New folder").waitFor();
  assert.equal((await keptOptions()).folder, null);
  await page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);
  await send.click();
  await answered(win, "Heard: another task.");
  assert.equal(basename(dirname(await folderOf(await latest()))), "environments");
  assert.deepEqual(page.errors, []);
});

test("on a phone, by touch, the whole footer is in reach", { skip }, async (t) => {
  const { page, win } = await openChat(t, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await win.locator('[data-action="model"]', { hasText: "llama-small" }).waitFor();
  for (const item of await win.locator(".mini-coder-setup > :visible").all()) {
    const { x, y, width, height } = await item.boundingBox();
    assert.ok(x >= 0 && x + width <= 390 && y + height <= 780, `${await item.textContent()} is on the screen`);
  }
  await win.locator('[data-action="model"]').tap();
  await win.locator(".mini-coder-panel").getByRole("option").first().waitFor();
  assert.deepEqual(page.errors, []);
});
