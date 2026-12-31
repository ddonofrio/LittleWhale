// What the manifest says of the programs and the computer.

import { cpus, platform, release, totalmem } from "node:os";
import { runShell } from "./processes.mjs";

/** The commit of a checkout and whether files differ from it, or null when `folder` is none. */
async function checkout(folder) {
  if (!folder) return null;
  const [commit, status, version] = [await runShell("git rev-parse HEAD", { cwd: folder }), await runShell("git status --porcelain", { cwd: folder }), await runShell("grep -m1 -E '^ *\"?version' package.json Cargo.toml 2>/dev/null", { cwd: folder })];
  return commit.code === 0 ? { commit: commit.output, changed_files: status.output ? status.output.split("\n") : [], version: /(\d+\.\d+\.\d+[\w.-]*)/.exec(version.output)?.[1] ?? null } : null;
}

export async function versionsOf({ littlewhale, lwieRepo, dry }) {
  return {
    programs: { littlewhale: await checkout(littlewhale), lwie: dry ? "none: a dry run" : await checkout(lwieRepo), node: process.version },
    computer: { system: `${platform()} ${release()}`, processor: cpus()[0]?.model ?? null, memory_gb: Math.round(totalmem() / 2 ** 30) },
  };
}
