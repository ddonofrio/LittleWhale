# research

## What it does

`deep_research`: an agent hands the user's research question to a research run, which reports separately. The run plans, has its plan approved, searches and reads pages in steps, and writes a cited report ([deep-research-mode](../../features/deep-research-mode/README.md) describes what a run does and what the client sees).

## How to use it

Name the tool in an agent's `tools`, mount the deep-research-mode feature with `deepResearch` on (and the web-search feature to choose where runs search), and open the node with a client that answers questions (or turn `researchPlanApproval` off):

```js
const definition = { …, agents: [{ id: "lead", tools: ["deep_research"], … }], options: { "deep-research-mode": { deepResearch: true } } };
const node = await engine.open({ definition, environment, secrets, client: { questions: true } });
node.on("feature", (event) => { if (event.name === "research" && event.data.phase === "finished") show(event.data.text); });
```

| Tool | Parameters | Classes |
|---|---|---|
| `deep_research` | `question`: a concise, self-contained brief (at most 2,000 characters are kept) | `valid`, `invalid-arguments`, `failure`, `unavailable`, `limits`, `live` |

The tool returns Studio's text, `Deep Research has started on that question. Reply with one short sentence saying you are looking into it. …`, and the model's reply ends the turn. An empty question is `Error: deep_research needs a question to investigate.`; a second call while the agent's run is under way is refused. A client may start a run itself with `node.command("research", { session, question })`, which resolves `{ started, busy }`.

`unavailable`: the tool is left out, with a note naming why, when `deepResearch` is off for the agent, when its plans need approval and the client does not answer questions, when network-egress denies the agent's network, or when web-search's backend is `searxng` without a server.

## How it works

`compile` mounts, for an agent offered the tool, [tool-plugin.mjs](tool-plugin.mjs) in its preset and one root row, [plugin.mjs](plugin.mjs), the same for every agent, whose configuration holds each such agent's budgets, website policy, search settings, whether its model is local, its context window, and its prompt.

- The tool plugin registers `deep_research` with Studio's description and parameter, and Studio's tip in the system prompt while the tool is offered. A call asks the root plugin's `littlewhaleResearch.start(agent, question)`.
- The root plugin records the run's start in the agent's session log (`plugin:littlewhale/deep-research-mode`, with the conversation so far, the date, and the agent's prompt) and, once the agent is idle, runs it as the agent's maintenance work (`agent.runMaintenance`).
- [run.mjs](run.mjs) is the run as an algorithm over effects the plugin passes: the model calls go to the agent's current model as side requests ([`side-request.mjs`](../../runtime/side-request.mjs), waited for while the provider is away; purpose `deep-research`), whose request fields (the JSON response format, the token limit, the template's thinking switch) the plugin sets on `llm/stream`; searches go to the web-search feature's backend ([backend.mjs](../../features/web-search/backend.mjs)) under the agent's website policy; pages are read with DeepSeek Harness's `HttpFetchProvider` and rendered with `tool-web`'s `formatFetchOutput`; the plan question goes through DeepSeek Harness's `userQuestions` service; each phase and step is recorded and emitted as a `research` event.
- At the end the plugin records `finished`, emits it, and injects a message with the report that the agent reads at its next turn.
- A session projection folds the records; when an agent of a continued session has an unfinished run, the plugin runs it again from its last recorded step. A run cancelled because its node closed records nothing, so it stays unfinished.

**Why the run is the calling agent's own work and not a subagent.** The run's steps are not turns of an agent loop: each is one request with a fixed system prompt, a JSON answer, and no tools, built from the run's state rather than from a conversation (the report's seam: no agent loop). A subagent would bring a loop, a prompt, and a tool surface the run does not use, would need the swarm to allow launches and an agent to launch, and, above all, could not ask the user to approve the plan: DeepSeek Harness refuses a subagent's questions (`DELEGATED_CALLER`). Run as the calling agent's maintenance work, the run uses the agent's own model and route, its questions reach the client like the agent's, its records live in the agent's session log (so a continued session continues the run), a stop of the agent cancels it, and no turn of the agent mixes its requests with the run's.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): the tool, its texts, and the run (see the feature's README for the files). DeepSeek Harness (MIT): the HTTP fetcher and its HTML rendering, the question service, the model service, and the session records. The client command and the start once the agent is idle are LittleWhale's.

## Limits

- A run blocks its agent's turns until the report is written.
- A subagent's run with plan approval on stops at its plan question, which DeepSeek Harness refuses (`Research stopped: …`).
- The run reads pages with DeepSeek Harness's fetcher limits (5 MB, 100,000 characters, five redirects on the same origin); PDFs and pages that need scripts are not read.
- The research family's tests run against a search engine and pages on the loopback interface; one live test runs a small model through a short run against them.
