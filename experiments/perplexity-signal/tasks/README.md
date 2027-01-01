# The tasks

What the user asks Mini Coder in a run. A task is data: a code, a prompt, the one file the prompt asks for, the file's language, and the check that decides the run afterwards. [`tasks.mjs`](tasks.mjs) holds them all, and `prompts/` the texts too long for it. The launcher takes one with `--task <code>` ([Launching](../README.md#launching)) and sends its prompt as the user's only message.

| Code | The file | What it asks | `check` |
|---|---|---|---|
| `pong` | `pong.html` | The game Pong in one HTML file | `game` |
| `hello-<language>` | `hello.py`, `hello.js`, `Hello.java`, `hello.c`, `hello.cpp`, `hello.rs`, `hello.sh` | A program that prints `Hello, World!` | `output` |
| `fizzbuzz-<language>` | `fizzbuzz.py`, `fizzbuzz.js`, `FizzBuzz.java`, `fizzbuzz.c`, `fizzbuzz.cpp`, `fizzbuzz.rs`, `fizzbuzz.sh` | The numbers from 1 to 100 with Fizz and Buzz | `output` |
| `zib` | `zib.py` | An interpreter for a small language that the prompt invents; six of its rules go against habit | `zib` |
| `bqueue` | `bqueue.hpp` | A bounded blocking queue for many threads, as a C++ header | `bqueue` |

`<language>` is `python`, `javascript`, `java`, `c`, `cpp`, `rust` or `bash`. The prompts come from the design of the stage, `play-stage.md` of SIGNAL-01 in [LWIE](https://github.com/ddonofrio/lwie)'s journal. [`outcomes/`](../outcomes/README.md) holds the scripts that decide the runs, by `check`.

## Adding a task

Add a line to `TASKS`, with its prompt in `prompts/<code>.txt` when it has several lines; the newline that ends such a file is not sent. Its `check` is one of those above, or a new one in [`outcomes/check-task.mjs`](../outcomes/check-task.mjs). When the prompt has rules that go against habit and an annotator is to mark where a program decides them, list their codes under `RULES`; they are not part of the task that a manifest holds. Then pin its file and the SHA-256 of its prompt in [`tasks.test.mjs`](tasks.test.mjs). Never change the prompt of a task that has runs: they could not be compared with the later ones. A changed prompt is a new task, with a code of its own.
