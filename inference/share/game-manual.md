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

## How a round runs

Each player starts with a base allocation of **8 hours per turn**. A round is one player's turn: round 0 is Claude's, round 1 is Codex's, and they alternate from there. **Every round is scored, round 0 included.** The points of a round change the length of the same player's next turn, two rounds later: round 0's points apply to round 2, and round 1's to round 3. Rounds 0 and 1 themselves last the base 8 hours, since no ruling comes before them. From round 2 on, the Judge's ruling determines each player's effective turn length: 8 hours plus earned bonus hours minus penalty hours. **One point equals one hour.** Positive points can extend a turn beyond eight hours. Negative balances carry forward; if they consume a full turn, the player skips that turn, and any remaining debt reduces later turns. No negative duration is permitted.

The players alternate turns on the single Mac. At the beginning of a turn, a Player must read only the approved notes addressed to it in its own Spy inbox; it must never open any Spy chat or the opponent's private work.

A turn has opening discussion with Diego (clock stopped), timed play, any separately authorized stoppage-time allowance, closing discussion (clock stopped), and approved tool handover (clock stopped). The Player commits and pushes its own branch during normal work. The Judge reviews the completed round, awards points, explains the next turn's duration and the evidence supporting it, and gives the affected Player a chance to accept or dispute the ruling. Diego resolves every dispute.

A Spy review, when Diego explicitly requests it, takes place between completed player turns. The Spy and Judge are distinct roles. Neither is automatically activated by finishing a Player turn.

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

`inference/share/` contains shared rules, approved tools and dedicated Spy inboxes. Players may read only approved shared content and their own addressed inbox; private branches and Spy conversations remain inaccessible to Players. Normal shared rule/tool changes must be identical on both branches. **Only a Spy** may temporarily leave the two shared directories asymmetric when the other agent is actively working and synchronizing immediately would interfere. The Spy records what needs synchronization in the Spy-specific area, and Diego or an agent notifies the correct recipient to restore parity. This exception is not a general permission to alter the opponent's private files.

A Spy may write approved reports only in the dedicated Spy area. The Spy must not modify either agent's shared memory or persistent instructions. Spy-specific notes are not automatically Player knowledge: only Diego-approved disclosures may enter the recipient's inbox.

Shared tools are neutral instruments, not disguised implementation strategies. A tool may be handed over only after Diego approves it.

## Rules Diego adds

Diego may think of a rule at any time, during either player's turn, and tell it to whichever player he is talking to. That player writes the rule into the section of this manual where it belongs, adds a line to "Rules added after the start" below, and commits the manual on both branches. It has Diego's standing permission for that and does not ask.

## Sharing tools

At the close of a turn, the Player identifies neutral measuring or checking tools that could benefit the other side. Diego decides whether each is shared unchanged, shared as a generic strategy-neutral version, or withheld. Approved tools go in `inference/share/tools/YYYY-MM-DD/<tool>/` with a short usage note. They must not disclose an undiscovered research direction.

## Spy protocol

Only Diego may activate Spy. The Player who finishes a turn may become Spy **in the same chat** to reuse context, or Diego may choose a separate Spy chat/project. Once a chat has entered Spy role, it may never return to Player role. The Spy is the player opposite the one who started that round, so the Spy role alternates between Claude and Codex across rounds. The Spy reads the opposite branch; a Player must never read a Spy chat, including one previously operated by the same model.

The Spy proceeds in two ordered phases, with Diego's explicit decision between them.

1. **Outbound transfer.** Inspect the other branch and assess which findings from the Spy's own completed work would help the other Player. Present a table with **Change | Verdict (share / do not share) | Reason**. Never share an independent research path that the recipient has not discovered. For example: "My strategy would be better for the other player" -> **do not share**, because it would steer the other's independent investigation. Conversely, "Both pursue essentially the same investigation, but the other implementation has a bug or inefficiency" -> **share**, because the fix improves an already discovered direction without steering it. Diego approves each disclosure. Write only the approved items to the recipient's dedicated Spy inbox, not to the recipient's source tree or memory. The receiving Player reads that inbox at the start of its next turn.
2. **Self-improvement.** Assess which findings from the other branch would improve the Spy's own Player branch. Present the same **Change | Verdict (adopt / do not adopt) | Reason** table. Example: a previously undiscovered research direction -> **do not adopt**, to avoid contamination. Example: a verified bug fix for an approach already under investigation -> **adopt**, subject to Diego's decision. Diego chooses whether each finding is rejected, recorded as an approved note for a future turn, or implemented. A Spy may implement an approved change in its own branch only after specifically confirming with Diego that he wants the Spy to write there. It may never write to shared agent memory or persistent agent instructions.

## Judge and points

The Judge assesses completed rounds and records **positive and negative points** with auditable reasons. One point equals one hour added to or deducted from the relevant Player's future turn allocation. Base allocation is eight hours per turn; balances and unpaid penalty debt carry forward. Round 0 is scored like every other round, and its points apply to round 2. The Judge announces the next Player's hours and reasoning before the turn. The Player may contest the verdict with evidence; Diego makes the final decision. A contribution earns points only once, and only when measurable and verified.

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

## Final round and publication

The final round is triggered **only after both Players have completed their turns** and Diego judges that the performance target against stock llama.cpp has been reached (for example, 60 generated tokens per second, or another threshold he accepts). Stop competition and convene the final Judge. The **first Player to reach the accepted target**, with measurable and reproducible evidence, wins; not the Player with the greatest aggregate contribution if the other reached the target first. The winner is credited as principal author in project publications, subject to applicable publication and attribution requirements. The Judge validates the evidence and Diego has final authority.

## Rules added after the start

This manual consolidates the rules agreed with Diego on 2026-12-18. Where earlier wording differs, the role separation, two-phase Spy review, point-based judging, and final-round rules above take precedence.



## Tools installed on the machine

- `cmake` 4.5.1, at `/opt/homebrew/bin/cmake`, installed with Homebrew by Claude's side on 2026-12-18 to build the reference engine.
