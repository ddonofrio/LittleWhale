// An environment's runtime folder on disk: the short private folder in `/tmp` that `XDG_RUNTIME_DIR` names to a
// launch, for sockets and other IPC files. `ensureRuntimeFolder` makes it with mode 0700 at the path rule.mjs gives,
// or takes the one an earlier launch made when it is a folder of the current user's and not a link (its mode is set
// back to 0700); when someone else holds the name, it makes a fresh folder with a random name instead, which only
// this launcher uses. It never removes a folder: launches of the same environment share it, and the system clears
// `/tmp`. Which launches get it is plugin.mjs's.
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { RUNTIME_FOLDER_PREFIX, runtimeFolderPath, runtimeFolderRefusal } from "./rule.mjs";

/** Mode of a runtime folder: the user's only. */
export const RUNTIME_FOLDER_MODE = 0o700;

/**
 * Make or take an environment's runtime folder.
 * @param {{ environment: string, base?: string, uid?: number }} input  the environment's real path; the folder it is made in
 * @returns {{ folder: string, refused: string | null }}  the folder's real path, and why the shared name was refused, if it was
 */
export function ensureRuntimeFolder({ environment, base = "/tmp", uid = process.getuid() }) {
  const shared = runtimeFolderPath(environment, base);
  let refused = null;
  try {
    mkdirSync(shared, { mode: RUNTIME_FOLDER_MODE });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }
  refused = runtimeFolderRefusal(lstatSync(shared), uid);
  if (!refused) {
    chmodSync(shared, RUNTIME_FOLDER_MODE);
    return { folder: realpathSync(shared), refused: null };
  }
  // mkdtemp makes a new folder of the user's, mode 0700, or fails: nothing can be there first.
  return { folder: realpathSync(mkdtempSync(join(base, RUNTIME_FOLDER_PREFIX))), refused: `${shared}: ${refused}` };
}
