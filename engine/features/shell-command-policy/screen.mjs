// The code safety screen: the Python programs a shell call runs inline (`python -c '<code>'`, `python3 -c …`), found
// in the commands it runs (parse.mjs), and the text sent to the model when screen.py finds an unsafe pattern in one.
// Finding the code is a plain function; running the screen is `screenCode`, which starts `python3` with screen.py
// and returns what it found. Code that does not parse passes, so the interpreter reports its own SyntaxError
// (Unsloth Studio's rule). Ported from Unsloth Studio (AGPL-3.0, commit 2453070), tools.py `_check_code_safety`.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseShell } from "./parse.mjs";

/** The screen's script. */
export const SCREEN_SCRIPT = fileURLToPath(new URL("./screen.py", import.meta.url));

/** The longest the screen may take, in milliseconds; a screen that does not finish refuses the call. */
export const SCREEN_TIMEOUT_MS = 10_000;

/** A Python interpreter's name. */
const PYTHON = /^python[0-9.]*$/;

/**
 * Sent to the model when the screen finds unsafe code (Unsloth Studio's text, whose leading `Error: ` DeepSeek
 * Harness adds to every refusal).
 * @param {string[]} reasons
 * @returns {string}
 */
export function unsafeCodeText(reasons) {
  return `unsafe code detected (${reasons.join("; ")}). Please remove unsafe patterns from your code.`;
}

/** Sent to the model when the screen could not run to the end. */
export const SCREEN_FAILED = "the code safety screen could not check this Python code, so it was not run. Write the code to a file in the folder and run the file instead.";

/**
 * The Python source each `python -c` of a command line runs.
 * @param {string} text
 * @returns {string[]}
 */
export function inlinePython(text) {
  const found = [];
  for (const command of parseShell(text).commands) {
    if (!command.names.some((name) => PYTHON.test(name))) continue;
    const program = command.words.findIndex((word) => PYTHON.test(word.split("/").at(-1)));
    const flag = command.words.findIndex((word, at) => at > program && /^-[A-Za-z]*c$/.test(word));
    if (program >= 0 && flag > program && command.words[flag + 1] !== undefined) found.push(command.words[flag + 1]);
  }
  return [...new Set(found)];
}

/**
 * Run the screen over one program.
 * @param {string} code
 * @param {string[]} blocked  the command names whose use in a shell escape is unsafe
 * @param {{ python?: string, timeoutMs?: number }} [options]
 * @returns {Promise<{ reasons: string[] } | { syntaxError: string } | { unavailable: string } | { failed: string }>}
 */
export function screenCode(code, blocked, { python = "python3", timeoutMs = SCREEN_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const child = execFile(python, ["-I", SCREEN_SCRIPT, JSON.stringify(blocked)], { timeout: timeoutMs, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (error?.code === "ENOENT") return resolve({ unavailable: `${python} is not installed` });
      if (error) return resolve({ failed: String(error.message ?? error) });
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve({ failed: "the screen's answer could not be read" });
      }
    });
    child.stdin?.end(code);
  });
}
