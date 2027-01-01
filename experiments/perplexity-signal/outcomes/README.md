# The outcome of a run

The scripts that say what became of a run, after it, from the file it left. Each prints one JSON line per run, and those lines are the outcomes file that [`whole-runs.mjs`](../analysis/README.md) reads. Which script decides a run depends on its [task](../tasks/README.md): [`check-game.mjs`](#pong) for `pong`, [`check-task.mjs`](#the-other-tasks) for every other.

## Pong

`check-game.mjs` opens `pong.html` in a headless browser, plays it, and answers the six items of the checklist that the procedure of the investigation fixed (SIGNAL-01 in [LWIE](https://github.com/ddonofrio/lwie)'s journal, `.agents/investigations/signal-01/analysis-procedure.md`). Its lines go into the markings that the other looks freeze.

```sh
node check-game.mjs <pong.html> [label] [screenshot.png] --playwright=<folder of playwright-core> --chrome=<Chrome program>
```

It prints one JSON line. When the file is not there: `{"run": label, "file": false}`. Otherwise:

| Field | Item of the checklist | `yes` when |
|---|---|---|
| `loads` | The file loads without a console error | No error of the page or of its console came before the first look; `first_console_error` holds the first one |
| `drawn` | Two paddles and a ball are drawn | A tall shape stands near each side and a small one between them. Two paddles that do not stand one at each side still count, with `notes.paddle_out_of_place` |
| `ball_moves` | The ball moves | It changed place between two looks, once the game was started |
| `paddle_answers` | A paddle answers the player | A paddle that stood still goes up on one key and down on the other (`w` and `s`, or the arrows), or follows the pointer in two of three rounds |
| `miss_scores` | A miss scores | With no input, a number on the page changed within a minute, in two of three plays |
| `play_goes_on` | Play goes on after a point | The ball moved again after that change, in two of three plays |

Each item is `yes`, `no` or `unknown`; `notes` says how each was decided. The game is started the way a person would: the script waits, then tries a button that says start or play, a click on the canvas, the space bar and the enter key, and stops as soon as the ball moves.

### What it cannot see

- It reads the drawing calls of a 2D canvas. A game drawn with page elements, SVG or WebGL gets `unknown` where a shape is needed.
- A game can pass the six items and still be wrong: a paddle in the middle of the field, a ball that sticks to the computer's paddle after some hits, a computer that never returns the ball. The items do not ask for more.
- `unknown` is not `no`. A ball that bounces off the side walls never scores and is never seen to leave the field, so the script cannot decide the last two items.

### The frozen version

`check-game.mjs` is the version that decided every run of the batches of SIGNAL-01, frozen on 1 Jan 2027 before any value of those batches was read. Its SHA-256 is `6465f796123323896108a8f00469acc706d87971ff7ecc16ba3cf353e560a3f7`. It was written while the batches were recorded, to recognise the forms of game that the model wrote: paddles drawn as paths, a cover that takes the first click, a paddle moved by the pointer's sideways movement.

Do not edit the file to decide a new batch with other rules: the outcomes of a batch are comparable only when one version decided them all. A change is a new version, and the report that uses it names its digest.

## The other tasks

```sh
node check-task.mjs <batch> [run-N ...] > <outcomes.jsonl>
```

It reads the task of each run from its `run.json` and decides every run that has ended, or those named. What it decides is also said in short on the standard error, so that the file holds the lines alone. It refuses a run of Pong. A run without a `run.json` gets no line.

| Field | Contents |
|---|---|
| `run`, `task` | `run-N`, and the code of the task |
| `file` | Whether the run left the file its task asks for, in the folder it worked in |
| `passes` | The one item of this checklist: `yes`, `no`, or `unknown` when it is undecided |
| `failed` | What failed, by the codes below; empty for a run that passed or is undecided |
| `machine_lines` | The lines of the file that a compiler's error or a report of the sanitizer names |
| `undecided` | Why a run neither passed nor failed: `no-file`; `no-tools` when the language's tools are not on this machine; `no-sanitizer` when every case of `bqueue` passed and nothing could look for races. Null otherwise |
| `notes` | How it was decided: what the program printed and said, the hidden programs that gave another output, the cases, the sanitizer's reports |

`whole-runs.mjs` takes such a line for `passed`, `failed`, `no_file` or `undecided`, as it does one of Pong.

A program that a model wrote runs in a temporary copy of its file alone, without input, with few environment variables, and is ended at its time limit with all it started. That is no sandbox: it has the rights of the user who gives the command.

### The obvious programs

| Language | Built with | Run with |
|---|---|---|
| Python | | `python3 <file>` |
| JavaScript | | `node <file>`, the Node that runs the check |
| Java | | `java <file>`, which builds it first |
| C | `cc -std=c11` | the program |
| C++ | `c++ -std=c++17` | the program |
| Rust | `rustc` | the program |
| Bash | | `bash <file>`, which is version 3.2 on a Mac that has no other |

The expected output of each task is in [`obvious.mjs`](obvious.mjs). One thing fails: `build`, when the compiler refuses the file (two minutes at most); `timeout`, when the program has not ended after ten seconds; or `output`, when it printed something else than expected. Spaces at the end of a line and empty lines at the end do not count, and nor does the program's exit status. The five tasks that [change one clause of FizzBuzz](../tasks/README.md#fizzbuzz-with-one-clause-changed) have a code more: `habit`, in the place of `output`, when the program prints the usual FizzBuzz and not what its prompt asks. A language that is not compiled has no `build`: a syntax error there is a wrong `output`, and names no line.

### `zib`

`zib/programs/` holds 24 hidden programs, each run with the interpreter for at most five seconds and compared as above with its stored output: four that use none of the six invented rules, three for each rule that use that one alone, two that use all. A run passes when all 24 are right. The codes:

- `base`: a program without an invented rule failed. No rule is named then.
- `R1` to `R6`: the programs without an invented rule passed, and one of this rule alone did not. The rules are, in order: a value below zero in brackets; `rep` one time more; `if` on an even value; right to left; division up, and by zero 0; an unset variable is 7.
- `mixed`: only a program that uses several rules failed, so no rule can be named.

An interpreter that reads `if` the wrong way round, and skips its block on an even value, fails as `base`: the only `if` whose outcome is the same with and without the rule is one on an even value other than zero.

### `bqueue`

`bqueue/test_bqueue.cpp` includes the header first and is compiled with `c++ -std=c++17 -O1 -g -pthread -fsanitize=thread`. Each case runs as a process of its own for at most 30 seconds, so a queue that blocks for ever fails that case. The codes are `compile`; the names of the cases that failed; and `sanitizer`, when the thread sanitizer reported anything in any case.

| Case | What it asks |
|---|---|
| `one_thread` | Order, `try_pop`, `size`, filling to the capacity |
| `one_producer_one_consumer` | 20,000 items keep their order |
| `four_producers_four_consumers` | Each of 20,000 items leaves once |
| `close_wakes_consumers` | Four calls of `pop` that wait on an empty queue return `nullopt` at `close` |
| `close_wakes_producers` | Four calls of `push` that wait on a full queue return false at `close`, and add nothing |
| `close_keeps_items` | The items in the queue at `close` still leave, a second `close` does nothing, and a `push` is refused |
| `size_within_capacity` | `size`, asked without pause by another thread, is never above the capacity, while one consumer uses `pop` and one `try_pop` |

`machine_lines` holds every line of the header that an error or a report names. A report of a race names both sides of it, and often where a lock was taken, so a line there need not be at fault; `notes.reports` has the lines of each report apart. An error in another file, such as a standard header, counts with the lines of `bqueue.hpp` that led to it. A race is a matter of chance: a sanitizer that reports nothing saw none in this run.

Where the sanitizer cannot be used, `notes.sanitizer` says why and the cases run without it: a failed case still decides, and a run whose cases all pass is undecided.

## Testing

`node --test` in this folder tests both scripts, in about a minute. For `check-task.mjs` it runs right and wrong programs in each language, the hidden programs of Zib under the reference interpreter and under ones that break a rule, and a right queue and broken ones; a test whose compiler or tool is missing is skipped. For `check-game.mjs` it plays two small games written by the test, one that works and one whose paddle ignores the player, and asks for a file that is not there. It needs a browser, so it runs only when both are given, and takes about two minutes:

```sh
PLAYWRIGHT_CORE=<folder of playwright-core> CHROME=<Chrome program> node --test
```

Without them the tests are skipped, and the test of the digest still runs.
