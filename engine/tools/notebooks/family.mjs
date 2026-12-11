// The notebooks family: Kilo Code's `notebook_read`, `notebook_edit`, and `notebook_execute`, which read, edit, and
// run the cells of a Jupyter notebook. Kilo asks VS Code's editor to do the work; the family's plugin (plugin.mjs)
// does it on the `.ipynb` file, and runs cells in a Jupyter kernel it starts. `notebook_execute` needs Jupyter on
// the machine (`jupyter` on the PATH), so it is not offered where there is none.
/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The program whose presence says Jupyter is installed. */
export const JUPYTER = "jupyter";

export default {
  id: "notebooks",
  title: "Notebooks",
  tools: [
    {
      id: "notebook_read", paths: ["path"], urls: [], commands: [], readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // include_outputs: the outputs a run saved, text and errors only.
        { id: "outputs", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A missing file, a file that is not a notebook.
        { id: "failure", on: "scripted" },
        // A notebook outside the environment, refused by the environment feature.
        { id: "boundary", on: "scripted" },
        // A result past 20,000 characters becomes Kilo's preview.
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "notebook_edit", paths: ["path"], urls: [], commands: [], readOnly: false,
      classes: [
        { id: "valid", on: "scripted" },
        // action create: a new empty notebook and its first revision.
        { id: "create", on: "scripted" },
        // action delete, and replace.
        { id: "delete", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A stale revision, an index out of range, a notebook already there.
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "notebook_execute", paths: ["path"], urls: [], commands: [], readOnly: false,
      needs: { binary: JUPYTER },
      classes: [
        // Run against a stand-in kernel host that speaks kernel.py's protocol, as this machine may have no Jupyter.
        { id: "valid", on: "scripted" },
        // A second run sees the first run's variables.
        { id: "kernel-state", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A stale revision, a markdown cell, a kernel that cannot start.
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "unavailable", on: "scripted" },
        // A real Jupyter installation's in-process kernel runs a cell (kernel.py), see the README.
        { id: "jupyter", on: "manual" },
        // A cell past the 9-minute limit is stopped, see the README.
        { id: "limits", on: "manual" },
        // Needs a machine with Jupyter, see the README.
        { id: "live", on: "manual" },
      ],
    },
  ],
  /**
   * The row of one agent's preset that registers the notebook tools it has.
   * @param {{ tools: string[], paths: { environment: string } }} input
   */
  compile({ tools, paths }) {
    return {
      preset: [{ id: "littlewhale-notebooks", name: PLUGIN, config: { environment: paths.environment, tools: [...tools] } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};

