// The read-before-edit feature: an agent may create a file without reading it, but may overwrite, edit, or delete
// one only after its session has read it, and only while the file is as it was read. One option, per agent. The rule
// is rule.mjs; plugin.mjs applies it to DeepSeek Harness's file tools.
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "read-before-edit",
  title: "Read before edit",
  summary: "A file must be read before it is overwritten, edited, or deleted, and read again when it changed since.",
  options: [
    {
      id: "requireReadBeforeEdit",
      kind: "toggle",
      perAgent: true,
      label: "Read before editing",
      help: "On: write may create a new file, but overwriting, editing, or deleting a file needs a read of it earlier in the session, and a file changed since that read must be read again. Keeps a small model from overwriting a file it never looked at. Reads are forgotten when a session is continued.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: false },
      from: {
        deepseek: "fs-observation-policy plugin, off in the base composition",
        kilo: "the edit tool's description asks for a read first; nothing enforces it",
        unsloth: "none",
      },
    },
  ],
  behaviors: [
    { id: "overwrite-needs-read", text: "A write over an existing file the session has not read is refused with the instruction to read it; after a read, the same write succeeds.", on: "scripted" },
    { id: "changed-since-read", text: "A write or an edit of a file a shell command changed after the read is refused until the file is read again.", on: "scripted" },
    { id: "create-without-read", text: "A write to a new path succeeds without a read.", on: "scripted" },
    { id: "write-after-delete", text: "A write of a file the session read, at a path that now holds nothing, creates the file, and the file may then be edited.", on: "scripted" },
    { id: "edit-after-delete", text: "An edit of a file the session read, at a path that now holds nothing, is refused with the words that the file no longer exists and that write creates it.", on: "scripted" },
    { id: "resume-forgets", text: "After a session is continued, an edit of a file read before is refused until it is read again.", on: "scripted" },
  ],
  /**
   * The root row of the plugin: the harness's value and each agent's.
   * @param {{ definition: { agents: { id: string }[] }, options: { requireReadBeforeEdit: boolean }, optionsFor: (agent: object) => { requireReadBeforeEdit: boolean } }} input
   */
  compile({ definition, options, optionsFor }) {
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), { on: optionsFor(agent).requireReadBeforeEdit }]));
    return { root: [{ id: "littlewhale-read-before-edit", name: PLUGIN, config: { on: options.requireReadBeforeEdit, agents } }] };
  },
};
