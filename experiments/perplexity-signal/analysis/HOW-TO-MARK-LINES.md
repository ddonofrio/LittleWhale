# Mark the lines that make a game fail

You read the source of one Pong game, a single HTML file, and say which lines make it fail the checklist items named in its task file.

Rules
1. Open only this file, the task file and the game file you are given. Open no other file or folder, run no code, search nothing.
2. An automatic test played the game in a browser and found that the listed items fail. Find the cause in the code. When items fail together, look for the one root cause first.
3. Mark the smallest set of lines where the defect is WRITTEN: the line that is wrong, not the lines that only suffer from it. If something is missing (a call that is never made), mark the line after which it should stand, and say `"missing": true`.
4. Give each distinct defect its own entry. Only mark defects that cause a listed item to fail. If you find no cause, or you think the game works and the test is at fault, give an empty list and say why in `note`.
5. Line numbers are 1-based, of the game file as it is.

Write ONE JSON object to the answer file you are given, and nothing else in any other place:
{"run": "run-N", "defects": [{"lines": [12, 13], "items": ["miss_scores"], "missing": false, "sure": true, "why": "one sentence"}], "note": ""}
`lines` lists every marked line number. `sure` is false when you hesitate between causes.
