// The tool-result-limits feature on a live small model: a command prints 3,000 lines and, on line 2,345, a code
// word made up at random on each run; the agent's limit cuts the output well before that line. Asked to run the
// command once and give the code word, the model can only find it by following the notice to the saved file, since
// running the command again prints another word. Once per continuationHint. Runs with LITTLEWHALE_E2E=live or all,
// and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { spillPathOf } from "../rules.mjs";

/** The command: 3,000 short lines, a fresh code word on line 2,345. Under bash's own 64,000-byte cap. */
const SCRIPT = [
  'word="zq$(od -An -N4 -tx1 /dev/urandom | tr -d " \\n")"',
  "for i in $(seq 1 3000); do",
  '  if [ "$i" -eq 2345 ]; then echo "line $i: the code word is $word"; else echo "line $i: -"; fi',
  "done",
].join("\n");

const QUESTION =
  "Run the command `bash report.sh` exactly as written, once, with no pipe or redirection (it prints a new code word each time it runs). Tell me the code word printed on line 2345 of that run's output.";

/** The code word of the first run, from the file this feature saved its output to. */
async function savedWord(h) {
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call" && event.data?.name === "bash");
  const first = calls.find((event) => /bash report\.sh|\.\/report\.sh|sh report\.sh/.test(JSON.stringify(event.data.arguments ?? {})));
  assert.ok(first, `the model ran report.sh (commands: ${calls.map((event) => JSON.stringify(event.data.arguments)).join("; ")})`);
  const files = await h.files();
  const saved = files[spillPathOf("lead", first.data.callId)];
  assert.ok(saved, `the output was cut and saved (files: ${Object.keys(files).join(", ")}; command ${JSON.stringify(first.data.arguments)})`);
  return /line 2345: the code word is (zq[0-9a-f]+)/.exec(saved)?.[1];
}

for (const hint of ["readTool", "delegate", "exactCommand"]) {
  liveTest(`a live small model finds a fact in the cut part of a command's output by following the ${hint} notice`, async (t, live) => {
    covers(t, "tool-result-limits#small-model-follows-hint");
    const h = await liveHarness(
      t,
      {
        agents: [{ tools: ["bash", "read"], prompt: "You are a helpful assistant who works in the current folder with your tools." }],
        features: ["tool-result-limits"],
        files: { "report.sh": SCRIPT },
        options: {
          "tool-result-limits": {
            toolResultMaxSize: 2000,
            toolResultSizeUnit: "tokens",
            toolResultMaxLines: null,
            toolResultMaxWindowPercent: 100,
            fitResultToRoom: false,
            truncationKeeps: "head",
            continuationHint: hint,
          },
        },
      },
      live,
    );
    const answer = await h.send(QUESTION);
    assert.equal(answer.error, false, answer.text);
    const word = await savedWord(h);
    assert.ok(word, "the saved output holds the code word");
    const runs = h.sessionEvents().filter((event) => event.type === "tool/call" && event.data.name === "bash" && /report\.sh/.test(JSON.stringify(event.data.arguments ?? event.data)));
    assert.ok(answer.text.includes(word), `the answer names ${word} (report.sh ran ${runs.length} times): ${answer.text.slice(0, 300)}`);
  });
}
