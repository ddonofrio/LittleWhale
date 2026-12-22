// The process-environment feature: what the processes an agent's tools start get: their environment variables
// (credential-shaped ones never) and their resource limits. The os-sandbox feature's launcher applies it to every
// launch; without that feature, commands run with DeepSeek Harness's own environment and no limits, and a note says
// so. The rule is rule.mjs; plugin.mjs provides it to the launcher.
import { declaredTools } from "../environment/feature.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Told to the user when the feature is mounted without the launcher that applies it. */
export const NO_LAUNCHER_NOTE = "process-environment shapes the processes the os-sandbox feature launches; without os-sandbox, commands run with DeepSeek Harness's own environment and no resource limits.";

/** The limit options: id, label, unit, range, Unsloth Studio's value. */
const LIMITS = [
  { id: "memoryLimitGb", label: "Memory limit (GiB)", min: 1, max: 4096, unsloth: 8, help: "The most memory a process may map, in GiB. Enforced on Linux only (RLIMIT_AS); macOS has no working limit. Unsloth Studio uses the larger of 8 GiB and half the machine's memory." },
  { id: "fileSizeLimitMb", label: "Largest file (MB)", min: 1, max: 1048576, unsloth: 4096, help: "The largest file a process may write, in MB; a process that writes past it is stopped." },
  { id: "maxProcesses", label: "Processes", min: 16, max: 100000, unsloth: 10000, help: "The most processes the user may run at once while a command runs (counted for the whole user, as the system counts them); lowered to the system's own limit." },
  { id: "cpuSeconds", label: "CPU time (seconds)", min: 1, max: 86400, unsloth: 600, help: "The most CPU time a process may use; a process past it is stopped with SIGXCPU and the result says so." },
  { id: "openFiles", label: "Open files", min: 64, max: 1048576, unsloth: 16384, help: "The most files a process may hold open at once." },
];

export default {
  id: "process-environment",
  title: "Process environment",
  summary: "The environment variables and resource limits of the processes an agent's tools start.",
  options: [
    {
      id: "childEnvironment",
      kind: "select",
      perAgent: true,
      label: "Environment variables",
      help: "What a command's environment starts from. Credential-shaped variables (names with TOKEN, KEY, SECRET, PASSWORD…, values with a password) never pass, under either choice.",
      choices: [
        { id: "scrubbed-parent", label: "The engine's, scrubbed", help: "The engine's own variables, less credentials; HOME stays the user's home." },
        { id: "allowlist", label: "A short list, with a home of its own", help: "Only PATH, the locale, a few terminal settings, HOME, and TMPDIR. HOME is .littlewhale/home in the environment, beside TMPDIR's .littlewhale/tmp, so the files programs keep in a home folder (npm's cache, macOS's Library, git's .gitconfig) stay out of the project." },
      ],
      presets: { littlewhale: "allowlist", deepseek: "scrubbed-parent", kilo: "scrubbed-parent", unsloth: "allowlist" },
      from: { deepseek: "scrubbedParentEnv", kilo: "process env scrub", unsloth: "_build_safe_env" },
    },
    {
      id: "ownInstalls",
      kind: "toggle",
      perAgent: true,
      label: "Global installs in that home",
      help: "npm install -g, pip install, and gem install put what they install in the home folder of the run, and commands find it there. Off: they write beside the tool itself, which the OS sandbox refuses.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      when: { option: "childEnvironment", is: ["allowlist"] },
    },
    {
      id: "extraEnv",
      kind: "list",
      perAgent: true,
      maxItems: 64,
      maxLength: 1024,
      label: "Extra variables",
      help: "NAME=value entries every command of the agent gets. A credential-shaped entry is left out: give secrets to a tool another way.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { kilo: "shell.env plugin hook" },
    },
    ...LIMITS.map(({ id, label, min, max, unsloth, help }) => ({
      id,
      kind: "number",
      min,
      max,
      unlimited: true,
      advanced: true,
      label,
      help,
      presets: { littlewhale: unsloth, deepseek: null, kilo: null, unsloth },
      from: { unsloth: "resource limits of tool processes" },
    })),
  ],
  behaviors: [
    { id: "no-credentials", text: "With GITHUB_TOKEN and DATABASE_URL=postgres://u:p@h/db in the engine's environment, printenv in a shell call shows neither, under either choice and with the sandbox off.", on: "scripted" },
    { id: "allowlist-home", text: "Under allowlist, HOME is the environment's .littlewhale/home (made with mode 0700) and TMPDIR its .littlewhale/tmp: a file a program writes to ~ lands there, the environment's root gets nothing but .littlewhale, and git works there under OS isolation.", on: "scripted" },
    { id: "dotenv-ignored", text: "A .env file in the environment that sets HTTPS_PROXY changes neither the engine's proxy nor a command's.", on: "scripted" },
    { id: "file-size-limit", text: "With fileSizeLimitMb 1, writing 2 MB to a file fails with File size limit exceeded.", on: "scripted" },
    { id: "cpu-limit", text: "With cpuSeconds 1, a busy loop is stopped with SIGXCPU and the result says so.", on: "scripted" },
    { id: "own-installs", text: "With ownInstalls, npm install -g of a package succeeds under OS isolation, puts it in .littlewhale/home, and its program runs by name.", on: "scripted" },
    { id: "extra-env", text: "An extraEnv entry FOO=bar is visible to commands.", on: "scripted" },
    { id: "node-variables", text: "The variables a node is opened with reach its commands, so a commit in a git checkout has the author and the committer they name, and an extraEnv entry of the same name replaces one.", on: "scripted" },
  ],
  /**
   * The plugin's root row, or a note when the launcher that applies it is not mounted.
   * @param {{ definition: object, optionsFor: (agent: object) => Record<string, any>, paths: { environment: string }, variables?: Record<string, string>, families?: object[] }} input
   */
  compile({ definition, options, optionsFor, paths, variables = {}, families = [] }) {
    const notes = definition.options?.["os-sandbox"] ? [] : [NO_LAUNCHER_NOTE];
    const limits = Object.fromEntries(LIMITS.map(({ id }) => [id, options[id]]));
    const agents = Object.fromEntries(definition.agents.map((agent) => {
      const own = optionsFor(agent);
      return [presetIdOf(agent.id), { childEnvironment: own.childEnvironment, extraEnv: [...own.extraEnv], ownInstalls: own.ownInstalls, limits }];
    }));
    return {
      root: [{ id: "littlewhale-process-environment", name: PLUGIN, config: { environment: paths.environment, variables, agents, fallback: presetIdOf(definition.agents[0].id), tools: declaredTools(definition, families) } }],
      notes,
    };
  },
};
