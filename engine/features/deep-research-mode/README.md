# deep-research-mode

## What it does

Deep research as a run mode: an agent hands a research question to `deep_research` (the [research](../../tools/research/README.md) family), its turn ends, and a research run plans the question, has the plan approved by the user, searches and reads pages in steps within its budgets, and writes a report whose citations are checked against the sources it gathered. The report reaches the client as an event, and the agent reads it at its next turn.

Where a run searches is the [web-search](../web-search/README.md) feature's choice, which `web_search` shares.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `deepResearch` | toggle, per agent | Offer `deep_research` to the agents that list it | off | off | off | on |
| `researchMaxSteps` | number 1–30 | Plan steps, and searches and page reads, of one run | 8 | 12 | 12 | 12 |
| `researchMaxSources` | number 1–100 | Sources one run gathers and may cite | 20 | 40 | 40 | 40 |
| `researchPlanApproval` | toggle | Ask the user to approve, edit, or cancel the plan before any search | on | on | on | on |
| `researchReportMaxTokens` | number 1,024–65,536 | The report's token limit | 8,192 | 16,384 | 16,384 | 16,384 |

The four budgets matter only with `deepResearch` on; DeepSeek Harness and Kilo Code have no research mode, so their presets keep Studio's budgets behind an off toggle.

```js
options: { "deep-research-mode": { deepResearch: true, researchMaxSteps: 6 }, "web-search": { searchBackend: "searxng", searchServerURL: "http://localhost:8888" } },
agentOptions: { writer: { "deep-research-mode": { deepResearch: false } } },
```

**Plan approval** is a question to the user ([`user-questions`](../user-questions/README.md), through DeepSeek Harness's question service): the plan's steps, with the choices `Approve` and `Cancel`. An answer written instead of a choice is the user's own plan, one step per line as `title: query`, `title | query`, or a query alone; the run follows it. A dismissed question cancels the run. With approval on and a client that does not answer questions, `deep_research` is not offered, and a note says so; turn approval off to research unattended. A question that no client can answer anyway (an agent the client does not follow) stops the run with `Research stopped: its plan needs the user's approval, and nobody can answer questions in this run.`

**What the client sees.** `research` events (`node.on("feature")`, `name: "research"`), each with `session`, `run`, and `phase`: `started` (`question`), `planning`, `planned` (`plan`), `approved` (`plan`), `step` and `step-completed` or `step-failed` (`position`, `action`, `title`, `input`, `sourceCount`), `synthesis`, and `finished` (`status` `completed`, `cancelled`, `failed`, or `stopped`; `text`; `sources`). A completed run's `text` is the report, with a `## Sources` section the run appends; a cancelled run's is `Research cancelled.`; a failed run's `Research failed: ` and the reason as code.

Behaviors: `handoff-marker`, `plan-json-mode`, `approval-before-search`, `plan-edit`, `no-question-client`, `duplicate-falls-back`, `query-redacted`, `citations-checked`, `length-recovery`, `cancelled`, `resume`, `report-delivered`, and `live-research` on a live model.

## How it works

The feature mounts nothing: its `compile` returns nothing, and the research family reads its options at compile time ([rules.mjs](rules.mjs)), and where to search from the web-search feature's. The run itself is the research family's ([run.mjs](../../tools/research/run.mjs), [plugin.mjs](../../tools/research/plugin.mjs)). This folder holds what the run says and decides, as plain functions:

| File | Holds |
|---|---|
| [prompts.mjs](prompts.mjs) | The four system prompts (plan, decide, audit, report), the user messages that carry the question, plan, catalog, research state, and evidence in fenced blocks, the recovery instruction, the tool's description, result, and tip, and the texts a run stores |
| [parsing.mjs](parsing.mjs) | JSON read from prose or from reasoning; the plan, cut to `researchMaxSteps`; a user's edited plan; a decision, checked (a fetch names a gathered address the website policy allows); the audit; the report after its `<!-- UNSLOTH_FINAL_REPORT -->` line; the links of a question |
| [redaction.mjs](redaction.mjs) | Untrusted text that cannot close a block or move the report's boundary; it re-exports web-search's query cleaning, which the run applies to its plan's and decisions' queries |
| [citations.mjs](citations.mjs) | A report's citations checked against the catalog |
| [budget.mjs](budget.mjs) | How much of the question, plan, catalog, conversation, JSON, and evidence each call carries, from the model's window |
| [state.mjs](state.mjs) | The run's records (`plugin:littlewhale/deep-research-mode`: `started`, `planned`, `approved`, `step`, `finished`) folded into its state |
| [rules.mjs](rules.mjs) | The options as the research family reads them: an agent's own over the harness's |

A run's model calls use the calling agent's own model: the planner (JSON, 4,096 tokens, thinking off), one decision per step (JSON, 2,048, thinking off), the audit (JSON, 2,048, thinking off), and the report (`researchReportMaxTokens`); a report cut by the token limit, or without a report after its boundary line, is written once more with thinking off, and the longer of the two (or the one that ended on its own) is kept, under `> **Incomplete report.** …` when it is still cut. "Thinking off" is the route's `off` or `none` effort when the model lists one, and the chat template's `enable_thinking: false` on a local server. A call that gives no output for 120 seconds fails the run.

A step searches or reads one page. The question's own links are read first. A decision that is not valid JSON, a finish before any evidence, a query that cleaning empties, and a query or address used already each fall back to the next plan step not yet searched; with none left the research ends. A query is cleaned before it is searched; a search is scoped and filtered by the website policy; a page is read with DeepSeek Harness's HTTP fetcher and its HTML turned to Markdown as `web_fetch` does, at most 16,000 characters. Each step's evidence is at most 12,000 characters, shared across steps when a call's prompt is short of room.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): `studio/backend/core/research/prompts.py`, `parsing.py`, `redaction.py` (the shielding; the query cleaning is web-search's), `citations.py`, and from `studio/backend/core/research_runs.py` the plan, research, and synthesis phases, the budgets and their fitting, the fallbacks, the resume from recorded steps, the recovery pass, and the texts (`_plan`, `_research`, `_process`); the tool's description, result, and empty-question error from `studio/backend/core/inference/tools.py`, and the tip from `routes/inference.py`. The website policy's prompt and checks are the [network-egress](../network-egress/README.md) feature's, which ported them from Studio. The plan question, the edited plan's line format, the no-answerer stop, the `## Sources` section, and the message the agent reads afterwards are LittleWhale's. DeepSeek Harness and Kilo Code have no research mode.

## Limits

- Studio's knowledge-base and MCP lookups beside each search, its optional reading of the top results, and its document citations are not part of a run; a report's `[Document: …]` and `[MCP: …]` citations are always removed.
- Code in a report is found by a scanner of fenced blocks and backtick spans, not a CommonMark parser; an indented code block is validated as prose.
- A run's prompt budget comes from the agent's `contextWindow` or the adapter's catalog; with neither, only the hard caps apply, and a small window may overflow.
- While a run works, its agent takes no turn: messages sent to it wait for the report. Stopping the agent cancels the run.
- Studio's lease and heartbeat are not kept: a run belongs to its node's process. A node that closes leaves the run unfinished in the session log, and a node that continues the session continues it after its last recorded step.
- The report reaches the agent as a message it reads at its next turn, not as its own answer.
