// What a command under the `environment-and-system` read scope may read besides the environment and the system's
// folders: the tools the user's own shell would run, wherever they are installed, and the folders the user names.
// `commandTools` turns a PATH and what is on disk into the folders and files to open: each program on the PATH, the
// installation it belongs to, and the programs a launcher script hands over to. `chosenFolders` does the same for the
// user's own list. They read the disk and write nothing. The profiles that apply them are profile.mjs's.
//
// The parts of an installation that are opened are those Unsloth Studio opens of its Python interpreter's prefix
// (AGPL-3.0, commit 2453070, studio/backend/core/inference/sandbox_linux.py `_runtime_read_paths`: "Subdirectories,
// never the prefix"), with `sbin`, `lib32`, and `share`.
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";

/** The parts of an installation's folder that hold its programs and what they load. */
export const INSTALLATION_PARTS = ["bin", "sbin", "include", "lib", "lib32", "lib64", "libexec", "share", "ssl", "pyvenv.cfg"];

/** The parts a program's own file may be in: the folder above is the installation's. */
const PROGRAM_PARTS = new Set(["bin", "sbin", "lib", "lib64", "libexec"]);

/** A version in a folder's name (`node-v24.22.3`, `1.22.1`, `21.0.2-tem`): the folder holds one release of a tool. */
const VERSION = /\d+\.\d+/;

/** Most programs looked at for one PATH, so that a PATH with a huge folder cannot hold a launch for long. */
export const MAX_PROGRAMS = 10_000;

/** Most of a launcher script that is read, in bytes: launchers are short, and a program's name is near its start. */
const MAX_SCRIPT_BYTES = 64 * 1024;

/** Most links followed for one path, the kernel's own limit on Linux. */
const MAX_LINKS = 40;

/** How the files a kernel can load start, in hexadecimal: ELF, and Mach-O in both byte orders, thin and universal. */
const NATIVE_MAGIC = new Set(["7f454c46", "feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe", "cafebabf"]);

/**
 * What commands may read of the user's tools. Every path is real; `links` are the symbolic links that lead to them.
 * @typedef {object} ToolGrant
 * @property {string[]} folders  readable with everything under them
 * @property {string[]} files
 * @property {{ path: string, target: string }[]} links
 */

/**
 * Whether a path is a folder or lies under it.
 * @param {string} path
 * @param {string} folder
 * @returns {boolean}
 */
export function within(path, folder) {
  return path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
}

/**
 * What a file's first bytes say it is: a program the kernel loads, a script with an interpreter, or neither. A key or
 * a document whose mode says "executable", as every file's does on some volumes, is neither.
 * @param {Buffer} head
 * @returns {"native" | "script" | null}
 */
export function programKind(head) {
  if (head.subarray(0, 2).toString("latin1") === "#!") return "script";
  return NATIVE_MAGIC.has(head.subarray(0, 4).toString("hex")) ? "native" : null;
}

/**
 * The paths a script hands over to: its interpreter, and, in a shell script, each absolute path in its text and each
 * path under `$basedir`, the launcher's own folder in the shims npm, pnpm, and Yarn write.
 * @param {string} text
 * @param {string[]} folders  the folder of the script, as it was called and as it is on disk
 * @returns {string[]}
 */
export function launcherPaths(text, folders) {
  const [, first = ""] = /^#!\s*(.*)/.exec(text) ?? [];
  const interpreter = first.split(/\s+/)[0];
  const found = isAbsolute(interpreter) ? [interpreter] : [];
  if (/\b(?:ba|da|k|z|a)?sh\b/.test(first)) {
    for (const [, double, single, bare] of text.slice(first.length + 2).matchAll(/"([^"\n]+)"|'([^'\n]+)'|([^\s"'`;|&()<>=]+)/g)) {
      const word = double ?? single ?? bare;
      const own = /^\$(?:basedir|\{basedir\})\/(.+)$/.exec(word);
      if (own) found.push(...folders.map((folder) => join(folder, own[1])));
      else if (isAbsolute(word)) found.push(normalize(word));
    }
  }
  return [...new Set(found)];
}

/**
 * A path followed link by link: its real path and the links on the way. Null when it does not exist, or when the way
 * passes through a folder commands can write: a command could point it anywhere.
 * @param {string} path
 * @param {string[]} writable
 * @param {Map<string, string | null>} [seen]  each path's link target, or null, kept between calls
 * @returns {{ real: string, links: { path: string, target: string }[] } | null}
 */
function follow(path, writable, seen = new Map()) {
  let rest = normalize(path).split("/").filter(Boolean);
  let at = "/";
  const links = [];
  while (rest.length) {
    const next = join(at, rest.shift());
    if (writable.some((folder) => within(next, folder))) return null;
    if (!seen.has(next)) {
      try {
        seen.set(next, lstatSync(next).isSymbolicLink() ? readlinkSync(next) : null);
      } catch {
        return null;
      }
    }
    const target = seen.get(next);
    if (target === null) {
      at = next;
      continue;
    }
    links.push({ path: next, target });
    if (links.length > MAX_LINKS) return null;
    // A relative target starts from the link's own folder, whose path is real by now.
    rest = [...resolve(at, target).split("/").filter(Boolean), ...rest];
    at = "/";
  }
  return { real: at, links };
}

/** The start of a file: enough to tell a program, or a whole launcher. Empty when it cannot be read. */
function headOf(file, bytes) {
  let descriptor;
  try {
    descriptor = openSync(file, "r");
    const buffer = Buffer.alloc(bytes);
    return buffer.subarray(0, readSync(descriptor, buffer, 0, bytes, 0));
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/** A grant without what its own folders already cover, sorted. */
function tidy({ folders, files, links }) {
  const kept = [...folders].filter((folder) => ![...folders].some((other) => other !== folder && within(folder, other))).sort();
  const covered = (path) => kept.some((folder) => within(path, folder));
  return {
    folders: kept,
    files: [...files].filter((file) => !covered(file)).sort(),
    links: [...links].filter(([path]) => !covered(path)).map(([path, target]) => ({ path, target })).sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
}

/**
 * The folders of an installation that hold a program, or none when the program stands alone. The installation is the
 * outermost folder with a `bin` that has the program in its `bin`, `lib`, or `libexec`, or the outermost
 * `node_modules`. An installation whose folder, or the one above, is named with a version is opened whole; of any
 * other, only its INSTALLATION_PARTS, since such a folder may be shared with the user's data (`~/.local`,
 * `~/.cargo`). A place of the user's data, the home among them, is no installation.
 * @param {string} program  its real path
 * @param {{ isPlace: (folder: string) => boolean, keeps: (folder: string) => boolean, exists?: (path: string) => boolean }} disk  `isPlace`, `keeps`: whether a
 *   folder is a place of the user's data or holds the home, and whether it is or holds any such place
 * @returns {{ prefix: string, parts: string[] } | null}
 */
export function installationOf(program, { isPlace, keeps, exists = existsSync }) {
  const names = dirname(program).split("/").filter(Boolean);
  for (let index = 0; index < names.length; index++) {
    const prefix = `/${names.slice(0, index).join("/")}`;
    const folder = join(prefix, names[index]);
    if (names[index] === "node_modules") return { prefix: folder, parts: [folder] };
    if (!PROGRAM_PARTS.has(names[index]) || isPlace(prefix) || !exists(join(prefix, "bin"))) continue;
    const above = dirname(prefix);
    const release = VERSION.test(basename(prefix)) || (VERSION.test(basename(above)) && !isPlace(above));
    // A folder under version control is someone's work, whatever its name.
    if (release && !keeps(prefix) && !exists(join(prefix, ".git")) && !exists(join(above, ".git"))) return { prefix, parts: [prefix] };
    return { prefix, parts: INSTALLATION_PARTS.map((part) => join(prefix, part)).filter((part) => exists(part) && !keeps(part)) };
  }
  return null;
}

/**
 * The places where a user's data is, none of which is ever opened, nor a folder that holds one: the home, the folders
 * the XDG Base Directory specification gives programs' data, and the engine's own home.
 * @param {{ home: string, engineHome?: string, env?: Record<string, string | undefined> }} input
 * @returns {string[]}
 */
export function dataPlaces({ home, engineHome, env = {} }) {
  return [
    home, engineHome, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME,
    ...[".config", ".local/share", ".local/state", ".cache"].map((folder) => join(home, folder)),
  ].filter((place) => typeof place === "string" && isAbsolute(place)).map((place) => follow(place, [])?.real ?? normalize(place));
}

/**
 * What to open so that a command can run the programs its PATH names.
 * @param {object} input
 * @param {string} input.path  the PATH the command is launched with
 * @param {(path: string) => boolean} input.closed  whether a real path is unreadable to commands unless it is opened
 * @param {string[]} input.writable  the real folders commands can write: nothing found through them is opened, since a
 *   command could have put it there to open what it wants
 * @param {string[]} input.places  the user's data places, the home first (`dataPlaces`)
 * @param {string} [input.engineHome]  the engine's own home: nothing in it is a tool of the user's
 * @param {number} [input.maxPrograms]
 * @returns {ToolGrant & { complete: boolean }}  `complete`: every program on the PATH was looked at
 */
export function commandTools({ path, closed, writable, places, engineHome, maxPrograms = MAX_PROGRAMS }) {
  const grant = { folders: new Set(), files: new Set(), links: new Map() };
  const seen = new Map();
  const looked = new Set();
  const sealed = engineHome ? (follow(engineHome, [])?.real ?? engineHome) : null;
  const keeps = (folder) => places.some((place) => within(place, folder));
  // The home comes first among the places; a folder above it is as much the user's as the home is.
  const isPlace = (folder) => places.includes(folder) || (places.length > 0 && within(places[0], folder));
  const opens = (real) => closed(real) && !(sealed && within(real, sealed));
  const addLinks = (links) => links.forEach((link) => closed(link.path) && grant.links.set(link.path, link.target));
  let complete = true;

  const queue = [];
  for (const folder of new Set(String(path ?? "").split(":").filter(isAbsolute))) {
    const found = follow(folder, writable, seen);
    if (!found) continue;
    let names;
    try {
      names = readdirSync(found.real);
    } catch {
      continue;
    }
    for (const name of names.sort()) queue.push({ file: join(found.real, name), links: found.links });
  }
  for (let index = 0; index < queue.length; index++) {
    if (looked.size >= maxPrograms) {
      complete = false;
      break;
    }
    const { file, links, named } = queue[index];
    const found = follow(file, writable, seen);
    if (!found) continue;
    const { real } = found;
    // A program of the system's is readable already; only a script of its folders can lead elsewhere.
    const addWay = () => addLinks([...links, ...found.links]);
    if (looked.has(real)) {
      if (grant.files.has(real)) addWay();
      continue;
    }
    looked.add(real);
    let stats;
    try {
      stats = statSync(real);
    } catch {
      continue;
    }
    if (!stats.isFile()) continue;
    const packaged = named && real.split("/").includes("node_modules");
    if (!(stats.mode & 0o111) && !packaged) continue;
    const kind = programKind(headOf(real, 4));
    if (!kind && !packaged) continue;
    if (opens(real)) {
      grant.files.add(real);
      addWay();
      const installation = installationOf(real, { isPlace, keeps });
      for (const part of installation?.parts ?? []) {
        // A part that is a link out of the installation is not the installation's.
        const place = follow(part, writable, seen);
        if (!place || !within(place.real, installation.prefix) || !opens(place.real) || keeps(place.real)) continue;
        grant.folders.add(place.real);
        addLinks(place.links);
      }
    }
    if (kind !== "script") continue;
    for (const next of launcherPaths(headOf(real, MAX_SCRIPT_BYTES).toString("utf8"), [dirname(file), dirname(real)])) queue.push({ file: next, links: [], named: true });
  }
  return { ...tidy(grant), complete };
}

/**
 * What to open for the folders the user lets commands read: each with everything under it, whatever it holds.
 * @param {string[]} listed  absolute paths, or paths from `~`
 * @param {{ home: string, writable: string[] }} input
 * @returns {ToolGrant & { missing: string[] }}  `missing`: the entries that name nothing on this machine
 */
export function chosenFolders(listed, { home, writable }) {
  const grant = { folders: new Set(), files: new Set(), links: new Map() };
  const missing = [];
  for (const entry of listed) {
    const path = entry === "~" ? home : entry.startsWith("~/") ? join(home, entry.slice(2)) : entry;
    if (!isAbsolute(path) || !existsSync(path)) {
      missing.push(entry);
      continue;
    }
    const found = follow(path, writable);
    if (!found) continue;
    grant.folders.add(found.real);
    for (const link of found.links) grant.links.set(link.path, link.target);
  }
  return { ...tidy(grant), missing };
}

/**
 * Two grants as one.
 * @param {ToolGrant} a
 * @param {ToolGrant} b
 * @returns {ToolGrant}
 */
export function mergeGrants(a, b) {
  return tidy({
    folders: new Set([...a.folders, ...b.folders]),
    files: new Set([...a.files, ...b.files]),
    links: new Map([...a.links, ...b.links].map((link) => [link.path, link.target])),
  });
}
