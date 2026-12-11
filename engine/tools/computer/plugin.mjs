// The computer family's root plugin, one per node: it starts the desktop driver (the Cua Driver, or a test's stand-in),
// keeps every session's computer-use state, and provides `littlewhaleComputer`, whose `execute` runs one call of the
// `computer` tool that tool.mjs registers in each agent's preset. Before a call runs it decides whether the user must
// approve it (run.mjs `needsConfirmation`, under the permission mode the agent is in) and asks through DeepSeek
// Harness's approval service, so the approval-flow feature, when mounted, decides how it is shown; a call the
// permission rules already asked about counts as approved. When the system lacks a permission the driver needs, it
// registers nothing and a notice says what is missing. It also answers `node.command("computer-use", …)`.
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { ActionError, parseActions, statusText } from "./actions.mjs";
import { createControl } from "./control.mjs";
import { missingMembers } from "./driver.mjs";
import { approvalText, callAsks, needsConfirmation, runCall, TEXTS } from "./run.mjs";
import { standInDriver } from "./stand-in.mjs";
import { createState } from "./state.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-computer";

/** The tool registry, for the permission hook; the bridge, for notices, commands, and the node's folders. */
export const inject = ["tools", "littlewhale"];

/** The tool's id, and the permission its approvals are described under. */
export const TOOL = "computer";

/** The command a client controls computer use with. */
export const COMMAND = "computer-use";

/** The command a test drives the stand-in driver with. */
export const STAND_IN_COMMAND = "computer-stand-in";

/**
 * The notice sent when the desktop cannot be used.
 * @param {string} reason  what is missing, as the driver says it after "it needs"
 * @returns {string}
 */
export function unavailableText(reason) {
  return `The tool computer is not offered: it needs ${reason}.`;
}

/**
 * The driver a configuration names.
 * @param {{ kind: string }} config
 * @returns {Promise<import("./driver.mjs").Driver>}
 */
async function startDriver(config) {
  if (config?.kind === "stand-in") return standInDriver(config);
  const { createCuaDriver } = await import("./cua.mjs");
  return createCuaDriver();
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ coordinates: string, allowedApps: string[], blockedApps: string[], grantIdleMinutes: number, driver: { kind: string } }} config
 */
export async function apply(ctx, config) {
  const { HarnessError } = await importDsh("llm/llm/lib/index.js");
  const bridge = ctx.littlewhale;
  const lists = { allowed: [...config.allowedApps], blocked: [...config.blockedApps] };

  let driver = null;
  let unavailable = null;
  try {
    driver = await startDriver(config.driver);
    const missing = missingMembers(driver);
    if (missing.length) throw new Error(`the driver lacks ${missing.join(", ")}`);
    unavailable = await driver.unavailable();
  } catch (error) {
    unavailable = `a desktop driver that starts, and the Cua Driver did not: ${String(error?.message ?? error).split("\n")[0]}`;
  }
  ctx.on("dispose", () => driver?.close().catch(() => {}));
  if (unavailable) {
    // Said when the first agent steps: a notice sent while the node opens reaches no client yet.
    let told = false;
    ctx.on("agent/pre-step", (_payload, next) => {
      if (!told) bridge.emit("notice", { level: "warn", text: unavailableText(unavailable), feature: "computer-use-policy" });
      told = true;
      return next();
    });
    ctx.provide("littlewhaleComputer", { unavailable, system: null, execute: null });
    return;
  }

  const state = createState({ now: () => driver.now(), grantIdleMs: config.grantIdleMinutes * 60_000 });
  // There is one desktop: a test's stand-in shares its hold among the nodes of one engine, the real one among all.
  const folder = config.driver?.kind === "stand-in" ? dirname(bridge.paths.node) : join(tmpdir(), "littlewhale");
  const control = createControl({ folder, now: () => driver.now() });
  /** Calls the permission rules asked the user about, by call id: they run as approved. */
  const askedByRules = new Set();

  ctx.on(
    "tools/pre-execute",
    async (exec, next) => {
      const decision = await next();
      if (exec.name === TOOL && decision?.kind === "ask") askedByRules.add(String(exec.callId));
      return decision;
    },
    { prepend: true },
  );

  bridge.command(COMMAND, (params = {}) => {
    if (params.resume) return { resumed: state.resumeAll() };
    if (params.revoke) return { revoked: state.revokeAll() };
    return { available: true };
  });
  if (typeof driver.command === "function") bridge.command(STAND_IN_COMMAND, (params) => driver.command(params));

  /** Ask the user about a call through the approval service: `allowed`, `declined`, or `unanswered` when nobody can. */
  const ask = async (exec, args, actions, desk) => {
    const approval = ctx.get("approval");
    if (!approval || !exec.agent) return "unanswered";
    const asks = await callAsks(desk, actions);
    const reason = approvalText({ status: statusText(args), why: args?.why, risks: asks.risks, apps: asks.apps });
    ctx.get("littlewhaleApprovals")?.describe(exec.callId, { permission: TOOL, patterns: asks.apps, always: [] });
    const outcome = await approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, reason, displayReason: { en: reason }, signal: exec.signal });
    return outcome === "allowed-once" ? "allowed" : outcome === "unavailable" ? "unanswered" : "declined";
  };

  ctx.provide("littlewhaleComputer", {
    unavailable: null,
    system: { os: driver.os, shortcutModifier: driver.shortcutModifier },
    /**
     * Run one call of the tool.
     * @param {unknown} args
     * @param {object} exec  the tool's execution context
     * @param {"pixels" | "grid"} mode  the coordinates the agent's model answers in
     * @returns {Promise<{ text: string, image: Buffer | null, declined?: boolean }>}
     * @throws {Error}  a HarnessError the model reads as `Error: <message>`
     */
    async execute(args, exec, mode) {
      let actions;
      try {
        actions = parseActions(args);
      } catch (error) {
        if (error instanceof ActionError) throw new HarnessError(error.message, "COMPUTER");
        throw error;
      }
      const sessionId = String(exec.agent?.session?.id ?? "node");
      const desk = { driver, state, lists, key: sessionId, control, controlKey: `${process.pid}:${bridge.node}:${sessionId}`, signal: exec.signal };
      state.session(sessionId).coordinates = mode;
      const halts = state.halts();
      const modes = exec.agent ? ctx.get("littlewhalePermissionModes") : null;
      const permissionMode = modes?.modeOf(exec.agent) ?? "auto";
      let approved = false;
      let fullAccess = false;
      if (askedByRules.delete(String(exec.callId))) {
        approved = true;
      } else if (permissionMode === "full") {
        fullAccess = true;
      } else if (permissionMode === "ask" || (await needsConfirmation(desk, actions))) {
        const outcome = await ask(exec, args, actions, desk);
        if (outcome === "declined") return { text: TEXTS.declined, image: null, declined: true };
        approved = outcome === "allowed";
      }
      const answer = await runCall(desk, actions, { approved, fullAccess, halts });
      if (answer.error) throw new HarnessError(answer.text.replace(/^Error: /, ""), "COMPUTER");
      return answer;
    },
  });
}
