# Mini Coder's team knows who can see

In its second long run a builder of Mini Coder saved eight pictures of the running application, and nobody in the team could look at them: `read` is text only, and no agent had `read_image`. The lead did not know who sees, so it asked a builder and then a checker to open the files, and the builder described them from colours it computed, mostly wrongly.

- **Mini Checker** has [`read_image`](../../tools/vendor/deepseek-harness/media/read-image.json), and its prompt says so. The [lead's prompt](../../prompts/littlewhale/agents/mini-coder/mini-coder.md) and the checker's description say that it is the only one of the team who can see, so a builder is not asked to judge a picture.
- **Mini Builder** leaves with `leave_pending`, in the exact words of the error, what something outside its files stops twice in the same way. In that run a builder spent ten minutes on ways round its first refused connection.
- **The lead's line on tasks** is true from its first message: it said that it is given one task at a time, and the lead went looking for a task it had not been given yet.

`read_image`, like `browser_screenshot`, sends the picture only to a model whose provider lists image input; the runtime takes a model that lists nothing for a text-only one.
