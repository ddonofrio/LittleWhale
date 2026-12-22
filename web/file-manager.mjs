// Show a file in its folder with this computer's file manager, at a click in LittleWhale's own page. Who may ask is
// told here too, from the request alone. The command never opens the file, nor its folder where the system would run
// a folder as a program (a macOS application is one): it shows the file selected in it. runs-api.mjs answers the route.
import { spawn as spawnProgram } from "node:child_process";
import { hostname } from "node:os";
import { posix } from "node:path";

/** How long to wait for a program to fail: one still running after it has opened its window. */
const PATIENCE_MS = 3000;

/**
 * Whether a request was made by a page of this very server: its Origin is the address it was sent to. A browser gives
 * it with every POST and no page can change it; a sandboxed page's is `null`.
 * @param {import("node:http").IncomingMessage} req
 */
export function fromLittleWhalesPage(req) {
  const { origin, host } = req.headers ?? {};
  if (!origin || !host) return false;
  try {
    const { protocol, host: from } = new URL(origin);
    return /^https?:$/.test(protocol) && from === host.toLowerCase();
  } catch {
    return false;
  }
}

/** An address without the form IPv6 gives an IPv4 one. */
const plain = (address) => String(address ?? "").replace(/^::ffff:/, "");

/**
 * Whether the person asking sits at this computer: the request comes from one of its own addresses, and was sent to
 * a name or address that is its own, not to another name made to lead here.
 * @param {import("node:http").IncomingMessage} req
 */
export function askedFromThisComputer(req) {
  const from = plain(req.socket?.remoteAddress);
  if (!from || !(/^127\./.test(from) || from === "::1" || from === plain(req.socket.localAddress))) return false;
  let name;
  try {
    name = new URL(`http://${req.headers.host}`).hostname;
  } catch {
    return false;
  }
  return name === "localhost" || name.startsWith("[") || /^\d+(\.\d+){3}$/.test(name) || name === hostname().toLowerCase();
}

/**
 * The program that shows `file` in its folder, or null when this computer has no desktop to show it on.
 * @param {string} file  an absolute path
 * @param {{ platform?: string, env?: Record<string, string | undefined> }} [on]
 * @returns {{ program: string, args: string[], verbatim?: boolean } | null}
 */
export function folderCommand(file, { platform = process.platform, env = process.env } = {}) {
  if (platform === "darwin") return { program: "open", args: ["-R", file] };
  // Explorer reads its own command line: the quotes go around the path alone, which cannot hold one.
  if (platform === "win32") return { program: "explorer.exe", args: [`/select,"${file}"`], verbatim: true };
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
  return { program: "xdg-open", args: [posix.dirname(file)] };
}

/**
 * Show a file in this computer's file manager.
 * @param {string} file  an absolute path the caller has checked
 * @returns {Promise<{ opened: true } | { error: string }>}
 */
export function showInFileManager(file, { platform = process.platform, env = process.env, spawn = spawnProgram, patience = PATIENCE_MS } = {}) {
  const command = folderCommand(file, { platform, env });
  if (!command) return Promise.resolve({ error: "The computer LittleWhale runs on has no desktop to open a folder on." });
  return new Promise((resolve) => {
    const failed = { error: `The folder could not be opened with ${command.program}.` };
    const timer = setTimeout(() => resolve({ opened: true }), patience);
    const end = (result) => {
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(command.program, command.args, { stdio: "ignore", detached: true, windowsVerbatimArguments: command.verbatim === true });
    child.once("error", () => end(failed));
    // Explorer ends with 1 even when it opened the folder.
    child.once("exit", (code) => end(code === 0 || platform === "win32" ? { opened: true } : failed));
    child.unref();
  });
}
