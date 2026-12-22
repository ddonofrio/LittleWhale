// The pictures the agents of a run are shown, as thumbnails in the run's journal, in a real browser on the real server
// and engine, against the engine's scripted model: a lead launches subagents, which open a small page, take screenshots of
// it, and read a picture file. The journal of the whole run shows the pictures between two messages as one strip, with
// who saw them and when; the journal of the subagent shows each under its step; a click opens one at its full
// size; and what the model is sent is what the tools gave it. The browser is a Chrome or Chromium of this machine,
// driven by the Playwright of DeepSeek Harness: without either, it is skipped. With LITTLEWHALE_PICTURES set to a
// folder, it also saves what the journal and the chat look like there.
import assert from "node:assert/strict";
import { readFile, readdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { call, say, startScriptedModel, systemText, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { startWebServer } from "./web-server.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;

const PAGE = `<!doctype html><title>Blocks</title><body style="margin:0;background:#14213d;color:#fca311;font:80px sans-serif"><h1 id="score">Score 0</h1><button id="drop" style="font-size:60px" onclick="score.textContent='Score 1';document.body.style.background='#264653'">Drop</button>`;
/** A blue picture of 2 by 2 pixels. */
const PIXELS = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQSPgARAwQCgAlDgXBC/+WCQAAAABJRU5ErkJggg==", "base64");
/** The same page in play: its score rises by itself, so no two pictures of it are the same. */
const PLAYING = `${PAGE}<script>let points = 0; setInterval(() => { score.textContent = "Score " + (points += 1); }, 20);</script>`;
const TAKES = 15; // screenshots of each launch of the second message: two launches take more than a strip shows at once

const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));
const isChecker = (request) => /You check pages\./.test(systemText(request));
const LOOK = [call("browser_navigate", { url: "page.html" }), call("browser_screenshot", {}), call("browser_click", { ref: "r2" }), call("browser_screenshot", {}), call("read_image", { file_path: "pixels.png" }), say("It scores.")];
const AGAIN = [call("browser_navigate", { url: "playing.html" }), ...Array.from({ length: TAKES }, () => call("browser_screenshot", {})), say("It still scores.")];
/** The team as the script plays it: the lead has the page checked, and twice more when the user asks again. */
function team(request) {
  const done = toolResults(request).length;
  if (isChecker(request)) return (JSON.stringify(request.body).includes("Look again") ? AGAIN : LOOK)[done];
  const launch = (prompt) => call("subagent", { description: "look at the page", agent: "checker", prompt });
  return [launch("Look at page.html."), say("Checked once."), launch("Look again at playing.html."), launch("Look again at playing.html."), say("Checked twice.")][(request.body.messages ?? []).filter((message) => message.role === "assistant").length];
}

let home;
let server;
let browser;
let model;
let run;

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
  home = await mkdtemp(join(tmpdir(), "littlewhale-seen-"));
  model = await startScriptedModel({
    models: { team: { contextWindow: 131_072, maxOutput: 4096, input: ["text", "image"] } },
    routes: [{ match: isTitle, respond: say("A page") }, { match: () => true, respond: team }],
  });
  server = await startWebServer({ home, port: 0 });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const models = [{ providerId: provider.id, modelId: "team" }];
  const lead = await api("POST", "/api/agents", { name: "Lead", models, prompts: [{ text: "You lead." }], tools: ["littlewhale/agents/subagent.json"] });
  const checker = await api("POST", "/api/agents", { name: "Checker", models, prompts: [{ text: "You check pages." }], tools: ["browser-navigate", "browser-screenshot"].map((name) => `littlewhale/web/${name}.json`).concat("vendor/unsloth-studio/web/browser-click.json").concat("vendor/deepseek-harness/media/read-image.json") });
  const swarm = await api("POST", "/api/swarms", { name: "Pair", agents: [{ agentId: lead.id, startOnLaunch: true }, { agentId: checker.id }], subagents: { enabled: true, agentIds: [checker.id], parallel: 1, serial: 10, stopOthers: false } });
  const harness = await api("POST", "/api/harnesses", { name: "Pair", swarmIds: [swarm.id] });
  const workflow = await api("POST", "/api/workflows", {
    name: "Pages",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: harness.id, label: "Pair", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  });
  run = await api("POST", "/api/runs", { workflowId: workflow.id, name: "Pages", logGroup: { name: "Pages" }, environment: { name: "Pages" } });
  await writeFile(join(home, "environments", "Pages", "page.html"), PAGE);
  await writeFile(join(home, "environments", "Pages", "playing.html"), PLAYING);
  await writeFile(join(home, "environments", "Pages", "pixels.png"), PIXELS);
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Check the page." });
  await answered("Checked once.");
});
after(async () => {
  await browser?.close();
  await server?.close();
  await model?.close();
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** The run's window in a browser of its own, or, with `chat`, the run as a chat. */
async function openRun(t, { chat = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(server.url);
  await show(page, chat);
  return page;
}
const show = (page, chat = false) =>
  page.evaluate(async ([id, asChat]) => {
    const { mountRun, openRunView } = await import("/run-view.js");
    if (!asChat) return void openRunView(id);
    const [{ openWindow }, { desktop }] = await Promise.all([import("/window.js"), import("/desktops.js")]);
    const holder = document.createElement("div");
    openWindow({ id: "chat", title: "Chat", host: desktop() }).querySelector(".window-body").append(holder);
    mountRun(holder, id, { chat: true });
  }, [run.id, chat]);
/** Save what the page looks like, for a person to look at, when LITTLEWHALE_PICTURES names a folder. */
async function save(page, name) {
  if (!process.env.LITTLEWHALE_PICTURES) return;
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((animation) => animation.effect.getComputedTiming().iterations !== Infinity).map((animation) => animation.finished)));
  await page.screenshot({ path: join(process.env.LITTLEWHALE_PICTURES, `${name}.png`) });
}
const drawn = (thumbnail) => thumbnail.locator("img").evaluate(async (image) => (await image.decode(), [image.naturalWidth, image.naturalHeight]));

test("the whole run's journal shows what a subagent saw as one strip, and a click opens a picture at its full size", { skip }, async (t) => {
  const page = await openRun(t);
  const strip = page.locator(".run-pictures");
  await strip.waitFor();
  assert.equal(await strip.count(), 1);
  assert.match(await strip.locator(".run-message-meta").textContent(), /^Pair › Checker saw 3 pictures · .*\d:\d\d/);
  const thumbnails = strip.locator(".run-picture");
  assert.equal(await thumbnails.count(), 3);
  assert.match(await thumbnails.nth(0).getAttribute("title"), /^Pair › Checker · read_image · .*\d:\d\d:\d\d/, "the newest is the first");
  assert.match(await thumbnails.nth(2).getAttribute("title"), /· browser_screenshot ·/);
  assert.deepEqual(await drawn(thumbnails.nth(0)), [2, 2]);
  assert.deepEqual(await drawn(thumbnails.nth(2)), [1024, 768]);
  const order = await page.locator(".run-chat-thread > li").evaluateAll((items) => items.map((item) => (item.matches(".run-pictures") ? "pictures" : item.querySelector(".run-message-text").textContent.trim())));
  assert.deepEqual(order, ["Checked once.", "pictures", "Check the page."], "it stands where they were seen");

  await thumbnails.nth(1).click();
  const full = page.locator(".window .run-file-image");
  await full.waitFor();
  assert.deepEqual(await full.evaluate(async (image) => (await image.decode(), [image.naturalWidth, image.naturalHeight])), [1024, 768]);
  assert.ok((await full.boundingBox()).width > 700, "it opens large");
  assert.deepEqual(page.errors, []);
});

test("a subagent's journal shows each picture under the step that showed it", { skip }, async (t) => {
  const page = await openRun(t);
  await page.locator(".run-agent", { hasText: "Checker" }).click();
  const steps = page.locator(".run-step-pictures");
  await steps.first().waitFor();
  const lines = await page.locator(".run-chat-tool").allTextContents();
  assert.deepEqual(lines.map((line) => /Used (\w+)/.exec(line)[1]), ["read_image", "browser_screenshot", "browser_click", "browser_screenshot", "browser_navigate"]);
  assert.equal(await steps.count(), 3);
  assert.equal(await steps.locator(".run-picture").count(), 3);
  assert.match(await steps.nth(0).textContent(), /Used read_image/);
  assert.deepEqual(await drawn(steps.nth(2).locator(".run-picture")), [1024, 768]);
  await save(page, "journal-checker");
  await steps.nth(1).locator(".run-picture").click();
  await page.locator(".window .run-file-image").waitFor();
  await save(page, "picture-open");
});

test("the model is sent what the tools gave it, and the run keeps the same pictures in its logs, not in the project", { skip }, async () => {
  const requests = model.requestsFor("team").filter(isChecker);
  const { messages } = requests[LOOK.length - 1].body;
  const sent = messages.flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((part) => part.type === "image_url").map((part) => part.image_url.url);
  const { pictures } = await api("GET", `/api/runs/${run.id}/pictures`);
  assert.deepEqual(pictures.map((picture) => [picture.agent, picture.tool]), [["Checker", "browser_screenshot"], ["Checker", "browser_screenshot"], ["Checker", "read_image"]]);
  const kept = await Promise.all(pictures.map(async (picture) => {
    const response = await fetch(`${server.url}/api/runs/${run.id}/picture?file=${picture.file}`);
    return `data:${response.headers.get("content-type")};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
  }));
  assert.deepEqual(sent, kept);
  const [, first, , second] = toolResults(requests[LOOK.length - 1]).map((result) => result.text);
  for (const text of [first, second]) assert.doesNotMatch(text, /pictures|thumbnail|journal/);
  assert.deepEqual((await readdir(join(home, "environments", "Pages"))).filter((name) => /png|picture/.test(name)), ["pixels.png"]);
  const folder = join(home, "logs", "Pages", run.id, "pictures");
  assert.equal((await readdir(folder)).length, new Set(pictures.map((picture) => picture.file)).size + 1);
  assert.equal((await readFile(join(folder, "index.jsonl"), "utf8")).trim().split("\n").length, 3);
});

test("many pictures in a row are one strip, which grows while it is watched, shows the newest, and gives the earlier ones on a click", { skip }, async (t) => {
  const page = await openRun(t);
  await page.locator(".run-pictures").waitFor();
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Check it again." });
  await answered("Checked twice.");
  const strips = page.locator(".run-pictures");
  await strips.first().getByText(`saw ${2 * TAKES} pictures`).waitFor();
  assert.equal(await strips.count(), 2, "one for each time the user asked");
  assert.equal(await strips.first().locator(".run-picture").count(), 24);
  await save(page, "journal-run");
  assert.ok((await strips.first().boundingBox()).height < 160, "it takes one row");
  await strips.first().getByRole("button", { name: `${2 * TAKES - 24} earlier` }).click();
  assert.equal(await strips.first().locator(".run-picture").count(), 2 * TAKES, "of both subagents");

  // Opened again, the journal shows them again.
  await page.reload();
  await show(page);
  await strips.first().getByText(`saw ${2 * TAKES} pictures`).waitFor();
  assert.equal(await strips.count(), 2);
  const loaded = await page.evaluate(() => performance.getEntriesByType("resource").filter((entry) => entry.name.includes("/picture?")).length);
  assert.ok(loaded <= 24 + 3, `only what is shown is asked for, not ${loaded} pictures`);
  assert.deepEqual(page.errors, []);

  // A run shown as a chat has them too.
  const chat = await openRun(t, { chat: true });
  await chat.locator(".run-as-chat .run-pictures").nth(1).waitFor();
  assert.equal(await chat.locator(".run-as-chat .run-pictures").count(), 2);
  await save(chat, "chat");
});
