# Rules Diego adds during the LWIE contest

This file holds the rules Diego sets after the [contest rules](2026-12-18-lwie-contest-rules.md) were written. Both branches, `dev/claude` and `dev/guilardot`, keep the same copy of it, so that every rule applies to both sides.

## How this file is kept

- **Where it is.** This file is `.agents/notes/2026-12-18-lwie-contest-rules-added.md`, at the same path on both branches of the repository `ddonofrio/LittleWhale` on GitHub. Claude's branch is `dev/claude` and Guilardot's is `dev/guilardot`. Guilardot writes it on `dev/claude`; Claude writes it on `dev/guilardot`.
- Diego may think of a rule at any time, during either side's turn, and tell it to whichever agent he is talking to.
- That agent adds the rule at the end of the list below, on its own branch, and writes this same file on the other side's branch, so that the two copies stay identical. It has Diego's standing permission for that and does not ask.
- On the other side's branch the agent does one thing only: it writes this file. It does not read that repository and does not list its files. It builds the commit from the tip of that branch without checking the branch out (for example with `git read-tree`, `git update-index --cacheinfo`, `git write-tree` and `git commit-tree` on a temporary index) and pushes it.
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

## Rules

1. **Administrator rights (2026-12-18, round 0).** The engine may run with administrator rights: Diego said that this software requires them. It asks for the minimum that is necessary and nothing more.
2. **Do not ask; the machine is for this (2026-12-18, round 0).** The Mac is dedicated to this work. An agent does what the work needs on it, such as downloading a model file, installing a build tool or building the reference engine, without asking Diego first, and says afterwards what it did. Asking costs the turn time.
3. **Coordinator and helpers (2026-12-18, round 0).** On each side the coordinator is the provider's frontier model, and the helpers it hands work to are the provider's model for normal use.
4. **Assembly for critical CPU code (2026-12-18, round 0).** Treat hand-written assembly as nearly mandatory for the performance-critical code that runs on the CPU. Write it against the manuals of this processor, and align everything, code and data, the way they specify.
5. **Rules stay paired (2026-12-18, round 0).** The rules Diego sets during the contest are written in this file, and each new rule is applied on the other side as "How this file is kept" says. Writing this file is the only thing an agent does on the other side's branch.
6. **Installing tools (2026-12-18, round 0).** An agent may install whatever tools the work needs. It installs them for the whole machine and on the `PATH`, not inside its own working folders, so that the other side can use them. What an agent installs can hint at its strategy, so telling the other side is decided the way sharing a tool is: at the closing talk of its turn the agent proposes to Diego which installs to list under "Tools installed on the machine" below, and Diego decides.

## Tools installed on the machine

- `cmake` 4.5.1, at `/opt/homebrew/bin/cmake`, installed with Homebrew by Claude's side on 2026-12-18 to build the reference engine.
