import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import {
  CHECKPOINT_NUDGE,
  codeToolsOf,
  COMPACTED_NUDGE,
  compactionNudge,
  groundingNudge,
  isCompact,
  LITTLEWHALE_LINES,
  littlewhaleGuidance,
  modelSizeB,
  rosterName,
  rosterSentence,
  UNSLOTH_BASE_NUDGE,
  UNSLOTH_MEMORY_TIP,
  UNSLOTH_RESEARCH_TIP,
  unslothNudge,
  unslothProjectFolderTip,
} from "./rules.mjs";

test("the tool-guidance feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile mounts the plugin unless DeepSeek Harness's sections stand alone", () => {
  const out = (own) => feature.compile({ options: { compactBelowParamsB: 9 }, optionsFor: () => own }).preset({ id: "a" });
  assert.deepEqual(out({ toolGuidance: "deepseek-sections", groundingNudge: false, compactionNudge: false }), []);
  assert.deepEqual(out({ toolGuidance: "littlewhale", groundingNudge: true, compactionNudge: false }), [{ id: "littlewhale-tool-guidance", name: PLUGIN, config: { mode: "littlewhale", withheld: [], compactBelowB: 9, grounding: true, compaction: false } }]);
  const row = (agent, declarations) => feature.compile({ options: { compactBelowParamsB: 9 }, optionsFor: () => ({ toolGuidance: "littlewhale" }), families: [{ tools: [{ id: "glob" }, { id: "grep" }, { id: "run_code" }] }], declarations }).preset(agent)[0];
  assert.deepEqual(row({ id: "a", tools: ["grep"] }, () => ({ run_code: {} })).config.withheld, ["glob"], "a tool of a feature is the agent's too");
});

test("a model's size is read as Unsloth Studio reads it: active, then effective, then total parameters", () => {
  assert.equal(modelSizeB("qwen/qwen4-35b-a3b"), 3);
  assert.equal(modelSizeB("google/gemma-3n-E4B-it"), 4);
  assert.equal(modelSizeB("meta-llama/Llama-3.1-70B"), 70);
  assert.equal(modelSizeB("smollm-360m"), 0.36);
  assert.equal(modelSizeB("gpt-4o"), null);
  assert.ok(isCompact("qwen3-4b", 9));
  assert.ok(!isCompact("qwen3-4b", 0));
  assert.ok(!isCompact("gpt-4o", 9), "an unknown size is not compacted");
});

test("Unsloth Studio's code tools stand for LittleWhale's", () => {
  assert.deepEqual(codeToolsOf(new Set(["edit", "bash", "pwsh"])), ["bash", "edit"]);
  assert.match(unslothProjectFolderTip(new Set(["bash", "run_code"])), /with the bash or run_code tool first\. Read them/);
  assert.equal(unslothProjectFolderTip(new Set(["read"])), "");
});

test("Unsloth Studio's nudge follows its branches", () => {
  assert.equal(unslothNudge({ names: new Set(["read"]), compact: false }), "");
  assert.equal(unslothNudge({ names: new Set(["update_memory"]), compact: false }), UNSLOTH_MEMORY_TIP);
  assert.equal(unslothNudge({ names: new Set(["deep_research"]), compact: false }), UNSLOTH_RESEARCH_TIP);
  assert.ok(unslothNudge({ names: new Set(["render_html"]), compact: true }).startsWith(`${UNSLOTH_BASE_NUDGE} For HTML, CSS`));
});

test("the roster cleans, escapes, cuts, and counts the names left out", () => {
  assert.equal(rosterName('a\tb​c "q" \\'), 'a bc \\"q\\" \\\\');
  assert.equal(rosterName("x".repeat(130)), `${"x".repeat(120)}...`);
  assert.equal(rosterSentence([]), "");
  const many = Array.from({ length: 45 }, (_, index) => `doc${index}.pdf`);
  assert.match(rosterSentence(many), /"doc39\.pdf", and 5 more\. Those are file names/);
  const wide = Array.from({ length: 30 }, (_, index) => `${index}`.padEnd(100, "y"));
  assert.match(rosterSentence(wide), /, and 11 more\./, "the byte cap stops the list");
});

test("the grounding and compaction nudges need their tools", () => {
  assert.equal(groundingNudge(new Set(), ["a"]), "");
  assert.match(groundingNudge(new Set(["knowledge_search"]), []), /^The user has attached documents.*You can also call knowledge_search to look for more\..*relevant\.$/);
  assert.equal(compactionNudge(new Set(["knowledge_search"]), { compacted: false, checkpoint: false }), "");
  assert.equal(compactionNudge(new Set(["knowledge_search"]), { compacted: true, checkpoint: true }), `${COMPACTED_NUDGE} ${CHECKPOINT_NUDGE}`);
  assert.equal(compactionNudge(new Set(["knowledge_search"]), { compacted: true, checkpoint: false }, false), "", "not without the conversation archive");
  assert.match(COMPACTED_NUDGE, /call knowledge_search with scope "conversation" before answering/);
  assert.equal(compactionNudge(new Set(), { compacted: true, checkpoint: false }), "");
});

test("LittleWhale's lines name the shell the agent has, and say nothing without tools", () => {
  assert.equal(littlewhaleGuidance({ names: new Set(), compact: false }), "");
  assert.match(littlewhaleGuidance({ names: new Set(["pwsh"]), compact: false }), /Run commands in the environment folder with pwsh;/);
  assert.match(littlewhaleGuidance({ names: new Set(["bash"]), compact: true }), / Run commands with bash\.$/);
});

test("LittleWhale's lines name only the tools the agent has", () => {
  const text = (names, compact = false) => littlewhaleGuidance({ names: new Set(names), compact });
  assert.match(text(["read", "grep"]), /\nFind text in files with grep before you read them one by one\.$/);
  assert.match(text(["glob"]), /\nFind files with glob before you read them one by one\.$/);
  assert.match(text(["glob", "grep"]), /\nFind files with glob and text in files with grep before you read them one by one\.$/);
  assert.match(text(["grep"], true), / Find text in files with grep first\.$/);
  assert.match(text(["apply_patch"]), /\nChange part of a file with apply_patch; never/);
  const tools = LITTLEWHALE_LINES.flatMap((line) => line.tools);
  for (const compact of [false, true]) {
    for (const one of tools) {
      for (const other of tools) {
        const named = [...text([one, other], compact).matchAll(/\b(?:with|or|use|Use) ([a-z_]+)\b/g)].map((match) => match[1]).filter((word) => tools.includes(word));
        assert.deepEqual(named.filter((tool) => ![one, other].includes(tool)), [], `${one} and ${other}${compact ? ", compact" : ""}`);
      }
    }
  }
});
