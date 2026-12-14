# A training runs and changes the whole workflow

The owner asked for full control: the adjuster can touch the whole workflow, its shape included. The node-only version stopped at the node because a training's run drove only that node, so a change elsewhere would apply without being measured. Both halves now cover the whole workflow.

- **What a training runs.** A run of a problem ([`web/training-place.mjs`](../../web/training-place.mjs)) is a run of the whole workflow the trained agent is in. It is launched as a person's run is, with the trainings applied to its nodes and arrows (`createRunNodes(...).workflowOf`). The problem arrives where the workflow starts: the start user's first message, the first message of the harness it starts at, or a board's ticket. It then goes through the nodes by the state a person's run keeps (`public/run.js`: `sendFromUser`, `harnessAnswer`, `inputMessageFor`) and ends when no node works. The run's answer is the last answer given. `trace.jsonl` holds every node's events, each with its `node`; `run.json` holds the messages between the nodes; `definition.json` holds each node's definition. Failures and statistics count the whole run. A workflow of one harness node runs as before.
- **What a version holds** ([`web/training-version.mjs`](../../web/training-version.mjs)). It holds `workflow.json` (nodes and arrows, each harness node naming a harness folder), `harnesses/<f>/` (`harness.json`: name and swarms; `options.json`), `swarms/<f>/swarm.json` (members with `starts` and `memory`, launches, limits) and `agents/<f>/` (as before, without `memory`, which moved to the swarm's member). A part that existed and one the adjuster adds are written the same way. Added ones get `addedId(training, kind, folder)`.
- **Checks.** `checkVersion` refuses, one sentence each:
  - a start moved or changed;
  - an end removed or given an arrow out;
  - a node no arrow reaches from the start;
  - a node, arrow, harness, swarm or member name that names nothing;
  - a folder that no other part uses.

  `checkApplied` adds the server's validators: `normalizeWorkflow`, `normalizeSwarm`, `normalizeHarness`, `toAgentFields` and the engine's option check, for the parts touched. The trainer's engine check builds and checks every harness node.
- **Applying.** `applyVersion` applies only what a version changes of the workflow as saved (`versionChanges`): the canvas, each harness's name and swarms and each option, each field of a swarm, each agent. An agent's options and levers go into every harness that holds it. So several trainings of one workflow apply one over another, and a change another training made first is refused as before. `applyTrainings` resolves each agent of every harness node on the model it runs on. A person's run takes the trained canvas at launch and restart (`runs-api.mjs`). Each node opens on the trained items, a harness the version added included.
- **The adjuster** gets a new index entry, `place/workflow.md`: start, ends, where to look first, each node with the folders of its harness, swarms and agents, and the arrows. Each run's `trace.md` gives each node's part under `# Node <label>`. Its prompt says what it may now change. A training's base keeps `harnesses.json` in place of `harness.json`, and the place's fingerprint covers the nodes, the arrows and every harness.
- **Chosen.**
  - In a workflow that starts at a user, a person's run sends each harness's answer back to that user (`harnessAnswer`), so a training's run there ends after the first harnesses, as a person's run would wait. The chain through further nodes runs only where the workflow sends it: from a harness start, or on a board's run toward its end.
  - An agent shared by two harnesses with its own options differing between them takes, in version 0, the first harness's. When changed, it takes its folder's options in both.
  - A node the version adds is drawn at the origin of the run's canvas.
  - A workflow whose arrows loop forever runs until the training is stopped; the trainer sets no limit of its own.
- **Not checked.** How the run window draws a node whose harness a version added (no saved harness has its id) was not looked at in a browser.
