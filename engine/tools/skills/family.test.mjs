import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import family, { PLUGIN } from "./family.mjs";
import { libraryTool } from "./texts.mjs";

const paths = { environment: "/env", swarmMemory: "/engine/swarm-memory" };
const agent = { id: "lead", name: "Lead", tools: ["skill", "create_skill"] };

test("the skills family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(family), []);
});

test("compile mounts the plugin with the roots, rule, and page size, and withholds create_skill without skillCreate", () => {
  const definition = { options: { skills: { skillRoots: ["<home>/skills", ".agents/skills"], skillDuplicateRule: "last-wins", skillLoadPageChars: 2000, skillCreate: false } } };
  const out = family.compile({ definition, agent, tools: ["skill", "create_skill"], paths });
  assert.deepEqual(out.preset, [{ id: "littlewhale-skill-tools", name: PLUGIN, config: { tools: ["skill"], roots: ["/engine/skills", "/env/.agents/skills"], rule: "last-wins", pageChars: 2000, environment: "/env" } }]);
  assert.deepEqual(out.surface, { skill: { from: "skill" } });
  assert.deepEqual(out.notes, ["The tool create_skill is not offered to Lead: the harness does not let it create skills (skillCreate is off)."]);
});

test("an agent whose skills are off is offered neither tool", () => {
  const definition = { options: { skills: { skillsEnabled: true } }, agentOptions: { lead: { skills: { skillsEnabled: false } } } };
  const out = family.compile({ definition, agent, tools: ["skill"], paths });
  assert.equal(out.preset, undefined);
  assert.match(out.notes[0], /skills are off for it/);
});

test("the tools' descriptions and parameters come from the library", () => {
  const skill = libraryTool("skill");
  assert.match(skill.description, /^Load the full instructions for a skill\./);
  assert.deepEqual(Object.keys(skill.parameters), ["name", "resource", "offset"]);
  assert.equal(skill.parameters.offset.type, "integer");
  const create = libraryTool("create_skill");
  assert.match(create.description, /^Create a new Agent Skill/);
  assert.deepEqual(Object.keys(create.parameters), ["name", "description", "instructions"]);
});
