// The definitions docs/concepts.md shows are ones the engine accepts: every `json` block of the page is checked
// with the registered features and tool families, as `engine.check` checks a definition.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { checkDefinition } from "../definition/check.mjs";
import { features } from "../features/index.mjs";
import { families } from "../tools/index.mjs";
import { REPOSITORY } from "./docs.mjs";

/** The `json` blocks of a Markdown text, parsed. */
const jsonBlocks = (text) => [...text.matchAll(/^```json\n([\s\S]*?)^```$/gm)].map((match) => JSON.parse(match[1]));

test("every definition concepts.md shows is accepted", async () => {
  const blocks = jsonBlocks(await readFile(join(REPOSITORY, "engine/docs/concepts.md"), "utf8"));
  assert.equal(blocks.length, 2, "concepts.md shows a small and a larger example");
  for (const definition of blocks) {
    const { ok, problems } = checkDefinition(definition, { features, families });
    assert.deepEqual(problems, [], `The example "${definition.name}" of concepts.md has problems.`);
    assert.equal(ok, true);
  }
});
