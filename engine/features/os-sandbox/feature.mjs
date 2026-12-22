// The os-sandbox feature: the OS sandbox the commands of an agent's tools run under, and its levels. Its plugin is
// the engine's launcher: it replaces DeepSeek Harness's `dsh-sandbox-local` as the `sandbox` service, so it wraps
// every command the shell executor runs, applying the process-environment and network-egress features' parts of
// the launch as well. The rules are rule.mjs, the profiles profile.mjs, the scan scan.mjs; plugin.mjs applies them,
// and gateway.mjs takes the escalation parameters out of the tool schemas of an agent whose escalation is off.
import { declaredTools } from "../environment/feature.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { homeOf } from "../skills/config.mjs";
import { escalationTransform } from "./gateway.mjs";
import { ESCALATIONS, LEVELS, READ_SCOPES } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Labels of the choices. */
const LEVEL_TEXT = {
  off: ["Off", "Commands run as plain processes: nothing confines what they read or write. Risky: only for a folder and a model you trust."],
  software: ["Software only", "No OS isolation: the shell command policy and the process environment are the only safeguards."],
  "os-preferred": ["OS, when available", "OS isolation when the host has a backend; otherwise software safeguards, with a note to the model and a record of the fallback."],
  "os-required": ["OS, required", "OS isolation, or the command does not run."],
};

export default {
  id: "os-sandbox",
  title: "OS sandbox",
  summary: "The OS sandbox shell commands run under: what they may read and write, the .git folder, and whether a command may ask for more.",
  options: [
    {
      id: "sandbox",
      kind: "select",
      perAgent: true,
      label: "Sandbox level",
      help: "How shell commands are confined. On macOS the sandbox is Seatbelt (sandbox-exec); on Linux, bubblewrap; Windows has none here. Commands may write only inside the environment folder.",
      choices: LEVELS.map((id) => ({ id, label: LEVEL_TEXT[id][0], help: LEVEL_TEXT[id][1] })),
      presets: { littlewhale: "os-required", deepseek: "os-required", kilo: "off", unsloth: "os-preferred" },
      from: { deepseek: "sandbox-local: fails closed with SANDBOX_UNAVAILABLE", kilo: "sandbox, off by default", unsloth: "tool execution mode: auto (os-preferred), required" },
    },
    {
      id: "sandboxReadScope",
      kind: "select",
      perAgent: true,
      label: "What commands may read",
      help: "Under OS isolation: everything, or only the environment folder, the system's own folders, and the tools on your PATH wherever they are installed (not the rest of the homes, other volumes, or other temporary folders).",
      choices: [
        { id: "all", label: "Everything", help: "Commands may read any file the user can." },
        { id: "environment-and-system", label: "Environment and system", help: "Commands read the environment folder, the system folders, and the programs on your PATH with the installations they belong to. Your own files stay closed." },
      ],
      presets: { littlewhale: "environment-and-system", deepseek: "all", kilo: "all", unsloth: "environment-and-system" },
      from: { deepseek: "workspace-write: reads anywhere", kilo: "sandbox: reads anywhere", unsloth: "Seatbelt and bubblewrap: system roots and the workdir" },
      when: { option: "sandbox", is: ["os-preferred", "os-required"] },
    },
    {
      id: "sandboxReadFolders",
      kind: "list",
      maxItems: 64,
      maxLength: 1024,
      label: "More folders commands may read",
      help: "Folders outside the environment that commands may read with everything in them, one per line: absolute, or from ~ (your home). For a tool that keeps files away from its program, such as ~/.rustup or ~/.pyenv. Do not list a folder that holds keys or passwords.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { unsloth: "per-launch approved read paths" },
      when: { option: "sandboxReadScope", is: ["environment-and-system"] },
    },
    {
      id: "gitReadOnly",
      kind: "toggle",
      perAgent: true,
      label: ".git read-only",
      help: "Under OS isolation, commands may not change the environment's .git folder, so a commit, a checkout, or a reset fails; with escalation set to ask, such a command asks first.",
      presets: { littlewhale: false, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "sandbox: .git denied" },
      when: { option: "sandbox", is: ["os-preferred", "os-required"] },
    },
    {
      id: "gitWorktreeCommits",
      kind: "toggle",
      perAgent: true,
      label: "Commits from a git worktree",
      help: "Under OS isolation on macOS, when the environment folder is a linked git worktree, commands may also write what a commit from it needs in the main repository's git folder: the worktree's own index, new objects, and the branch it has checked out. Hooks, the configuration, the worktree's HEAD, and every other branch stay closed, so the worktree cannot switch branches. .git read-only, when on, wins. On Linux (bubblewrap) nothing is granted, and you are told so.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      when: { option: "sandbox", is: ["os-preferred", "os-required"] },
    },
    {
      id: "ownShell",
      kind: "toggle",
      perAgent: true,
      label: "Shell tools of the run's own",
      help: "Under OS isolation on macOS, ps, top, pgrep, pkill, killall, and kill work, and show and stop the run's own processes; no command can stop another process, or open a file, a page, or an application on your screen; and mktemp makes its files in the run's temporary folder. Off: ps and top do not run, mktemp without a path fails, and a command can stop any process of yours.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      when: { option: "sandbox", is: ["os-preferred", "os-required"] },
    },
    {
      id: "outsideHardLinks",
      kind: "select",
      perAgent: true,
      label: "Files linked from outside",
      help: "What shell calls do when the environment holds files hard-linked from outside it, as pnpm links node_modules from its store: a write to one changes the file everywhere it is linked. Sockets, pipes, and devices in the folder always refuse shell calls.",
      choices: [
        { id: "ignore", label: "Ignore", help: "Shell calls run as usual." },
        { id: "notice", label: "Tell the user once", help: "Shell calls run; the user is told once, with how many files and an example." },
        { id: "refuse", label: "Refuse", help: "Shell calls are refused until the links are gone." },
      ],
      presets: { littlewhale: "notice", deepseek: "ignore", kilo: "ignore", unsloth: "refuse" },
      from: { deepseek: "no check", kilo: "no check", unsloth: "workdir scan: a file hard-linked from outside refuses the launch" },
      when: { option: "sandbox", is: ["software", "os-preferred", "os-required"] },
    },
    {
      id: "escalation",
      kind: "select",
      perAgent: true,
      label: "Wider access",
      help: "Whether the model may ask, per call, to run a command outside the sandbox (DeepSeek Harness's sandbox_permissions) or to let a git command change .git (Kilo Code). Off: the parameters are not offered.",
      choices: [
        { id: "off", label: "Never", help: "The model is not offered the parameters, and a call that uses them is refused." },
        { id: "ask", label: "Ask", help: "The user is asked; an approved command runs outside the sandbox." },
      ],
      presets: { littlewhale: "off", deepseek: "ask", kilo: "ask", unsloth: "ask" },
      from: { deepseek: "sandbox_permissions with approval", kilo: "sandbox_escalation for git", unsloth: "per-launch approved grants" },
    },
  ],
  behaviors: [
    { id: "required-unavailable", text: "Under os-required on a host without a backend, a shell call returns SANDBOX_UNAVAILABLE and nothing runs.", on: "scripted" },
    { id: "preferred-fallback", text: "Under os-preferred without a backend, the command runs, its result carries the fallback note, and the launch record says software.", on: "scripted" },
    { id: "read-scope", text: "Under environment-and-system, reading a file outside the environment and the system folders fails, and ls /usr/bin succeeds.", on: "scripted" },
    { id: "user-tools", text: "Under environment-and-system, a command runs a tool installed in the user's home and found through the PATH, with the files its installation holds, while the rest of that home cannot be read, a folder on the PATH that is not a tool's included.", on: "scripted" },
    { id: "writes-inside-only", text: "At any OS level, touch /tmp/x fails, touch x succeeds, and TMPDIR is inside the environment.", on: "scripted" },
    { id: "runtime-folder", text: "Under os-required, XDG_RUNTIME_DIR names a short private folder outside the environment in which a command can create and connect to a Unix socket, while /tmp itself stays unwritable.", on: "scripted" },
    { id: "git-read-only", text: "With gitReadOnly, git commit fails with a permission error; with escalation ask, a git commit asks first and runs when approved.", on: "scripted" },
    { id: "worktree-commits", text: "With gitWorktreeCommits, a command in a linked worktree can add and commit to the branch it has checked out with no error line, while hooks, the configuration, other branches, packed-refs, the main checkout, other worktrees, and the worktree's own HEAD and metadata stay unwritable, so a node cannot hand the next one another branch; off, or in a folder that is not a linked worktree, nothing more is writable.", on: "scripted" },
    { id: "own-processes", text: "With ownShell, on macOS, ps, pgrep, pkill, and kill see and stop the run's processes, one an earlier command left running included, and no other; without it, ps does not run.", on: "scripted" },
    { id: "own-screen", text: "With ownShell, a command that opens a file with the system's open is refused by the operating system.", on: "scripted" },
    { id: "own-mktemp", text: "With ownShell, mktemp makes its file in the run's TMPDIR.", on: "scripted" },
    { id: "escalation-off", text: "With escalation off, the bash tool's schema has no sandbox_permissions or justification, and a call that uses them is refused.", on: "scripted" },
    { id: "refusal-stays", text: "What the sandbox refuses a command is told, with escalation off, as staying refused, in the command's result, in a background job's, and in the notice of the job's end; with escalation ask, the result offers to ask the user.", on: "scripted" },
    { id: "host-channel", text: "An environment holding a Unix socket refuses shell calls with a sentence naming it.", on: "scripted" },
    { id: "outside-hard-links", text: "An environment laid out as pnpm lays out node_modules (files hard-linked from a store outside it) runs shell commands under littlewhale, and the user is told once.", on: "scripted" },
    { id: "scan-incomplete", text: "An environment too large to scan within the budget runs shell commands, the user is told once that it was not fully scanned, and the launch record says so.", on: "scripted" },
    { id: "launch-record", text: "Each shell call is recorded in the agent's log with the level asked for, the one applied, the backend, and its limitations.", on: "scripted" },
  ],
  /**
   * The launcher row, the platform sandbox row turned off, and the escalation transform.
   * @param {{ definition: { agents: { id: string, tools: string[] }[] }, optionsFor: (agent: object) => Record<string, any>, paths: { environment: string, swarmMemory: string }, families?: object[] }} input
   */
  compile({ definition, optionsFor, paths, families = [] }) {
    const agents = Object.fromEntries(
      definition.agents.map((agent) => {
        const own = optionsFor(agent);
        return [presetIdOf(agent.id), { sandbox: own.sandbox, sandboxReadScope: own.sandboxReadScope, sandboxReadFolders: own.sandboxReadFolders, gitReadOnly: own.gitReadOnly, gitWorktreeCommits: own.gitWorktreeCommits, ownShell: own.ownShell, outsideHardLinks: own.outsideHardLinks, escalation: own.escalation }];
      }),
    );
    return {
      patch: [{ id: "sandbox", disabled: true }],
      root: [{ id: "littlewhale-os-sandbox", name: PLUGIN, config: { environment: paths.environment, engineHome: homeOf(paths), agents, fallback: presetIdOf(definition.agents[0].id), tools: declaredTools(definition, families) } }],
      gateway: [escalationTransform],
    };
  },
};
