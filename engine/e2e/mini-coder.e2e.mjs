// The predefined Mini Coder as it ships (agents/, swarms/, harnesses/, and prompts/, each under its mini-coder/
// folder), on the whole engine and the scripted model: the lead only launches its team and hands over the finished
// file, an agent that has worked five minutes or made more than twenty calls has a planner that gives it its tasks and holds an answer that comes too early, the answer to the user is always judged, what nobody but the
// user can settle waits for the final answer, every collaborator starts from its brief alone, a job about something that already runs is looked at before it is built, the scout
// answers from the web too, the checker sees and works the page in the engine's browser in a folder that is not a git repository, a file a collaborator presents reaches the client too, and a turn goes on
// past any number of launches, a collaborator launches a fresh agent of its own while the lead waits, down to two levels, with no limit on a reply or a thought, and a call that needs approval is decided by the
// lead, never by a person. The script plays the models, so these tests say
// what the catalog's items allow and show, not how well a model follows them.
// The browser test needs a Chrome or Chromium of this machine: without one it is skipped and says so.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { call, calls, harness, say, systemText, test, toolNames, toolResults } from "../testing/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../tools/browser/chrome.mjs";
import { withClock } from "../features/date-time/e2e/clock.mjs";
import { features } from "../features/index.mjs";
import { hostBackend } from "../features/os-sandbox/plugin.mjs";
import { goOn, isPlanner, jobOf, lastText, letThrough, onClock, ownRequests, plan, plannerOf, plannerRequests, records, reviewIn } from "../features/smart-planner/e2e/scripts.mjs";
import { closedPort, refIn } from "../tools/browser/e2e/site.mjs";
import { startSite } from "../tools/web/e2e/site.mjs";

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
const defined = ({ id, name, toolDescription, prompts, tools, launches }) => ({
  id,
  name,
  toolDescription,
  prompt: prompts.map(({ path }) => readFileSync(join(ROOT, "prompts", path), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim()).join("\n\n"),
  tools: tools.map((path) => json("tools", path).id),
  ...(launches ? { launches } : {}),
});

/**
 * The routes of the agents' planners, which run on their agents' models: each answers from its script, by agent id, and
 * without one changes nothing, lets every answer through, and adds nothing after a compaction.
 */
const planners = (script = {}) => {
  const queues = Object.fromEntries(Object.entries(script).map(([id, steps]) => [id, [...steps]]));
  const usual = (request) => (/deliver/.test(jobOf(request)) ? letThrough() : /help the agent go on/.test(jobOf(request)) ? call("orient", { needed: "Nothing more." }) : goOn());
  return [{ match: isPlanner, respond: (request) => queues[request.model]?.shift() ?? usual(request) }];
};

/** Open Mini Coder's harness as it ships, on models that take images, with a script by agent id, and one for planners. */
const open = (t, script, plannerScript, spec = {}) =>
  harness(t, {
    routes: planners(plannerScript),
    features: "all",
    families: "all",
    agents: ["mini-coder", "mini-builder", "mini-checker", "mini-scout"].map((name) => ({ ...defined(agents[name]), input: ["text", "image"] })),
    swarms: [swarm],
    options: shipped.options,
    agentOptions: shipped.agentOptions,
    client: { questions: true, approvals: true, shows: ["file", "html", "chart"] },
    script,
    ...spec,
  });

/** Every feature, the planner and the chronometer on a test's clock. */
const timed = ({ path }) => ({ features: features.map((feature) => (["smart-planner", "task-chronometer"].includes(feature.id) ? withClock(feature, path) : feature)) });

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

test("Mini Coder's lead only launches its team and presents: it has no tool that reads, changes, or runs anything in the project", async (t) => {
  const h = await open(t, { [LEAD]: [say("Hello! What shall we make?")] });
  const answer = await h.send("Hi!");
  assert.equal(answer.text, "Hello! What shall we make?", "it talks with the user without launching anyone");
  const [request] = h.requests(LEAD);
  assert.deepEqual(toolNames(request).sort(), ["leave_pending", "present", "subagent", "task_cancel_request", "task_change_request", "task_done"]);
  assert.match(everything(request), /You are Mini Coder/);
  const { description } = request.body.tools.find((tool) => tool.function.name === "subagent").function;
  for (const code of ["mini-builder", "mini-checker", "mini-scout"]) {
    assert.match(description, new RegExp(`^- ${code}: `, "m"), `${code} can be launched`);
    assert.ok(systemText(request).includes(`\`${code}\``), `and the lead's prompt calls it ${code}`);
  }
  const { prompt } = request.body.tools.find((tool) => tool.function.name === "subagent").function.parameters.properties;
  assert.match(prompt.description, /^The brief of one need, /);
});

test("what Mini Builder is told about where it runs is true of Mini Coder's harness", { skip: hostBackend() === "macos-seatbelt" ? false : "it needs Seatbelt" }, async (t) => {
  const h = await open(t, { [LEAD]: [launch("mini-builder", "Goal: a note."), say("Done.")], [BUILDER]: [call("bash", { description: "Try", command: "touch /tmp/lw-mini-coder-$$" }), say("Changed: none")] });
  await h.send("Write a note.");
  const [first, second] = ownRequests(h, BUILDER);
  assert.match(everything(ownRequests(h, LEAD)[0]), /The commands of the agents you launch run in a sandbox: they write only inside the environment folder, and their temporary files go in \$TMPDIR, not \/tmp\./, "and the lead, which writes the briefs, is told the same");
  assert.match(everything(first), /they write only inside the environment folder, and their temporary files go in \$TMPDIR, not \/tmp\. The commands of the agents you launch run in the same sandbox\.\\n\\nYour actions wait for nobody's approval: each one runs, or is refused with the reason\./, "its commands reach this computer and the internet, so nothing is said of the network");
  assert.doesNotMatch(systemText(first), /\bglob\b/, "a tool it does not have");
  assert.match(toolResults(second).at(-1).text, /it stays refused\. Files can be written in the environment folder and in \$TMPDIR: use those, or go on without it\]$/m);
  assert.doesNotMatch(everything(second), /escalation available/);
});

test("a job of a few minutes costs one planner request, about the answer to the user: nobody's work is planned, and the collaborators' answers go as they are", async (t) => {
  const clock = await onClock(t);
  const h = await open(t, {
    [LEAD]: [launch("mini-scout", "Question: is there a note?"), launch("mini-builder", "Goal: a note."), clock.at("10:04", launch("mini-scout", "Question: what does it say?")), say("There is a note now.")],
    [SCOUT]: [say("No."), call("read", { file_path: "note.txt" }), say("Hello.")],
    [BUILDER]: [...Array.from({ length: 15 }, (_, index) => call("write", { file_path: `draft-${index}.txt`, content: "x" })), call("write", { file_path: "note.txt", content: "Hello." }), say("Changed: note.txt, new")],
  }, {}, timed(clock));
  assert.equal((await h.send("Write a note.")).text, "There is a note now.");
  assert.deepEqual([LEAD, BUILDER, SCOUT].flatMap((id) => plannerRequests(h, id)).map(jobOf), ["may the agent deliver?"]);
  assert.deepEqual([h.requests(LEAD).filter(isPlanner).length, records(h, "delivery").map((record) => record.how)], [1, ["reviewed"]]);
});

test("Mini Coder's lead launches a fresh collaborator 120 times in one turn, its context compacted on the way, and no request carries a limit on the reply or the thought", async (t) => {
  const launches = 120;
  const clock = await onClock(t);
  const h = await open(t, {
    [LEAD]: [...Array.from({ length: launches }, (_, index) => launch("mini-scout", `Question ${index + 1}. ${"detail ".repeat(400)}`)).map((step, index) => (index ? step : clock.at("10:05", step))), call("task_done", { outcome: "All looked into." }), say("All done.")],
    [SCOUT]: Array.from({ length: launches }, (_, index) => say(`Answer ${index + 1}.`)),
  }, { [LEAD]: [plan(["Look into everything"])] }, timed(clock));
  const answer = await h.send("Look into everything.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "All done."]);
  assert.equal(h.requests(SCOUT).length, launches);
  assert.equal(new Set(h.eventsOf("agent").filter((event) => event.agentId === SCOUT && event.change === "started").map((event) => event.session)).size, launches, "each launch is a new collaborator");
  const compactions = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/compaction-strategy" && event.data.changed).length;
  assert.ok(compactions > 3, "the turn compacted more often than a counted limit allows");
  assert.equal(records(h, "told").filter((record) => record.what === "orientation").length, compactions, "and each time the lead was told where it is");
  assert.ok(records(h, "review").every((record) => record.shown.tokens < 100_000 && !record.error), "its planner fits its window from the first launch to the last");
  for (const request of [...h.requests(LEAD), ...h.requests(SCOUT)]) {
    assert.deepEqual(["max_tokens", "max_completion_tokens", "max_output_tokens", "thinking_budget_tokens"].filter((field) => field in request.body), []);
  }
  const { description, parameters } = h.requests(LEAD)[0].body.tools.find((tool) => tool.function.name === "subagent").function;
  assert.ok(!Object.hasOwn(parameters.properties, "task_id"), "a finished collaborator is not continued");
  assert.doesNotMatch(description, /limits how many/, "the lead is not told to spare its launches");
});

/** The plan tree's agents as they were opened: each one's name, who launched it, and the task of that agent it serves. */
const opened = (h) => {
  const changes = records(h, "plan").map((record) => record.change).filter((change) => change.op === "open");
  const nameOf = new Map(changes.map((change) => [change.agent, change.name]));
  return changes.map((change) => [change.name, nameOf.get(change.parent) ?? null, change.serves?.task ?? null]);
};

test("a collaborator launches a fresh agent of its own and uses its answer, while the lead's next launch waits; the second level launches nobody", async (t) => {
  let h;
  h = await open(t, {
    [LEAD]: [calls([["mini-builder", "Goal: write the colour of the door in door.txt."], ["mini-scout", "Question: is there a window?"]].map(([agent, prompt]) => ({ name: "subagent", args: { description: "one step", agent, prompt } }))), say("The door is red.")],
    [BUILDER]: [launch("mini-scout", "Question: what colour is the door in plan.txt?"), (request) => call("write", { file_path: "door.txt", content: /The door is (\w+)/.exec(toolResults(request).at(-1).text)[1] }), say("Changed: door.txt, new")],
    [SCOUT]: [call("read", { file_path: "plan.txt" }), say("The door is red (plan.txt:1).", { until: () => h.seen("feature", (event) => event.name === "subagent-waiting" && event.data.change === "waiting") }), say("No window.")],
  }, {}, { files: { "plan.txt": "door: red\n" } });
  assert.equal((await h.send("The magic word is teapot. Write down the colour of the door.")).text, "The door is red.");
  assert.equal((await h.files())["door.txt"], "red");

  const [builder] = ownRequests(h, BUILDER);
  const { description, parameters } = builder.body.tools.find((tool) => tool.function.name === "subagent").function;
  assert.deepEqual([...description.matchAll(/^- (mini-\w+): /gm)].map((match) => match[1]), ["mini-scout", "mini-builder"]);
  assert.match(parameters.properties.prompt.description, /^The complete, self-contained task/, "the lead's own text for the brief is the lead's alone");
  const [inner, , lateScout] = ownRequests(h, SCOUT);
  assert.ok(!toolNames(inner).includes("subagent"), "an agent of the second level is not offered the launch");
  assert.ok(toolNames(lateScout).includes("subagent"), "the same agent launched by the lead is");
  assert.match(everything(inner), /what colour is the door in plan\.txt/);
  assert.doesNotMatch(everything(inner), /teapot|write the colour/, "it knows only the prompt its launcher wrote");

  const results = toolResults(ownRequests(h, LEAD).at(-1)).map((result) => result.text);
  assert.match(results[0], /^<task id="mini-builder-1" state="completed">[\s\S]*Changed: door\.txt, new/);
  assert.match(results[1], /^<task id="mini-scout-1" state="completed">[\s\S]*No window\./);
  assert.doesNotMatch(results.join(), /plan\.txt:1/, "what the inner scout answered is its launcher's");
  assert.deepEqual(h.eventsOf("feature").filter((event) => event.name === "subagent-waiting").map((event) => [event.data.name, event.data.change]), [["mini-scout-1", "waiting"], ["mini-scout-1", "started"]], "one at a time, and the builder's own launch waited for nobody");
  assert.deepEqual(opened(h), [["lead", null, null], ["mini-builder-1", "lead", null], ["mini-scout-2", "mini-builder-1", null], ["mini-scout-1", "lead", null]], "without planners the tree still says who launched whom");
});

test("each agent of the team is offered only those it may launch, and a launch of another is refused with their names", async (t) => {
  const h = await open(t, {
    [LEAD]: [launch("mini-scout", "Question: is the build clean?"), launch("mini-checker", "Open: the page"), launch("mini-builder", "Goal: a clean build."), say("Clean.")],
    [SCOUT]: [launch("mini-builder", "Goal: run the build."), say("It takes a command: run the build.")],
    [CHECKER]: [launch("mini-scout", "Question: where is the page's code?"), say("Result: PASS")],
    [BUILDER]: [launch("mini-checker", "Open: the page"), say("Changed: none")],
  });
  await h.send("Is the build clean?");
  const tree = Object.fromEntries([LEAD, SCOUT, BUILDER, CHECKER].map((id) => {
    const { description, parameters } = ownRequests(h, id)[0].body.tools.find((tool) => tool.function.name === "subagent").function;
    const listed = [...description.matchAll(/^- (mini-\w+): /gm)].map((match) => match[1]);
    assert.deepEqual(parameters.properties.agent.enum, listed, "the agents the description lists are the values agent takes");
    return [id, listed];
  }));
  assert.deepEqual(tree, { [LEAD]: ["mini-scout", "mini-builder", "mini-checker"], [SCOUT]: ["mini-scout"], [BUILDER]: ["mini-scout", "mini-builder"], [CHECKER]: ["mini-checker"] });
  const refusal = (id) => toolResults(ownRequests(h, id)[1]).at(-1).text;
  assert.equal(refusal(SCOUT), "Error: You cannot launch mini-builder. You can launch: mini-scout.");
  assert.equal(refusal(CHECKER), "Error: You cannot launch mini-scout. You can launch: mini-checker.");
  assert.equal(refusal(BUILDER), "Error: You cannot launch mini-checker. You can launch: mini-scout, mini-builder.");
  assert.doesNotMatch(everything(ownRequests(h, SCOUT)[0]), /The commands of the agents you launch/, "a scout launches nobody that runs commands");
});

test("at two levels each agent has its planner, its plan is under the task it was launched for, and what it leaves goes up one agent at a time to the user", async (t) => {
  const clock = await onClock(t);
  const leave = () => call("leave_pending", { item: "Which title?", blocks_task: false });
  const finished = (outcome) => call("task_done", { outcome });
  const h = await open(
    t,
    {
      [LEAD]: [clock.at("10:05", launch("mini-scout", "Question: is there a note?")), launch("mini-builder", "Goal: a note in note.txt."), leave(), finished("note.txt is there"), say("The note is written.")],
      [BUILDER]: [clock.at("10:10", call("write", { file_path: "note.txt", content: "Hello." })), launch("mini-scout", "Question: does note.txt read well?"), leave(), finished("it reads well"), say("Changed: note.txt, new")],
      [SCOUT]: [say("No."), clock.at("10:15", call("read", { file_path: "note.txt" })), leave(), finished("read"), say("It reads well.")],
    },
    { [LEAD]: [plan(["Write the note"], { goal: "A note that reads well." })], [BUILDER]: [plan(["Check the note"], { goal: "A note in note.txt." })], [SCOUT]: [plan(["Read the note"])] },
    timed(clock),
  );
  assert.equal((await h.send("Write a note.")).text, "The note is written.\n\nWaiting for you:\n- Which title?");
  assert.deepEqual(opened(h), [["lead", null, null], ["mini-scout-1", "lead", null], ["mini-builder-1", "lead", 1], ["mini-scout-2", "mini-builder-1", 1]]);
  assert.match(reviewIn(plannerRequests(h, SCOUT)[0]), /Goal of mini-builder-1: A note in note\.txt\.\nThe task it helps with: Check the note/);
  assert.match(toolResults(ownRequests(h, BUILDER).at(-1))[1].text, /It reads well\.[\s\S]*mini-scout-2 leaves this to you\.\n\nWaiting for you:\n- Which title\?/);
  assert.match(toolResults(ownRequests(h, LEAD).at(-1))[1].text, /Changed: note\.txt, new[\s\S]*mini-builder-1 leaves this to you\.\n\nWaiting for you:\n- Which title\?/);
});

test("a call of the second level that needs approval is decided by the agent that launched it, and that agent's own by the lead", async (t) => {
  const isQuestion = (request) => toolNames(request).includes("allow_call");
  const allow = () => call("allow_call", { why: "I asked for it." });
  const h = await open(t, {
    [LEAD]: [launch("mini-builder", "Goal: a.txt and b.txt."), allow(), say("Both are there.")],
    [BUILDER]: [launch("mini-builder", "Goal: a.txt."), call("write", { file_path: "a.txt", content: "a" }), allow(), say("Changed: a.txt, new"), call("write", { file_path: "b.txt", content: "b" }), say("Changed: both, new")],
  }, {}, { options: { ...shipped.options, "permission-rules": { ...shipped.options["permission-rules"], permissionRules: [{ permission: "*", pattern: "*", action: "allow" }, { permission: "edit", pattern: "*", action: "ask" }] } } });
  assert.equal((await h.send("Write both.")).text, "Both are there.");
  const files = await h.files();
  assert.deepEqual([files["a.txt"], files["b.txt"]], ["a", "b"]);
  const [byBuilder, byLead] = [BUILDER, LEAD].map((id) => h.requests(id).filter(isQuestion));
  assert.deepEqual([byBuilder.length, byLead.length], [1, 1]);
  assert.match(everything(byBuilder[0]), /What mini-builder-2 was asked/);
  assert.match(everything(byLead[0]), /What mini-builder-1 was asked/);
  assert.deepEqual(h.eventsOf("interaction"), [], "and never by a person");
});

test("a long job goes through its tasks: early answers and a question are sent back, a collaborator's work is split, and the user reads at the end what waits", async (t) => {
  const clock = await onClock(t);
  const h = await open(
    t,
    {
      [LEAD]: [
        launch("mini-builder", "Goal: write both notes."),
        launch("mini-builder", "Goal: write a.txt."),
        launch("mini-builder", "Goal: write b.txt."),
        call("task_done", { outcome: "a.txt and b.txt are there" }),
        say("All done!"),
        say("Shall I check them as well?"),
        launch("mini-checker", "Open: cat a.txt b.txt\nMust: both notes read well"),
        call("leave_pending", { item: "Do you want a third note?", blocks_task: false }),
        call("task_done", { outcome: "both read well" }),
        say("Both notes are written and checked."),
      ],
      [BUILDER]: [
        call("write", { file_path: "draft.txt", content: "x" }),
        call("write", { file_path: "draft-2.txt", content: "x" }),
        clock.at("10:05", call("write", { file_path: "draft-3.txt", content: "x" })),
        calls([{ name: "write", args: { file_path: "a.txt", content: "a" } }, { name: "leave_pending", args: { item: "The brief names no title.", blocks_task: false } }]),
        say("Changed: a.txt, new"),
        call("write", { file_path: "b.txt", content: "b" }),
        say("Changed: b.txt, new"),
      ],
      [CHECKER]: [call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), clock.at("10:10", call("read", { file_path: "draft.txt" })), say("Result: PASS")],
    },
    {
      [LEAD]: [plan(["Write the notes", "Check the notes"], { goal: "Two notes that read well." }), call("send_back", { message: "Yes, checking them is your task." }), letThrough()],
      [BUILDER]: [call("split_work", { why: "Two files are two jobs.", parts: ["Write a.txt", "Write b.txt"] })],
    },
    timed(clock),
  );
  const answer = await h.send("Write two notes and check them.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Both notes are written and checked.\n\nWaiting for you:\n- Do you want a third note?"]);
  assert.deepEqual(h.eventsOf("interaction"), [], "nobody was asked anything on the way");

  const own = ownRequests(h, LEAD);
  const [split, first] = toolResults(own.at(-1)).map((result) => result.text);
  assert.match(split, /^<task id="mini-builder-1" state="stopped">[\s\S]*- Write a\.txt\n- Write b\.txt\n<\/task>/);
  assert.match(first, /mini-builder-2 leaves this to you\.\n\nWaiting for you:\n- The brief names no title\.$/);
  assert.match(lastText(own[5]), /^Not yet: 1 of your 2 tasks are open\.\nYour current task \(task 2 of 2\): Check the notes\./);
  assert.match(lastText(own[6]), /^Your planner read your answer\. It is not finished: Yes, checking them is your task\./);
  assert.deepEqual(records(h, "held").map((record) => record.by), ["rule", "planner"]);
  assert.deepEqual([...new Set([BUILDER, CHECKER].flatMap((id) => plannerRequests(h, id).map(plannerOf)))], ["mini-builder-1", "mini-checker-1"], "a collaborator has a planner of its own once it has worked five minutes or made more than twenty calls, and none when it answers sooner");
  assert.equal(isPlanner(h.requests(LEAD)[1]), true, "and so has the lead");
  assert.match(reviewIn(plannerRequests(h, CHECKER)[0]), /Goal of lead: Two notes that read well\.\nThe task it helps with: Check the notes/);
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
    const [first] = ownRequests(h, id);
    assert.doesNotMatch(everything(first), /teapot/, "a collaborator sees its brief, not the conversation");
    assert.match(everything(first), /counter\.html/);
  }
  const checkerTools = toolNames(ownRequests(h, CHECKER)[0]);
  assert.ok(!checkerTools.some((name) => ["write", "edit"].includes(name)), "the checker changes nothing");
  assert.ok(checkerTools.includes("read"), "and it can read the project's files");
  const [opened, clicked, pressed, seen] = toolResults(ownRequests(h, CHECKER).at(-1)).map((result) => result.text);
  assert.match(opened, /Not started/);
  assert.match(clicked, /Count 0/);
  assert.doesNotMatch(`${pressed}${seen}`, /Error/);
  assert.match(everything(ownRequests(h, CHECKER).at(-1)), /data:image\/png;base64,/, "the checker is sent the picture of the page");

  const lead = ownRequests(h, LEAD).at(-1);
  assert.doesNotMatch(everything(lead), /fillRect|data:image/, "neither the page's code nor its picture enters the lead's context");
  assert.deepEqual(files(h).map((event) => [event.session, event.files.map((file) => [file.path, file.mediaType])]), [[h.node.session, [[join(h.folder, "counter.html"), "text/html"]]]]);
  assert.deepEqual(h.eventsOf("interaction"), [], "and nobody was asked to approve anything");
});

test("a job that begins by looking launches the checker first, and what it saw and how the user wants it done reach the builder", { skip: CHROME ? false : "no Chrome or Chromium on this machine: the engine's browser tools are not offered" }, async (t) => {
  const how = "with the page's own button, as a visitor would";
  const h = await open(t, {
    [LEAD]: [
      launch("mini-checker", `Open: counter.html\nMust: the bar is drawn after Start, ${how}`),
      (request) => launch("mini-builder", `Goal: the bar is green, it should be red.\nFiles: counter.html\nMust: the bar is red after Start, tried ${how}\nSeen: ${/The bar is green\./.exec(toolResults(request).at(-1).text)[0]}`),
      launch("mini-checker", `Open: counter.html\nMust: the bar is red after Start, tried ${how}`),
      say("The bar is red now!"),
    ],
    [CHECKER]: [
      call("browser_navigate", { url: "counter.html" }),
      (request) => call("browser_click", { ref: refIn(request, /button "Start"/) }),
      call("browser_screenshot"),
      say("Result: FAIL\nSaw: The bar is green."),
      call("browser_navigate", { url: "counter.html" }),
      say("Result: PASS"),
    ],
    [BUILDER]: [call("read", { file_path: "counter.html" }), call("edit", { file_path: "counter.html", old_string: "#0a7", new_string: "#c00" }), say("Changed: counter.html, the bar's colour")],
  }, {}, { files: { "counter.html": PAGE } });
  const answer = await h.send(`Look at the bar of counter.html ${how}, and put right what is wrong.`);
  assert.equal(answer.text, "The bar is red now!");
  assert.deepEqual(h.eventsOf("agent").filter((event) => event.change === "started" && event.agentId !== LEAD).map((event) => event.agentId), [CHECKER, BUILDER, CHECKER]);

  const prompt = systemText(h.requests(LEAD)[0]);
  const steps = [...prompt.matchAll(/^\d\. \*\*(\w+)/gm)].map((match) => match[1]);
  assert.deepEqual(steps, ["Look", "Find", "Build", "Check", "Fix", "Hand"], "looking is a step of its own, and the first");
  const named = [...prompt.matchAll(/^\d\. \*\*(\w+).*[Cc]all `subagent` with `agent` `(mini-\w+)`/gm)].map((match) => [match[1], match[2]]);
  assert.deepEqual(named, [["Look", "mini-checker"], ["Find", "mini-scout"], ["Build", "mini-builder"], ["Check", "mini-checker"], ["Fix", "mini-builder"]], "a step that launches names the tool and its argument");
  assert.doesNotMatch(prompt, /launch (?:a fresh )?`mini-/i, "an agent's code is never written where a tool's name goes");
  const looked = ownRequests(h, CHECKER);
  assert.match(everything(looked[3]), /data:image\/png;base64,/, "the checker saw the page before anybody changed it");
  assert.match(everything(ownRequests(h, BUILDER)[0]), /as a visitor would[^"]*The bar is green\./);
  assert.match(everything(looked[4]), /as a visitor would/);
  assert.match((await h.files())["counter.html"], /#c00/);
});

test("a picture a builder saved is looked at by a checker, the only one of the team that can see", { skip: hostBackend() ? false : "it needs an OS sandbox: without one Mini Coder's agents run no command" }, async (t) => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const h = await open(t, {
    [LEAD]: [launch("mini-builder", "Goal: save a picture of the chart.\nFiles: chart.png"), launch("mini-checker", "Open: chart.png\nMust: the chart is red"), say("The chart is red.")],
    [BUILDER]: [call("bash", { description: "Save the picture", command: `printf %s '${PNG}' | base64 -d > chart.png` }), say("Changed: chart.png, new")],
    [CHECKER]: [call("read_image", { file_path: "chart.png" }), say("Result: PASS\nSaw: a red chart")],
  });
  const answer = await h.send("Make a picture of the chart, and tell me its colour.");
  assert.equal(answer.text, "The chart is red.");
  const sees = [LEAD, BUILDER, CHECKER].filter((id) => toolNames(ownRequests(h, id)[0]).some((name) => ["read_image", "browser_screenshot"].includes(name)));
  assert.deepEqual(sees, [CHECKER]);
  assert.match(everything(ownRequests(h, CHECKER).at(-1)), new RegExp(`data:image/png;base64,${PNG.slice(0, 40)}`), "the checker is sent the picture itself");
  assert.doesNotMatch(everything(ownRequests(h, LEAD).at(-1)), /data:image/);
});

test("Mini Scout answers from the web as well as from the code, and changes and runs nothing", async (t) => {
  const site = await startSite(t);
  const h = await open(t, {
    [LEAD]: [launch("mini-scout", `What do blue whales eat? The page is ${site}/whales`), say("They eat krill.")],
    [SCOUT]: [call("web_fetch", { url: `${site}/whales` }), (request) => say(`${/Blue whales eat krill/.exec(toolResults(request).at(-1).text)[0]} (${site}/whales)`)],
  });
  const answer = await h.send("What do blue whales eat?");
  assert.equal(answer.text, "They eat krill.");
  assert.deepEqual(toolNames(ownRequests(h, SCOUT)[0]).filter((name) => !/^(task_|leave_pending)/.test(name)).sort(), ["glob", "grep", "read", "subagent", "web_fetch", "web_search"]);
  assert.match(toolResults(ownRequests(h, LEAD).at(-1)).at(-1).text, /Blue whales eat krill \(http/);
  assert.deepEqual(h.eventsOf("interaction"), []);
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
  const requests = ownRequests(h, CHECKER);
  const [refused, , opened] = toolResults(requests[3]).map((result) => result.text);
  assert.match(refused, /start it with bash, the command ending in/);
  assert.match(opened, /Not started/);
  const [elsewhere, found, clicked] = toolResults(requests.at(-1)).map((result) => result.text);
  assert.match(elsewhere, new RegExp(`This project's servers running now: http://127\\.0\\.0\\.1:${port}\\.`));
  assert.match(found, /Not started/);
  assert.match(clicked, /Count 0/);
  assert.deepEqual(h.eventsOf("interaction"), []);
});

test("Mini Coder's agents use a shell as a coder does: rm in any form, ps, kill, a server left running, and what stays refused says what to do instead", { skip: hostBackend() === "macos-seatbelt" ? false : "it needs Seatbelt" }, async (t) => {
  const port = await closedPort();
  const run = (command) => call("bash", { description: "Run it", command });
  const h = await open(t, {
    [LEAD]: [launch("mini-builder", "Goal: a clean build."), launch("mini-checker", "Stop the server."), say("Clean.")],
    [BUILDER]: [
      run("rm -rf dist && mkdir dist && echo new > dist/a.txt; rm *.log; ls"),
      run(`nohup /usr/bin/python3 -m http.server ${port} --bind localhost > $TMPDIR/server.log 2>&1 & sleep 2; curl -s -o /dev/null -w 'here %{http_code}' http://localhost:${port}/`),
      run("cat > try.py <<'EOF'\nimport os\nos.system('rm -f notes.tmp && echo from python')\nEOF\npython3 try.py; python3 -c \"import os; os.system('ls ' + 'dist')\""),
      run("sudo ls"),
      run("open index.html"),
      say("Changed: dist"),
    ],
    [CHECKER]: [run(`ps aux | grep http.server | grep -v grep; pkill -f "http.server ${port}"; sleep 1; pgrep -f "http.server ${port}" || echo gone`), say("Result: PASS")],
  }, {}, { files: { "dist/old.txt": "old", "one.log": "1", "two.log": "2", "notes.tmp": "x" } });
  const answer = await h.send("Clean the build.");
  assert.equal(answer.text, "Clean.");
  const files = await h.files();
  assert.deepEqual([files["dist/old.txt"], files["dist/a.txt"], files["one.log"], files["notes.tmp"]], [undefined, "new\n", undefined, undefined]);
  const [, served, python, sudo, opened] = toolResults(ownRequests(h, BUILDER).at(-1)).map(({ text }) => text);
  assert.match(served, /here 200/);
  assert.match(python, /from python\na\.txt/);
  assert.match(sudo, /^Error: Nothing of this command was run: sudo needs administrator rights, which commands do not have here\. Run the command without it, and install into the project folder\.$/);
  assert.match(opened, /open would act on the user's own screen\. Look at a page with your browser tool, if you have one, and at a file by reading it\.$/);
  const [looked] = toolResults(ownRequests(h, CHECKER).at(-1)).map(({ text }) => text);
  assert.match(looked, new RegExp(`-m http\\.server ${port}`), "another agent of the run sees the server");
  assert.match(looked, /^gone$/m, "and stops it");
  assert.deepEqual(h.eventsOf("interaction"), [], "nobody was asked");
  assert.equal(h.requests(LEAD).some((request) => toolNames(request).includes("allow_call")), false, "and no agent either");
});

test("a builder deals with a command that hangs before it answers, and one it sends to the background outlives it, for a checker to read and stop", { skip: process.platform === "win32" }, async (t) => {
  const run = (command) => call("bash", { description: "Run it", command, timeoutMs: 10_000 });
  const on = (tool, args) => (request) => call(tool, { job_id: /"job_id": "([^"]+)"/.exec(toolResults(request).at(-1).text)[1], ...args });
  const h = await open(t, {
    [LEAD]: [
      launch("mini-builder", "Goal: take the pictures."),
      (request) => launch("mini-checker", `Look at the command that runs: ${toolResults(request).at(-1).text}`),
      say("Done."),
    ],
    [BUILDER]: [run("(sleep 7001) 2>&1 | tail -n 30"), run("echo beside it"), on("job_kill"), run("echo serving; sleep 7002"), say("Changed: nothing"), on("job_background"), say("Changed: nothing"), say("Problems: the capture hangs")],
    [CHECKER]: [(request) => call("job_output", { job_id: /bash-[0-9a-f]+/.exec(everything(request))[0] }), on("job_kill"), say("Result: PASS")],
  });
  const answer = await h.send("Take the pictures.");
  assert.match(answer.text, /^Done\./);
  assert.doesNotMatch(answer.text, /Still running/);
  const requests = ownRequests(h, BUILDER);
  assert.deepEqual(toolNames(requests[0]).filter((name) => name.startsWith("job_")), ["job_background", "job_kill", "job_output"]);
  const { properties } = requests[0].body.tools.find((tool) => tool.function.name === "bash").function.parameters;
  assert.match(properties.timeoutMs.description, /keeps running, and you decide\. Default 120000, at most 3600000\.$/);
  assert.doesNotMatch(systemText(requests[0]), /Track every background job/);
  const [first, beside, stopped] = toolResults(requests[3]).map((result) => result.text);
  assert.match(first, /The command is still running, after 1\d seconds\. No output yet\./);
  assert.match(beside, /This command did not run: your command `\(sleep 7001\) 2>&1 \| tail -n 30` is still running/);
  assert.match(stopped, /The command is stopped, after \d+ seconds\./);
  const told = requests.map(everything);
  assert.ok(told.some((text) => /Your answer was not delivered: your command `echo serving; sleep 7002`/.test(text)));
  assert.ok(told.at(-1).includes("Before your answer goes out: a command you sent to the background is still running."));
  const left = toolResults(ownRequests(h, LEAD)[1]).at(-1).text;
  assert.match(left, /Problems: the capture hangs/);
  assert.match(left, /mini-builder-1 left a command running, until it ends or is stopped:\n- bash-[0-9a-f]+, after \d+ seconds: `echo serving; sleep 7002`\nTo have it read or stopped, give its id to an agent you launch that runs commands/);
  const [found, ended] = toolResults(ownRequests(h, CHECKER).at(-1)).map((result) => result.text);
  assert.match(found, /^serving\n\[status: running\]/);
  assert.match(ended, /The command is stopped/);
  assert.deepEqual(h.eventsOf("interaction"), [], "nobody was asked");
});

test("a file a collaborator presents reaches the client as the lead's does", async (t) => {
  const presenting = { ...agents["mini-builder"], launches: [BUILDER], tools: [...agents["mini-builder"].tools, "vendor/deepseek-harness/other/present.json"] };
  const h = await harness(t, {
    features: "all",
    families: "all",
    agents: [agents["mini-coder"], presenting].map(defined),
    swarms: [{ ...swarm, agents: swarm.agents.filter(({ agentId }) => [LEAD, BUILDER].includes(agentId)), subagents: { ...swarm.subagents, agentIds: [BUILDER] } }],
    options: shipped.options,
    client: { shows: ["file"] },
    routes: planners(),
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
