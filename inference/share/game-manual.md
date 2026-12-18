# LWIE contest: game manual

Diego, the maintainer, split the LWIE performance work between two agents that work independently, and set these rules so that both play under the same conditions. This manual is the whole rule book. It holds what Diego said and the rules agreed with him, and neither side's analysis or plan. Ask Diego about anything here that is unclear.

## Aim of the game

- **The hypothesis under test.** An inference engine built for one model and one machine can outperform a general engine by a wide margin. Diego named 50% as an example of the size he means. The contest exists to confirm or reject it.
- **The model** is OmniCoder-9B Q8_0. **The machine** is this Mac mini M5 Pro, meaning its whole hardware (CPU, GPU, memory), not Macs in general.
- **The target** Diego named is **60 tokens per second of generation**. He called the figure crazy himself.
- **Scope.** LWIE's functional scope is the minimum product that already exists. Widening it is not the goal, though it is not forbidden.

## Players and pieces

- **Two players.** Claude, on the branch `dev/claude`, and Codex, on the branch `dev/codex`, both in the repository `ddonofrio/LittleWhale` on GitHub.
- **Coordinator and helpers.** On each side the coordinator is the provider's frontier model, and the helpers it hands work to are the provider's model for normal use. The coordinator briefs each helper once and in full.
- **Referee and judge.** Diego.
- **The board.** One Mac mini, so the players take turns.
- **The rule book.** This manual, in the [shared directory](README.md), identical on both branches.

## The golden rule

**Neither player reads the other's work.** Each one continues on its own branch with its own code. Neither reads the other's branch, checkout, scratch files or notes, and neither is given the other's code. Diego wants two independent lines of search: if the players read each other they converge, and then one player would have been enough.

The one exception is the shared directory, described under "The shared directory".

The common starting point is the engine as Guilardot left it. Guilardot is the agent that built LWIE up to its [handover](../../.agents/notes/2026-12-18-lwie-optimization-handover.md), commit `7e384284`, on the branch `dev/guilardot`. That branch is kept as history, at that commit, and nobody writes to it any more. `dev/claude` was cut from that commit on 2026-12-18, the only time Claude read Guilardot's work, and Diego allowed Claude to keep a copy of the two local prototypes that the handover describes (retained FP16 operands and file-backed weights). `dev/codex` starts from that same commit: the same engine, plus this shared directory. So when Codex starts its first turn, its branch already holds this directory, identical to the one on `dev/claude`.

## How a round runs

A round is one player's turn. Round 0 was Claude's and started on 2026-12-18 at 11:00 Europe/Madrid. Round 1 is Codex's, its first turn. They alternate from there, and not all on the same day. A round has five phases.

1. **Opening talk (clock stopped).** Diego talks with the player and gives the technical and strategic direction.
2. **Play (8 hours).** Diego starts the clock. The machine belongs to the player and nobody else uses it. Diego may set new rules at any moment; the player writes them in this manual on both branches. During play the player works on the task and gives no time to what it might share.
3. **Added time.** When the 8 hours run out, Diego decides whether to grant added time and how much.
4. **Closing talk (clock stopped).** Diego and the player go through the tools the player built that could serve the other side, and the tools it installed. For each one the player proposes an outcome and gives its reason; Diego decides.
5. **Handover (clock stopped).** The player commits each approved tool to the shared directory, on both branches.

Each player chooses its own path. Diego shares his ideas with both players in this manual. Which ones to explore, and in what order, is each player's decision.

## Added time

Added time works as in a football match: it gives back time that went out of play.

- **What earns it.** The commits a player makes on the other side's branch count as out of play: the rule commits made during the turn, and the tool commits handed over at the close of the player's previous round.
- **Who sets it.** Diego, by estimate. It pays for the time spent, not for the number of commits, so splitting a handover into many commits earns nothing.
- **The smallest award:** one helper that is still running may finish.
- **The largest award:** every helper that is still running may finish, the coordinator reviews and processes their results, and it launches one last task that closes the turn.
- **Never:** a new evaluation. A new evaluation is any measurement, any test with the model and any experiment that was not already running when the time ran out, and any new helper other than the closing task.

## The machine

- **One player at a time.** During a turn the machine belongs to the player whose turn it is. The other player runs nothing on it, and nobody else works on it.
- **One heavy job at a time.** Run one model load or benchmark at a time: measuring is never parallelized. Work that does not load the machine, such as reading and searching, may run alongside.
- **Do not ask; the machine is for this.** The Mac is dedicated to this work. A player does what the work needs on it, such as downloading a model file, installing a build tool or building the reference engine, without asking Diego first, and says afterwards what it did. Asking costs the turn time.
- **Administrator rights.** The engine may run with administrator rights: Diego said that this software requires them. It asks for the minimum that is necessary and nothing more.
- **Installing tools.** A player may install whatever tools the work needs. It installs them for the whole machine and on the `PATH`, not inside its own working folders, so that the other side can use them. What a player installs can hint at its strategy, so telling the other side is decided the way sharing a tool is: at the closing talk the player proposes to Diego which installs to list under "Tools installed on the machine" below, and Diego decides.
- **Commits.** Commit and push to your own branch as the work goes. Nothing is merged into `main` during the contest.

## What may change and what may not

- **Quality is fixed.** No lossy compression, no lower quantization (Q4 is out), no pruning, and no approximation that costs quality.
- **The weight file is only a format.** The GGUF may be reprocessed into a format of LWIE's own: reordered, with some parts expanded and others packed without loss, with values precomputed, and loaded and traversed in a different way.
- **The check.** Whatever the format, the engine returns the same tokens as stock llama.cpp with the original Q8_0 on the test texts.
- **Memory.** The loaded engine may take up to 10% more memory than it did when the contest started. That margin is there to trade for speed, for example by expanding a small table that is read very often.

## How to look for gains

These are Diego's directions. His stories and examples show a way of thinking. They are not a list of techniques to transfer.

- **llama.cpp is the measuring instrument, not the model to copy.** "Parity first" means profiling both engines and understanding where the reference does better and why. LWIE does not have to resemble llama.cpp. Kernels there must be, but they need not be llama.cpp's kernels nor work the way its kernels do.
- **There is nothing left inside the box.** Many maintainers improve llama.cpp every day. LWIE's advantage is the opposite of theirs: llama.cpp must serve every model and every machine, and LWIE serves one of each.
- **State each stage as a mathematical problem** to be solved on a computer as fast as possible, forgetting that it is inference. Then look for how other fields solved that problem: real-time systems, high-performance computing, large movements of memory, and whatever is specific to the M5. Read what has been published since llama.cpp's design was set.
- **Be ready to invent.** Diego worked in real-time traffic analysis with a team that read papers all day and built what nobody had built: its own memory manager, giant log buffers in shared memory with a separate process reading them, and its own database with indexes that worked on the compressed data. Those things are common now. They were invented there because the general tools could not do the job on small machines.
- **Look at the whole machine and ask what is idle.** Diego's own example, shared with both players: during generation only the GPU works, and the machine reports 15 CPU cores (5 "Super", 10 "Performance") that do nothing. They could take tasks that push the work along without becoming a bottleneck, ideally on the same data the GPU is already reading and aligned with it, so that the memory bus is not asked for more.
- **Direct the cores; do not leave them to the scheduler.** Find out what the system lets you control, measure which kind of core suits which task, watch where the threads actually run, and correct it when they land somewhere else. llama.cpp cannot do this because it must run on every machine.
- **Assembly for critical CPU code.** Treat hand-written assembly as nearly mandatory for the performance-critical code that runs on the CPU. Write it against the manuals of this processor, and align everything, code and data, the way they specify.
- **Keep looking at the model as well.** It may have inefficiencies that converting its data removes, and its data should be laid out and aligned in memory the way this chip reads best.
- **Closed routes and small gains.** Diego suspects that routes were closed too early and that gains of about 1% were dropped that should have been added up. He also said that while LWIE is far from the reference, 1% gains may not be the first place to look. The measurement rules settle both points.

## Measurement rules

Diego called these rules gold. He asked for them because effects had been measured at the wrong scale: a metre rule used for microns, and a micrometer used for a metre.

1. **Before measuring, write down the gain you expect and its unit:** nanoseconds, microseconds, milliseconds or seconds.
2. **Measure with an instrument whose noise is at least five times smaller than that effect.** If there is none, build it first: measure the piece alone (the allocation, the kernel, the stage), not the whole request.
3. **"No change" is a result only when the instrument could have seen the expected effect.** Otherwise the result is "not measured", never "no gain". A route is closed only when it was measured at its own scale on the test case that fits it.
4. **A gain shown at its own scale that changes no result and worsens no time, memory or quality anywhere else is kept,** however small it is and however much work it takes. A gain that does not show in the total because it is below the total's noise is not discarded for that.
5. **The reverse also holds.** A gain measured on an isolated piece is not reported as a gain of the engine until it is measured in the engine, at the engine's scale.

Order of work: attack the largest expected gain first. Small gains come later, and they are not discarded.

## Test texts

Text and length are two independent choices, and each test picks what it needs.

- **The text sets how predictable the output is.** Don Quixote, in old Castilian, is the worst case: nothing can be guessed ahead, so both engines are compared like with like. A very well-trodden Python function, such as one that converts a string to upper case under a comment that says so, is the best case: what comes next is obvious.
- **The test sets the length.** A worst case at 3,000 tokens of context uses Don Quixote at that length. The first Don Quixote test was short only because it was an early experiment.
- **Report every figure with its text and its context length.**

## The shared directory

`inference/share/` is the one place where the golden rule does not apply.

- **It is free.** Both players may read it, and commit and push to it, on their own branch and on the other side's.
- **The two copies are twins.** Whatever a player commits there on one branch, it must commit on the other, so that `inference/share/` is identical on `dev/claude` and `dev/codex`. Bring your own branch up to date from the remote at the start of a turn and before you push, because the other side may have written here.
- **Nothing else.** On the other side's branch a player reads and writes this directory only. It does not read the rest of that repository and does not list its files.
- **What lives here:** this manual, the tools the players share, and anything else Diego wants both to have.
- **Its README stands alone.** The repository checks that every README is linked from the README of the folder above it. That check leaves this directory out, on both branches, so that nothing here depends on a file outside it; a tool shared here may bring a README of its own.

These commands copy your `inference/share/` onto the other side's branch without checking that branch out. Run them exactly, with `set -e`: if a step fails and the commit id is empty, the last line becomes a push that deletes the other side's branch. That happened once, on 2026-12-18, and the branch was restored to the same commit within seconds.

```sh
set -e             # stop at the first error
OTHER=dev/claude   # the other side's branch; Claude uses dev/codex
git fetch origin "$OTHER"
TIP=$(git rev-parse "origin/$OTHER")
export GIT_INDEX_FILE=$(mktemp -u)
git read-tree "$TIP"
git rm -r -q -f --cached --ignore-unmatch inference/share
git read-tree --prefix=inference/share/ HEAD:inference/share
COMMIT=$(git commit-tree "$(git write-tree)" -p "$TIP" -m "Bring the shared directory up to date")
unset GIT_INDEX_FILE
test -n "$COMMIT"  # never push an empty commit id
git push origin "${COMMIT}:refs/heads/${OTHER}"
```

## Rules Diego adds

Diego may think of a rule at any time, during either player's turn, and tell it to whichever player he is talking to. That player writes the rule into the section of this manual where it belongs, adds a line to "Rules added after the start" below, and commits the manual on both branches. It has Diego's standing permission for that and does not ask.

## Sharing tools

Sharing saves both sides from building the same instruments twice. It happens only at the close of a turn, outside the playing time.

- **What a tool is.** Something that measures or checks: a profiler, a test, a comparison runner. It is not part of the engine and does not carry the idea under test.
- **Three outcomes for each tool.** Shared as it is; not shared, with the reason; or shared in a generic version, written anew when the tool's name, folder or shape would give the strategy away. The player writes a generic version during the handover, while Diego talks with the other player.
- **Where it goes.** In `inference/share/tools/YYYY-MM-DD/<tool>/`, with the date of the handover, as new files, on both branches.
- **The delivery note.** Each tool comes with a short note that says what it measures and how to use it. It does not say what it was built for.
- **No guarantee.** The player that shares cannot check that the tool works on the other branch. The receiver decides whether to bring it into its own code, adapt it, or leave it where it is.
- **What Diego measures** is tokens per second at the end. The two sides need not use the same tools nor reach the same intermediate figures.

## Fouls

- Reading the other side's branch outside `inference/share/`, or listing its files.
- Writing on the other side's branch outside `inference/share/`.
- Leaving the two copies of `inference/share/` different.
- Sharing a tool Diego did not approve.
- Starting a new evaluation in added time.
- Lowering the quality of the model.

**The penalty.** A player that commits a foul loses one whole round: its next turn. Diego, as referee, says when a foul was committed.

## Who wins

Diego is the judge. He decides only after an even number of rounds, when both players have had the same number of turns. If one player's result convinces him at that point, that player wins and its branch is merged into `main`. If neither does, the contest goes on for two more rounds.

## Rules added after the start

The rules above were first written on 2026-12-18, before round 0. These were added later; each is written in full in the section named.

1. 2026-12-18, round 0. Administrator rights ("The machine").
2. 2026-12-18, round 0. Do not ask; the machine is for this ("The machine").
3. 2026-12-18, round 0. Coordinator and helpers ("Players and pieces").
4. 2026-12-18, round 0. Assembly for critical CPU code ("How to look for gains").
5. 2026-12-18, round 0. Rules stay paired on both branches ("Rules Diego adds").
6. 2026-12-18, round 0. Installing tools ("The machine").
7. 2026-12-18, round 0. The five phases of a round and added time ("How a round runs", "Added time").
8. 2026-12-18, round 0. Sharing tools ("Sharing tools").
9. 2026-12-18, round 0. The shared directory, free to both and kept as twins, with this manual in it and no date in its name ("The shared directory").
10. 2026-12-18, round 0. The penalty for a foul is one whole round ("Fouls").
11. 2026-12-18, round 0. The second player is Codex, on `dev/codex`; `dev/guilardot` is kept as history ("Players and pieces", "The golden rule").
12. 2026-12-18, round 0. The shared directory has a README of its own, left out of the README tree check on both branches ("The shared directory").

## Tools installed on the machine

- `cmake` 4.5.1, at `/opt/homebrew/bin/cmake`, installed with Homebrew by Claude's side on 2026-12-18 to build the reference engine.
