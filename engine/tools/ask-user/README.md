# ask-user

## What it does

`ask_user_question`: an agent asks the user one or more multiple-choice questions and waits for the answers.

## How to use it

Name the tool in an agent's `tools`, and open the node with a client that answers questions:

```js
const node = await engine.open({ definition, environment, secrets, client: { questions: true } });
node.on("interaction", (request) => {
  if (request.kind === "question") node.answer(request.id, { answers: [{ id: request.questions[0].id, selected: ["Blue"] }] });
});
```

`{ cancelled: true }` dismisses the questions. Classes: `valid` (the question reaches the client and the answer the model), `unavailable` (without the capability the tool is not offered, and a note says so).

## How it works

The tool needs `{ client: "questions" }`. With it, `compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-ask-user` in the agent's preset and the host gives the SDK client an `onUserQuestion` handler, which turns each `user-question/ask` into an `interaction` event. Without it, compile leaves the tool out with the note `The tool ask_user_question is not offered to <agent>: it needs a client that answers questions, and this node's client does not.`

## What it took from which project

The tool and the question protocol are DeepSeek Harness's (MIT).

## Limits

- DeepSeek Harness lets only root sessions ask; a subagent's question is refused by the runtime.
- Questions do not expire yet.
