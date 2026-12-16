// The read-before-edit feature's Cordis plugin, at the root of a node. DeepSeek Harness's file tools (`tool-fs`) ask
// the `fs/write-intent`, `fs/edit-intent`, and `fs/delete-intent` waterfalls what guard a change of a file carries,
// and report each file they read or changed on `fs/observed`. This plugin records every observation by session
// (rule.mjs) and, for an agent whose option is on, answers the three waterfalls from them: a write of a file the
// session has not read may only create it, and an edit or delete of one is refused. For an agent whose option is
// off it leaves the waterfalls to their default, an unconditional change. Before a write or an edit of a file the
// session read, it asks the file service what is at the path now: a write where nothing is creates the file, and
// an edit there is refused as gone (rule.mjs). It takes the place of DeepSeek Harness's `fs-observation-policy`
// plugin, which would decide for every agent of the node alike.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { createGate, editIntentNow, writeIntentNow } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-read-before-edit";

/** The presets, to know whose call it is. */
export const inject = ["agentPresets"];

/** The tool whose refusal of a file that is no longer there names `write`. */
const EDIT = "edit";

/** What a look at a path answers when it cannot tell: something is there, so the guard stays. */
const UNKNOWN = { type: "unknown" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ on: boolean, agents: Record<string, { on: boolean }> }} config  `on`: the harness's value, for an agent of no known preset
 */
export async function apply(ctx, config) {
  const { FsError } = await importDsh("fs/fs/lib/index.js");
  const gate = createGate();
  ctx.effect(() => () => gate.clear(), "littlewhale-read-before-edit observations");

  /** The session whose observations a call uses, as DeepSeek Harness's policy derives it from the call. */
  const ownerOf = (actor) => actor?.agent?.session;
  /** Whether the call's agent must read before it changes a file. */
  const guarded = (actor) => {
    if (!actor?.agent) return config.on;
    return config.agents[presetOf(ctx, actor.agent)]?.on ?? config.on;
  };
  /** Throw a refusal as DeepSeek Harness's file tools expect it, or give the guard. */
  const settle = (decision) => {
    if (decision.error) throw new FsError(decision.error.message, decision.error.code);
    return decision;
  };
  const requirePresent = (target, actor, verb) => settle(gate.requirePresent(ownerOf(actor), target, verb));
  /**
   * What is at the path now, from the file service the tools use: undefined when it holds nothing. When it cannot be
   * told (no file service, a failed look), it answers as if something were there, so the guard stays as it was.
   */
  const lookAt = async (target, actor) => {
    try {
      const fs = ctx.get("fs");
      return fs ? await fs.stat(target, actor?.signal) : UNKNOWN;
    } catch {
      return UNKNOWN;
    }
  };

  // Each slot is decided here for a guarded agent, without asking the listeners after it, as DeepSeek Harness's
  // policy does; deferred so that a refusal rejects the waterfall's promise instead of throwing through it.
  // A write or an edit of a file the session read looks at the path first (rule.mjs `writeIntentNow`,
  // `editIntentNow`); only an `edit` call is told that `write` creates the file, since `apply_patch` asks the same slot.
  ctx.on("fs/write-intent", (target, actor, next) => (guarded(actor) ? Promise.resolve().then(async () => {
    const intent = gate.writeIntent(ownerOf(actor), target);
    return intent.kind === "replaceIfVersion" ? writeIntentNow(intent, await lookAt(target, actor)) : intent;
  }) : next()));
  ctx.on("fs/edit-intent", (target, actor, next) => (guarded(actor) ? Promise.resolve().then(async () => {
    const decision = requirePresent(target, actor, "edit");
    return actor?.name === EDIT ? settle(editIntentNow(decision, await lookAt(target, actor), target.displayPath)) : decision;
  }) : next()));
  ctx.on("fs/delete-intent", (target, actor, next) => (guarded(actor) ? Promise.resolve().then(() => requirePresent(target, actor, "delete")) : next()));
  // Synchronous and never throwing: the tools emit it after the read or the change has happened.
  ctx.on("fs/observed", (target, observation, actor) => gate.observe(ownerOf(actor), target, observation));
}
