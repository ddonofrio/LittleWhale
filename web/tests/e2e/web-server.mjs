// LittleWhale's Web server as the end-to-end tests start it, with a stand-in for the computer's file manager: a test
// that clicks Open folder opens no window on the screen of whoever runs it. Every test that starts the server, in its
// own process (`startWebServer`) or in another (`SERVER`), takes it from here, so none can forget it;
// tests/e2e-server.test.mjs checks that.
//
// The server starts the file manager by its name (file-manager.mjs `folderCommand`), so the stand-in is a program of
// that name in a folder put first on this process's PATH, which a server started from here inherits. It notes what it
// was asked and opens nothing. On Windows, where a script cannot take the name of an .exe, it is a copy of a system
// program that opens no window and ends at once, and what it was asked is not noted.
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
export { startWebServer } from "../../server.mjs";

/** The server's program, for a test that runs it as a process of its own. */
export const SERVER = fileURLToPath(new URL("../../server.mjs", import.meta.url));

/** The file managers a script can stand in for, by the names the server starts them with: macOS's and Linux's. */
const FILE_MANAGERS = ["open", "xdg-open"];
/** Between the arguments of one call, and after a call, in the stand-in's notes: no path holds either. */
const ARGUMENT = "\x1f";
const CALL = "\x1e";

const folder = mkdtempSync(join(tmpdir(), "littlewhale-file-manager-"));
const notes = join(folder, "opened");
if (process.platform === "win32") copyFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe"), join(folder, "explorer.exe"));
else {
  for (const name of FILE_MANAGERS) {
    writeFileSync(join(folder, name), `#!/bin/sh\n{ printf '%s\\037' "$@"; printf '\\036'; } >> "${notes}"\n`);
    chmodSync(join(folder, name), 0o755);
  }
}
process.env.PATH = `${folder}${delimiter}${process.env.PATH ?? ""}`;
process.on("exit", () => rmSync(folder, { recursive: true, force: true }));

/**
 * What the file manager was asked to open so far, one list of arguments a call, oldest first.
 * @returns {string[][]}
 */
export function askedOfFileManager() {
  let text = "";
  try {
    text = readFileSync(notes, "utf8");
  } catch {
    // It was asked nothing yet.
  }
  return text.split(CALL).slice(0, -1).map((call) => call.split(ARGUMENT).slice(0, -1));
}
