// The os-sandbox feature's Cordis plugin, at the root of a node: the engine's launcher. It provides DeepSeek
// Harness's `sandbox` service in place of `dsh-sandbox-local`, so every command the shell executor runs is wrapped
// here: in the environment the process-environment feature builds, with its resource limits, under the backend's
// profile for the agent's level, read scope, `.git`, and the network the network-egress feature gives it. At the
// first launch it makes the environment's runtime folder (runtime-folder.mjs), which XDG_RUNTIME_DIR names to every
// launch and the profile lets a confined one write: a short path for sockets, outside the scanned folder. Under the
// `environment-and-system` read scope the profile also opens the tools the launch's PATH leads to and the folders the
// user named (tool-folders.mjs; the tools are looked up at most once a minute). It also
// provides `littlewhaleSandbox` (`isolated(exec)`, `planOf(exec)`, `planOfPreset(preset)`, `signalsConfined(exec)`), which the permission rules and the shell command
// policy read, with `serverPorts()`, the ports the node's own sandboxed commands serve, which the browser reads. Before a shell call (`tools/pre-execute`) it refuses wider access the agent may not ask for, checks
// the environment (scan.mjs, walked at most once a minute: host channels refuse the call; files hard-linked from
// outside are ignored, noted once to the user, or refuse it, as `outsideHardLinks` says; a tree too large to walk
// is noted once and recorded), and asks before a git command changes a read-only `.git`. Under `gitWorktreeCommits`,
// when the environment is a linked git worktree (worktree.mjs, worked out at the node's first launch), the profile
// also lets commands write what a commit from it needs in the main repository's git folder (under bubblewrap it
// grants nothing and tells the user once). Under `ownShell`, on macOS, a launch signals only the run's processes, opens
// nothing on the screen, and finds the run's own `ps`, `kill`, `mktemp`, and the like first on its PATH (own-programs.mjs); after it
// (`tools/post-execute`) it adds the fallback note and records the launch in the agent's log. For an agent whose
// escalation is off, DeepSeek Harness's offer to ask for wider access is taken out of every tool result, and of the
// notice of a background job's end, before either is logged. State is per session.
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { makeOwnFolder } from "../../own-folder.mjs";
import { launchArgv } from "./launch.mjs";
import { bwrapArgs, closedToCommands, SANDBOX_EXEC, seatbeltProfile } from "./profile.mjs";
import { backendOf, ESCALATION_OFF, FALLBACK_NOTE, gitAskText, hardLinkNotice, hardLinkText, hostChannelText, incompleteScanNotice, launchPlan, missingFoldersNotice, mutatesGit, PRIVATE_TMP, roughCommands, SCAN_INCOMPLETE, TOOLS_REUSE_MS, withoutOffer } from "./rule.mjs";
import { createOwnPrograms } from "./own-programs.mjs";
import { ensureRuntimeFolder } from "./runtime-folder.mjs";
import { createServers } from "./servers.mjs";
import { chosenFolders, commandTools, dataPlaces, mergeGrants } from "./tool-folders.mjs";
import { linkedWorktree, WORKTREE_BWRAP_LIMITATION, WORKTREE_BWRAP_NOTICE, worktreeGrant } from "./worktree.mjs";
import { createScanner, scanEnvironment, SCAN_MAX_ENTRIES, SCAN_SECONDS } from "./scan.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-os-sandbox";

/** The tool pipeline's hooks, and the presets, to know whose call it is. */
export const inject = ["tools", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/os-sandbox";

/**
 * Names a backend the runtime must take as missing, for tests of a host without one: `none`. Read from the runtime's
 * environment, which the host passes on from its own.
 */
export const BACKEND_OVERRIDE_ENV = "LITTLEWHALE_SANDBOX_BACKEND";

/** The stderr text each backend writes when a file effect is denied (DeepSeek Harness's denial dialects). */
const DENIALS = { "macos-seatbelt": ["operation not permitted"], bubblewrap: ["read-only file system", "permission denied"] };

/** The stderr text each backend's runner writes when it fails to start (DeepSeek Harness's runner-failure rules). */
const RUNNER_FAILURES = { "macos-seatbelt": [{ fatalSignatures: ["sandbox-exec: "] }], bubblewrap: [{ fatalSignatures: ["bwrap: "] }] };

/**
 * The environment's runtime folder, made in `/tmp`, or, when `/tmp` cannot be written (the engine itself runs under
 * another sandbox), in the folder the engine's own XDG_RUNTIME_DIR names; null when neither works, and launches then
 * get no XDG_RUNTIME_DIR.
 * @param {string} environment  the environment's real path
 * @returns {string | null}
 */
function runtimeFolderOf(environment) {
  const bases = ["/tmp", process.env.XDG_RUNTIME_DIR].filter((base) => typeof base === "string" && isAbsolute(base));
  for (const base of bases) {
    try {
      const { folder, refused } = ensureRuntimeFolder({ environment, base });
      if (refused) process.stderr.write(`littlewhale-os-sandbox: did not use the runtime folder ${refused}; using ${folder} instead\n`);
      return folder;
    } catch (error) {
      process.stderr.write(`littlewhale-os-sandbox: could not make a runtime folder in ${base}: ${error?.message ?? error}\n`);
    }
  }
  return null;
}

/** Whether a program is on the PATH. */
function onPath(program) {
  try {
    execFileSync("/bin/sh", ["-c", `command -v ${program}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * The backend this host offers, or null.
 * @param {string} platform
 * @returns {"macos-seatbelt" | "bubblewrap" | null}
 */
export function hostBackend(platform = process.platform) {
  if (process.env[BACKEND_OVERRIDE_ENV] === "none") return null;
  return backendOf({ platform, has: (program) => (program === "sandbox-exec" ? existsSync(SANDBOX_EXEC) : onPath(program)) });
}

/** A result with a line added to its last text block. */
function withLine(decision, result, line) {
  const content = [...(decision?.content ?? result?.content ?? [])];
  const at = content.findLastIndex((block) => block?.type === "text");
  if (at < 0) content.push({ type: "text", text: line });
  else content[at] = { ...content[at], text: `${content[at].text.replace(/\n*$/, "")}\n${line}` };
  return { ...(decision ?? {}), kind: decision?.kind === "block" ? "block" : "accept", content };
}

/** Content blocks without the offer of wider access, or null when none holds it. */
function blocksWithoutOffer(blocks) {
  let changed = false;
  const out = (blocks ?? []).map((block) => {
    const text = block?.type === "text" ? withoutOffer(block.text) : null;
    if (text === null || text === block.text) return block;
    changed = true;
    return { ...block, text };
  });
  return changed ? out : null;
}

/** What a tool's result becomes without the offer of wider access: the decision itself when it does not hold it. */
function decisionWithoutOffer(decision, result) {
  if (decision?.kind === "block") {
    const feedback = blocksWithoutOffer(decision.feedback);
    return feedback ? { ...decision, feedback } : decision;
  }
  const content = blocksWithoutOffer(decision?.content ?? result?.content);
  if (!content) return decision;
  if (!result?.isError) return { ...decision, kind: "accept", content };
  const { additionalContexts } = decision ?? {};
  return { kind: "block", feedback: content, ...(result.error?.info ? { info: result.error.info } : {}), ...(additionalContexts ? { additionalContexts } : {}) };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, engineHome: string, agents: Record<string, { sandbox: string, sandboxReadScope: string, sandboxReadFolders: string[], gitReadOnly: boolean, gitWorktreeCommits?: boolean, ownShell?: boolean, escalation: string }>,
 *   fallback: string, tools: Record<string, { commands: string[] }> }} config
 */
export async function apply(ctx, config) {
  const [{ appendPluginRecord }, { SandboxUnavailableError }, { freezeMessage }] = await Promise.all([
    importDsh("core/session/lib/index.js"),
    importDsh("sandbox/sandbox/lib/index.js"),
    importDsh("llm/llm/lib/index.js"),
  ]);
  const platform = process.platform;
  const environment = realpathSync(config.environment);
  const tmp = makeOwnFolder(environment, PRIVATE_TMP, { mode: 0o700 });
  const backend = hostBackend(platform);
  const shellTools = new Set(Object.entries(config.tools ?? {}).filter(([, declaration]) => declaration.commands?.length).map(([id]) => id));

  /** Each live session's preset, agent, and the call of it being launched; and git grants an approval gave. */
  const sessions = new Map();
  const gitGrants = new Set();
  const scanner = createScanner({ root: environment });
  // Programs keep their own sockets in TMPDIR; under `ownShell` one of them stops no other command.
  const ownShellScanner = createScanner({ root: environment, scan: (root) => scanEnvironment(root, { skip: tmp }) });
  /** Notices already told to the user, by kind: each once per node. */
  const told = new Set();
  const tell = (kind, text) => {
    if (told.has(kind)) return;
    told.add(kind);
    ctx.get("littlewhale")?.emit("notice", { level: "warn", feature: "os-sandbox", text });
  };
  let lastScan = null;
  /** The environment's runtime folder, made at the first launch; undefined until then. */
  let runtime;
  /**
   * The linked worktree the environment is, or null, worked out at the node's first launch under
   * `gitWorktreeCommits` and kept for the node: its branch is the one checked out before any command of the node ran.
   */
  let worktree;
  /** The loopback ports the node's sandboxed commands serve (servers.mjs). */
  const servers = createServers({ environment });
  /** The run's own `ps`, `kill`, and the like (own-programs.mjs), made at the first launch under `ownShell`; undefined until then. */
  let programs;
  ctx.on("dispose", () => {
    programs?.close();
    servers.close();
  });
  const entryOf = (preset) => config.agents[preset] ?? config.agents[config.fallback];
  const remember = (agent, exec) => {
    if (!agent?.session) return undefined;
    const id = String(agent.session.id);
    const known = sessions.get(id) ?? {};
    const preset = presetOf(ctx, agent) ?? known.preset;
    sessions.set(id, { ...known, preset, agent, ...(exec ? { exec } : {}) });
    return preset;
  };
  ctx.on("agent/request", (payload, next) => {
    remember(payload.agent);
    return next();
  });
  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));
  // An agent whose escalation is off is not offered the escalation parameters (gateway.mjs), on every attempt.
  ctx.on("llm/stream", (options, next) => {
    if (options?.sessionId === undefined) return next();
    const preset = sessions.get(String(options.sessionId))?.preset;
    if (entryOf(preset)?.escalation === "off") ctx.get("littlewhale")?.request(String(options.sessionId), { sandboxEscalation: "off" });
    return next();
  });

  // The notice of a background job's end carries its last line, the offer of wider access included.
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind === "reject" || entryOf(remember(payload.agent))?.escalation !== "off") return decision;
    const messages = decision.messages.map((message) => {
      if (message.source?.kind === "user") return message;
      const content = blocksWithoutOffer(message.content);
      return content ? freezeMessage({ ...message, content }) : message;
    });
    return { ...decision, messages };
  });

  const planOf = (preset) => launchPlan({ level: entryOf(preset).sandbox, backend });

  /** The run's own programs, or null where they cannot be had: the system's then answer as the sandbox lets them. */
  const ownPrograms = () => {
    if (programs !== undefined) return programs;
    try {
      programs = createOwnPrograms({ environment, family: servers.family });
    } catch (error) {
      process.stderr.write(`littlewhale-os-sandbox: could not make the run's own programs: ${error?.message ?? error}\n`);
      programs = null;
    }
    return programs;
  };

  /** The tools each PATH leads to, with when they were looked up. */
  const toolsByPath = new Map();
  /** What a launch may read besides the environment and the system: the tools on its PATH and the agent's own list. */
  const readableOf = (entry, path) => {
    const writable = [environment, ...(runtime ? [runtime] : [])];
    const home = homedir();
    let known = toolsByPath.get(path);
    if (!known || Date.now() - known.at >= TOOLS_REUSE_MS) {
      const tools = commandTools({ path, closed: (real) => closedToCommands(real, backend), writable, places: dataPlaces({ home, engineHome: config.engineHome, env: process.env }), engineHome: config.engineHome });
      if (!tools.complete) process.stderr.write("littlewhale-os-sandbox: the PATH holds too many programs to look at; the last ones may not be readable to commands\n");
      known = { at: Date.now(), tools };
      toolsByPath.set(path, known);
    }
    const chosen = chosenFolders(entry.sandboxReadFolders, { home, writable });
    if (chosen.missing.length) tell("missing-folders", missingFoldersNotice(chosen.missing));
    return mergeGrants(known.tools, chosen);
  };

  ctx.provide("littlewhaleSandbox", {
    /** Whether a call runs under OS isolation. */
    isolated(exec) {
      const preset = exec?.agent ? remember(exec.agent) : config.fallback;
      return planOf(preset).isolated;
    },
    /** The launch plan of an agent's calls. */
    planOf(exec) {
      return planOf(exec?.agent ? remember(exec.agent) : config.fallback);
    },
    /** The launch plan of the calls of an agent that may not be running yet, by its preset id. */
    planOfPreset: planOf,
    /** Whether a call can signal the run's own processes alone: bubblewrap shows a launch no other. */
    signalsConfined(exec) {
      const preset = exec?.agent ? remember(exec.agent) : config.fallback;
      return planOf(preset).isolated && (backend === "bubblewrap" || entryOf(preset).ownShell === true);
    },
    /** The loopback ports the node's sandboxed commands listen on now, as a set. */
    serverPorts: () => servers.ports(),
    environment,
    tmp,
  });

  ctx.provide("sandbox", {
    /**
     * Wrap a command's argv for its launch (DeepSeek Harness's `SandboxProvider.confine`).
     * @param {readonly string[]} argv
     * @param {{ mode: string, sessionId?: string }} policy
     */
    async confine(argv, policy) {
      const known = policy?.sessionId === undefined ? undefined : sessions.get(String(policy.sessionId));
      const preset = known?.preset ?? config.fallback;
      const entry = entryOf(preset);
      const plan = planOf(preset);
      if (plan.effective === "unavailable") {
        throw new SandboxUnavailableError(policy?.mode === "read-only" ? "read-only" : "workspace-write", `no OS sandbox backend on this ${platform} host, and this agent's sandbox level is os-required`);
      }
      if (platform === "win32") return { argv: [...argv], enforcement: "partial", denialSignatures: [], runnerFailureRules: [] };
      const processes = ctx.get("littlewhaleProcessEnvironment");
      const egress = ctx.get("littlewhaleEgress");
      const network = egress ? await egress.launch(preset) : { mode: "allow", env: {} };
      const facts = known?.exec ? (ctx.get("shellEnv")?.collect?.(known.exec) ?? {}) : {};
      if (runtime === undefined) runtime = runtimeFolderOf(environment);
      const shaped = processes?.launch(preset, { facts, network: network.env, runtime })
        ?? { env: { clear: false, set: { TMPDIR: tmp, ...network.env, ...(runtime ? { XDG_RUNTIME_DIR: runtime } : {}) }, unset: runtime ? [] : ["XDG_RUNTIME_DIR"] }, prelude: null };
      let runner = null;
      if (plan.isolated) {
        const grant = known?.exec && gitGrants.has(String(known.exec.callId));
        const gitReadOnly = entry.gitReadOnly && !grant;
        if (entry.gitWorktreeCommits && !gitReadOnly && worktree === undefined) worktree = linkedWorktree(environment);
        const gitWorktree = entry.gitWorktreeCommits && !gitReadOnly && worktree ? worktreeGrant(worktree) : null;
        if (gitWorktree && backend !== "macos-seatbelt") tell("worktree-bwrap", WORKTREE_BWRAP_NOTICE);
        const own = entry.ownShell && backend === "macos-seatbelt" ? ownPrograms() : null;
        const path = shaped.env.set.PATH ?? process.env.PATH ?? "";
        const readable = entry.sandboxReadScope === "environment-and-system" ? readableOf(entry, path) : null;
        // Chrome keeps its socket where macOS says the user's temporary files go, unless this variable says another place.
        if (own) Object.assign(shaped.env.set, { PATH: `${own.bin}:${path}`, BASH_ENV: own.start, ...(runtime ? { MAC_CHROMIUM_TMPDIR: runtime } : {}) });
        const confinement = {
          environment,
          writable: runtime ? [runtime] : [],
          readScope: entry.sandboxReadScope,
          ...(readable ? { readable: own ? { ...readable, folders: [...readable.folders, own.folder] } : readable } : {}),
          gitReadOnly,
          gitWorktree,
          ownShell: entry.ownShell,
          network: network.mode === "deny" ? { mode: "deny" } : network.port ? { mode: "proxy", port: network.port } : { mode: "allow" },
        };
        runner = backend === "macos-seatbelt"
          ? { program: SANDBOX_EXEC, args: ["-p", seatbeltProfile(confinement)] }
          : { program: "bwrap", args: [...bwrapArgs(confinement, existsSync), "--"] };
      }
      return {
        argv: launchArgv({ argv, env: shaped.env, prelude: shaped.prelude, runner, mark: runner ? servers.mark() : null }),
        enforcement: plan.isolated ? "full" : "partial",
        denialSignatures: plan.isolated ? DENIALS[backend] : [],
        runnerFailureRules: plan.isolated ? RUNNER_FAILURES[backend] : [],
      };
    },
  });

  ctx.on(
    "tools/pre-execute",
    async (exec, next) => {
      if (!shellTools.has(exec.name) || !exec.agent) return next();
      const preset = remember(exec.agent, exec);
      const entry = entryOf(preset);
      const plan = planOf(preset);
      const args = exec.arguments ?? {};
      if (entry.escalation === "off" && (args.sandbox_permissions !== undefined || (typeof args.justification === "string" && args.justification.trim()))) {
        return { kind: "deny", reason: ESCALATION_OFF };
      }
      if (plan.effective !== "off" && plan.effective !== "unavailable") {
        const found = (entry.ownShell ? ownShellScanner : scanner).get().result;
        lastScan = found;
        if (found.channel) return { kind: "deny", reason: hostChannelText(found.channel) };
        if (!found.complete) tell("incomplete", incompleteScanNotice(SCAN_MAX_ENTRIES, SCAN_SECONDS));
        if (found.outsideLinks.count && entry.outsideHardLinks === "refuse") return { kind: "deny", reason: hardLinkText(found.outsideLinks) };
        if (found.outsideLinks.count && entry.outsideHardLinks === "notice") tell("hard-links", hardLinkNotice(found.outsideLinks));
      }
      if (plan.isolated && entry.gitReadOnly && entry.escalation === "ask") {
        const command = String(args.command ?? "");
        const parser = ctx.get("littlewhaleShellCommands");
        const commands = parser ? parser.parse(command).map((part) => part.words) : roughCommands(command);
        if (commands.some(mutatesGit)) {
          const inner = await next();
          if (inner.kind !== "allow") return inner;
          gitGrants.add(String(exec.callId));
          const reason = gitAskText(command);
          return { kind: "ask", reason, displayReason: { en: reason } };
        }
      }
      return next();
    },
    { prepend: true },
  );

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const settled = await next();
    if (!exec.agent) return settled;
    const preset = remember(exec.agent);
    const decision = entryOf(preset).escalation === "off" ? decisionWithoutOffer(settled, result) : settled;
    if (!shellTools.has(exec.name)) return decision;
    gitGrants.delete(String(exec.callId));
    const plan = planOf(preset);
    try {
      let limitations = lastScan && !lastScan.complete && plan.effective !== "off" ? [...plan.record.limitations, SCAN_INCOMPLETE] : plan.record.limitations;
      const entry = entryOf(preset);
      if (plan.isolated && backend === "bubblewrap" && entry.gitWorktreeCommits && !entry.gitReadOnly && worktree) limitations = [...limitations, WORKTREE_BWRAP_LIMITATION];
      appendPluginRecord(exec.agent.session, RECORD, { kind: "launch", call: String(exec.callId), tool: exec.name, ...plan.record, limitations });
    } catch (error) {
      process.stderr.write(`littlewhale-os-sandbox: could not record a launch: ${error?.message ?? error}\n`);
    }
    return plan.fellBack ? withLine(decision, result, FALLBACK_NOTE) : decision;
  });
}
