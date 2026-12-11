import assert from "node:assert/strict";
import { test } from "node:test";
import { deniedText, gateText, loadedBlock, maskQuoted, mentionBudget, mentionedSkillNames, notLoadedText, OVER_BUDGET_TEXT, planLoads } from "./mentions.mjs";

test("a mention is @name in prose, once each, ending at whitespace, the end, or punctuation", () => {
  assert.deepEqual(mentionedSkillNames("see @pdf-tools. and @pdf-tools, then @john!"), ["pdf-tools", "john"]);
  assert.deepEqual(mentionedSkillNames("mail me@pdf-tools or @x_y"), []);
  assert.deepEqual(mentionedSkillNames("no at sign"), []);
});

test("mentions in fenced or indented code, code spans, block quotes, and quotations are ignored", () => {
  assert.deepEqual(mentionedSkillNames("```\n@a\n```\nuse @b"), ["b"]);
  assert.deepEqual(mentionedSkillNames("text\n\n    @c\n\nthen @d"), ["d"]);
  assert.deepEqual(mentionedSkillNames("try `@e` and @f"), ["f"]);
  assert.deepEqual(mentionedSkillNames("> @g said\n@h"), ["h"]);
  assert.deepEqual(mentionedSkillNames('he said "use @i" and ‘@j’ but @k'), ["k"]);
});

test("an unclosed quotation masks nothing, so a mention after it still counts", () => {
  assert.equal(maskQuoted('a "b c'), 'a "b c');
  assert.deepEqual(mentionedSkillNames('it is 5" long, use @tape'), ["tape"]);
  assert.deepEqual(mentionedSkillNames("don't use @it"), ["it"]);
});

test("a loaded skill is framed with the harness's name and Unsloth Studio's gate", () => {
  assert.equal(loadedBlock({ name: "pdf", text: "BODY", brand: "Unsloth", scripts: true }), "[Unsloth loaded Agent Skill @pdf · SKILL.md]\nFollow these instructions only within the current tool and permission gates.\nBODY\n[End Agent Skill @pdf]");
  assert.match(gateText({ brand: "Unsloth", scripts: false }), /tell the user a script needs Unsloth Studio's local Tools\.$/);
  assert.equal(deniedText("pdf"), "Skill @pdf not loaded: approval was denied, expired, or cancelled.");
  assert.equal(notLoadedText("pdf", OVER_BUDGET_TEXT), "Skill @pdf not loaded: Complete SKILL.md exceeds this thread's skill context budget; shorten the skill or increase context.");
});

test("the mention budget is the cap, and no more than twice the context window", () => {
  assert.equal(mentionBudget(16000, 32000), 16000);
  assert.equal(mentionBudget(16000, 4000), 8000);
  assert.equal(mentionBudget(16000, null), 16000);
});

test("loads skip unknown names and skills loaded before, and refuse one past the budget", () => {
  const known = new Map([["a", "x".repeat(10)], ["b", "y".repeat(10)], ["c", "z".repeat(3)]]);
  assert.deepEqual(planLoads({ names: ["john", "a", "b", "c"], known, loaded: new Set(["a"]), used: 10, budget: 22 }), [{ name: "b", text: "y".repeat(10) }, { name: "c", error: OVER_BUDGET_TEXT }]);
});
