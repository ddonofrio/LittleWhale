#!/usr/bin/env node
// A small language server for the edit-feedback feature's tests: it speaks the LSP base protocol over stdio and
// reports diagnostics by markers in a document's text, not by a language's grammar. Each line holding `ERROR: text`
// is an error with that text, `WARN: text` a warning, `ERRORS n` gives n errors, and `BREAKS name` reports an
// error in the file `name` beside the document. It pushes them on every open and change; with `--pull` it also
// answers `textDocument/diagnostic`. It stands in for a real language server, which this machine need not have.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const pull = process.argv.includes("--pull");
const documents = new Map();
let buffer = Buffer.alloc(0);

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

const at = (line, character, message, severity = 1) => ({ severity, message, source: "diag", range: { start: { line, character }, end: { line, character: character + 1 } } });

/** The diagnostics of a document, and those it gives other files, by address. */
function diagnose(uri, text) {
  const own = [];
  const others = new Map();
  text.split("\n").forEach((row, line) => {
    let match;
    if ((match = /ERROR: (.*)/.exec(row))) own.push(at(line, match.index, match[1]));
    if ((match = /WARN: (.*)/.exec(row))) own.push(at(line, match.index, match[1], 2));
    if ((match = /ERRORS (\d+)/.exec(row))) for (let i = 0; i < Number(match[1]); i++) own.push(at(line, i, `error ${i + 1}`));
    if ((match = /BREAKS (\S+)/.exec(row))) {
      const other = pathToFileURL(join(dirname(fileURLToPath(uri)), match[1])).href;
      others.set(other, [at(0, 0, `broken by ${fileURLToPath(uri).split("/").at(-1)}`)]);
    }
  });
  return { own, others };
}

function publish(uri) {
  const { own, others } = diagnose(uri, documents.get(uri) ?? "");
  send({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: own } });
  for (const [other, items] of others) send({ method: "textDocument/publishDiagnostics", params: { uri: other, diagnostics: items } });
}

function handle(message) {
  const { method, params, id } = message;
  if (method === "initialize") return send({ id, result: { capabilities: { textDocumentSync: 1, ...(pull ? { diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } } : {}) } } });
  if (method === "textDocument/didOpen") {
    documents.set(params.textDocument.uri, params.textDocument.text);
    if (!pull) publish(params.textDocument.uri);
    return;
  }
  if (method === "textDocument/didChange") {
    documents.set(params.textDocument.uri, params.contentChanges.at(-1).text);
    if (!pull) publish(params.textDocument.uri);
    return;
  }
  if (method === "textDocument/diagnostic") return send({ id, result: { kind: "full", items: diagnose(params.textDocument.uri, documents.get(params.textDocument.uri) ?? "").own } });
  if (method === "shutdown") return send({ id, result: null });
  if (method === "exit") process.exit(0);
  if (id !== undefined && method) send({ id, result: null });
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
    buffer = buffer.subarray(end + 4 + length);
    handle(JSON.parse(body));
  }
});
process.stdin.on("end", () => process.exit(0));
