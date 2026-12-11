// The whole harness where two features touch the same thing: every registered feature and tool family mounted,
// and each test asserting the combined behavior the two features' READMEs promise. A tool error under nudges and
// tool-result-notes; a repeated call under repeated-calls while step-limit counts steps; a subagent launched twice
// with the same arguments under repeated-calls and the subagents limits.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../testing/index.mjs";
import { TOOL_ERROR_NUDGE } from "../features/nudges/rules.mjs";
import { duplicateNotice } from "../features/repeated-calls/rules.mjs";
import { BUDGET_EXHAUSTED_NUDGE } from "../features/step-limit/rule.mjs";
import { identicalResultNote } from "../features/tool-result-notes/rules.mjs";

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
