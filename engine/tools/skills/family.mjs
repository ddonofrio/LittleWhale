// The skills family: `skill`, which loads a skill's instructions a page at a time or reads another file of its
// folder, and `create_skill`, which writes a new skill into the first skill folder. The family's plugin
// (plugin.mjs) registers them in the agent's preset; where skills are, the duplicate rule, and the page size are
// the skills feature's options (features/skills/config.mjs), read here whether or not that feature is mounted. A
// tool the harness withholds (skills off for the agent, or create_skill with skillCreate off) is left out with a
// note.
import { loadConfigOf } from "../../features/skills/config.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "skills",
  title: "Skills",
  tools: [
    {
      id: "skill", when: "the harness's skills are on for it (skills skillsEnabled)",
      readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // A file of the skill's folder other than SKILL.md, read with `resource`.
        { id: "resource", on: "scripted" },
        // A later page, read with `offset`.
        { id: "offset", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A skill no folder holds.
        { id: "failure", on: "scripted" },
        // A resource path that climbs out of the skill's folder.
        { id: "boundary", on: "scripted" },
        // The page size.
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "create_skill", when: "the harness's skills are on for it and it may create skills (skills skillCreate)",
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A name that exists.
        { id: "failure", on: "scripted" },
        // Offered only when the harness lets the agent create skills.
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The family's row in one agent's preset, and a note for each tool the harness withholds.
   * @param {{ definition: object, agent: { id: string, name: string, tools: string[] }, tools: string[], paths: { environment: string, swarmMemory: string } }} input
   */
  compile({ definition, agent, tools, paths }) {
    const config = loadConfigOf(definition, agent, paths);
    const notes = [];
    const offered = [];
    for (const id of tools) {
      if (!config.enabled) notes.push(`The tool ${id} is not offered to ${agent.name}: the harness's skills are off for it (skillsEnabled).`);
      else if (id === "create_skill" && !config.create) notes.push(`The tool ${id} is not offered to ${agent.name}: the harness does not let it create skills (skillCreate is off).`);
      else offered.push(id);
    }
    if (!offered.length) return { notes };
    return {
      preset: [{ id: "littlewhale-skill-tools", name: PLUGIN, config: { tools: offered, roots: config.roots, rule: config.rule, pageChars: config.pageChars, environment: config.environment } }],
      surface: Object.fromEntries(offered.map((id) => [id, { from: id }])),
      notes,
    };
  },
};
