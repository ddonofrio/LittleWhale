// The skill tool through the public API: a skill in pages, another file of its folder, a file it does not hold, a
// path out of its folder, arguments that break the schema, each page size, and a skill whose files are copied
// into the environment. The skills feature is named because its options say where skills are.
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { call, callRaw, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { skillFolder, skillText } from "../../../features/skills/e2e/fixtures.mjs";
import { continuationText, resourceNotFoundText } from "../../../features/skills/loading.mjs";

const FEATURES = ["skills"];

/** A harness whose lead has the skill tool and runs `script`, with skills from `folder`. */
const open = (t, folder, script, skills = {}) => harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder], ...skills } }, script });

/** The text of the tool result each request after the first received. */
const results = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1)?.text);

const BIG = "abcdefghij".repeat(2000);

test("a 20 000-character skill comes in pages of 8 000, each naming the next offset", async (t) => {
  covers(t, "skills#page-continuation", "skills.skillLoadPageChars:typical", "tool.skill:offset", "tool.skill:limits");
  const folder = await skillFolder(t, { "big/SKILL.md": skillText("big", { body: BIG }) });
  const h = await open(t, folder, [call("skill", { name: "big" }), call("skill", { name: "big", offset: 8000 }), say("Read.")], { skillLoadPageChars: 8000 });
  await h.send("Read big.");
  const [first, second] = results(h);
  assert.ok(first.includes(`<skill_instructions>\n${BIG.slice(0, 8000)}\n</skill_instructions>`));
  assert.ok(first.endsWith(continuationText("big", "SKILL.md", 8000)));
  assert.ok(second.startsWith(`Skill: big\nResource: SKILL.md\nCharacters: 8000-16000 of 20000\n\n${BIG.slice(8000, 16000)}`));
  assert.ok(second.endsWith(continuationText("big", "SKILL.md", 16000)));
});

test("the smallest page is 1000 characters; the largest and no limit return the whole skill", async (t) => {
  covers(t, "skills.skillLoadPageChars:min", "skills.skillLoadPageChars:max", "skills.skillLoadPageChars:unlimited");
  const folder = await skillFolder(t, { "big/SKILL.md": skillText("big", { body: BIG }) });
  for (const [pageChars, whole] of [[1000, false], [100000, true], [null, true]]) {
    const h = await open(t, folder, [call("skill", { name: "big" }), say("Read.")], { skillLoadPageChars: pageChars });
    await h.send("Read big.");
    const [text] = results(h);
    assert.equal(text.includes(BIG), whole, String(pageChars));
    if (!whole) assert.ok(text.endsWith(continuationText("big", "SKILL.md", 1000)));
  }
});

test("another file of the skill's folder is read with resource, and a file it does not hold is answered with its files", async (t) => {
  covers(t, "tool.skill:resource", "skills#resource-not-found");
  const folder = await skillFolder(t, { "docs-skill/SKILL.md": skillText("docs-skill"), "docs-skill/ref/guide.md": "The guide." });
  const h = await open(t, folder, [call("skill", { name: "docs-skill", resource: "ref/guide.md" }), call("skill", { name: "docs-skill", resource: "guide.md" }), say("Done.")]);
  await h.send("Read the guide.");
  const [found, missing] = results(h);
  assert.equal(found, "Skill: docs-skill\nResource: ref/guide.md\nCharacters: 0-10 of 10\n\nThe guide.");
  assert.equal(missing, `Error: ${resourceNotFoundText("guide.md", ["SKILL.md", "ref/guide.md"])}`);
});

test("a resource path that climbs out of the skill's folder is refused", async (t) => {
  covers(t, "tool.skill:boundary");
  const folder = await skillFolder(t, { "a/SKILL.md": skillText("a"), "secret.txt": "no" });
  const h = await open(t, folder, [call("skill", { name: "a", resource: "../secret.txt" }), say("Refused.")]);
  await h.send("Read it.");
  assert.equal(results(h)[0], "Error: Skill resource path must stay inside the skill directory.");
});

test("arguments that break the schema come back as an error the model can correct", async (t) => {
  covers(t, "tool.skill:invalid-arguments");
  const folder = await skillFolder(t, { "a/SKILL.md": skillText("a") });
  const h = await open(t, folder, [callRaw("skill", JSON.stringify({ name: "a", offset: "first" })), say("Fixed.")]);
  await h.send("Read a.");
  const [text] = results(h);
  assert.match(text, /^Error: /);
  assert.match(text, /offset/);
});

test("loading a skill outside the environment copies its files into the environment, and its base directory names the copy", async (t) => {
  covers(t, "skills#scripts-copied");
  const folder = await skillFolder(t, { "deploy/SKILL.md": skillText("deploy", { body: "Run scripts/go.sh." }), "deploy/scripts/go.sh": "echo go\n" });
  const h = await open(t, folder, [call("skill", { name: "deploy" }), say("Done.")]);
  await h.send("Deploy.");
  const copy = join(await realpath(h.folder), ".littlewhale", "skills", "deploy");
  assert.match(results(h)[0], new RegExp(`Base directory for this skill: ${copy.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.equal(await readFile(join(copy, "scripts", "go.sh"), "utf8"), "echo go\n");
});
