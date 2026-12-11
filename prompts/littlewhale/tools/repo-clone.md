---
name: repo_clone tool
source: engine/tools/repos/plugin.mjs (cloneDescription); Kilo Code's description (prompts/vendor/kilo/tools/repo-clone.md) with its data directory named as the working folder's .littlewhale/repos
kind: tool
used: Sent as the description of the `repo_clone` tool.
---

- Clone or refresh a repository into the managed cache inside the working folder (.littlewhale/repos)
- Accepts git URLs, forge host/path references, or GitHub owner/repo shorthand
- Returns the cached absolute local path so other tools can explore the cloned source
- Use this before Read, Glob, or Grep when the code you need lives outside the current workspace
- This tool is intended for dependency and documentation research workflows, not for modifying the user's workspace

## Parameters

- repository (required): Repository to clone, as a git URL, host/path reference, or GitHub owner/repo shorthand
- refresh: When true, fetches the latest remote state into the managed cache
- branch: Branch or ref to clone and inspect
