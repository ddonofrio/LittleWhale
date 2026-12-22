# Mini Coder looks before it builds, and looks things up

In its first long run on a real project Mini Coder was asked to look at something that runs, correct what is wrong, and look again. It never looked. Its lead had steps to find, build, check, fix, and hand over, so it studied the code, gave one collaborator six questions and another an eight-part report, and had a builder write a program to take the pictures.

The [lead's prompt](../../prompts/littlewhale/agents/mini-coder/mini-coder.md) now has a first step, Look, for work about how something that already runs looks or behaves, and it is Mini Checker's, whose prompt and description say that it looks before a change as well as after. The rest of the change:

- **One need per launch**, said once in the lead's prompt and in each collaborator's description. A brief holds what the user asked and what the team reported; what the lead would have to suppose is a question for Mini Scout.
- **How the user wants it done** goes in the brief's `Must`, in the user's words. The lead had read such an instruction and set it aside as equivalent to a shortcut.
- **No `| tail`.** The builder's and the checker's prompts advised it, and it hid what a hung command printed, and its exit code. The harness already cuts a long output to size, keeping both ends and the whole of it in a file ([tool-result-limits](../../engine/features/tool-result-limits/README.md)), and shows what a command printed while it runs ([long-commands](../../engine/features/long-commands/README.md)), so the prompts ask for the command alone rather than for a log file.
- **The web.** A coder looks things up. Mini Scout has `web_search` and `web_fetch`, and its one question may be one whose answer is on the web. It stays one collaborator: its job is to answer a question and say where the answer was found, and only the place it reads differs.
