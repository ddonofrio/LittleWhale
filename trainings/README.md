# Trainings

The trainings that come with LittleWhale, listed in Agent training after the person's own, in the LittleWhale folder. A training trains one agent, in its place in one workflow, for one model; the problems it runs on are a [problem set](../problem-sets/README.md). A person's trainings are kept in `~/.littlewhale/trainings/<id>/`, one directory each. The server reads both through [`web/training-store.mjs`](../web/training-store.mjs).

```
trainings/
  littlewhale/
    <name>/
      training.json      a set-up: the place, the problem set, its sides, and the parameters
```

| Training | What it trains |
|---|---|
| [`littlewhale/3d-spa-creation/`](littlewhale/3d-spa-creation/training.json) | "3D SPA creation": the Architect of the Software development board, on a 3D building, with a small 3D house kept aside ([its problem set](../problem-sets/littlewhale/3d-spa-creation/README.md)). |
| [`littlewhale/3d-spa-development/`](littlewhale/3d-spa-development/training.json) | "3D SPA development": the lead of the Software development board's Developer team, on a development ticket of the 3D building, with one of the small 3D house kept aside ([its problem set](../problem-sets/littlewhale/3d-spa-development/README.md)). |

## A predefined training

A predefined training is a set-up with no model chosen: `training.json` holds `id` (fixed), `name`, `state` (`set-up`), and `setup`:

| Field | What it holds |
|---|---|
| `workflowId`, `nodeId`, `agentId` | The place: the workflow, its harness node, and the agent that leads it. |
| `models` | `trained`, `reference`, `judge`, `adjuster`, each `null`. The person chooses them in the screen; Train makes the set-up the person's own training, with those models on its sheet. |
| `problemSet` | The slug of a problem set, LittleWhale's or the person's. |
| `sides` | Each problem's side: `train`, `aside` (never shown to the adjuster), or `out`. |
| `rounds`, `runs`, `certainty`, `patience`, `atOnce`, `othersAtOnce` | At most how many rounds, runs of each problem per round, the certainty wanted (50 to 99), the rounds without gain that stop it, the calls at once on the provider of the model under training (shared by every role whose model it serves), and the calls at once on each other provider. None is capped. |
| `answer`, `answered` | How the person is played: the text an agent's question to the person is answered with, as a person's answer would come (at most 4000 characters; empty when nobody answers), and how many questions of one run get it (1 or more). Past them, or with no answer, a question ends the run, which is a legitimate end. "3D SPA creation" and "3D SPA development" answer 3 questions a run with a text that sends the decision back to the agent and tells it to go on. |

A predefined training names no model: the models of a training are data on its own sheet, never something LittleWhale needs. It is read-only; a file that does not read is left out.

A predefined training carries no reference of its own: the reference of each of its problems is looked for in the [reference library](../references/README.md), by its workflow and problem, like any training's. LittleWhale's entry for "3D SPA creation" is there, so a training of it measures nothing with the reference model unless the person asks to measure again. The library holds none for "3D SPA development": its first training measures the reference with the reference model the person chooses.

## A person's training

```
~/.littlewhale/trainings/<id>/
  training.json      the sheet: the set-up, its state, and what came out (summary, applied)
  problems/          the problem set as it was when Train was pressed
  base/              the place as it was: workflow, harness, swarms, agents, prompt texts, definition
  reference/         each problem's reference as the training used it: taken from the library, or measured
  rounds.jsonl       one line per finished round, round 0 included
```

Once Train is pressed, the set-up never changes again, and a set or an item changed later does not change the sheet. A training applies to its workflow, agent and model when it is the newest finished one that showed its gain, and only while its place is as it was: `base.fingerprint` is taken over the place's harness, swarms, agents and prompt texts, and a change to any of them stops it applying. Deleting a workflow deletes its trainings, once none of them runs.
