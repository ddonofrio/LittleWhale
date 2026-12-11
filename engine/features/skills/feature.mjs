// The skills feature: skills (folders of instructions an agent loads when a task fits one) and the slash commands a
// user types. Its options say where skills are and which of two of one name wins, how the catalog the system
// prompt lists them in is sized and placed, how a skill loads (in pages, by an @mention, as a /command), whether
// agents may write new ones, and which commands a message starting with "/" runs. The rules are discovery.mjs,
// catalog.mjs, mentions.mjs, loading.mjs, commands.mjs, and remote.mjs; plugin.mjs applies them in each agent's
// preset and root.mjs once per node. The `skill` and `create_skill` tools are the skills tool family's.
import { promptStyleOf } from "../system-prompt-assembly/style.mjs";
import { homeOf, loadConfigOf, rootsOf, SCRIPT_TOOLS, skillsOptionsOf } from "./config.mjs";
import { DUPLICATE_RULES, resolveRoot } from "./discovery.mjs";
import { cacheFolderOf } from "./remote.mjs";

/** The preset plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The root plugin's file URL. */
export const ROOT_PLUGIN = new URL("./root.mjs", import.meta.url).href;

/** The tool-guidance feature's default size below which a model is small (its `compactBelowParamsB`). */
const SMALL_BELOW_B = 9;

const ROOTS_FROM = {
  deepseek: "skill-filesystem roots: project .dsh/skills, .agents/skills, ~/.dsh/skills, ~/.agents/skills",
  kilo: "~/.claude/skills, ~/.agents/skills, then the project's .claude/skills and .agents/skills",
  unsloth: "~/.agents/skills, ~/.claude/skills",
};

export default {
  id: "skills",
  title: "Skills and commands",
  summary: "Skills agents load when a task fits one, the catalog that lists them, and the slash commands a user types.",
  options: [
    {
      id: "skillsEnabled",
      kind: "toggle",
      perAgent: true,
      label: "Skills",
      help: "Agents may load skills: the system prompt lists them, the skill tool loads them, and @mentions and /commands reach them. Off, an agent sees no skill.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: true },
      from: { deepseek: "skill-filesystem and tool-skill", kilo: "skills", unsloth: "enabled Agent Skills" },
    },
    {
      id: "skillRoots",
      kind: "list",
      maxItems: 16,
      maxLength: 512,
      label: "Skill folders",
      help: "The folders skills are read from, in order. ~ is your home folder, <home> the engine's home, and a relative path is inside the environment folder. The engine reads them; agents read a skill only through the skill tool.",
      presets: {
        littlewhale: ["<home>/skills", "~/.agents/skills", ".agents/skills"],
        deepseek: [".dsh/skills", ".agents/skills", "~/.dsh/skills", "~/.agents/skills"],
        kilo: ["~/.claude/skills", "~/.agents/skills", ".claude/skills", ".agents/skills"],
        unsloth: ["~/.agents/skills", "~/.claude/skills"],
      },
      from: ROOTS_FROM,
    },
    {
      id: "skillDuplicateRule",
      kind: "select",
      advanced: true,
      label: "Two skills of one name",
      help: "Which of two skills with the same name is used. First wins keeps your own folders (listed first) from being overridden by a project's.",
      choices: [
        { id: "first-wins", label: "The first folder's", help: "The skill in the earlier folder of the list is used; the other is reported hidden." },
        { id: "last-wins", label: "The last folder's", help: "The skill in the later folder replaces the earlier one." },
      ],
      presets: { littlewhale: "first-wins", deepseek: "first-wins", kilo: "last-wins", unsloth: "first-wins" },
      from: { deepseek: "registry rank: project before user", kilo: "later discovery wins", unsloth: "first root wins" },
    },
    {
      id: "skillCatalogBytes",
      kind: "number",
      min: 0,
      max: 65536,
      unlimited: true,
      perAgent: true,
      label: "Catalog size (bytes)",
      help: "The most bytes of skill lines the system prompt lists; a last line says how many more there are. 0 is automatic: 1536 bytes for a model under 9 billion parameters by its id, 4096 for others.",
      presets: { littlewhale: 0, deepseek: null, kilo: null, unsloth: 0 },
      from: { deepseek: "no limit (descriptions cut at 500 characters)", kilo: "no limit", unsloth: "1536 bytes below 9B, else 4096" },
    },
    {
      id: "skillCatalogPlacement",
      kind: "select",
      advanced: true,
      label: "Catalog place",
      help: "Where the system prompt lists skills: in a section of its own, or with the tool guidance.",
      choices: [
        { id: "system-prompt", label: "Its own section", help: "The skills section, where the section order puts it." },
        { id: "tool-guidance", label: "With the tool guidance", help: "Right after the guidance on using tools, as Unsloth Studio adds it." },
      ],
      presets: { littlewhale: "system-prompt", deepseek: "system-prompt", kilo: "system-prompt", unsloth: "tool-guidance" },
      from: { deepseek: "session skill catalog", kilo: "system prompt <available_skills>", unsloth: "appended to the tool nudge" },
    },
    {
      id: "skillLoadPageChars",
      kind: "number",
      min: 1000,
      max: 100000,
      unlimited: true,
      label: "Skill page size (characters)",
      help: "The most characters the skill tool returns at once; the rest is read with a next call that the result names. A whole skill can overflow a small model's window.",
      presets: { littlewhale: 8000, deepseek: null, kilo: null, unsloth: 8000 },
      from: { deepseek: "whole skill", kilo: "whole skill", unsloth: "read_skill pages of 8000 characters" },
    },
    {
      id: "skillMentions",
      kind: "toggle",
      perAgent: true,
      label: "Load skills named with @",
      help: "A user's message that names a skill as @skill-name loads its instructions before the model answers.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none (/name instead)", kilo: "none", unsloth: "@skill mentions" },
    },
    {
      id: "skillMentionBudgetBytes",
      kind: "number",
      min: 0,
      max: 262144,
      perAgent: true,
      advanced: true,
      when: { option: "skillMentions", is: [true] },
      label: "Mentioned skills limit (bytes)",
      help: "The most bytes of skills @mentions load into one conversation, and never more than twice the model's context window in tokens.",
      presets: { littlewhale: 16000, deepseek: 32000, kilo: 32000, unsloth: 32000 },
      from: { unsloth: "min(32000, 2 × context length)" },
    },
    {
      id: "skillCreate",
      kind: "toggle",
      perAgent: true,
      label: "Agents may create skills",
      help: "An agent given the create_skill tool may write a new skill into the first skill folder. It never overwrites one.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "create_skill, with the skill-creator skill" },
    },
    {
      id: "remoteSkillSources",
      kind: "list",
      maxItems: 16,
      maxLength: 2048,
      advanced: true,
      label: "Skill addresses",
      help: "Addresses that serve an index.json of skills. The engine downloads them once into its home, and they are read after the skill folders.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "upstream-skills (off unless configured)", kilo: "skills.urls" },
    },
    {
      id: "templateCommands",
      kind: "toggle",
      label: "Command files",
      help: "A message starting with /name runs the Markdown file name.md of a command folder: its text, with the arguments put in, is what the model reads.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "command/*.md templates" },
    },
    {
      id: "commandDirs",
      kind: "list",
      maxItems: 16,
      maxLength: 512,
      when: { option: "templateCommands", is: [true] },
      label: "Command folders",
      help: "The folders command files are read from, in order; the first file of a name is used. ~ is your home folder, <home> the engine's home, a relative path is inside the environment folder.",
      presets: { littlewhale: ["<home>/commands"], deepseek: [], kilo: [".kilo/command", ".kilocode/command", "~/.config/kilo/command"], unsloth: [] },
      from: { kilo: ".kilo/command, .kilocode/command, ~/.config/kilo/command" },
    },
    {
      id: "commandShell",
      kind: "toggle",
      advanced: true,
      when: { option: "templateCommands", is: [true] },
      label: "Shell output in command files",
      help: "A command file's !`command` is replaced by that command's output, run in the environment folder, when the file is outside the environment. Off, it stays as written. It runs without asking, as Kilo Code runs it.",
      presets: { littlewhale: false, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "!`cmd` in templates" },
    },
    {
      id: "skillsAsCommands",
      kind: "toggle",
      label: "Skills as commands",
      help: "A message starting with /name, where name is a skill, loads that skill's instructions into the turn.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "/name user invocation", kilo: "skills as commands" },
    },
  ],
  behaviors: [
    { id: "first-wins-shadowed", text: "With two folders holding a skill of one name, first-wins loads the first folder's, the catalog lists it once, and the client is told the other is hidden.", on: "scripted" },
    { id: "catalog-overflow", text: "A catalog over its byte budget lists the skills that fit and ends with a line saying how many more are enabled.", on: "scripted" },
    { id: "catalog-undescribed", text: "A skill without a description is not listed, and the skill tool still loads it.", on: "scripted" },
    { id: "resource-not-found", text: "Asking the skill tool for a file the skill's folder does not hold returns the list of the files it holds.", on: "scripted" },
    { id: "page-continuation", text: "Loading a 20 000-character skill in pages of 8 000 returns 8 000 characters and a sentence naming the next offset.", on: "scripted" },
    { id: "mention-loads", text: "A user message mentioning @name adds that skill's whole SKILL.md in the loaded-skill block before the model is called.", on: "scripted" },
    { id: "mention-unknown", text: "@john, which names no skill, changes nothing.", on: "scripted" },
    { id: "mention-in-code", text: "A mention inside a code block, a code span, or quotation marks is ignored.", on: "scripted" },
    { id: "mention-once", text: "A skill a mention loaded stays in later requests, and a later mention of it does not load it again.", on: "scripted" },
    { id: "mention-over-budget", text: "A skill larger than what is left of the mention budget is not loaded, and the model reads the oversize sentence.", on: "scripted" },
    { id: "mention-approval", text: "Under the ask permission mode, a mention asks the user first, and a refusal adds the not-loaded sentence.", on: "scripted" },
    { id: "allowed-tools-informational", text: "A skill whose front matter says allowed-tools: bash gives no bash to an agent without it.", on: "scripted" },
    { id: "create-listed", text: "create_skill writes <first folder>/<name>/SKILL.md, and the next request's catalog lists the new skill.", on: "scripted" },
    { id: "create-no-overwrite", text: "create_skill refuses a name that exists and leaves the existing skill as it was.", on: "scripted" },
    { id: "edit-refreshes", text: "A skill edited on disk shows in the next request's catalog without a restart.", on: "scripted" },
    { id: "scripts-copied", text: "Loading a skill whose folder is outside the environment copies its files into .littlewhale/skills/<name>, and the skill's base directory names the copy.", on: "scripted" },
    { id: "compact-command", text: "/compact compacts the conversation and puts no user message in its history.", on: "scripted" },
    { id: "control-commands", text: "/permission <mode> changes the session's permission mode and puts no user message in its history.", on: "scripted" },
    { id: "template-arguments", text: "/review a b, with a command file holding $ARGUMENTS, sends the file's text with a b in its place.", on: "scripted" },
    { id: "template-positional", text: "With $1 and $2 and the arguments x y z, $2 is y z.", on: "scripted" },
    { id: "template-append", text: "A command file without placeholders gets the arguments after a blank line.", on: "scripted" },
    { id: "template-subtask", text: "A command file with subtask: true runs in a subagent, and the lead reads its answer.", on: "scripted" },
    { id: "unknown-command-prompt", text: "A message starting with an unknown /name reaches the model as the user wrote it.", on: "scripted" },
    { id: "skill-command", text: "/name, naming a skill, adds that skill's instructions to the turn.", on: "scripted" },
    { id: "live-skill", text: "A live small model asked for a task a listed skill describes loads the skill before it answers.", on: "live" },
  ],
  /**
   * The preset row of each agent and, when remote sources are given or a client should hear of hidden skills, the
   * root row.
   * @param {{ definition: object, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any>, paths: { environment: string, swarmMemory: string } }} input
   */
  compile({ definition, options, optionsFor, paths }) {
    const home = homeOf(paths);
    const run = { ...skillsOptionsOf(definition, { id: null }), ...options };
    const roots = rootsOf(run, paths);
    const places = { environment: paths.environment, home };
    const smallBelowB = definition?.options?.["tool-guidance"]?.compactBelowParamsB ?? SMALL_BELOW_B;
    return {
      root: [{
        id: "littlewhale-skills-root",
        name: ROOT_PLUGIN,
        config: {
          roots,
          rule: DUPLICATE_RULES.includes(run.skillDuplicateRule) ? run.skillDuplicateRule : "first-wins",
          sources: (run.remoteSkillSources ?? []).map((url) => ({ url, cache: cacheFolderOf(home, url) })),
          commands: { templates: run.templateCommands === true, dirs: (run.commandDirs ?? []).map((dir) => resolveRoot(dir, places)), skills: run.skillsAsCommands === true },
        },
      }],
      preset(agent) {
        const own = { ...skillsOptionsOf(definition, agent), ...optionsFor(agent) };
        const tools = agent.tools ?? [];
        const load = loadConfigOf(definition, agent, paths);
        return [{
          id: "littlewhale-skills",
          name: PLUGIN,
          config: {
            style: promptStyleOf(definition, agent),
            enabled: own.skillsEnabled !== false,
            roots,
            rule: load.rule,
            environment: paths.environment,
            agentId: agent.id,
            catalog: {
              listed: tools.includes("skill"),
              bytes: own.skillCatalogBytes ?? null,
              placement: own.skillCatalogPlacement === "tool-guidance" ? "tool-guidance" : "system-prompt",
              smallBelowB,
              create: tools.includes("create_skill") && own.skillCreate === true,
            },
            scripts: tools.some((tool) => SCRIPT_TOOLS.includes(tool)),
            mentions: { on: own.skillMentions === true && tools.includes("skill"), cap: own.skillMentionBudgetBytes ?? 0 },
            commands: {
              templates: own.templateCommands === true,
              dirs: (own.commandDirs ?? []).map((dir) => resolveRoot(dir, places)),
              shell: own.commandShell === true,
              skills: own.skillsAsCommands === true,
            },
          },
        }];
      },
    };
  },
};
