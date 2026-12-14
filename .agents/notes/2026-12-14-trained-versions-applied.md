# A trained version applied when a run's node opens

A training's version was made to apply to runs, through [`web/trained-versions.mjs`](../../web/trained-versions.mjs), which [`web/run-nodes.mjs`](../../web/run-nodes.mjs) calls when a harness node opens. A person's runs and a training's runs open through this one path, so what was measured is what runs.

- For each agent of the node's swarms, `runsOn` resolved the model it runs on the way `harnessDefinition` resolves it: its own first model; otherwise the workflow's model; otherwise, for an agent that is only ever launched, the harness's subagent model. Its vendor came from the provider's listing when the model lacked one. `applyTrainings` looked up the training of the workflow, the agent and that model's key (`modelKey`) in the index it was given. When a training was found, its version was applied with `applyVersion` to copies of the items, and the saved items were left unchanged. On any other model nothing is found, and the agent runs as it is.
- A version was refused, with a warn note giving its sentences, in four cases:
  - its entry had problems, such as a kept version that is gone;
  - `checkVersion` refused it against the tool library, for example a tool path the library no longer holds;
  - `checkApplied` refused it, using M6's `toAgentFields` and `optionProblems` with the engine;
  - the engine refused the definition it makes. The node then opens on the agents as they are.

  Each version that applied added an info note: "<agent> runs as trained for <model> (training "<name>").". A warn note gives each problem's first clause only (`refusalNote`): what is wrong and in which file, without the adjuster's instructions (such as where the place's agents are listed, or the engine's "Set it in options instead.").
- `applyTrainings` returns `refused` beside `applied`: each refused training with its sentences in full. `createRunNodes` takes `onTrainings(runId, nodeId, {applied, refused})`, told every time a node opens and before `onSession`, so a training's run can check that its candidate applied before it counts the run. A version the engine refuses at open moves from `applied` to `refused`.
- Several trainings in one node compose. Each version brings only what it changes of the place as given: the place options whose values differ from the harness's, the launches it adds or drops, and the swarm's `parallel` and `serial` where it sets them otherwise. What the trainings before it applied stays. A version that sets one of these to a value other than the one a training applied before it set is refused, with a warn note naming that training. The tool that launches is given to the trained agent only when its own version launches.
- A board's run lays the board's options (`boardHarness`, `web/runs-api.mjs`) over the harness again after the versions are applied. Version 0 holds every option of the saved harness, so without this a trained board team would get back the harness's `pastedTextAsFileOverChars` that the board sets to no limit.
- `finish` gave the version's reasoning effort and sampling to the model the trained agent runs on, and to its helpers, in the definition only, so other agents on the same model keep theirs. When the trained agent had no model of its own, its copy was given the model it runs on, so the definition holds that model for it and its helpers.
- `trainingsThatApply(home, items)` was added for the server. It builds the store's index (`trainingIndex`) over the saved items the node opens on, and reads each training's kept version from `versions/<summary.best>/`. `toolLibrary()` gives every tool's path and id.
- A run was given a memory scope of its own: `prepare` takes `run.memoryScope ?? run.board?.id ?? null`. The listings fetched for a node now also include the provider of the harness's subagent model.

The fingerprint was left to the index, not recomputed in `applyTrainings`. A board's run opens its harness with the board's options over it (`boardHarness`), so a fingerprint taken over the opened items would never match the one taken over the saved items at Train. The server builds the index from the same saved items the node opens on.

For a training's run, the `trainings` given to the node are the server's index with the candidate laid over its own key, so the candidate is measured together with the other trainings a later run of the node applies.

Left for later: the server does not pass `trainings` in its runtime context yet. That is module H's (`web/server.mjs`). Until then, a person's runs find no training. The guide and `web/README.md` are the documentation modules'.
