# Little Coder became Mini Coder, a coordinator that sees its results

The predefined Little Coder was reworked in place into **Mini Coder**, the lightweight coding assistant issue 31 opens from User View. Its folders under `agents/`, `swarms/`, `harnesses/`, `workflows/`, and `prompts/littlewhale/agents/` are now `mini-coder/`; the items kept their ids.

- The lead only coordinates. It lost read, glob, grep, edit, bash, the todo list, questions, and conversation search, and has `subagent` and `present`. A lead that could edit did the work itself and filled its own window. Its [prompt](../../prompts/littlewhale/agents/mini-coder/mini-coder.md) is friendly to the user and gives one brief to build and one to check.
- Mini Checker has the browser: it opens the page, clicks, types, presses keys, and looks at screenshots. It no longer relies on `git diff`, so it works in a folder that is not a repository. Mini Builder writes a new file in one call.
- The lead delivers with `present`, once the check is done, so an unfinished file is not shown. A collaborator's `present` reaches the client as well.
- Little Planner, its swarm and harness, and the Little Coder Plan then Code workflow were removed: a planning round costs a small model time and its own context, and the lead's brief is the plan.
- The swarm launches one collaborator at a time, since a local machine runs one model, and up to a hundred in a conversation, the most a swarm takes. The harness gives a tool call an hour, because a launch lasts as long as the collaborator's work, and a reply 16,384 tokens, so that a whole file fits in one `write`.

[`engine/e2e/mini-coder.e2e.mjs`](../../engine/e2e/mini-coder.e2e.mjs) runs the shipped items on the scripted model and a real browser.

Left for later: tuning on a real 9B model. A model of a custom provider that does not say it takes images is refused `browser_screenshot`, and Mini Checker then reads the page's text only.
