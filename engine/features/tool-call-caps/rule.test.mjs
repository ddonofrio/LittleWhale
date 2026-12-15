import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import caps, { PLUGIN } from "./feature.mjs";
import {
  capIndex, capText, decide, fruitlessForcesFinal, KNOWLEDGE_SEARCH_CAP_TEXT, matches, nextFruitless, RENDER_HTML_REPEAT_TEXT, THEN, UNSLOTH_CAPS,
} from "./rule.mjs";

test("the tool-call-caps feature is a sound declaration whose choices are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(caps), []);
  assert.deepEqual(caps.options[0].fields[2].choices.map((choice) => choice.id), THEN);
});

test("the presets: littlewhale and unsloth take Unsloth Studio's caps; littlewhale allows three refused steps, unsloth two, deepseek and kilo no limit", () => {
  const [toolCaps, fruitless] = caps.options;
  assert.deepEqual(toolCaps.presets.littlewhale, UNSLOTH_CAPS);
  assert.deepEqual(toolCaps.presets.unsloth, UNSLOTH_CAPS);
  assert.deepEqual([toolCaps.presets.deepseek, toolCaps.presets.kilo], [[], []]);
  assert.deepEqual(fruitless.presets, { littlewhale: 3, deepseek: null, kilo: null, unsloth: 2 });
});

test("under littlewhale's preset, two refused steps in a row force nothing and the third forces the final pass", () => {
  const limit = caps.options.find((option) => option.id === "maxFruitlessSteps").presets.littlewhale;
  let fruitless = 0;
  const forced = [1, 2, 3].map(() => {
    fruitless = nextFruitless(fruitless, { calls: 1, ran: false });
    return fruitlessForcesFinal(fruitless, limit);
  });
  assert.deepEqual(forced, [false, false, true]);
});

test("compile mounts the plugin at the root with both options", () => {
  const options = { toolCaps: [{ tools: ["a"], max: 1, then: "notice" }], maxFruitlessSteps: 3 };
  assert.deepEqual(caps.compile({ options }), { root: [{ id: "littlewhale-tool-call-caps", name: PLUGIN, config: options }] });
});

test("a pattern matches whole names, with * for any run of characters", () => {
  assert.ok(matches("read", "read"));
  assert.ok(!matches("read", "read_image"));
  assert.ok(matches("read*", "read_image"));
  assert.ok(matches("*_search", "web_search"));
  assert.ok(!matches("a.c", "abc"));
});

test("the first cap whose patterns match a tool applies", () => {
  const list = [{ tools: ["write"], max: 1, then: "notice" }, { tools: ["w*", "read"], max: 2, then: "notice" }];
  assert.equal(capIndex(list, "write"), 0);
  assert.equal(capIndex(list, "web_fetch"), 1);
  assert.equal(capIndex(list, "read"), 1);
  assert.equal(capIndex(list, "glob"), -1);
});

test("a call within its cap is allowed; one past it is denied with the cap's text", () => {
  const list = [{ tools: ["write"], max: 2, then: "notice" }];
  assert.deepEqual(decide(list, [1], "write"), { kind: "allow", cap: 0 });
  assert.deepEqual(decide(list, [2], "write"), { kind: "deny", cap: 0, reason: capText("write", 2), finalAnswer: false });
  assert.deepEqual(decide(list, [9], "read"), { kind: "allow", cap: -1 });
  assert.equal(decide([{ tools: ["x"], max: 1, then: "final-answer" }], [1], "x").finalAnswer, true);
});

test("render_html and the knowledge-base searches get Unsloth Studio's texts; other tools a sentence naming the cap", () => {
  assert.equal(capText("render_html", 1), RENDER_HTML_REPEAT_TEXT);
  assert.equal(capText("knowledge_search", 3), KNOWLEDGE_SEARCH_CAP_TEXT);
  assert.equal(capText("write", 1), "This call was not run because write may run at most 1 time in a turn, and it already has. Continue with the results you have, and do not call write again this turn.");
  assert.match(capText("write", 3), /at most 3 times in a turn/);
});

test("a step that called tools and ran none extends the fruitless run; one that ran a tool ends it", () => {
  assert.equal(nextFruitless(0, { calls: 2, ran: false }), 1);
  assert.equal(nextFruitless(1, { calls: 1, ran: false }), 2);
  assert.equal(nextFruitless(2, { calls: 1, ran: true }), 0);
  assert.equal(nextFruitless(1, { calls: 0, ran: false }), 1);
  assert.equal(fruitlessForcesFinal(2, 2), true);
  assert.equal(fruitlessForcesFinal(1, 2), false);
  assert.equal(fruitlessForcesFinal(50, null), false);
});
