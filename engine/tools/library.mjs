// What the tool library (tools/, prompts/) says a model is given for each tool, and how that compares with what a
// model is given: a tool's description and parameter schema as they arrive in a request. The library's description
// is the body of the tool's prompt file, its front matter and "## Parameters" section left out; its parameters are
// the file's `parameters`, each nested field named by its path (`edits[].oldText`, `options.timeout`). A paragraph of
// the library's description that starts "The harness appends" stands for what the engine appends there in a run,
// such as the agents a subagent tool can launch, and `{{name}}` stands for what the engine interpolates. The Unreal
// toolsets, which a model reaches through an MCP server, are compared with the Python files that define them
// (`toolsetDifferences`). This module reads files and compares values; it opens no node: the end-to-end check that
// compares the library with real requests is engine/e2e/library.e2e.mjs.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** The paragraph that stands for text the engine appends in a run. */
const APPENDIX = /^The harness appends\b/;

/**
 * The description a prompt file gives: its body without front matter and without its "## Parameters" section.
 * @param {string} markdown
 * @returns {string}
 */
export function descriptionOf(markdown) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  return body.split(/\n## Parameters\b/)[0].trim();
}

/**
 * Every tool file of the library, by tool id: its library path (relative to tools/), its fields, and the
 * description its prompt file gives (null when it names none).
 * @param {string} [root]  the repository's root
 * @returns {Map<string, { path: string, tool: any, description: string | null }>}
 */
export function libraryEntries(root = ROOT) {
  const tools = join(root, "tools");
  const entries = new Map();
  const walk = (folder) => {
    for (const dirent of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, dirent.name);
      if (dirent.isDirectory()) walk(path);
      else if (dirent.name.endsWith(".json") && folder !== tools) {
        const tool = JSON.parse(readFileSync(path, "utf8"));
        const description = tool.prompt ? descriptionOf(readFileSync(join(root, "prompts", tool.prompt), "utf8")) : null;
        entries.set(tool.id, { path: relative(tools, path).split("\\").join("/"), tool, description });
      }
    }
  };
  walk(tools);
  return entries;
}

/**
 * A JSON Schema type as the library writes it: `string`, `"a" | "b"` for an enum, `array<string>`, `array<"a" | "b">`.
 * @param {any} schema
 * @returns {string}
 */
export function typeOf(schema = {}) {
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  const variants = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(variants)) return variants.map(typeOf).join(" | ");
  const type = Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type;
  if (type === "array" && schema.items) return `array<${typeOf(schema.items)}>`;
  return type ?? "";
}

/**
 * The JSON Schema of a library type, the inverse of `typeOf` for the types the library writes: `"a" | "b"` is a
 * string enum, `array<T>` an array of `T`, anything else a plain `type`.
 * @param {string} type
 * @returns {{ type: string, enum?: string[], items?: object }}
 */
export function schemaOfType(type) {
  const array = /^array<(.+)>$/.exec(type);
  if (array) return { type: "array", items: schemaOfType(array[1]) };
  if (/^"[^"]*"(?: \| "[^"]*")*$/.test(type)) return { type: "string", enum: [...type.matchAll(/"([^"]*)"/g)].map((match) => match[1]) };
  return { type };
}

/**
 * A parameter schema as the library lists it: one entry per property, a nested object's fields after it as
 * `<name>.<field>`, and an array of objects' fields as `<name>[].<field>`.
 * @param {any} schema  the tool's `parameters`, an object schema
 * @param {string} [prefix]
 * @returns {{ name: string, type: string, required: boolean, description: string }[]}
 */
export function flattenSchema(schema, prefix = "") {
  const list = [];
  const required = new Set(schema?.required ?? []);
  for (const [name, property] of Object.entries(schema?.properties ?? {})) {
    const path = `${prefix}${name}`;
    list.push({ name: path, type: typeOf(property), required: required.has(name), description: property.description ?? "" });
    if (property.properties) list.push(...flattenSchema(property, `${path}.`));
    else if (property.items?.properties) list.push(...flattenSchema(property.items, `${path}[].`));
  }
  return list;
}

/**
 * A library text as a regular expression source: the text itself, where `{{name}}` (an interpolation, as the prompt
 * library writes one) and a paragraph that starts "The harness appends" match any text.
 * @param {string} text
 * @returns {string}
 */
function pattern(text) {
  return text
    .trim()
    .split(/\n\n/)
    .map((paragraph) => (APPENDIX.test(paragraph) ? "[\\s\\S]*" : paragraph.split(/\{\{[^}]*\}\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\S]*?")))
    .join("\\n\\n");
}

/**
 * The parts of a library description: the text before its first `## ` heading, and each heading's section, which
 * the prompt library uses for text that changes with a condition (prompts/README.md).
 * @param {string} library
 * @returns {{ body: string, sections: string[] }}
 */
export function variantsOf(library) {
  const [body, ...rest] = library.split(/^## .*$/m);
  return { body: body.trim(), sections: rest.map((section) => section.trim()).filter(Boolean) };
}

/**
 * Whether a description a model received is the library's. Without conditions it is the same text, where `{{name}}`
 * and a paragraph that starts "The harness appends" stand for what the engine puts there. A description written as
 * conditions (prompts/README.md, "Prompt files") is matched by its text before the first heading, by one condition's
 * text, or by the text before the first heading followed by a sentence one of its conditions appends.
 * @param {string} received
 * @param {string} library
 * @returns {boolean}
 */
export function sameDescription(received, library) {
  const text = received.trim();
  const { body, sections } = variantsOf(library);
  const whole = (source) => new RegExp(`^${source}$`).test(text);
  if (body && whole(pattern(body))) return true;
  if (sections.some((section) => whole(pattern(section)))) return true;
  if (!body || !sections.length) return false;
  const match = new RegExp(`^${pattern(body)}`).exec(text);
  if (!match) return false;
  const tail = text.slice(match[0].length).trim();
  return !tail || sections.some((section) => section.includes(tail));
}

/**
 * Whether a parameter's description a model received is the library's, where `{{name}}` stands for what the engine
 * puts there (such as the modifier key of this platform).
 * @param {string} received
 * @param {string} library
 * @returns {boolean}
 */
export function sameText(received, library) {
  return new RegExp(`^${pattern(library)}$`).test(received.trim());
}

/**
 * The differences between a tool as models received it and its library entry, each a sentence. A tool may be
 * received several times, under different options: each time its description must be the library's and each of its
 * parameters must be the library's parameter of that name, and every parameter of the library must have been
 * received at least once. An option may thus withhold a parameter, but the library lists none the engine never sends.
 * @param {string} id
 * @param {{ name: string, description: string, parameters: any }[]} received  the tool in each request that had it
 * @param {{ path: string, tool: any, description: string | null } | undefined} entry  its library entry
 * @param {{ parameters?: boolean, closed?: string[] }} [compare]  `parameters: false` for a tool whose schema each call
 *   supplies; `closed`: the parameters each run closes to its own values, which the library lists as a string
 * @returns {string[]}
 */
export function differences(id, received, entry, { parameters = true, closed = [] } = {}) {
  if (!entry) return [`${id}: no library file has this id`];
  const found = new Set();
  const where = `${id} (${entry.path})`;
  const seen = new Set();
  for (const tool of received) {
    if (entry.description === null) found.add(`${where}: the library gives no description; the model reads ${JSON.stringify(tool.description)}`);
    else if (!sameDescription(tool.description ?? "", entry.description)) found.add(`${where}: the description differs`);
    if (!parameters) continue;
    if (tool.parameters?.type !== "object") found.add(`${where}: the parameters the model receives are not an object schema`);
    for (const parameter of flattenSchema(tool.parameters)) {
      seen.add(parameter.name);
      const own = (entry.tool.parameters ?? []).find((item) => item.name === parameter.name);
      if (!own) {
        found.add(`${where}: the model's parameter ${parameter.name} is not in the library`);
        continue;
      }
      const open = closed.includes(parameter.name) && own.type === "string" && /^"/.test(parameter.type);
      if (own.type !== parameter.type && !open) found.add(`${where}: ${parameter.name} is ${parameter.type} for the model, ${own.type} in the library`);
      if (Boolean(own.required) !== parameter.required) found.add(`${where}: ${parameter.name} is ${parameter.required ? "" : "not "}required for the model, ${own.required ? "" : "not "}in the library`);
      if (!sameText(parameter.description, own.description ?? "")) found.add(`${where}: ${parameter.name}'s description differs`);
    }
  }
  if (parameters && received.length) {
    for (const own of entry.tool.parameters ?? []) if (!seen.has(own.name)) found.add(`${where}: the library's parameter ${own.name} is never the model's`);
  }
  return [...found];
}

/** Python annotations as the library writes their types. */
const PYTHON_TYPES = { str: "string", float: "number", int: "integer", bool: "boolean", dict: "object", list: "array" };

/** A text with its whitespace collapsed, for comparing a docstring with the library's copy of it. */
const collapsed = (text) => text.replace(/\s+/g, " ").trim();

/**
 * The differences between an Unreal toolset's library entry and the Python file that defines it, each a sentence.
 * The model reaches such a toolset through the Unreal MCP server, whose toolset registry builds each tool's
 * description and schema from the Python signatures and docstrings inside the editor; the library keeps the class
 * docstring as its description's first part, a `## <tool>` section per tool (the docstring without its `Args:`, then
 * a `- <parameter>` line each, or `Parameters: none.`), and each parameter as `<tool>.<parameter>`.
 * @param {{ path: string, tool: any, description: string | null }} entry
 * @param {string} python  the toolset's Python file
 * @returns {string[]}
 */
export function toolsetDifferences(entry, python) {
  const found = [];
  const where = `${entry.tool.id} (${entry.path})`;
  const className = entry.tool.id.split(".").at(-1);
  const classDoc = new RegExp(`class ${className}\\([^)]*\\):\\s*"""([\\s\\S]*?)"""`).exec(python)?.[1];
  if (!classDoc) return [`${where}: the Python file defines no class ${className}`];
  const [body, ...rest] = (entry.description ?? "").split(/^## (.+)$/m);
  const sections = new Map();
  for (let index = 0; index < rest.length; index += 2) sections.set(rest[index].trim(), rest[index + 1] ?? "");
  if (collapsed(body) !== collapsed(classDoc)) found.push(`${where}: the description differs from the toolset's docstring`);
  const methods = [...python.matchAll(/@toolset_registry\.tool_call\s+@staticmethod\s+def (\w+)\(([^)]*)\)[^:]*:\s*"""([\s\S]*?)"""/g)];
  const library = entry.tool.parameters ?? [];
  const named = new Set();
  for (const [, method, signature, doc] of methods) {
    const [summary, argsAndAfter = ""] = doc.split(/^\s*Args:\s*$/m);
    const [argsBlock, ...after] = argsAndAfter.split(/^(?=\s*Returns:\s*$)/m);
    const args = new Map();
    let last = null;
    for (const line of argsBlock.split("\n")) {
      const arg = /^\s*(\w+): (.*)$/.exec(line);
      if (arg && !/^\s*Returns:/.test(line)) {
        last = arg[1];
        args.set(last, arg[2]);
      } else if (last && line.trim()) args.set(last, `${args.get(last)} ${line.trim()}`);
    }
    const section = sections.get(method);
    if (section === undefined) found.push(`${where}: the library has no section for the tool ${method}`);
    else {
      const prose = section.split("\n").reduce((kept, line) => {
        if (/^- /.test(line)) kept.skipping = true;
        else if (!/^\s/.test(line) || !line.trim()) kept.skipping = false;
        if (!kept.skipping && line.trim() !== "Parameters: none.") kept.lines.push(line);
        return kept;
      }, { lines: [], skipping: false }).lines.join("\n");
      if (collapsed(prose) !== collapsed(`${summary}\n${after.join("")}`)) found.push(`${where}: the section for ${method} differs from its docstring`);
    }
    for (const part of signature.split(",").map((item) => item.trim()).filter(Boolean)) {
      const [, name, annotation, fallback] = /^(\w+)(?:\s*:\s*([\w.]+))?(\s*=.*)?$/.exec(part) ?? [];
      const path = `${method}.${name}`;
      named.add(path);
      const own = library.find((item) => item.name === path);
      if (!own) {
        found.push(`${where}: the toolset's parameter ${path} is not in the library`);
        continue;
      }
      if (own.type !== (PYTHON_TYPES[annotation] ?? annotation)) found.push(`${where}: ${path} is ${annotation} in Python, ${own.type} in the library`);
      if (Boolean(own.required) !== !fallback) found.push(`${where}: ${path} is ${fallback ? "not " : ""}required in Python`);
      if (collapsed(own.description ?? "") !== collapsed(args.get(name) ?? "")) found.push(`${where}: ${path}'s description differs from its docstring`);
    }
  }
  for (const own of library) if (!named.has(own.name)) found.push(`${where}: the library's parameter ${own.name} is no parameter of the toolset`);
  for (const name of sections.keys()) {
    if (name !== "Notes" && !methods.some(([, method]) => method === name)) found.push(`${where}: the library's section ${name} is no tool of the toolset`);
  }
  return found;
}
