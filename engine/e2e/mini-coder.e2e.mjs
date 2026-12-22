// The predefined Mini Coder as it ships (agents/, swarms/, harnesses/, and prompts/, each under its mini-coder/
// folder), on the whole engine and the scripted model: the lead only launches its team and hands over the finished
// file, every collaborator starts from its brief alone, the checker sees and works the page in the engine's browser
// in a folder that is not a git repository, a file a collaborator presents reaches the client too, and a turn goes on
// past any number of launches, with no limit on a reply or a thought. The script plays the models, so these tests say
// what the catalog's items allow and show, not how well a model follows them.
// The browser test needs a Chrome or Chromium of this machine: without one it is skipped and says so.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { call, harness, say, systemText, test, toolNames, toolResults } from "../testing/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../tools/browser/chrome.mjs";
import { hostBackend } from "../features/os-sandbox/plugin.mjs";
import { closedPort, refIn } from "../tools/browser/e2e/site.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);

/** One JSON file of the repository, by its path from the root. */
const json = (...path) => JSON.parse(readFileSync(join(ROOT, ...path), "utf8"));

/** The Mini Coder items of one kind, by file name without its extension. */
const items = (kind) => Object.fromEntries(readdirSync(join(ROOT, kind, "littlewhale/mini-coder")).map((file) => [basename(file, ".json"), json(kind, "littlewhale/mini-coder", file)]));

const agents = items("agents");
const swarm = items("swarms")["mini-coder"];
const shipped = items("harnesses")["mini-coder"];
const { "mini-coder": LEAD, "mini-builder": BUILDER, "mini-checker": CHECKER, "mini-scout": SCOUT } = Object.fromEntries(Object.entries(agents).map(([name, agent]) => [name, agent.id]));

/** An agent of the catalog as an engine's definition has it: its prompts' text and its tools' ids. */
const defined = ({ id, name, toolDescription, prompts, tools }) => ({
  id,
  name,
  toolDescription,
  prompt: prompts.map(({ path }) => readFileSync(join(ROOT, "prompts", path), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim()).join("\n\n"),
  tools: tools.map((path) => json("tools", path).id),
});

/** Open Mini Coder's harness as it ships, on models that take images, with a script by agent id. */
const open = (t, script) =>
  harness(t, {
    features: "all",
    families: "all",
    agents: ["mini-coder", "mini-builder", "mini-checker", "mini-scout"].map((name) => ({ ...defined(agents[name]), input: ["text", "image"] })),
    swarms: [swarm],
    options: shipped.options,
    agentOptions: shipped.agentOptions,
    client: { questions: true, approvals: true, shows: ["file", "html", "chart"] },
    script,
  });

/** A small page a person works with a button and a key, whose picture is on a canvas. */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Counter</title></head><body>
<button id="start">Start</button><p id="out">Not started</p><canvas id="view" width="200" height="100"></canvas>
<script>
let count = 0;
const show = () => { document.getElementById("out").textContent = "Count " + count; const view = document.getElementById("view").getContext("2d"); view.fillStyle = "#0a7"; view.fillRect(0, 0, 20 * (count + 1), 100); };
document.getElementById("start").addEventListener("click", show);
document.addEventListener("keydown", (event) => { if (event.key === "ArrowRight") { count += 1; show(); } });
</script></body></html>`;

const launch = (agent, prompt) => call("subagent", { description: "one step", agent, prompt });
const files = (h) => h.eventsOf("show").filter((event) => event.what === "file");
const everything = (request) => JSON.stringify(request.body.messages);

test("Mini Coder's lead only launches its team and presents: it has no tool that reads, changes, or runs anything", async (t) => {
  const h = await open(t, { [LEAD]: [say("Hello! What shall we make?")] });
  const answer = await h.send("Hi!");
  assert.equal(answer.text, "Hello! What shall we make?", "it talks with the user without launching anyone");
  const [request] = h.requests(LEAD);
  assert.deepEqual(toolNames(request).sort(), ["present", "subagent"]);
  assert.match(everything(request), /You are Mini Coder/);
  const { description } = request.body.tools.find((tool) => tool.function.name === "subagent").function;
  for (const code of ["mini-builder", "mini-checker", "mini-scout"]) {
    assert.match(description, new RegExp(`^- ${code}: `, "m"), `${code} can be launched`);
    assert.ok(systemText(request).includes(`\`${code}\``), `and the lead's prompt calls it ${code}`);
  }
});

test("Mini Coder's lead launches a fresh collaborator 120 times in one turn, its context compacted on the way, and no request carries a limit on the reply or the thought", async (t) => {
  const launches = 120;
  const h = await open(t, {
    [LEAD]: [...Array.from({ length: launches }, (_, index) => launch("mini-scout", `Question ${index + 1}. ${"detail ".repeat(400)}`)), say("All done.")],
    [SCOUT]: Array.from({ length: launches }, (_, index) => say(`Answer ${index + 1}.`)),
  });
  const answer = await h.send("Look into everything.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "All done."]);
  assert.equal(h.requests(SCOUT).length, launches);
  assert.equal(new Set(h.eventsOf("agent").filter((event) => event.agentId === SCOUT && event.change === "started").map((event) => event.session)).size, launches, "each launch is a new collaborator");
  assert.ok(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/compaction-strategy" && event.data.changed).length > 3, "the turn compacted more often than a counted limit allows");
  for (const request of [...h.requests(LEAD), ...h.requests(SCOUT)]) {
    assert.deepEqual(["max_tokens", "max_completion_tokens", "max_output_tokens", "thinking_budget_tokens"].filter((field) => field in request.body), []);
  }
  const { description } = h.requests(LEAD)[0].body.tools.find((tool) => tool.function.name === "subagent").function;
  assert.doesNotMatch(description, /limits how many/, "the lead is not told to spare its launches");
});

test("Mini Coder builds a page and checks it by sight in a folder without git, each with a fresh context, and presents it to the user", { skip: CHROME ? false : "no Chrome or Chromium on this machine: the engine's browser tools are not offered" }, async (t) => {
  const h = await open(t, {
    [LEAD]: [launch("mini-builder", "Goal: a counter page.\nFiles: counter.html"), launch("mini-checker", "Open: counter.html\nMust: Start starts it, the right arrow counts."), call("present", { files: [{ path: "counter.html", description: "The counter" }] }), say("Your counter is ready!")],
    [BUILDER]: [call("write", { file_path: "counter.html", content: PAGE }), say("Changed: counter.html, new")],
    [CHECKER]: [
      call("browser_navigate", { url: "counter.html" }),
      (request) => call("browser_click", { ref: refIn(request, /button "Start"/) }),
      call("browser_press_key", { key: "ArrowRight" }),
      call("browser_screenshot"),
      say("Result: PASS"),
    ],
  });
  const answer = await h.send("The magic word is teapot. Make me a counter page.");
  assert.equal(answer.text, "Your counter is ready!");
  assert.equal((await h.files())["counter.html"], PAGE);

  for (const id of [BUILDER, CHECKER]) {
    const [first] = h.requests(id);
    assert.doesNotMatch(everything(first), /teapot/, "a collaborator sees its brief, not the conversation");
    assert.match(everything(first), /counter\.html/);
  }
  assert.ok(!toolNames(h.requests(CHECKER)[0]).some((name) => ["write", "edit"].includes(name)), "the checker changes nothing");
  const [opened, clicked, pressed, seen] = toolResults(h.requests(CHECKER).at(-1)).map((result) => result.text);
  assert.match(opened, /Not started/);
  assert.match(clicked, /Count 0/);
  assert.doesNotMatch(`${pressed}${seen}`, /Error/);
  assert.match(everything(h.requests(CHECKER).at(-1)), /data:image\/png;base64,/, "the checker is sent the picture of the page");

  const lead = h.requests(LEAD).at(-1);
  assert.doesNotMatch(everything(lead), /fillRect|data:image/, "neither the page's code nor its picture enters the lead's context");
  assert.deepEqual(files(h).map((event) => [event.session, event.files.map((file) => [file.path, file.mediaType])]), [[h.node.session, [[join(h.folder, "counter.html"), "text/html"]]]]);
  assert.deepEqual(h.eventsOf("interaction"), [], "and nobody was asked to approve anything");
});

test("Mini Coder tries a project that needs its own server: a checker starts it, a fresh one finds it running, and nobody is asked", { skip: CHROME && hostBackend() === "macos-seatbelt" ? false : "it needs Chrome or Chromium, and Seatbelt" }, async (t) => {
  const [port, guessed] = [await closedPort(), await closedPort()];
  const url = `http://127.0.0.1:${port}/`;
  const h = await open(t, {
    [LEAD]: [launch("mini-builder", "Goal: a counter page.\nFiles: index.html"), launch("mini-checker", `Open: ${url}, started with python3 -m http.server ${port}`), launch("mini-checker", "Open: the project's server"), say("It works!")],
    [BUILDER]: [call("write", { file_path: "index.html", content: PAGE }), say("Changed: index.html, new")],
    [CHECKER]: [
      call("browser_navigate", { url }),
      // Python from the system: a sandboxed command cannot read a program installed in the user's home.
      call("bash", { description: "Start the server", command: `/usr/bin/python3 -m http.server ${port} --bind 127.0.0.1 > $TMPDIR/server.log 2>&1 & sleep 5; cat $TMPDIR/server.log` }),
      call("browser_navigate", { url }),
      say("Result: PASS"),
      call("browser_navigate", { url: `http://localhost:${guessed}/` }),
      call("browser_navigate", { url }),
      (request) => call("browser_click", { ref: refIn(request, /button "Start"/) }),
      say("Result: PASS"),
    ],
  });
  const answer = await h.send("Make me a counter page and serve it.");
  assert.equal(answer.text, "It works!");
  const requests = h.requests(CHECKER);
  const [refused, , opened] = toolResults(requests[3]).map((result) => result.text);
  assert.match(refused, /start it with bash, the command ending in/);
  assert.match(opened, /Not started/);
  const [elsewhere, found, clicked] = toolResults(requests.at(-1)).map((result) => result.text);
  assert.match(elsewhere, new RegExp(`This project's servers running now: http://127\\.0\\.0\\.1:${port}\\.`));
  assert.match(found, /Not started/);
  assert.match(clicked, /Count 0/);
  assert.deepEqual(h.eventsOf("interaction"), []);
});

test("a file a collaborator presents reaches the client as the lead's does", async (t) => {
  const presenting = { ...agents["mini-builder"], tools: [...agents["mini-builder"].tools, "vendor/deepseek-harness/other/present.json"] };
  const h = await harness(t, {
    features: "all",
    families: "all",
    agents: [agents["mini-coder"], presenting].map(defined),
    swarms: [{ ...swarm, agents: swarm.agents.filter(({ agentId }) => [LEAD, BUILDER].includes(agentId)), subagents: { ...swarm.subagents, agentIds: [BUILDER] } }],
    options: shipped.options,
    client: { shows: ["file"] },
    script: {
      [LEAD]: [launch("mini-builder", "Write note.txt."), say("Done.")],
      [BUILDER]: [call("write", { file_path: "note.txt", content: "hello\n" }), call("present", { files: [{ path: "note.txt" }] }), say("Changed: note.txt, new")],
    },
  });
  await h.send("Write a note.");
  const [shown, ...more] = files(h);
  assert.deepEqual(more, []);
  assert.equal(shown.files[0].path, join(h.folder, "note.txt"));
  assert.notEqual(shown.session, h.node.session, "it carries the collaborator's session");
});
