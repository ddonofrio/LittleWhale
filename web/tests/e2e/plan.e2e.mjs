// The plan of a run in a real browser, on the real server and engine, against the engine's scripted model: Mini Coder's
// lead gets a goal and three tasks, launches a subagent that gets its own, ends a task, and leaves something for the
// user. The journal shows it above the messages and the chat in a line that opens to the same; both follow it as it
// changes and show it again after a reload. The journal also shows what the planner thought, decided, and told its
// agent, and a look that changed nothing; and a run whose agents have no planner shows none of it. The browser is a
// Chrome or Chromium of this machine, driven by the Playwright of DeepSeek Harness: without either, it is skipped.
// LITTLEWHALE_SHOTS=<folder> saves pictures of the two. A planner starts after five minutes of work or twenty calls, so the planner and
// the chronometer read the test's clock: the server's engine runs in this process and mounts the registry changed here.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { withClock } from "../../../engine/features/date-time/e2e/clock.mjs";
import { features } from "../../../engine/features/index.mjs";
import { call, calls, done, isPlanner, letThrough, goOn, jobOf, plan, plannerOf, task } from "../../../engine/features/smart-planner/e2e/scripts.mjs";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { say, startScriptedModel, systemText, toolNames } from "../../../engine/testing/scripted-model/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { MINI_CODER_WORKFLOW } from "../../public/mini-coder-setup.js";
import { startWebServer } from "./web-server.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;
const WAIT = 90_000; // a runtime starts slowly when the end-to-end tests run side by side
const SHOTS = process.env.LITTLEWHALE_SHOTS;

/** Gates the test opens, so that it looks at the plan while an agent waits there. */
const gate = () => Promise.withResolvers();
const gates = { builder: gate(), lead: gate(), end: gate() };
const file = (name, more) => call("write", { file_path: name, content: name }, more);

/** The time the planners read, a file in the test's home. */
let clockFile;
const clockAt = (time) => writeFile(clockFile, `2026-12-22T${time}:00Z`);

/** What each agent answers, in order, and what its planner does; a planner with nothing scripted goes on. */
const agents = {
  lead: [
    ...["look around", "look again", "look once more"].map((description, index) => call("subagent", { description, agent: "mini-scout", prompt: "Look at the folder." }, index === 2 ? { until: () => clockAt("10:05") } : {})),
    call("subagent", { description: "build the walls", agent: "mini-builder", prompt: "Build four walls." }),
    call("task_done", { outcome: "Four walls stand." }, { until: () => gates.lead.promise }),
    call("leave_pending", { item: "Which colour should the roof be?", blocks_task: true }),
    call("task_done", { outcome: "The door opens." }, { until: () => gates.end.promise }),
    say("The house stands."),
  ],
  builder: [file("north.txt"), file("south.txt"), file("east.txt", { until: () => clockAt("10:10") }), call("task_done", { outcome: "Three walls written." }, { until: () => gates.builder.promise }), file("west.txt"), done("The last wall is there."), say("Four walls, in four files.")],
  scout: Array.from({ length: 3 }, () => say("The folder is empty.")),
};
const planners = {
  lead: [
    {
      ...calls([
        { name: "set_goal", args: { goal: "A small house with walls, a roof, and a door." } },
        { name: "write_tasks", args: { finished: [], tasks: ["Build the walls", "Paint the roof", "Hang the door"].map((title) => task(title)) } },
        { name: "message_agent", args: { kind: "help", line: "One builder can make all four walls." } },
        { name: "finish_review", args: { after_minutes: 1 } },
      ]),
      reasoning: "The folder is empty, so the walls come first.",
    },
  ],
  builder: [plan(["Write three walls", "Write the last wall"], { goal: "Four walls, each in a file of its own." })],
};
function team(request) {
  if (isPlanner(request)) return planners[/^mini-builder/.test(plannerOf(request)) ? "builder" : "lead"].shift() ?? (/may the agent deliver/.test(jobOf(request)) ? letThrough() : goOn());
  if (/Create a concise title|You are a title generator/.test(systemText(request))) return say("A house");
  const tools = toolNames(request);
  return agents[tools.includes("subagent") ? "lead" : tools.includes("write") ? "builder" : "scout"].shift() ?? say("Nothing more.");
}

let home;
let server;
let browser;
let model;

const api = async (method, path, body) => {
  const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const answer = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
  return answer;
};

before(async () => {
  if (skip) return;
  home = await mkdtemp(join(tmpdir(), "littlewhale-plan-"));
  clockFile = join(home, "clock.txt");
  await clockAt("10:00");
  for (const [index, feature] of features.entries()) if (["smart-planner", "task-chronometer"].includes(feature.id)) features[index] = withClock(feature, clockFile);
  model = await startScriptedModel({ models: { small: { contextWindow: 64_000 }, plain: { contextWindow: 32_000, script: [say("Hello.")] } }, routes: [{ match: (request) => request.model === "small", respond: team }, { match: (request) => /title/.test(systemText(request).slice(0, 60)), respond: say("Hello") }] });
  server = await startWebServer({ home, port: 0 });
  browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
});
after(async () => {
  for (const { resolve } of Object.values(gates)) resolve();
  await browser?.close();
  await server?.close();
  await model?.close();
  if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

/** A page of LittleWhale of its own. */
async function openPage(t) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT);
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(server.url);
  await page.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
  return page;
}
const openChat = async (page) => {
  await page.getByRole("button", { name: /^Mini Coder/ }).click();
  return page.locator('[data-window-id="mini-coder"]');
};
const openJournal = async (page, run) => {
  await page.locator(".desktop-switcher-handle").hover();
  await page.locator(".desktop-switcher-list").getByRole("button", { name: "Advanced View" }).click();
  await page.locator(`[data-icon-id="run-${run.id}"]`).click();
  await page.locator(`[data-window-id="run-${run.workflowId}"]`).locator('[data-action="view"]').click();
  return page.locator(`[data-window-id="run-view-${run.id}"]`);
};
const planIn = (win) => win.getByRole("region", { name: "Plan" });
const headOf = (win) => planIn(win).locator(".run-plan-head");
/** A task's line, by its title, with the agents under it. */
const taskIn = (win, title) => planIn(win).locator(".run-plan-view > ul > li.run-plan-task", { hasText: title });
/** The state of each of the lead's tasks, in order. */
const states = (win) => planIn(win).locator(".run-plan-view > ul > li.run-plan-task").evaluateAll((items) => items.map((item) => item.dataset.state));
const shot = async (win, name) => SHOTS && (await win.screenshot({ path: join(SHOTS, `${name}.png`) }));

test("the plan of the lead and its subagents is above the journal's messages and in a line of the chat, and follows the work", { skip }, async (t) => {
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  await api("PUT", `/api/workflows/${MINI_CODER_WORKFLOW}/options`, { model: { providerId: provider.id, modelId: "small" } });
  const page = await openPage(t);
  const chat = await openChat(page);
  assert.equal(await planIn(chat).count(), 0, "nothing before there is a plan");
  await page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);
  await chat.getByLabel("Message").fill("Build me a small house.");
  await chat.getByLabel("Message").press("Enter");

  // The chat: one line with the goal and the count, which opens.
  await headOf(chat).getByText("A small house with walls, a roof, and a door.").waitFor();
  await headOf(chat).getByText("0 of 3 done").waitFor();
  assert.equal(await headOf(chat).getAttribute("aria-expanded"), "false");
  assert.equal(await planIn(chat).locator("li").count(), 0, "folded, it lists nothing");
  assert.ok((await headOf(chat).boundingBox()).height < 48, "it is one line");

  const [run] = (await api("GET", "/api/runs")).runs;
  const other = await openPage(t);
  const journal = await openJournal(other, run);
  await headOf(journal).getByText("Now: Build the walls").waitFor();
  const [above, below] = await Promise.all([planIn(journal).boundingBox(), journal.locator(".run-chat-log").boundingBox()]);
  assert.ok(above.y + above.height <= below.y, "the messages begin below it");

  // Opened by the keyboard, in both: the tasks, and the subagent at work under the one it serves, with its own plan.
  for (const win of [chat, journal]) {
    await headOf(win).press("Enter");
    assert.equal(await headOf(win).getAttribute("aria-expanded"), "true");
    assert.deepEqual(await states(win), ["current", "pending", "pending"]);
    const builder = taskIn(win, "Build the walls").getByRole("button", { name: /mini-builder-1 · Working/ });
    await builder.waitFor();
    await taskIn(win, "Build the walls").getByText("Four walls, each in a file of its own.").waitFor();
    await taskIn(win, "Build the walls").getByText("1. Write three walls").waitFor();
    await planIn(win).getByText("Launched for no task").waitFor();
  }
  gates.builder.resolve();
  for (const win of [chat, journal]) {
    // It has finished: folded to a line, which opens again.
    const builder = taskIn(win, "Build the walls").getByRole("button", { name: /mini-builder-1 · Done/ });
    await builder.getByText("2 of 2 done").waitFor();
    assert.equal(await builder.getAttribute("aria-expanded"), "false");
    await builder.click();
    await taskIn(win, "Build the walls").getByText("The last wall is there.").waitFor();
  }

  // A task ends and another is left: both follow, and what the user opened stays open.
  gates.lead.resolve();
  for (const win of [chat, journal]) {
    await headOf(win).getByText("1 of 3 done · 1 blocked · 1 waiting for you").waitFor();
    assert.deepEqual(await states(win), ["done", "blocked", "current"]);
    await taskIn(win, "Build the walls").getByText("Four walls stand.").waitFor();
    await taskIn(win, "Build the walls").getByText("The last wall is there.").waitFor();
    await planIn(win).locator("li.run-plan-left", { hasText: "Waiting for you" }).getByText("Which colour should the roof be?").waitFor();
  }
  // What the planner did is in the journal, in its place, and not in the chat.
  const planner = journal.locator(".run-chat-thread > li.run-planner");
  const planning = planner.filter({ hasText: "Planner of Mini Coder · the work has grown long enough to plan" });
  await planning.getByText("Wrote 3 tasks: Build the walls; Paint the roof; Hang the door").waitFor();
  await planning.getByText("Looks again after 1 minute").waitFor();
  await planning.getByText("Told the agent · Help").waitFor();
  await planning.locator(".run-planner-told").getByText("One builder can make all four walls.").waitFor();
  const thought = planning.locator(".run-planner-thought");
  assert.equal(await thought.locator(".run-planner-whole").isVisible(), false);
  await thought.locator("summary").click();
  await thought.locator(".run-planner-whole").getByText("The folder is empty, so the walls come first.").waitFor();
  await planner.filter({ hasText: "Planner of Mini Coder looked, nothing to change · its time was due" }).waitFor();
  await planner.filter({ hasText: "leaves for the user: Which colour should the roof be?" }).waitFor();
  await planner.filter({ hasText: "Planner of mini-builder-1" }).first().waitFor();
  assert.equal(await chat.locator(".run-planner").count(), 0);
  await shot(chat, "e2e-chat-open");
  await shot(journal, "e2e-journal-open");

  // The journal of the subagent has its own plan alone.
  await journal.locator(".run-agent", { hasText: "Mini Builder" }).click();
  await headOf(journal).getByText("Four walls, each in a file of its own.").waitFor();
  await planner.filter({ hasText: "Planner of mini-builder-1" }).first().waitFor();
  assert.equal(await planning.count(), 0, "what the lead's planner did is not the subagent's");
  assert.equal(await planIn(journal).getByText("A small house").count(), 0);
  await journal.locator(".run-canvas").click({ position: { x: 5, y: 5 } });
  await headOf(journal).getByText("A small house").waitFor();
  assert.equal(await headOf(journal).getAttribute("aria-expanded"), "true", "it is as the user left it");

  // Reloaded, it is there again, folded, and what waits for the user stays after the answer.
  gates.end.resolve();
  await chat.locator(".run-message.from-harness", { hasText: "The house stands." }).waitFor();
  await page.reload();
  const again = await openChat(page);
  await headOf(again).getByText("2 of 3 done · 1 blocked · 1 waiting for you").waitFor();
  assert.equal(await headOf(again).getAttribute("aria-expanded"), "false");
  await shot(again, "e2e-chat-folded");
  await headOf(journal).click();
  await shot(journal, "e2e-journal-folded");
  await other.reload();
  await other.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
  const reopened = await openJournal(other, run);
  await reopened.locator("li.run-planner", { hasText: "The folder is empty, so the walls come first." }).waitFor();
  await reopened.locator("li.run-planner", { hasText: "nothing to change" }).first().waitFor();
  assert.deepEqual([...page.errors, ...other.errors], []);
});

test("a run whose agents have no planner shows no plan", { skip }, async (t) => {
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Plain", baseURL: model.baseURL, api: "openai" });
  const agent = await api("POST", "/api/agents", { name: "Talker", models: [{ providerId: provider.id, modelId: "plain" }], prompts: [{ text: "You talk." }], tools: [] });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const harness = await api("POST", "/api/harnesses", { name: "Talker", swarmIds: [swarm.id] });
  const workflow = await api("POST", "/api/workflows", {
    name: "Talk",
    startId: "u",
    nodes: [{ id: "u", kind: "user", label: "User", x: 0, y: 0 }, { id: "h", kind: "harness", harnessId: harness.id, label: "Talker", x: 200, y: 0 }],
    edges: [{ from: "u", to: "h" }, { from: "h", to: "u" }],
  });
  const run = await api("POST", "/api/runs", { workflowId: workflow.id, name: "Talk", logGroup: { name: "Talk" }, environment: { name: "Talk" } });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Hi" });
  const page = await openPage(t);
  const journal = await openJournal(page, run);
  await journal.locator(".run-message.from-harness", { hasText: "Hello." }).waitFor();
  assert.deepEqual(await api("GET", `/api/runs/${run.id}/plan`), { nodes: {} });
  assert.equal(await planIn(journal).count(), 0);
  assert.equal(await journal.locator(".run-plan").isVisible(), false);
  assert.deepEqual(page.errors, []);
});
