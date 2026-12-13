// The lifecycle-hooks feature through the public API, on the scripted model: hooks that block a tool call, ask
// about it, add context after it, keep a turn going, block a prompt, run past their time limit; their log entries;
// the formats; and where hooks come from (rows, listed files, never the project by itself).
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { call, covers, harness, lastUserText, say, test, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["lifecycle-hooks"];

/** A hook row. */
const hook = (event, command, matcher = "", timeoutSeconds = 30) => ({ event, matcher, command, timeoutSeconds });

/** A PreToolUse hook that blocks bash, with exit code 2 and no reason. */
const DENY_BASH = hook("PreToolUse", "exit 2", "bash");

/** A hook file holding one PreToolUse hook for bash that runs `command`. */
const hookFile = (command) => JSON.stringify({ hooks: { PreToolUse: [{ matcher: "bash", hooks: [{ type: "command", command }] }] } });

/** Run the lead's bash call `echo ran` under `spec`; resolve with the harness and the text the model read for it. */
async function runBash(t, spec) {
  const { options = {}, ...rest } = spec;
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], script: [call("bash", { command: "echo ran", description: "Echo" }), say("Done.")], ...rest, options: { "lifecycle-hooks": options } });
  await h.send("Run it.");
  return { h, text: toolResults(h.requests()[1]).at(-1)?.text ?? "" };
}

test("a PreToolUse hook that blocks bash keeps it from running and the model reads the default text", async (t) => {
  covers(t, "lifecycle-hooks#pre-tool-deny", "lifecycle-hooks.hooks:one", "lifecycle-hooks.hookFormat:claude-code");
  const { text } = await runBash(t, { options: { hooks: [DENY_BASH] } });
  assert.equal(text, "Error: blocked by PreToolUse hook");
});

test("a blocking hook's reason on stderr is what the model reads", async (t) => {
  covers(t, "lifecycle-hooks#pre-tool-deny");
  const { text } = await runBash(t, { options: { hooks: [hook("PreToolUse", "echo 'No shell here.' >&2; exit 2", "bash")] } });
  assert.match(text, /No shell here\./);
  assert.doesNotMatch(text, /ran/);
});

test("with no hooks the call runs", async (t) => {
  covers(t, "lifecycle-hooks.hooks:empty", "lifecycle-hooks.hookFiles:empty");
  const { text } = await runBash(t, { options: { hooks: [], hookFiles: [] } });
  assert.match(text, /ran/);
});

test("an agent's own hooks replace the harness's: the lead without hooks runs bash while the helper's preset blocks it", async (t) => {
  covers(t, "lifecycle-hooks.hooks:per-agent");
  const { text } = await runBash(t, {
    agents: [{ tools: ["bash"] }, { id: "helper", tools: ["bash"] }],
    options: { hooks: [DENY_BASH] },
    agentOptions: { lead: { "lifecycle-hooks": { hooks: [] } } },
  });
  assert.match(text, /ran/);
});

test("each hook run writes hook/invoked then hook/result, adjacent in the log", async (t) => {
  covers(t, "lifecycle-hooks#logged-pairs", "lifecycle-hooks.hooks:many");
  const { h, text } = await runBash(t, { options: { hooks: [hook("PreToolUse", "exit 0", "bash"), hook("PostToolUse", "exit 0", "bash")] } });
  assert.match(text, /ran/);
  const types = h.sessionEvents().map((entry) => entry.type).filter((type) => type.startsWith("hook/"));
  assert.deepEqual(types, ["hook/invoked", "hook/result", "hook/invoked", "hook/result"]);
  const log = h.sessionEvents();
  for (const [index, entry] of log.entries()) if (entry.type === "hook/invoked") assert.equal(log[index + 1].type, "hook/result");
});

test("a PreToolUse hook that answers ask turns the call into an approval for the user", async (t) => {
  covers(t, "lifecycle-hooks#pre-tool-ask");
  const ask = `echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"Check this one."}}'`;
  const { h, text } = await runBash(t, { client: { approvals: true }, answer: () => ({ choice: "reject" }), options: { hooks: [hook("PreToolUse", ask, "bash")] } });
  const asked = h.eventsOf("interaction");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].kind, "approval");
  assert.equal(asked[0].tool, "bash");
  assert.doesNotMatch(text, /^ran/);
});

test("a PostToolUse hook's additional context reaches the model after the result", async (t) => {
  covers(t, "lifecycle-hooks#post-tool-context");
  const context = `echo '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Remember the code word KESTREL."}}'`;
  const { h, text } = await runBash(t, { options: { hooks: [hook("PostToolUse", context, "bash")] } });
  assert.match(text, /ran/);
  assert.match(JSON.stringify(h.requests()[1]), /KESTREL/);
});

test("a Stop hook that blocks gives the turn one more step, steered with the default text", async (t) => {
  covers(t, "lifecycle-hooks#stop-continues");
  // Blocks the first stop only, as a hook must to let the turn end.
  const once = `if [ -f .stop-seen ]; then exit 0; fi; touch .stop-seen; echo '{"decision":"block"}'`;
  const h = await harness(t, { features: FEATURES, options: { "lifecycle-hooks": { hooks: [hook("Stop", once)] } }, script: [say("First."), say("Second.")] });
  const answer = await h.send("Go.");
  assert.equal(h.requests().length, 2);
  assert.match(lastUserText(h.requests()[1]), /continue: blocked by Stop hook/);
  assert.equal(answer.text, "Second.");
});

test("a UserPromptSubmit hook that blocks ends the turn as blocked, with no model request", async (t) => {
  covers(t, "lifecycle-hooks#prompt-blocked");
  const h = await harness(t, { features: FEATURES, options: { "lifecycle-hooks": { hooks: [hook("UserPromptSubmit", "echo 'Not today.' >&2; exit 2")] } }, script: [say("Never sent.")] });
  const answer = await h.send("Go.");
  assert.equal(answer.reason, "blocked");
  assert.equal(h.requests().length, 0);
});

test("a hook past its time limit is stopped and the call it guarded runs", async (t) => {
  covers(t, "lifecycle-hooks#timeout-proceeds");
  const { text } = await runBash(t, { options: { hooks: [hook("PreToolUse", "sleep 30; exit 2", "bash", 1)] } });
  assert.match(text, /ran/);
});

test("in the codex format a PreToolUse hook that blocks keeps bash from running", async (t) => {
  covers(t, "lifecycle-hooks.hookFormat:codex");
  const { h, text } = await runBash(t, { options: { hookFormat: "codex", hooks: [DENY_BASH, hook("SubagentStart", "exit 0")] } });
  assert.match(text, /^Error: blocked by PreToolUse hook/);
  assert.deepEqual(h.node.notes, ["The SubagentStart hooks of Lead do not run: the codex hook format has no SubagentStart event."]);
});

test("a hooks file in the project does not run unless listed", async (t) => {
  covers(t, "lifecycle-hooks#project-not-loaded");
  const files = { ".claude/settings.json": hookFile("exit 2"), ".claude/hooks.json": hookFile("exit 2") };
  const { text } = await runBash(t, { files, options: { hooks: [], hookFiles: [] } });
  assert.match(text, /ran/);
});

test("a listed hook file runs", async (t) => {
  covers(t, "lifecycle-hooks.hookFiles:one");
  const { text } = await runBash(t, { files: { ".claude/hooks.json": hookFile("echo 'From the file.' >&2; exit 2") }, options: { hookFiles: [".claude/hooks.json"] } });
  assert.match(text, /From the file\./);
});

test("several listed hook files all run, after the rows, and a missing one is skipped with a notice", async (t) => {
  covers(t, "lifecycle-hooks.hookFiles:many");
  const files = { "a.json": hookFile("echo a >> hooks.log"), "b.json": JSON.stringify({ PreToolUse: [{ matcher: "bash", hooks: [{ command: "echo b >> hooks.log" }] }] }) };
  const { h, text } = await runBash(t, { files, options: { hooks: [hook("PreToolUse", "echo row >> hooks.log", "bash")], hookFiles: ["a.json", "missing.json", "b.json"] } });
  assert.match(text, /ran/);
  assert.equal((await h.files())["hooks.log"], "row\na\nb\n");
  assert.ok(h.eventsOf("notice").some((notice) => /missing\.json was not loaded: it does not exist/.test(notice.text)));
});

test("a SessionStart hook's additional context reaches the model in that session", async (t) => {
  covers(t, "lifecycle-hooks#session-start-context");
  const context = `echo '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"The code word is OSPREY."}}'`;
  // The hook runs beside the session's start; the first answer waits until its context is in the log.
  let h;
  const injected = () => h.seen("session", (event) => event.event?.type === "user/message" && event.event.data?.source?.kind === "hooks-claude-code");
  h = await harness(t, { features: FEATURES, options: { "lifecycle-hooks": { hooks: [hook("SessionStart", context)] } }, script: [say("First.", { until: injected }), say("Second.")] });
  await h.send("Go.");
  await h.send("Again.");
  assert.match(JSON.stringify(h.requests()[1]), /OSPREY/);
});

test("an agent's own hooks run in its preset: the lead's hook blocks its bash while the harness has none", async (t) => {
  covers(t, "lifecycle-hooks.hooks:per-agent");
  const { text } = await runBash(t, {
    agents: [{ tools: ["bash"] }, { id: "helper", tools: ["bash"] }],
    options: { hooks: [] },
    agentOptions: { lead: { "lifecycle-hooks": { hooks: [DENY_BASH] } } },
  });
  assert.equal(text, "Error: blocked by PreToolUse hook");
});

test("a hook process gets the environment process-environment builds, through os-sandbox's launcher", async (t) => {
  covers(t, "lifecycle-hooks.hooks:one");
  const h = await harness(t, {
    features: ["os-sandbox", "process-environment", "lifecycle-hooks"],
    agents: [{ tools: ["bash"] }],
    options: { "process-environment": { childEnvironment: "allowlist" }, "lifecycle-hooks": { hooks: [hook("PreToolUse", 'printf %s "$HOME" > hook-home.txt', "bash")] } },
    script: [call("bash", { command: "echo ran", description: "Echo" }), say("Done.")],
  });
  await h.send("Run it.");
  assert.equal((await h.files())["hook-home.txt"], `${await realpath(h.folder)}/.littlewhale/home`);
});
