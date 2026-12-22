# No test opens the computer's file manager

A click on **Open folder** in an end-to-end test reached the server's own command, `open -R <file>` on macOS, so every run of [Mini Coder's acceptance test](../../web/tests/e2e/mini-coder-acceptance.mjs) opened Finder windows on the screen of whoever was at the computer. [`presented.e2e.mjs`](../../web/tests/e2e/presented.e2e.mjs) had a stand-in, for Linux's `xdg-open` alone, and skipped its test elsewhere.

[`web-server.mjs`](../../web/tests/e2e/web-server.mjs) is now the one place the end-to-end tests start the server from. It puts a stand-in for macOS's and Linux's file managers first on the PATH, which a server started in another process inherits, and notes what it was asked, so the folder test runs on macOS too and checks the exact arguments. On Windows the stand-in is a harmless system program under Explorer's name; it notes nothing, and it was not tried on a Windows computer. [A unit test](../../web/tests/e2e-server.test.mjs) fails when an end-to-end file starts the server from anywhere else. The live acceptance run uses the stand-in as well.

Nothing else in those tests reaches the desktop: their browser is headless, its clipboard is its own, and the server has no other command that opens a program.
