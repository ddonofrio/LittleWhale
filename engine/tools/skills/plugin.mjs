// The skills family's Cordis plugin, mounted in an agent's preset: it registers `skill` and `create_skill` with
// the library's descriptions and parameters (texts.mjs). `skill` finds the skill in the skill folders, as the
// skills feature discovers them, and returns its instructions in DeepSeek Harness's `<skill_content>` block, a page
// at a time, or a page of another file of its folder (features/skills/loading.mjs); the skill's files are copied
// into the environment first when its folder is outside it. `create_skill` writes a new skill into the first
// folder (create.mjs). Every failure is a sentence the model reads.
import { importDsh } from "../../runtime/dsh.mjs";
import { discoverSkills } from "../../features/skills/discovery.mjs";
import { loadSkill, unknownSkillText } from "../../features/skills/loading.mjs";
import { CREATE_ERRORS, createdText, existsText, renderDraft, writeNewSkill } from "./create.mjs";
import { libraryTool } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-skill-tools";

/** The tool registry. */
export const inject = ["tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], roots: string[], rule: string, pageChars: number | null, environment: string }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool, ToolArgsError }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const toolError = (code, message) => new HarnessError(message, code);
  const discover = () => discoverSkills(config.roots ?? [], config.rule);

  const run = {
    async skill({ name: skillName, resource, offset }) {
      if (typeof skillName !== "string" || !skillName.trim()) throw new ToolArgsError(["name must be the exact skill name from the available skills list"]);
      if (offset !== undefined && offset !== null && (!Number.isInteger(offset) || offset < 0)) throw new ToolArgsError(["offset must be a non-negative integer"]);
      const skill = discover().skills.find((item) => item.name === skillName.trim());
      if (!skill) throw toolError("SKILL_NOT_FOUND", unknownSkillText(skillName.trim()));
      // A model that spells out every optional argument sends null, not nothing (Unsloth Studio's tools.py).
      const loaded = loadSkill({ skill, resource: resource ?? undefined, offset: offset ?? 0, pageChars: config.pageChars, environment: config.environment });
      if (!loaded.ok) throw toolError("SKILL_RESOURCE", loaded.error);
      return loaded.text;
    },
    async create_skill({ name: skillName, description, instructions }) {
      const draft = renderDraft({ name: skillName, description, instructions });
      if (!draft.ok) throw toolError("SKILL_INVALID", draft.error);
      const root = config.roots?.[0];
      if (!root) throw toolError("NO_SKILL_FOLDER", CREATE_ERRORS.noFolder);
      if (discover().skills.some((item) => item.name === draft.name)) throw toolError("SKILL_EXISTS", existsText(draft.name));
      const written = writeNewSkill(root, draft.name, draft.text);
      if (!written.ok) throw toolError("SKILL_EXISTS", written.error);
      return createdText(draft.name, written.folder);
    },
  };

  for (const id of config.tools) {
    const execute = run[id];
    if (!execute) continue;
    const { description, parameters } = libraryTool(id);
    ctx.tools.register(
      defineTool({
        name: id,
        description,
        parameters,
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        isConcurrencySafe: () => id === "skill",
        async execute(args) {
          return await execute(args ?? {});
        },
      }),
    );
  }
}
