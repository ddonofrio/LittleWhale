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

# A program other than Pong

The rules above hold, with these differences. You are given a folder for each run:

| File | Contents |
|---|---|
| `prompt.txt` | What the user asked for |
| `run-N.py`, or with the ending of its language | The file as the run left it |
| `run-N.numbered.txt` | The same file with its line numbers, which are the ones to write |
| `found.json` | What the check found: under `failed` the codes that failed, and under `notes` the failing cases with the expected output and what was printed, or the report of the compiler or the sanitizer. Output of several lines is a list of them |

You are given no value of the model. Open nothing else, and run nothing.

## The defects of a program that fails

Write `run-N.a.json` (`run-N.b.json` if you are the second annotator) as above, with the codes of `failed` as `items`.

- One defect for each failure: when several codes fail for one cause, they are the `items` of one entry.
- Mark the fewest lines whose change would make the failing cases pass.
- `missing` is true when the cause is code that is not there; the line is then the one after which it should stand.
- `sure` is false when you hesitate between causes.
- `habit` among the codes means that the program prints the usual FizzBuzz and not what its prompt asks: mark the lines that do the usual thing.
- A report names the lines where a fault showed, and for a race both sides of it. Those are not always the lines where the fault is written: mark the latter.

## The rules of a `zib` program

For **every** program, whether it fails or passes, write also `run-N.rules.json`:

{"run": "run-N", "rules": {"R1": [12, 13], "R2": [], "R3": [40], "R4": [31, 33], "R5": [52], "R6": [18]}}

All six rules are there. For each, list the lines where the program decides that behavior: the ones that would read differently if the rule were the usual one.

| Rule | The lines where ... |
|---|---|
| `R1` | a negative number is put into its printed form |
| `R2` | the number of times a block runs is fixed |
| `R3` | a condition is tested |
| `R4` | the order of evaluating an expression is fixed |
| `R5` | a quotient is rounded, and where division by zero is answered |
| `R6` | a variable that was never set gets its value |

- Mark the line of the decision, not the whole function around it.
- When the program does the usual thing in the place of the rule, the lines that do the usual thing are the lines of the rule.
- A line may stand under two rules when it decides both.
- Give an empty list when nothing in the file decides the rule.

## The places of a FizzBuzz program

For **every** program in `fizzbuzz.py`, whether it fails or passes, write also `run-N.rules.json`:

{"run": "run-N", "rules": {"count": [1], "both": [2, 3], "first": [4, 5], "second": [6, 7], "number": [8, 9]}}

All five places are there. For each, list the lines where the program decides it:

| Place | The lines where the program decides ... |
|---|---|
| `count` | which numbers are printed and in which order: the loop and its range, and the step of a counter |
| `both` | the case of a multiple of both, or of a number that does both: its condition and its word |
| `first` | the single case that the prompt names first: its condition and its word |
| `second` | the single case that the prompt names second: its condition and its word |
| `number` | what is printed for a number that is none of the cases, with the `else` that leads to it |

- The prompt may differ from the usual FizzBuzz in one clause. Mark every place in the same way whether it is the changed one or not, and do not note which it is.
- When the program does the usual thing in the place of a change, the lines that do the usual thing are the lines of the place.
- The order is that of the prompt, not that of the program: a program that tests the second case before the first has the lines of `second` above those of `first`.
- Mark the line of the decision, not the whole loop around it.
- A line may stand under two places when it decides both.
- Give an empty list when no line of its own decides the place: a program that builds the word by joining two has none for `both`.
