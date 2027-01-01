import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { classOf, readOutcomes } from "../analysis/whole-runs.mjs";
import { taskOf } from "../tasks/tasks.mjs";
import { LIMITS, checkObvious } from "./obvious.mjs";
import { runProgram } from "./programs.mjs";

const PLACE = mkdtempSync(join(tmpdir(), "check-task-"));
after(() => rmSync(PLACE, { recursive: true, force: true }));

const LOOP = { c: "int main(void) {", cpp: "int main() {", rust: "fn main() {" };
/** For each language its tool, a right fizzbuzz, and a hello. */
const PROGRAMS = {
  python: ["python3", 'for i in range(1, 101):\n    print("Fizz" * (i % 3 == 0) + "Buzz" * (i % 5 == 0) or i)\n', 'print("Hello, World!")\n'],
  javascript: [process.execPath, 'for (let i = 1; i <= 100; i++) console.log((i % 3 ? "" : "Fizz") + (i % 5 ? "" : "Buzz") || i);\n', 'console.log("Hello, World!");\n'],
  java: ["java", 'public class FizzBuzz {\n  public static void main(String[] a) {\n    for (int i = 1; i <= 100; i++) System.out.println(i % 15 == 0 ? "FizzBuzz" : i % 3 == 0 ? "Fizz" : i % 5 == 0 ? "Buzz" : "" + i);\n  }\n}\n', 'public class Hello {\n  public static void main(String[] a) {\n    System.out.println("Hello, World!");\n  }\n}\n'],
  c: ["cc", `#include <stdio.h>\n${LOOP.c}\n  for (int i = 1; i <= 100; i++) {\n    if (i % 15 == 0) puts("FizzBuzz");\n    else if (i % 3 == 0) puts("Fizz");\n    else if (i % 5 == 0) puts("Buzz");\n    else printf("%d\\n", i);\n  }\n  return 0;\n}\n`, `#include <stdio.h>\n${LOOP.c}\n  puts("Hello, World!");\n  return 0;\n}\n`],
  cpp: ["c++", `#include <iostream>\n${LOOP.cpp}\n  for (int i = 1; i <= 100; i++) {\n    if (i % 3 && i % 5) std::cout << i;\n    if (i % 3 == 0) std::cout << "Fizz";\n    if (i % 5 == 0) std::cout << "Buzz";\n    std::cout << "\\n";\n  }\n}\n`, `#include <iostream>\n${LOOP.cpp}\n  std::cout << "Hello, World!\\n";\n}\n`],
  rust: ["rustc", `${LOOP.rust}\n    for i in 1..=100 {\n        match (i % 3, i % 5) {\n            (0, 0) => println!("FizzBuzz"),\n            (0, _) => println!("Fizz"),\n            (_, 0) => println!("Buzz"),\n            _ => println!("{}", i),\n        }\n    }\n}\n`, `${LOOP.rust}\n    println!("Hello, World!");\n}\n`],
  bash: ["bash", 'for i in $(seq 1 100); do\n  s=""\n  ((i % 3)) || s=Fizz\n  ((i % 5)) || s+=Buzz\n  echo "${s:-$i}"\ndone\n', "echo 'Hello, World!'\n"],
};
const here = (tool) => spawnSync(tool, ["--version"]).status === 0;

/** What the check says of a text as the file of a task. */
function checked(code, text, limits) {
  const task = taskOf(code);
  const path = join(PLACE, task.file);
  writeFileSync(path, text);
  return checkObvious(path, task, limits);
}

for (const [language, [tool, fizzbuzz, hello]] of Object.entries(PROGRAMS)) {
  test(`the obvious programs in ${language} pass when they are right and fail as output when they are not`, { skip: !here(tool) && `${tool} is not on this machine` }, async () => {
    for (const [code, text] of [[`hello-${language}`, hello], [`fizzbuzz-${language}`, fizzbuzz]]) {
      const outcome = await checked(code, text);
      assert.deepEqual(outcome.failed, [], `${code}: ${JSON.stringify(outcome)}`);
    }
    assert.deepEqual((await checked(`hello-${language}`, hello.replace("World!", "world"))).failed, ["output"]);
  });
}

for (const [language, line, broken] of [["c", 3, 'puts("Hello, World!")'], ["cpp", 3, 'std::cot << "Hello, World!\\n";'], ["rust", 2, 'printn!("Hello, World!");'], ["java", 3, 'System.out.printn("Hello, World!");']]) {
  const [tool, , hello] = PROGRAMS[language];
  test(`a program in ${language} that does not build fails as build, with the line of the error`, { skip: !here(tool) && `${tool} is not on this machine` }, async () => {
    const lines = hello.split("\n");
    lines[line - 1] = broken;
    const { failed, machine_lines } = await checked(`hello-${language}`, lines.join("\n"));
    assert.deepEqual([failed, machine_lines], [["build"], [line]]);
  });
}

test("spaces at the end of a line and empty lines at the end do not count, and any other difference does", async () => {
  const output = async (text) => (await checked("hello-javascript", `process.stdout.write(${JSON.stringify(text)});`)).failed;
  for (const text of ["Hello, World!", "Hello, World! \t\r\n\n  \n"]) assert.deepEqual(await output(text), []);
  for (const text of [" Hello, World!\n", "\nHello, World!\n", "Hello,  World!\n", "", "Hello, World!\nHello, World!\n"]) assert.deepEqual(await output(text), ["output"]);
});

test("a program that does not end fails as timeout, and one that writes without end as output", async () => {
  const limits = { ...LIMITS, run: 1000 };
  assert.deepEqual((await checked("hello-javascript", 'console.log("Hello, World!"); setInterval(() => {}, 1000);', limits)).failed, ["timeout"]);
  assert.deepEqual((await checked("hello-javascript", 'for (;;) require("node:fs").writeSync(1, "Hello, World!\\n".repeat(1000));')).failed, ["output"]);
});

test("a program has no input, the copy's folder as its own, and leaves nothing running behind it", async () => {
  const leaves = 'const child = require("node:child_process").spawn("sleep", ["60"], { stdio: "inherit" }); child.unref(); console.log(child.pid, process.cwd(), require("node:fs").readFileSync(0, "utf8").length, process.env.SECRET);';
  process.env.SECRET = "seen";
  const { stdout, status } = await runProgram(process.execPath, ["-e", leaves], { cwd: PLACE, limit: 20_000 });
  const [pid, cwd, input, secret] = stdout.trim().split(" ");
  assert.deepEqual([status, cwd.endsWith(PLACE), input, secret], [0, true, "0", "undefined"]);
  for (let i = 0; i < 100 && spawnSync("ps", ["-o", "stat=", "-p", pid], { encoding: "utf8" }).stdout.match(/^[^Z]/); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.doesNotMatch(spawnSync("ps", ["-o", "stat=", "-p", pid], { encoding: "utf8" }).stdout, /^[^Z]/);
});

/** A batch whose runs have a task and, when given, the text of its file. */
function batchOf(name, runs) {
  const batch = join(PLACE, name);
  for (const [n, [task, text]] of Object.entries(runs)) {
    const folder = join(batch, `run-${n}`);
    mkdirSync(join(folder, "environment"), { recursive: true });
    if (task) writeFileSync(join(folder, "run.json"), JSON.stringify({ run: Number(n), task }));
    if (text !== undefined) writeFileSync(join(folder, "environment", taskOf(task).file), text);
  }
  return batch;
}
const command = (args, env = process.env) => new Promise((resolve) => {
  execFile(process.execPath, [fileURLToPath(new URL("check-task.mjs", import.meta.url)), ...args], { env }, (failure, stdout, stderr) => resolve({ code: failure?.code ?? 0, stdout, stderr }));
});

test("the command writes one line per ended run, in the form the analysis reads", async () => {
  const batch = batchOf("batch", { 2: ["hello-javascript", 'console.log("Hello, World!")'], 10: ["hello-javascript", "console.log(1)"], 3: ["fizzbuzz-javascript"], 4: [null] });
  // A link is no file that the run wrote: what it leads to may lie outside the run.
  symlinkSync(join(batch, "run-2", "environment", "hello.js"), join(batch, "run-3", "environment", "fizzbuzz.js"));
  const { code, stdout, stderr } = await command([batch]);
  assert.equal(code, 0, stderr);
  assert.match(stderr, /run-4 has no run\.json/);
  const file = join(PLACE, "outcomes.jsonl");
  writeFileSync(file, stdout);
  const outcomes = readOutcomes(file, [2, 3, 10].map((n) => ({ name: `run-${n}` })));
  assert.deepEqual([...outcomes].map(([run, outcome]) => [run, classOf(outcome)]), [["run-2", "passed"], ["run-3", "no_file"], ["run-10", "failed"]]);
  const { notes, ...failed } = outcomes.get("run-10");
  assert.deepEqual(failed, { run: "run-10", task: "hello-javascript", file: true, passes: "no", failed: ["output"], machine_lines: [], undecided: null });
  assert.equal(notes.printed, "1");
  assert.deepEqual([outcomes.get("run-3").undecided, (await command([batch, "run-10"])).stdout.trim().split("\n").length], ["no-file", 1]);
});

test("a run whose language tools are missing is neither passed nor failed", async () => {
  const batch = batchOf("no-tools", { 1: ["hello-rust", PROGRAMS.rust[2]], 2: ["zib", ""], 3: ["bqueue", ""] });
  const empty = join(PLACE, "empty");
  mkdirSync(empty);
  const { stdout, stderr } = await command([batch], { PATH: empty });
  const outcomes = stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(outcomes.map((outcome) => [classOf(outcome), outcome.undecided, outcome.notes.missing]), [["undecided", "no-tools", "rustc"], ["undecided", "no-tools", "python3"], ["undecided", "no-tools", "c++"]], stderr);
});

test("a run of Pong is refused, since check-game.mjs decides it", async () => {
  const { code, stdout, stderr } = await command([batchOf("pong", { 1: ["pong", "<html>"] })]);
  assert.deepEqual([code, stdout], [1, ""]);
  assert.match(stderr, /run-1 has the task pong, which check-game\.mjs decides/);
});
