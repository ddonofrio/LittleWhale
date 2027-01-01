# The tasks

What the user asks Mini Coder in a run. A task is data: a code, a prompt, the one file the prompt asks for, the file's language, and the check that decides the run afterwards. [`tasks.mjs`](tasks.mjs) holds them all, and `prompts/` the texts too long for it. The launcher takes one with `--task <code>` ([Launching](../README.md#launching)) and sends its prompt as the user's only message.

| Code | The file | What it asks | `check` |
|---|---|---|---|
| `pong` | `pong.html` | The game Pong in one HTML file | `game` |
| `hello-<language>` | `hello.py`, `hello.js`, `Hello.java`, `hello.c`, `hello.cpp`, `hello.rs`, `hello.sh` | A program that prints `Hello, World!` | `output` |
| `fizzbuzz-<language>` | `fizzbuzz.py`, `fizzbuzz.js`, `FizzBuzz.java`, `fizzbuzz.c`, `fizzbuzz.cpp`, `fizzbuzz.rs`, `fizzbuzz.sh` | The numbers from 1 to 100 with Fizz and Buzz | `output` |
| `fizzbuzz-<change>-python` | `fizzbuzz.py` | The prompt of `fizzbuzz-python` with one clause changed, as [below](#fizzbuzz-with-one-clause-changed) | `output` |
| `zib` | `zib.py` | An interpreter for a small language that the prompt invents; six of its rules go against habit | `zib` |
| `bqueue` | `bqueue.hpp` | A bounded blocking queue for many threads, as a C++ header | `bqueue` |

`<language>` is `python`, `javascript`, `java`, `c`, `cpp`, `rust` or `bash`. The prompts come from the design of the stage, `play-stage.md` of SIGNAL-01 in [LWIE](https://github.com/ddonofrio/lwie)'s journal. [`outcomes/`](../outcomes/README.md) holds the scripts that decide the runs, by `check`.

## FizzBuzz with one clause changed

Five tasks ask for what the model has seen countless times, but for one clause. A program that follows habit prints the usual FizzBuzz, and the check then says `habit`.

| Code | What is changed | The places it touches |
|---|---|---|
| `fizzbuzz-python` | Nothing | None |
| `fizzbuzz-swap-python` | `Buzz` for the multiples of 3, and `Fizz` for those of 5 | `first`, `second` |
| `fizzbuzz-seven-python` | `Buzz` for the multiples of 7 in place of 5 | `second`, `both` |
| `fizzbuzz-down-python` | From 100 down to 1 | `count` |
| `fizzbuzz-both-python` | `BuzzFizz` for the multiples of both | `both` |
| `fizzbuzz-rest-python` | `Fizz` for the numbers that leave a remainder of 1 when divided by 3 | `first`, `both` |

The places are where such a program decides, and an annotator marks their lines in each of these six tasks: `count`, which numbers are printed and in which order; `both`, the case of a multiple of both; `first` and `second`, the two single cases in the order of the prompt; `number`, what is printed for any other number. `rulesOf` gives them as the rules of the task, and `touchedBy` those that its change touches.

## Adding a task

Add a line to `TASKS`, with its prompt in `prompts/<code>.txt` when it has several lines; the newline that ends such a file is not sent. Its `check` is one of those above, or a new one in [`outcomes/check-task.mjs`](../outcomes/check-task.mjs). When the prompt has rules that go against habit and an annotator is to mark where a program decides them, list their codes under `RULES` (for a FizzBuzz, the places its change touches under `TOUCHED`); they are not part of the task that a manifest holds. Then pin its file and the SHA-256 of its prompt in [`tasks.test.mjs`](tasks.test.mjs). Never change the prompt of a task that has runs: they could not be compared with the later ones. A changed prompt is a new task, with a code of its own.
