// The media-in-context feature's Cordis plugin, at the root. Before each step (`agent/pre-step`, prepended) it refuses
// a message with an image for a model that cannot see when the agent's `imagesForTextOnlyModels` is `refuse`, and
// offloads the oldest images past `maxImagesInContext`, several at once (rules.mjs `trimStep`). After a compaction (compaction-triggers
// calls `littlewhaleMedia.afterCompaction`) it offloads the images older than the newest user turn when
// `stripImagesAfterCompaction` is on. An offload is DeepSeek Harness's durable `image/offload` decision, which every
// route then sends as placeholder text; the feature mounts its own instance of DeepSeek Harness's image-offload
// plugin, which keeps that projection and also offloads and retries when a route's image budget is exceeded. Around
// each request it asks the gateway to place the images tools returned (transforms.mjs) and, for a model that cannot
// see under `placeholder`, to name each image in its placeholder; a `read_image` such a model calls answers with
// that placeholder instead of an error. Each offload is recorded as `plugin:littlewhale/media-in-context`.
import { basename } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { turnStartOf } from "../compaction-strategy/surface.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { imageNames, imagesBeforeNewestTurn, imagesOverCap, offloadTargets, textOnlyPlaceholder, textOnlyRefusal, toolImageCounts } from "./rules.mjs";
import { NAMES_FIELD, PLACEMENT_FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-media-in-context";

/** The bridge, the token budget (the surface), the model runtime, the preset registry, the agents, the tools' hooks. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "llm", "agentPresets", "agents", "tools"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/media-in-context";

/** The start of the error DeepSeek Harness's read_image gives a model without image input. */
const READ_IMAGE_TEXT_ONLY = /does not declare image input/;

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-media-in-context: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /** Whether a route's model declares it takes no images; a model that declares nothing is taken to see. */
  async function textOnly(route, signal) {
    if (!route?.provider || !route?.model) return false;
    try {
      const modalities = (await ctx.llm.resolveModelInfo(route.provider, route.model, signal))?.inputModalities;
      return Array.isArray(modalities) && !modalities.includes("image");
    } catch {
      return false;
    }
  }
  const routeOf = (agent) => agent.model?.current?.() ?? agent.session.requestHeader()?.config ?? null;

  /** Offload images of an agent's surface: one `image/offload` decision, recorded with why. */
  function offload(agent, images, reason) {
    if (!images.length) return false;
    try {
      agent.session.append("image/offload", { targets: offloadTargets(images) });
    } catch (error) {
      process.stderr.write(`littlewhale-media-in-context: could not offload images: ${error?.message ?? error}\n`);
      return false;
    }
    record(agent.session, { kind: "offloaded", reason, images: images.length });
    return true;
  }

  const imagesIn = (messages) => messages.reduce((total, message) => total + (message?.content ?? []).filter((block) => block?.type === "image").length, 0);

  ctx.on(
    "agent/pre-step",
    async (payload, next) => {
      const { agent, messages, signal } = payload;
      const options = optionsOf(agent);
      const entering = imagesIn(messages);
      if (entering && options.imagesForTextOnlyModels === "refuse") {
        const route = routeOf(agent);
        if (await textOnly(route, signal)) throw new Error(textOnlyRefusal(route.model));
      }
      if (options.maxImagesInContext !== null) {
        const nodes = budget.log.nodes(agent.session);
        if (nodes) offload(agent, imagesOverCap(nodes, { limit: options.maxImagesInContext, entering }), "cap");
      }
      return next();
    },
    { prepend: true },
  );

  ctx.on("llm/stream", (request, next) => {
    if (request?.purpose !== undefined || request?.sessionId === undefined) return next();
    const agent = ctx.agents.get(request.sessionId);
    if (!agent) return next();
    const options = optionsOf(agent);
    const nodes = budget.log.nodes(agent.session) ?? [];
    const counts = toolImageCounts(nodes);
    if (Object.keys(counts).length) ctx.littlewhale.request(String(request.sessionId), { [PLACEMENT_FIELD]: { mode: options.toolImagesPlacement, counts } });
    if (options.imagesForTextOnlyModels !== "placeholder") return next();
    // The route's model is read inside the stream: whether it sees is known only once its info is resolved.
    return (async function* () {
      if (await textOnly({ provider: request.provider, model: request.model }, request.signal)) ctx.littlewhale.request(String(request.sessionId), { [NAMES_FIELD]: { names: imageNames(nodes) } });
      yield* next();
    })();
  });

  // A model that cannot see, under placeholder: read_image answers with the placeholder, not an error.
  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (exec.name !== "read_image" || !exec.agent || optionsOf(exec.agent).imagesForTextOnlyModels !== "placeholder") return decision;
    const text = (decision?.content ?? result?.content ?? []).map((block) => block?.text ?? "").join("");
    if (!READ_IMAGE_TEXT_ONLY.test(text)) return decision;
    const file = basename(String(exec.arguments?.file_path ?? exec.arguments?.path ?? "image"));
    return { ...(decision ?? {}), kind: "accept", content: [{ type: "text", text: textOnlyPlaceholder(file) }], isError: false };
  });

  ctx.provide("littlewhaleMedia", {
    /** The media-in-context options of an agent. */
    optionsOf,
    /** Called by compaction-triggers after each compaction: strips the images older than the newest user turn. */
    afterCompaction(agent, input = {}) {
      if (!optionsOf(agent).stripImagesAfterCompaction) return { changed: false };
      const nodes = budget.log.nodes(agent.session);
      const startsTurn = turnStartOf(agent);
      const newestEntering = (input.entering ?? []).some(startsTurn);
      return { changed: nodes ? offload(agent, imagesBeforeNewestTurn(nodes, { newestEntering, startsTurn }), "compaction") : false };
    },
  });
}
