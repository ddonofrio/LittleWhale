# output-sanitizer

## What it does

Cleans what a model writes before the runtime reads it, by rules set for one agent or for every agent: each rule replaces every match of a regular expression in the answer's text, in a tool call's name, or in a tool call's arguments. What the rules make of an answer is what the runtime logs, returns, and runs. Each rule that changed an answer leaves a record in the agent's session.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `rules` (per agent) | rules `{ where: "text" \| "tool-name" \| "tool-arguments", tool, match, replace }` | `[]` | `[]` | `[]` | `[]` |

```js
agentOptions: {
  lead: {
    "output-sanitizer": {
      rules: [
        { where: "text", tool: "", match: "<\\|im_end\\|>", replace: "" },
        { where: "tool-name", tool: "", match: "^functions\\.", replace: "" },
        { where: "tool-arguments", tool: "write", match: "\"path\"", replace: "\"file_path\"" },
      ],
    },
  },
}
```

- `where`: `text` is the answer's text, not its reasoning; `tool-name` is the name a call gives, before the tool is looked up; `tool-arguments` is a call's arguments as the JSON text the model wrote.
- `tool`: the tool whose calls the rule cleans, by the name the model gave for a name rule and by the name after the name rules for an argument rule; empty for every tool. A text rule has no tool.
- `match`: a regular expression as JavaScript's `RegExp` reads it; every match is replaced. `replace` takes `$1` and the other patterns of `String.prototype.replace`.
- The name rules of a call run before its argument rules; the rules of one place run in their order, each on what the one before left.
- A rule whose `where` is unknown, whose `match` is empty or not a regular expression, or a text rule with a tool, is left out, and the node's notes say so: `The output sanitizer of <agent> does not apply a rule: <the problem>`. `ruleProblems(rules)` in [`rules.mjs`](rules.mjs) gives the same sentences, for a writer of rules that checks them before a run.

Behaviors: `cleans-text`, `cleans-tool-name`, `cleans-tool-arguments`, `other-agent-untouched`, `application-noted` (see [`feature.mjs`](feature.mjs)).

## How it works

- [`rules.mjs`](rules.mjs): `ruleProblems`, `usableRules` (the rules with no problem, each numbered as its list numbers it from 1), `sanitizeText`, `sanitizeCall`, and `applicationText`, the sentence of one application.
- [`stream.mjs`](stream.mjs): `sanitizingStage(rules, applied)`, which takes the runtime's stream chunks of one answer. A block some rule may clean (a text block under text rules, a tool call under call rules) is held until its `block-end`, or the finish for an adapter that sends none, then sent as one delta and its `block-end`, cleaned. What comes after a held block waits behind it, so the order of blocks is kept; other blocks stream as they come. When a rule changed something, the finish loses its replay metadata, which describes the answer as the model wrote it.
- [`plugin.mjs`](plugin.mjs), at the root: compile gives it each agent's usable rules by preset (`optionTable`'s shape), and it finds an agent's by the preset its runtime agent is composed on. It wraps `llm/stream` for each request of an agent that has rules, except requests made for another purpose (a summary, a title), and passes the chunks through the stage. It tracks each session's turn and step from `step/start`, dropped on `session/disposed`.
- Each application is a `plugin:littlewhale/output-sanitizer` record in the agent's session, written before the answer is logged: `{ kind: "applied", turn, step, rule, where, tool, found, text }`, with `before` and `after` for a name. `found` lists every match the rule replaced; `text` is the sentence, such as `The output sanitizer's rule 2 renamed the call functions.write to write.`

## What it took from which project

Nothing. None of DeepSeek Harness, Kilo Code, or Unsloth Studio cleans a model's output by rules of the user's; their repairs of tool calls are the tool-call-repair and text-tool-calls features.

## Limits

- A text block under text rules reaches the screen once it is whole, not as the model writes it; a block an interruption cuts before it is whole is lost with the held text.
- A rule sees one block at a time: a match that would span two text blocks, or a text block and a call, is not found.
- Rules act on the answer as the runtime reads it, after the gateway's transforms have run. A call the model wrote as text is read by text-tool-calls before any rule applies. If text-tool-calls makes it a call, the name and argument rules clean that call. If it does not, the markup stays text, and only text rules apply to it. For example, a written call of `functions.read` stays text when the request offers `read`, and a name rule that removes `functions.` does not make it run. Arguments that tool-call-repair healed reach the rules healed.
