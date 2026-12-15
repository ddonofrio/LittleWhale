// The whole harness where two features touch the same thing: every registered feature and tool family mounted,
// and each test asserting the combined behavior the two features' READMEs promise. A tool error under nudges and
// tool-result-notes; a repeated call under repeated-calls while step-limit counts steps; a subagent launched twice
// with the same arguments under repeated-calls and the subagents limits; a tool an alias replaces, written as text
// under text-tool-calls; an alias with texts of its own under tool-texts; an alias's call under the automatic
// permission mode and a person's rule, judged as its target's call; a call whose name the output sanitizer cleans,
// followed by a reminder for that tool.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../testing/index.mjs";
import { TOOL_ERROR_NUDGE } from "../features/nudges/rules.mjs";
import { duplicateNotice, takenNotice } from "../features/repeated-calls/rules.mjs";
import { BUDGET_EXHAUSTED_NUDGE } from "../features/step-limit/rule.mjs";
import { identicalResultNote } from "../features/tool-result-notes/rules.mjs";
import { RECORD as SANITIZER_RECORD } from "../features/output-sanitizer/plugin.mjs";
import { NO_ANSWERER_TEXT } from "../features/approval-flow/rules.mjs";
import { RECORD as PERMISSION_RECORD } from "../features/permission-rules/plugin.mjs";
import { deniedText } from "../features/permission-rules/rule.mjs";

/** The whole harness under the littlewhale preset, with the spec's fields over it. */
const whole = (t, spec) => harness(t, { features: "all", families: "all", preset: "littlewhale", ...spec });

/** Repeats of an earlier success skipped from the second on, as Unsloth Studio does; LittleWhale's preset never skips one. */
const SKIP_REPEATS = { repeatDetection: "earlier-success", repeatAction: "skip", repeatThresholds: [{ count: 2 }] };

/** The text of the last tool result each request carries, from the second request on: the result of each call in turn. */
const lastResults = (h, agentId) => h.requests(agentId).slice(1).map((request) => toolResults(request).at(-1)?.text ?? null);

/** How many times a text occurs in another. */
const occurrences = (text, part) => text.split(part).length - 1;

test("a failing call repeated three times gets the tool-error nudge each time, and the identical-result note once, both in the result", async (t) => {
  // nudges: a result that begins with an error is followed by the tool-error nudge, where noticePlacement says.
  // tool-result-notes: the third identical result in a row gets the note, where noticePlacement says.
  // repeated-calls: a failed call is no earlier success, so under earlier-success skip the repeats run; with no limit
  // on failing calls, the third is not denied.
  covers(t, "nudges#error-nudge", "repeated-calls#failed-not-repeat", "tool-result-notes#identical-noted");
  const missing = call("read", { file_path: "missing.txt" });
  const h = await whole(t, {
    agents: [{ tools: ["read"] }],
    options: { "repeated-calls": { ...SKIP_REPEATS, repeatFailedTakeAwayAt: null } },
    script: [missing, missing, missing, say("The file does not exist.")],
  });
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

test("a failing call made a third time is denied and takes its tool; denied twice more, three refused steps bring the final pass", async (t) => {
  // repeated-calls: the 1st and 2nd identical failing reads run (with nudges' tool-error nudge), the 3rd is denied
  // with the taken notice, a harness notice that gets no nudge, and so are the 4th and 5th, of a taken tool.
  // tool-call-caps: the steps of the 3rd, 4th, and 5th calls had every call refused, maxFruitlessSteps (3), so the
  // take-away acts first, and the 6th request is the first that lets the model call no tool: step-limit's final
  // pass. The denial is no skipped repeat, so repeated-calls itself forces nothing.
  covers(t, "repeated-calls#failing-loop-taken", "nudges#notice-not-nudged", "tool-call-caps#fruitless-forces-final-pass");
  const missing = call("read", { file_path: "index.html" });
  const h = await whole(t, { agents: [{ tools: ["read", "glob"] }], script: [missing, missing, missing, missing, missing, say("index.html does not exist yet.")] });
  const answer = await h.send("Look at index.html.");
  assert.equal(answer.text, "index.html does not exist yet.");
  const [first, second, third, fourth, fifth] = lastResults(h);
  assert.ok(first.endsWith(TOOL_ERROR_NUDGE), first);
  assert.ok(second.startsWith("Error: cannot read"), second);
  assert.equal(third, takenNotice("read", 3, "until-another-tool"));
  assert.equal(fourth, takenNotice("read", 3, "until-another-tool"));
  assert.ok(fifth.startsWith(takenNotice("read", 3, "until-another-tool")), fifth);
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, null, null, null, "none"]);
  assert.equal(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/repeated-calls" && event.data.kind === "force-final").length, 0);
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
    options: { "step-limit": { maxSteps: 2, stepCounting: "tool-rounds", stepLimitAction: "final-pass" }, "repeated-calls": SKIP_REPEATS },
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
    options: { "repeated-calls": SKIP_REPEATS },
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
  // request does not offer, changes nothing.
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

/** An alias rule of bash: a call runs the command the template makes of its folder. */
const shellAlias = (name, command) => ({
  name,
  description: `Run ${command} on a folder.`,
  parameters: JSON.stringify({ type: "object", properties: { folder: { type: "string" } }, required: ["folder"] }),
  calls: "bash",
  arguments: JSON.stringify({ command, description: "Act on a folder" }),
  replaces: false,
});

/** The permission-rules feature's records of a session: the tool called, the action, and the reason given. */
const decisions = (h) => h.sessionEvents(h.node.session).filter((event) => event.type === PERMISSION_RECORD).map((event) => ({ tool: event.data.tool, action: event.data.action, reason: event.data.reason }));

test("under the automatic mode with nobody to approve, an alias whose target call is judged low-risk runs", async (t) => {
  // tool-aliases: list_folder runs bash with "ls {folder}". permission-modes and risk-classifier: under auto, a
  // call is classified, and the alias's call is judged as the call of bash its target receives, ls pages, which
  // is low-risk, so it runs without asking anyone.
  covers(t, "tool-aliases#judged-as-target", "permission-modes.permissionMode:auto");
  const h = await whole(t, {
    agents: [{ tools: ["bash"] }],
    files: { "pages/intro.md": "The first page." },
    agentOptions: { lead: { "tool-aliases": { aliases: [shellAlias("list_folder", "ls {folder}")] } } },
    script: [call("list_folder", { folder: "pages" }), say("Listed.")],
  });
  const answer = await h.send("List the pages.");
  assert.equal(answer.text, "Listed.");
  const result = h.lastToolResult();
  assert.equal(result.name, "list_folder");
  assert.equal(result.error, false, result.text);
  assert.match(result.text, /intro\.md/);
  assert.deepEqual(decisions(h), []);
});

test("under the automatic mode with nobody to approve, an alias whose target call is judged high-risk is refused as that call is, for the same reason", async (t) => {
  // tool-aliases: empty_folder runs bash with "find {folder} -delete". risk-classifier: find pages -delete is
  // high-risk, so the call asks, and approval-flow refuses it, nobody being there to approve. The alias's call and
  // the same call of bash are refused alike, each asked about for the same reason, and the folder keeps its page.
  covers(t, "tool-aliases#judged-as-target", "risk-classifier#shell-commands");
  const h = await whole(t, {
    agents: [{ tools: ["bash"] }],
    files: { "pages/intro.md": "The first page." },
    agentOptions: { lead: { "tool-aliases": { aliases: [shellAlias("empty_folder", "find {folder} -delete")] } } },
    script: [call("empty_folder", { folder: "pages" }), call("bash", { command: "find pages -delete", description: "Act on a folder" }), say("Not emptied.")],
  });
  await h.send("Empty the pages folder.");
  const [alias, target] = lastResults(h);
  assert.ok(alias.startsWith(NO_ANSWERER_TEXT), alias);
  assert.ok(target.startsWith(NO_ANSWERER_TEXT), target);
  assert.equal((await h.files())["pages/intro.md"], "The first page.");
  const reason = "bash was judged high-risk: find pages -delete.";
  assert.deepEqual(decisions(h), [{ tool: "empty_folder", action: "ask", reason }, { tool: "bash", action: "ask", reason }]);
});

test("a person's rule that denies a call of the target denies the same call made through an alias", async (t) => {
  // permission-rules: the person's rule refuses reading pages/secret.md. tool-aliases: open_page with the title
  // secret is that read, so the rule refuses it with the same text, and the page's text reaches no request.
  covers(t, "tool-aliases#judged-as-target", "permission-rules#deny-continues");
  const rule = { permission: "read", pattern: "pages/secret.md", action: "deny" };
  const h = await whole(t, {
    agents: [{ tools: ["read"] }],
    files: { "pages/secret.md": "The secret page." },
    agentOptions: { lead: { "tool-aliases": { aliases: [{ ...OPEN_PAGE, replaces: false }] }, "permission-rules": { permissionRules: [rule] } } },
    script: [call("open_page", { title: "secret" }), call("read", { file_path: "pages/secret.md" }), say("Refused.")],
  });
  await h.send("Read the secret page.");
  const [alias, target] = lastResults(h);
  const denied = `Error: ${deniedText([rule])}`;
  assert.ok(alias.startsWith(denied), alias);
  assert.ok(target.startsWith(denied), target);
  for (const request of h.requests()) assert.doesNotMatch(JSON.stringify(request.body), /The secret page\./);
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
