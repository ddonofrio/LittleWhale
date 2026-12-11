#!/usr/bin/env node
// A formatter for the edit-feedback feature's tests: `fake-format.mjs <tag> <file>` trims the file's trailing spaces
// on every line and appends `# formatted by <tag>`, so a test sees which formatters ran, and in which order.
import { readFileSync, writeFileSync } from "node:fs";

const [tag, file] = process.argv.slice(2);
const text = readFileSync(file, "utf8").replace(/[ \t]+$/gm, "");
writeFileSync(file, `${text}${text.endsWith("\n") ? "" : "\n"}# formatted by ${tag}\n`);
