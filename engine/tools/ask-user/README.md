# ask-user

## What it does

`ask_user_question`: an agent asks the user one or more multiple-choice questions and waits for the answers. The answer reaches the model in Kilo Code's words; a dismissal, a time-out, a subagent's question, and a question nobody can answer each come back as a sentence the model can act on.

## How to use it

Name the tool in an agent's `tools`, and open the node with a client that answers questions:

```js
const node = await engine.open({ definition, environment, secrets, client: { questions: true } });
node.on("interaction", (request) => {
  if (request.kind === "question") node.answer(request.id, { answers: [{ id: request.questions[0].id, selected: ["Blue"] }] });
});
```

`{ cancelled: true }` dismisses the questions. The [user-questions](../../features/user-questions/README.md) feature's options decide whether an agent may ask (`askUser`), how long a question waits (`askUserTimeoutSeconds`), and whether a dismissal ends the turn (`dismissEndsTurn`).

Classes: `valid` (the question reaches the client and the answer the model), `unavailable` (without the capability the tool is not offered, and a note says so), `boundary` (a subagent's question is refused), `failure` (nobody follows the asking agent, so nobody can answer), `limits` (past the time-out the question is withdrawn), `live`.

## How it works

The tool needs `{ client: "questions" }`. Without it, compile leaves the tool out with the note `The tool ask_user_question is not offered to <agent>: it needs a client that answers questions, and this node's client does not.`; with `askUser` off for the agent, with `… the harness does not let it ask the user (askUser is off).`

Otherwise `compile` mounts the family's own plugin, [plugin.mjs](plugin.mjs), in the agent's preset with `{ timeoutSeconds, dismissEndsTurn }`. It registers `ask_user_question` with DeepSeek Harness's description and parameters, copied verbatim, and asks through DeepSeek Harness's `userQuestions` service, which the host turns into an `interaction` event (`engine/host/node.mjs`). The plugin reads the service's outcomes:

- answers: `User has answered your questions: "Q"="a, b", …. You can now continue with the user's answers in mind.` (`Unanswered` for a question without an answer);
- `ASK_CANCELLED` (the client dismissed): `User dismissed the question.`, not an error; with `dismissEndsTurn` the plugin also concludes the turn after the result;
- the time-out (an `AbortSignal.timeout` joined to the call's signal): the service withdraws the question from the client, and the model reads that no answer came and that silence is no permission;
- `NO_PROVIDER` (no client follows the asking agent, such as a second root agent): an error telling the model to continue without asking;
- `DELEGATED_CALLER` (a subagent asks): DeepSeek Harness's own error, unchanged.

## What it took from which project

The tool's description, its parameters, the question service, and the interaction protocol are DeepSeek Harness's (MIT). The answer and dismissal texts are Kilo Code's `question` tool's (MIT). The time-out is LittleWhale's.

## Limits

- DeepSeek Harness lets only root sessions ask; a subagent's question is refused by the runtime, and the `subagents` feature denies subagents the tool by default.
- Only the agents the node's SDK client owns (the lead and its subagents) reach the client; other root agents get the no-answerer error.
- The time-out has no per-question override; the model cannot ask for a longer wait.
