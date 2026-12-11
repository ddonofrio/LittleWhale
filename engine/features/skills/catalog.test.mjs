import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogBudget, catalogText, DSH_CLOSING, DSH_OPENING, entryOf, fitEntries, KILO_HEADER, LITTLEWHALE_HEADER, overflowLine, unslothHeader } from "./catalog.mjs";

const skills = [
  { name: "alpha", description: "Does   alpha\nwell.", file: "/s/alpha/SKILL.md" },
  { name: "beta", description: "", file: "/s/beta/SKILL.md" },
  { name: "gamma", description: "Does gamma.", file: "/s/gamma/SKILL.md" },
];

test("each style lists a skill in its own words; a skill without a description is not listed", () => {
  assert.equal(catalogText({ style: "littlewhale", skills, budget: null }), `${LITTLEWHALE_HEADER}\n- alpha: Does alpha well.\n- gamma: Does gamma.`);
  assert.equal(catalogText({ style: "unsloth", skills, budget: null, create: true, scripts: true }), `${unslothHeader({ create: true, scripts: true })}\n- alpha: Does alpha well.\n- gamma: Does gamma.`);
  assert.equal(catalogText({ style: "deepseek", skills, budget: null }), `${DSH_OPENING}\n\n<available_skills>\n- \`alpha\`: Does alpha well.\n- \`gamma\`: Does gamma.\n</available_skills>\n\n${DSH_CLOSING}`);
  assert.match(catalogText({ style: "kilo", skills, budget: null }), new RegExp(`^${KILO_HEADER}\n<available_skills>\n  <skill>\n    <name>alpha</name>`));
  assert.equal(catalogText({ style: "littlewhale", skills: [skills[1]], budget: null }), "");
});

test("Unsloth's header names create_skill when it is offered and warns when no tool runs scripts", () => {
  assert.match(unslothHeader({ create: true, scripts: false }), /To create a skill, read skill-creator and then call create_skill\. No local python or terminal tool is available/);
  assert.doesNotMatch(unslothHeader({ create: false, scripts: true }), /create_skill|No local python/);
});

test("entries past the budget are skipped, a later shorter one may still fit, and the overflow line counts the skipped", () => {
  assert.deepEqual(fitEntries(["aaaa", "bbbbbbbbbb", "cc"], 8), { listed: ["aaaa", "cc"], dropped: 1 });
  assert.equal(overflowLine(3), "- 3 more enabled skills not listed; mention one as @skill-name.");
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `skill-${i}`, description: "Does a thing that takes some words to say.", file: "x" }));
  const text = catalogText({ style: "littlewhale", skills: many, budget: 256 });
  const lines = text.split("\n").slice(1, -1);
  assert.ok(Buffer.byteLength(lines.join("\n")) <= 256);
  assert.equal(text.split("\n").at(-1), overflowLine(40 - lines.length));
});

test("the automatic budget is 1536 bytes for a small model and 4096 for others; null is no limit", () => {
  assert.equal(catalogBudget(0, true), 1536);
  assert.equal(catalogBudget(0, false), 4096);
  assert.equal(catalogBudget(300, true), 300);
  assert.equal(catalogBudget(null, true), null);
});

test("DeepSeek Harness's entry cuts a description past 500 characters", () => {
  assert.equal(entryOf("deepseek", { name: "a", description: "x".repeat(600) }), `- \`a\`: ${"x".repeat(497)}...`);
});
