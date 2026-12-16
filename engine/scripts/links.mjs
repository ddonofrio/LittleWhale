// The relative links of Markdown documents and where they lead: each link outside code, and whether its file
// exists and, for a link into a Markdown file with `#anchor`, whether that file has the heading. links.test.mjs
// runs it over the repository's own documents. It reads files only; it follows no web address.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { REPOSITORY, anchorOf } from "./docs.mjs";

/**
 * The repository's own files, those git tracks and those it would track, relative to its root with `/`, outside
 * vendor/ and present on disk.
 * @returns {string[]}
 */
export function ownFiles() {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: REPOSITORY, encoding: "utf8" });
  return listed
    .split("\n")
    .filter((path) => path && !path.startsWith("vendor/") && existsSync(join(REPOSITORY, path)))
    .sort();
}

/**
 * A Markdown text without its fenced code blocks and code spans, each replaced by blanks of the same lines, so
 * that a link written as an example is not followed and line numbers stay right.
 * @param {string} text
 * @returns {string}
 */
export function withoutCode(text) {
  const lines = text.split("\n");
  let fence = null;
  return lines
    .map((line) => {
      const opening = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
        return "";
      }
      if (opening) {
        fence = opening[1];
        return "";
      }
      return line.replace(/(`+)[\s\S]*?\1/g, (span) => " ".repeat(span.length));
    })
    .join("\n");
}

/**
 * The anchors of a Markdown text's headings, as GitHub makes them (a repeated one gets `-1`, `-2`, …), and of its
 * `<a id>` or `<a name>` tags.
 * @param {string} text
 * @returns {Set<string>}
 */
export function anchorsOf(text) {
  const anchors = new Set();
  const seen = new Map();
  let fence = null;
  for (const line of text.split("\n")) {
    const opening = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
      continue;
    }
    if (opening) {
      fence = opening[1];
      continue;
    }
    for (const tag of line.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) anchors.add(tag[1]);
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const plain = heading[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
    const base = anchorOf(plain);
    const times = seen.get(base) ?? 0;
    seen.set(base, times + 1);
    anchors.add(times ? `${base}-${times}` : base);
  }
  return anchors;
}

/**
 * The relative links of a Markdown text, outside code: `[text](target)` and `[text]: target`.
 * @param {string} text
 * @returns {{ target: string, line: number }[]}
 */
export function linksOf(text) {
  const links = [];
  withoutCode(text)
    .split("\n")
    .forEach((line, index) => {
      for (const match of line.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) links.push({ target: match[1], line: index + 1 });
      const reference = /^\s*\[(?!\^)[^\]]+\]:\s*(\S+)/.exec(line);
      if (reference) links.push({ target: reference[1], line: index + 1 });
    });
  return links.filter((link) => !/^[a-z][a-z0-9+.-]*:/i.test(link.target));
}

/**
 * The links of one file that lead nowhere: a missing file, or a missing heading of a Markdown file.
 * @param {string} file  an absolute path
 * @returns {{ file: string, line: number, target: string, problem: string }[]}
 */
export function brokenLinks(file) {
  const text = readFileSync(file, "utf8");
  const broken = [];
  const anchorCache = new Map();
  const anchors = (path) => {
    if (!anchorCache.has(path)) anchorCache.set(path, anchorsOf(path === file ? text : readFileSync(path, "utf8")));
    return anchorCache.get(path);
  };
  for (const { target, line } of linksOf(text)) {
    const [pathPart, anchor] = target.split("#");
    let path;
    try {
      path = pathPart ? resolve(dirname(file), decodeURIComponent(pathPart)) : file;
    } catch {
      broken.push({ file, line, target, problem: "the address cannot be read" });
      continue;
    }
    if (!existsSync(path)) {
      broken.push({ file, line, target, problem: "no such file" });
      continue;
    }
    if (anchor && path.endsWith(".md") && statSync(path).isFile() && !anchors(path).has(anchor)) {
      broken.push({ file, line, target, problem: `no heading #${anchor}` });
    }
  }
  return broken;
}
