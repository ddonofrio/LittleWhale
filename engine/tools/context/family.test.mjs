import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import family, { PLUGIN } from "./family.mjs";
import { COMPACT_DESCRIPTION, CONTEXT_INFO_DESCRIPTION } from "./texts.mjs";

test("the family declares its two tools and registers only those an agent has", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.compile({ tools: ["compact"] }), { preset: [{ id: "littlewhale-context", name: PLUGIN, config: { tools: ["compact"] } }], surface: { compact: { from: "compact" } } });
});

test("the descriptions are Kilo Code's, from the prompt library", () => {
  assert.equal(COMPACT_DESCRIPTION, "Compact your own context. Schedules a compaction that summarises the conversation history into a summary after this turn, freeing context window space. Experimental.");
  assert.match(CONTEXT_INFO_DESCRIPTION, /^Return your current context information together with the current time/);
});
