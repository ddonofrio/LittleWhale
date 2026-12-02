---
name: Repository overview tool
source: packages/opencode/src/kilocode/tool/repo-overview.txt
kind: tool
used: Sent as the description of the `repo_overview` tool when the experimental Scout flag is on.
---

- Summarize the structure and likely entrypoints of a cloned repository or local directory
- Accepts either a cached repository reference or a directory path
- Reports detected ecosystems, dependency files, package manager, likely entrypoints, and a compact structure tree
- Use this after repo_clone to orient quickly before deeper Read, Glob, or Grep investigation

## Parameters

- repository: Cached repository to inspect, as a git URL, host/path reference, or GitHub owner/repo shorthand
- path: Directory path to inspect instead of a cached repository
- depth: Maximum structure depth to include. Defaults to 3.
