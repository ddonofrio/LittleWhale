# Set the rules of the LWIE performance contest

On 2026-12-18 Diego split the LWIE performance work between two agents that work independently: Guilardot (Codex) on `dev/guilardot` and Claude on `dev/claude`. He explained the rules to Claude by voice and asked for this entry, so that both agents start from the same conditions and neither is told something the other was not. The same file was added to both branches. It is the only file Claude wrote on `dev/guilardot`.

This entry records what Diego said and the rules agreed with him. It holds neither agent's analysis nor its plan. Ask Diego about anything here that is unclear.

## The hypothesis under test

- An inference engine built for one model and one machine can outperform a general engine by a wide margin. Diego named 50% as an example of the size he means.
- The model is OmniCoder-9B Q8_0. The machine is this Mac mini M5 Pro, meaning its whole hardware (CPU, GPU, memory), not Macs in general.
- The contest exists to confirm or reject that hypothesis.
- LWIE's functional scope is the minimum product that already exists. Widening it is not the goal, though it is not forbidden.
- The target Diego named is **60 tokens per second of generation**. He called the figure crazy himself.

## How the contest runs

- **Turns.** There is one machine, so the agents take turns of 8 hours. A turn is a round. Round 0 is Claude's and started on 2026-12-18 at 11:00 Europe/Madrid. Round 1 is Guilardot's. They alternate from there.
- **Independence.** Each agent continues on its own branch with its own code. Neither reads the other's branch, checkout, scratch files or notes, and neither is given the other's code. Diego wants two independent lines of search: if the agents read each other they converge, and then one agent would have been enough.
- **The common starting point.** `dev/claude` was cut from the [handover commit](2026-12-18-lwie-optimization-handover.md) `7e384284`. That was the only time Claude read Guilardot's work. Diego allowed Claude to keep a copy of the two local prototypes that the handover describes (retained FP16 operands and file-backed weights).
- **The machine.** During a turn the machine belongs to the agent whose turn it is. The other agent runs nothing on it, and nobody else works on it. Run one model load or benchmark at a time: measuring is never parallelized. Work that does not load the machine, such as reading and searching, may run alongside.
- **Commits.** Commit and push to your own branch as the work goes. Nothing is merged into `main` during the contest.
- **Each agent chooses its own path.** Diego shares his ideas with both agents here. Which ones to explore, and in what order, is each agent's decision.
- **Who wins.** Diego is the judge. He decides only after an even number of rounds, when both agents have had the same number of turns. If one agent's result convinces him at that point, that agent wins and its branch is merged into `main`. If neither does, the contest goes on for two more rounds.

## What may change and what may not

- **Quality is fixed.** No lossy compression, no lower quantization (Q4 is out), no pruning, and no approximation that costs quality.
- **The weight file is only a format.** The GGUF may be reprocessed into a format of LWIE's own: reordered, with some parts expanded and others packed without loss, with values precomputed, and loaded and traversed in a different way.
- **The check.** Whatever the format, the engine returns the same tokens as stock llama.cpp with the original Q8_0 on the test texts.
- **Memory.** The loaded engine may take up to 10% more memory than it does now. That margin is there to trade for speed, for example by expanding a small table that is read very often.

## How to look for gains

These are Diego's directions. His stories and examples show a way of thinking. They are not a list of techniques to transfer.

- **llama.cpp is the measuring instrument, not the model to copy.** "Parity first" means profiling both engines and understanding where the reference does better and why. LWIE does not have to resemble llama.cpp. Kernels there must be, but they need not be llama.cpp's kernels nor work the way its kernels do.
- **There is nothing left inside the box.** Many maintainers improve llama.cpp every day. LWIE's advantage is the opposite of theirs: llama.cpp must serve every model and every machine, and LWIE serves one of each.
- **State each stage as a mathematical problem** to be solved on a computer as fast as possible, forgetting that it is inference. Then look for how other fields solved that problem: real-time systems, high-performance computing, large movements of memory, and whatever is specific to the M5. Read what has been published since llama.cpp's design was set.
- **Be ready to invent.** Diego worked in real-time traffic analysis with a team that read papers all day and built what nobody had built: its own memory manager, giant log buffers in shared memory with a separate process reading them, and its own database with indexes that worked on the compressed data. Those things are common now. They were invented there because the general tools could not do the job on small machines.
- **Look at the whole machine and ask what is idle.** Diego's own example, shared with both agents: during generation only the GPU works, and the machine reports 15 CPU cores (5 "Super", 10 "Performance") that do nothing. They could take tasks that push the work along without becoming a bottleneck, ideally on the same data the GPU is already reading and aligned with it, so that the memory bus is not asked for more.
- **Direct the cores; do not leave them to the scheduler.** Find out what the system lets you control, measure which kind of core suits which task, watch where the threads actually run, and correct it when they land somewhere else. llama.cpp cannot do this because it must run on every machine.
- **Keep looking at the model as well.** It may have inefficiencies that converting its data removes, and its data should be laid out and aligned in memory the way this chip reads best.
- **Closed routes and small gains.** Diego suspects that routes were closed too early and that gains of about 1% were dropped that should have been added up. He also said that while LWIE is far from the reference, 1% gains may not be the first place to look. The measurement rules below settle both points.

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

## Rules added after the start

Diego set these during round 0, after this entry was first written, and had Claude add them to both branches. That was the one further time Claude wrote on `dev/guilardot`.

- **Administrator rights (2026-12-18, during round 0).** The engine may run with administrator rights: Diego said that this software requires them. It asks for the minimum that is necessary and nothing more.
- **Do not ask; the machine is for this (2026-12-18, during round 0).** The Mac is dedicated to this work. An agent does what the work needs on it, such as downloading a model file, installing a build tool or building the reference engine, without asking Diego first, and says afterwards what it did. Asking costs the turn time.
- **Assembly for critical CPU code (2026-12-18, during round 0).** Treat hand-written assembly as nearly mandatory for the performance-critical code that runs on the CPU. Write it against the manuals of this processor, and align everything, code and data, the way they specify. This rule was set after the further write and is on `dev/claude` only until Diego passes it on.
- **Coordinator and helpers (2026-12-18, during round 0).** On each side the coordinator is the provider's frontier model, and the helpers it hands work to are the provider's model for normal use.

## Working method

Diego asked Claude to hand research and code writing to helper agents, briefing each one once and in full, to keep the cost of a turn down. The rule above on coordinator and helpers makes the choice of models the same for both sides.
