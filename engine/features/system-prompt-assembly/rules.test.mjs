import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { agentPromptSection, DSH_PERSONA, kiloPromptFile, nameOnlyPrompt, readKiloPrompt, resolveVariables } from "./prompts.mjs";
import { isDshToolSection, PERSONA_PREFIX, placedOrder, SECTION_ORDERS, SECTIONS, SLOT_ORDERS, slotOf } from "./sections.mjs";
import { promptStyleOf } from "./style.mjs";

test("the system-prompt-assembly feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options.find((option) => option.id === "sectionOrder").choices.map((choice) => choice.id).sort(), [...SECTION_ORDERS].sort());
});

test("compile gives each agent a preset row with its options, its prompt, and the routes by name", () => {
  const out = feature.compile({
    definition: { options: { "date-time": { timeZone: "UTC" } } },
    optionsFor: () => ({ harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false }),
    routes: { openrouter: "lw-openrouter" },
  });
  assert.deepEqual(out.preset({ id: "a", name: "A", prompt: " Hi " }), [{
    id: "littlewhale-system-prompt-assembly",
    name: PLUGIN,
    config: { harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false, prompt: " Hi ", agentName: "A", providers: { "lw-openrouter": "openrouter" }, timeZone: "UTC" },
  }]);
});

test("sections fall in slots by name, and DeepSeek Harness's own by their order", () => {
  assert.equal(slotOf({ name: PERSONA_PREFIX, order: 0 }), "prompt");
  assert.equal(slotOf({ name: SECTIONS.date.name, order: -2000 }), "date");
  assert.equal(slotOf({ name: "harness:identity", order: -1000 }), "identity");
  assert.equal(slotOf({ name: "tool:read", order: 1100 }), "tools");
  assert.equal(slotOf({ name: "plan:policy", order: 500 }), "tools");
  assert.equal(slotOf({ name: "structured-output", order: 9900 }), "tail");
  assert.equal(slotOf({ name: "deployment:persona-suffix", order: 10200 }), "suffix");
});

test("every order holds each slot once", () => {
  for (const slots of Object.values(SLOT_ORDERS)) assert.equal(new Set(slots).size, 10);
});

test("under littlewhale the agent's prompt is placed after tool guidance and before skills; deepseek keeps the numbers", () => {
  const prompt = { name: PERSONA_PREFIX, order: 0 };
  const tool = { name: "tool:read", order: 1100 };
  const skills = { name: SECTIONS.skills.name, order: SECTIONS.skills.order };
  assert.ok(placedOrder(prompt, "littlewhale") > placedOrder(tool, "littlewhale"));
  assert.ok(placedOrder(prompt, "littlewhale") < placedOrder(skills, "littlewhale"));
  assert.ok(placedOrder(prompt, "unsloth") < placedOrder(tool, "unsloth"));
  assert.equal(placedOrder(tool, "deepseek"), 1100);
  assert.ok(placedOrder({ name: "tool:bash", order: 1000 }, "kilo") < placedOrder(tool, "kilo"), "a slot keeps its sections' own order");
});

test("a DeepSeek Harness tool section is a tool: section between 1000 and 3000", () => {
  assert.ok(isDshToolSection({ name: "tool:bash", order: 1000 }));
  assert.ok(!isDshToolSection({ name: "tools:sdk", order: 5000 }));
  assert.ok(!isDshToolSection({ name: SECTIONS.toolGuidance.name, order: 950 }));
});

test("Kilo Code's per-model prompt is chosen from the model's id as its provider() does", () => {
  assert.equal(kiloPromptFile("google/gemini-2.5-pro"), "session/prompt/gemini.txt");
  assert.equal(kiloPromptFile("gpt-4o"), "session/prompt/beast.txt");
  assert.equal(kiloPromptFile("gpt-5-codex"), "session/prompt/codex.txt");
  assert.equal(kiloPromptFile("gpt-5"), "session/prompt/gpt.txt");
  assert.equal(kiloPromptFile("claude-sonnet"), "session/prompt/anthropic.txt");
  assert.equal(kiloPromptFile("Kimi-K2"), "session/prompt/kimi.txt");
  assert.equal(kiloPromptFile("x", "moonshotai"), "session/prompt/kimi.txt");
  assert.equal(kiloPromptFile("ling-1t"), "session/prompt/ling.txt");
  assert.equal(kiloPromptFile("multilingual-7b"), "session/prompt/default.txt");
  assert.equal(kiloPromptFile("qwen3-4b"), "session/prompt/default.txt");
  assert.match(readKiloPrompt(kiloPromptFile("gemini-2")), /^You are Kilo, an interactive CLI agent/);
});

test("Unsloth Studio's variables resolve to the date, the time, and both with the offset; others stay", () => {
  const now = Date.parse("2026-12-10T08:09:10Z");
  assert.equal(resolveVariables("{{$date}} {{ $time }} {{$now}} {{foo}} {{", now, "UTC"), "2026-12-10 08:09:10 2026-12-10T08:09:10+00:00 {{foo}} {{");
  assert.equal(resolveVariables("{{$date}}", now, "Pacific/Kiritimati"), "2026-12-10");
  assert.equal(resolveVariables("{{$date}}", Date.parse("2026-12-10T12:00:00Z"), "Pacific/Kiritimati"), "2026-12-11");
});

test("the agent-prompt section is the trimmed prompt, else the fallback the option names", () => {
  const base = { name: "Lead", modelId: "gemini-2.5", now: 0, promptVariables: false, readKilo: (file) => `kilo:${file}` };
  assert.deepEqual(agentPromptSection({ ...base, prompt: "  Be {{x}}.\n", fallbackPrompt: "name-only" }), { text: "Be {{x}}.", interpolate: false });
  assert.deepEqual(agentPromptSection({ ...base, prompt: " ", fallbackPrompt: "name-only" }), { text: nameOnlyPrompt("Lead"), interpolate: false });
  assert.equal(nameOnlyPrompt("Lead"), "You are Lead.");
  assert.deepEqual(agentPromptSection({ ...base, prompt: "", fallbackPrompt: "deepseek-persona" }), { text: DSH_PERSONA, interpolate: true });
  assert.deepEqual(agentPromptSection({ ...base, prompt: "", fallbackPrompt: "per-model" }), { text: "kilo:session/prompt/gemini.txt", interpolate: false });
});

test("an agent's prompt style is its own, else the harness's, else the preset's", () => {
  const definition = { preset: "kilo", options: {}, agentOptions: { b: { "system-prompt-assembly": { promptStyle: "unsloth" } } } };
  assert.equal(promptStyleOf(definition, { id: "a" }), "kilo");
  assert.equal(promptStyleOf(definition, { id: "b" }), "unsloth");
  assert.equal(promptStyleOf({ options: { "system-prompt-assembly": { promptStyle: "deepseek" } } }, { id: "a" }), "deepseek");
  assert.equal(promptStyleOf({}, { id: "a" }), "littlewhale");
});
