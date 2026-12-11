// @mentions through the public API: a mentioned skill loaded before the model answers, once per conversation; a
// mention of no skill, or in code or quotation marks, ignored; the budget; the option off; and, under the ask
// permission mode, the user asked first.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";
import { gateText } from "../mentions.mjs";
import { skillFolder, skillText, userTexts } from "./fixtures.mjs";

const FEATURES = ["skills"];

const PDF = skillText("pdf-tools", { body: "Use pdftotext first." });

/** The blocks a request carries that loaded a skill by mention. */
const loaded = (request) => userTexts(request).filter((text) => text.startsWith("[LittleWhale loaded Agent Skill @"));

test("a mention loads the skill's whole SKILL.md once, before the model answers, and it stays in later requests", async (t) => {
  covers(t, "skills#mention-loads", "skills#mention-unknown", "skills#mention-in-code", "skills#mention-once", "skills.skillMentions:on", "skills.skillMentionBudgetBytes:typical");
  const folder = await skillFolder(t, { "pdf-tools/SKILL.md": PDF, "other/SKILL.md": skillText("other") });
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill"] }],
    options: { skills: { skillRoots: [folder], skillMentions: true, skillMentionBudgetBytes: 16000 } },
    script: [say("One."), say("Two.")],
  });
  await h.send("see @pdf-tools. and ask @john, but not `@other` or \"@other\".");
  await h.send("again @pdf-tools please");
  const [first, second] = h.requests();
  assert.deepEqual(loaded(first), [`[LittleWhale loaded Agent Skill @pdf-tools · SKILL.md]\n${gateText({ brand: "LittleWhale", scripts: false })}\n${PDF}\n[End Agent Skill @pdf-tools]`]);
  assert.deepEqual(loaded(second), loaded(first));
});

test("a skill larger than the budget left is not loaded and the model reads why; the largest budget loads it", async (t) => {
  covers(t, "skills#mention-over-budget", "skills.skillMentionBudgetBytes:min", "skills.skillMentionBudgetBytes:max");
  const folder = await skillFolder(t, { "pdf-tools/SKILL.md": PDF });
  for (const [budget, loads] of [[0, false], [262144, true]]) {
    const h = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder], skillMentionBudgetBytes: budget } }, script: [say("Hi.")] });
    await h.send("use @pdf-tools");
    const texts = userTexts(h.requests()[0]);
    assert.equal(loaded(h.requests()[0]).length, loads ? 1 : 0);
    if (!loads) assert.ok(texts.includes("Skill @pdf-tools not loaded: Complete SKILL.md exceeds this thread's skill context budget; shorten the skill or increase context."));
  }
});

test("with mentions off nothing is loaded; an agent's own options override the harness's", async (t) => {
  covers(t, "skills.skillMentions:off", "skills.skillMentions:per-agent", "skills.skillMentionBudgetBytes:per-agent");
  const folder = await skillFolder(t, { "pdf-tools/SKILL.md": PDF });
  const off = await harness(t, { features: FEATURES, agents: [{ tools: ["skill"] }], options: { skills: { skillRoots: [folder], skillMentions: false } }, script: [say("Hi.")] });
  await off.send("use @pdf-tools");
  assert.deepEqual(loaded(off.requests()[0]), []);
  const own = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["skill"] }],
    options: { skills: { skillRoots: [folder], skillMentions: false, skillMentionBudgetBytes: 0 } },
    agentOptions: { lead: { skills: { skillMentions: true, skillMentionBudgetBytes: 16000 } } },
    script: [say("Hi.")],
  });
  await own.send("use @pdf-tools");
  assert.equal(loaded(own.requests()[0]).length, 1);
});

test("under the ask permission mode a mention asks the user first, and a refusal adds the not-loaded sentence", async (t) => {
  covers(t, "skills#mention-approval");
  const folder = await skillFolder(t, { "pdf-tools/SKILL.md": PDF });
  const h = await harness(t, {
    features: ["permission-modes", ...FEATURES],
    agents: [{ tools: ["skill"] }],
    client: { approvals: true },
    options: { skills: { skillRoots: [folder] }, "permission-modes": { permissionMode: "ask" } },
    answer: (request) => (request.kind === "approval" ? { choice: "reject" } : undefined),
    script: [say("Hi.")],
  });
  await h.send("use @pdf-tools");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.tool, "skill");
  assert.equal(interaction.reason, "Load the skill @pdf-tools.");
  assert.deepEqual(loaded(h.requests()[0]), []);
  assert.ok(userTexts(h.requests()[0]).includes("Skill @pdf-tools not loaded: approval was denied, expired, or cancelled."));
});
