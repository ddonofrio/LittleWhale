// The secret-redaction feature: credentials in tool results are masked as `[redacted]` before a model reads them.
// What the configured patterns match is masked in each tool result in the runtime (plugin.mjs); the node's own
// provider keys, which only the host holds, are masked by the gateway in every request (gateway.mjs). The rule is
// rule.mjs.
import { providerKeysTransform } from "./gateway.mjs";
import { COMMON_PATTERNS, compilePatterns, invalidPatternNote, UNSLOTH_PATTERNS } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "secret-redaction",
  title: "Secret redaction",
  summary: "Credentials in tool results, the run's own provider keys among them, reach the model as [redacted].",
  options: [
    {
      id: "redactSecrets",
      kind: "toggle",
      label: "Mask credentials",
      help: "On: what the patterns below match in a tool result, and the run's provider keys wherever they appear in what a model is sent, become [redacted]. Off: a key a tool reads, such as one written in a file, reaches the model as it is.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none", kilo: "none for tool results (memory text is redacted before saving)", unsloth: "redact_studio_credentials on every tool result, streamed output included" },
    },
    {
      id: "redactPatterns",
      kind: "list",
      maxItems: 64,
      maxLength: 256,
      advanced: true,
      when: { option: "redactSecrets", is: [true] },
      label: "Credential patterns",
      help: "Regular expressions (JavaScript syntax, case-sensitive) of credential shapes to mask in tool results. The run's provider keys are masked whatever this list holds.",
      presets: { littlewhale: COMMON_PATTERNS, deepseek: [], kilo: [], unsloth: UNSLOTH_PATTERNS },
      from: { unsloth: "_STUDIO_API_KEY_RE: Studio API keys and desktop tokens" },
    },
  ],
  behaviors: [
    { id: "provider-key-masked", text: "A file in the environment holding the run's provider key, read with read, reaches the model with [redacted] in the key's place.", on: "scripted" },
    { id: "key-shape-masked", text: "A shell command printing ghp_ followed by 36 characters has it masked in its result.", on: "scripted" },
    { id: "split-output-masked", text: "A key a command prints in two separate writes is masked whole.", on: "scripted" },
    { id: "off-verbatim", text: "With masking off, a tool result holding a key reaches the model verbatim.", on: "scripted" },
  ],
  /**
   * The root row that masks patterns in tool results, and the gateway transform that masks the provider keys; nothing when off.
   * @param {{ options: { redactSecrets: boolean, redactPatterns: string[] } }} input
   */
  compile({ options }) {
    if (!options.redactSecrets) return {};
    const notes = compilePatterns(options.redactPatterns).invalid.map(invalidPatternNote);
    return {
      root: [{ id: "littlewhale-secret-redaction", name: PLUGIN, config: { patterns: [...options.redactPatterns] } }],
      gateway: [providerKeysTransform],
      notes,
    };
  },
};
