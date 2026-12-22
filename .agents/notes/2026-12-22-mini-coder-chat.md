# A Mini Coder chat on User View

User View had no content, and running the coding agent meant going through My Little Whale's views (issue 31, user stories 1 and 2). It now has a shortcut, **Mini Coder**, that opens a chat window at once, with the provider and the model in its footer.

- The window ([`web/public/mini-coder.js`](../../web/public/mini-coder.js)) keeps nothing of its own. A chat is a run of the predefined workflow, launched by the first message in a new environment; the provider is a saved provider; the model is the workflow's Model option. What is missing before the first message is decided in [`mini-coder-setup.js`](../../web/public/mini-coder-setup.js), which also holds the workflow's id.
- The run view was split: `mountRun` ([`run-view.js`](../../web/public/run-view.js)) draws a run in any element, and with `chat` shows only the conversation, the newest message last, with only the lead's writing and a count of the subagents at work.
- The provider directory and form were separated from their windows ([`providers.js`](../../web/public/providers.js)), so the chat uses the same ones; it also checks the connection and says why it failed.
- A run open as a chat opened its window on Advanced View at every answer; that is left out while the chat shows it.
- A workflow has one run of the user at a time, so **New chat** stops the one in progress, and asks first when it is at work. A model changed during a chat applies from the next one, as in the run window, and the footer says so.
