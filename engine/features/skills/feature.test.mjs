import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import skills, { PLUGIN, ROOT_PLUGIN } from "./feature.mjs";
import { cacheFolderOf } from "./remote.mjs";

const paths = { environment: "/env", swarmMemory: "/engine/swarm-memory" };

test("the skills feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(skills), []);
});

test("compile resolves the roots, adds each remote source's cache folder, and configures each agent's preset", () => {
  const definition = {
    preset: "littlewhale",
    options: { "tool-guidance": { compactBelowParamsB: 9 } },
    agents: [{ id: "lead", tools: ["skill", "create_skill", "bash"] }],
  };
  const options = { ...Object.fromEntries(skills.options.map((option) => [option.id, option.presets.littlewhale])), remoteSkillSources: ["https://x.test/skills"], skillCreate: true };
  const out = skills.compile({ definition, options, optionsFor: () => options, paths });
  const roots = ["/engine/skills", `${homedir()}/.agents/skills`, "/env/.agents/skills", cacheFolderOf("/engine", "https://x.test/skills")];
  assert.deepEqual(out.root, [{ id: "littlewhale-skills-root", name: ROOT_PLUGIN, config: { roots, rule: "first-wins", sources: [{ url: "https://x.test/skills", cache: cacheFolderOf("/engine", "https://x.test/skills") }], commands: { templates: true, dirs: ["/engine/commands"], skills: true } } }]);
  const [row] = out.preset(definition.agents[0]);
  assert.equal(row.name, PLUGIN);
  assert.deepEqual(row.config, {
    style: "littlewhale",
    enabled: true,
    roots,
    rule: "first-wins",
    environment: "/env",
    agentId: "lead",
    catalog: { listed: true, bytes: 0, placement: "system-prompt", smallBelowB: 9, create: true },
    scripts: true,
    mentions: { on: true, cap: 16000 },
    commands: { templates: true, dirs: ["/engine/commands"], shell: false, skills: true },
  });
});

test("the presets reproduce each project: kilo's later folder wins, unsloth lists with the tool guidance and has no commands", () => {
  const value = (id, preset) => skills.options.find((option) => option.id === id).presets[preset];
  assert.equal(value("skillDuplicateRule", "kilo"), "last-wins");
  assert.equal(value("skillCatalogPlacement", "unsloth"), "tool-guidance");
  assert.equal(value("templateCommands", "unsloth"), false);
  assert.equal(value("skillMentions", "deepseek"), false);
  assert.equal(value("skillLoadPageChars", "deepseek"), null);
});
