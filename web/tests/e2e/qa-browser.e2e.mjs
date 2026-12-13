// The predefined QA team meets a page as a person does, on the real server and engine, against the scripted model:
// its QA Lead briefs the Test Writer, which opens a file of the team's folder with the engine's browser tools, clicks,
// types, presses a key, reads the page after each step, asks the page with a script what is not text (a canvas's
// pixel, an element's width), with nobody to ask since the QA harness lets it run scripts in its own pages
// (browser-agent-policy browserFileScripts), and moves a scratch file out of git's view with `mv`, as the prompts
// say in every case: this run is not a board's, so nobody answers the harness's ask for `rm`, and it is refused here. The browser is a Chrome or Chromium of this machine: without one the test
// is skipped and says so. The scratch step runs under the OS sandbox, tested on macOS (engine/features/os-sandbox/e2e).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { refIn } from "../../../engine/tools/browser/e2e/site.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { call, say, startScriptedModel, systemText, toolNames, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { startWebServer } from "../../server.mjs";

/** The predefined QA workflow and its Test Writer. */
const QA = "1e0a0230-0000-4000-8000-000000000005";
const TEST_WRITER = "1e0a0200-0000-4000-8000-000000000014";
const BROWSER = ["browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_drag", "browser_press_key", "browser_evaluate"];
const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const SANDBOXED = process.platform === "darwin";
const GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Ada Person", GIT_AUTHOR_EMAIL: "ada@person.invalid", GIT_COMMITTER_NAME: "Ada Person", GIT_COMMITTER_EMAIL: "ada@person.invalid" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: { ...process.env, ...GIT }, stdio: "pipe" }).toString().trim();

/** The page a QA ticket checks: a button that greets, a field, a key that clears what it said, and what has no text: a canvas painted red and a panel of a set width. */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Greeter</title></head><body>
<h1>Greeter</h1><label>Name <input id="name"></label> <button id="greet">Greet</button><p id="out">Nobody greeted yet</p>
<canvas id="sky" width="40" height="20"></canvas><div id="panel" style="width: 120px">Panel</div>
<script>
document.getElementById("greet").addEventListener("click", () => { document.getElementById("out").textContent = "Hello, " + document.getElementById("name").value + "!"; });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") document.getElementById("out").textContent = "Cleared"; });
const sky = document.getElementById("sky").getContext("2d"); sky.fillStyle = "#ff0000"; sky.fillRect(0, 0, 40, 20);
</script></body></html>`;

/** What the Test Writer asks of the page that its text cannot show: the colour at the canvas's centre, and the panel's width. */
const ASK = 'return { pixel: Array.from(document.getElementById("sky").getContext("2d").getImageData(20, 10, 1, 1).data), width: document.getElementById("panel").getBoundingClientRect().width };';

const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));
const steps = (request) => (request.body.messages ?? []).filter((message) => message.role === "assistant").length;

/** The QA team, played: the lead asks the Test Writer once; the Test Writer meets the page, then moves its scratch away. */
function play(request) {
  const system = systemText(request);
  const step = steps(request);
  if (/You are the Test Writer\b/.test(system)) {
    if (step === 0) return call("browser_navigate", { url: "page.html" });
    if (step === 1) return call("browser_type", { ref: refIn(request, /textbox "Name"/), text: "Ada" });
    if (step === 2) return call("browser_click", { ref: refIn(request, /button "Greet"/) });
    if (step === 3) return call("browser_press_key", { key: "Escape" });
    if (step === 4) return call("browser_snapshot", {});
    if (step === 5) return call("browser_evaluate", { script: ASK });
    if (step === 6) return call("bash", { description: "Write a probe", command: "echo probe > probe.txt" });
    if (step === 7) return call("bash", { description: "Move the probe out of the folder", command: 'mv probe.txt "$TMPDIR"/' });
    return say("Answer: 4 checks, 4 as expected, 0 not");
  }
  if (/You are the QA Lead\b/.test(system)) {
    if (step === 0) return call("subagent", { description: "Check the greeter", agent: TEST_WRITER, prompt: "Goal: check the greeter page.\nTicket: T-1 Greet a person\nWhere: page.html\nBring back: each step and what was seen\nLength: at most 20 lines" });
    return say("Checked.");
  }
  return say(`Unscripted call: ${system.slice(0, 80)}`);
}

test("the QA team's Test Writer opens a file of its folder in the engine's browser, acts on it, reads it, and asks it what is not text", { skip: CHROME ? false : "no Chrome or Chromium on this machine: the engine's browser tools are not offered", timeout: 300_000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-qa-browser-"));
  const folder = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-qa-folder-")));
  t.after(() => Promise.all([rm(home, { recursive: true, force: true, maxRetries: 5 }), rm(folder, { recursive: true, force: true, maxRetries: 5 })]));
  await writeFile(join(folder, "page.html"), PAGE);
  // A work folder as a board makes it: a repository whose engine folder git does not see.
  git(folder, "init", "--quiet");
  git(folder, "add", "page.html");
  git(folder, "commit", "--quiet", "-m", "Add the page");
  await mkdir(join(folder, ".git", "info"), { recursive: true });
  await writeFile(join(folder, ".git", "info", "exclude"), ".littlewhale/\n");

  const model = await startScriptedModel({ models: { team: { contextWindow: 131_072, maxOutput: 4096, script: [] } }, routes: [{ match: isTitle, respond: say("QA") }, { match: () => true, respond: play }] });
  t.after(() => model.close());
  const server = await startWebServer({ home, port: 0 });
  t.after(() => server.close());
  const api = async (method, path, body) => {
    const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };

  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  await api("PUT", `/api/workflows/${QA}/options`, { model: { providerId: provider.id, modelId: "team", name: "Team", vendor: "Other", providerName: "Scripted", effort: null } });
  const run = await api("POST", "/api/runs", { workflowId: QA, name: "QA", logGroup: { name: "QA" }, environment: { name: "QA", folder } });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Check the greeter page." });
  const end = Date.now() + 240_000;
  for (;;) {
    const current = (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);
    const last = current.messages.at(-1);
    if (last?.error) throw new Error(`The team answered with an error: ${last.text}`);
    if (last?.from === "team" && last.text === "Checked.") break;
    if (Date.now() > end) throw new Error(`Timed out: ${JSON.stringify(current.messages.at(-1))}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const writer = model.requests.filter((request) => request.path?.endsWith("/chat/completions") && /You are the Test Writer\b/.test(systemText(request)));
  assert.ok(writer.length >= 8, `the Test Writer was called (${writer.length})`);
  for (const name of BROWSER) assert.ok(toolNames(writer[0]).includes(name), `the Test Writer is offered ${name}`);
  assert.ok(!toolNames(writer[0]).includes("browser_screenshot"), "and no screenshot");
  const [opened, typed, clicked, pressed, read, asked, wrote, moved] = toolResults(writer.at(-1)).map((result) => result.text);
  assert.match(opened, /File: page\.html\nOpened page\.html from the workspace\.\n# Greeter\n/, "the file opened with nobody to ask");
  assert.match(opened, /Nobody greeted yet/);
  assert.doesNotMatch(typed, /^Error/, typed);
  assert.match(clicked, /Hello, Ada!/, "the click changed the page, and the result shows it");
  assert.doesNotMatch(pressed, /^Error/, pressed);
  assert.match(read, /Cleared/, "the key reached the page, and the snapshot reads it");
  assert.match(asked, /^<untrusted_web_content>\nFile: page\.html\nReturned: \{"pixel":\[255,0,0,255\],"width":120\}\n/, `the page answered the script, with nobody to ask: ${asked}`);
  if (SANDBOXED) {
    assert.doesNotMatch(`${wrote}\n${moved}`, /Error|denied|Blocked/, `${wrote}\n${moved}`);
    assert.ok(existsSync(join(folder, ".littlewhale", "tmp", "probe.txt")), "the probe was moved under TMPDIR");
    assert.equal(git(folder, "status", "--porcelain"), "", "and git sees nothing left in the folder");
  } else t.diagnostic("The scratch move runs under the OS sandbox, tested on macOS: not checked here.");
});
