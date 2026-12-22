// The request-fields transform: it applies the well-known fields a feature sets with `littlewhale.request(agent,
// fields)` to a model request in one of the two formats the gateway rewrites, OpenAI's Chat Completions and OpenAI's
// Responses. Compile mounts it first for every node. A field the route's format cannot carry, or a value it cannot
// use, is dropped and reported through the context's `note`, never sent half-applied. It knows no feature: fields it
// does not know are left for other transforms to read, and it decides nothing about when a field should be set.

/** The fields this transform applies, as `littlewhale.request` takes them. */
export const REQUEST_FIELDS = ["toolChoice", "dropTools", "responseFormat", "sampling", "templateArguments", "stop", "prefill", "maxTokens"];

/** The sampling fields, by the name a field uses, with the name the wire uses. */
export const SAMPLING_WIRE = {
  temperature: "temperature",
  topP: "top_p",
  topK: "top_k",
  minP: "min_p",
  presencePenalty: "presence_penalty",
  frequencyPenalty: "frequency_penalty",
  repetitionPenalty: "repetition_penalty",
};

/** The `tool_choice` words OpenAI's format takes. */
const TOOL_CHOICES = ["auto", "none", "required"];

/** The sampling fields OpenAI's Responses format takes, by the name a field uses, with the name the wire uses. */
export const RESPONSES_SAMPLING_WIRE = { temperature: "temperature", topP: "top_p" };

/** The `response_format` types OpenAI's format takes. */
const RESPONSE_TYPES = ["text", "json_object", "json_schema"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Why a field was dropped, as the sentence the gateway reports.
 * @param {string} field
 * @param {string} reason  what about the request or the value made it unusable
 * @returns {string}
 */
export function droppedText(field, reason) {
  return `The request field "${field}" was not sent: ${reason}.`;
}

/**
 * Whether an exchange carries a request in the OpenAI Chat Completions format, the only one this transform edits.
 * @param {{ api: string, path: string }} context
 * @returns {boolean}
 */
export function isChatCompletions({ api, path }) {
  return (api === "openai" || api === "other") && /\/chat\/completions$/.test(path ?? "");
}

/**
 * Whether an exchange carries a request in OpenAI's Responses format: a route of OpenAI's protocols (Azure OpenAI's
 * included) posting to `responses`.
 * @param {{ api: string, path: string }} context
 * @returns {boolean}
 */
export function isResponses({ api, path }) {
  return (api === "openai" || api === "other" || api === "azure") && /\/responses$/.test(path ?? "");
}

/**
 * The format of an exchange's request, as this transform edits it.
 * @param {{ api: string, path: string }} context
 * @returns {"chat-completions" | "responses" | null}  null for a format the gateway does not rewrite
 */
export function requestFormat(context) {
  if (isChatCompletions(context)) return "chat-completions";
  if (isResponses(context)) return "responses";
  return null;
}

/** The names of the tools a request offers. */
function toolNames(body) {
  return Array.isArray(body.tools) ? body.tools.map((tool) => tool?.function?.name ?? tool?.name).filter((name) => typeof name === "string") : [];
}

/** Each field's rule: edits `body` and returns null, or returns the reason it could not. */
const APPLY = {
  toolChoice(body, value) {
    const names = toolNames(body);
    if (!names.length) return "the request offers no tools";
    if (TOOL_CHOICES.includes(value)) {
      body.tool_choice = value;
      return null;
    }
    if (isObject(value) && typeof value.name === "string" && value.name) {
      if (!names.includes(value.name)) return `the request offers no tool named "${value.name}"`;
      body.tool_choice = { type: "function", function: { name: value.name } };
      return null;
    }
    return `it must be "auto", "none", "required", or { name }, and it is ${JSON.stringify(value)}`;
  },
  dropTools(body, value) {
    if (typeof value !== "boolean") return `it must be true or false, and it is ${JSON.stringify(value)}`;
    if (value) {
      delete body.tools;
      delete body.tool_choice;
      delete body.parallel_tool_calls;
    }
    return null;
  },
  responseFormat(body, value) {
    if (!isObject(value) || !RESPONSE_TYPES.includes(value.type)) return `it must be an object whose type is ${RESPONSE_TYPES.map((type) => `"${type}"`).join(", ")}`;
    if (value.type === "json_schema" && !isObject(value.json_schema)) return "a json_schema format needs its json_schema object";
    body.response_format = structuredClone(value);
    return null;
  },
  sampling(body, value, drop) {
    if (!isObject(value)) return "it must be an object of sampling settings";
    for (const [key, setting] of Object.entries(value)) {
      const wire = SAMPLING_WIRE[key];
      if (!wire) drop(`sampling.${key}`, `the sampling settings are ${Object.keys(SAMPLING_WIRE).join(", ")}`);
      else if (setting === null) delete body[wire];
      else if (typeof setting !== "number" || !Number.isFinite(setting)) drop(`sampling.${key}`, `it must be a number, or null to leave it to the server, and it is ${JSON.stringify(setting)}`);
      else body[wire] = setting;
    }
    return null;
  },
  templateArguments(body, value) {
    if (!isObject(value)) return "it must be an object of chat-template arguments";
    const merged = isObject(body.chat_template_kwargs) ? { ...body.chat_template_kwargs } : {};
    for (const [key, argument] of Object.entries(value)) {
      if (argument === null) delete merged[key];
      else merged[key] = structuredClone(argument);
    }
    if (Object.keys(merged).length) body.chat_template_kwargs = merged;
    else delete body.chat_template_kwargs;
    return null;
  },
  stop(body, value) {
    const list = typeof value === "string" ? [value] : value;
    if (!Array.isArray(list) || !list.length || list.some((item) => typeof item !== "string" || !item)) return "it must be a non-empty string or a list of them";
    body.stop = [...list];
    return null;
  },
  prefill(body, value) {
    if (typeof value !== "string" || !value) return "it must be a non-empty string";
    if (!Array.isArray(body.messages)) return "the request has no messages to continue";
    body.messages.push({ role: "assistant", content: value });
    body.continue_final_message = true;
    body.add_generation_prompt = false;
    return null;
  },
  maxTokens(body, value) {
    if (value === null) {
      delete body.max_completion_tokens;
      delete body.max_tokens;
      return null;
    }
    if (!Number.isInteger(value) || value < 1) return `it must be a whole number of tokens, 1 or more, or null to send no limit, and it is ${JSON.stringify(value)}`;
    // The runtime's adapter writes one of the two names, by provider; the limit goes where it wrote it.
    if (body.max_completion_tokens !== undefined) body.max_completion_tokens = value;
    if (body.max_tokens !== undefined || body.max_completion_tokens === undefined) body.max_tokens = value;
    return null;
  },
};

/** Why the Responses format cannot carry a field it has no place for. */
const NOT_IN_RESPONSES = (what) => `OpenAI's Responses format has no ${what}`;

/**
 * Each field's rule on a Responses request, as APPLY's: the same meaning, in the Responses format's own fields
 * (`text.format` for the answer's format, `max_output_tokens` for the reply's limit, a function tool choice without
 * its `function` wrapper). A field the format has no place for is dropped with the reason.
 */
const APPLY_RESPONSES = {
  toolChoice(body, value) {
    const names = toolNames(body);
    if (!names.length) return "the request offers no tools";
    if (TOOL_CHOICES.includes(value)) {
      body.tool_choice = value;
      return null;
    }
    if (isObject(value) && typeof value.name === "string" && value.name) {
      if (!names.includes(value.name)) return `the request offers no tool named "${value.name}"`;
      body.tool_choice = { type: "function", name: value.name };
      return null;
    }
    return `it must be "auto", "none", "required", or { name }, and it is ${JSON.stringify(value)}`;
  },
  dropTools: APPLY.dropTools,
  responseFormat(body, value) {
    if (!isObject(value) || !RESPONSE_TYPES.includes(value.type)) return `it must be an object whose type is ${RESPONSE_TYPES.map((type) => `"${type}"`).join(", ")}`;
    if (value.type !== "json_schema") {
      body.text = { ...(isObject(body.text) ? body.text : {}), format: { type: value.type } };
      return null;
    }
    const schema = value.json_schema;
    if (!isObject(schema)) return "a json_schema format needs its json_schema object";
    if (typeof schema.name !== "string" || !schema.name) return "a json_schema format needs its name";
    const format = { type: "json_schema", name: schema.name, schema: structuredClone(schema.schema ?? {}) };
    if (typeof schema.description === "string") format.description = schema.description;
    if (typeof schema.strict === "boolean") format.strict = schema.strict;
    body.text = { ...(isObject(body.text) ? body.text : {}), format };
    return null;
  },
  sampling(body, value, drop) {
    if (!isObject(value)) return "it must be an object of sampling settings";
    for (const [key, setting] of Object.entries(value)) {
      const wire = RESPONSES_SAMPLING_WIRE[key];
      if (!SAMPLING_WIRE[key]) drop(`sampling.${key}`, `the sampling settings are ${Object.keys(SAMPLING_WIRE).join(", ")}`);
      else if (!wire) drop(`sampling.${key}`, `${NOT_IN_RESPONSES(`${SAMPLING_WIRE[key]} field`)}; it takes ${Object.values(RESPONSES_SAMPLING_WIRE).join(" and ")}`);
      else if (setting === null) delete body[wire];
      else if (typeof setting !== "number" || !Number.isFinite(setting)) drop(`sampling.${key}`, `it must be a number, or null to leave it to the server, and it is ${JSON.stringify(setting)}`);
      else body[wire] = setting;
    }
    return null;
  },
  templateArguments: () => NOT_IN_RESPONSES("chat-template arguments"),
  stop: () => NOT_IN_RESPONSES("stop sequences"),
  prefill: () => NOT_IN_RESPONSES("way to continue an assistant message"),
  maxTokens(body, value) {
    if (value === null) {
      delete body.max_output_tokens;
      return null;
    }
    if (!Number.isInteger(value) || value < 1) return `it must be a whole number of tokens, 1 or more, or null to send no limit, and it is ${JSON.stringify(value)}`;
    body.max_output_tokens = value;
    return null;
  },
};

/** The rules of each format the transform edits. */
const RULES = { "chat-completions": APPLY, responses: APPLY_RESPONSES };

/**
 * Apply the well-known fields to a request body, in the order the fields hold them, so a field set later in a
 * request wins over one set earlier.
 * @param {Record<string, unknown>} body  the parsed request; changed in place
 * @param {Record<string, unknown>} fields  what features set for this request; other keys are ignored
 * @param {{ format: "chat-completions" | "responses" | null, api?: string }} route  the request's format
 *   (`requestFormat`), null for one the gateway does not rewrite; `api`, the route's protocol, names it then
 * @returns {{ body: Record<string, unknown>, dropped: { field: string, reason: string }[] }}
 */
export function applyRequestFields(body, fields, { format, api = "openai" }) {
  const dropped = [];
  const drop = (field, reason) => dropped.push({ field, reason });
  const rules = RULES[format] ?? null;
  for (const [field, value] of Object.entries(fields ?? {})) {
    if (!Object.hasOwn(APPLY, field) || value === undefined) continue;
    if (!rules) {
      // No limit on the reply asks for nothing: such a format keeps the adapter's, which it may require.
      if (field === "maxTokens" && value === null) continue;
      drop(field, `the provider speaks "${api}", a format the gateway does not rewrite`);
      continue;
    }
    const reason = rules[field](body, value, drop);
    if (reason) drop(field, reason);
  }
  return { body, dropped };
}

/** Whether a request's fields hold any field this transform applies. */
function hasRequestFields(fields) {
  return isObject(fields) && REQUEST_FIELDS.some((field) => fields[field] !== undefined);
}

/** The gateway transform. Compile puts it first among a node's transforms. */
export const requestFieldsTransform = {
  id: "request-fields",
  applies: (context) => hasRequestFields(context.fields),
  request(body, context) {
    const { dropped } = applyRequestFields(body, context.fields, { format: requestFormat(context), api: context.api });
    for (const { field, reason } of dropped) context.note?.(droppedText(field, reason));
    return body;
  },
};
