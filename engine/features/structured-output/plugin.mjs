// The structured-output feature's Cordis plugin, mounted in the lead's preset. In the tool modes it registers
// `structured_output` with the schema as its parameters, its instruction as a system prompt section, and the guard
// that refuses calls after the result, as DeepSeek Harness's structured subagents do (packages/subagent/subagent/
// src/structured.ts); a valid call records the result and ends the turn. Around the lead's requests it sets the
// request fields the mode needs: a required tool call, the tool forced after a re-prompt, or the JSON response
// format. When the lead's turn stops, the result, or the final answer read as JSON, becomes the turn's answer
// through a `turnEnd` record (host/answer.mjs); a turn without one is re-prompted, then ends as an error.
import { importDsh } from "../../runtime/dsh.mjs";
import { NOTICE_INFO_NAME } from "../nudges/notices.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { alreadyRecordedText, answerValue, INSTRUCTION, jsonRepromptText, nextAfterMissing, NO_OUTPUT_TEXT, notRequiredText, RECORDED_TEXT, TOOL_DESCRIPTION, TOOL_NAME, TOOL_REPROMPT_TEXT } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-structured-output";

/** The tool registry, the system prompt, the bridge (request fields), the presets and agents (which agent asks). */
export const inject = ["tools", "systemPrompt", "littlewhale", "agentPresets", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/structured-output";

/** The source of a re-prompt's user message. */
const SOURCE = { kind: "littlewhale-structured-output", form: "notice" };

/** The tool's output schema and render, DeepSeek Harness's. */
const OUTPUT = {
  schema: { type: "object", properties: { recorded: { type: "boolean", const: true } }, required: ["recorded"], additionalProperties: false },
  render: () => [{ type: "text", text: RECORDED_TEXT }],
};

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string, schema: object, mode: "tool" | "tool-required" | "response-format", retries: number }} config
 */
export async function apply(ctx, config) {
  const [{ assertObjectJsonSchema, validateJsonSchemaValue, ToolArgsError }, { createUserMessage }, { appendPluginRecord }] = await Promise.all([
    importDsh("core/tools/lib/index.js"),
    importDsh("llm/llm/lib/index.js"),
    importDsh("core/session/lib/index.js"),
  ]);
  const schema = structuredClone(config.schema);
  assertObjectJsonSchema(schema);
  const validate = (value) => validateJsonSchemaValue(schema, value);
  const toolMode = config.mode !== "response-format";

  /** Per agent, for its turn in flight: the recorded result, the re-prompts sent, whether the tool is forced. */
  const states = new Map();
  const stateOf = (id) => {
    let state = states.get(id);
    if (!state) states.set(id, (state = { captured: null, reprompts: 0, forcing: false }));
    return state;
  };
  ctx.on("session/event", (session, event) => {
    if (event?.type === "turn/start") states.delete(String(session.id));
  });
  ctx.on("session/disposed", (session) => states.delete(String(session?.id)));

  /** Whether an agent is the lead this preset asks for structured output: its root session, not a subagent. */
  const asked = (agent) => Boolean(agent) && agent.session?.header?.origin !== "subagent" && presetOf(ctx, agent) === config.preset;

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-structured-output: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  if (toolMode) {
    ctx.tools.register({
      name: TOOL_NAME,
      description: TOOL_DESCRIPTION,
      parameters: structuredClone(schema),
      output: OUTPUT,
      execute(args, exec) {
        const violations = validate(args);
        // An error result the model reads, and the turn goes on: DeepSeek Harness's INVALID_ARGS.
        if (violations.length) throw new ToolArgsError(violations);
        if (exec.agent) stateOf(String(exec.agent.id)).captured = { value: args };
        exec.concludeTurn();
        return Promise.resolve({ recorded: true });
      },
    });
    ctx.systemPrompt.section({ name: `tool:${TOOL_NAME}`, order: ctx.systemPrompt.getSectionOrder("STRUCTURED_OUTPUT"), text: INSTRUCTION, interpolate: false });
    ctx.tools.guard((exec) => (exec.agent && states.get(String(exec.agent.id))?.captured ? alreadyRecordedText(exec.name) : undefined));
    ctx.on("tools/pre-execute", (exec, next) => {
      if (exec.name === TOOL_NAME || !exec.agent || !states.get(String(exec.agent.id))?.forcing || !asked(exec.agent)) return next();
      return { kind: "deny", reason: notRequiredText(exec.name), info: { name: NOTICE_INFO_NAME, code: "TOOL_NOT_REQUIRED" } };
    });
  }

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (!asked(agent)) return next();
    const state = stateOf(String(agent.id));
    const offered = (options.tools ?? []).length > 0;
    const fields = {};
    if (toolMode) {
      if (state.forcing) fields.toolChoice = { name: TOOL_NAME };
      else if (config.mode === "tool-required" && offered) fields.toolChoice = "required";
    } else if (state.forcing || !offered) {
      // DECISIONS C20.1: the JSON format only on a request without tools, so a re-prompt drops them.
      if (offered) fields.dropTools = true;
      fields.responseFormat = { type: "json_schema", json_schema: { name: TOOL_NAME, schema, strict: true } };
    }
    if (Object.keys(fields).length) ctx.littlewhale.request(String(options.sessionId), fields);
    return next();
  });

  /** Ask again, or end the turn as an error. */
  function missing(agent, turn, state, text) {
    if (nextAfterMissing(state.reprompts, config.retries) === "reprompt") {
      state.reprompts += 1;
      state.forcing = true;
      record(agent, { kind: "reprompt", turn, reprompt: state.reprompts, maxReprompts: config.retries });
      agent.steer(createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: "Asked for the structured answer" } }));
      return;
    }
    record(agent, { kind: "missing", turn, reprompts: state.reprompts, turnEnd: { reason: "error", text: NO_OUTPUT_TEXT } });
  }

  ctx.on("agent/turn-stopping", ({ agent, turn }) => {
    if (!asked(agent)) return;
    const state = stateOf(String(agent.id));
    if (toolMode) {
      if (state.captured) {
        record(agent, { kind: "recorded", turn, turnEnd: { reason: "completed", text: JSON.stringify(state.captured.value) } });
        return;
      }
      missing(agent, turn, state, TOOL_REPROMPT_TEXT);
      return;
    }
    const last = agent.session.deriveMessages().findLast((item) => item.role === "assistant");
    const text = (last?.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("");
    const read = answerValue(text, validate);
    if (read.ok) {
      record(agent, { kind: "recorded", turn, turnEnd: { reason: "completed", text: JSON.stringify(read.value) } });
      return;
    }
    missing(agent, turn, state, jsonRepromptText(read.problems));
  });
}
