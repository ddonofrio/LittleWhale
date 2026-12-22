# Mini Coder asks nobody while it works

Mini Coder is meant to work unattended for hours, and a call that asked for approval stopped it: on its first run on a real project, Mini Checker's `kill -0 <pid> && … ; curl …` was judged high-risk, waited five minutes for an answer nobody was there to give, was refused, and the next such command waited again.

[Its harness](../../harnesses/littlewhale/mini-coder/mini-coder.json) now runs in the `off` permission mode, in which nothing asks while a command runs under the OS sandbox, which that harness requires. It has no path that always asks (`sensitivePaths` is empty), and its browser may act on every site and read its own history without asking. What keeps it inside its job is the sandbox: its commands write only in the chat's folder and read only that folder, the system, and the user's tools, and its browser reaches the pages that folder serves and public sites. What it cannot decide alone is for the end of the work, not for a question in the middle.

[`catalog.test.mjs`](../../web/tests/catalog.test.mjs) lists the four options among Mini Coder's differences from the LittleWhale preset.

Its blocked commands no longer hold `rm`. Under the OS sandbox `rm` is the one blocked command that asks instead of refusing (a plain `rm` naming files asks the user), and in its first long run Mini Builder's `rm test-results/vite.log` stopped the work for five minutes. The sandbox keeps a deletion inside the chat's folder; the other blocked commands are refused with their reason, which asks nobody.
