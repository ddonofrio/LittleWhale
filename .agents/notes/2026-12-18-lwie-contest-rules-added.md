# Rules Diego adds during the LWIE contest

This file holds the rules Diego sets after the [contest rules](2026-12-18-lwie-contest-rules.md) were written. Both branches, `dev/claude` and `dev/guilardot`, keep the same copy of it, so that every rule applies to both sides. Where this file and the contest rules differ, this file prevails: it is the later one.

## How this file is kept

- **Where it is.** This file is `.agents/notes/2026-12-18-lwie-contest-rules-added.md`, at the same path on both branches of the repository `ddonofrio/LittleWhale` on GitHub. Claude's branch is `dev/claude` and Guilardot's is `dev/guilardot`. Guilardot writes it on `dev/claude`; Claude writes it on `dev/guilardot`.
- Diego may think of a rule at any time, during either side's turn, and tell it to whichever agent he is talking to.
- That agent adds the rule at the end of the list below, on its own branch, and writes this same file on the other side's branch, so that the two copies stay identical. It has Diego's standing permission for that and does not ask.
- On the other side's branch the agent writes this file and, at the close of its turn, the tools Diego approved for sharing (see "Sharing tools"). It does nothing else there. It does not read that repository and does not list its files. It builds the commit from the tip of that branch without checking the branch out (for example with `git read-tree`, `git update-index --cacheinfo`, `git write-tree` and `git commit-tree` on a temporary index) and pushes it.
- These commands write your copy of the file onto the other side's branch. They read nothing and list nothing there, and they replace the other copy with yours, which is why your own branch must be up to date first:

  ```sh
  OTHER=dev/claude   # the other side's branch; Claude uses dev/guilardot
  FILE=.agents/notes/2026-12-18-lwie-contest-rules-added.md
  git fetch origin "$OTHER"
  TIP=$(git rev-parse "origin/$OTHER")
  export GIT_INDEX_FILE=$(mktemp -u)
  git read-tree "$TIP"
  git update-index --add --cacheinfo "100644,$(git hash-object -w "$FILE"),$FILE"
  COMMIT=$(git commit-tree "$(git write-tree)" -p "$TIP" -m "Add a contest rule Diego set")
  unset GIT_INDEX_FILE
  git push origin "${COMMIT}:refs/heads/${OTHER}"
  ```

- Because the other side may have written this file on your branch, bring your own branch up to date from the remote at the start of a turn and before you push.
- Each rule carries its date and the round in which Diego set it.

## How a round runs

A round is one side's turn. It has five phases.

1. **Opening talk (clock stopped).** Diego talks with the agent and gives the technical and strategic direction.
2. **Play (8 hours).** Diego starts the clock. The machine belongs to the agent and nobody else uses it. Diego may set new rules at any moment; the agent writes them in this file on both branches. During play the agent works on the task and gives no time to what it might share.
3. **Added time.** When the 8 hours run out, Diego decides whether to grant added time and how much ("Added time" below).
4. **Closing talk (clock stopped).** Diego and the agent go through the tools the agent built that could serve the other side, and the tools it installed. For each one the agent proposes one of three outcomes and gives its reason; Diego decides.
5. **Handover (clock stopped).** The agent makes one commit per approved tool on the other side's branch.

## Added time

Added time works as in a football match: it gives back time that went out of play.

- **What earns it.** The commits an agent makes on the other side's branch count as out of play: the rule commits made during the turn, and the tool commits handed over at the close of the agent's previous round.
- **Who sets it.** Diego, by estimate. It pays for the time spent, not for the number of commits, so splitting a handover into many commits earns nothing.
- **The smallest award:** one helper that is still running may finish.
- **The largest award:** every helper that is still running may finish, the coordinator reviews and processes their results, and it launches one last task that closes the turn.
- **Never:** a new evaluation. A new evaluation is any measurement, any test with the model and any experiment that was not already running when the time ran out, and any new helper other than the closing task.

## Sharing tools

Sharing saves both sides from building the same instruments twice. It happens only at the close of a turn, outside the playing time.

- **What a tool is.** Something that measures or checks: a profiler, a test, a comparison runner. It is not part of the engine and does not carry the idea under test.
- **Three outcomes for each tool.** Shared as it is; not shared, with the reason; or shared in a generic version, written anew when the tool's name, folder or shape would give the strategy away. The agent writes a generic version during the handover, while Diego talks with the other agent.
- **Where it goes.** On the receiving side's branch, in `inference/shared-tools/YYYY-MM-DD/<tool>/`, with the date of the handover. Only the side that shares writes there, and it adds new files only, so it never overwrites a file of the receiver. The folder sits under `inference/` because a new folder at the root of the repository would fail the receiver's README check.
- **The delivery note.** Each tool comes with a short note that says what it measures and how to use it. It does not say what it was built for.
- **No guarantee.** The side that shares cannot check that the tool works on the other branch. The receiver decides whether to adopt it, adapt it or leave it where it is.
- **What Diego measures** is tokens per second at the end. The two sides need not use the same tools nor reach the same intermediate figures.

## What an agent may write on the other side's branch

Two things only, always without reading or listing anything there:

1. This file, at any moment, without asking.
2. The tools Diego approved at the closing talk, one commit per tool, under `inference/shared-tools/YYYY-MM-DD/`.

## Fouls

- Reading the other side's branch, or listing its files.
- Writing there anything other than the two things above.
- Sharing a tool Diego did not approve.
- Starting a new evaluation in added time.
- Lowering the quality of the model.

## Rules

1. **Administrator rights (2026-12-18, round 0).** The engine may run with administrator rights: Diego said that this software requires them. It asks for the minimum that is necessary and nothing more.
2. **Do not ask; the machine is for this (2026-12-18, round 0).** The Mac is dedicated to this work. An agent does what the work needs on it, such as downloading a model file, installing a build tool or building the reference engine, without asking Diego first, and says afterwards what it did. Asking costs the turn time.
3. **Coordinator and helpers (2026-12-18, round 0).** On each side the coordinator is the provider's frontier model, and the helpers it hands work to are the provider's model for normal use.
4. **Assembly for critical CPU code (2026-12-18, round 0).** Treat hand-written assembly as nearly mandatory for the performance-critical code that runs on the CPU. Write it against the manuals of this processor, and align everything, code and data, the way they specify.
5. **Rules stay paired (2026-12-18, round 0).** The rules Diego sets during the contest are written in this file, and each new rule is applied on the other side as "How this file is kept" says. Apart from handing over approved tools (rule 8), writing this file is the only thing an agent does on the other side's branch.
6. **Installing tools (2026-12-18, round 0).** An agent may install whatever tools the work needs. It installs them for the whole machine and on the `PATH`, not inside its own working folders, so that the other side can use them. What an agent installs can hint at its strategy, so telling the other side is decided the way sharing a tool is: at the closing talk of its turn the agent proposes to Diego which installs to list under "Tools installed on the machine" below, and Diego decides.
7. **How a round runs, and its added time (2026-12-18, round 0).** A round has five phases and may end with added time, as "How a round runs" and "Added time" below say.
8. **Sharing tools (2026-12-18, round 0).** At the close of its turn an agent hands the other side the tools Diego approved, as "Sharing tools" below says.

## Tools installed on the machine

- `cmake` 4.5.1, at `/opt/homebrew/bin/cmake`, installed with Homebrew by Claude's side on 2026-12-18 to build the reference engine.
