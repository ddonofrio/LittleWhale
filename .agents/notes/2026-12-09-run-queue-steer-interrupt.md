# Queue, steer, and interrupt a run

The user could only write on their turn and could not stop harnesses at work.

- **Queue**: a message written while harnesses work waits in the run's queue, at most 20. When the turn comes back, the first one queued goes out. **Delete** drops one; **Steer** sends it to the working harnesses at once through DeepSeek Harness's `session/prompt`, which their agents read at their next step ([`web/runs-api.mjs`](../../web/runs-api.mjs), [`web/runtime/runner.mjs`](../../web/runtime/runner.mjs)).
- **Interrupt**: the composer's stop button, or Escape, closes the working nodes' runtimes, drops their answers, and gives the turn back to the user; the sessions are resumed on the next message.
- **Resume**: resuming a session that had already run turns failed with "This session has already started", because the `lead-preset` plugin selected the preset again, and the runner fell back to a new session, losing the conversation. The plugin now composes such an agent again with the preset its log recorded ([`web/runtime/cordis/lead-preset.mjs`](../../web/runtime/cordis/lead-preset.mjs)). A resume that still fails is logged.
- **Markdown**: run and wizard messages are rendered as Markdown by a DOM-built renderer that allows only http, https, and mailto links ([`web/public/markdown.js`](../../web/public/markdown.js)); the chat pieces runs and the wizard share are in [`web/public/run-chat.js`](../../web/public/run-chat.js).

Tested end to end on a DeepSeek Harness build with a scripted model: a steered message reached the model mid-turn, a stop gave the turn back and sent the queued message, and the conversation survived an interrupt and a server restart.
