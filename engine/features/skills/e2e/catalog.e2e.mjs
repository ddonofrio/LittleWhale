// The skills catalog through the public API: which of two skills of one name wins and how a client hears of the
// other, the byte budget and its overflow line, a skill without a description, the catalog's place, a skill
// edited between turns, an agent whose skills are off, and the folders and addresses skills come from.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { overflowLine } from "../catalog.mjs";
import { catalogLines, skillFolder, skillText, userTexts } from "./fixtures.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["skills"];

/** Many skills of about 70 bytes a line each. */
function manySkills(count) {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`skill-${i}/SKILL.md`, skillText(`skill-${i}`, { description: "Does one small thing that takes a few words to say." })]));
}

test("with two folders holding foo, first-wins lists the first folder's once, loads it, and the client hears the other is hidden", async (t) => {
  covers(t, "skills#first-wins-shadowed", "skills.skillDuplicateRule:first-wins", "skills.skillRoots:many", "skills.skillsEnabled:on", "skills.skillCatalogBytes:max", "tool.skill:valid");
  const first = await skillFolder(t, { "foo/SKILL.md": skillText("foo", { description: "First foo.", body: "First body." }) });
  const second = await skillFolder(t, { "foo/SKILL.md": skillText("foo", { description: "Second foo.", body: "Second body." }), "bar/SKILL.md": skillText("bar") });
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill"] }],
    options: { skills: { skillRoots: [first, second], skillDuplicateRule: "first-wins", skillCatalogBytes: 65536 } },
    script: [call("skill", { name: "foo" }), say("Done.")],
  });
  await h.send("Use foo.");
  const [before, after] = h.requests();
  assert.deepEqual(catalogLines(systemText(before)), ["- foo: First foo.", "- bar: Does bar."]);
  const result = toolResults(after).at(-1).text;
  assert.match(result, /^<skill_content name="foo">/);
  assert.match(result, /First body\./);
  const notices = h.eventsOf("notice").filter((event) => event.feature === "skills").map((event) => event.text);
  assert.deepEqual(notices, [`The skill foo in ${second} is hidden by the skill of the same name in ${first}.`]);
});

test("last-wins loads the later folder's skill", async (t) => {
  covers(t, "skills.skillDuplicateRule:last-wins");
  const first = await skillFolder(t, { "foo/SKILL.md": skillText("foo", { body: "First body." }) });
  const second = await skillFolder(t, { "foo/SKILL.md": skillText("foo", { body: "Second body." }) });
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill"] }],
    options: { skills: { skillRoots: [first, second], skillDuplicateRule: "last-wins" } },
    script: [call("skill", { name: "foo" }), say("Done.")],
  });
  await h.send("Use foo.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /Second body\./);
});

test("a catalog over its budget lists what fits and says how many more there are; the agent's own budget overrides the harness's", async (t) => {
  covers(t, "skills#catalog-overflow", "skills.skillCatalogBytes:typical", "skills.skillCatalogBytes:per-agent");
  const folder = await skillFolder(t, manySkills(20));
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill"] }],
    options: { skills: { skillRoots: [folder], skillCatalogBytes: 65536 } },
    agentOptions: { lead: { skills: { skillCatalogBytes: 300 } } },
    script: [say("Hi.")],
  });
  await h.send("Hi.");
  const lines = catalogLines(systemText(h.requests()[0]));
  const listed = lines.slice(0, -1);
  assert.ok(listed.length > 0 && listed.length < 20);
  assert.ok(Buffer.byteLength(listed.join("\n")) <= 300);
  assert.equal(lines.at(-1), overflowLine(20 - listed.length));
});

test("the automatic budget (0) holds 4096 bytes for a model whose id gives no size, and no limit lists every skill", async (t) => {
  covers(t, "skills.skillCatalogBytes:min", "skills.skillCatalogBytes:unlimited");
  const folder = await skillFolder(t, manySkills(70));
  const auto = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder], skillCatalogBytes: 0 } }, script: [say("Hi.")] });
  await auto.send("Hi.");
  const lines = catalogLines(systemText(auto.requests()[0]));
  assert.match(lines.at(-1), /^- \d+ more enabled skills not listed/);
  assert.ok(Buffer.byteLength(lines.slice(0, -1).join("\n")) <= 4096);
  const all = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder], skillCatalogBytes: null } }, script: [say("Hi.")] });
  await all.send("Hi.");
  assert.equal(catalogLines(systemText(all.requests()[0])).length, 70);
});

test("a skill without a description is not listed, and the skill tool still loads it", async (t) => {
  covers(t, "skills#catalog-undescribed", "skills.skillRoots:one");
  const folder = await skillFolder(t, { "quiet/SKILL.md": skillText("quiet", { description: null, body: "Quiet body." }), "loud/SKILL.md": skillText("loud") });
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder] } }, script: [call("skill", { name: "quiet" }), say("Done.")] });
  await h.send("Use quiet.");
  assert.deepEqual(catalogLines(systemText(h.requests()[0])), ["- loud: Does loud."]);
  assert.match(toolResults(h.requests()[1]).at(-1).text, /Quiet body\./);
});

test("under tool-guidance placement the catalog comes before the agent's prompt; in its own section, after it", async (t) => {
  covers(t, "skills.skillCatalogPlacement:tool-guidance", "skills.skillCatalogPlacement:system-prompt");
  const folder = await skillFolder(t, { "foo/SKILL.md": skillText("foo") });
  const open = (placement) =>
    harness(t, {
      features: ["system-prompt-assembly", ...FEATURES],
      agents: [{ tools: ["skill"], prompt: "You are the lead." }],
      options: { skills: { skillRoots: [folder], skillCatalogPlacement: placement }, "system-prompt-assembly": { sectionOrder: "littlewhale" } },
      script: [say("Hi.")],
    });
  for (const [placement, before] of [["tool-guidance", true], ["system-prompt", false]]) {
    const h = await open(placement);
    await h.send("Hi.");
    const text = systemText(h.requests()[0]);
    assert.equal(text.indexOf("- foo: Does foo.") < text.indexOf("You are the lead."), before, placement);
  }
});

test("a skill edited on disk shows in the next request's catalog", async (t) => {
  covers(t, "skills#edit-refreshes");
  const folder = await skillFolder(t, { "foo/SKILL.md": skillText("foo", { description: "Old words." }) });
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder] } }, script: [say("One."), say("Two.")] });
  await h.send("One.");
  await writeFile(join(folder, "foo", "SKILL.md"), skillText("foo", { description: "New words." }));
  await h.send("Two.");
  assert.deepEqual(catalogLines(systemText(h.requests()[0])), ["- foo: Old words."]);
  // DeepSeek Harness sends a changed section again after the history, as a reminder that replaces the earlier one.
  const update = userTexts(h.requests()[1]).find((text) => text.includes("littlewhale:skills"));
  assert.match(update, /^<system-reminder>\nThe following replaces the earlier instructions from littlewhale:skills\.\n\n[\s\S]*- foo: New words\.\n<\/system-reminder>$/);
});

test("with skills off an agent sees no catalog and no skill tool; an agent whose own option is on sees both", async (t) => {
  covers(t, "skills.skillsEnabled:off", "skills.skillsEnabled:per-agent");
  const folder = await skillFolder(t, { "foo/SKILL.md": skillText("foo") });
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill"] }, { id: "helper", tools: ["skill"] }],
    options: { skills: { skillRoots: [folder], skillsEnabled: false } },
    agentOptions: { lead: { skills: { skillsEnabled: true } } },
    script: [say("Hi.")],
  });
  assert.deepEqual(h.node.notes, ["The tool skill is not offered to Helper: the harness's skills are off for it (skillsEnabled)."]);
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["skill"]);
  assert.match(systemText(h.requests()[0]), /- foo: Does foo\./);
});

test("with no skill folder nothing is listed and loading a skill fails with a sentence", async (t) => {
  covers(t, "skills.skillRoots:empty", "skills.remoteSkillSources:empty", "tool.skill:failure");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [], remoteSkillSources: [] } }, script: [call("skill", { name: "foo" }), say("None.")] });
  await h.send("Use foo.");
  assert.deepEqual(catalogLines(systemText(h.requests()[0])), []);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Error: Skill 'foo' was not found.");
});

test("a skill whose front matter allows bash gives no bash to an agent without it", async (t) => {
  covers(t, "skills#allowed-tools-informational");
  const folder = await skillFolder(t, { "shell/SKILL.md": skillText("shell", { extra: "allowed-tools: bash\n" }) });
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder] } }, script: [call("skill", { name: "shell" }), say("Done.")] });
  await h.send("Use shell.");
  for (const request of h.requests()) assert.deepEqual(toolNames(request), ["skill"]);
});

/** A local server of skill sources, each `/<source>/index.json` listing its skills. */
async function serveSources(t, sources) {
  const server = createServer((request, response) => {
    const text = sources[request.url];
    if (text === undefined) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": request.url.endsWith(".json") ? "application/json" : "text/markdown" }).end(text);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("skills of one address are downloaded once and listed after the skill folders", async (t) => {
  covers(t, "skills.remoteSkillSources:one");
  const base = await serveSources(t, { "/one/index.json": JSON.stringify({ skills: [{ name: "remote", files: ["SKILL.md"] }] }), "/one/remote/SKILL.md": skillText("remote", { body: "Remote body." }) });
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [], remoteSkillSources: [`${base}/one`] } }, script: [call("skill", { name: "remote" }), say("Done.")] });
  await h.send("Use remote.");
  assert.deepEqual(catalogLines(systemText(h.requests()[0])), ["- remote: Does remote."]);
  assert.match(toolResults(h.requests()[1]).at(-1).text, /Remote body\./);
});

test("skills of several addresses are all listed, and an address that cannot be fetched is told to the client", async (t) => {
  covers(t, "skills.remoteSkillSources:many");
  const base = await serveSources(t, {
    "/a/index.json": JSON.stringify({ skills: [{ name: "from-a", files: ["SKILL.md"] }] }),
    "/a/from-a/SKILL.md": skillText("from-a"),
    "/b/index.json": JSON.stringify({ skills: [{ name: "from-b", files: ["SKILL.md"] }] }),
    "/b/from-b/SKILL.md": skillText("from-b"),
  });
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [], remoteSkillSources: [`${base}/a`, `${base}/b`, `${base}/missing`] } }, script: [say("Hi.")] });
  await h.send("Hi.");
  assert.deepEqual(catalogLines(systemText(h.requests()[0])), ["- from-a: Does from-a.", "- from-b: Does from-b."]);
  assert.ok(h.eventsOf("notice").some((event) => event.feature === "skills" && event.text === `The skills at ${base}/missing could not be fetched: HTTP 404`));
});
