# Free text told apart from code in the perplexity analysis

The first looks at Python programs in `experiments/perplexity-signal/` showed the model's doubt largely in the words of docstrings and comments. The analysis hid this: docstring lines counted as lines of code, so they were in the `code` figures and could be taken as like lines, and the figures by class mixed code with the words of comments.

- A Python docstring, a triple-quoted string that is a whole statement, became no code in `linesOfText`, as a comment line is none. So `rule-lines.mjs` and `fault-line.mjs` no longer take its lines as events or controls. The form is the entry `docstring` of the language in [`languages.mjs`](../../experiments/perplexity-signal/analysis/languages.mjs), which also says where the free text of a file stands.
- [`file-profile.mjs`](../../experiments/perplexity-signal/analysis/file-profile.mjs) gained `code_by_class`, `prose` and `largest_in_code` for each run, the spread of the first two and `pooled_code_by_class` in the summary. What they hold is in the [analysis README](../../experiments/perplexity-signal/analysis/README.md#the-doubt-of-a-whole-program).

The profiles of Python batches have to be made again, since `code` and `code_lines` no longer hold docstrings. For Pong every figure that was there stayed the same, and the outputs of the other looks stayed the same byte for byte. Lines of a block comment that begin with no `*` still count as code; this was left as it was.
