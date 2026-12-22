// The file-history-revert feature's Cordis plugin, at the root of a node. It brings the store (store.mjs) up to the
// environment at the moments its mode names and records what changed, attributed to the root session's turn and to
// the agent that made it: around each tool call that may change files (`call-history`), at each step's start and end
// (`step-snapshots`), or at each lead turn's start and end in a git checkout and around the file tools otherwise
// (`turn-summary`). A change found when no agent was writing is recorded as external. It answers the client's
// commands: `file-changes` (each turn's files and line counts), `file-diff` (their diffs), and `file-revert` (put the
// files back as they were before a turn, or undo a revert). A revert that is not a dry run branches the
// conversation: it creates a new session seeded with the turns before the target and asks the host to continue the
// lead there (the `lead-session` host request). The rules are rules.mjs.
import { randomUUID } from "node:crypto";
import { relative, sep } from "node:path";
import { declaredFor, pathsOfCall } from "../../definition/arguments.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { isInside, resolvePath } from "../environment/rule.mjs";
import { lineCounts, unifiedDiff } from "./diff.mjs";
import {
  BUSY_TEXT, lastAfter, planRevert, recordsOf, reportOf, REVERT_OFF_TEXT, revertTarget, seedBoundary, statusOf, tracked, turnsOf, unknownRevertText,
  unknownTurnText,
} from "./rules.mjs";
import { openStore } from "./store.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-file-history-revert";

/** The bridge, the live agents, and the tool registry, whose hooks it joins. */
export const inject = ["littlewhale", "agents", "tools"];

/** A refusal of a client's command, with a code the host passes on. */
function refusal(message, code) {
  return Object.assign(new Error(message), { code });
}

/**
 * The paths inside the environment a call names, relative to it: what a sync around the call looks at besides the
 * walk.
 * @param {{ paths?: unknown[] } | undefined} declaration
 * @param {Record<string, unknown>} args
 * @param {string} environment
 * @returns {string[]}
 */
export function callPaths(declaration, args, environment) {
  return pathsOfCall(declaration, args ?? {})
    .map((path) => resolvePath(path, environment))
    .filter((path) => isInside(environment, path))
    .map((path) => relative(environment, path).split(sep).join("/"))
    .filter(tracked);
}

/**
 * Whether a call may change files: its tool does not declare that it only reads.
 * @param {{ readOnly?: boolean } | undefined} declaration
 * @returns {boolean}
 */
export function mayChange(declaration) {
  return !declaration?.readOnly;
}

/**
 * Whether a call is a file tool's, for `turn-summary` without git: it names paths, runs no command, and may change files.
 * @param {{ paths?: unknown[], commands?: string[], readOnly?: boolean } | undefined} declaration
 * @returns {boolean}
 */
export function isFileTool(declaration) {
  return Boolean(declaration?.paths?.length) && !declaration?.commands?.length && !declaration?.readOnly;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ mode: "turn-summary" | "step-snapshots" | "call-history", maxFileBytes: number, revert: boolean, environment: string, folder: string,
 *   tools: Record<string, { paths?: unknown[], commands?: string[], readOnly?: boolean }>, agents: Record<string, string> }} config
 */
export async function apply(ctx, config) {
  const { buildForkSeed } = await importDsh("core/session/lib/index.js");
  const store = await openStore({ folder: config.folder, environment: config.environment, maxFileBytes: config.maxFileBytes });
  const tools = config.tools ?? {};

  /** Syncs run one at a time, in the order asked. */
  let queue = Promise.resolve();
  const serial = (work) => {
    const run = queue.then(work);
    queue = run.catch((error) => process.stderr.write(`littlewhale-file-history-revert: ${error?.message ?? error}\n`));
    return run;
  };
  // Where history starts, or the changes made while no node of this environment was open.
  await serial(async () => {
    const changes = await store.sync();
    await store.record({ kind: "external", chat: null, turn: null, session: null, agent: null }, changes);
  });

  /** Each session's turn in progress, from its `turn/start` events. */
  const turns = new Map();
  /** The calls (call-history, turn-summary) or steps (step-snapshots) being recorded, in the order they began. */
  const running = [];
  /** A revert in progress. */
  let reverting = false;

  /** The root session of an agent: its own, or its parent's root. */
  const rootOf = (agent) => {
    let current = agent;
    for (let hops = 0; hops < 64; hops++) {
      const parent = current?.session?.header?.parentSession;
      if (!parent) break;
      const next = ctx.agents.get(parent);
      if (!next) return String(parent);
      current = next;
    }
    return String(current.session.id);
  };
  const agentIdOf = (agent) => {
    const preset = ctx.get("agentPresets")?.presetForSession?.(agent.session) ?? agent.session?.header?.agentPreset;
    return config.agents[preset] ?? null;
  };
  /** Who a record names: the root session and its turn, the agent's session and agent id. */
  const ownerOf = (agent) => {
    const chat = rootOf(agent);
    return { chat, turn: turns.get(chat) ?? 0, session: String(agent.session.id), agent: agentIdOf(agent) };
  };

  /**
   * Start recording one call or step: what changed since the last sync is external, or belongs to the call that
   * started first when another is running (both are then ambiguous, as Unsloth Studio flags them).
   */
  const begin = (token, sync) =>
    serial(async () => {
      const changes = await store.sync(sync);
      const owner = running[0];
      if (owner) {
        owner.ambiguous = token.ambiguous = true;
        await store.record({ ...owner.fields, ambiguous: true }, changes);
      } else {
        await store.record({ kind: "external", chat: null, turn: null, session: null, agent: null }, changes);
      }
      running.push(token);
    });
  /** Finish recording one call or step. */
  const end = (token) => {
    if (token.done) return queue;
    token.done = true;
    return serial(async () => {
      try {
        await store.record({ ...token.fields, ambiguous: token.ambiguous }, await store.sync(token.sync));
      } finally {
        running.splice(running.indexOf(token), 1);
      }
    });
  };
  const tokens = new Map();

  // ---- around tool calls: call-history, and turn-summary without git ----
  if (config.mode === "call-history" || config.mode === "turn-summary") {
    const follows = (exec) => {
      if (exec.parent !== undefined || !exec.agent) return null;
      const declaration = declaredFor(tools[exec.name], exec.arguments ?? {});
      if (config.mode === "call-history") return mayChange(declaration) ? { extra: callPaths(declaration, exec.arguments, config.environment) } : null;
      // turn-summary: the lead's file tools, and only when no git snapshot covers the turn.
      if (store.git || exec.agent.session?.header?.parentSession || !isFileTool(declaration)) return null;
      const paths = callPaths(declaration, exec.arguments, config.environment);
      return paths.length ? { paths } : null;
    };
    ctx.on(
      "tools/pre-execute",
      async (exec, next) => {
        const decision = await next();
        if (decision?.kind === "deny" || decision?.kind === "cancel") return decision;
        const sync = follows(exec);
        if (!sync) return decision;
        const token = { sync, ambiguous: false, done: false, fields: { kind: "call", ...ownerOf(exec.agent), tool: exec.name, call: String(exec.callId) } };
        tokens.set(String(exec.callId), token);
        await begin(token, sync);
        return decision;
      },
      { prepend: true },
    );
  }

  ctx.on("session/event", (session, event) => {
    if (!session || !event) return;
    const id = String(session.id);
    const root = !session.header?.parentSession;
    if (event.type === "turn/start") turns.set(id, event.data?.turn ?? 0);
    // A call's recording ends when its result is logged: after every post-execute listener, formatters included.
    if (event.type === "tool/result") {
      const callId = String(event.data?.message?.toolCallId ?? "");
      const token = tokens.get(callId);
      if (token) {
        tokens.delete(callId);
        void end(token);
      }
    }
    const agent = () => ctx.agents.get(id);
    if (config.mode === "step-snapshots" && (event.type === "step/start" || event.type === "step/end")) {
      const key = `${id}:${event.data?.turn}:${event.data?.step}`;
      if (event.type === "step/start") {
        const live = agent();
        const owner = live ? ownerOf(live) : { chat: id, turn: turns.get(id) ?? 0, session: id, agent: null };
        const token = { sync: {}, ambiguous: false, done: false, fields: { kind: "step", ...owner, step: event.data?.step ?? null } };
        tokens.set(key, token);
        void begin(token, {});
      } else {
        const token = tokens.get(key);
        if (token) {
          tokens.delete(key);
          void end(token);
        }
      }
    }
    if (config.mode === "turn-summary" && root && store.git && (event.type === "turn/start" || event.type === "turn/end")) {
      const key = `${id}:turn`;
      if (event.type === "turn/start") {
        const token = { sync: {}, ambiguous: false, done: false, fields: { kind: "turn", chat: id, turn: event.data?.turn ?? 0, session: id, agent: agent() ? agentIdOf(agent()) : null } };
        tokens.set(key, token);
        void begin(token, {});
      } else {
        const token = tokens.get(key);
        if (token) {
          tokens.delete(key);
          void end(token);
        }
      }
    }
  });
  // In step-snapshots, a tool call waits for its step's snapshot, so the step's own changes come after it.
  if (config.mode === "step-snapshots" || config.mode === "turn-summary") {
    ctx.on("tools/pre-execute", async (exec, next) => {
      await queue;
      return next();
    });
  }

  // ---- the client's commands ----
  const sessionOf = (params) => {
    const session = typeof params?.session === "string" && params.session ? params.session : null;
    if (!session) throw refusal("Name the session, as node.session gives it: { session }.", "INVALID_REQUEST");
    return session;
  };

  /** Each turn's files of a session, with their sides, statuses, agents, and line counts (and diffs when asked). */
  async function describeTurns(session, { diffs = false, turn, path } = {}) {
    const records = recordsOf(store.records(), store.branches(), session);
    const listed = [];
    for (const entry of turnsOf(records)) {
      if (turn !== undefined && entry.turn !== turn) continue;
      const files = [];
      for (const file of entry.files) {
        if (path !== undefined && file.path !== path) continue;
        const before = await store.text(file.before);
        const after = await store.text(file.after);
        const counts = file.status === "untracked" ? null : lineCounts(file.before.kind === "absent" ? null : before, file.after.kind === "absent" ? null : after);
        const item = { path: file.path, status: file.status, added: counts?.added ?? null, removed: counts?.removed ?? null, agents: file.agents };
        if (diffs) item.diff = file.status === "untracked" ? null : unifiedDiff(file.path, file.before.kind === "absent" ? null : before, file.after.kind === "absent" ? null : after);
        files.push(item);
      }
      listed.push({ turn: entry.turn, files });
    }
    return listed;
  }

  const offs = [];
  offs.push(
    ctx.littlewhale.command("file-changes", async (params = {}) => {
      const session = sessionOf(params);
      await queue;
      const records = recordsOf(store.records(), store.branches(), session);
      const since = records[0]?.at ?? null;
      const external = store
        .records()
        .filter((record) => record.kind === "external" && since !== null && record.at >= since)
        .map((record) => ({ at: record.at, files: record.files.map((file) => ({ path: file.path, status: statusOf(file.before, file.after) })) }));
      const reverts = records.filter((record) => record.kind === "revert").map((record) => ({ id: record.revert, at: record.at, files: record.files.map((file) => file.path) }));
      return { session, mode: config.mode, turns: await describeTurns(session), external, reverts };
    }),
  );
  offs.push(
    ctx.littlewhale.command("file-diff", async (params = {}) => {
      const session = sessionOf(params);
      if (!Number.isInteger(params.turn)) throw refusal("Name the turn whose diff to show: { session, turn, path? }.", "INVALID_REQUEST");
      await queue;
      const [turn] = await describeTurns(session, { diffs: true, turn: params.turn, path: typeof params.path === "string" ? params.path : undefined });
      return { session, turn: params.turn, files: turn?.files ?? [] };
    }),
  );

  /** Whether an agent works, a call or step is being recorded, or a revert runs. */
  const busy = () => reverting || running.length > 0 || ctx.agents.list().some((agent) => agent.status !== "idle");

  /** Put the files back as a plan says; returns the report and the files that failed. */
  async function carryOut(plan, dryRun) {
    const errors = [];
    if (!dryRun) {
      for (const step of plan) {
        if (step.action === "conflict" || step.action === "untracked") continue;
        try {
          await store.put(step.path, step.side);
        } catch (error) {
          errors.push({ path: step.path, error: error?.message ?? String(error) });
        }
      }
    }
    return reportOf(plan, errors);
  }

  /**
   * A session's log, read from storage, as a fork must read it (DeepSeek Harness's decision on synchronous reads).
   * @returns {Promise<object[]>}
   */
  async function logOf(agent) {
    const persistence = ctx.get("sessionPersistence");
    if (!persistence) throw refusal("This runtime keeps no session store, so the conversation cannot be branched.", "UNAVAILABLE");
    await persistence.flush();
    const handle = await persistence.open(agent.session.id, "read");
    try {
      return (await handle.read()).events;
    } finally {
      await handle.close();
    }
  }

  /** A new session holding the lead's log up to `boundary`, persisted and released, for the host to continue the lead in. */
  async function branch(lead, events, boundary) {
    const id = `session-${randomUUID().replaceAll("-", "")}`;
    const seed = boundary === undefined ? undefined : buildForkSeed(events, boundary);
    const current = lead.model?.current?.();
    const created = await ctx.agents.create({
      sessionId: id,
      meta: { ...(lead.session.header?.cwd ? { cwd: lead.session.header.cwd } : {}), ...(seed ? { isSeeded: true } : {}) },
      ...(seed ? { seed, parentSource: { sessionId: lead.session.id, endSeq: boundary + 1 }, inheritedEventCount: boundary + 1 } : {}),
      ...(current ? { agentOptions: { provider: current.provider, model: current.model, ...(current.reasoningEffort ? { reasoningEffort: current.reasoningEffort } : {}) } } : {}),
    });
    await created.dispose();
    return id;
  }

  offs.push(
    ctx.littlewhale.command("file-revert", async (params = {}) => {
      if (!config.revert) throw refusal(REVERT_OFF_TEXT, "REFUSED");
      const dryRun = params.dryRun === true;
      const force = params.force === true;
      await queue;
      if (busy()) throw refusal(BUSY_TEXT, "BUSY");
      const all = store.records();
      let session;
      let undo = null;
      let rows;
      let context;
      let lead = null;
      let events = null;
      let cut = null;
      if (params.undo !== undefined) {
        undo = all.find((record) => record.kind === "revert" && record.revert === params.undo);
        if (!undo) throw refusal(unknownRevertText(params.undo), "INVALID_REQUEST");
        session = undo.chat;
        rows = [undo];
        context = recordsOf(all, store.branches(), session);
      } else {
        session = sessionOf(params);
        if (!Number.isInteger(params.turn) || params.turn < 1) throw refusal(unknownTurnText(session, params.turn), "INVALID_REQUEST");
        lead = ctx.agents.get(session);
        if (!lead || lead.session.header?.parentSession) throw refusal(`The session ${session} is not a live root session of this node; revert the lead's session.`, "INVALID_REQUEST");
        events = await logOf(lead);
        cut = seedBoundary(events, params.turn);
        if (!cut.found) throw refusal(unknownTurnText(session, params.turn), "INVALID_REQUEST");
        context = recordsOf(all, store.branches(), session);
        rows = context.filter((record) => Number.isInteger(record.turn) && record.turn >= params.turn);
      }
      reverting = true;
      try {
        const { target, shared } = revertTarget(rows);
        // Edits made since the last sync (by the user, another session) are recorded first, so the plan sees them.
        await store.record({ kind: "external", chat: null, turn: null, session: null, agent: null }, await store.sync({ extra: [...target.keys()] }));
        const plan = planRevert({ target, shared, current: store.state(), last: lastAfter(context), force });
        const report = await carryOut(plan, dryRun);
        let id = null;
        let branched = null;
        if (!dryRun) {
          id = `revert-${randomUUID()}`;
          await store.record({ kind: "revert", chat: session, turn: null, session, agent: null, revert: id }, await store.sync({ extra: [...target.keys()] }));
          if (lead) {
            branched = await branch(lead, events, cut.boundary);
            await store.addBranch(branched, session, params.turn);
            await ctx.littlewhale.hostRequest("lead-session", { session: branched, previous: session });
          }
        }
        return { id, dryRun, session: branched, previous: session, ...report };
      } finally {
        reverting = false;
      }
    }),
  );
  ctx.effect(() => () => offs.forEach((off) => off()), "littlewhale-file-history-revert.commands");
}
