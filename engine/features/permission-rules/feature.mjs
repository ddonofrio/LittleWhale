// The permission-rules feature: the rule table that decides, for every tool call of every agent, whether it runs,
// asks, is refused, or is left to the risk classifier. A rule names a permission (a tool, or a name several tools
// share), a pattern of what the call names, and an action; the mode's base table comes first, then the agent's rules,
// then the ignore files' rules, and the last match wins. Sensitive paths always ask; protected paths are never saved
// by an "always" answer. The rule is rule.mjs; plugin.mjs applies it.
import { declaredTools } from "../environment/feature.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { ACTIONS, aliasRuleProblems } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Kilo Code's read-only shell commands, allowed under its `bash: ask` default (packages/opencode/src/agent/agent.ts). */
const KILO_READ_ONLY_COMMANDS = [
  "cat", "head", "tail", "less", "ls", "tree", "pwd", "echo", "wc", "which", "type", "file", "diff", "du", "df", "date", "uname", "whoami", "printenv", "man",
  "grep", "rg", "ag", "sort", "uniq", "cut", "tr", "jq", "touch", "mkdir", "cp", "mv", "tsc", "tsgo", "tar", "unzip", "gzip", "gunzip",
];

/** Kilo Code's default rules, as far as the tool library has their tools: everything allowed, the shell asks except for read-only commands. */
const KILO_RULES = [
  { permission: "*", pattern: "*", action: "allow" },
  { permission: "bash", pattern: "*", action: "ask" },
  ...KILO_READ_ONLY_COMMANDS.map((command) => ({ permission: "bash", pattern: `${command} *`, action: "allow" })),
];

/** Unsloth Studio's credential paths (`_SENSITIVE_PATH_RE`) as globs. */
const UNSLOTH_SENSITIVE = [
  ".ssh/*", ".aws/*", ".azure/*", ".gnupg/*", ".docker/*", ".kube/*", ".config/gcloud/*", ".config/gh/*", ".netrc", ".npmrc", ".pypirc", ".git-credentials",
  ".env", ".env.*", ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", "*.pem", "*.key", "credentials",
];

export default {
  id: "permission-rules",
  title: "Permission rules",
  summary: "Rules that let a tool call run, ask about it, or refuse it, by what it names; sensitive and protected paths.",
  options: [
    {
      id: "permissionRules",
      kind: "rules",
      perAgent: true,
      maxItems: 256,
      label: "Rules",
      help: "Read in order after the mode's own table; the last rule that matches a call decides, and a call no rule matches asks. A pattern matches what the call names: a path relative to the folder, an address, or a shell command's whole text; * is any text, ? one character, and a trailing \" *\" is optional (\"git status *\" matches \"git status\"). A permission whose last rule denies * hides its tools from the model.",
      fields: [
        { id: "permission", kind: "text", maxLength: 128, label: "Permission", help: "A tool id, * for every tool, or a name several share: edit (write, edit, apply_patch), bash (bash, pwsh), external_directory. A tool alias is named by the permission of the tool it calls, with a pattern of what that call names." },
        { id: "pattern", kind: "text", maxLength: 512, label: "Pattern", help: "What the call names: a path, an address, or a command; * for anything." },
        { id: "action", kind: "select", label: "Action", choices: ACTIONS.map((id) => ({ id, label: id === "classify" ? "Let the classifier decide" : id[0].toUpperCase() + id.slice(1) })), help: "allow runs, ask asks the user, deny refuses, classify asks only about a high-risk call." },
      ],
      presets: { littlewhale: [], deepseek: [{ permission: "*", pattern: "*", action: "allow" }], kilo: KILO_RULES, unsloth: [] },
      from: { deepseek: "workspace-write: every call allowed in the workspace", kilo: "permission config and its defaults", unsloth: "the always-safe tools, as the auto mode allows them" },
    },
    {
      id: "sensitivePaths",
      kind: "list",
      maxItems: 128,
      maxLength: 256,
      label: "Sensitive paths",
      help: "Globs of paths a call always asks about, whatever the rules allow: a glob without / matches a file's name, one with / a path's tail; ! excludes what an earlier glob named.",
      presets: {
        littlewhale: [".env", ".env.*", "!.env.example", "*.pem", "*.key", "id_*", ".npmrc", ".pypirc", ".netrc", ".git-credentials"],
        deepseek: [],
        kilo: ["*.env", "*.env.*", "!*.env.example"],
        unsloth: UNSLOTH_SENSITIVE,
      },
      from: { kilo: "read *.env and *.env.* ask, *.env.example allow", unsloth: "_SENSITIVE_PATH_RE always asks" },
    },
    {
      id: "protectedPaths",
      kind: "list",
      maxItems: 128,
      maxLength: 256,
      advanced: true,
      label: "Protected paths",
      help: "Globs of paths where an \"always\" answer saves nothing: the next call asks again.",
      presets: {
        littlewhale: [".littlewhale/*", "AGENTS.md", "CLAUDE.md", ".agents/*"],
        deepseek: [],
        kilo: [".kilo/*", ".kilocode/*", "kilo.json", "kilo.jsonc", "opencode.json", "opencode.jsonc", "AGENTS.md"],
        unsloth: [],
      },
      from: { kilo: "config-protected paths: always acts as once" },
    },
    {
      id: "ignoreFiles",
      kind: "list",
      maxItems: 8,
      maxLength: 128,
      label: "Ignore files",
      help: "Names of files at the top of the environment folder whose lines (as in .gitignore) name paths no tool may use; a ! line allows a path again. Read when the node opens.",
      presets: { littlewhale: [".littlewhaleignore"], deepseek: [], kilo: [".kilocodeignore"], unsloth: [] },
      from: { kilo: ".kilocodeignore, migrated to read and edit deny rules" },
    },
  ],
  behaviors: [
    { id: "last-match-wins", text: "With rules bash * allow then bash rm * deny, rm a is refused with the text naming the rule and ls runs; with the two reversed, rm a runs.", on: "scripted" },
    { id: "optional-tail", text: "A rule git status * allows git status.", on: "scripted" },
    { id: "whole-command", text: "A shell command is matched on its whole text: with only echo * allowed, echo a && rm b is allowed as one command (splitting it is the shell-command-policy feature's).", on: "scripted" },
    { id: "deny-hides", text: "When edit's last rule denies *, edit, write, and apply_patch are not offered to the model.", on: "scripted" },
    { id: "sensitive-asks", text: "Under a broad read * allow, reading .env asks and reading .env.example runs.", on: "scripted" },
    { id: "protected-not-saved", text: "Answering always about a protected path (AGENTS.md) saves nothing, and the next identical call asks again.", on: "scripted" },
    { id: "ignore-file", text: "A .littlewhaleignore holding secrets/ and !secrets/ok.txt refuses reading secrets/a and allows secrets/ok.txt.", on: "scripted" },
    { id: "deny-continues", text: "A call a rule denies is answered with Kilo Code's denial text, and the turn goes on.", on: "scripted" },
    { id: "no-match-asks", text: "A call no rule matches asks.", on: "scripted" },
    { id: "alias-named-refused", text: "A rule whose permission names a tool alias by its own name, and not the permission of the tool it calls, is refused when the node opens with a sentence naming the permission to write instead.", on: "scripted" },
    { id: "classify-asks-risky", text: "A call a classify rule decides asks when the risk classifier judges it high-risk, and runs otherwise; without the classifier it asks.", on: "scripted" },
  ],
  /**
   * The root row of the plugin: each agent's rules and its tools' declarations (its feature-registered tools'
   * included), by preset, the declarations of every agent's library tools for an agent the node did not define, and
   * the node's paths options. A rule that names a tool alias by its own name is refused (aliasRuleProblems).
   * @param {{ definition: { agents: { id: string, tools: string[] }[] }, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any>, paths: { environment: string }, families?: object[], declarations: (agent: object) => Record<string, object> }} input
   */
  compile({ definition, options, optionsFor, paths, families = [], declarations }) {
    const problems = definition.agents.flatMap((agent) => aliasRuleProblems(optionsFor(agent).permissionRules, declarations(agent), agent.name ?? agent.id));
    if (problems.length) throw new Error(problems.join("\n"));
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), { agentId: agent.id, rules: optionsFor(agent).permissionRules.map((rule) => ({ ...rule, source: "agent" })), tools: declarations(agent) }]));
    return {
      root: [
        {
          id: "littlewhale-permission-rules",
          name: PLUGIN,
          config: {
            folder: paths.environment,
            agents,
            rules: options.permissionRules.map((rule) => ({ ...rule, source: "agent" })),
            tools: declaredTools(definition, families),
            sensitivePaths: [...options.sensitivePaths],
            protectedPaths: [...options.protectedPaths],
            ignoreFiles: [...options.ignoreFiles],
          },
        },
      ],
    };
  },
};
