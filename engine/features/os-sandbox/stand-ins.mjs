// The small programs that stand in, for a sandboxed command on macOS, for system programs that the sandbox refuses or
// that do not know the run's folders: a folder of shell scripts that goes first on the command's PATH, so that a command reaches
// them by typing the usual name. They run inside the sandbox like any other program. This file is their text, as plain
// functions; plugin.mjs says which a launch gets, and own-programs.mjs writes them down and answers them.

/** The programs that ask the engine about the run's own processes. */
export const PROCESS_PROGRAMS = ["ps", "top", "pgrep", "pkill", "killall", "kill"];

/** What separates what a program prints from its errors, in an answer. */
export const ERRORS_AFTER = "\x1e";

/** The status of a `kill` that named a process not known as the run's: the command may still stop its own. */
export const NOT_KNOWN = 3;

/** A path as one word of shell text. */
const quoted = (path) => `'${path.replaceAll("'", "'\\''")}'`;

/**
 * A program that hands its arguments to the engine and prints what it answers: the exit status, then the text. What
 * one command starts apart from its group, the engine cannot tell as the run's; the system lets that same command stop
 * it, so `kill` tries the system's own before it reports the refusal.
 * @param {string} name
 * @param {string} socket  the engine's
 * @returns {string}
 */
export function processProgram(name, socket) {
  return `#!/bin/sh
# ${name} for the processes of this run (LittleWhale, engine/features/os-sandbox).
${name === "kill" ? 'typed() { /bin/kill "$@" 2>/dev/null; }\n[ "$1" = "-l" ] && exec /bin/kill "$@"\n' : ""}answer=$(
  for word in "$@"; do set -- "$@" --data-urlencode "a=$word"; shift; done
  exec /usr/bin/curl -q -sS --noproxy '*' --unix-socket ${quoted(socket)} --data "p=$$" "$@" http://localhost/${name}
) || { echo "${name}: the run's processes cannot be read now; try again" >&2; exit 1; }
status=\${answer%%
*}
text=\${answer#*
:}
${name === "kill" ? `if [ "$status" = ${NOT_KNOWN} ]; then typed "$@" && exit 0; status=1; fi\n` : ""}mark=$(printf '\\036')
out=\${text%%"$mark"*}
errors=\${text#*"$mark"}
[ -z "$out" ] || printf '%s\\n' "$out"
[ -z "$errors" ] || printf '%s\\n' "$errors" >&2
exit "$status"
`;
}

/**
 * `mktemp` in the run's own temporary folder. macOS's makes a file it is given no place for in the user's temporary
 * folder, whatever TMPDIR says, which the sandbox refuses; a call that names its place is the system's own.
 * @returns {string}
 */
export function mktempProgram() {
  return `#!/bin/sh
# mktemp in this run's TMPDIR (LittleWhale, engine/features/os-sandbox).
skip=
for word in "$@"; do
  if [ -n "$skip" ]; then skip=; continue; fi
  case "$word" in
    -p* | --tmpdir*) exec /usr/bin/mktemp "$@" ;;
    -t | -dt | -qt | -ut) skip=1 ;;
    -*) ;;
    *) exec /usr/bin/mktemp "$@" ;;
  esac
done
exec /usr/bin/mktemp -p "$TMPDIR" "$@"
`;
}

/**
 * The engine's answer, as `processProgram` reads it.
 * @param {{ status: number, out?: string, errors?: string }} answer
 * @returns {string}
 */
export function answerText({ status, out = "", errors = "" }) {
  return `${status}\n:${out.replace(/\n+$/, "")}${ERRORS_AFTER}${errors.replace(/\n+$/, "")}`;
}

/**
 * What each bash of a launch reads first (BASH_ENV): `kill` is built into bash, so the program on the PATH would not
 * be reached. A job (`%1`) and the shell's own group (`0`) stay bash's to name.
 * @param {string} folder  of the programs
 * @returns {string}
 */
export function bashStart(folder) {
  return `kill() {
  local word
  for word in "$@"; do case "$word" in %* | 0 | -l) builtin kill "$@"; return ;; esac; done
  ${quoted(`${folder}/kill`)} "$@"
}
`;
}
