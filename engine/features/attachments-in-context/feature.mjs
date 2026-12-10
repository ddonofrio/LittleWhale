// The attachments-in-context feature: files given to an agent with a message (`node.send({ files })`) and long pasted
// text enter its context as text, inline in a wrapper, with a note naming where the whole file is saved, or as the
// note alone; an attachment too long for the window is cut to the lines that fit. The rules are rules.mjs; plugin.mjs
// renders the messages before they enter.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "attachments-in-context",
  title: "Attachments in context",
  summary: "How files and long pasted text given with a message enter an agent's context, and how one too long is cut.",
  options: [
    {
      id: "attachmentDelivery",
      kind: "select",
      perAgent: true,
      label: "How attached files are given",
      help: "Each attached file is saved in the folder's attachments folder. The agent reads its text inline, the text after a note naming where the file is, or only that note, and reads the file with its tools.",
      choices: [
        { id: "inline", label: "Inline", help: "The file's text, in an <attachment> wrapper." },
        { id: "pathNote", label: "Path only", help: "A note naming the file's path and the read tool; no text." },
        { id: "inlineWithPathNote", label: "Inline with its path", help: "The note, then the text: the model can answer from it and still read the file when it was cut." },
      ],
      presets: { littlewhale: "inlineWithPathNote", deepseek: "pathNote", kilo: "inline", unsloth: "inlineWithPathNote" },
      from: { deepseek: "file references by path", kilo: "files as message parts", unsloth: "attachment wrappers with the sandbox path note" },
    },
    {
      id: "pastedTextAsFileOverChars",
      kind: "number",
      min: 500,
      max: 1000000,
      unlimited: true,
      label: "Long text becomes a file over (characters)",
      help: "A message text longer than this is saved as a file and given as an attachment. No limit keeps every text inline.",
      presets: { littlewhale: 4000, deepseek: null, kilo: null, unsloth: 4000 },
      from: { unsloth: "PASTED_TEXT_DEFAULT_MIN_CHARS" },
    },
    {
      id: "cutOversizedAttachments",
      kind: "toggle",
      perAgent: true,
      label: "Cut attachments too long for the window",
      help: "When the prompt is over the budget, older messages' attachments shrink to the note naming their path and the newest message's to the whole lines that fit, with a note saying where the rest is.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "fit_oversized_attachments" },
    },
  ],
  behaviors: [
    { id: "inline-with-note", text: "Under inlineWithPathNote the message holds the note naming the file's path, then <attachment name=…> with the whole text, and the file is saved in the folder.", on: "scripted" },
    { id: "paste-as-file", text: "A message text longer than pastedTextAsFileOverChars is saved as a file and given as a <pasted_text name=… bytes=N> attachment.", on: "scripted" },
    { id: "newest-cut", text: "Over the budget, the newest message's attachment is cut to its first whole lines that fit, with the note that only its first K of T lines are above.", on: "scripted" },
    { id: "older-path-only", text: "Over the budget, an older message's attachment shrinks to the note naming its path.", on: "scripted" },
    { id: "cut-stable", text: "A cut message is the same in the next request.", on: "scripted" },
    { id: "path-note-only", text: "Under pathNote the request holds no attachment text, only the note naming its path.", on: "scripted" },
    { id: "wrapper-without-feature", text: "Without the feature, an attached file reaches the model inline in its wrapper.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-attachments-in-context", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), pastedTextAsFileOverChars: options.pastedTextAsFileOverChars } }] };
  },
};
