// The skills feature's options read for one agent, as the feature's plugins and the skills tool family both need
// them: the roots resolved to folders (remote sources' cache folders last), the duplicate rule, the page size, and
// the agent's own switches. Pure: it reads no file. The engine's home is the folder that holds the swarm memories
// (`paths.swarmMemory` is `<home>/swarm-memory`), since compile is not given the home itself.
import { dirname } from "node:path";
import { DUPLICATE_RULES, resolveRoot } from "./discovery.mjs";
import { cacheFolderOf } from "./remote.mjs";

/** The tools that run a skill's scripts; an agent without one is told a skill's scripts cannot run. */
export const SCRIPT_TOOLS = ["bash", "pwsh", "python", "terminal_open", "terminal_send", "run_code"];

/** The values each option takes when the definition gives none (the `littlewhale` preset's). */
const DEFAULTS = {
  skillsEnabled: true,
  skillRoots: ["<home>/skills", "~/.agents/skills", ".agents/skills"],
  skillDuplicateRule: "first-wins",
  skillCatalogBytes: 0,
  skillCatalogPlacement: "system-prompt",
  skillLoadPageChars: 8000,
  skillMentions: true,
  skillMentionBudgetBytes: 16000,
  skillCreate: false,
  remoteSkillSources: [],
  templateCommands: true,
  commandDirs: ["<home>/commands"],
  commandShell: false,
  skillsAsCommands: true,
};

/**
 * The skills options of one agent: the harness's, then the agent's own.
 * @param {{ options?: Record<string, any>, agentOptions?: Record<string, Record<string, any>> }} definition
 * @param {{ id: string }} agent
 * @returns {typeof DEFAULTS}
 */
export function skillsOptionsOf(definition, agent) {
  return { ...DEFAULTS, ...definition?.options?.skills, ...definition?.agentOptions?.[agent?.id]?.skills };
}

/**
 * The engine's home, from the node's paths.
 * @param {{ swarmMemory: string }} paths
 * @returns {string}
 */
export function homeOf(paths) {
  return dirname(paths.swarmMemory);
}

/**
 * The folders skills are read from, in order: the roots as the option writes them, then each remote source's
 * cache folder.
 * @param {{ skillRoots: string[], remoteSkillSources: string[] }} options
 * @param {{ environment: string, swarmMemory: string }} paths
 * @returns {string[]}
 */
export function rootsOf(options, paths) {
  const home = homeOf(paths);
  const places = { environment: paths.environment, home };
  return [...(options.skillRoots ?? []).map((root) => resolveRoot(root, places)), ...(options.remoteSkillSources ?? []).map((url) => cacheFolderOf(home, url))];
}

/**
 * What the skills tool family and the feature's plugins are configured with for one agent.
 * @param {object} definition
 * @param {{ id: string, tools: string[] }} agent
 * @param {{ environment: string, swarmMemory: string }} paths
 * @returns {{ roots: string[], rule: string, pageChars: number | null, environment: string, enabled: boolean, create: boolean }}
 */
export function loadConfigOf(definition, agent, paths) {
  const own = skillsOptionsOf(definition, agent);
  return {
    roots: rootsOf(own, paths),
    rule: DUPLICATE_RULES.includes(own.skillDuplicateRule) ? own.skillDuplicateRule : "first-wins",
    pageChars: own.skillLoadPageChars ?? null,
    environment: paths.environment,
    enabled: own.skillsEnabled !== false,
    create: own.skillCreate === true,
  };
}
