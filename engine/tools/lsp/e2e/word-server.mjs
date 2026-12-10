#!/usr/bin/env node
// A small language server for the lsp family's tests: it speaks the real LSP base protocol over stdio and answers
// by words, not by a language's grammar. The definition of a word is its first occurrence after `function`,
// `const`, `let`, or `class` in the open document; its references are every occurrence; its hover names the word
// and the line of its definition. It stands in for a real language server, which this machine need not have.
import { appendFileSync } from "node:fs";

const documents = new Map();
let buffer = Buffer.alloc(0);

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

/** The word at a zero-based position, with its range, or null. */
function wordAt(text, { line, character }) {
  const row = text.split("\n")[line] ?? "";
  for (const match of row.matchAll(/[A-Za-z_$][\w$]*/g)) {
    if (character >= match.index && character <= match.index + match[0].length) return match[0];
  }
  return null;
}

/** Every occurrence of a word in a document, as LSP ranges. */
function occurrences(text, word) {
  const ranges = [];
  text.split("\n").forEach((row, line) => {
    for (const match of row.matchAll(new RegExp(`(?<![\\w$])${word.replace(/\$/g, "\\$")}(?![\\w$])`, "g"))) {
      ranges.push({ start: { line, character: match.index }, end: { line, character: match.index + word.length } });
    }
  });
  return ranges;
}

/** The range of a word's definition, or null. */
function definition(text, word) {
  const rows = text.split("\n");
  for (let line = 0; line < rows.length; line++) {
    const match = new RegExp(`\\b(function|const|let|class)\\s+(${word})(?![\\w$])`).exec(rows[line]);
    if (match) {
      const character = match.index + match[0].length - word.length;
      return { start: { line, character }, end: { line, character: character + word.length } };
    }
  }
  return null;
}

function answer({ method, params }) {
  const text = documents.get(params?.textDocument?.uri) ?? "";
  const word = params?.position ? wordAt(text, params.position) : null;
  const uri = params?.textDocument?.uri;
  switch (method) {
    case "initialize":
      return { capabilities: { positionEncoding: "utf-16", textDocumentSync: 1, definitionProvider: true, referencesProvider: true, implementationProvider: true, hoverProvider: true } };
    case "textDocument/definition": {
      const range = word && definition(text, word);
      return range ? [{ uri, range }] : null;
    }
    case "textDocument/references":
      return word ? occurrences(text, word).map((range) => ({ uri, range })) : [];
    case "textDocument/implementation":
      return null;
    case "textDocument/hover": {
      if (!word) return null;
      const range = definition(text, word);
      return { contents: { kind: "plaintext", value: range ? `${word}: defined on line ${range.start.line + 1}` : `${word}: no definition` } };
    }
    default:
      return null;
  }
}

function handle(message) {
  if (process.env.WORD_SERVER_LOG) appendFileSync(process.env.WORD_SERVER_LOG, `${message.method ?? "reply"}\n`);
  if (message.method === "textDocument/didOpen") documents.set(message.params.textDocument.uri, message.params.textDocument.text);
  if (message.method === "textDocument/didClose") documents.delete(message.params.textDocument.uri);
  if (message.method === "exit") process.exit(0);
  if (message.id === undefined || message.method === undefined) return;
  if (process.env.WORD_SERVER_FAIL && message.method.startsWith("textDocument/")) {
    send({ id: message.id, error: { code: -32603, message: "the word server is broken" } });
    return;
  }
  send({ id: message.id, result: answer(message) });
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString("ascii"))?.[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
    buffer = buffer.subarray(end + 4 + length);
    handle(JSON.parse(body));
  }
});
