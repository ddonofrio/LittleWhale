# FizzBuzz with one clause changed in the perplexity experiment

`experiments/perplexity-signal/` had two kinds of Python task: programs that the model knows by heart, and `zib`, which is long and fails for many reasons. To see whether the model is less sure just where a prompt departs from habit, five short tasks were added between the two. Each is `fizzbuzz-python` with one clause of its prompt changed.

- [`tasks.mjs`](../../experiments/perplexity-signal/tasks/tasks.mjs) gained the five prompts, the five places where a FizzBuzz decides as the rules of these tasks and of `fizzbuzz-python`, and which places each change touches ([tasks README](../../experiments/perplexity-signal/tasks/README.md#fizzbuzz-with-one-clause-changed)).
- [`obvious.mjs`](../../experiments/perplexity-signal/outcomes/obvious.mjs) gained their expected outputs, and the code `habit` for a program that prints the usual FizzBuzz in its place.
- The places are marked and frozen as the rules of `zib` are, and [`HOW-TO-MARK-LINES.md`](../../experiments/perplexity-signal/analysis/HOW-TO-MARK-LINES.md) says how. The bundle of a program that fails with `habit` holds the expected output.
- [`rule-lines.mjs`](../../experiments/perplexity-signal/analysis/rule-lines.mjs) reads `habit` as the touched places broken, and gained `places`, the largest values of each place in each program, since files of a dozen lines have few like lines to compare with.

Since `fizzbuzz-python` has places, its bundle holds the passed programs too, and its marks folder needs `run-N.rules.json` for every run with a file. The bundle still shows the prompt and the task's code to the annotator; hiding them was left for later. The other tasks' outputs stayed the same.
