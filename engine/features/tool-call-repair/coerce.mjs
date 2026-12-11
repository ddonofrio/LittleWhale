// Typing a tool call's argument values by the tool's JSON Schema: a value that arrived as text ("true", "42",
// "[1, 2]") becomes the boolean, number, array, or object its property declares. Text formats that carry values as
// raw text (XML parameters) need it to call a tool correctly; healing uses it on model-written JSON. A schema the
// rule cannot read with certainty (composition, references, unions of several types) leaves its value as it is.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/tool_loop_controller.py
// (`coerce_arguments_by_schema`, `_coerce_by_property`, `_read_schema`, `_coerce_declared_value`, `_coerce_container`).
// Python's `ast.literal_eval` fallback is the relaxed JSON reading here (single quotes, True/False/None).
import { repairBrackets, strictJson, strictify } from "./json.mjs";

/** Keywords followed to find a declaration; `nullable` is OpenAPI 3.0's spelling of a union with null. */
const READ_KEYWORDS = new Set(["type", "nullable", "properties", "items", "prefixItems", "additionalItems", "additionalProperties"]);

/** Annotations and constraints that only reject, and so cannot move a declaration out of reach. */
const INERT_KEYWORDS = new Set([
  "title", "description", "default", "examples", "example", "deprecated", "readOnly", "writeOnly", "format", "$comment", "$schema", "$id",
  "$anchor", "$defs", "definitions", "enum", "const", "required", "dependentRequired", "minimum", "maximum", "exclusiveMinimum",
  "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "pattern", "minItems", "maxItems", "uniqueItems", "minContains", "maxContains",
  "minProperties", "maxProperties",
]);
const UNION_KEYWORDS = new Set(["anyOf", "oneOf"]);
const TYPES = new Set(["array", "boolean", "integer", "null", "number", "object", "string"]);

/** A schema is model-facing data, so its nesting is not trusted to be shallow (Unsloth `_MAX_SCHEMA_DEPTH`). */
const MAX_SCHEMA_DEPTH = 8;

/** Words read as booleans; "0" and "1" are left out, since a native 0 arrives already typed. */
const TRUE_WORDS = new Set(["true", "yes"]);
const FALSE_WORDS = new Set(["false", "no"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const readable = (spec) => isObject(spec) && Object.keys(spec).every((key) => READ_KEYWORDS.has(key) || INERT_KEYWORDS.has(key) || UNION_KEYWORDS.has(key));

/**
 * What a property's schema declares: the schema to descend with, its one non-null type, and whether null is
 * allowed; `spec: null` when the schema cannot be read with certainty.
 * @param {unknown} spec
 * @returns {{ spec: object | null, declared: string | null, nullable: boolean }}
 */
export function readSchema(spec) {
  const none = { spec: null, declared: null, nullable: false };
  if (!readable(spec)) return none;
  const unions = Object.keys(spec).filter((key) => UNION_KEYWORDS.has(key));
  if (unions.length && (unions.length > 1 || Object.keys(spec).some((key) => READ_KEYWORDS.has(key)))) return none;
  const kind = spec.type;
  let chosen = spec;
  let named;
  if (typeof kind === "string") named = [kind];
  else if (Array.isArray(kind)) named = [...kind];
  else if (unions.length) {
    const branches = spec[unions[0]];
    if (!Array.isArray(branches) || !branches.length) return none;
    named = [];
    for (const branch of branches) {
      const name = readable(branch) ? branch.type : undefined;
      if (typeof name !== "string" || Object.keys(branch).some((key) => UNION_KEYWORDS.has(key))) return none;
      named.push(name);
      if (name !== "null") chosen = branch;
    }
  } else if (kind === undefined) return { spec, declared: null, nullable: false };
  else return none;
  if (!named.length || !named.every((name) => typeof name === "string" && TYPES.has(name))) return none;
  if (chosen.nullable === true) named.push("null");
  const rest = named.filter((name) => name !== "null");
  if (rest.length > 1 || (!rest.length && !named.includes("null"))) return none;
  return { spec: chosen, declared: rest[0] ?? null, nullable: named.includes("null") };
}

/** Whether a value is the container wanted and survives a JSON round trip unchanged. */
function usable(value, want) {
  if (want === "array" ? !Array.isArray(value) : !isObject(value)) return false;
  try {
    return JSON.stringify(JSON.parse(JSON.stringify(value))) === JSON.stringify(value);
  } catch {
    return false;
  }
}

/** A text as the container its property declares, or the text when it reads as none. */
function coerceContainer(text, want, repair) {
  const strict = strictJson(text);
  if (usable(strict, want)) return strict;
  const relaxed = strictify(text.trim());
  const literal = relaxed === null ? undefined : strictJson(relaxed);
  if (usable(literal, want)) return literal;
  const repaired = repair ? repairBrackets(text) : undefined;
  return usable(repaired, want) ? repaired : text;
}

/** A text as the scalar or container its property declares, or the text when it reads as none. */
function coerceDeclared(text, declared, repair) {
  const stripped = text.trim();
  if (declared === "boolean") {
    const lowered = stripped.toLowerCase();
    if (TRUE_WORDS.has(lowered)) return true;
    if (FALSE_WORDS.has(lowered)) return false;
  } else if (declared === "integer" || declared === "number") {
    if (/^[+-]?\d+$/.test(stripped)) {
      const whole = Number(stripped);
      if (Number.isSafeInteger(whole)) return whole;
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(stripped)) {
      const number = Number(stripped);
      if (Number.isFinite(number) && (declared === "number" || Number.isInteger(number))) return number;
    }
  } else if (declared === "array" || declared === "object") return coerceContainer(text, declared, repair);
  return text;
}

/** One value typed by its property's schema, descending into objects and arrays. */
function coerceValue(value, spec, depth, repair) {
  if (depth >= MAX_SCHEMA_DEPTH) return value;
  const read = readSchema(spec);
  if (read.spec === null) return value;
  const { declared, nullable } = read;
  if (typeof value === "string") {
    if (declared === "string") return value;
    if (nullable && value.trim().toLowerCase() === "null") return null;
    if (declared === null) return value;
    value = coerceDeclared(value, declared, repair);
  }
  if (declared === "object" && isObject(value)) {
    const nested = isObject(read.spec.properties) ? read.spec.properties : {};
    const extra = isObject(read.spec.additionalProperties) ? read.spec.additionalProperties : undefined;
    if (Object.keys(nested).length || extra) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, coerceValue(item, Object.hasOwn(nested, key) ? nested[key] : extra, depth + 1, repair)]));
    }
  } else if (declared === "array" && Array.isArray(value)) {
    const { items } = read.spec;
    const prefix = Array.isArray(items) ? items : read.spec.prefixItems;
    if (Array.isArray(prefix)) {
      const rest = Array.isArray(items) ? read.spec.additionalItems : items;
      return value.map((item, index) => coerceValue(item, index < prefix.length ? prefix[index] : rest, depth + 1, repair));
    }
    if (isObject(items)) return value.map((item) => coerceValue(item, items, depth + 1, repair));
  }
  return value;
}

/**
 * Argument values typed by the tool's declared properties. `repair` also repairs the brackets of a container
 * value, which healing turns on.
 * @param {Record<string, unknown>} args
 * @param {Record<string, unknown> | undefined} properties  the tool's `parameters.properties`
 * @param {{ repair?: boolean }} [options]
 * @returns {Record<string, unknown>}
 */
export function coerceArguments(args, properties, { repair = false } = {}) {
  if (!isObject(properties) || !Object.keys(properties).length) return { ...args };
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, coerceValue(value, properties[key], 0, repair)]));
}
