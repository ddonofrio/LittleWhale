// The edit-feedback feature: after a tool changes a file, formatters may run on it, and a language server's errors
// for it (and, after a write, for a few other files) are added to the tool's result, so a model sees its own mistake
// at once. The rules are rules.mjs; plugin.mjs applies them after each call of a tool that changes files, as the
// families declare them (definition/arguments.mjs).
import { toolDeclarations } from "../../definition/arguments.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { changingTools, MAX_OTHER_FILES, MAX_PER_FILE } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The options each agent may set apart. */
export const PER_AGENT = ["formatAfterEdit", "diagnosticsAfterEdit", "maxDiagnosticsPerFile", "maxOtherFiles"];

const WHEN_DIAGNOSTICS = { option: "diagnosticsAfterEdit", is: [true] };

export default {
  id: "edit-feedback",
  title: "Edit feedback",
  summary: "After a file changes, formatters may run on it and a language server's errors are added to the tool's result.",
  options: [
    {
      id: "formatAfterEdit",
      kind: "select",
      perAgent: true,
      label: "Format after edits",
      help: "Whether a formatter runs on a file after a tool changes it. Off by default: reformatting a file under the model breaks the text its next edit quotes.",
      choices: [
        { id: "off", label: "Off", help: "No formatter runs." },
        { id: "detected", label: "Detected", help: "The formatters Kilo Code knows run when their program, and the project file they need, are found." },
        { id: "custom", label: "Custom", help: "The formatters listed below run on the files whose extensions they name." },
      ],
      presets: { littlewhale: "off", deepseek: "off", kilo: "off", unsloth: "off" },
      from: { deepseek: "none", kilo: "formatter (off by default; true turns on the built-ins, an object lists custom ones)", unsloth: "none" },
    },
    {
      id: "formatters",
      kind: "rules",
      maxItems: 64,
      label: "Formatters",
      help: "Formatters for the custom choice, run one after another on each file whose extension they list. $FILE in the command is the file's path.",
      when: { option: "formatAfterEdit", is: ["custom"] },
      fields: [
        { id: "name", kind: "text", maxLength: 64, label: "Name", help: "A name for the formatter, used in warnings." },
        { id: "command", kind: "list", maxItems: 64, maxLength: 1024, label: "Command", help: "The program and its arguments, such as prettier, --write, $FILE." },
        { id: "extensions", kind: "list", maxItems: 64, maxLength: 32, label: "Extensions", help: "The extensions of the files it formats, such as .ts." },
        { id: "env", kind: "list", maxItems: 64, maxLength: 1024, label: "Environment", help: "NAME=value entries the formatter gets." },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "none", kilo: "formatter.<name>: { command, extensions, environment }", unsloth: "none" },
    },
    {
      id: "diagnosticsAfterEdit",
      kind: "toggle",
      perAgent: true,
      label: "Language-server errors after edits",
      help: "Whether a language server's errors for a changed file are added to the tool's result. A compiler's errors are the cheapest correction a small model gets. Needs a language server for the file's language.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "none (dsh-lsp answers queries only)", kilo: "lsp (off by default)", unsloth: "none" },
    },
    {
      id: "languageServers",
      kind: "rules",
      maxItems: 32,
      label: "Language servers",
      help: "Language servers besides the ones found on the PATH (typescript-language-server, pyright-langserver, gopls, rust-analyzer, clangd). A server with the id of a found one replaces it.",
      when: WHEN_DIAGNOSTICS,
      fields: [
        { id: "id", kind: "text", maxLength: 64, label: "Id", help: "A name for the server, such as typescript." },
        { id: "command", kind: "text", maxLength: 1024, label: "Command", help: "The program that starts the server, talking LSP over its standard input and output." },
        { id: "args", kind: "list", maxItems: 64, maxLength: 1024, label: "Arguments", help: "The program's arguments, such as --stdio." },
        { id: "extensions", kind: "list", maxItems: 64, maxLength: 32, label: "Extensions", help: "The extensions of the files it reads, such as .ts." },
        { id: "env", kind: "list", maxItems: 64, maxLength: 1024, label: "Environment", help: "NAME=value entries the server gets." },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "dsh-lsp-stdio servers", kilo: "lsp.<id>: { command, extensions, env }", unsloth: "none" },
    },
    {
      id: "maxDiagnosticsPerFile",
      kind: "number",
      min: 1,
      max: 200,
      perAgent: true,
      advanced: true,
      label: "Errors shown per file",
      help: "How many of a file's errors the result shows; the rest are counted.",
      when: WHEN_DIAGNOSTICS,
      presets: { littlewhale: MAX_PER_FILE, deepseek: MAX_PER_FILE, kilo: MAX_PER_FILE, unsloth: MAX_PER_FILE },
      from: { deepseek: "none", kilo: "MAX_PER_FILE (20)", unsloth: "none" },
    },
    {
      id: "maxOtherFiles",
      kind: "number",
      min: 0,
      max: 50,
      perAgent: true,
      advanced: true,
      label: "Other files shown after a write",
      help: "How many other files' errors a write's result shows, such as files that use what the write changed.",
      when: WHEN_DIAGNOSTICS,
      presets: { littlewhale: 3, deepseek: MAX_OTHER_FILES, kilo: MAX_OTHER_FILES, unsloth: MAX_OTHER_FILES },
      from: { deepseek: "none", kilo: "MAX_PROJECT_DIAGNOSTICS_FILES (5)", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "errors-after-edit", text: "An edit that introduces an error returns the tool's own text followed by \"LSP errors detected in this file, please fix:\" and the diagnostics block with the error line.", on: "scripted" },
    { id: "errors-capped", text: "A file with 25 errors shows 20 of them and \"... and 5 more\".", on: "scripted" },
    { id: "other-files", text: "A write that breaks other files adds \"LSP errors detected in other files:\" with at most maxOtherFiles of them.", on: "scripted" },
    { id: "no-server", text: "A file no language server reads gets the tool's plain result, without waiting for any server.", on: "scripted" },
    { id: "formatted-on-disk", text: "Under custom, a formatter listed for the file's extension rewrites the file on disk after the tool changed it.", on: "scripted" },
  ],
  /**
   * The root row of the plugin: the harness's values, each agent's, the tools that change files, the formatters and
   * servers.
   * @param {{ definition: { agents: { id: string, tools?: string[] }[] }, options: object, optionsFor: (agent: object) => object, paths: { environment: string }, families?: object[] }} input
   */
  compile({ definition, options, optionsFor, paths, families = [] }) {
    const pick = (values) => Object.fromEntries(PER_AGENT.map((id) => [id, values[id]]));
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), pick(optionsFor(agent))]));
    const any = Object.values(agents).some((entry) => entry.formatAfterEdit !== "off" || entry.diagnosticsAfterEdit) || options.formatAfterEdit !== "off" || options.diagnosticsAfterEdit;
    if (!any) return {};
    const declarations = toolDeclarations(families);
    return {
      root: [
        {
          id: "littlewhale-edit-feedback",
          name: PLUGIN,
          config: {
            folder: paths.environment,
            tools: Object.fromEntries(changingTools(declarations).map((id) => [id, declarations[id]])),
            harness: pick(options),
            agents,
            formatters: options.formatters ?? [],
            languageServers: options.languageServers ?? [],
          },
        },
      ],
    };
  },
};
