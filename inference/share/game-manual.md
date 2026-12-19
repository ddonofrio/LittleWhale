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
- **Final authority.** Diego approves disclosures, rules, scoring appeals, and the final outcome. The Judge is a distinct role that evaluates results and assigns scores; no particular agent is assigned that role by this manual.
- **The board.** One Mac mini, so the players take turns.
- **The rule book.** This manual, in the [shared directory](README.md), identical on both branches.

## The golden rule

**Neither player reads the other's work.** Each one continues on its own branch with its own code. Neither reads the other's branch, checkout, scratch files or notes, and neither is given the other's code. Diego wants two independent lines of search: if the players read each other they converge, and then one player would have been enough.

The one exception is the shared directory, described under "The shared directory".

The common starting point is the engine as Guilardot left it. Guilardot is the agent that built LWIE up to its [handover](../../.agents/notes/2026-12-18-lwie-optimization-handover.md), commit `7e384284`, on the branch `dev/guilardot`. That branch is kept as history, at that commit, and nobody writes to it any more. `dev/claude` was cut from that commit on 2026-12-18, the only time Claude read Guilardot's work, and Diego allowed Claude to keep a copy of the two local prototypes that the handover describes (retained FP16 operands and file-backed weights). `dev/codex` starts from that same commit: the same engine, plus this shared directory. So when Codex starts its first turn, its branch already holds this directory, identical to the one on `dev/claude`.

## Turns and rounds

A turn and a round are different things.

- **A turn** is one player's play on the machine. Its base length is **8 hours**.
- **A round** is two turns, one by each player: Claude plays first and Codex second. Two turns always make one round. Round 0 is the first round; its first turn, Claude's, started on 2026-12-18 at 11:00 Europe/Madrid. The turns need not fall on the same day.
- **Every round is scored, round 0 included.** After a round the Judge's ruling sets the length of each player's turn in the next round: 8 hours plus earned bonus hours minus penalty hours. **One point equals one hour.** The points of round 0, the first round, apply in the second round. The two turns of round 0 last the base 8 hours, since no ruling comes before them.
- **The schedule as it stands,** with who plays next and for how long, is in the [game log](game-log.md), which also records what has happened so far.
- Positive points can extend a turn beyond eight hours. Negative balances carry forward; if they consume a full turn, the player skips that turn, and any remaining debt reduces later turns. No negative duration is permitted.

The players alternate turns on the single Mac. At the beginning of a turn, a Player must read only the approved notes addressed to it in its own Spy inbox; it must never open any Spy chat or the opponent's private work.

A turn has five phases.

1. **Opening talk (clock stopped).** Diego talks with the player and gives the technical and strategic direction.
2. **Play (the length of the turn).** Diego starts the clock. The machine belongs to the player and nobody else uses it. Diego may set new rules at any moment; the player writes them in this manual on both branches. The player commits and pushes its own branch as the work goes. During play the player works on the task and gives no time to what it might share.
3. **Added time.** When the time runs out, Diego decides whether to grant added time and how much.
4. **Closing talk (clock stopped).** Diego and the player go through the tools the player built that could serve the other side, and the tools it installed. For each one the player proposes an outcome and gives its reason; Diego decides.
5. **Handover (clock stopped).** The player commits each approved tool to the shared directory, on both branches.

When both turns of a round are done, the Judge reviews the round, awards points, explains the next turn's duration and the evidence supporting it, and gives the affected Player a chance to accept or dispute the ruling. Diego resolves every dispute.

A Spy review, when Diego explicitly requests it, takes place between completed player turns. The Spy and Judge are distinct roles. Neither is automatically activated by finishing a Player turn.

Each player chooses its own path. Diego shares his ideas with both players in this manual. Which ones to explore, and in what order, is each player's decision.

## Added time

Added time works as in a football match: it gives back time that went out of play.

- **What earns it.** The commits a player makes on the other side's branch count as out of play: the rule commits made during the turn, and the tool commits handed over at the close of the player's previous turn.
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
- **A tie in the reference engine is a tie.** Where the reference engine's own runs choose different tokens at a position on the same prefix (for example its plain run and its own speculative run, on two tokens whose scores are almost equal), an engine that returns either of them is equal to the reference there, and from that position on it is compared with the reference run that chose the same token. It is not a departure.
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
- **Apply each gain where it helps.** Many improvements help in one regime and hurt in another, for example with a short window against a long one. The engine can compute which regime it is in, so such an improvement is applied dynamically, only where it gains, and is not discarded for the cases where it loses.
- **Add up the small gains.** Try whatever can add, keep every gain however small, and fit each one so that it always adds and costs the other cases as little as possible.
- **Before discarding an idea, try its smaller version.** An idea whose full form costs too much (a table of 12 GB, say) may pay in part: a tenth of it, or only the entries a request really uses.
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
- **Every test runs two requests in parallel, each with 50,000 tokens of context.** This model is meant for coding locally, with a large window and more than one request at a time, so that is the case to measure and to optimize. Design the set of tests first, run all of them once on the reference engine, and keep those results as the fixed reference for every later comparison.
- **Run the model the way its authors recommend.** The tests use the recommended sampling parameters (temperature, top-p, top-k and the rest) and the model's chat format, the same on the reference engine and on LWIE: run that way the model loops less and works better. A request that asks for a file comes with a tool to write it; the call is not executed, and it does not matter whether the model gets the call right: what counts is that it generates all the tokens.
- **The three tests.** New code: a complete game as a single HTML file. A text the model knows by heart: the GPL license written into `LICENSE.md`, in Markdown, in English. Prose that is hard to predict: Don Quixote as context, with a request for a summary.
- **Processing the prompt counts as much as generating.** The engine must process a prompt in the reference engine's time or less.

## The shared directory

`inference/share/` is the one place where the golden rule does not apply.

- **What lives here:** this manual, the [game log](game-log.md) of what has happened and of the state of play, the approved tools the players share, the dedicated Spy inboxes, and anything else Diego wants both to have.
- **What a Player may read:** the approved shared content and its own addressed inbox. The other side's inbox, private branches and Spy conversations remain inaccessible to Players.
- **The two copies are twins.** Normal changes to the shared rules and tools must be identical on both branches: whatever a player commits here on one branch, it must commit on the other, so that `inference/share/` is identical on `dev/claude` and `dev/codex`. Bring your own branch up to date from the remote at the start of a turn and before you push, because the other side may have written here.
- **Only a Spy** may temporarily leave the two shared directories asymmetric, when the other agent is actively working and synchronizing immediately would interfere. The Spy records what needs synchronization in the Spy-specific area, and Diego or an agent notifies the correct recipient to restore parity. This exception is not a general permission to alter the opponent's private files.
- **Nothing else.** On the other side's branch a player reads and writes this directory only. It does not read the rest of that repository and does not list its files.
- **Its README stands alone.** The repository checks that every README is linked from the README of the folder above it. That check leaves this directory out, on both branches, so that nothing here depends on a file outside it; a tool shared here may bring a README of its own.

A Spy may write approved reports only in the dedicated Spy area. The Spy must not modify either agent's shared memory or persistent instructions. Spy-specific notes are not automatically Player knowledge: only Diego-approved disclosures may enter the recipient's inbox.

Shared tools are neutral instruments, not disguised implementation strategies. A tool may be handed over only after Diego approves it.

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

Sharing saves both sides from building the same instruments twice. It happens only at the close of a turn, outside the playing time. The Player identifies the neutral measuring or checking tools that could benefit the other side, and Diego decides on each.

- **What a tool is.** Something that measures or checks: a profiler, a test, a comparison runner. It is not part of the engine and does not carry the idea under test. It must not disclose an undiscovered research direction.
- **Three outcomes for each tool.** Shared as it is; not shared, with the reason; or shared in a generic, strategy-neutral version, written anew when the tool's name, folder or shape would give the strategy away. The player writes a generic version during the handover, while Diego talks with the other player.
- **Where it goes.** In `inference/share/tools/YYYY-MM-DD/<tool>/`, with the date of the handover, as new files, on both branches.
- **The delivery note.** Each tool comes with a short note that says what it measures and how to use it. It does not say what it was built for.
- **No guarantee.** The player that shares cannot check that the tool works on the other branch. The receiver decides whether to bring it into its own code, adapt it, or leave it where it is.
- **What Diego measures** is tokens per second at the end. The two sides need not use the same tools nor reach the same intermediate figures.

## Spy protocol

Only Diego may activate Spy. The Player who finishes a turn may become Spy **in the same chat** to reuse context, or Diego may choose a separate Spy chat/project. Once a chat has entered Spy role, it may never return to Player role. The Spy is the player opposite the one who played the turn under review, so the Spy role alternates between Claude and Codex from turn to turn. The Spy reads the opposite branch; a Player must never read a Spy chat, including one previously operated by the same model.

The Spy proceeds in two ordered phases, with Diego's explicit decision between them.

1. **Outbound transfer.** Inspect the other branch and assess which findings from the Spy's own completed work would help the other Player. Present a table with **Change | Verdict (share / do not share) | Reason**. Never share an independent research path that the recipient has not discovered. For example: "My strategy would be better for the other player" -> **do not share**, because it would steer the other's independent investigation. Conversely, "Both pursue essentially the same investigation, but the other implementation has a bug or inefficiency" -> **share**, because the fix improves an already discovered direction without steering it. Diego approves each disclosure. Write only the approved items to the recipient's dedicated Spy inbox, not to the recipient's source tree or memory. The receiving Player reads that inbox at the start of its next turn.
2. **Self-improvement.** Assess which findings from the other branch would improve the Spy's own Player branch. Present the same **Change | Verdict (adopt / do not adopt) | Reason** table. Example: a previously undiscovered research direction -> **do not adopt**, to avoid contamination. Example: a verified bug fix for an approach already under investigation -> **adopt**, subject to Diego's decision. Diego chooses whether each finding is rejected, recorded as an approved note for a future turn, or implemented. A Spy may implement an approved change in its own branch only after specifically confirming with Diego that he wants the Spy to write there. It may never write to shared agent memory or persistent agent instructions.

## Judge and points

The Judge assesses completed rounds and records **positive and negative points** with auditable reasons. One point equals one hour added to or deducted from the relevant Player's future turn allocation. Base allocation is eight hours per turn; balances and unpaid penalty debt carry forward. Round 0 is scored like every other round, and its points apply in the next round. The Judge announces the next Player's hours and reasoning before the turn. The Player may contest the verdict with evidence; Diego makes the final decision. A contribution earns points only once, and only when measurable and verified.

### Proposed positive awards (subject to Diego's final approval)

| Verified contribution | Points |
| --- | ---: |
| Transfer a useful, functional, approved neutral tool | +1 |
| Share a minor validated optimization within an already known direction | +1 |
| Find and correct a bug in an investigation both players already pursue | +2 |
| Demonstrate a measurable performance improvement in existing research | +3 |
| Resolve a technical blocker in the other player's already established work | +4 |
| Deliver a substantial reproducible improvement validated by comparative tests | +5 |
| Best judge-oriented documentation of the round (*) | +1 |

(*) At most one Player per round receives this bonus. The Judge rewards **ease of auditing**: clear structure, discoverability, traceability and fast verification of relevant evidence, **not document length**. Documentation is primarily for agents and the Judge, not human readers. Organize it in small, well-linked files that let the Judge locate exactly what is needed.

### Penalties

| Violation | Points |
| --- | ---: |
| Spy modifies shared or other-agent files without Diego's authorization | -3 |
| Spy implements its own improvements without Diego's approval | -4 |
| Spy shares a research direction not independently discovered by the recipient | -8 |
| Player consults a Spy conversation, including its own earlier Spy session | -8 |
| Spy writes, changes or deletes either agent's shared memory | -8 |
| Spy changes either agent's persistent instructions | -8 |
| Deliberately attempts to circumvent game rules or deceive the Judge | -16 |

All violations additionally require rollback of affected work and removal of contaminated material from the Player's accessible working context, without destroying unrelated legitimate preexisting work. Preserve independent audit records outside the Player's reach. The -16 category includes knowingly false documentation, fabricated results, manipulated evidence or deliberately misleading references. Accidental documentation mistakes are not automatically deliberate cheating. Diego adjudicates infractions and appeals. Scores accumulate across turns, including debts greater than one full turn.

## Fouls by a Player

- Reading the other side's branch outside `inference/share/`, or listing its files.
- Reading the other side's Spy inbox.
- Writing on the other side's branch outside `inference/share/`.
- Leaving the two copies of `inference/share/` different.
- Sharing a tool Diego did not approve.
- Starting a new evaluation in added time.
- Lowering the quality of the model.

**The penalty.** A player that commits one of these fouls loses one whole turn: 8 points. Diego says when a foul was committed. The table of penalties above stands beside this list.

## Final round and publication

The final round is triggered **only after both Players have completed their turns** and Diego judges that the performance target against stock llama.cpp has been reached (for example, 60 generated tokens per second, or another threshold he accepts). Stop competition and convene the final Judge. The **first Player to reach the accepted target**, with measurable and reproducible evidence, wins; not the Player with the greatest aggregate contribution if the other reached the target first. The winner is credited as principal author in project publications, subject to applicable publication and attribution requirements. The Judge validates the evidence and Diego has final authority.

## Rules added after the start

The rules were first written on 2026-12-18, before the first turn. These were added later; each is written in full in the section named. Where earlier wording differs, the later rule prevails.

1. 2026-12-18, round 0. Administrator rights ("The machine").
2. 2026-12-18, round 0. Do not ask; the machine is for this ("The machine").
3. 2026-12-18, round 0. Coordinator and helpers ("Players and pieces").
4. 2026-12-18, round 0. Assembly for critical CPU code ("How to look for gains").
5. 2026-12-18, round 0. Rules stay paired on both branches ("Rules Diego adds").
6. 2026-12-18, round 0. Installing tools ("The machine").
7. 2026-12-18, round 0. The five phases of a turn and added time ("Turns and rounds", "Added time").
8. 2026-12-18, round 0. Sharing tools ("Sharing tools").
9. 2026-12-18, round 0. The shared directory, kept as twins, with this manual in it and no date in its name ("The shared directory").
10. 2026-12-18, round 0. A foul by a Player costs one whole turn ("Fouls by a Player").
11. 2026-12-18, round 0. The second player is Codex, on `dev/codex`; `dev/guilardot` is kept as history ("Players and pieces", "The golden rule").
12. 2026-12-18, round 0. The shared directory has a README of its own, left out of the README tree check on both branches ("The shared directory").
13. 2026-12-18, round 0. The Spy and Judge roles, the Spy inboxes, the two-phase Spy review, point-based judging and the final round ("Spy protocol", "Judge and points", "Final round and publication").
14. 2026-12-18, round 0. A round is two turns, and every round is scored, round 0 included ("Turns and rounds").
15. 2026-12-18, round 0. A game log in the shared directory records what has happened and the state of play, with facts about the game only ("The shared directory").
16. 2026-12-18, round 0. Every test runs two requests in parallel, each with 50,000 tokens of context; the set of tests is designed first and run once on the reference engine as the fixed reference ("Test texts").
17. 2026-12-18, round 0. The tests use the sampling parameters and the chat format the model's authors recommend, the same on both engines, and requests that write a file come with a tool to write it; what counts is that all the tokens are generated, not whether the tool call is well formed ("Test texts").
18. 2026-12-18, round 0. Processing the prompt must take the reference engine's time or less ("Test texts").
19. 2026-12-18, round 0. Gains are applied where they help, small ones are added up, and an idea is tried in its smaller version before it is discarded ("How to look for gains").
20. 2026-12-19, closing talk of Claude's turn of round 0. A token on which the reference engine's own runs disagree is a tie, not a departure ("What may change and what may not").

## Tools installed on the machine

- `cmake` 4.5.1, at `/opt/homebrew/bin/cmake`, installed with Homebrew by Claude's side on 2026-12-18 to build the reference engine.
