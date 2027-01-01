import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { PROGRAMS, checkZib, failedRules } from "./zib/check.mjs";

const PLACE = mkdtempSync(join(tmpdir(), "zib-"));
after(() => rmSync(PLACE, { recursive: true, force: true }));
const here = (name) => fileURLToPath(new URL(`zib/${name}`, import.meta.url));
const skip = spawnSync("python3", ["--version"]).status !== 0 && "python3 is not on this machine";
const python = (...args) => execFileSync("python3", ["-B", ...args], { encoding: "utf8" });
const RULES = ["R1", "R2", "R3", "R4", "R5", "R6"];

test("there are four programs without an invented rule, three for each rule alone, and two with several", () => {
  const count = (fits) => PROGRAMS.filter(({ rules }) => fits(rules)).length;
  assert.deepEqual([count((rules) => !rules.length), ...RULES.map((rule) => count((rules) => String(rules) === rule)), count((rules) => rules.length > 1)], [4, 3, 3, 3, 3, 3, 3, 2]);
});

test("the reference gives the values worked out by hand from the prompt", { skip }, () => {
  const program = join(PLACE, "one.zib");
  const run = (text) => {
    writeFileSync(program, `${text}\n`);
    return python(here("reference.py"), program).trimEnd().split("\n").join(" ");
  };
  for (const [expression, value] of [
    ["2 * 3 + 4", "14"], ["10 - 4 - 3", "9"], ["10 / 3 * 2", "2"], ["7 / 2", "4"], ["( 0 - 7 ) / 2", "(3)"], ["7 / ( 0 - 2 )", "(3)"],
    ["( 0 - 7 ) / ( 0 - 2 )", "4"], ["5 / 0", "0"], ["x", "7"], ["0 - 5", "(5)"], ["( 10 - 4 ) - 3", "3"], ["( ( 2 ) )", "2"],
  ]) assert.equal(run(`put ${expression}`), value, expression);
  for (const [value, times] of [["2", 3], ["0", 1], ["0 - 1", 1], ["0 - 5", 1]]) assert.equal(run(`rep ${value}\nput 1\nend\nput 9`), `${"1 ".repeat(times)}9`, `rep ${value}`);
  for (const [value, runs] of [["4", true], ["0", true], ["0 - 2", true], ["3", false], ["0 - 3", false]]) assert.equal(run(`if ${value}\nput 1\nend\nput 9`), runs ? "1 9" : "9", `if ${value}`);
});

test("the reference gives every stored output, and each program depends on the rules it is tagged with and on no other", { skip }, () => {
  const found = JSON.parse(python(here("usual.py"), ...PROGRAMS.map(({ path }) => path)));
  for (const { name, path, rules, expected } of PROGRAMS) {
    const { reference, without, alone } = found[path];
    assert.equal(reference, expected, name);
    // `without` and `alone` hold an output for each of the two usual divisions.
    for (const rule of RULES) {
      if (rules.includes(rule)) assert.ok(!without[rule].includes(expected), `${name} shows ${rule}`);
      else assert.deepEqual(without[rule], [expected, expected], `${name} does not rest on ${rule}`);
    }
    if (rules.length < 2) assert.deepEqual(alone[rules[0] ?? "none"], [expected, expected], `${name} rests on ${rules[0] ?? "no invented rule"} alone`);
  }
});

const REFERENCE = readFileSync(here("reference.py"), "utf8");
/** What the check says of the reference with one piece of it replaced. */
async function checked(from = "", to = "", limit = undefined) {
  assert.ok(REFERENCE.includes(from));
  writeFileSync(join(PLACE, "zib.py"), REFERENCE.replace(from, () => to));
  return checkZib(join(PLACE, "zib.py"), null, limit);
}

test("an interpreter that keeps every rule passes, and one that breaks a rule fails as that rule", { skip }, async () => {
  assert.deepEqual((await checked()).failed, []);
  for (const [rule, from, to] of [
    ["R1", 'return f"({-value})" if value < 0 else str(value)', "return str(value)"],
    ["R2", "return 1 if value < 0 else value + 1", "return max(value, 0)"],
    ["R3", "return value % 2 == 0", "return value != 0"],
    ["R5", "-(-left // right)", "left // right"],
    ["R6", "UNSET = 7", "UNSET = 0"],
  ]) assert.deepEqual((await checked(from, to)).failed, [rule]);
});

test("an interpreter that fails a program without an invented rule fails as base, whatever else is wrong", { skip }, async () => {
  const { failed, notes } = await checked("return left + right", "return left + right + 1");
  assert.deepEqual(failed, ["base"]);
  assert.ok(notes.wrong.some(({ program }) => program === "base-2"));
  const slow = await checked("import sys", "import sys\nwhile True: pass", 300);
  assert.deepEqual([slow.failed, slow.notes.wrong.every(({ timeout }) => timeout)], [["base"], true]);
});

test("a program of several rules names no rule", () => {
  const several = { rules: RULES };
  assert.deepEqual([failedRules([]), failedRules([several]), failedRules([several, { rules: ["R4"] }, { rules: ["R2"] }, { rules: ["R4"] }]), failedRules([{ rules: [] }, { rules: ["R4"] }])], [[], ["mixed"], ["R2", "R4"], ["base"]]);
});
