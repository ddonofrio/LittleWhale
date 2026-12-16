// What a run's output is (web/training-output.mjs): the record the judge reads, built from the run's answer, the
// board before and after the run when the problem arrives on a board, and the files the run added, changed and
// deleted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { outputRecord } from "../training-output.mjs";

/** A ticket as the boards API reads it whole: machine fields and text. */
const ticket = (fields) => ({ type: "story", title: "", column: "refinement", dependsOn: [], description: "", notes: [], createdAt: "2026-12-14T10:00:00.000Z", updatedAt: "2026-12-14T10:00:00.000Z", ...fields });

const before = {
  tickets: [ticket({ id: "T-1", title: "A house to walk through", notes: [{ at: "2026-12-14T10:00:00.000Z", actor: "human", kind: "note", text: "Make it small." }] })],
};

const after = {
  tickets: [
    ticket({
      id: "T-1",
      title: "A house to walk through",
      column: "todo",
      updatedAt: "2026-12-14T10:05:00.000Z",
      notes: [
        { at: "2026-12-14T10:00:00.000Z", actor: "human", kind: "note", text: "Make it small." },
        { at: "2026-12-14T10:03:00.000Z", actor: "architect", kind: "note", text: "Split in two parts." },
        { at: "2026-12-14T10:05:00.000Z", actor: "system", kind: "system", text: "T-1 waits for T-2." },
        { at: "2026-12-14T10:05:00.000Z", actor: "architect", kind: "approval", text: "Ready." },
      ],
    }),
    ticket({ id: "T-2", type: "development", title: "The walls", column: "todo", description: "Build the walls.\nThey stand.", createdAt: "2026-12-14T10:01:00.000Z", updatedAt: "2026-12-14T10:01:00.000Z" }),
    ticket({ id: "T-3", type: "development", title: "The roof", column: "todo", dependsOn: ["T-2", "T-1"], description: "Put the roof on the walls.", createdAt: "2026-12-14T10:04:00.000Z", updatedAt: "2026-12-14T10:04:00.000Z" }),
  ],
};

test("tickets created, notes and the verdict, in order", () => {
  const record = outputRecord({ answer: "The story is split.", before, after, diff: [] });
  assert.equal(
    record,
    [
      "# Answer",
      "The story is split.",
      "",
      "# On the board",
      'Created T-2, development, "The walls", ended in todo:',
      "Build the walls.",
      "They stand.",
      "Note on T-1 (note): Split in two parts.",
      'Created T-3, development, "The roof", depends on T-2 and T-1, ended in todo:',
      "Put the roof on the walls.",
      "Note on T-1 (system): T-1 waits for T-2.",
      "Note on T-1 (approval): Ready.",
      "Moved T-1 from refinement to todo",
      "",
      "# Files",
      "No file added, changed or deleted.",
      "",
    ].join("\n"),
  );
});

test("a verdict that does not move the ticket, and a created ticket taken back", () => {
  const waited = {
    tickets: [
      ticket({
        id: "T-1",
        title: "A house to walk through",
        dependsOn: ["T-2"],
        updatedAt: "2026-12-14T10:02:00.000Z",
        notes: [
          ...before.tickets[0].notes,
          { at: "2026-12-14T10:02:00.000Z", actor: "system", kind: "system", text: "T-1 waits for T-2, not in the branch yet: it went back to Refinement, and comes back to Architects when it is." },
        ],
      }),
      ticket({ id: "T-2", type: "issue", title: "Fix", column: "todo", createdAt: "2026-12-14T10:01:00.000Z", updatedAt: "2026-12-14T10:01:00.000Z" }),
      ticket({ id: "T-3", type: "development", title: "Walls", column: "cancelled", createdAt: "2026-12-14T10:01:30.000Z", updatedAt: "2026-12-14T10:03:00.000Z" }),
    ],
  };
  const record = outputRecord({ answer: "Waiting.", before, after: waited, diff: [] });
  assert.equal(
    record.slice(record.indexOf("# On the board"), record.indexOf("\n\n# Files")),
    [
      "# On the board",
      'Created T-2, issue, "Fix", ended in todo',
      'Created T-3, development, "Walls", ended in cancelled',
      "Note on T-1 (system): T-1 waits for T-2, not in the branch yet: it went back to Refinement, and comes back to Architects when it is.",
      "T-1 now depends on T-2",
    ].join("\n"),
  );
});

test("a message arrival has no board section, and a board left as it was says so", () => {
  const message = outputRecord({ answer: "Done.", before: null, after: null, diff: [] });
  assert.ok(!message.includes("# On the board"));
  assert.match(message, /# Files\nNo file added, changed or deleted\.\n$/);
  const idle = outputRecord({ answer: "Nothing to do.", before, after: before, diff: [] });
  assert.match(idle, /# On the board\nNothing changed on the board\.\n/);
  assert.match(outputRecord({ answer: "", before: null, after: null, diff: [] }), /^# Answer\nNo answer\.\n/);
});

test("added and changed files with their counts", () => {
  const record = outputRecord({
    answer: "Built.",
    before: null,
    after: null,
    diff: [
      { path: "js/main.js", status: "changed", added: 12, removed: 3 },
      { path: "index.html", status: "added", added: 212, removed: 0 },
      { path: "old.txt", status: "deleted", added: 0, removed: 4 },
      { path: "img/logo.png", status: "added", added: null, removed: null },
      { path: "one.txt", status: "added", added: 1, removed: 0 },
    ],
  });
  assert.equal(
    record.slice(record.indexOf("# Files")),
    ["# Files", "added   img/logo.png (binary)", "added   index.html (212 lines)", "changed js/main.js (+12 -3)", "deleted old.txt (4 lines)", "added   one.txt (1 line)", ""].join("\n"),
  );
});

test("no model's name in the record", () => {
  const model = "invented-model-7b";
  const withModel = (value) => ({ ...value, model, provider: `${model}-provider` });
  const record = outputRecord({
    answer: "Built the walls.",
    before: withModel({ tickets: before.tickets.map(withModel) }),
    after: withModel({ tickets: after.tickets.map((item) => withModel({ ...item, calls: [{ run: "r1", actor: "architect", model }] })) }),
    diff: [withModel({ path: "index.html", status: "added", added: 2, removed: 0 })],
  });
  assert.ok(record.includes("Created T-2"));
  assert.ok(!record.includes(model));
});

test("the questions a run put to the person stand with their answers, and the one it ended on says so", () => {
  const record = outputRecord({
    answer: "Done.",
    before: null,
    after: null,
    diff: [],
    questions: [
      { asked: ["Which colour?"], answer: "Decide it yourself." },
      { asked: ["Which size?", "Which shape?"], answer: null },
    ],
  });
  assert.equal(
    record,
    "# Answer\nDone.\n\n# Questions to the person\nAsked: Which colour?\nAnswered: Decide it yourself.\nAsked: Which size? / Which shape?\nNot answered: the run ended on this question.\n\n# Files\nNo file added, changed or deleted.\n",
  );
  assert.doesNotMatch(outputRecord({ answer: "Done.", before: null, after: null, diff: [], questions: [] }), /Questions to the person/, "a run that asked nothing has no such section");
});

test("a run in a worktree lists what its commits changed, and apart what it left uncommitted", () => {
  const record = outputRecord({
    answer: "Done.",
    before: null,
    after: null,
    diff: [{ path: "src/a.js", status: "added", added: 3, removed: 0 }],
    uncommitted: [{ path: "notes.txt", status: "added", added: 1, removed: 0 }, { path: "src/a.js", status: "changed", added: 1, removed: 1 }],
  });
  assert.equal(record, "# Answer\nDone.\n\n# Files committed on its branch\nadded   src/a.js (3 lines)\n\n# Files not committed\nadded   notes.txt (1 line)\nchanged src/a.js (+1 -1)\n");
  assert.match(outputRecord({ answer: "Done.", before: null, after: null, diff: [], uncommitted: [] }), /# Files committed on its branch\nNo file added, changed or deleted by a commit\.\n\n# Files not committed\nNothing: the folder holds only what was committed\.\n$/);
});

test("a run on a board says how many calls the team was given, how many ended in an error, and how the run ended, after the board", () => {
  const record = (calls) => outputRecord({ answer: "Done.", before, after, diff: [], calls });
  const section = (calls) => record(calls).split("\n\n").find((part) => part.startsWith("# Calls of the team"));
  assert.ok(record({ count: 2, errors: 0, ended: "verdict", ticket: "T-1", waits: null }).indexOf("# On the board") < record({ count: 2, errors: 0, ended: "verdict", ticket: "T-1", waits: null }).indexOf("# Calls of the team"));
  assert.equal(section({ count: 2, errors: 0, ended: "verdict", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 2 times on T-1. The run ended on the team's verdict.");
  assert.equal(section({ count: 1, errors: 0, ended: "person", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 1 time on T-1. The run ended with T-1 waiting for the person.");
  assert.equal(section({ count: 3, errors: 0, ended: "tried", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 3 times on T-1. The run ended when the board offered T-1 no more: it was tried too often without a verdict.");
  assert.equal(section({ count: 1, errors: 0, ended: "waits", ticket: "T-2", waits: "T-2 waits for T-3." }), "# Calls of the team\nThe team was called 1 time on T-2. The run ended with T-2 waiting: T-2 waits for T-3.");
  assert.equal(section({ count: 4, errors: 0, ended: "stopped", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 4 times on T-1. The run was stopped by the person after its last call.");
  assert.equal(section({ count: 1, errors: 1, ended: "error", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 1 time on T-1. The call ended in an error: the board counts no attempt for one, waits, and calls the team again. The run ended on a failure of the provider.");
  assert.equal(section({ count: 3, errors: 2, ended: "verdict", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 3 times on T-1. 2 of the calls ended in an error: the board counts no attempt for one, waits, and calls the team again. The run ended on the team's verdict.");
  assert.equal(section({ count: 2, errors: 2, ended: "stopped", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 2 times on T-1. Both calls ended in an error: the board counts no attempt for one, waits, and calls the team again. The run was stopped by the person after its last call.");
  assert.equal(section({ count: 3, errors: 3, ended: "stopped", ticket: "T-1", waits: null }), "# Calls of the team\nThe team was called 3 times on T-1. All 3 calls ended in an error: the board counts no attempt for one, waits, and calls the team again. The run was stopped by the person after its last call.");
  assert.doesNotMatch(outputRecord({ answer: "Done.", before: null, after: null, diff: [] }), /Calls of the team/, "a message arrival has none");
});
