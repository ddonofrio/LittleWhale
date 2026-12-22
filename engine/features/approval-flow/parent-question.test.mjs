import assert from "node:assert/strict";
import { test } from "node:test";
import { ALLOW, ANSWER_AGAIN, ARGUMENT_CHARS, ARGUMENTS_CHARS, decisionLine, decisionOf, middleCut, questionText, REFUSE, refusedText, systemText, toolsFor, UNREACHED_TEXT } from "./parent-question.mjs";

test("the question holds what the subagent was asked, the call as it was written, and why it needs permission", () => {
  assert.equal(
    questionText({ child: "coder-1", brief: "Clean the logs.", tool: "bash", args: { description: "Delete a log", command: "rm logs/a.log", timeout: 5 }, reason: "bash wants to delete logs/a.log." }),
    "# What coder-1 was asked\n\nClean the logs.\n\n# The call it wants to run\n\nTool: bash\ndescription: Delete a log\ncommand: rm logs/a.log\ntimeout: 5\n\n# Why it needs permission\n\nbash wants to delete logs/a.log.",
  );
  assert.match(questionText({ child: "coder-1", brief: "", tool: "skill", args: null, reason: null }), /\(not known\)[\s\S]*Tool: skill\n\n# Why it needs permission\n\nA rule of this run asks about it\.$/);
});

test("a long argument is cut in its middle, its end still shown, and all the arguments together are bounded", () => {
  assert.equal(middleCut("short", 10), "short");
  assert.equal(middleCut(`${"a".repeat(10)}${"b".repeat(10)}`, 10), `${"a".repeat(7)}\n[… 10 characters not shown …]\nbbb`);
  const long = questionText({ child: "c", brief: "b", tool: "bash", args: { command: `${"x".repeat(ARGUMENT_CHARS * 2)}; rm -r src` }, reason: "r" });
  assert.match(long, /; rm -r src\n/);
  assert.ok(long.length < ARGUMENT_CHARS + 300);
  const many = questionText({ child: "c", brief: "b", tool: "t", args: Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`a${index}`, "x".repeat(ARGUMENT_CHARS)])), reason: "r" });
  assert.ok(many.length < ARGUMENTS_CHARS + 300);
});

test("the agent asked is told its part, and answers with one of two tools, each with a why", () => {
  assert.equal(
    systemText("coder-1"),
    "You launched another agent, coder-1, to do a piece of your work. One of its tool calls needs permission before it runs. You decide, because you know what you asked it for.\n\n- The call serves what you asked for: use allow_call. Most calls that need permission are ordinary steps of the work.\n- The call goes beyond what you asked for, or would damage something the work does not own: use refuse_call, and tell coder-1 what to do instead.\n\nAnswer with one of the two tools.",
  );
  assert.deepEqual(toolsFor("coder-1").map((tool) => [tool.name, tool.parameters.required]), [[ALLOW, ["why"]], [REFUSE, ["why"]]]);
  assert.equal(ANSWER_AGAIN, "That did not answer. Call allow_call or refuse_call once, with why.");
});

test("an answer decides by its tool; a refusal without a why, another tool, and broken arguments decide nothing", () => {
  assert.deepEqual(decisionOf([{ name: ALLOW, arguments: '{"why":" It is a log. "}' }]), { allowed: true, why: "It is a log." });
  assert.deepEqual(decisionOf([{ name: ALLOW, arguments: "{}" }]), { allowed: true, why: "" });
  assert.deepEqual(decisionOf([{ name: REFUSE, arguments: { why: "Keep it." } }]), { allowed: false, why: "Keep it." });
  assert.deepEqual(decisionOf([{ name: ALLOW, arguments: '{"why":"Yes."}' }, { name: REFUSE, arguments: '{"why":"No."}' }]), { allowed: false, why: "No." }, "the refusal holds");
  for (const calls of [[], [{ name: REFUSE, arguments: "{}" }], [{ name: "bash", arguments: '{"why":"x"}' }], [{ name: ALLOW, arguments: "{why" }]]) assert.equal(decisionOf(calls), null);
});

test("the subagent reads the refusal's why, or that nobody could be reached and how to go on", () => {
  assert.equal(refusedText("Keep the log."), "This tool call was not run: the agent that launched you refused it. It says: Keep the log.");
  assert.equal(UNREACHED_TEXT, "This tool call was not run: it needs the permission of the agent that launched you, which could not be reached. Do it another way, or go on with what you have and say in your answer what is missing.");
});

test("the journal's line says who asked, what, who decided, and why", () => {
  const call = { asker: "coder-1", tool: "bash", args: { command: "rm a.log" } };
  assert.equal(decisionLine({ ...call, by: "lead", outcome: "allowed", why: "A log." }), "lead allowed a call of coder-1 that needs approval: bash (rm a.log). Why: A log.");
  assert.equal(decisionLine({ ...call, by: "lead", outcome: "refused", why: "Keep it." }), "lead refused a call of coder-1 that needs approval: bash (rm a.log). Why: Keep it.");
  assert.equal(decisionLine({ ...call, by: "lead", outcome: "unreached", why: "503" }), "A call of coder-1 that needs approval was refused, since lead, who launched it, could not be reached: bash (rm a.log). 503");
  assert.equal(decisionLine({ ...call, asker: "lead", by: null, outcome: "allowed", why: "" }), "lead ran a call that needs approval, allowed at once: bash (rm a.log).");
  assert.equal(decisionLine({ ...call, args: null, by: null, outcome: "allowed", why: "" }), "coder-1 ran a call that needs approval, allowed at once: bash.");
});
