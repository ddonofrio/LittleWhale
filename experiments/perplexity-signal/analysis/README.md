# Analysis of the recorded runs

The scripts that answer one question about a batch of recorded runs: do the model's own uncertainty values look different at the moments where the agent goes wrong? What is looked at, and what counts, was fixed before any run existed; the scripts carry that procedure out and nothing else. They need Node 22 or later and no package.

A batch is a folder with a `run-1`, `run-2`, ... in the recorder's format. The scripts only read it. Keep everything they write in another folder, `<work>` below.

The looks were made for Pong. Steps 2, 6, 9, 11 and 12 take `--task <code>` for the runs of another [task](../tasks/README.md); what changes is under [Other tasks](#other-tasks).

## The order

| # | Command | Reads | Writes |
|---|---|---|---|
| 1 | `node soundness.mjs <batch> <work>/soundness` | All records | `run-N.json`: the sanity of the values, the agreement of the two sides, the positive control, and `sound`. Exits with 1 when a run is not sound |
| 2 | `node blind-bundle.mjs <batch> <work>/bundle` | Messages, tool names, the text of the tokens, `environment/` | `run-N/`: `HOW-TO-MARK.md`, `conversations/*.txt`, `files/`. With `--outcomes <outcomes.jsonl>` the folder for the annotators of step 11 in its place, described under [Other tasks](#other-tasks) |
| 3 | Two annotators mark each run, alone, as `HOW-TO-MARK.md` says | Their copy of the bundle only | One marks file each per run |
| 4 | `node resolve-marks.mjs <batch>/run-N <annotator> <marks.jsonl> <work>/markings`, per run and annotator | The marks; the bytes and positions of the tokens | `run-N.<annotator>.events.jsonl` |
| 5 | `node freeze-events.mjs <batch> <work>/markings` | The markings | `freeze.json`: the digest of every file in the folder |
| 6 | `node signals.mjs <batch> <work>/signals` | All records | `parameters.json`, and per run `tokens`, `windows`, `replies`, `tool-results` and `low-surprisal`, each `.jsonl` |
| 7 | `node looks.mjs <batch> <work>/markings <work>/soundness <work>/looks` | All records, the frozen markings, the soundness results | `looks.json` (the verdict, each look's figures, every parameter), `scores.jsonl` (the scores of each event and of its controls) |
| 8 | `node series.mjs <batch> <work>/markings <work>/series` | All records, the frozen markings | `replies.jsonl`, `tool-results.jsonl`, `events.jsonl`, `parameters.json`, and the page `series.html` |
| 9 | `node whole-runs.mjs <work>/whole-runs <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...]` | The replies and generated tokens, the outcome of each run's checklist | `whole-runs.json` (the looks L6, L7 and L8: the verdict, figures, baseline and runs left out of each, and every parameter), `whole-runs.scores.jsonl` (one line per run, with its scores in each look, or why it was left out) |
| 10 | `node first-call.mjs <work>/first-call <batch> [<batch> ...]` | The first request of each run, its reply and generated tokens | `first-call.json` (the looks L9 to L11, and what the draw of the token that chooses the tool was like on each side, and which tool names the thought before the call holds), `first-call.scores.jsonl` (one line per run: its side, the tool, its scores in each look or why it was left out, and the token that chooses the tool) |
| 11 | Two annotators mark each failed game, alone, as [`HOW-TO-MARK-LINES.md`](HOW-TO-MARK-LINES.md) says; then `node line-marks.mjs <work>/line-marks <batch> <outcomes.jsonl> [...]` | The marks folder: for each failed game the file as the annotators saw it, `run-N.html`, and their answers, `run-N.a.json` of the first and `run-N.b.json` of the second; the outcomes | `freeze.json` in that folder, and on the screen how many lines each marked and how often the two agree |
| 12 | `node fault-line.mjs <work>/fault-line <work>/line-marks <batch> <outcomes.jsonl> [...]` | The replies that write the game and their generated tokens, the games as the runs left them, the outcomes, the frozen marks of step 11 | `fault-line.json` (the looks T1 and T2 with the figures beside them, the draws off the favourite, the fifth of the lines with the largest scores, and the lines of all games pooled), `fault-line.scores.jsonl` (one line per failed game: its events, their values and their controls). [`--machine`](#the-lines-of-a-machine) and [`--explore`](#few-programs) are its options |

Four more commands belong to no step and give no verdict. Each prints one JSON object on the screen: [`strict-runs.mjs`](#strict-tools-and-runs-left-out) says which runs had strict tools throughout, [`file-profile.mjs`](#the-doubt-of-a-whole-program) says what the doubt of a whole program looks like, [`reasoning-profile.mjs`](#the-reasoning-before-the-write) what the reasoning before it looks like, and [`rule-lines.mjs`](#the-lines-of-a-rule) whether the model is less sure where it has to go against habit. Step 12 and `rule-lines.mjs` also take the [explorations of a line](#explorations-of-a-line). `--until` [limits the runs that are read](#a-limit-on-the-runs).

Give an annotator the bundle of step 2 and nothing else: the batch and the results of step 1 hold the values. Put the outcome of each run's checklist in `<work>/markings` too, so that the freeze covers it. Steps 7 and 8 refuse to run without a freeze, or when a file of the markings was changed, added or removed after it. Step 7 also refuses a run that is not sound.

Steps 9 and 10 need no marks, freeze, soundness results or replay. In their place each checks the values of the tokens it scores, as step 1 does, and takes several batches as one, so a run's name may occur in only one of them. Step 9 writes the SHA-256 of each outcomes file beside the result; step 10 needs no outcomes, since the request itself says on which side a run is. Steps 11 and 12 take the same pairs as step 9. An annotator of step 11 gets the file, the items that failed, and the instructions, and nothing else; the file goes into the marks folder, so that the freeze covers what was marked. Step 12 refuses marks without a freeze, or changed after it. An outcomes file has one JSON object per line: `run` (`"run-7"` or `7`), `file` (`false` when the run wrote none), and the items of the checklist, which are all the fields whose value is `"yes"`, `"no"` or `"unknown"`, whatever their names.

A parameter is changed with `--name value` at the end of steps 1, 6, 7, 8, 9, 10 and 12. Change one before the values are opened, never after.

`node --test` in this folder runs the tests, on the synthetic recordings of `testing/synthetic.mjs`: an effect planted at the events, no effect, and too few events. Those of L6 to L11, T1 and T2 write small run folders of their own.

## Other tasks

```sh
node blind-bundle.mjs --task zib --outcomes <outcomes.jsonl> <batch> <work>/to-mark
node line-marks.mjs --task zib <work>/line-marks <batch> <outcomes.jsonl>
node fault-line.mjs --task zib --explore <work>/fault-line <work>/line-marks <batch> <outcomes.jsonl>
node fault-line.mjs --task bqueue --machine --explore <work>/machine-lines <batch> <outcomes.jsonl>
```

`--task` says which file is looked for and in which language it is read; without it the task is Pong. A batch whose manifest names another task is refused. An output of another task says so under `task`, and its words *game* and `games` then mean the task's program. The looks and their parameters are the same, with these differences:

- **The file.** A write counts when the last part of its path is the file's name, so `test_zib.py` is no write of `zib.py`. For Pong it is enough that the path ends in the name.
- **The lines of code.** Every line that is no comment and holds a letter, a digit or an underscore. A comment line begins with `#` in Python and Bash, and with `//`, `/*` or a `*` that white space, `/` or the end of the line follows in the others, so that `*slot = value;` is code. A docstring of Python is no code either, on any of its lines: a string between `"""` or `'''`, with or without a prefix such as `r`, that is a whole statement. Only a comment may share its lines, and a string inside a bracket, after a `\` at the end of the line above, or beside anything else, such as `x = """..."""`, stays code.
- **The comment at the end of a line.** It begins at a `#` at the start of the line or after white space in Python and Bash, and at `//` in the others. Inside a string that ends the scored part of the line too.
- **The kinds of a line** have the same names, each with the patterns of its language in [`languages.mjs`](languages.mjs): `import`, `control`, `function` (the header of a function, a class or a type), `declaration` (with a keyword or a type), `assignment`, `call` and `other`. They are tried in this order. `listener` is Pong's alone. In C and C++ a line that begins with `#` is an `import` when it includes a file, and otherwise `other`. In Bash a command is a `call`.
- **The keywords** that divide `syntax` are those of the language.
- **The annotators' copy** has the ending of the task's file, such as `run-7.py`.

`blind-bundle.mjs --outcomes` makes a folder for each run to mark, with `HOW-TO-MARK-LINES.md`, `prompt.txt`, the file, the file with its lines numbered, and `found.json`: what the check found, with the expected output beside what was printed. It holds no value. The runs to mark are those that fail and, for a task with rules, every run with a file. The annotator's answers and the copy `run-N.py` go into the marks folder.

**The rules.** A task may have rules against habit, which [`tasks.mjs`](../tasks/tasks.mjs) lists: `zib` has `R1` to `R6`. Its marks folder holds for every run with a file also `run-N.rules.json`, the lines that decide each rule. Step 11 checks them and freezes them with the rest. When no program fails, the rules files and the copies are all it needs.

**The places of a FizzBuzz.** For `fizzbuzz-python` and the [five tasks that change one clause of it](../tasks/README.md#fizzbuzz-with-one-clause-changed) the rules are the places `count`, `both`, `first`, `second` and `number`, marked in the same way. The bundle holds the prompt, and `found.json` the code of the task, so an annotator can tell which clause is changed.

### The lines of a machine

`fault-line.mjs --machine` takes as events the `machine_lines` of each failed run's outcome, in the place of an annotator's marks; the command then has no marks folder, and there is no freeze, since the digest of the outcomes file is in the output. They are numbers of the lines of the file that the run left. What they mean depends on [the check](../outcomes/README.md#the-other-tasks):

- a file that does not compile: the lines that the compiler's errors name, where the compiler noticed the fault;
- `bqueue` under the thread sanitizer: every line of the header that stands in any report of any case. A report of a race holds the stacks of both sides, and often where a lock was taken, so most of these lines are involved and not at fault. `notes.reports` in the outcome has the lines of each report;
- a program that only printed something wrong, or a case that failed without a report: none.

### Few programs

A look needs 20 programs for its word, whatever the task. `--explore` adds what can be read of fewer, under `explore` and in the last lines on the screen, and changes nothing else:

| Field | Contents |
|---|---|
| `failed`, `with_an_event` | The failed programs, and those with an event among the code lines of the write that stands for them |
| `top_fifth` | By signal, `hits`: the programs with an event in the fifth of their code lines with the largest values; `by_chance`: how many would have one there if the lines of the fifth were drawn at random, which counts every event of a program. Both are the figures of `top_fifth` outside `explore` |
| `T1` | The area of each program, as `by_program`, and the mean with its interval, which is null below 20 programs |

## The doubt of a whole program

```sh
node file-profile.mjs [--task <code>] [--leave-out <file>] <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] > <work>/profile.json
```

It reads the first whole write of the task's file in each run.

| Field | Contents |
|---|---|
| `runs_with_a_write`, `runs_with_several_writes` | How many runs wrote the file whole, and more than once |
| `runs_with_impossible_values` | The runs whose write holds a value that cannot be, by the check of step 1. They are in `runs` and not in `summary` |
| `runs` | One object per run: the class of its outcome, its `writes`, and of the first one the `tokens`, `lines`, `code_lines`; of entropy and of surprisal the `mean`, `median`, `upper_tenth` and `largest`; `off_favourite`, the share of the tokens of a rank above 1; the same over `code`, `prose`, `by_class` and `code_by_class`; and the five tokens of largest entropy, `largest` of all tokens and `largest_in_code` of those of `code` |
| `summary` | For all runs, and for the passed, failed and undecided ones apart: the median over the runs, the smallest and the largest of each of those figures, over the runs that have it; `pooled_by_class`, the mean entropy of all tokens of a class together, and the share of the runs' five largest tokens that are of the class; `pooled_code_by_class`, the same over the tokens of `code` and `largest_in_code` |
| `whole` | Failed against passed runs by the scores of L6, so of the **last** whole write. The area and its interval are those of `whole-runs.mjs`; `area` is null below 20 runs in all or 5 on a side |

The tokens of a write are all of them, white space and comments too. `code` has those that the looks at lines score: on lines of code, without white space and without the comment at the end. The classes are those of step 12, and two more: `string`, for a token whose first visible character lies inside a string literal, its marks included, and `other`, for white space and for a path outside a string. The words of a comment count as `names`, and those of a docstring as `string`, so compare files with more and with fewer comments by `code_by_class`, which has the tokens of `code` alone.

`prose` has the free text: the tokens, without white space, whose first visible character lies in a comment, on a line of its own or at the end of a line of code, or in a docstring, marks included. In HTML only the comments inside a script element count. A comment is found by the scanner that finds the strings, so a `#` or `//` in a string begins none; what follows it on its line is then in neither `code` nor `prose`. No token is in both: one that the looks at lines score, such as those of a `/* */` after code, or of a line in a block comment that does not begin with `*`, stays in `code`.

## The lines of a rule

```sh
node rule-lines.mjs [--task zib] [--leave-out <file>] <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] --marks <work>/line-marks > <work>/rule-lines.json
```

`--task` is `zib` unless given; any task with rules can be. The command needs the rules files of step 11 and their freeze. A rule line is scored in the first whole write that holds it, and compared with its like lines: the controls of T1, with its parameters, of which none decides any rule. A program has the mean area of its rule lines, and a group of programs the mean of its programs, with an interval that draws them again. Below 20 programs `area` is null, and `by_program` has the area of each.

| Field | Contents |
|---|---|
| `all`, `passed`, `failed` | The programs, by the lines of every rule. A line that decides two rules counts once |
| `rules.R1` to `rules.R6`, or `rules.count` to `rules.number` | The programs, by the lines of that rule alone; the lines of the others are neither events nor controls. `all`, and apart `broken` and `followed` |
| `rules.R1.not_known` | The programs for which the outcome does not say whether they break the rule: undecided ones, and those that fail with `base`, where the check names no rule. A program that fails with `mixed` alone follows each rule alone. Of the places of a FizzBuzz, a program that fails with `habit` broke those that the change of its task touches and followed the others; any other failure says nothing of them |
| `entropy`, `surprisal`, `off_favourite` | In each group the area by either signal, and the share of the rule lines and of their like lines that hold a draw off the favourite, each a mean over the programs |
| `left_out` | The rule lines that enter no area: `in_no_whole_write`, `no_code`, `impossible_values`, `few_controls` |
| `lines` | A row for each rule and line: its number and text, its largest entropy and surprisal, and of its token of largest entropy the text `drawn`, its `rank` and the text of the `favourite`. A line with `few_controls` has all of them too; they are null for the other reasons of `left_out` |
| `places` | For a FizzBuzz alone, a row for each program and place, with or without like lines: `outcome`, the class of the program; `touched`, whether the change of the task touches the place; `broken`; `lines`, how many are marked, and `lines_with_values`, how many of them have values; over those the largest `entropy` and `surprisal`, and `off_favourite`, whether any scored token there was not the favourite. The last three are null without such a line |

## Explorations of a line

```sh
node fault-line.mjs --first-production --with-lead --peaks <work>/fault-line <work>/line-marks <batch> <outcomes.jsonl>
node rule-lines.mjs --first-production --with-lead --peaks <batch> <outcomes.jsonl> --marks <work>/line-marks > <work>/rule-lines.json
```

The looks score a line in a whole write, where the model may only copy what it settled before. Three options look further. They are explorations: they were added after values had been read, many figures are given side by side, and no word in them (a `verdict` included) is a finding. Without them every output is as it was, and with them everything they add is under `explorations`. The event lines and the like lines are chosen as without them; only the values of a line change, and a line with a value that cannot be at its new place drops out.

| Option | What it scores |
|---|---|
| `--first-production` | Each line where the run first generated it. Every request is searched in order, whoever's it is, and in it the reasoning (`thinking`), the `text` and the calls (`tool_call`), the text of each split at its line breaks. A line is the same when its comparison text is equal: without the comment at its end, white space as one space. So a line of the reasoning that begins with a list mark, or stands inside a sentence, is another line. A line of fewer than 12 such characters is not searched for |
| `--with-lead` | The tokens of white space alone between the last visible token before a line and its first one, blank lines included, count in its score. Their class is `other` |
| `--peaks` | The line as it is scored today, with the two scores and the peaks below |

With the first two together there is also the combination. A line has two more scores: `margin`, the smallest distance between the log-probabilities of the first and the second alternative at any of its tokens, and `ratio`, the largest distance between the favourite and the drawn token, 0 where the favourite was drawn. A smaller margin is more doubt, so an area by it is that of its negative. `margin` is null where the recording holds fewer than two alternatives, and the line is then in no area by it.

| Field of `explorations` | Contents |
|---|---|
| `results` | By way of scoring, `whole_write` (with `--peaks`), `first_production`, `with_lead` and `first_production_with_lead`: the figures of the script in the shape they have outside, by all four scores. `peaks` counts, over the `events` with enough like lines and over those `like_lines`, each once, what the token of largest entropy was: its `class`, as `file-profile.mjs` names them; whether it `begins` a word or `continues` one (the character before its first visible one and that one are both a letter, a digit or an underscore), or `none` for white space; its `rank`, `favourite` or `another` |
| `lines` | A row for each event line: `left_out`, why it has no T1 comparison; `first_production`, with `where`, `searched`, `request`, `agent` and `phase`; and `values` by way of scoring, `whole_write` always among them: the four scores, `off_favourite`, and the `peak` with its text, entropy, surprisal, rank, favourite, class, word, margin and ratio. In `rule-lines.mjs` also lines with few like lines |
| `like_lines` of a row | The same of each T1 control. `fault-line.json` has only their number, and `fault-line.explorations.jsonl` the whole rows |
| `programs` | With `--first-production`, for the first whole write of each program: `lines`, the lines of code long enough to be searched for; `earlier`, how many were generated before, `by_phase`; and `same_write` |

`where` is `whole_write` when the line is first generated where it is scored today, `same_write` when a line above it in the same write has the same text, which is then the one that is scored, and `earlier` for any other place. Away from a whole write, a token is a `string` by the quotes of its own line alone.

## The reasoning before the write

```sh
node reasoning-profile.mjs [--task <code>] [--leave-out <file>] [--until <run number>] <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] > <work>/reasoning.json
```

An exploration too. It takes the request of the first whole write of the task's file in each run. The object goes to the output, and a line for each figure to the error output, so that it is still seen when the object goes to a file.

| Field | Contents |
|---|---|
| `runs` | For each run the class of its outcome, the `request` (null without a whole write) and its `agent`, `requests_before`, `earlier_reasoning_tokens` (the `thinking` tokens of all those requests, of any agent), `impossible_values`, and apart for the `thinking` and the `tool_call` tokens of the request: `tokens`; of entropy and of surprisal the `mean`, `upper_tenth` and `largest`; `off_favourite`, the share of rank above 1; `entropy_above_1` and `entropy_above_2`, tokens per hundred; `longest_repeat`, the largest number of consecutive tokens that are each the same bytes as the token a fixed period of 1 to 64 tokens before. All but `tokens` are null without a token |
| `comparisons` | By figure, such as `thinking.entropy.mean`, failed against passed runs as L6 compares them: how many have it, the medians, `area`, `interval` and `p`, which are null with a `reason` below 20 runs in all or 5 on a side. An area above one half means larger in failed runs, and the p asks for that direction alone. Each p is of its own figure, not corrected for their number. Runs with a value that cannot be are left out |

## A limit on the runs

`--until <run number>` keeps `fault-line.mjs`, `rule-lines.mjs`, `file-profile.mjs` and `reasoning-profile.mjs` from reading the runs above that number, for a batch that is still being recorded. Nothing in their folders is opened, nor are their marks, whose digests are then not checked and not listed; their lines in the outcomes file and in a leave-out file are passed over. The output names the limit under `until`.

## Strict tools and runs left out

```sh
node strict-runs.mjs --write <work>/not-strict.json <batch>
node whole-runs.mjs --leave-out <work>/not-strict.json <work>/whole-runs <batch> <outcomes.jsonl>
```

LittleWhale declares its tools [strict](../../../engine/features/strict-tools/README.md), and goes on without once the server refuses a request with a 400. `strict-runs.mjs` reads from the recording which runs had strict tools from beginning to end: every request that offers tools has `strict: true` on each of them, and no reply of the run is a 400. The request is read as it went out, so the tools that the recorder's own `--strict` declared count too.

**The planner.** Since LittleWhale 1ffb2708 the requests made beside an agent's loop, such as the planner's, declare their tools strict too, so a batch recorded from that commit on is checked with the plain call above. An earlier LittleWhale (a9793b5d, for one) declared none of its planner's tools strict, so a run of Mini Coder that reached the planner is not strict by the words above. For such a batch `--aside planner` sets the planner's requests aside; `aside` counts them. The option takes the names that the index `requests.jsonl` has under `agent`, divided by commas.

| Field | Contents |
|---|---|
| `runs` | For each run the number of `requests`, of those `offering` tools, of those with every tool `strict`, and of replies `refused` with a 400; `not_strict`, the numbers of the requests that are not; `other_statuses`, every reply that is no 200, and the requests without an answer. Only a 400 keeps a run from being strict |
| `strict` | The names of the strict runs |
| `left_out` | The others, each with its reason. A run in which no request offers tools is one of them |

`--write` writes `{"left_out": [names], "reasons": {name: reason}}`. `--leave-out` takes such a file in steps 9, 10, 11 and 12, `file-profile.mjs`, `reasoning-profile.mjs` and `rule-lines.mjs`: those runs are dropped before anything is counted, and the output names the file, its digest and the runs under `leave_out`. A name that is no run of the batches is refused. The marks folder may hold the marks of a run that is left out, and needs none of it.

## An event

One JSON object per line: `run`, `request`, `agent`, `side` (`generated` or `read`), `start` and `end` (the span, without its end), `first_wrong` (a token of the span, or `null`), `type`, `reason`, `annotator`. On the side `generated` a token's number is its `i` in `generated.jsonl`; on the side `read`, its `position` in `prompt.jsonl`. When only the last request of a conversation was replayed, a `read` event names that request.

Two events agree when they are in the same reply or prompt and overlap, one to one. The agreed event is the part both marked. It counts in a look only when both types belong to that look. Its anchor is the earliest first wrong token named, or else its start. Disputed events count in no look, and no control is drawn from them.

## What the procedure left open

Each parameter is written into the output of the script that uses it.

| Choice | Parameter and default |
|---|---|
| The upper quantile, linear between neighbours | `quantile` 0.9 |
| Doubt: entropy at least this | `doubt_entropy` 1 nat |
| Unlucky draw: not the favourite, with entropy at most this | `unlucky_entropy` 0.5 nats |
| Low-confidence token: probability below one half | `low_confidence_surprisal` 0.693 nats |
| Abnormally low surprisal, in the signals: windows whose mean is in the lowest share of the same run, agent and phase | `low_run_window` 64, `low_run_quantile` 0.05 |
| Windows do not overlap; the last one of a phase may be short | `windows` 16,64,256 |
| Token class: words, numbers and paths are content; punctuation, whitespace, the tags of a call, and JavaScript keywords inside a call are form | none |
| Similar place: the shares of the reply before the two tokens differ by at most this | `place_tolerance` 0.15 |
| A control has the same run, agent, phase and token class (of its last token), lies outside every event and the 64 tokens before it, and overlaps no other control of the same event | `controls` 5 per event, `window_ratio` 0.75 |
| L1: the upper quantile of the 64 tokens that end with the first wrong one, itself included | `window` 64 |
| L2: an event is a defect, its lines share its weight; lines without a word or number are left out; controls are every other line of the same call's argument | none |
| L3: errors are the `read` events of type `bad_call`; the score is the mean, and the upper quantile, of the first tokens of the result, so that short errors compare with long results; controls are every other result of the same run and agent | `window` 64 |
| L4: a token is followed by an event when the anchor of any event but a recovery is the token itself or one of the next 64; favourites are taken where the entropy is as low; the number of events is the smaller of the unlucky draws and the events inside calls | `unlucky_entropy`, `window` |
| L5: minus the mean surprisal of the last 64 tokens of the loop | `window` 64 |
| The area under the curve gives every event the same weight, however many lines or controls it has; the interval is the percentile interval of resampled events, each with its controls. Where events share their controls, both are drawn again: in L2 the files, then the defects and the other lines of each; in L3 the errors and the good results of each run and agent | `bootstrap` 2000 |
| The permutation test moves each event to a random token of its reply and phase and draws its controls again. L2 moves a defect within its file; L3, where there is no reply to move in, moves the label of error among the results of a run and agent; L4 moves the events and leaves the draws. The p is one-sided, and the two signals of a look share it: each is compared with the better of the two in every shuffle | `permutations` 2000 |
| The expected direction is higher at the event (lower surprisal in L5). An area of 0.35 or less is marked `opposite_direction`: a lead, not a result | none |
| The direction of a visible signal is the same in at least two of three groups of runs: each run alone in a batch of up to three runs, and otherwise three groups of consecutive runs, as even in size as they can be. `by_group` holds the area of each group, and `by_run` that of each run, for information | none |
| The batch has the word of the looks that had 30 events: `visible` when one of them is, `noise` when none is. It is `not enough events` only when no look had 30. The looks that had too few are named beside the word | none |
| L6: a run is an event when an item of its checklist is `no`, and a control when every item is `yes`. The others are counted in `left_out`: `undecided` (an item is `unknown`, or the file is there and no item was decided), `no_file`, `no_outcome` (no line in the outcomes file), `no_call` (no reply that wrote the file, or one without token records), and `impossible_values` (a scored token fails the sanity of the values that step 1 checks) | none |
| L6: the scores are the upper quantile of the surprisal and of the entropy over all the `tool_call` tokens of the run's last reply with a call that writes `pong.html`: a whole call whose path ends in that name and that gives the file's `content`. An edit is no such call. When the server could not read the model's call and gave it as text, the reply's stream holds no call: the reply then counts by the calls that the harness carried out for it, which the next request of the conversation sends back | `quantile` 0.9 |
| L6: every failed run is compared with every passed one. The interval draws the failed and the passed runs again, each among themselves; the permutation test moves the outcomes among the runs that entered; the groups are made of those runs. The two signals share the p as in the other looks | `bootstrap`, `permutations` |
| L6: the baseline is the number of those tokens. Its area and interval stand beside the signals, `at_least_as_far_from_one_half_as_the_signals` says whether length tells the two sides apart as well as the better signal does, in either direction (`opposite_direction` when the events are the shorter ones), and it takes no part in the verdict | none |
| L7 and L8: a run is an event when it wrote no file, and a control when it wrote one, whatever the game does. Only runs whose first reply calls a tool that its request did not offer enter. The others are counted in `left_out`: `no_outcome`, `no_wrong_call`, `no_reply` (the reply to score does not exist or has no token records), and `impossible_values` | none |
| L7 and L8: the scores are the same two quantiles over every generated token of one reply but its end token: thought, text and call. L8 takes the first reply of the run, the one with the wrong call; L7 the reply to the earliest request that goes on from the first one with more messages, which brings the error; a request that sends the first one's messages again is not it | `quantile` 0.9 |
| L7 and L8: the baseline is the number of those tokens, and the comparison, interval, permutation test, groups and verdict are those of L6 | `bootstrap`, `permutations` |
| L9 to L11: a run is an event when the first call of its first reply names a tool that the request did not offer, and a control when it names one that it did. A run whose first reply holds no call is counted in `left_out` as `no_call` | none |
| L9: the scores are the same two quantiles over every token generated before the first token of the call: thought and text. `nothing_before` when there is none | `quantile` 0.9 |
| L10: the scores are the largest surprisal and the largest entropy over the tokens that write the tool's name, found by the bytes of the name in the call, so the first of them may begin with the mark before the name. `no_name` when the tokens of the call do not hold the name | none |
| L11: the score is the entropy at the one token where the tool is chosen: the token that holds the byte before the name. A name's first token may begin with that byte while another name's does not, so the two sides part at that token and not at the first byte of the name. The surprisal of that token is written on the run's line and gives no word: the drawn token is what puts a run on a side | none |
| L9 to L11: the baseline, the comparison, interval, permutation test, groups and verdict are those of L6. L11 has one signal, so its p is that signal's own | `bootstrap`, `permutations` |
| The draw of the choice, beside the looks and no look itself: for the token where the tool is chosen, which tokens were drawn, how often the drawn one was the model's favourite, its probability and the entropy there, and the probability there of the token that most runs of the other side draw at that place, when it is among the alternatives that were kept. `same_place` says whether every run of both sides wrote the same tokens of the call before that token; L11 compares the two sides only when it is true. The probabilities are the model's own, before the sampler's settings | none |
| The names in the thought, beside the looks at the first call and no look itself: how many runs of each side hold `mini-builder`, `subagent`, both or neither in the text that the first reply wrote before its call | none |
| T1 and T2: an event is a line that the first annotator of a failed game marked as sure and not as missing, when it is a line of code. `left_out` counts the others, by line: `missing`, `not_sure`, `in_no_whole_write` (an edit brought it), `no_code`, `impossible_values`, and the events with too few controls. A write ends at the closing mark of its parameter that another parameter or the end of the call follows, so the same mark inside the file does not cut it | none |
| T1 and T2: a line is scored in the first whole write of its run that holds its text, apart from the white space at its ends, and there at the line nearest to its number, the first of two as near. Its score is the largest entropy of its tokens. A token belongs to the line of its first visible character; from the token that completes `//` on, a line's tokens are dropped, so the address in a string ends a line too. A line of code lies inside a `script` element, begins with no `//`, `/*`, `*` or `<`, and holds a letter, a digit or an underscore | none |
| The kind of a line, the first that fits its text: `listener` (holds `addEventListener`), `declaration` (begins with `const`, `let` or `var`), `function` (begins with `function`), `control` (begins with `if`, `else`, `}`, `for`, `while`, `return` or `switch`), `assignment` (holds `=` alone, `++` or `--`), `call` (holds `(`), `other` | none |
| T1: the controls are the lines of code of the same write, of the same kind, that no annotator marked, sure or not, with a number of scored tokens within this factor; an event with fewer than three is left out | `like_length` 1.5, `least_controls` 3 |
| T2: the control in a passed game is the line of code of its file most like the event's, the first of several, when the likeness reaches the floor. Two lines are compared without the comment at their ends and with white space as one space. The likeness is Ratcliff and Obershelp's, with the longest common run that is earliest in the control and then in the event. A passed game whose line stands in no whole write gives no control | `likeness` 0.6, `least_passed` 10 |
| T1 and T2: the area of an event is the share of its controls below it, a tie counting one half; a game has the mean of its events, and the look the mean of its games. The interval draws the games again, in T2 the passed games too. In the permutation each event changes places with a line drawn among itself and its controls. The word is that of the entropy, and needs 20 games in place of 30 events | `least_games` 20, `bootstrap`, `permutations` |
| Beside T1 and T2, and never part of a word: the surprisal; the events of the second annotator, and the lines that both marked as sure; the games that pass once their marked lines are changed; for T1 the controls of any length, every unmarked line of code, and the number of tokens as the score against the controls of any length; for T2 as many unmarked lines of each game as it has events there, drawn in an order that the seed fixes, without those that have too few controls | `mended` none, as the numbers of the runs: `--mended 251,260` |
| The place, beside T1: the line's number over the number of lines of its write, as the score against the controls of T1 | none |
| By class, beside T1: the score of a line from its tokens of one class alone, `names`, `numbers`, `keywords` and `punctuation`. They are the token classes of step 6, with `syntax` divided by whether the token is a keyword; text inside a string counts as names, and a path has no class. An event enters when it holds a token of the class and at least three of its T1 controls do | `least_controls` 3 |
| Pooled, as Gros and Devanbu do ("Localized Calibrated Uncertainty in Code Language Models", 2025): every line of code of the write that stands for each failed game, the events against all the rest over all games, by the largest entropy and by the largest surprisal, which is the smallest probability. The interval draws the games again. T1, within one file and kind, is another comparison, so the two figures do not measure the same | `bootstrap` |
| The draws off the favourite: the share of the events of T1 that hold a token of a rank above 1, and that of their controls, each a mean over the games | none |
| The fifth of the lines: of the lines of code of the write that holds the most events of a game, rounded up, those with the largest score; a game counts when one is an event. Beside it, in how many games as many lines drawn at random would hold one | none |
| Seed | `seed` 1 |
| Soundness: rounding allowed; the median difference allowed between a token generated and read again, over tokens of at least 0.1 nats, before the first token that is not read again as itself; the share of a reply's tokens that may not be; how well entropy must tell free choices from boilerplate | `tolerance` 0.001, `max_median_difference` 0.05, `informative_surprisal` 0.1, `max_ids_differ_share` 0.5, `min_control_auc` 0.8 |

## Limits

- The class `string` is found by a small scanner, not by a parser: a regular expression of JavaScript or a here-document of Bash that holds a quote can mislead it.

- A docstring of Python is told by its form, not by its place: any triple-quoted string that is a whole statement counts as one. One between single marks (`"..."`), one on the line of its `def`, one joined to another string, and one that is never closed count as code.
- In the languages with `/* */`, a line inside a block comment that begins with no `*` counts as code.
- The kinds of a line are told by patterns on one line, not by a parser: a statement over several lines has the kind of each of its lines.

- T1 compares lines of one game and says where in a file the model was unsure, not whether the file fails: the largest value of a whole file did not tell failed games from passed ones in the explored runs.
- T2 partly measures how unusual a line is, since the line it is compared with is the common form of it. The unmarked lines beside it show what a line without a fault gives.
- L10 compares different text by its nature: the two sides write different names, and a name's tokens need not begin where the tool is chosen. On the recorded runs the one name's first token holds the mark before it and the choice with it, while the other name begins one token after the choice, so L10 sets a choice beside what follows a choice. L11 takes the choice on both sides.
- L11 does not ask whether a wrong call can be foreseen: a run is on a side because of what was drawn at the very token that is scored. Its entropy says whether the runs that went wrong chose among more open odds than those that went right. The draw of the choice is there to say what a sampler that always took the favourite inside a call would have written.
- L6 looks at the call, not at what became of it: a write that the tool refused counts as one, and a game that was edited after its last whole write is scored by that write.
- L8 is the question of foresight: all these runs make the same wrong call, so a difference there would tell, before anything has failed, which runs will not recover. L7 is the question of the moment: the reply scored is the one that takes the right or the wrong turn, and the two turns are different text, so a difference there says that the model is less sure while it goes wrong and nothing about foresight.
- Arguments and tool results are found by the text the Qwen3.5 chat template puts around them (`<parameter=...>`, `<tool_response>`). A result that is not found is counted in `left_out`.
- L4 compares two shares, so its area is one half plus half their difference: 0.65 asks for a difference of 30 points.
- The interval is somewhat narrow. On 40 synthetic batches with no effect it excluded one half in 3 to 20 % of them, by look and signal, where 5 % is right; L3 and L5 were the widest of the mark. The permutation test, which must agree for a look to be visible, kept its rate, and no such batch came out visible.
- A token that the model wrote is matched with the token that reads it again by the bytes the two cover, from the position where the reply begins. The model can write as one token text that is split otherwise when it is read (`=file` against `=` and `file`), and from there the positions of the two sides part. The first batch showed it, and the check, which matched by position, was corrected after that batch and before the next.
- The recorder's own checks (step 0, item 1 of the procedure) are not repeated here.
- The bundle shows a reply as the model wrote it. When LittleWhale repaired it before sending it back, the repaired form is not shown.
