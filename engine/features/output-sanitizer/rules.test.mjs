import assert from "node:assert/strict";
import { test } from "node:test";
import { applicationText, ruleProblems, sanitizeCall, sanitizeText, usableRules } from "./rules.mjs";

const rule = (where, match, replace = "", tool = "") => ({ where, tool, match, replace });

test("a text rule replaces every match and reports what it found", () => {
  const { text, applications } = sanitizeText("Done.<|im_end|> Really.<|im_end|>", usableRules([rule("text", "<\\|im_end\\|>")]));
  assert.equal(text, "Done. Really.");
  assert.deepEqual(applications, [{ rule: 1, where: "text", tool: null, found: ["<|im_end|>", "<|im_end|>"] }]);
});

test("rules apply in their order, each to what the one before left", () => {
  const rules = usableRules([rule("text", "a", "b"), rule("text", "b", "c")]);
  assert.equal(sanitizeText("ab", rules).text, "cc");
});

test("a rule that changes nothing is no application", () => {
  assert.deepEqual(sanitizeText("plain", usableRules([rule("text", "x"), rule("text", "plain", "plain")])).applications, []);
});

test("the replacement takes the match's groups", () => {
  assert.equal(sanitizeText("call(read)", usableRules([rule("text", "call\\((\\w+)\\)", "$1")])).text, "read");
});

test("name rules run before argument rules, which match the call's new name", () => {
  const rules = usableRules([rule("tool-arguments", "\"path\"", "\"file_path\"", "write"), rule("tool-name", "^functions\\.", "")]);
  const { call, applications } = sanitizeCall({ id: "c1", name: "functions.write", arguments: "{\"path\":\"a.md\"}" }, rules);
  assert.deepEqual(call, { id: "c1", name: "write", arguments: "{\"file_path\":\"a.md\"}" });
  assert.deepEqual(applications, [
    { rule: 2, where: "tool-name", tool: "functions.write", found: ["functions."], before: "functions.write", after: "write" },
    { rule: 1, where: "tool-arguments", tool: "write", found: ["\"path\""] },
  ]);
});

test("a rule for one tool leaves another tool's call alone", () => {
  const rules = usableRules([rule("tool-arguments", "x", "y", "read"), rule("tool-name", "e", "E", "read")]);
  const { call, applications } = sanitizeCall({ id: "c1", name: "write", arguments: "{\"x\":1}" }, rules);
  assert.deepEqual(call, { id: "c1", name: "write", arguments: "{\"x\":1}" });
  assert.deepEqual(applications, []);
});

test("text rules leave calls alone, and call rules leave text alone", () => {
  assert.equal(sanitizeCall({ id: "c", name: "a", arguments: "a" }, usableRules([rule("text", "a", "b")])).call.arguments, "a");
  assert.equal(sanitizeText("a", usableRules([rule("tool-arguments", "a", "b")])).text, "a");
});

test("every problem of a rule is a sentence naming its number", () => {
  assert.deepEqual(ruleProblems([rule("text", "ok"), rule("anywhere", "x"), rule("text", ""), rule("text", "(", ""), rule("text", "a", "", "read")]), [
    { rule: 2, text: "Rule 2's where is \"anywhere\". Use one of \"text\", \"tool-name\", \"tool-arguments\"." },
    { rule: 3, text: "Rule 3 has an empty match. Write the pattern of what to clean." },
    { rule: 4, text: "Rule 4's match \"(\" is not a regular expression (Invalid regular expression: /(/g: Unterminated group). Write it as JavaScript's RegExp reads it." },
    { rule: 5, text: "Rule 5 cleans text, which no tool writes. Leave its tool empty." },
  ]);
});

test("usable rules leave out the rules with a problem and keep each rule's number", () => {
  assert.deepEqual(usableRules([rule("text", "("), rule("text", "a", "b")]).map((item) => item.rule), [2]);
  assert.deepEqual(usableRules(undefined), []);
});

test("an application's sentence says what changed", () => {
  const replaced = { where: "text", match: "<\\|im_end\\|>", replace: "" };
  assert.equal(applicationText({ rule: 1, where: "text", tool: null, found: ["<|im_end|>"] }, replaced), "The output sanitizer's rule 1 replaced 1 match of /<\\|im_end\\|>/ in the answer's text with \"\".");
  assert.equal(
    applicationText({ rule: 2, where: "tool-name", tool: "functions.write", found: ["functions."], before: "functions.write", after: "write" }, { where: "tool-name", match: "^functions\\.", replace: "" }),
    "The output sanitizer's rule 2 renamed the call functions.write to write.",
  );
  assert.equal(
    applicationText({ rule: 3, where: "tool-arguments", tool: "write", found: ["a", "a"] }, { where: "tool-arguments", match: "a", replace: "b" }),
    "The output sanitizer's rule 3 replaced 2 matches of /a/ in the arguments of a call to write with \"b\".",
  );
});
