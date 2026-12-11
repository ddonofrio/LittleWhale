# Add python, notebooks, and repository tools to the engine

Three sets of tools of [Little Whale Harness](../../engine/README.md), each ported from another project.

- **`python`**, in the family [`code`](../../engine/tools/code/README.md), from Unsloth Studio: a script in the session's working folder, a packages folder per session, Studio's time-out and result texts. The process runs through the engine's sandbox with the variables and limits the engine gives processes, and its code is screened where the shell's policy screens the agent. Files a run creates reach the client as a `show` event.
- **[`notebooks`](../../engine/tools/notebooks/README.md)**, from Kilo Code: `notebook_read`, `notebook_edit`, and `notebook_execute` work on the `.ipynb` file itself, with Kilo's parameters, limits, and result shapes. Cells run in the kernel's in-process form, which needs no socket and so works under the sandbox's network rules. `notebook_execute` is offered only where Jupyter is installed; the classes that need the real one are manual, with their steps in the README.
- **[`repos`](../../engine/tools/repos/README.md)**, from Kilo Code: `repo_clone` and `repo_overview`. Clones are kept inside the environment, so an agent reads them under the environment's rules; git runs through the sandbox and the egress proxy, and the remote's host must pass the website policy.
