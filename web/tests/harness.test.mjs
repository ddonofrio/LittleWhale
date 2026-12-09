// The harness definition: its presets, how it checks and completes its fields, and what it takes from its swarms.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPACTION_OPTIONS,
  PRESETS,
  RUN_OPTIONS,
  compactionFor,
  harnessAgentIds,
  newHarness,
  normalizeHarness,
  presetValue,
  valid,
} from "../public/harness.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333333";
const S2 = "44444444-4444-4444-8444-444444444444";

test("a new harness is DeepSeek Harness's", () => {
  const harness = newHarness();
  assert.equal(harness.preset, "deepseek");
  assert.equal(harness.name, "New Harness");
  assert.deepEqual(harness.swarmIds, []);
  assert.equal(harness.run.maxParallelToolCalls, 10);
  assert.equal(harness.run.repeatAction, "remind");
  assert.equal(harness.run.repeatLimit, 3);
  assert.equal(harness.run.modelRetries, 5);
  assert.equal(harness.run.maxSteps, null);
  assert.deepEqual(harness.compaction, {
    scope: "all",
    all: {
      auto: true,
      strategy: "summary",
      thresholdPercent: 75,
      retainPercent: 16,
      headroomPercent: 0,
      tailTurns: null,
      reservedTokens: null,
      summaryMaxTokens: 8192,
      compactionRetries: 1,
      overflowRetries: 1,
      pruneToolResults: true,
      pruneThresholdChars: 8192,
      pruneHeadChars: 4096,
      pruneTailChars: 1024,
    },
    agents: {},
  });
});

test("every preset gives every option a value that fits it", () => {
  for (const preset of PRESETS) {
    for (const option of [...RUN_OPTIONS, ...COMPACTION_OPTIONS]) {
      assert.ok(valid(option, presetValue(option, preset.id)), `${preset.id} ${option.id}`);
      assert.ok(option.from[preset.id], `${option.id} says what ${preset.id} calls it`);
    }
    assert.ok(normalizeHarness({ preset: preset.id }));
  }
});

test("a preset takes its own values, and DeepSeek Harness's where it has no such option", () => {
  const kilo = newHarness("kilo");
  assert.equal(kilo.run.repeatAction, "ask");
  assert.equal(kilo.run.toolOutputMaxLines, 2000);
  assert.equal(kilo.run.modelRetries, null);
  assert.equal(kilo.run.maxParallelToolCalls, 10);
  assert.equal(kilo.compaction.all.thresholdPercent, 100);
  assert.equal(kilo.compaction.all.tailTurns, 2);
  const unsloth = newHarness("unsloth");
  assert.equal(unsloth.run.maxToolCallsPerMessage, 50);
  assert.equal(unsloth.run.toolTimeout, 300);
  assert.equal(unsloth.run.repeatAction, "skip");
  assert.equal(unsloth.run.healToolCalls, true);
  assert.equal(unsloth.compaction.all.headroomPercent, 25);
  assert.equal(unsloth.compaction.all.summaryMaxTokens, 8192);
});

test("swarms repeat once, and swarms and agents that do not exist are dropped", () => {
  const harness = normalizeHarness(
    { swarmIds: [S1, S1, S2], compaction: { scope: "perAgent", agents: { [A]: {}, [B]: {} } } },
    { swarmIds: new Set([S1]), agentIds: new Set([A]) },
  );
  assert.deepEqual(harness.swarmIds, [S1]);
  assert.deepEqual(Object.keys(harness.compaction.agents), [A]);
});

test("an agent's own compaction starts from the one for every agent", () => {
  const harness = normalizeHarness({ compaction: { scope: "perAgent", all: { thresholdPercent: 60 }, agents: { [A]: { retainPercent: 10 } } } });
  assert.equal(harness.compaction.agents[A].thresholdPercent, 60);
  assert.equal(harness.compaction.agents[A].retainPercent, 10);
  assert.equal(compactionFor(harness, A).retainPercent, 10);
  assert.equal(compactionFor(harness, B).thresholdPercent, 60);
  const shared = normalizeHarness({ ...harness, compaction: { ...harness.compaction, scope: "all" } });
  assert.equal(compactionFor(shared, A).retainPercent, 16);
});

test("a compaction keeps less recent context than its mark", () => {
  const harness = normalizeHarness({ compaction: { all: { thresholdPercent: 40, retainPercent: 60 } } });
  assert.equal(harness.compaction.all.retainPercent, 39);
});

test("malformed harnesses are rejected", () => {
  for (const value of [
    null,
    [],
    { name: 5 },
    { name: "x".repeat(81) },
    { preset: "other" },
    { swarmIds: ["not-an-id"] },
    { run: { maxParallelToolCalls: 0 } },
    { run: { maxParallelToolCalls: null } },
    { run: { maxSteps: 2.5 } },
    { run: { repeatAction: "explode" } },
    { run: { healToolCalls: "yes" } },
    { compaction: { scope: "some" } },
    { compaction: { all: { thresholdPercent: 5 } } },
    { compaction: { agents: { "not-an-id": {} } } },
    { compaction: { agents: { [A]: { strategy: "forget" } } } },
  ]) {
    assert.equal(normalizeHarness(value), null, JSON.stringify(value));
  }
});

test("a number that may be unlimited holds null", () => {
  assert.equal(normalizeHarness({ run: { maxSteps: null, toolTimeout: null } }).run.maxSteps, null);
  assert.equal(normalizeHarness({ run: { maxSteps: 40 } }).run.maxSteps, 40);
});

test("a harness's agents are those of its swarms, each once, in order", () => {
  const swarms = [
    { id: S1, agents: [{ agentId: B }, { agentId: A }] },
    { id: S2, agents: [{ agentId: A }] },
  ];
  assert.deepEqual(harnessAgentIds({ swarmIds: [S2, S1] }, swarms), [A, B]);
  assert.deepEqual(harnessAgentIds({ swarmIds: [] }, swarms), []);
});
