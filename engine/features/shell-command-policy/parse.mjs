// What a shell command runs: a reader of POSIX shell text that splits a command line into the simple commands it
// runs, in pipelines, lists, subshells, groups, command substitutions (`$(…)`, backticks, `<(…)`), the strings
// given to `bash -c` and its kin, and the commands `find -exec` and the wrappers (`env`, `xargs`, `sudo`, `timeout`,
// …) start. Each command keeps its words with quotes removed, its text as written, and the names it runs. It reads
// text; it expands no variable, alias, or function, and it decides nothing: the blocklist (rule.mjs), the permission
// rules, and the risk classifier judge what it returns.
//
// Written for LittleWhale in place of Kilo Code's tree-sitter scan (packages/opencode/src/tool/shell.ts, MIT, commit
// 7c44bcc13dec1b7e04470da33e66284eaa30c6f9) and Unsloth Studio's lexer (studio/backend/core/inference/tools.py,
// AGPL-3.0, commit 2453070), whose cases it covers: operators, quotes, substitutions, heredocs, assignments before a
// command, keywords, wrappers, and nested shells.

/** How deep a command inside a command (`bash -c`, `$(…)`) is still read: Unsloth Studio screens nested code to depth 3. */
export const MAX_DEPTH = 3;

/** Shell keywords that start a command's words and run nothing themselves. */
const LEADING_KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "time", "{", "("]);

/** Shell keywords that end a compound command and run nothing themselves. */
const CLOSING_KEYWORDS = new Set(["fi", "done", "esac", "}", ")"]);

/** Shells whose `-c` argument is shell text, read as commands of its own. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "mksh", "fish", "ash", "busybox"]);

/**
 * Programs that run another command given as their remaining words, with the options each takes a value for. A
 * wrapper's own options are skipped; for `env`, assignments too. `timeout` takes a duration before the command.
 */
export const WRAPPERS = {
  env: ["-u", "--unset", "-C", "--chdir", "-S", "--split-string"],
  command: [],
  builtin: [],
  exec: ["-a"],
  nohup: [],
  nice: ["-n", "--adjustment"],
  ionice: ["-c", "-n", "-p", "--class", "--classdata"],
  timeout: ["-s", "--signal", "-k", "--kill-after"],
  gtimeout: ["-s", "--signal", "-k", "--kill-after"],
  time: ["-f", "-o"],
  stdbuf: ["-i", "-o", "-e"],
  setsid: [],
  caffeinate: ["-t", "-w"],
  xargs: ["-a", "-d", "-E", "-e", "-I", "-i", "-L", "-l", "-n", "-P", "-s", "--arg-file", "--delimiter", "--max-args", "--max-procs", "--max-lines", "--replace"],
  sudo: ["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U", "--user", "--group", "--host", "--prompt", "--chdir"],
  doas: ["-u", "-C"],
  watch: ["-n", "-d", "--interval"],
  chrt: ["-p"],
  taskset: [],
  unbuffer: [],
};

/**
 * One simple command a command line runs.
 * @typedef {object} ShellCommand
 * @property {string[]} words  its words, quotes removed, assignments and redirections left out
 * @property {string} text  its words as written, joined by spaces: what a permission rule's pattern matches
 * @property {string[]} names  the programs it runs: its first word's base name, then each a wrapper starts
 * @property {boolean} dynamic  its first word holds an expansion (`$X`, `$(…)`), so what it runs cannot be read
 * @property {number} depth  0 for a command of the line itself; more for one inside a substitution or a nested shell
 */

/**
 * What a command line runs.
 * @typedef {object} ShellParse
 * @property {ShellCommand[]} commands  in the order they appear, nested ones after the command holding them
 * @property {boolean} complete  false when the text ends inside a quote or substitution, or nesting went past MAX_DEPTH
 */

/**
 * A word as the lexer reads it.
 * @typedef {{ type: "word", value: string, raw: string, dynamic: boolean, glob: boolean, start: number }} WordToken
 * @typedef {{ type: "op", value: string }} OpToken
 */

/**
 * The text of a substitution that starts at `open` (the index of its first character inside), up to its matching
 * close: `)` for `$(`, `<(`, `>(`, an unescaped backtick for a backtick. Quotes inside are skipped.
 * @param {string} text
 * @param {number} at  the index just after the opening
 * @param {")" | "`"} close
 * @returns {{ inner: string, end: number, closed: boolean }}  end: the index just after the close
 */
function readBalanced(text, at, close) {
  let depth = 1;
  let i = at;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (close === "`") {
      if (ch === "`") return { inner: text.slice(at, i), end: i + 1, closed: true };
      i += 1;
      continue;
    }
    if (ch === "'") {
      const endQuote = text.indexOf("'", i + 1);
      i = endQuote < 0 ? text.length : endQuote + 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      i += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(at, i), end: i + 1, closed: true };
    }
    i += 1;
  }
  return { inner: text.slice(at), end: text.length, closed: false };
}

/** Whether a character ends an unquoted word. */
const breaks = (ch) => ch === undefined || /[\s;&|()<>]/.test(ch);

/**
 * Split shell text into words and operators, collecting the text of every substitution for reading on its own.
 * @param {string} text
 * @returns {{ tokens: (WordToken | OpToken)[], nested: string[], complete: boolean }}
 */
export function lex(text) {
  const tokens = [];
  const nested = [];
  let complete = true;
  let i = 0;
  /** Heredoc delimiters whose bodies start at the next newline: `{ word, strip }`. */
  const heredocs = [];

  const substitution = (start, close) => {
    const read = readBalanced(text, start, close);
    if (!read.closed) complete = false;
    nested.push(read.inner);
    return read.end;
  };

  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n") {
      tokens.push({ type: "op", value: "\n" });
      i += 1;
      // Heredoc bodies are data: skipped up to each delimiter line.
      while (heredocs.length) {
        const { word, strip } = heredocs.shift();
        while (i < text.length) {
          const lineEnd = text.indexOf("\n", i);
          const line = text.slice(i, lineEnd < 0 ? text.length : lineEnd);
          i = lineEnd < 0 ? text.length : lineEnd + 1;
          if ((strip ? line.replace(/^\t+/, "") : line) === word) break;
        }
      }
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "#") {
      const lineEnd = text.indexOf("\n", i);
      i = lineEnd < 0 ? text.length : lineEnd;
      continue;
    }
    // Process substitution reads as a word whose commands are nested.
    if ((ch === "<" || ch === ">") && text[i + 1] === "(") {
      const start = i;
      i = substitution(i + 2, ")");
      tokens.push({ type: "word", value: text.slice(start, i), raw: text.slice(start, i), dynamic: true, glob: false, start });
      continue;
    }
    const three = text.slice(i, i + 3);
    const two = text.slice(i, i + 2);
    if (three === "<<<" || three === "&>>") {
      tokens.push({ type: "op", value: three });
      i += 3;
      continue;
    }
    if (two === "<<") {
      const strip = text[i + 2] === "-";
      i += strip ? 3 : 2;
      while (text[i] === " " || text[i] === "\t") i += 1;
      // The delimiter word, quotes removed.
      let word = "";
      while (i < text.length && !breaks(text[i])) {
        if (text[i] === "'" || text[i] === '"') {
          const quote = text[i];
          const end = text.indexOf(quote, i + 1);
          word += text.slice(i + 1, end < 0 ? text.length : end);
          i = end < 0 ? text.length : end + 1;
        } else {
          word += text[i] === "\\" ? text[i + 1] ?? "" : text[i];
          i += text[i] === "\\" ? 2 : 1;
        }
      }
      heredocs.push({ word, strip });
      tokens.push({ type: "op", value: "<<" }, { type: "word", value: word, raw: word, dynamic: false, glob: false, start: i });
      continue;
    }
    if (["&&", "||", ";;", "|&", ">>", ">&", "<&", "&>", ">|", "<>"].includes(two)) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if (";&|()<>".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }

    // A word: quoted and unquoted parts joined until an unquoted break.
    const start = i;
    let value = "";
    let dynamic = false;
    let glob = false;
    while (i < text.length && !breaks(text[i])) {
      const c = text[i];
      if (c === "\\") {
        if (text[i + 1] !== "\n") value += text[i + 1] ?? "";
        i += 2;
      } else if (c === "'") {
        const end = text.indexOf("'", i + 1);
        if (end < 0) complete = false;
        value += text.slice(i + 1, end < 0 ? text.length : end);
        i = end < 0 ? text.length : end + 1;
      } else if (c === '"') {
        i += 1;
        let closed = false;
        while (i < text.length) {
          const d = text[i];
          if (d === '"') {
            closed = true;
            i += 1;
            break;
          }
          if (d === "\\" && '$`"\\\n'.includes(text[i + 1] ?? "")) {
            if (text[i + 1] !== "\n") value += text[i + 1];
            i += 2;
          } else if (d === "$" && text[i + 1] === "(" && text[i + 2] !== "(") {
            dynamic = true;
            i = substitution(i + 2, ")");
          } else if (d === "`") {
            dynamic = true;
            i = substitution(i + 1, "`");
          } else {
            if (d === "$" && /[A-Za-z_{0-9@*#?$!-]/.test(text[i + 1] ?? "")) dynamic = true;
            value += d;
            i += 1;
          }
        }
        if (!closed) complete = false;
      } else if (c === "$" && text[i + 1] === "(" && text[i + 2] === "(") {
        // Arithmetic: no command runs.
        const read = readBalanced(text, i + 3, ")");
        dynamic = true;
        value += text.slice(i, read.end + 1);
        i = Math.min(text.length, read.end + 1);
      } else if (c === "$" && text[i + 1] === "(") {
        dynamic = true;
        i = substitution(i + 2, ")");
      } else if (c === "`") {
        dynamic = true;
        i = substitution(i + 1, "`");
      } else {
        if (c === "$" && /[A-Za-z_{0-9@*#?$!-]/.test(text[i + 1] ?? "")) dynamic = true;
        if ("*?[".includes(c)) glob = true;
        value += c;
        i += 1;
      }
    }
    tokens.push({ type: "word", value, raw: text.slice(start, i), dynamic, glob, start });
  }
  return { tokens, nested, complete };
}

/** Operators that separate commands. */
const SEPARATORS = new Set([";", "&&", "||", "|", "|&", "&", "\n", ";;", "(", ")"]);

/** Operators that take the next word as their target. */
const REDIRECTIONS = new Set([">", ">>", "<", "<<", "<<<", ">&", "<&", "&>", "&>>", ">|", "<>"]);

/** An assignment before a command (`NAME=value`, `NAME+=value`). */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

/**
 * The base name of a program word: `/usr/bin/rm` is `rm`.
 * @param {string} word
 * @returns {string}
 */
export function baseName(word) {
  const parts = String(word).split("/");
  return parts.at(-1) || word;
}

/**
 * The programs a command's words run: its own, then each one a wrapper starts, and the shell text a `-c` names.
 * @param {string[]} words
 * @returns {{ names: string[], shellText: string | null, execs: string[][] }}  execs: the commands `find -exec` runs
 */
export function namesOf(words) {
  const names = [];
  let shellText = null;
  const execs = [];
  let at = 0;
  while (at < words.length) {
    const name = baseName(words[at]);
    names.push(name);
    if (SHELLS.has(name)) {
      const flag = words.findIndex((word, index) => index > at && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(word));
      if (flag > 0 && words[flag + 1] !== undefined) shellText = words[flag + 1];
      break;
    }
    if (name === "find" || name === "fd") {
      for (let index = at + 1; index < words.length; index++) {
        if (!["-exec", "-execdir", "-ok", "-okdir", "-x", "--exec", "-X", "--exec-batch"].includes(words[index])) continue;
        const end = words.findIndex((word, position) => position > index && (word === ";" || word === "+"));
        execs.push(words.slice(index + 1, end < 0 ? words.length : end));
      }
      break;
    }
    const options = WRAPPERS[name];
    if (!options) break;
    at += 1;
    // The wrapper's own options and, for env, assignments; then timeout's duration.
    while (at < words.length) {
      const word = words[at];
      if (word === "--") {
        at += 1;
        break;
      }
      if (name === "env" && ASSIGNMENT.test(word)) {
        at += 1;
        continue;
      }
      if (!word.startsWith("-") || word === "-") break;
      at += options.includes(word) ? 2 : 1;
    }
    if ((name === "timeout" || name === "gtimeout") && at < words.length && /^[0-9.]+[smhd]?$/.test(words[at])) at += 1;
    if (name === "nice" && at < words.length && /^-?[0-9]+$/.test(words[at])) at += 1;
  }
  return { names, shellText, execs };
}

/**
 * Read a command line into the simple commands it runs.
 * @param {string} text
 * @param {number} [depth]
 * @returns {ShellParse}
 */
export function parseShell(text, depth = 0) {
  if (depth > MAX_DEPTH) return { commands: [], complete: false };
  const { tokens, nested, complete: lexed } = lex(String(text ?? ""));
  let complete = lexed;
  const commands = [];

  /** One simple command's tokens, after a separator. */
  let current = [];
  const flush = () => {
    const words = [];
    for (let at = 0; at < current.length; at++) {
      const token = current[at];
      if (token.type === "op") {
        // A redirection's target is no word of the command; a heredoc's word is its delimiter.
        if (REDIRECTIONS.has(token.value)) at += 1;
        continue;
      }
      // A word of digits right before a redirection is its file descriptor.
      if (/^[0-9]+$/.test(token.raw) && current[at + 1]?.type === "op" && REDIRECTIONS.has(current[at + 1].value)) continue;
      words.push(token);
    }
    current = [];
    // Keywords that run nothing, then assignments before the command.
    while (words.length && (LEADING_KEYWORDS.has(words[0].raw) || CLOSING_KEYWORDS.has(words[0].raw))) words.shift();
    if (words[0]?.raw === "for" || words[0]?.raw === "case" || words[0]?.raw === "select" || words[0]?.raw === "function") return;
    if (words.length >= 2 && words[1].raw === "()") return;
    while (words.length && ASSIGNMENT.test(words[0].raw) && !words[0].raw.startsWith("=")) words.shift();
    if (!words.length) return;
    const values = words.map((word) => word.value);
    const { names, shellText, execs } = namesOf(values);
    commands.push({ words: values, text: words.map((word) => word.raw).join(" "), names, dynamic: words[0].dynamic, glob: words[0].glob, depth });
    if (shellText !== null) {
      const inner = parseShell(shellText, depth + 1);
      if (!inner.complete) complete = false;
      commands.push(...inner.commands);
    }
    for (const exec of execs) {
      if (!exec.length) continue;
      const inner = namesOf(exec);
      commands.push({ words: exec, text: exec.join(" "), names: inner.names, dynamic: false, glob: false, depth: depth + 1 });
    }
  };

  for (const token of tokens) {
    if (token.type === "op" && SEPARATORS.has(token.value)) flush();
    else current.push(token);
  }
  flush();
  for (const source of nested) {
    const inner = parseShell(source, depth + 1);
    if (!inner.complete) complete = false;
    commands.push(...inner.commands);
  }
  return { commands, complete };
}

/**
 * The texts of the simple commands a command line runs, each once, in order: what the permission rules match and
 * the risk classifier judges. A line that holds no command reads as itself.
 * @param {string} text
 * @returns {string[]}
 */
export function commandParts(text) {
  const parts = [...new Set(parseShell(text).commands.map((command) => command.text).filter(Boolean))];
  return parts.length ? parts : [String(text ?? "").trim()];
}
