// The memory family: the swarm's episodic memory (`memory_read`, `memory_write`, `memory_delete`) and the other
// agents' conversations (`read_context`, `write_context`, `read_compacted_context`, `write_compacted_context`,
// `reset_context`, `read_dialogue`). The family's plugin (plugin.mjs) registers them in the agent's preset; the
// swarm-shared-state feature keeps the memory and hands contexts over. A swarm's access table decides which of the
// tools its agents get (features/swarm-shared-state/access.mjs); a tool withheld is left out with a note.
import { accessRefusal } from "../../features/swarm-shared-state/access.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const VALID = { id: "valid", on: "scripted" };
const LIVE = { id: "live", on: "live" };
const FAILURE = { id: "failure", on: "scripted" };
/** A tool the swarm's table does not give the agent is not offered, and a note says why. */
const BOUNDARY = { id: "boundary", on: "scripted" };

export default {
  id: "memory",
  title: "Shared memory",
  tools: [
    // absent: a key the memory does not hold, answered with the keys it holds.
    { id: "memory_read", when: "its swarm gives it Read access to Episodic Memory", readOnly: true, classes: [VALID, { id: "absent", on: "scripted" }, BOUNDARY, LIVE] },
    { id: "memory_write", when: "its swarm gives it Write access to Episodic Memory", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, BOUNDARY, LIVE] },
    // absent: a key the memory does not hold, answered as done; failure: an empty key.
    { id: "memory_delete", when: "its swarm gives it Write access to Episodic Memory", classes: [VALID, { id: "absent", on: "scripted" }, FAILURE, LIVE] },
    // compact-first: a context that fits only once the reader's own conversation is compacted.
    { id: "read_context", when: "its swarm gives it Read access to Full Context", readOnly: true, classes: [VALID, FAILURE, { id: "limits", on: "scripted" }, { id: "compact-first", on: "scripted" }, LIVE] },
    { id: "write_context", when: "its swarm gives it Write access to Full Context", classes: [VALID, FAILURE, LIVE] },
    { id: "read_compacted_context", when: "its swarm gives it Read access to Compacted Context", readOnly: true, classes: [VALID, LIVE] },
    { id: "write_compacted_context", when: "its swarm gives it Write access to Compacted Context", classes: [VALID, LIVE] },
    { id: "reset_context", when: "its swarm gives it Write access to Full Context or to Compacted Context", classes: [VALID, FAILURE, LIVE] },
    { id: "read_dialogue", when: "its swarm gives it Read access to Dialogue", readOnly: true, classes: [VALID, FAILURE, BOUNDARY, LIVE] },
  ],
  /**
   * The family's row in one agent's preset, and a note for each tool its swarm withholds.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[] }} input
   */
  compile({ definition, agent, tools }) {
    const notes = [];
    const offered = [];
    for (const id of tools) {
      const reason = accessRefusal(definition, agent, id);
      if (reason) notes.push(`The tool ${id} is not offered to ${agent.name}: ${reason}.`);
      else offered.push(id);
    }
    if (!offered.length) return { notes };
    return {
      preset: [{ id: "littlewhale-memory-tools", name: PLUGIN, config: { tools: offered } }],
      surface: Object.fromEntries(offered.map((id) => [id, { from: id }])),
      notes,
    };
  },
};
