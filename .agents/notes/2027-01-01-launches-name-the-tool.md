# Launches name the tool, and leaving something again does not loop

With strict tools a server holds a model to the names of its tools. Mini Coder's lead was told to "Launch `mini-builder`", an agent's code where a tool's name is expected, so a small model that could no longer write it as a tool took another one, `leave_pending`, whose answer told it to go on and corrected nothing: one run repeated it 183 times ([issue 45](https://github.com/ddonofrio/LittleWhale/issues/45)).

- **The steps of the [lead's prompt](../../prompts/littlewhale/agents/mini-coder/mini-coder.md) that launch named the tool and its argument**: call `subagent` with `agent` `mini-builder`. The prompts of its collaborators already named the tool and were left as they were.
- **`subagent` declared `agent` with an `enum`** of the codes the caller may launch, in the order of its description ([plugin.mjs](../../engine/tools/agents/plugin.mjs)). It was added to the declaration alone, as the `required` mark of `agent` is: a call is checked against the schema without it, so an agent's id still launched, and a wrong name still got the refusal that lists the agents. The library goes on listing the parameter as a string, and its [end-to-end check](../../engine/e2e/library.e2e.mjs) names it as one that each run closes to its own values.
- **`leave_pending` kept an item once.** The same text, but for case and spacing, left again before the answer was delivered was neither added nor recorded, and the answer said that it was left already and to go on with the other tools ([smart-planner](../../engine/features/smart-planner/README.md)). With `blocks_task` the current task still ended as blocked, under the item as it was first left.

Left for later: seeing it on a server that honours `strict`.
