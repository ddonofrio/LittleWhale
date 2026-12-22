# session-titles

## What it does

Gives each session a short title a client can list. A root session is titled at once from the first words of its first message; then a model writes a better title, either right after the first message or once the conversation has substance. A subagent's session is titled after what it was launched to do. No title work holds up or changes the agent's own requests.

## How to use it

| Option | Kind | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|
| `sessionTitles` | select: `off`, `first-prompt`, `deferred` | off | first-prompt | deferred | off |

```js
options: { "session-titles": { sessionTitles: "deferred" } }
```

- `off`: no title.
- `first-prompt`: right after the first message, one request to the auxiliary model (the auxiliary-model feature's, else the agent's own) titles the session from that message, as DeepSeek Harness does.
- `deferred`: at the end of a turn, once the session has a second message, a tool that ran without error since the latest message, or a first message of 200 characters or more, one request titles it from the latest four messages (1000 characters each) and what up to two tools found (500 characters each), as Kilo Code does. A session gets at most four title requests. The answer loses every `<think>…</think>`, keeps its first non-empty line, and a line longer than 100 characters is cut to 97 and `...`.

Under `first-prompt` and `deferred`, a session's title is first its first message's first five words (at most 40 bytes), and a subagent's session is titled `"<description> (@<agent> subagent)"`.

Titles are `session/title` entries in the session's log (`{ title, messageSeqs, source }`, `source.kind` `fallback`, `provider`, or `user`); the client sees them in `session` events and in `engine.sessions()`.

Behaviors: `first-prompt-title`, `fallback-first-words`, `deferred-waits`, `think-stripped`, `four-attempts`, `child-title`.

## How it works

[`feature.mjs`](feature.mjs) mounts, unless `off`, DeepSeek Harness's title service (`@deepseek-ai/dsh-session-title`, row `lw-session-title`, with its base profile's limits; a deferred title may take 400 bytes, room for Kilo Code's 100 characters), and the plugin. Under `first-prompt` it also mounts DeepSeek Harness's first-prompt provider (`@deepseek-ai/dsh-session-title-first-prompt-llm`, row `lw-session-title-llm`, with its base profile's settings and, when the harness names an auxiliary model, that model's route).

[`plugin.mjs`](plugin.mjs), at the root:

- titles a subagent's session when its first turn starts, from the agents registry (`littlewhaleAgents`: the launch's description and the agent's name), once the session is done telling its observers of that event;
- under `deferred`, after each `turn/end` of a root session whose title is still the fallback, asks [`rules.mjs`](rules.mjs) `shouldTitle` and, when it says so, sends the title request (a side request, [`side-request.mjs`](../../runtime/side-request.mjs), waited for while the provider is away; purpose `session-title`, Kilo Code's title prompt from [`texts.mjs`](texts.mjs), at most 4096 tokens and a minute) without holding the turn up, and writes the cleaned title unless a user or another source titled the session meanwhile.

A session's title input (its human messages, the latest four, the tools that ran since the latest) is folded from its log by the session projection `littlewhaleTitleInput`, so a continued session keeps it.

## What it took from which project

- DeepSeek Harness (MIT): the title service, its fallback from the first words, and the first-prompt provider with its prompt, run as they are.
- Kilo Code (commit 7c44bcc, MIT): the deferred rule, the request, and the cleaning (`src/kilocode/session/title.ts`, `src/session/prompt.ts` `ensureTitle`), the title prompt (`src/agent/prompt/title.txt`), the subagent title (`src/tool/task.ts`).

## Limits

- The deferred title's attempts are counted in the node: a session continued on another node may make four more.
- A tool's excerpt names the tool only; DeepSeek Harness's results carry no title of their own as Kilo Code's do.
- A subagent launched outside the subagents feature (no description in the registry) gets no title.
