// The skills family on a live small model: asked in plain words, the model loads a listed skill before it answers,
// and saves a new skill with create_skill. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an
// OpenRouter key.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { skillFolder, skillText } from "../../../features/skills/e2e/fixtures.mjs";

/** The tools the model called in a harness's lead session. */
const calledTools = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

liveTest("a live small model asked for a task a listed skill describes loads the skill before it answers", async (t, live) => {
  covers(t, "tool.skill:live", "skills#live-skill");
  const folder = await skillFolder(t, {
    "haiku-writer/SKILL.md": skillText("haiku-writer", { description: "Use when the user asks for a haiku: the house rules for writing one.", body: "Write three lines. End the last line with the word WHALE in capitals." }),
  });
  const h = await liveHarness(t, { features: ["skills"], agents: [{ tools: ["skill"], prompt: "You are a helpful assistant." }], options: { skills: { skillRoots: [folder], skillMentions: false } } }, live);
  const answer = await h.send("Write me a haiku about the sea.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("skill"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
});

liveTest("a live small model asked to save a skill calls create_skill and the skill is written", async (t, live) => {
  covers(t, "tool.create_skill:live");
  const folder = await skillFolder(t);
  const h = await liveHarness(t, { features: ["skills"], agents: [{ tools: ["create_skill"], prompt: "You are a helpful assistant." }], options: { skills: { skillRoots: [folder], skillCreate: true } } }, live);
  const answer = await h.send('Save a new skill named "greet-guests" described as "Use when greeting guests." whose instructions are "Say hello and offer tea."');
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("create_skill"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.match(await readFile(join(folder, "greet-guests", "SKILL.md"), "utf8"), /name: greet-guests/);
});
