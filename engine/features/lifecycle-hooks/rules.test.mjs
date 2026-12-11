import assert from "node:assert/strict";
import { test } from "node:test";
import { CODEX_EVENTS, configOfRows, EVENTS, eventMapOf, eventsOf, hookFilePath, mergeConfigs, unreadableFileText, unsupportedNotes } from "./rules.mjs";

const row = (event, command, matcher = "", timeoutSeconds = 600) => ({ event, matcher, command, timeoutSeconds });

test("claude-code runs seven events, codex five", () => {
  assert.equal(eventsOf("claude-code"), EVENTS);
  assert.equal(eventsOf("codex"), CODEX_EVENTS);
  assert.equal(EVENTS.length, 7);
  assert.ok(!CODEX_EVENTS.includes("SubagentStart"));
});

test("each row becomes one matcher group under its event, in order, with its timeout", () => {
  const config = configOfRows([row("PreToolUse", "a.sh", "bash"), row("PreToolUse", "b.sh"), row("Stop", "c.sh", "ignored", 5)]);
  assert.deepEqual(config, {
    hooks: {
      PreToolUse: [{ matcher: "bash", hooks: [{ type: "command", command: "a.sh", timeout: 600 }] }, { hooks: [{ type: "command", command: "b.sh", timeout: 600 }] }],
      Stop: [{ hooks: [{ type: "command", command: "c.sh", timeout: 5 }] }],
    },
  });
});

test("rows the format does not run, and empty commands, are left out", () => {
  assert.deepEqual(configOfRows([row("SubagentStart", "x.sh"), row("PreToolUse", "  ")], "codex"), { hooks: {} });
  assert.deepEqual(Object.keys(configOfRows([row("SubagentStart", "x.sh")], "claude-code").hooks), ["SubagentStart"]);
});

test("a settings file's hooks key and a bare map are both read", () => {
  assert.deepEqual(eventMapOf({ hooks: { Stop: [] } }), { Stop: [] });
  assert.deepEqual(eventMapOf({ Stop: [] }), { Stop: [] });
  assert.equal(eventMapOf([1]), null);
  assert.equal(eventMapOf("x"), null);
});

test("configs merge event by event, in the order given", () => {
  const merged = mergeConfigs([{ hooks: { Stop: ["a"] } }, { Stop: ["b"], PreToolUse: ["c"] }, null]);
  assert.deepEqual(merged, { hooks: { Stop: ["a", "b"], PreToolUse: ["c"] } });
});

test("a relative hook file is inside the environment; an absolute one stays", () => {
  assert.equal(hookFilePath(".claude/hooks.json", "/work/env"), "/work/env/.claude/hooks.json");
  assert.equal(hookFilePath("/etc/hooks.json", "/work/env"), "/etc/hooks.json");
});

test("texts for the user", () => {
  assert.equal(unreadableFileText("/a/h.json", "it does not exist"), "The hook file /a/h.json was not loaded: it does not exist. Its hooks do not run.");
  assert.deepEqual(unsupportedNotes([row("SubagentStop", "x"), row("SubagentStop", "y"), row("Stop", "z")], "codex", "Lead"), [
    "The SubagentStop hooks of Lead do not run: the codex hook format has no SubagentStop event.",
  ]);
  assert.deepEqual(unsupportedNotes([row("SubagentStop", "x")], "claude-code", "Lead"), []);
});
