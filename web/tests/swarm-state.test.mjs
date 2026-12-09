// What LittleWhale's swarm tools keep and show: the episodic memory file, contexts, dialogues, plans, descriptions.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  changeMemory, contextText, descriptionOf, dialogueText, memoryNotice, parametersOf, planText, readMemory, withEfforts, withModels,
} from "../runtime/swarm-state.mjs";

test("the episodic memory keeps keys and the changes to them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lw-memory-"));
  try {
    const file = join(dir, "swarm.json");
    assert.deepEqual(await readMemory(file), { version: 0, entries: {}, changes: [] });
    await changeMemory(file, "goal", "ship", "lead");
    await changeMemory(file, "where", "src/", "helper");
    const memory = await changeMemory(file, "goal", null, "helper");
    assert.deepEqual(memory.entries, { where: "src/" });
    assert.equal(memory.version, 3);
    await assert.rejects(changeMemory(file, "goal", null, "lead"), /does not exist/);
    await assert.rejects(changeMemory(file, "x".repeat(129), "v", "lead"), /longer than 128/);
    assert.equal(memoryNotice(memory, undefined, "lead"), "The swarm's episodic memory, as it is now:\nwhere: src/");
    assert.equal(memoryNotice(memory, 1, "lead"), 'The swarm\'s episodic memory changed:\n- helper set "where" to: src/\n- helper removed "goal"');
    assert.equal(memoryNotice(memory, 1, "helper"), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const messages = [
  { role: "system", content: [{ type: "text", text: "You are Coder." }], source: { kind: "system-prompt" } },
  { role: "user", content: [{ type: "text", text: "Fix the bug." }], source: { kind: "user" } },
  { role: "user", content: [{ type: "text", text: "<system-reminder>cwd</system-reminder>" }], source: { kind: "runtime-context", form: "snapshot" } },
  { role: "assistant", content: [{ type: "reasoning", text: "hmm" }, { type: "text", text: "Reading it." }, { type: "tool-call", id: "1", name: "read", arguments: '{"path":"a"}' }] },
  { role: "tool", content: [{ type: "text", text: "contents" }] },
  { role: "user", content: [{ type: "text", text: "Agent lead sent a message: go on" }], source: { kind: "agent-message", form: "relay" } },
];

test("a context shows everything; a dialogue only what was said, with tool calls named", () => {
  const context = contextText(messages);
  assert.match(context, /## System\nYou are Coder\./);
  assert.match(context, /\[tool call read\] \{"path":"a"\}/);
  assert.match(context, /## Tool result\ncontents/);
  assert.equal(dialogueText(messages), "User: Fix the bug.\n\nAgent: Reading it.\n\nAgent called read\n\nUser: Agent lead sent a message: go on");
});

test("plans and tool descriptions read as the model sees them", () => {
  assert.equal(planText("lead", [{ content: "A", status: "completed" }, { content: "B", status: "in_progress" }]), "lead:\n[x] A\n[~] B");
  assert.equal(planText("lead", null), null);
  assert.equal(descriptionOf("Switch model.\n\nThe harness appends your models here.\n\n## Parameters\n\n- model: x"), "Switch model.\n\nThe harness appends your models here.");
  assert.equal(
    withModels("Switch.\n\nThe harness appends your models here.", [{ id: "a", name: "A", providerName: "P" }, { id: "b", name: "B", providerName: "P" }], "a"),
    "Switch.\n\nYour models:\na: A (P) [current]\nb: B (P)",
  );
  assert.equal(withEfforts("Set.\n\nThe harness appends the levels.", ["low", "high"], "high"), "Set.\n\nLevels of your current model:\nlow\nhigh [current]");
  assert.deepEqual(parametersOf([{ name: "key", type: "string", required: false, description: "K" }]), { key: { type: "string", description: "K" } });
});
