// The whole harness where two features touch the same thing: every registered feature and tool family mounted,
// and each test asserting the combined behavior the two features' READMEs promise. A tool error under nudges and
// tool-result-notes; a repeated call under repeated-calls while step-limit counts steps; a subagent launched twice
// with the same arguments under repeated-calls and the subagents limits; a tool an alias replaces, written as text
// under text-tool-calls; an alias with texts of its own under tool-texts; a call whose name the output sanitizer
// cleans, followed by a reminder for that tool.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../testing/index.mjs";
import { TOOL_ERROR_NUDGE } from "../features/nudges/rules.mjs";
import { duplicateNotice } from "../features/repeated-calls/rules.mjs";
import { BUDGET_EXHAUSTED_NUDGE } from "../features/step-limit/rule.mjs";
import { identicalResultNote } from "../features/tool-result-notes/rules.mjs";
import { RECORD as SANITIZER_RECORD } from "../features/output-sanitizer/plugin.mjs";

/** The whole harness under the littlewhale preset, with the spec's fields over it. */
const whole = (t, spec) => harness(t, { features: "all", families: "all", preset: "littlewhale", ...spec });

/** The text of the last tool result each request carries, from the second request on: the result of each call in turn. */
const lastResults = (h, agentId) => h.requests(agentId).slice(1).map((request) => toolResults(request).at(-1)?.text ?? null);

/** How many times a text occurs in another. */
const occurrences = (text, part) => text.split(part).length - 1;

test("a failing call repeated three times gets the tool-error nudge each time, and the identical-result note once, both in the result", async (t) => {
  // nudges: a result that begins with an error is followed by the tool-error nudge, where noticePlacement says.
  // tool-result-notes: the third identical result in a row gets the note, where noticePlacement says.
  // repeated-calls: a failed call is no earlier success, so under earlier-success the repeats run.
  covers(t, "nudges#error-nudge", "repeated-calls#failed-not-repeat", "tool-result-notes#identical-noted");
  const missing = call("read", { file_path: "missing.txt" });
  const h = await whole(t, { agents: [{ tools: ["read"] }], script: [missing, missing, missing, say("The file does not exist.")] });
  const answer = await h.send("Read missing.txt.");
  assert.equal(answer.text, "The file does not exist.");
  const results = lastResults(h);
  assert.equal(results.length, 3);
  const [first, second, third] = results;
  assert.match(first, /^Error: /);
  assert.ok(first.endsWith(TOOL_ERROR_NUDGE), first);
  assert.equal(second, first);
  const note = identicalResultNote("read", 3);
  assert.equal(occurrences(third, note), 1, third);
  assert.equal(occurrences(third, TOOL_ERROR_NUDGE), 1, third);
  // Both notices follow the tool's own words, which are the same each time.
  const own = first.slice(0, -TOOL_ERROR_NUDGE.length);
  assert.ok(third.startsWith(own), third);
  assert.equal(third.length, own.length + note.length + TOOL_ERROR_NUDGE.length);
});

test("a repeated call skipped by repeated-calls does not use the step budget, and the budget still ends the turn with a final pass", async (t) => {
  // repeated-calls: under earlier-success and skip, the second identical call does not run; its result is the
  // duplicate notice, a harness notice. step-limit: counted in tool rounds, a step whose calls were all refused
  // does not use the budget; the step that uses the last of it ends with the budget notice, and the next request
  // keeps the tools with tool_choice none.
  covers(t, "step-limit#no-op-steps-not-counted", "repeated-calls.repeatAction:skip");
  const h = await whole(t, {
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "alpha\n", "b.txt": "beta\n" },
    options: { "step-limit": { maxSteps: 2, stepCounting: "tool-rounds", stepLimitAction: "final-pass" } },
    script: [call("read", { file_path: "a.txt" }), call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), say("Alpha and beta.")],
  });
  const answer = await h.send("Read a.txt and b.txt.");
  assert.equal(answer.text, "Alpha and beta.");
  assert.equal(answer.reason, "completed");
  const [first, skipped, last] = lastResults(h);
  assert.match(first, /alpha/);
  assert.doesNotMatch(first, /You have used all available tool calls/);
  assert.equal(skipped, duplicateNotice("read"));
  assert.match(last, /beta/);
  assert.ok(last.endsWith(`\n\n${BUDGET_EXHAUSTED_NUDGE}`), last);
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, null, "none"]);
});

test("a subagent launch repeated with the same arguments is skipped and does not count against the swarm's launches in all", async (t) => {
  // repeated-calls: the second identical launch is skipped with the duplicate notice, so it launches nothing.
  // subagents: the swarm's `serial` counts launches in all; past it a launch is refused. With serial 2, the
  // launch after the skipped one is the second, and runs.
  covers(t, "repeated-calls#skip-earlier-success", "subagents#serial-limit");
  const launch = (description) => call("subagent", { description, prompt: "Fix the bug.", agent: "coder" });
  const h = await whole(t, {
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 2, stopOthers: false } },
    script: { lead: [launch("fix the bug"), launch("fix the bug"), launch("check the fix"), launch("check again"), say("Both ran.")], coder: [say("Fixed."), say("Checked.")] },
  });
  const answer = await h.send("Get the bug fixed and checked.");
  assert.equal(answer.text, "Both ran.");
  const [first, skipped, second, refused] = lastResults(h);
  assert.equal(first, '<task id="coder-1" state="completed">\n<task_result>\nFixed.\n</task_result>\n</task>');
  assert.equal(skipped, duplicateNotice("subagent"));
  assert.equal(second, '<task id="coder-2" state="completed">\n<task_result>\nChecked.\n</task_result>\n</task>');
  assert.match(refused, /This swarm has launched its 2 subagents; it launches no more\./);
  assert.equal(h.requests("coder").length, 2);
});

/** An alias rule as the tool-aliases option holds it: open_page runs read on pages/<title>.md, and replaces it. */
const OPEN_PAGE = {
  name: "open_page",
  description: "Open a page of the notes by its title.",
  parameters: JSON.stringify({ type: "object", properties: { title: { type: "string", description: "The page's title." } }, required: ["title"] }),
  calls: "read",
  arguments: JSON.stringify({ file_path: "pages/{title}.md" }),
  replaces: true,
};

/** The declaration of a tool a request offers, by name, in the Chat Completions shape. */
const offered = (request, name) => request.body.tools.find((tool) => tool?.function?.name === name)?.function ?? null;

test("a tool an alias replaces is not run when the model writes its call as text: the readers see the request as the model does", async (t) => {
  // tool-aliases: with replaces, read is left out of the lead's requests. text-tool-calls: a call written as text
  // runs only when it names a tool the request offers. The hiding comes first among the gateway's transforms, so
  // the call of read stays text and read does not run.
  covers(t, "tool-aliases#replaces-hidden", "text-tool-calls#unknown-tool-stays-text");
  const written = '<tool_call>{"name": "read", "arguments": {"file_path": "pages/intro.md"}}</tool_call>';
  const h = await whole(t, {
    agents: [{ tools: ["read"] }],
    files: { "pages/intro.md": "The first page." },
    agentOptions: { lead: { "tool-aliases": { aliases: [OPEN_PAGE] } } },
    script: [say(written)],
  });
  const answer = await h.send("Read the intro page.");
  assert.equal(answer.text, written);
  assert.equal(h.lastToolResult(), null);
  const [request] = h.requests();
  assert.ok(toolNames(request).includes("open_page"), toolNames(request).join(", "));
  assert.ok(!toolNames(request).includes("read"), toolNames(request).join(", "));
});

test("an alias with texts of its own is offered with them, and the texts of the tool it replaces reach no request", async (t) => {
  // tool-aliases: the lead is offered open_page in place of read, and a call of it runs read. tool-texts: a rule
  // names a tool by the name the request offers, so the alias takes its own texts; a rule for read, which the
  // request does not offer, changes nothing. permission-rules: under the automatic mode an alias, which no tool
  // family declares, is judged high-risk and asked about, so a rule of the person's allows it; read, the call it
  // runs, is judged on its own.
  covers(t, "tool-texts#tool-description", "tool-texts#parameter-description", "tool-aliases#runs-target");
  const texts = [
    { tool: "open_page", parameter: "", text: "Open one page by its title; the title is the file name without .md." },
    { tool: "open_page", parameter: "title", text: "The page's title, such as intro." },
    { tool: "read", parameter: "", text: "A text for read that no request carries." },
  ];
  const h = await whole(t, {
    agents: [{ tools: ["read"] }],
    files: { "pages/intro.md": "The first page." },
    agentOptions: {
      lead: {
        "tool-aliases": { aliases: [OPEN_PAGE] },
        "tool-texts": { toolTexts: texts },
        "permission-rules": { permissionRules: [{ permission: "open_page", pattern: "*", action: "allow" }] },
      },
    },
    script: [call("open_page", { title: "intro" }), say("It is the first page.")],
  });
  const answer = await h.send("Read the intro page.");
  assert.equal(answer.text, "It is the first page.");
  assert.match(h.lastToolResult().text, /The first page\./);
  for (const request of h.requests()) {
    const alias = offered(request, "open_page");
    assert.equal(alias.description, texts[0].text);
    assert.equal(alias.parameters.properties.title.description, texts[1].text);
    assert.equal(offered(request, "read"), null);
    assert.doesNotMatch(JSON.stringify(request.body), /no request carries/);
  }
});

test("a call whose name the output sanitizer cleans runs that tool, and the tool's reminder follows its result untouched by the rules", async (t) => {
  // output-sanitizer: a name rule turns functions.read into read before the runtime reads the answer, and a text
  // rule would take "functions." out of the model's text. reminders: an after-tool reminder for read ends the
  // result of that call, since the call that ran is read. The reminder is the harness's text, not the model's,
  // so the rules leave it as written, even where it holds what a rule matches.
  covers(t, "output-sanitizer#cleans-tool-name", "reminders#after-tool");
  const reminder = "Say what the file holds, as functions.read gave it.";
  const h = await whole(t, {
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "alpha" },
    agentOptions: {
      lead: {
        "output-sanitizer": { rules: [{ where: "tool-name", tool: "", match: "^functions\\.", replace: "" }, { where: "text", tool: "", match: "functions\\.", replace: "" }] },
        reminders: { reminders: [{ when: "after-tool", text: reminder, tool: "read", percent: 0 }] },
      },
    },
    script: [call("functions.read", { file_path: "a.txt" }), say("It holds alpha.")],
  });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "It holds alpha.");
  const result = h.lastToolResult();
  assert.equal(result.name, "read");
  assert.match(result.text, /alpha/);
  assert.ok(result.text.includes(`\n\n${reminder}`), result.text);
  const records = h.sessionEvents(h.node.session).filter((event) => event.type === SANITIZER_RECORD).map((event) => [event.data.where, event.data.tool]);
  assert.deepEqual(records, [["tool-name", "functions.read"]]);
  assert.ok(toolResults(h.requests()[1]).at(-1).text.includes(reminder));
});
