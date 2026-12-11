// The `python` tool's rules, as plain functions and texts: what a call's code may be, the variables that give a
// session its own packages folder, how the process's output becomes the result the model reads, and which files a
// run created. Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py
// (`_python_exec`, `_python_source_encoding`, `_timed_out_result`, `_created_file_sentinels`, `_drain_process_output`)
// and os_sandbox.py (`with_session_packages`). Running the process is python-run.mjs's; walking the folder is
// python-files.mjs's; the plugin (python-plugin.mjs) puts them together. Nothing here touches a file or a process.

/** Studio's per-call time-out, `_EXEC_TIMEOUT` (tools.py:144), in seconds. */
export const PYTHON_TIMEOUT_SECONDS = 300;

/**
 * Output kept from the start of a run, Studio's `_SPILL_MAX_BYTES` (tools.py:23187), counted in characters as
 * Studio does. Past it only the last `TAIL_CHARS` are kept.
 */
export const HEAD_CHARS = 8 * 1024 * 1024;

/** Output kept from the end of a run once the head is full, Studio's `_DRAIN_TAIL_CHARS` (tools.py:24026). */
export const TAIL_CHARS = 64 * 1024;

/** The most created files a run reports, Studio's `_MAX_REPORTED_FILES` (tools.py:24245). */
export const MAX_REPORTED_FILES = 25;

/** The image extensions Studio shows inline, `_IMAGE_EXTS` (tools.py:222). */
export const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif"]);

/** The scratch script's name prefix. Studio's is `studio_exec_` (tools.py, `_python_exec`). */
export const SCRATCH_PREFIX = "littlewhale_exec_";

/** The session packages folder, under the environment, one folder per session (Studio: `.unsloth-packages`). */
export const PACKAGES_FOLDER = ".littlewhale/python-packages";

/** Sent when the code is empty (Studio, `_python_exec`). */
export const NO_CODE_TEXT = "No code provided.";

/**
 * Sent when a `# coding:` line would make Python decode other source than was written (Studio, `_python_exec`;
 * its leading `Error: ` is the one DeepSeek Harness adds to every failed call).
 */
export const CODING_TEXT = "the code's `# coding:` line would make Python run different source than was written. Remove the coding line and run it again.";

/** Sent when a run produced nothing (Studio, `_python_exec`). */
export const NO_OUTPUT_TEXT = "(no output)";

/** Sent when the user stopped the call (Studio, `_python_exec`). */
export const CANCELLED_TEXT = "Execution cancelled.";

/**
 * The status line of a run past its time-out (Studio, `_timed_out_result`).
 * @param {number} seconds
 * @returns {string}
 */
export function timedOutText(seconds) {
  return `Execution timed out after ${seconds} seconds.`;
}

/**
 * The line put where the middle of a long output was dropped. LittleWhale's: Studio hands the counts to its own
 * truncation, which the tool-result-limits feature does here.
 * @param {number} chars
 * @param {number} lines
 * @returns {string}
 */
export function omittedText(chars, lines) {
  return `[... ${chars} characters (${lines} lines) of output omitted ...]`;
}

/** A PEP 263 coding declaration, which Python honors on the first two lines only. */
const CODING_LINE = /^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)/;

/** Encodings that read ASCII text as ASCII: a file of ASCII code decodes to the same text under them. */
const ASCII_COMPATIBLE = /^(?:utf[-_]?8(?:[-_]sig)?|ascii|us[-_]ascii|latin[-_]?1|l1|iso[-_]?8859[-_]?\d+|cp\d+|windows[-_]\d+)$/i;

/**
 * Whether the code may be written as UTF-8 and run as written: true unless a `# coding:` line on its first two
 * lines names an encoding that would decode the file differently. Studio writes the file in the declared encoding
 * when that round-trips; this port writes UTF-8 only, so it accepts a UTF-8 declaration, and any ASCII-compatible
 * one for code that is ASCII.
 * @param {string} code
 * @returns {boolean}
 */
export function codingAllowed(code) {
  const lines = code.split(/\r\n|\r|\n/, 2);
  for (const [at, line] of lines.entries()) {
    const match = CODING_LINE.exec(line);
    if (match) {
      const name = match[1];
      if (/^utf[-_]?8(?:[-_]sig)?$/i.test(name)) return true;
      // eslint-disable-next-line no-control-regex
      return ASCII_COMPATIBLE.test(name) && /^[\x00-\x7f]*$/.test(code);
    }
    // A coding line counts on the second line only when the first is blank or a comment.
    if (at === 0 && !/^[ \t\f]*(?:#.*)?$/.test(line)) return true;
  }
  return true;
}

/**
 * The variables that give a run its session's packages folder, so `pip install` installs there and the code
 * imports from there (Studio's `with_session_packages`, with pip's `--target` layout in place of its prefix one).
 * `PYTHONNOUSERSITE` once the folder exists, as Studio does, so a planted `usercustomize.py` is not loaded.
 * @param {string} folder  absolute
 * @param {boolean} exists
 * @returns {Record<string, string>}
 */
export function packagesEnv(folder, exists) {
  return {
    PIP_TARGET: folder,
    PYTHONPATH: folder,
    ...(exists ? { PYTHONNOUSERSITE: "1" } : {}),
  };
}

/**
 * The variables every run gets besides its packages: unbuffered output, UTF-8 output, and matplotlib's file
 * backend (Studio's `_build_safe_env` sets `MPLBACKEND=Agg`; `-u` is its unbuffered flag).
 */
export const RUN_ENV = { PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8", MPLBACKEND: "Agg" };

/**
 * A collector of a process's output that keeps its first `head` characters and its last `tail` ones, as Studio's
 * drain does.
 * @param {{ head?: number, tail?: number }} [limits]
 */
export function outputCollector({ head = HEAD_CHARS, tail = TAIL_CHARS } = {}) {
  const kept = [];
  let keptChars = 0;
  let ending = [];
  let endingChars = 0;
  let omittedChars = 0;
  let omittedLines = 0;
  return {
    /** @param {string} text */
    add(text) {
      if (!text) return;
      if (keptChars < head) {
        const room = head - keptChars;
        kept.push(text.slice(0, room));
        keptChars += Math.min(room, text.length);
        text = text.slice(room);
        if (!text) return;
      }
      ending.push(text);
      endingChars += text.length;
      while (endingChars > tail) {
        const extra = endingChars - tail;
        const first = ending[0];
        const gone = first.length <= extra ? ending.shift() : first.slice(0, extra);
        if (first.length > extra) ending[0] = first.slice(extra);
        endingChars -= gone.length;
        omittedChars += gone.length;
        omittedLines += (gone.match(/\n/g) ?? []).length;
      }
    },
    /** @returns {string} */
    text() {
      const start = kept.join("");
      const end = ending.join("");
      return omittedChars ? `${start}\n${omittedText(omittedChars, omittedLines)}\n${end}` : `${start}${end}`;
    },
  };
}

/**
 * The result the model reads of a run that ended: its output (stderr merged into stdout), led by `Exit code N:`
 * when it failed, `(no output)` when it printed nothing; a run past its time-out keeps what it printed, followed by
 * the time-out line; a cancelled run says so (Studio, `_python_exec` and `_timed_out_result`).
 * @param {{ output: string, exitCode: number | null, signal?: string | null, timedOut?: boolean, cancelled?: boolean, timeoutSeconds?: number }} run
 * @returns {{ text: string, error: boolean }}
 */
export function resultOf({ output, exitCode, signal = null, timedOut = false, cancelled = false, timeoutSeconds = PYTHON_TIMEOUT_SECONDS }) {
  if (timedOut) {
    const ended = timedOutText(timeoutSeconds);
    return { text: output.trim() ? `${output}\n${ended}` : ended, error: true };
  }
  if (cancelled) return { text: CANCELLED_TEXT, error: true };
  const code = exitCode ?? (signal ? 128 + signalNumber(signal) : 1);
  let text = output;
  if (code !== 0) text = `Exit code ${code}:\n${text}`;
  if (!text.trim()) return { text: NO_OUTPUT_TEXT, error: false };
  return { text, error: false };
}

/** The number of a signal by its name, for the exit code a shell would show (128 + n). */
function signalNumber(name) {
  return { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGABRT: 6, SIGKILL: 9, SIGSEGV: 11, SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15, SIGXCPU: 24, SIGXFSZ: 25 }[name] ?? 0;
}

/**
 * The files a run created or changed, from a snapshot taken before it and one after it: each a path relative to
 * the folder with its size, at most `MAX_REPORTED_FILES`, the run's own scratch script left out (Studio,
 * `_created_file_sentinels`). A snapshot maps a relative path to `[mtimeMs, size]`.
 * @param {Map<string, [number, number]>} before
 * @param {Map<string, [number, number]>} after
 * @param {string} [scratch]  the scratch script's relative path
 * @returns {{ files: { path: string, size: number }[], images: string[] }}
 */
export function createdFiles(before, after, scratch) {
  const changed = [...after.entries()]
    .filter(([path]) => path !== scratch && !path.split("/").at(-1).startsWith(SCRATCH_PREFIX))
    .filter(([path, key]) => {
      const old = before.get(path);
      return !old || old[0] !== key[0] || old[1] !== key[1];
    })
    .map(([path, key]) => ({ path, size: key[1] }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const files = changed.slice(0, MAX_REPORTED_FILES);
  const images = files.map((file) => file.path).filter((path) => IMAGE_EXTENSIONS.has(extensionOf(path)));
  return { files, images };
}

/** A path's extension, lowercased, with its dot. */
function extensionOf(path) {
  const name = path.split("/").at(-1);
  const at = name.lastIndexOf(".");
  return at > 0 ? name.slice(at).toLowerCase() : "";
}

/**
 * The description the model reads: Studio's sandboxed variant for the platform, from its prompt file's sections
 * (`## Sandboxed, POSIX (Linux, macOS)`, `## Sandboxed, Windows`). Studio's full-access variants describe path
 * rewrites this port does not make, so they are not used.
 * @param {string} markdown  the prompt file
 * @param {string} platform
 * @returns {string}
 */
export function pythonDescription(markdown, platform) {
  const heading = platform === "win32" ? "## Sandboxed, Windows" : "## Sandboxed, POSIX (Linux, macOS)";
  const start = markdown.indexOf(heading);
  if (start < 0) throw new Error(`The python prompt file has no section "${heading}".`);
  const rest = markdown.slice(start + heading.length);
  const end = rest.search(/\n## /);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}
