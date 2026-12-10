// The project-instructions feature: the instruction files of the environment folder (AGENTS.md and its kin) and the
// harness's global instructions, told to each agent in its preset's wording. Only files inside the environment
// folder are read; instruction files in a user's home are not (the global instructions take their place). The rules
// and texts are rules.mjs; plugin.mjs applies them in each agent's preset.
import { placementOf } from "../nudges/notices.mjs";
import { promptStyleOf } from "../system-prompt-assembly/style.mjs";
import { CHAINS, NESTED } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "project-instructions",
  title: "Project instructions",
  summary: "The environment's instruction files, such as AGENTS.md, and the harness's global instructions, told to each agent.",
  options: [
    {
      id: "instructionFiles",
      kind: "list",
      maxItems: 16,
      maxLength: 128,
      label: "Instruction file names",
      help: "The names of instruction files, in order of preference, looked for in the environment folder and, for nested instructions, in its subfolders. Empty reads none.",
      presets: {
        littlewhale: ["AGENTS.md", "CLAUDE.md"],
        deepseek: ["AGENTS.md", "CLAUDE.md", "AGENTS.local.md", "CLAUDE.local.md"],
        kilo: ["AGENTS.md", "CLAUDE.md", "CONTEXT.md"],
        unsloth: ["AGENTS.md", "CLAUDE.md"],
      },
      from: { deepseek: "instructionFileCandidates, then localInstructionFileCandidates", kilo: "FILES in session/instruction.ts", unsloth: "AGENTS.md, then CLAUDE.md" },
    },
    {
      id: "instructionChain",
      kind: "select",
      advanced: true,
      label: "Files per folder",
      help: "Which of the named files load from one folder.",
      choices: [
        { id: "first-match", label: "The first that exists", help: "The earliest name in the list that the folder holds." },
        { id: "first-non-empty", label: "The first that is not empty", help: "The earliest name the folder holds with some text in it." },
        { id: "all-files", label: "Every one", help: "Every named file the folder holds; one whose text repeats an earlier one is left out." },
      ],
      presets: { littlewhale: "first-match", deepseek: "all-files", kilo: "first-match", unsloth: "first-non-empty" },
      from: { deepseek: "every existing candidate per directory", kilo: "first name found upward", unsloth: "first non-empty of AGENTS.md, CLAUDE.md" },
    },
    {
      id: "instructionsMaxBytes",
      kind: "number",
      min: 1024,
      max: 1048576,
      unlimited: true,
      advanced: true,
      label: "Instruction size limit (bytes)",
      help: "The most bytes of instructions an agent is told. Past it, the broadest files are left out and the last one is cut, with a note saying so. A small model follows a short file better.",
      presets: { littlewhale: 8192, deepseek: 65536, kilo: null, unsloth: 32768 },
      from: { deepseek: "maxBytes", kilo: "no limit", unsloth: "32 KiB per file" },
    },
    {
      id: "nestedInstructions",
      kind: "select",
      label: "Instructions in subfolders",
      help: "When the agent works on a file in a subfolder, the instruction files of the folders between it and the environment folder.",
      choices: [
        { id: "attach-to-read", label: "With the read result", help: "Added to the result of reading a file there, once per file per session." },
        { id: "next-request", label: "Before the next request", help: "A message before the next request, after a read, write, or edit there." },
        { id: "off", label: "Off", help: "Only the environment folder's instruction files." },
      ],
      presets: { littlewhale: "attach-to-read", deepseek: "next-request", kilo: "attach-to-read", unsloth: "off" },
      from: { deepseek: "dynamic instruction batches", kilo: "InstructionPrompt.resolve on read", unsloth: "none" },
    },
    {
      id: "globalInstructions",
      kind: "text",
      maxLength: 65536,
      label: "Global instructions",
      help: "Instructions every agent is told before the environment's files, in place of the instruction file in a user's home folder.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { deepseek: "~/.dsh/AGENTS.md", kilo: "~/.config/kilo/AGENTS.md", unsloth: "~/.unsloth/AGENTS.md" },
    },
  ],
  behaviors: [
    { id: "root-file-told", text: "The environment folder's AGENTS.md reaches the model before its first request, in the style's wording.", on: "scripted" },
    { id: "chain-rule", text: "With AGENTS.md and CLAUDE.md both present, first-match tells AGENTS.md alone, all-files both, and first-non-empty skips an empty AGENTS.md for CLAUDE.md.", on: "scripted" },
    { id: "outside-not-read", text: "An instruction file that is a link to a file outside the environment folder is not read.", on: "scripted" },
    { id: "budget-marker", text: "Instructions over the size limit are cut, and the text says what was cut.", on: "scripted" },
    { id: "nested-on-read", text: "Under attach-to-read, reading a file in a subfolder holding AGENTS.md adds that file's text to the read result, once.", on: "scripted" },
    { id: "nested-next-request", text: "Under next-request, after reading a file in a subfolder holding AGENTS.md, the next request carries a message with its text.", on: "scripted" },
    { id: "change-told", text: "Under DeepSeek Harness's wording, an instruction file changed between turns is told again as updated, and a removed one as removed.", on: "scripted" },
    { id: "global-first", text: "The global instructions come before the environment's files.", on: "scripted" },
    { id: "live-fact", text: "A live small model asked to do what the project's AGENTS.md alone describes does it.", on: "live" },
  ],
  /**
   * The row of each agent's preset.
   * @param {{ definition: object, options: { instructionFiles: string[], instructionChain: string, instructionsMaxBytes: number | null,
   *   nestedInstructions: string, globalInstructions: string }, paths: { environment: string } }} input
   */
  compile({ definition, options, paths }) {
    const names = options.instructionFiles ?? [];
    const global = options.globalInstructions ?? "";
    return {
      preset(agent) {
        if (!names.length && !global.trim()) return [];
        return [{
          id: "littlewhale-project-instructions",
          name: PLUGIN,
          config: {
            style: promptStyleOf(definition, agent),
            names,
            chain: CHAINS.includes(options.instructionChain) ? options.instructionChain : "first-match",
            maxBytes: options.instructionsMaxBytes ?? null,
            nested: NESTED.includes(options.nestedInstructions) ? options.nestedInstructions : "off",
            global,
            folder: paths.environment,
            placement: placementOf(definition),
          },
        }];
      },
    };
  },
};
