# `grep` shows where the match is in a very long line

DeepSeek Harness's `grep` keeps the first 2,000 bytes of a matched line. In a data file written on one line the match is seldom there: in both long runs of Mini Coder an agent spent about ten calls on such a file, reading the same start of it each time.

A matched line past those bytes now becomes the text around its matches, within the same 2,000 bytes, with how long the line is, how many of its matches are shown, and a mark where text was left out ([`long-lines.mjs`](../../engine/tools/files/long-lines.mjs)). The [files family](../../engine/tools/files/README.md)'s root plugin does it, where it already keeps a `glob` listing to the project's files: it changes the value the tool returned, and the tool renders it. So the vendored tool is untouched, and every harness has it with no option, since nobody would choose the start of the line. The positions come from one more run of ripgrep over the long lines, because the pattern is ripgrep's and not JavaScript's.

`read` has a limit of another kind and was left as it is: it counts by lines and keeps the first 2,000 characters of each, so the rest of a longer line cannot be read with it.
