// The schedule family's Cordis plugin, mounted in an agent's preset: `schedule_create`, `schedule_edit`,
// `schedule_list`, and `schedule_view`, with DeepSeek Harness's descriptions and parameters, read from the library.
// The engine's host keeps the schedules (host/schedules.mjs), so each call is a bridge request to it, carrying the
// calling session and the limits the scheduling feature's options give; the results are DeepSeek Harness's JSON
// values, with Kilo Code's clamp notice after a raised or pulled-back time. A subagent is refused, as DeepSeek
// Harness refuses it.
import { readFileSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { descriptionOf } from "../agents/texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-schedule-tools";

/** The tool registry and the bridge. */
export const inject = ["tools", "littlewhale"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** Each tool's prompt file and library file, by id. */
export const LIBRARY = Object.fromEntries(
  ["create", "edit", "list", "view"].map((verb) => [`schedule_${verb}`, { prompt: `vendor/deepseek-harness/tools/schedule-${verb}.md`, file: `tools/vendor/deepseek-harness/schedule/schedule-${verb}.json` }]),
);

/** DeepSeek Harness's result for a subagent (packages/schedule/tool-schedule `runForCaller`). */
export const SUBAGENT_RESULT = { code: "subagent_session", message: "A delegated subagent cannot use scheduled tasks." };

/**
 * A library parameter as the tool registry takes it: a type written as quoted choices (`"a" | "b"`) is a string
 * with that enum.
 * @param {{ name: string, type: string, required?: boolean, description: string }} item
 * @returns {object}
 */
export function parameterSchema(item) {
  const choices = /^"[^"]*"(\s*\|\s*"[^"]*")*$/.test(item.type) ? [...item.type.matchAll(/"([^"]*)"/g)].map((match) => match[1]) : null;
  return { type: choices ? "string" : item.type, ...(choices ? { enum: choices } : {}), ...(item.required ? { required: true } : {}), description: item.description };
}

/**
 * A tool's description and parameters, from its prompt file and its library file.
 * @param {keyof typeof LIBRARY} id
 * @returns {{ description: string, parameters: Record<string, object> }}
 */
export function scheduleTool(id) {
  const entry = LIBRARY[id];
  const description = descriptionOf(readFileSync(new URL(`prompts/${entry.prompt}`, ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL(entry.file, ROOT), "utf8"));
  return { description, parameters: Object.fromEntries(parameters.map((item) => [item.name, parameterSchema(item)])) };
}

/**
 * A schedule as the model reads it: DeepSeek Harness's task fields, without the engine's bookkeeping.
 * @param {object} schedule  host/schedules.mjs `scheduleView`
 * @returns {object}
 */
export function modelTask(schedule) {
  return {
    id: schedule.id,
    title: schedule.title,
    prompt: schedule.prompt,
    kind: "rrule",
    rrule: schedule.rrule,
    scheduledAt: schedule.scheduledAt,
    target: schedule.target === "this_session" ? { kind: "session", sessionId: schedule.session } : { kind: schedule.target },
    status: schedule.status,
    updatedAt: schedule.updatedAt,
    ...(schedule.lastDelivery ? { lastDelivery: { scheduledAt: schedule.lastDelivery.scheduledAt, deliveredAt: schedule.lastDelivery.deliveredAt, status: schedule.lastDelivery.status } } : {}),
  };
}

/**
 * The text a tool returns for the host's answer: a task, a page, an error, or a not-found or deleted value.
 * @param {object} answer
 * @returns {string}
 */
export function resultText(answer) {
  if (answer?.error) return JSON.stringify(answer.error);
  if (answer?.schedule) return answer.notice ? `${JSON.stringify(modelTask(answer.schedule))}\n\n${answer.notice}` : JSON.stringify(modelTask(answer.schedule));
  if (Array.isArray(answer?.items)) return JSON.stringify({ ...answer, items: answer.items.map(modelTask) });
  return JSON.stringify(answer);
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], limits: { minSeconds: number, horizonDays: number | null, maxPerSession: number | null, missed: string, timeoutSeconds: number | null, notice: boolean } }} config
 */
export async function apply(ctx, config) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  const ask = async (exec, op, params) => {
    if (!exec.agent) return JSON.stringify({ code: "internal_error", message: "The schedule operation failed." });
    if (exec.agent.session.header?.origin === "subagent") return JSON.stringify(SUBAGENT_RESULT);
    return resultText(await ctx.littlewhale.hostRequest("schedule", { op, session: String(exec.agent.session.id), limits: config.limits, ...params }));
  };
  const handlers = {
    schedule_create: (args, exec) => ask(exec, "create", { title: args.title, prompt: args.prompt, rrule: args.rrule, target: args.target }),
    schedule_list: (args, exec) => ask(exec, "list", { ...(args.active !== undefined ? { active: args.active } : {}), ...(args.limit !== undefined ? { limit: args.limit } : {}), ...(args.offset !== undefined ? { offset: args.offset } : {}) }),
    schedule_view: (args, exec) => ask(exec, "view", { id: args.id }),
    schedule_edit: (args, exec) => {
      const patch = Object.fromEntries(["title", "prompt", "rrule", "target", "active"].filter((key) => args[key] !== undefined).map((key) => [key, args[key]]));
      // DeepSeek Harness's selector checks (packages/schedule/tool-schedule `schedule_edit`).
      if (args.action === "delete" && Object.keys(patch).length) return JSON.stringify({ code: "invalid_selector", message: "delete accepts only id, action, and expectedUpdatedAt." });
      if (args.action === "update" && !Object.keys(patch).length) return JSON.stringify({ code: "invalid_selector", message: "update requires at least one of title, prompt, rrule, target, or active." });
      return ask(exec, "edit", { id: args.id, action: args.action, patch, ...(args.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: args.expectedUpdatedAt } : {}) });
    },
  };
  for (const id of config.tools) {
    const { description, parameters } = scheduleTool(id);
    ctx.tools.register(
      defineTool({
        name: id,
        description,
        parameters,
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        isConcurrencySafe: () => id === "schedule_list" || id === "schedule_view",
        execute: (args, exec) => handlers[id](args ?? {}, exec),
      }),
    );
  }
}
