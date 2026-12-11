import assert from "node:assert/strict";
import { test } from "node:test";
import { CANCELLED_TEXT, NO_ANSWERER_TEXT } from "../../features/deep-research-mode/prompts.mjs";
import { RunCancelled, runResearch, searchResultText } from "./run.mjs";

const SETTINGS = { maxSteps: 4, maxSources: 10, reportMaxTokens: 2000, approval: false, policy: { allowed: [], blocked: [] }, local: true, promptBudget: null };
const RUN = { id: "r", question: "What do whales eat?", context: "[]", currentDate: "", instructions: "", plan: null, approved: false, steps: [], finished: null };
const PLAN = { title: "T", steps: [{ title: "A", query: "alpha" }, { title: "B", query: "beta" }] };
const json = (value) => ({ text: JSON.stringify(value), reasoning: "", finish: "stop" });

/** Fake effects: model answers by phase from queues, searches find one source per query, fetches read the page. */
function effects({ answers = {}, approve = { decision: "approve" }, cancelAfter = Infinity } = {}) {
  const calls = { complete: [], search: [], fetch: [], records: [], progress: [] };
  const queues = { planning: [json(PLAN)], decision: [], synthesis_audit: [json({ thesis: "t" })], synthesis: [{ text: "<!-- UNSLOTH_FINAL_REPORT -->\n# R\nSee [s](https://x.org/alpha).", reasoning: "", finish: "stop" }], synthesis_recovery: [], ...answers };
  let count = 0;
  return {
    calls,
    io: {
      check: () => {
        if (count >= cancelAfter) throw new RunCancelled();
      },
      async complete(call) {
        count += 1;
        calls.complete.push(call);
        const queue = queues[call.phase];
        if (!queue?.length) throw new Error(`no answer for ${call.phase}`);
        return queue.shift();
      },
      async search(query) {
        calls.search.push(query);
        return { sources: [{ url: `https://x.org/${query.split(" ")[0]}`, title: query, snippet: "s" }] };
      },
      async fetch(url) {
        calls.fetch.push(url);
        return { text: `Fetched ${url}`, failed: false };
      },
      approve: async () => approve,
      record: (data) => calls.records.push(data),
      progress: (data) => calls.progress.push(data),
    },
  };
}

test("a run plans, searches, and reports with its sources appended, recording each phase", async () => {
  const { io, calls } = effects({ answers: { decision: [json({ action: "search", query: "alpha" }), json({ action: "finish" })] } });
  const outcome = await runResearch(RUN, SETTINGS, io);
  assert.equal(outcome.status, "completed");
  assert.equal(outcome.text, "# R\nSee [alpha](https://x.org/alpha).\n\n## Sources\n\n1. [alpha](https://x.org/alpha)");
  assert.deepEqual(calls.records.map((record) => record.kind), ["planned", "approved", "step"]);
  assert.deepEqual(calls.complete.map((call) => [call.phase, call.json, call.maxTokens, call.thinking]), [
    ["planning", true, 4096, false], ["decision", true, 2048, false], ["decision", true, 2048, false], ["synthesis_audit", true, 2048, false], ["synthesis", false, 2000, true],
  ]);
});

test("a finish before any evidence, and an answer that is not a decision, fall back to the plan's steps", async () => {
  const { io, calls } = effects({ answers: { decision: [json({ action: "finish" }), { text: "no json", reasoning: "", finish: "stop" }, json({ action: "finish" })] } });
  await runResearch(RUN, SETTINGS, io);
  assert.deepEqual(calls.search, ["alpha", "beta"]);
});

test("a link in the question is read first, before any decision", async () => {
  const { io, calls } = effects({ answers: { decision: [json({ action: "finish" })] } });
  await runResearch({ ...RUN, question: "Summarize https://x.org/alpha please." }, SETTINGS, io);
  assert.deepEqual(calls.fetch, ["https://x.org/alpha"]);
  assert.equal(calls.complete.filter((call) => call.phase === "decision").length, 1);
});

test("a run continues after its last recorded step, with the recorded evidence", async () => {
  const step = { position: 0, action: "search", title: "A", input: "alpha", status: "completed", sources: [{ url: "https://x.org/alpha", title: "alpha", snippet: "s" }], note: "### A (search)\nInput: alpha\nResult:\nold" };
  const { io, calls } = effects({ answers: { planning: [], decision: [json({ action: "finish" })] } });
  const outcome = await runResearch({ ...RUN, plan: PLAN, approved: true, steps: [step] }, SETTINGS, io);
  assert.equal(outcome.status, "completed");
  assert.deepEqual(calls.search, []);
  const decision = calls.complete.find((call) => call.phase === "decision").messages[1].text;
  assert.match(decision, /Actions remaining after this one: 2/);
  assert.match(decision, /Result:\nold/);
});

test("a dismissed plan, a plan nobody can approve, and an edited plan", async () => {
  const settings = { ...SETTINGS, approval: true };
  assert.deepEqual(await runResearch(RUN, settings, effects({ approve: { decision: "cancel" } }).io), { status: "cancelled", text: CANCELLED_TEXT, sources: [] });
  assert.deepEqual(await runResearch(RUN, settings, effects({ approve: { decision: "unanswerable" } }).io), { status: "stopped", text: NO_ANSWERER_TEXT, sources: [] });
  const edited = { title: "T", steps: [{ title: "G", query: "gamma" }] };
  const { io, calls } = effects({ approve: { decision: "edit", plan: edited }, answers: { decision: [{ text: "?", reasoning: "", finish: "stop" }, json({ action: "finish" })] } });
  await runResearch(RUN, settings, io);
  assert.deepEqual(calls.records.find((record) => record.kind === "approved").plan, edited);
  assert.deepEqual(calls.search, ["gamma"]);
});

test("a run that gathers nothing fails with the step's error, and a cancelled one stores Research cancelled.", async () => {
  const { io } = effects({ answers: { decision: [json({ action: "search", query: "alpha" })] } });
  io.search = async () => {
    throw new Error("Search failed: down");
  };
  const failed = await runResearch({ ...RUN }, { ...SETTINGS, maxSteps: 1 }, io);
  assert.deepEqual(failed, { status: "failed", text: "Research failed: `No research step gathered any evidence. Search failed: down`", sources: [] });
  const cancelled = await runResearch(RUN, SETTINGS, effects({ cancelAfter: 1, answers: { decision: [json({ action: "search", query: "alpha" })] } }).io);
  assert.equal(cancelled.status, "cancelled");
});

test("a report cut twice keeps the longer one under the notice; a recovery that stops wins", async () => {
  const cut = (text) => ({ text: `<!-- UNSLOTH_FINAL_REPORT -->\n${text}`, reasoning: "", finish: "length" });
  const { io } = effects({ answers: { decision: [json({ action: "search", query: "alpha" }), json({ action: "finish" })], synthesis: [cut("short")], synthesis_recovery: [cut("longer text")] } });
  const outcome = await runResearch(RUN, SETTINGS, io);
  assert.match(outcome.text, /^> \*\*Incomplete report\.\*\* Local model report reached its output limit before completion\.\n\nlonger text/);
  const whole = effects({ answers: { decision: [json({ action: "search", query: "alpha" }), json({ action: "finish" })], synthesis: [cut("short but long enough")], synthesis_recovery: [{ text: "<!-- UNSLOTH_FINAL_REPORT -->\nok", reasoning: "", finish: "stop" }] } });
  const recovered = await runResearch(RUN, { ...SETTINGS, local: false }, whole.io);
  assert.match(recovered.text, /^ok\n\n## Sources/);
});

test("a search's evidence is Studio's Title, URL, Snippet blocks, the encyclopedia notice before them", () => {
  assert.equal(searchResultText({ sources: [] }), "No results found.");
  assert.equal(searchResultText({ content: "Notice.", sources: [{ url: "u", title: "t", snippet: "s" }, { url: "v", title: "" }] }), "Notice.\n\nTitle: t\nURL: u\nSnippet: s\n\n---\n\nTitle: v\nURL: v\nSnippet: ");
});
