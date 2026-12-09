// A Cordis plugin of LittleWhale's own: the harness options DeepSeek Harness has no plugin for, and the
// environment's boundary. It wraps every tool call (`tools/execute`) and every step (`agent/pre-step`):
//   - file tools only reach paths inside the environment's folder (`root`); the sandbox already confines writes,
//     and this confines reads too;
//   - a tool call that runs longer than `toolTimeoutMs` ends with an error;
//   - an agent makes at most `maxToolCalls` calls in a turn, and after `maxSteps` steps its tool calls are refused
//     so that it answers in text;
//   - the same call repeated `repeatLimit` times in a row is skipped ("skip": its earlier result still holds) or
//     refused ("ask": the agent must ask the user);
//   - a tool's text output past `outputMaxLines` lines or `outputMaxBytes` bytes is cut, and the whole output is
//     saved to a file in the environment that the agent may read;
//   - when a turn would end, tool calls the model wrote as text are run and their results sent back to it
//     ("healToolCalls"), and a model that described a next step without taking it is told to take it
//     ("nudgeToolCalls"), each at most `HEALS_PER_TURN` times a turn.
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

/** Cordis plugin name. */
export const name = "littlewhale-harness-rules";

/** The tool registry this plugin wraps. */
export const inject = ["tools"];

const PACKAGES = new URL("../../../vendor/deepseek/packages/", import.meta.url);
const SOURCE = { kind: "littlewhale-harness-rules", form: "notice" };
/** Repairs or nudges in one turn, so a model that keeps writing calls as text cannot loop. */
const HEALS_PER_TURN = 3;

/** Argument names that hold a path, in the file tools of DeepSeek Harness. */
const PATH_ARGUMENTS = ["file_path", "filePath", "path", "paths", "cwd", "workdir"];
const FILE_TOOLS = new Set(["read", "read_image", "write", "edit", "apply_patch", "glob", "grep", "str_replace_editor", "bash", "pwsh"]);

const failure = (message, code) => ({
  content: [{ type: "text", text: `Error: ${message}` }],
  isError: true,
  error: { message, info: { name: "LittleWhaleHarnessRule", code } },
});

/** Whether `path`, relative to `root` when it is not absolute, stays inside `root`. */
export function insideRoot(root, path) {
  const target = resolve(root, path);
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** The paths a tool call names, for the arguments that hold one. */
export function pathsOf(args) {
  if (!args || typeof args !== "object") return [];
  return PATH_ARGUMENTS.flatMap((key) => {
    const value = args[key];
    if (typeof value === "string" && value) return [value];
    if (Array.isArray(value)) return value.filter((item) => typeof item === "string");
    return [];
  });
}

/** Cut a text to at most `maxLines` lines and `maxBytes` bytes; null when it fits. */
export function cutOutput(text, maxLines, maxBytes) {
  let cut = text;
  if (maxLines) {
    const lines = cut.split("\n");
    if (lines.length > maxLines) cut = lines.slice(0, maxLines).join("\n");
  }
  if (maxBytes && Buffer.byteLength(cut) > maxBytes) cut = Buffer.from(cut).subarray(0, maxBytes).toString("utf8").replace(/�$/, "");
  return cut === text ? null : cut;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ root: string, toolTimeoutMs?: number | null, maxToolCalls?: number | null, maxSteps?: number | null,
 *   repeatAction?: string, repeatLimit?: number, outputMaxLines?: number | null, outputMaxBytes?: number | null,
 *   healToolCalls?: boolean, nudgeToolCalls?: boolean }} config
 */
export async function apply(ctx, config) {
  const turns = new Map(); // agent id -> {turn, step, calls, last: {key, count, result}}
  const stateOf = (agent) => {
    const id = agent?.id ?? "";
    if (!turns.has(id)) turns.set(id, { turn: -1, step: 0, calls: 0, last: null });
    return turns.get(id);
  };
  let saved = 0;

  ctx.on("agent/pre-step", async (payload, next) => {
    const state = stateOf(payload.agent);
    if (state.turn !== payload.turn) Object.assign(state, { turn: payload.turn, calls: 0, last: null });
    state.step = payload.step;
    // Two steps past the limit with no text answer, the turn ends.
    if (config.maxSteps && payload.step > config.maxSteps + 2) return { kind: "reject" };
    return next();
  });
  ctx.on("agent/disposed", ({ agent }) => turns.delete(agent.id));

  ctx.on("tools/execute", async (exec, next) => {
    const state = stateOf(exec.agent);

    if (FILE_TOOLS.has(exec.name)) {
      const outside = pathsOf(exec.arguments).find((path) => !insideRoot(config.root, path));
      if (outside) return failure(`${outside} is outside this run's environment. Work only inside ${config.root}.`, "OUTSIDE_ENVIRONMENT");
    }
    if (config.maxSteps && state.step > config.maxSteps) {
      return failure(`This turn has used its ${config.maxSteps} steps. Do not call tools: answer in text now with what you have.`, "STEP_LIMIT");
    }
    if (config.maxToolCalls && state.calls >= config.maxToolCalls) {
      return failure(`This turn has made its ${config.maxToolCalls} tool calls. Answer in text now with what you have.`, "TOOL_CALL_LIMIT");
    }
    state.calls += 1;

    const key = `${exec.name}\n${JSON.stringify(exec.arguments ?? null)}`;
    const repeated = state.last?.key === key ? state.last.count + 1 : 1;
    if (config.repeatLimit && repeated >= config.repeatLimit) {
      if (config.repeatAction === "skip" && state.last?.result) {
        state.last.count = repeated;
        return { ...state.last.result, content: [{ type: "text", text: `This call is the same as the last one, so it did not run again; its result still holds:\n\n${textOf(state.last.result)}` }] };
      }
      if (config.repeatAction === "ask") {
        state.last.count = repeated;
        return failure(`You have made this same call ${repeated} times in a row. Stop and ask the user whether to go on.`, "REPEATED_CALL");
      }
    }

    let result;
    if (config.toolTimeoutMs) {
      const controller = new AbortController();
      const upstream = exec.signal;
      const onAbort = () => controller.abort(upstream.reason);
      upstream.addEventListener("abort", onAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error("timeout"));
      }, config.toolTimeoutMs);
      exec.signal = controller.signal;
      try {
        result = await next();
      } finally {
        clearTimeout(timer);
        upstream.removeEventListener("abort", onAbort);
        exec.signal = upstream;
      }
      if (timedOut) result = failure(`The tool call ran past ${config.toolTimeoutMs / 1000} seconds and was stopped.`, "TOOL_TIMEOUT");
    } else {
      result = await next();
    }
    state.last = { key, count: repeated, result };

    if (config.outputMaxLines || config.outputMaxBytes) {
      const text = textOf(result);
      const cut = text && cutOutput(text, config.outputMaxLines, config.outputMaxBytes);
      if (cut !== null && cut !== undefined) {
        const file = join(".littlewhale", "tool-output", `${Date.now()}-${++saved}.txt`);
        await mkdir(join(config.root, ".littlewhale", "tool-output"), { recursive: true });
        await writeFile(join(config.root, file), text);
        result = { ...result, content: [{ type: "text", text: `${cut}\n\n[Output cut. The whole output is in ${file}.]` }] };
      }
    }
    return result;
  });

  if (!config.healToolCalls && !config.nudgeToolCalls) return;
  const { createUserMessage } = await import(new URL("llm/llm/lib/index.js", PACKAGES).href);
  const repairs = new Map(); // agent id -> {turn, count}
  ctx.on("agent/turn-stopping", async ({ agent, turn, signal }) => {
    const done = repairs.get(agent.id);
    const count = done?.turn === turn ? done.count : 0;
    if (count >= HEALS_PER_TURN) return;
    const last = agent.session.deriveMessages().findLast((message) => message.role === "assistant");
    if (!last || last.content.some((block) => block.type === "tool-call")) return;
    const text = last.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
    let reply = null;
    const calls = config.healToolCalls ? textToolCalls(text) : [];
    if (calls.length) {
      const batch = await ctx.tools.execute({
        calls: calls.map((call, index) => ({ type: "tool-call", id: `healed-${turn}-${count}-${index}`, name: call.name, arguments: JSON.stringify(call.arguments) })),
        signal,
        agent,
      });
      const results = calls.map((call, index) => `${call.name} returned:\n${textOf(batch.results[index]?.result ?? batch.results[index])}`);
      reply = `You wrote ${calls.length === 1 ? "a tool call" : "tool calls"} as text instead of calling ${calls.length === 1 ? "the tool" : "the tools"}. ${calls.length === 1 ? "It was" : "They were"} run for you:\n\n${results.join("\n\n")}\n\nContinue, and call tools with the tool-calling interface.`;
    } else if (config.nudgeToolCalls && announcesAction(text)) {
      reply = "You described what you will do next but did not do it. Call the tool now, or, if the work is done, give your final answer.";
    }
    if (!reply) return;
    repairs.set(agent.id, { turn, count: count + 1 });
    agent.steer(createUserMessage({ content: [{ type: "text", text: reply }], source: { ...SOURCE, summary: calls.length ? "Ran tool calls written as text" : "Nudged to call a tool" } }));
  });
  ctx.on("agent/disposed", ({ agent }) => repairs.delete(agent.id));
}

/**
 * Tool calls a model wrote as text: `<tool_call>{"name", "arguments"}</tool_call>`, `<function=name>…</function>`
 * with a JSON body or `<parameter=key>value</parameter>` pairs, or a fenced JSON block holding `{"name",
 * "arguments" | "parameters"}`. Returns `[{name, arguments}]`.
 */
export function textToolCalls(text) {
  const calls = [];
  const fromJson = (body) => {
    try {
      const value = JSON.parse(body.trim());
      for (const item of Array.isArray(value) ? value : [value]) {
        const name = item?.name ?? item?.function?.name;
        let args = item?.arguments ?? item?.parameters ?? item?.function?.arguments ?? {};
        if (typeof args === "string") args = JSON.parse(args);
        if (typeof name === "string" && /^[A-Za-z_][\w.-]*$/.test(name) && args && typeof args === "object") calls.push({ name, arguments: args });
      }
    } catch {
      // Text that only looks like a call stays text.
    }
  };
  for (const match of text.matchAll(/<tool_call>([\s\S]*?)<\/tool_call>/g)) {
    const body = match[1];
    const fn = /<function=([\w.-]+)>([\s\S]*?)<\/function>/.exec(body);
    if (fn) calls.push(functionCall(fn[1], fn[2]));
    else fromJson(body);
  }
  if (!calls.length) for (const match of text.matchAll(/<function=([\w.-]+)>([\s\S]*?)<\/function>/g)) calls.push(functionCall(match[1], match[2]));
  if (!calls.length) for (const match of text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)) fromJson(match[1]);
  return calls.filter(Boolean);
}

function functionCall(name, body) {
  const parameters = [...body.matchAll(/<parameter=([\w.-]+)>([\s\S]*?)<\/parameter>/g)];
  if (parameters.length) return { name, arguments: Object.fromEntries(parameters.map((item) => [item[1], item[2].trim()])) };
  try {
    return { name, arguments: body.trim() ? JSON.parse(body) : {} };
  } catch {
    return null;
  }
}

/** Whether a final answer only announces a next action ("I will…", "Let me…") instead of finishing. */
export function announcesAction(text) {
  const tail = text.trim().split(/\n+/).slice(-2).join(" ");
  return /\b(I will|I'll|I am going to|I'm going to|Let me|Let's|Next,? I|Now,? I)\b[^.?!]*(\.|:|$)/i.test(tail) && !/\?\s*$/.test(tail);
}

function textOf(result) {
  return (result?.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n");
}
