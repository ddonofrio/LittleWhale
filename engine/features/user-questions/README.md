# user-questions

## What it does

Decides whether an agent may ask the user questions with `ask_user_question`, how long a question waits for an answer, and what a dismissed question does to the turn. The tool itself is the [ask-user](../../tools/ask-user/README.md) family's.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `askUser` | toggle, per agent | on: the agent is offered the tool when the client answers questions | on | on | on | off |
| `askUserTimeoutSeconds` | number, advanced | 10 to 86 400 seconds, or unlimited | unlimited | unlimited | unlimited | unlimited |
| `dismissEndsTurn` | toggle | on: a dismissed question ends the turn after its result | off | off | on | off |

An agent's own value goes in `agentOptions[agentId]["user-questions"]`.

Behaviors: `answer-reaches-model`, `subagent-refused`, `no-answerer`, `timeout`, `dismiss-ends-turn`, `dismiss-continues`, `unattended-absent` (a client that does not answer questions is not offered the tool).

## How it works

The feature mounts nothing itself (`compile` returns `{}`). [rules.mjs](rules.mjs) holds the texts and `questionOptions(definition, agent, options)`, which lays an agent's own values over the harness's; the ask-user family reads them at compile time, leaves the tool out with a note when `askUser` is off, and passes the time-out and the dismissal setting to its plugin.

## What it took from which project

The answer and dismissal texts and the ending of the turn on a dismissal are Kilo Code's `question` tool's (MIT). The question service and the refusal of subagents' questions are DeepSeek Harness's (MIT). The time-out and its text are LittleWhale's.

## Limits

- Kilo Code's `suggest` tool is not kept (engine/docs/provenance.md), so there are no suggestions.
- "Unattended" means a client that does not declare `questions`; there is no separate unattended mode.
- A dismissal that ends the turn still records the tool result, so the model reads it on its next turn.
