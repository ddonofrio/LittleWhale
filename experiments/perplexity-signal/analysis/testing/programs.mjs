// Small recordings of runs of any task, for the tests: each write of the file is given as lines of tokens.

import { join } from "node:path";
import { taskOf } from "../../tasks/tasks.mjs";
import { requestFolder, write, writeJson, writeLines } from "../records.mjs";

/** The text of a token `"text"` or `["text", entropy, rank, favourite]`. */
const textOf = (token) => (typeof token === "string" ? token : token[0]);
/** The text of lines of tokens. */
export const fileOf = (lines) => lines.map((line) => line.map(textOf).join("")).join("\n");

/**
 * Writes `run-<number>` of a batch of `task`. `writes` is a list of files, each a list of lines, each a list of tokens
 * `"text"` or `["text", entropy, rank, favourite]`; a token's surprisal is twice its entropy. The run leaves `file`,
 * the last write unless another is given, or none when it is null. `more` is added to the index line and the body of
 * each request, as `{line, body}` by its place, and may give the lines it generated before its call as `thinking` and
 * `text`. A write that is null is a request without a call.
 */
export function writeProgram(batch, number, code, writes, { path, file = writes.at(-1) && fileOf(writes.at(-1)), more = [] } = {}) {
  const task = taskOf(code);
  const run = join(batch, `run-${number}`);
  const target = path ?? `/work/${task.file}`;
  writeLines(join(run, "requests.jsonl"), writes.map((_, at) => ({ n: at + 1, path: "/v1/chat/completions", status: 200, agent: "builder", extends: null, tools: ["write"], ...more[at]?.line })));
  writes.forEach((lines, at) => {
    const request = join(run, "requests", requestFolder(at + 1));
    writeJson(join(request, "request.json"), { messages: [{ role: "user", content: "x" }], ...more[at]?.body });
    const call = lines && { name: "write", arguments: JSON.stringify({ file_path: target, content: fileOf(lines) }) };
    write(join(request, "response.sse"), `data: ${JSON.stringify({ choices: [{ delta: call ? { tool_calls: [{ index: 0, function: call }] } : { content: "x" } }] })}\n\ndata: [DONE]\n\n`);
    const tokens = [];
    let phase = "tool_call";
    const add = (token) => {
      const [text, entropy = 0.01, rank = 1, favourite = "~"] = [token].flat();
      if (!text) return;
      const logprob = -2 * entropy;
      const own = { id: 7, bytes: [...Buffer.from(text)], logprob };
      // The tokens that the model liked better share four fifths of the probability.
      const better = Array.from({ length: rank - 1 }, (_, index) => ({ id: 8 + index, bytes: [...Buffer.from(index ? "~" : favourite)], logprob: Math.log(0.8 / (rank - 1)) }));
      tokens.push({ i: tokens.length, ...own, entropy, margin: rank > 1 ? better[0].logprob - (better[1]?.logprob ?? logprob) : 1, rank, phase, top: [...better, own] });
    };
    const addLines = (some) => some.forEach((line, index) => {
      line.forEach(add);
      if (index < some.length - 1) add("\n");
    });
    for (const before of ["thinking", "text"]) {
      phase = before;
      if (more[at]?.[before]) addLines(more[at][before]);
    }
    phase = "tool_call";
    if (lines) {
      add([`<tool_call>\n<function=write>\n<parameter=file_path>\n${target}\n</parameter>\n<parameter=content>\n`, 9]);
      addLines(lines);
      add(["\n</parameter>\n</function>\n</tool_call>", 9]);
    }
    writeLines(join(request, "generated.jsonl"), tokens);
  });
  if (file !== null) write(join(run, "environment", task.file), file);
}
