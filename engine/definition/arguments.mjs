// What a tool's arguments are, as its family declares them (`tools[]` in a family.mjs): which arguments name files
// or folders (`paths`), which name addresses (`urls`), which hold a command a shell runs (`commands`), and whether
// the tool changes nothing (`readOnly`); or, for a tool a feature registers as another name for a tool (an alias),
// that tool and the templates its arguments are filled from (`as`). A tool that only reads unless a call names a file
// for it to write, as a screenshot kept in a file, declares that argument in `writes`. This module checks those declarations, reads,
// from a call's arguments, the values each declared argument holds, and turns a call of a tool declared as another
// into the call it makes. It decides nothing about them: the environment and permission features do, from what it
// returns, so that no rule keeps a list of argument names of its own.
import { isAbsolute } from "node:path";

/**
 * How a path argument is read: `path` is the value as it is; `glob` is a glob pattern, whose fixed part before its
 * first wildcard is the folder it reaches; `patch` is a patch in the `*** Begin Patch` form, whose `*** Add File:`,
 * `*** Update File:`, `*** Delete File:`, and `*** Move to:` lines name the files it changes.
 */
export const PATH_FORMS = ["path", "glob", "patch"];

/** An argument's place in the arguments: names joined by dots, `[]` after a name that holds an array. */
const ARGUMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[\])?(\.[A-Za-z_][A-Za-z0-9_]*(\[\])?)*$/;

/** The lines of a patch that name a file it changes. */
const PATCH_PATH = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

/** The characters that start a glob pattern's wildcard part. */
const GLOB_MAGIC = /[*?[{]/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * One declared path argument in its long form.
 * @param {string | { arg: string, as?: string }} entry  `"file_path"`, `"files[].path"`, or `{ arg: "pattern", as: "glob" }`
 * @returns {{ arg: string, as: string }}
 */
export function pathSpec(entry) {
  return typeof entry === "string" ? { arg: entry, as: "path" } : { arg: entry.arg, as: entry.as ?? "path" };
}

/**
 * The string values a call gives at an argument's place, such as every `path` of `files[].path`.
 * @param {unknown} args
 * @param {string} arg
 * @returns {string[]}
 */
export function valuesAt(args, arg) {
  let values = [args];
  for (const part of arg.split(".")) {
    const many = part.endsWith("[]");
    const key = many ? part.slice(0, -2) : part;
    values = values.flatMap((value) => {
      if (!isObject(value)) return [];
      const inner = value[key];
      if (!many) return [inner];
      return Array.isArray(inner) ? inner : [];
    });
  }
  return values.filter((value) => typeof value === "string" && value !== "");
}

/**
 * The folder a glob pattern reaches: its fixed part before the first wildcard, or null when the pattern starts with
 * a wildcard and so stays in the folder it is searched from.
 * @param {string} pattern
 * @returns {string | null}
 */
export function globRoot(pattern) {
  const parts = pattern.split(/[\\/]/);
  const fixed = parts.findIndex((part) => GLOB_MAGIC.test(part));
  if (fixed < 0) return pattern;
  if (fixed === 0) return null;
  const root = parts.slice(0, fixed).join("/");
  return root || (isAbsolute(pattern) ? "/" : null);
}

/**
 * The files a patch changes, as written.
 * @param {string} patch
 * @returns {string[]}
 */
export function patchPaths(patch) {
  return [...patch.matchAll(PATCH_PATH)].map((match) => match[1].trim()).filter(Boolean);
}

/**
 * The paths a call names, as written: each declared path argument's values, a glob read as the folder it reaches,
 * a patch as the files it changes.
 * @param {{ paths?: (string | { arg: string, as?: string })[] } | undefined} tool  the tool's declaration
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
export function pathsOfCall(tool, args = {}) {
  const found = [];
  for (const entry of tool?.paths ?? []) {
    const { arg, as } = pathSpec(entry);
    for (const value of valuesAt(args, arg)) {
      if (as === "patch") found.push(...patchPaths(value));
      else if (as === "glob") {
        const root = globRoot(value);
        if (root !== null) found.push(root);
      } else found.push(value);
    }
  }
  return found;
}

/**
 * The addresses a call names.
 * @param {{ urls?: string[] } | undefined} tool
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
export function urlsOfCall(tool, args = {}) {
  return (tool?.urls ?? []).flatMap((arg) => valuesAt(args, arg));
}

/**
 * The commands a call gives a shell to run.
 * @param {{ commands?: string[] } | undefined} tool
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
export function commandsOfCall(tool, args = {}) {
  return (tool?.commands ?? []).flatMap((arg) => valuesAt(args, arg));
}

/**
 * A declaration as it holds for one call: a tool that only reads does change something when the call gives one of the
 * arguments it `writes` to.
 * @template {Declaration | undefined} T
 * @param {T} declaration
 * @param {Record<string, unknown>} [args]
 * @returns {T}
 */
export function declaredFor(declaration, args = {}) {
  if (!declaration?.readOnly || !declaration.writes?.some((arg) => valuesAt(args, arg).length)) return declaration;
  return { ...declaration, readOnly: false };
}

/** A placeholder of an argument template: `{name}`, an argument of the call the template is filled from. */
export const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_-]*)\}/g;

/** A template that is one placeholder and nothing else, whose value keeps its type. */
const WHOLE = /^\{([A-Za-z_][A-Za-z0-9_-]*)\}$/;

/**
 * Arguments filled from templates. A template that is one placeholder takes the call's value as it is, whatever its
 * type; a placeholder inside a longer text takes the value as text (JSON for an object); a value that is not a string
 * is a constant. An argument whose template names an argument the call left out is left out.
 * @param {Record<string, unknown>} templates  argument → template (a string) or a constant value
 * @param {Record<string, unknown>} args  the call's arguments
 * @returns {Record<string, unknown>}
 */
export function mapArguments(templates, args) {
  const given = isObject(args) ? args : {};
  const has = (parameter) => Object.hasOwn(given, parameter) && given[parameter] !== undefined;
  const out = {};
  for (const [argument, template] of Object.entries(templates)) {
    if (typeof template !== "string") {
      out[argument] = structuredClone(template);
      continue;
    }
    const whole = WHOLE.exec(template);
    if (whole) {
      if (has(whole[1])) out[argument] = structuredClone(given[whole[1]]);
      continue;
    }
    const named = [...template.matchAll(PLACEHOLDER)].map((match) => match[1]);
    if (!named.every(has)) continue;
    out[argument] = template.replace(PLACEHOLDER, (_, parameter) => (typeof given[parameter] === "string" ? given[parameter] : JSON.stringify(given[parameter])));
  }
  return out;
}

/**
 * What a tool declares about its arguments: the arguments that name paths, addresses and commands, and whether it
 * changes nothing; or, for a tool that is another name for a tool (an alias a feature registers), `as`: that tool,
 * and the templates its arguments are filled from (`mapArguments`).
 * @typedef {{ paths?: (string | { arg: string, as?: string })[], urls?: string[], commands?: string[], readOnly?: boolean, writes?: string[] } | { as: { tool: string, arguments: Record<string, unknown> } }} Declaration
 */

/**
 * The call a tool call is judged as: a call of a tool declared as another (`as`) is the call of that tool with the
 * arguments it receives, through every such step; any other call is itself. Its declaration is the judged tool's,
 * as it holds for this call (`declaredFor`), and none when the steps go round in a circle, so that a rule that fails
 * closed refuses it.
 * @param {Record<string, Declaration>} declarations  the declarations of the calling agent's tools, by name
 * @param {string} name
 * @param {Record<string, unknown>} args
 * @returns {{ name: string, args: Record<string, unknown>, declaration: Declaration | undefined }}
 */
export function callAsDeclared(declarations, name, args) {
  const seen = new Set();
  let call = { name, args };
  while (declarations[call.name]?.as) {
    if (seen.has(call.name)) return { ...call, declaration: undefined };
    seen.add(call.name);
    const { tool, arguments: templates } = declarations[call.name].as;
    call = { name: tool, args: mapArguments(templates, call.args) };
  }
  return { ...call, declaration: declaredFor(declarations[call.name], call.args) };
}

/**
 * What every tool of the families declares about its arguments, by tool id.
 * @param {{ tools: { id: string, paths?: unknown[], urls?: string[], commands?: string[], readOnly?: boolean }[] }[]} families
 * @returns {Record<string, { paths: (string | { arg: string, as?: string })[], urls: string[], commands: string[], readOnly: boolean }>}
 */
export function toolDeclarations(families = []) {
  const table = {};
  for (const family of families) {
    for (const tool of family.tools ?? []) {
      table[tool.id] = { paths: [...(tool.paths ?? [])], urls: [...(tool.urls ?? [])], commands: [...(tool.commands ?? [])], readOnly: tool.readOnly === true, ...(tool.writes ? { writes: [...tool.writes] } : {}) };
    }
  }
  return table;
}

/**
 * Everything wrong with what one tool declares about its arguments.
 * @param {{ id?: string, paths?: unknown, urls?: unknown, commands?: unknown, readOnly?: unknown, writes?: unknown }} tool
 * @param {string} path  where the tool is, such as `tools[2]`
 * @returns {{ path: string, message: string }[]}
 */
export function problemsOfArguments(tool, path) {
  const problems = [];
  const name = JSON.stringify(tool.id);
  const place = (value) => typeof value === "string" && ARGUMENT.test(value);
  if (tool.paths !== undefined) {
    if (!Array.isArray(tool.paths)) problems.push({ path: `${path}.paths`, message: `The paths of tool ${name} must be an array of argument names, such as ["file_path", "files[].path"].` });
    else {
      tool.paths.forEach((entry, at) => {
        const spec = typeof entry === "string" || isObject(entry) ? pathSpec(entry) : null;
        if (!spec || !place(spec.arg)) problems.push({ path: `${path}.paths[${at}]`, message: `Path argument ${JSON.stringify(entry)} of tool ${name} must be an argument's place, such as "file_path" or "files[].path", or { arg, as }.` });
        else if (!PATH_FORMS.includes(spec.as)) problems.push({ path: `${path}.paths[${at}].as`, message: `Path argument ${JSON.stringify(spec.arg)} of tool ${name} is read as ${JSON.stringify(spec.as)}. Use one of ${PATH_FORMS.join(", ")}.` });
      });
    }
  }
  for (const key of ["urls", "commands", "writes"]) {
    if (tool[key] === undefined) continue;
    if (!Array.isArray(tool[key]) || !tool[key].every(place)) {
      problems.push({ path: `${path}.${key}`, message: `The ${key} of tool ${name} must be an array of argument places, such as ["url"].` });
    }
  }
  if (tool.readOnly !== undefined && typeof tool.readOnly !== "boolean") problems.push({ path: `${path}.readOnly`, message: `readOnly of tool ${name} must be true or false.` });
  return problems;
}
