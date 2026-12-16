# References

The reference library of Agent training: the yardsticks a training measures an agent against. An entry is what the reference model did with one problem in one workflow: the problem's matters, an example run with all its data, a second run for the measure, and a record of who made it and on what. A training takes a problem's entry instead of running the reference again, so trainings made at different times, of one model or of another, are measured against the same matters. How to change the entries LittleWhale carries is in [DEVELOPMENT.md](DEVELOPMENT.md).

LittleWhale's own entries are here, in `littlewhale/`. A person's are in `~/.littlewhale/references/`, with the same layout, written by their trainings: a training that measures a reference writes it there, replacing the entry of that workflow and problem. A training never writes here. The server reads both through [`web/training-references.mjs`](../web/training-references.mjs); what a training takes and when is in the user guide's [Agent training](../docs/agent-training.md#measured-once).

```
references/
  littlewhale/
    <workflow id>/
      <problem set>/
        <problem>/
          record.json      who made it, when, and on what
          matters.json     the problem's matters: [{text, in1, in2}], in1 and in2 whether run 1 and run 2 have it
          1/               the example run, whole: output.md, files/ (the files it made, when it made some),
                           trace.jsonl (every node's events), run.json (the messages between the nodes),
                           stats.json (its numbers), failures.json (its tool failures)
          2/               the second run, for the measure: output.md, files/, stats.json, failures.json; no trace
```

`record.json`:

| Field | What it holds |
|---|---|
| `workflow` | `{id, name}`: the workflow the reference ran |
| `agentId` | The agent whose place the reference model took; every other agent with no model of its own ran on it too |
| `problemSet`, `problem` | The set's slug, and `{dir, name, print}`: the problem's folder, its name, and the print of its title, text and starting files, and for a moment of a board of what happened on the board (each act, and each commit's files by their bytes, the paths it removes and its message) |
| `arrives` | How the problem arrived, as its set says |
| `reading` | The print of what a model reads and may do in the place: the workflow's nodes and arrows, its harnesses' swarms, services, MCP servers and per-agent options, its swarms, its agents and its prompt texts; not the harnesses' own options |
| `madeBy` | The reference model, `{key, modelId, name, vendor, effort}`: a fact of this measure, never a requirement, and named nowhere but here |
| `measuredAt` | When its matters were listed |

An entry holds nothing of the machine it was made on: the run's folder is written `<run>`, the LittleWhale home `<home>` and the person's home folder `~`; it keeps no cost, no provider, no scratch folder of the run, no compiled definition, and no judgement (the person's judge reads the runs at Train). An entry is matched to a training by its workflow, its `reading`, the problem's print and its arrival, whatever reference model the training names; an entry whose files do not read is never taken, and the training window does not list it.

An entry keeps what the run made, never other people's text: the result of every call of a tool of the tool library's `web` category (fetching a page, searching, browsing) is replaced in the kept trace by a note that says what the call asked (the address or the search), how many characters came back, and that the text is its owner's, and so is any repeat of that text elsewhere in the trace. Licences stay with their text, and this repository is public. A call that failed keeps its error, which is the tool's own.

Nor does an entry keep what only the provider can use, which is also what ties it to the account that made it, as the runtime's message format names it ([`vendor/deepseek/packages/llm/llm/src/types.ts`](../vendor/deepseek/packages/llm/llm/src/types.ts)): every `replayState` (the state kept to resume a conversation with the provider, holding its response ids, the signatures and any encrypted reasoning, and prefix digests), and a failure's `requestId`. The ids the provider gave to tool calls become `call-1`, `call-2`, and so on, so that each call is still paired with its result. What a reader follows stays: the text, the reasoning text, the tool calls and results, the usage, and the provider and model the run's messages name.

| Entry | What it measures |
|---|---|
| `littlewhale/1e0a0230-0000-4000-8000-000000000002/3d-spa-creation/` | The Architect workflow on the [3D SPA creation](../problem-sets/littlewhale/3d-spa-creation/README.md) problems, "A 3D building" and "A small 3D house", for the predefined training [3D SPA creation](../trainings/README.md). Who made it and when are in each problem's `record.json`. |
