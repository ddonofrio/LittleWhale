// LittleWhale's own folder in a project that is a git repository, through the public API on the scripted model: what
// the engine keeps there while an agent works never shows in the project's git, and the agent still searches it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { call, harness, say, test, toolResults } from "../testing/index.mjs";
import { skillFolder, skillText } from "../features/skills/e2e/fixtures.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

test("a command, a saved result, and a copied skill leave nothing in the status of the project's git, and grep still finds what they hold", { skip: process.platform === "win32" && "shell commands run on POSIX" }, async (t) => {
  const skills = await skillFolder(t, { "deploy/SKILL.md": skillText("deploy"), "deploy/steps.txt": "the hidden step\n" });
  const h = await harness(t, {
    features: ["os-sandbox", "process-environment", "network-egress", "skills", "tool-result-limits"],
    agents: [{ tools: ["bash", "skill", "grep"] }],
    options: {
      skills: { skillRoots: [skills] },
      "process-environment": { childEnvironment: "allowlist" },
      "network-egress": { shellNetwork: "public-only" },
      "tool-result-limits": { toolResultMaxSize: 2000, toolResultSizeUnit: "chars" },
    },
    files: { "a.txt": "the project's\n" },
    script: [
      call("bash", { description: "Count", command: "seq 1 5000" }),
      call("skill", { name: "deploy" }),
      call("grep", { pattern: "hidden step", path: ".littlewhale/skills/deploy" }),
      call("grep", { pattern: "^4321$", path: ".littlewhale/tool-output" }),
      say("Done."),
    ],
  });
  git(h.folder, "init", "--quiet");
  assert.equal((await h.send("Deploy.")).text, "Done.");
  const kept = await readdir(join(h.folder, ".littlewhale"));
  for (const folder of ["home", "tmp", "skills", "tool-output"]) assert.ok(kept.includes(folder), `${folder} is there: ${kept.join(", ")}`);
  assert.equal(git(h.folder, "status", "--porcelain", "--untracked-files=all"), "?? a.txt\n");
  const [inSkill, inOutput] = toolResults(h.requests().at(-1)).slice(-2).map((result) => result.text);
  assert.match(inSkill, /the hidden step/);
  assert.match(inOutput, /4321/);
});
