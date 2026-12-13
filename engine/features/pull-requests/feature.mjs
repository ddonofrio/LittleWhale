// The pull-requests feature: internal pull requests, which the pull-requests family's tools make. A pull request is a
// branch with one commit in a repository, and a record in a folder outside the working folder that only the engine's
// host reads and writes (host/pull-requests.mjs). The options say where records are kept, which repository changes
// start from and branches are delivered to, the branch changes start from, how branches are named, who authors the
// commits, and how many pull requests may wait for review at once. It mounts nothing itself: the family reads its options at compile time (settings.mjs), and the
// engine's host reads them when a node opens.
import { DEFAULTS, MAX_OPEN_RANGE } from "./settings.mjs";

/** The same value in every preset: no source project has internal pull requests. */
const every = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });

export default {
  id: "pull-requests",
  title: "Pull requests",
  summary: "Changes agents publish for review as a branch with one commit and a record in a folder, which states follow as people merge with git.",
  options: [
    {
      id: "pullRequestsFolder",
      kind: "text",
      maxLength: 1024,
      label: "Pull requests folder",
      help: "The folder pull requests are recorded in, one folder per repository. <home> is the engine's home and ~ your home folder; a relative path is inside the engine's home.",
      presets: every(DEFAULTS.pullRequestsFolder),
    },
    {
      id: "upstream",
      kind: "text",
      maxLength: 1024,
      label: "Upstream repository",
      help: "Another repository on this machine that changes start from and that pull request branches are delivered to: a folder, or <source> for LittleWhale's own code. Empty: the working folder's own repository.",
      presets: every(DEFAULTS.upstream),
    },
    {
      id: "baseBranch",
      kind: "text",
      maxLength: 200,
      label: "Base branch",
      help: "The branch changes start from and pull requests are merged into. Empty: the branch the repository has checked out (main or master without an upstream).",
      presets: every(DEFAULTS.baseBranch),
    },
    {
      id: "branchPrefix",
      kind: "text",
      maxLength: 100,
      label: "Branch prefix",
      help: "What every pull request branch's name starts with, such as improve/. The rest is the number and the title.",
      presets: every(DEFAULTS.branchPrefix),
    },
    {
      id: "authorName",
      kind: "text",
      maxLength: 200,
      advanced: true,
      label: "Commit author",
      help: "The name pull request commits are authored and committed by. Empty: LittleWhale.",
      presets: every(DEFAULTS.authorName),
    },
    {
      id: "authorEmail",
      kind: "text",
      maxLength: 200,
      advanced: true,
      label: "Commit author's email",
      help: "The email of pull request commits. The default, at the reserved .invalid domain, is nobody's address.",
      presets: every(DEFAULTS.authorEmail),
    },
    {
      id: "maxOpen",
      kind: "number",
      min: MAX_OPEN_RANGE.min,
      max: MAX_OPEN_RANGE.max,
      unlimited: true,
      label: "Open pull requests at most",
      help: "How many pull requests of the repository may wait for review at once. With that many open, pull_request_start says so and pull_request_create refuses, until one is merged or closed. No limit allows any number.",
      presets: every(DEFAULTS.maxOpen),
    },
  ],
  behaviors: [
    { id: "records-kept", text: "Each pull request is recorded as two files, <NNNN>-<slug>.md and .diff, numbered from 1 per repository in a folder of its own outside the working folder.", on: "scripted" },
    { id: "states-follow-git", text: "When pull requests are listed or read, an open one whose change is in the base branch becomes merged, and one whose branch is gone becomes closed.", on: "scripted" },
    { id: "open-limit", text: "With maxOpen pull requests open, pull_request_start says no more can be published, and pull_request_create refuses before it commits or makes a branch.", on: "scripted" },
    { id: "merge-frees-place", text: "A pull request whose branch is merged or deleted no longer counts toward maxOpen, without anyone listing first.", on: "scripted" },
  ],
  /** The pull-requests family and the engine's host read the options; the feature itself mounts nothing. */
  compile() {
    return {};
  },
};
