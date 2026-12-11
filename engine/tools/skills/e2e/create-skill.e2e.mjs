// create_skill through the public API: a new skill written into the first skill folder and listed at the next
// request, a name that exists, a draft that breaks the rules, and the option that withholds the tool. The skills
// feature is named because its options say where skills go and whether an agent may create them.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { skillFolder, skillText } from "../../../features/skills/e2e/fixtures.mjs";
import { createdText, existsText } from "../create.mjs";

const FEATURES = ["skills"];

const DRAFT = { name: "release-notes", description: "Use when writing release notes.", instructions: "# Release notes\n\nList each change in one line." };

test("create_skill writes the first folder's <name>/SKILL.md, and the next request's catalog lists it", async (t) => {
  covers(t, "tool.create_skill:valid", "skills#create-listed", "skills.skillCreate:on");
  const first = await skillFolder(t);
  const second = await skillFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill", "create_skill"] }],
    options: { skills: { skillRoots: [first, second], skillCreate: true } },
    script: [call("create_skill", DRAFT), say("Created.")],
  });
  await h.send("Make a release-notes skill.");
  const [before, after] = h.requests();
  assert.equal(toolResults(after).at(-1).text, createdText("release-notes", join(first, "release-notes")));
  assert.equal(await readFile(join(first, "release-notes", "SKILL.md"), "utf8"), "---\nname: release-notes\ndescription: Use when writing release notes.\n---\n\n# Release notes\n\nList each change in one line.\n");
  assert.doesNotMatch(systemText(before), /release-notes/);
  assert.match(JSON.stringify(after.body.messages), /- release-notes: Use when writing release notes\./);
});

test("create_skill refuses a name that exists and leaves that skill as it was", async (t) => {
  covers(t, "tool.create_skill:failure", "skills#create-no-overwrite");
  const own = await skillFolder(t);
  const other = await skillFolder(t, { "release-notes/SKILL.md": skillText("release-notes", { body: "Keep me." }) });
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["create_skill"] }],
    options: { skills: { skillRoots: [own, other], skillCreate: true } },
    script: [call("create_skill", DRAFT), say("It exists.")],
  });
  await h.send("Make it.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, `Error: ${existsText("release-notes")}`);
  assert.match(await readFile(join(other, "release-notes", "SKILL.md"), "utf8"), /Keep me\./);
});

test("a draft with a bad name is refused with a sentence the model can act on", async (t) => {
  covers(t, "tool.create_skill:invalid-arguments");
  const own = await skillFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["create_skill"] }],
    options: { skills: { skillRoots: [own], skillCreate: true } },
    script: [call("create_skill", { ...DRAFT, name: "Release Notes" }), say("Fixed.")],
  });
  await h.send("Make it.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Error: Skill name must be 1-64 lowercase letters, numbers, or single hyphens.");
});

test("without skillCreate create_skill is withheld with a note; an agent whose own option is on gets it", async (t) => {
  covers(t, "tool.create_skill:boundary", "skills.skillCreate:off", "skills.skillCreate:per-agent");
  const own = await skillFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["create_skill"] }, { id: "helper", tools: ["create_skill"] }],
    options: { skills: { skillRoots: [own], skillCreate: false } },
    agentOptions: { lead: { skills: { skillCreate: true } } },
    script: [say("Hi.")],
  });
  assert.deepEqual(h.node.notes, ["The tool create_skill is not offered to Helper: the harness does not let it create skills (skillCreate is off)."]);
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["create_skill"]);
});
