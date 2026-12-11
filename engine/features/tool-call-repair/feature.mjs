// The tool-call-repair feature: a tool name the model got slightly wrong is matched to the tool it means, broken
// argument JSON ends the turn, is reported to the model, or is healed, arguments cut off by the output limit never
// run and replay as a readable error, and calls without an id get one. The rules are rules.mjs (with json.mjs and
// coerce.mjs), the gateway transform transforms.mjs, and plugin.mjs reports unreadable and invalid arguments.
import { repairTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-call-repair",
  title: "Tool call repair",
  summary: "Tool names the model got slightly wrong, broken arguments, arguments cut off by the output limit, and missing call ids.",
  options: [
    {
      id: "repairToolNames",
      kind: "select",
      label: "Repair tool names",
      help: "What happens when the model calls a tool by a name the agent does not have. The repaired name is what the session log holds.",
      choices: [
        { id: "off", label: "Off", help: "The call fails with an unknown-tool error the model reads." },
        { id: "case", label: "Letter case", help: "A name that matches a tool once lowercased (Read for read) calls that tool." },
        { id: "fuzzy", label: "Close match", help: "A name that matches exactly one tool ignoring case and - against _ (read-file for read_file) calls it; never a tool that runs code, changes files, or comes from an MCP server, which must be named exactly. A page-reading name (web_fetch, fetch_url) with a URL calls web_search when that is the agent's tool." },
      ],
      presets: { littlewhale: "fuzzy", deepseek: "off", kilo: "case", unsloth: "fuzzy" },
      from: { deepseek: "none: UNKNOWN_TOOL error result", kilo: "experimental_repairToolCall: trim and lowercase", unsloth: "auto_heal_tool_calls: _canonical_tool_name and the web_fetch aliases" },
    },
    {
      id: "repairArguments",
      kind: "select",
      label: "Broken arguments",
      help: "What happens when a tool call's arguments are not valid JSON or break the tool's schema.",
      choices: [
        { id: "fail-turn", label: "End the turn", help: "Arguments that are not JSON end the turn with an error (MALFORMED_RESPONSE). Hard on small models, which often slip; this is DeepSeek Harness's behavior." },
        { id: "report", label: "Tell the model", help: "The call does not run; its result tells the model what is wrong and asks it to rewrite the input." },
        { id: "heal", label: "Repair", help: "Near-JSON is read (single quotes, Python literals, trailing commas), brackets are balanced, raw text is passed as a tool's one text argument, and values are typed by the tool's schema (\"true\" for a boolean). What still cannot be read is reported as above. Arguments cut off by the output limit are never repaired." },
      ],
      presets: { littlewhale: "heal", deepseek: "fail-turn", kilo: "report", unsloth: "heal" },
      from: { deepseek: "pi-ai throws MALFORMED_RESPONSE, which ends the turn", kilo: "InvalidArgumentsError: \"…Please rewrite the input so it satisfies the expected schema.\"", unsloth: "auto_heal_tool_calls: coerce_tool_arguments, relaxed_json, bracket repair" },
    },
  ],
  behaviors: [
    { id: "case-repair", text: "Under letter case, a call of READ runs read; READ_FILE, with no such tool, gets the unknown-tool error.", on: "scripted" },
    { id: "fuzzy-unique-match", text: "Under close match, a call of todo-write runs todo_write.", on: "scripted" },
    { id: "fuzzy-never-execution-class", text: "Under close match, a call of BASH is not sent to bash; it gets the unknown-tool error.", on: "scripted" },
    { id: "off-unknown-tool", text: "With repair off, a call of Read gets the unknown-tool error and the turn goes on.", on: "scripted" },
    { id: "fail-turn-ends", text: "Under end the turn, arguments {\"file_path\": \"a\" end the turn with the error MALFORMED_RESPONSE.", on: "scripted" },
    { id: "report-tells-model", text: "Under tell the model, the same arguments give an error result asking the model to rewrite the input, and the turn goes on.", on: "scripted" },
    { id: "heal-relaxed-json", text: "Under repair, arguments {'file_path': 'a.txt',} run as {\"file_path\":\"a.txt\"}.", on: "scripted" },
    { id: "heal-schema-types", text: "Under repair, \"5\" for an integer property runs as 5.", on: "scripted" },
    { id: "heal-single-string", text: "Under repair, raw text given to a tool with one required text argument runs as that argument.", on: "scripted" },
    { id: "heal-brackets", text: "Under repair, arguments whose brackets do not balance run with them balanced.", on: "scripted" },
    { id: "heal-irreparable-reported", text: "Under repair, arguments cut off before their end are reported to the model as under tell the model.", on: "scripted" },
    { id: "schema-violation-text", text: "Under tell the model and repair, arguments that break the tool's schema come back with Kilo Code's rewrite instruction.", on: "scripted" },
    { id: "cut-off-call-not-run", text: "An answer cut off by the output limit while writing a call runs no call; the call replays with a readable error object, and the user is told the calls were not run.", on: "scripted" },
    { id: "missing-id-filled", text: "A tool call the server sent without an id gets one, and runs.", on: "scripted" },
    { id: "native-call-untouched-live", text: "A live small model's own well-formed tool call runs as the model wrote it.", on: "live" },
  ],
  /**
   * The gateway transform, unless nothing is repaired, and the plugin's root row when arguments are reported or healed.
   * @param {{ options: { repairToolNames: "off" | "case" | "fuzzy", repairArguments: "fail-turn" | "report" | "heal" } }} input
   */
  compile({ options }) {
    const passive = options.repairToolNames === "off" && options.repairArguments === "fail-turn";
    return {
      root: options.repairArguments === "fail-turn" ? [] : [{ id: "littlewhale-tool-call-repair", name: PLUGIN, config: {} }],
      gateway: passive ? [] : [repairTransform(options)],
    };
  },
};
