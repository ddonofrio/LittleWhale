# repos

## What it does

Kilo Code's `repo_clone`, which clones or refreshes a remote git repository into a cache so its code can be read as a reference, and `repo_overview`, which summarizes a cached repository or a folder: its ecosystems, package manager, dependency files, likely entrypoints, and structure. Their library entries are [`tools/littlewhale/knowledge/repo-clone.json`](../../../tools/littlewhale/knowledge/repo-clone.json) and [`repo-overview.json`](../../../tools/vendor/kilo/knowledge/repo-overview.json).

## How to use it

Name the tools in an agent's `tools`. `repo_clone` needs `git` on the PATH; without it the tool is not offered (`The tool repo_clone is not offered to Lead: it needs the program git, and this machine has none on its PATH.`).

```js
call("repo_clone", { repository: "Kilo-Org/kilocode", branch: "main", refresh: true })
call("repo_overview", { repository: "Kilo-Org/kilocode", depth: 2 })
call("repo_overview", { path: "packages/app" })
```

A repository is a git URL, `host/path`, scp-style `user@host:path`, `github:owner/repo`, or GitHub's `owner/repo`; `file:` repositories are refused (`Local file repositories are not supported`). A clone is kept at `.littlewhale/repos/<host>/<segments>` in the environment, `@<branch>` appended for a branch, so the agent reads it with its file tools under the [environment](../../features/environment/README.md) feature's rules, like any file of the folder. `LITTLEWHALE_REPO_CLONE_GITHUB_BASE_URL` in the engine's environment points GitHub shorthand at another server, as Kilo's `KILO_REPO_CLONE_GITHUB_BASE_URL` does.

`repo_clone` answers in Kilo's words:

```
Repository ready: Kilo-Org/kilocode
Status: cloned
Local path: /work/.littlewhale/repos/github.com/Kilo-Org/kilocode@main
Branch: main
HEAD: 7c44bcc…
```

`cloned` (a shallow clone, depth 100), `cached` (an existing clone whose origin matches, unchanged), or `refreshed` (`refresh: true`: fetched, the tracked branch checked out, and hard-reset to the remote). A git failure is reported in git's own words. `repo_overview` answers `Path:`, `Repository:`, `Branch:`, `HEAD:`, `Ecosystems:`, `Package manager:`, `Dependency files:`, `Likely entrypoints:`, and `Top-level structure:` to the depth (1 to 6, else 3), at most 200 lines, then `(Structure truncated)`. Its errors: `Either repository or path is required`, `Repository is not cloned: <repository>. Use repo_clone first.`, `Directory not found: <path>`, `Path is not a directory: <path>`.

**The network.** A clone's git runs as every process the engine starts: wrapped by the `sandbox` service under the session's policy. With the [os-sandbox](../../features/os-sandbox/README.md) and [network-egress](../../features/network-egress/README.md) features mounted, it gets the agent's proxy and, under OS isolation, reaches only it, so `public-only` keeps a clone from loopback and private addresses and `allowlist` admits only the listed hosts. With network-egress mounted, the remote's host must also pass the agent's website policy, in that feature's words (`Blocked: website access policy disallows localhost.`, `Blocked: 169.254.169.254 is a cloud-metadata host.`), and an agent whose `shellNetwork` is `deny` is not offered `repo_clone` (`The tool repo_clone is not offered to Lead: its network is denied (network-egress shellNetwork is deny).`). Git never prompts for credentials (`GIT_TERMINAL_PROMPT=0`).

| Tool | Class | Test |
|---|---|---|
| `repo_clone` | `valid` | A clone from a git server on the loopback interface; its README read from the environment |
| | `refresh` | A second call is `cached` at the old HEAD; after a new commit, `refresh` is `refreshed` at the new one |
| | `branch` | A clone of `main` in its `@main` folder |
| | `invalid-arguments` | No repository; a branch starting with `-` |
| | `failure` | A repository the server lacks; a `file:` repository; a bare name |
| | `boundary` | A blocked host; a denied network; under os-sandbox and `public-only`, a loopback clone does not get through |
| | `unavailable` | Without git on the PATH |
| | `live` | A live small model clones GitHub shorthand (pointed at the loopback server) |
| `repo_overview` | `valid` | A Node.js folder: package manager, dependency files, entrypoints, structure to depth 2 |
| | `repository` | A clone named as it was cloned, with its branch and HEAD |
| | `invalid-arguments` | Neither repository nor path; a depth that is a word |
| | `failure` | Not cloned, missing, a file |
| | `boundary` | With the environment feature, a folder outside the environment is refused |
| | `limits` | 210 files give 200 lines and `(Structure truncated)` |
| | `live` | A live small model asks which package manager a folder uses |

## How it works

[`plugin.mjs`](plugin.mjs), in the agent's preset, registers the tools compile gave it ([`family.mjs`](family.mjs) leaves `repo_clone` out when the agent's network is denied, and passes the agent's website lists). [`repository.mjs`](repository.mjs) reads a reference and names its cache folder; [`cache.mjs`](cache.mjs) makes it ready, one call at a time per folder: a folder with a `.git` of its own whose `origin` names the same repository is reused, any other folder there is removed and the repository cloned; a refresh runs `fetch --all --prune` (and fetches the branch), `checkout -B <branch> origin/<branch>` for the branch asked or the remote's default, and `reset --hard origin/<branch>`. [`git.mjs`](git.mjs) runs each git command through the sandbox. `repo_overview` reads the folder itself ([`overview.mjs`](overview.mjs)) and asks git, unconfined and offline, for the branch and HEAD; `repo_overview` declares `paths: ["path"]`, so the environment feature checks a path it is given; a repository it is given resolves inside the cache.

`repo_clone` declares no `urls`: its `repository` is often no URL (`owner/repo`, scp form), which the website rules of tools with `urls` would refuse, so the plugin applies the policy to the remote's host itself.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): `packages/opencode/src/tool/repo_clone.ts` (parameters, output, errors), `packages/core/src/repository.ts` (references, branch rule, cache path, texts), `packages/core/src/repository-cache.ts` (`ensure`), `packages/core/src/git.ts` (the git commands, depth 100), `packages/opencode/src/kilocode/tool/repo-overview.ts` (parameters, ignored folders, dependency files, package managers, ecosystems, entrypoints, the structure walk and its limit, the output and errors); the descriptions are their prompt files, `repo_clone`'s with Kilo's data folder named as `.littlewhale/repos` inside the working folder. From the network-egress feature: `hostnameAllowed`, `isMetadataHost`, and their refusal texts (Unsloth Studio's). `repo_clone`'s description is Kilo's with its data directory named as the working folder's `.littlewhale/repos`; its library entry is LittleWhale's adaptation ([tools/littlewhale/knowledge/repo-clone.json](../../../tools/littlewhale/knowledge/repo-clone.json)), and `repo_overview`'s is kept as Kilo defines it.

## Limits

- The cache is inside the environment: a clone is part of the folder the agents work in (an environment that is a git repository sees `.littlewhale/repos` as untracked unless it is ignored). Kilo keeps one cache for all its projects.
- `Local path:` names the folder the clone is in; Kilo's text names the branchless folder even for a branch's clone.
- As in Kilo, `repo_overview`'s `repository` finds only the branchless clone; a branch's clone is reached with `path`.
- A refresh of a checkout with local changes to files the remote changed fails at the checkout, in git's words, as in Kilo.
- The lock on a cache folder is per node; two nodes on one environment cloning the same repository at once may collide.
- Under OS isolation with a proxy, an `ssh` or scp-style remote cannot get through (only the proxy is reachable), and git reads no credentials from the user's home under the `allowlist` child environment.
