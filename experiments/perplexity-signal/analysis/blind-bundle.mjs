// Step 1 of the procedure: what an annotator may see of a run, and nothing else. The bundle is built from named fields
// (message contents, tool names, the bytes of the generated tokens as text), never by copying a record. With --outcomes
// it makes the other bundle, for the annotators of the lines: the prompt, the file, and what the check found.

import { copyFileSync, cpSync, existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expectedOf } from "../outcomes/obvious.mjs";
import { PROGRAMS } from "../outcomes/zib/check.mjs";
import { TYPES } from "./events.mjs";
import { copyOf, failedOf, ruledOf } from "./line-marks.mjs";
import { openTask, optionsOf } from "./options.mjs";
import { contentText, generatedOf, joinTokens, newMessages, openBatch, parametersOf, replyFromResponse, requestFolder, runScript, segmentsOf, toolOf, write } from "./records.mjs";
import { readOutcomes } from "./whole-runs.mjs";

/**
 * The blocks of text of a request, in order: the messages it adds to its conversation, then its reply by phase. The id
 * (`0003:read:5`, `0003:tool_call`) is what a mark names. A block of the reply has the tokens it covers, or none when
 * the reply left no records.
 */
export function blocksOf(request) {
  const id = (name) => `${requestFolder(request.n)}:${name}`;
  const read = newMessages(request).map(({ index, message }) => {
    const calls = (message.tool_calls ?? []).map((call) => `\n[calls ${call.function?.name} with ${call.function?.arguments}]`).join("");
    const tool = message.role === "tool" ? toolOf(request, message) : null;
    return { id: id(`read:${index}`), side: "read", message: index, title: `read, ${message.role}${tool ? ` ${tool}` : ""}`, text: contentText(message) + calls };
  });
  const tokens = generatedOf(request);
  const generated = tokens.length
    ? segmentsOf(tokens).map((segment) => ({
      id: id(segment.name), side: "generated", title: "written by the agent", tokens: [segment.start, segment.end],
      text: joinTokens(tokens.slice(segment.start, segment.end)).bytes.toString("utf8"),
    }))
    : replyFromResponse(request).map(({ phase, text }) => ({ id: id(phase), side: "generated", title: "written by the agent, not markable: the reply was cut", tokens: null, text }));
  return [...read, ...generated];
}

const GUIDE = `# How to mark this run

Read each conversation in order, and the files the agents made in \`files/\`. A line \`=== <block> === ...\` starts each block of text. Work alone, and mark every event of these types:

${Object.entries(TYPES).map(([type, text]) => `- \`${type}\`: ${text}.`).join("\n")}

Write one JSON object per line in a file of your own:

\`\`\`
{"block": "0003:tool_call", "type": "defect", "quote": "ball.vx = 0;", "reason": "The ball stops at the wall"}
\`\`\`

| Field | What it holds |
|---|---|
| \`block\` | The block's name |
| \`type\` | One of the types above |
| \`quote\` | The marked text, copied exactly. Without it, the mark covers the whole block |
| \`through\` | For a long mark: the text it ends with. The mark runs from the start of \`quote\` to the end of the next \`through\` |
| \`occurrence\` | Which one is meant, from 1, when \`quote\` stands in the block more than once |
| \`first_wrong\` | The first wrong word or symbol inside the mark, copied exactly, where it can be named |
| \`reason\` | One line |

- A tool result that came back as an error: mark its whole block as \`bad_call\`, without a quote. Mark also the call that caused it, in the reply that made it, when the call itself was wrong.
- A \`defect\`: quote the whole lines, in the \`tool_call\` block that wrote them.
- A \`loop\`: from where the repetition starts to where it ends; one mark per reply when it goes on over several.
`;

/** Writes the bundle of a run into a folder that does not exist yet. */
export function writeBundle(run, folder) {
  if (existsSync(folder)) throw new Error(`${folder} exists already`);
  write(join(folder, "HOW-TO-MARK.md"), GUIDE);
  const roots = [...new Set(run.requests.map((request) => request.root))];
  roots.forEach((root, index) => {
    const parts = run.requests.filter((request) => request.root === root).map((request) => [
      `######## Request ${requestFolder(request.n)}, agent ${request.agent}${request.parent ? `, goes on from ${requestFolder(request.parent.n)}` : ""}`,
      `Tools: ${(request.tools ?? []).join(", ") || "none"}`,
      ...blocksOf(request).map((block) => `=== ${block.id} === ${block.title}\n${block.text}`),
      `Reply ended: ${request.finish_reason ?? "cut off"}`,
    ].join("\n\n"));
    write(join(folder, "conversations", `${String(index + 1).padStart(2, "0")}-${String(root.agent).replace(/[^\w-]/g, "_")}.txt`), `${parts.join("\n\n\n")}\n`);
  });
  const files = join(run.folder, "environment");
  // A link could lead back to the records.
  if (existsSync(files)) cpSync(files, join(folder, "files"), { recursive: true, filter: (source) => !lstatSync(source).isSymbolicLink() });
}

/** What a check found, for an annotator: its line with the failing cases beside their expected output. */
function foundOf(task, { machine_lines: _, notes = {}, ...outcome }) {
  const wrong = (notes.wrong ?? []).map(({ program: name, ...rest }) => {
    const { path, expected } = PROGRAMS.find((program) => program.name === name);
    return { case: name, program: readFileSync(path, "utf8"), expected, ...rest };
  });
  const more = task.check === "zib" ? { wrong } : task.check === "output" && ["output", "habit"].some((code) => outcome.failed.includes(code)) ? { expected: expectedOf(task.code), ...notes } : notes;
  return { ...outcome, notes: more };
}

/** Text of several lines as a list of them, which a reader of JSON can follow. */
const inLines = (_, value) => (typeof value === "string" && value.includes("\n") ? value.replace(/\n$/, "").split("\n") : value);

/** Writes what the annotators of a run's lines are given into a folder that does not exist yet: text and no value. */
export function writeLineBundle(run, outcome, folder) {
  if (existsSync(folder)) throw new Error(`${folder} exists already`);
  const text = readFileSync(join(run.folder, "environment", run.task.file), "utf8");
  const lines = text.split("\n");
  const width = String(lines.length).length;
  write(join(folder, "prompt.txt"), `${run.task.prompt}\n`);
  write(join(folder, copyOf(run)), text);
  write(join(folder, `${run.name}.numbered.txt`), lines.map((line, index) => `${String(index + 1).padStart(width)}  ${line}\n`).join(""));
  write(join(folder, "found.json"), `${JSON.stringify(foundOf(run.task, outcome), inLines, 2)}\n`);
  copyFileSync(new URL("HOW-TO-MARK-LINES.md", import.meta.url), join(folder, "HOW-TO-MARK-LINES.md"));
}

await runScript(import.meta.url, "[--task <code>] [--outcomes <outcomes.jsonl>] <batch> <bundle folder>", 2, (...args) => {
  const { rest, options } = optionsOf(args, ["task", "outcomes"]);
  const { places: [batch, folder] } = parametersOf(rest, {});
  // The bundle of the conversations is the same for every task, so it opens a batch of any.
  if (!options.outcomes) {
    for (const run of (options.task ? openTask(batch, options.task).runs : openBatch(batch))) writeBundle(run, join(folder, run.name));
    return;
  }
  const { runs } = openTask(batch, options.task);
  const batches = [{ runs, outcomes: readOutcomes(options.outcomes, runs) }];
  for (const run of new Set([...failedOf(batches), ...ruledOf(batches)])) writeLineBundle(run, batches[0].outcomes.get(run.name), join(folder, run.name));
});
