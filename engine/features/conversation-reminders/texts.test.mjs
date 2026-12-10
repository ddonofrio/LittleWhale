import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { foldSpeaker, RECORD } from "./plugin.mjs";
import { isWritable, KILO_READONLY, LITTLEWHALE_WRITABLE, reminderText, switched } from "./texts.mjs";

const lead = { preset: "lw-lead", name: "Lead", route: "lw-scripted/lead", model: "lead" };

test("the conversation-reminders feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile gives the root each agent's name, style, and capability by preset; nothing when off", () => {
  const definition = { preset: "kilo", agents: [{ id: "lead", name: "Lead", tools: ["read"] }, { id: "dev", name: "Dev", tools: ["edit"] }] };
  assert.deepEqual(feature.compile({ definition, options: { agentSwitchReminder: true } }).root, [{
    id: "littlewhale-conversation-reminders",
    name: PLUGIN,
    config: { presets: { "lw-lead": { name: "Lead", style: "kilo", writable: false }, "lw-dev": { name: "Dev", style: "kilo", writable: true } } },
  }]);
  assert.deepEqual(feature.compile({ definition, options: { agentSwitchReminder: false } }), {});
});

test("a switch is a change of preset or route after a recorded speaker", () => {
  assert.ok(!switched(null, lead));
  assert.ok(!switched(lead, { ...lead }));
  assert.ok(switched(lead, { ...lead, route: "lw-scripted/big", model: "big" }));
  assert.ok(switched(lead, { ...lead, preset: "lw-dev", name: "Dev" }));
});

test("the reminder names agents alone when only the agent changed, and with models when the model did", () => {
  const dev = { preset: "lw-dev", name: "Dev", route: lead.route, model: "lead" };
  const kilo = reminderText({ style: "kilo", last: lead, now: dev, writable: false });
  assert.ok(kilo.startsWith("<system-reminder>\nThe active agent has changed from Lead to Dev.\n"));
  assert.ok(kilo.endsWith(`${KILO_READONLY}\n</system-reminder>`));
  const big = { ...lead, route: "lw-scripted/big", model: "big" };
  assert.equal(reminderText({ style: "littlewhale", last: lead, now: big, writable: true }), `<system-reminder>\nYou are now Lead (big). Earlier replies came from Lead (lead); they show its work, not what you can do. ${LITTLEWHALE_WRITABLE}\n</system-reminder>`);
});

test("writing tools make an agent writable, and records fold to the last speaker", () => {
  assert.ok(isWritable(["read", "bash"]));
  assert.ok(!isWritable(["read", "grep"]));
  assert.equal(foldSpeaker(null, { type: RECORD, data: { speaker: lead } }), lead);
  assert.equal(foldSpeaker(lead, { type: "other", data: {} }), lead);
});
