// The read-before-edit feature's Cordis plugin, at the root of a node. DeepSeek Harness's file tools (`tool-fs`) ask
// the `fs/write-intent`, `fs/edit-intent`, and `fs/delete-intent` waterfalls what guard a change of a file carries,
// and report each file they read or changed on `fs/observed`. This plugin records every observation by session
// (rule.mjs) and, for an agent whose option is on, answers the three waterfalls from them: a write of a file the
// session has not read may only create it, and an edit or delete of one is refused. For an agent whose option is
// off it leaves the waterfalls to their default, an unconditional change. It takes the place of DeepSeek Harness's
// `fs-observation-policy` plugin, which would decide for every agent of the node alike.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { createGate } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-read-before-edit";

/** The presets, to know whose call it is. */
export const inject = ["agentPresets"];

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
  const requirePresent = (target, actor, verb) => {
    const decision = gate.requirePresent(ownerOf(actor), target, verb);
    if (decision.error) throw new FsError(decision.error.message, decision.error.code);
    return decision;
  };

  // Each slot is decided here for a guarded agent, without asking the listeners after it, as DeepSeek Harness's
  // policy does; deferred so that a refusal rejects the waterfall's promise instead of throwing through it.
  ctx.on("fs/write-intent", (target, actor, next) => (guarded(actor) ? Promise.resolve().then(() => gate.writeIntent(ownerOf(actor), target)) : next()));
  ctx.on("fs/edit-intent", (target, actor, next) => (guarded(actor) ? Promise.resolve().then(() => requirePresent(target, actor, "edit")) : next()));
  ctx.on("fs/delete-intent", (target, actor, next) => (guarded(actor) ? Promise.resolve().then(() => requirePresent(target, actor, "delete")) : next()));
  // Synchronous and never throwing: the tools emit it after the read or the change has happened.
  ctx.on("fs/observed", (target, observation, actor) => gate.observe(ownerOf(actor), target, observation));
}
