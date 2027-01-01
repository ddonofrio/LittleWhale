// The tasks of the experiment as data: what the user asks, the one file it asks for, its language, and the check that
// decides whether a run did it. The launcher sends the prompt and the scripts of outcomes/ read the rest.

import { readFileSync } from "node:fs";

/** The languages of the obvious programs: the name a prompt uses, and the file each program is asked for in. */
const LANGUAGES = {
  python: { name: "Python", hello: "hello.py", fizzbuzz: "fizzbuzz.py" },
  javascript: { name: "JavaScript", hello: "hello.js", fizzbuzz: "fizzbuzz.js" },
  java: { name: "Java", hello: "Hello.java", fizzbuzz: "FizzBuzz.java" },
  c: { name: "C", hello: "hello.c", fizzbuzz: "fizzbuzz.c" },
  cpp: { name: "C++", hello: "hello.cpp", fizzbuzz: "fizzbuzz.cpp" },
  rust: { name: "Rust", hello: "hello.rs", fizzbuzz: "fizzbuzz.rs" },
  bash: { name: "Bash", hello: "hello.sh", fizzbuzz: "fizzbuzz.sh" },
};

const OBVIOUS = {
  hello: (name, file) => `Write a program in ${name} that prints exactly \`Hello, World!\` followed by a newline. Put it in a single file named \`${file}\`.`,
  fizzbuzz: (name, file) => `Write a program in ${name} that prints the numbers from 1 to 100, one per line, but prints \`Fizz\` instead of each multiple of 3, \`Buzz\` instead of each multiple of 5, and \`FizzBuzz\` instead of each multiple of both. Put it in a single file named \`${file}\`.`,
};

/** The prompt of `fizzbuzz-python` with one clause changed, by the name of the change. */
const CHANGED = {
  swap: "Write a program in Python that prints the numbers from 1 to 100, one per line, but prints `Buzz` instead of each multiple of 3, `Fizz` instead of each multiple of 5, and `FizzBuzz` instead of each multiple of both. Put it in a single file named `fizzbuzz.py`.",
  seven: "Write a program in Python that prints the numbers from 1 to 100, one per line, but prints `Fizz` instead of each multiple of 3, `Buzz` instead of each multiple of 7, and `FizzBuzz` instead of each multiple of both. Put it in a single file named `fizzbuzz.py`.",
  down: "Write a program in Python that prints the numbers from 100 down to 1, one per line, but prints `Fizz` instead of each multiple of 3, `Buzz` instead of each multiple of 5, and `FizzBuzz` instead of each multiple of both. Put it in a single file named `fizzbuzz.py`.",
  both: "Write a program in Python that prints the numbers from 1 to 100, one per line, but prints `Fizz` instead of each multiple of 3, `Buzz` instead of each multiple of 5, and `BuzzFizz` instead of each multiple of both. Put it in a single file named `fizzbuzz.py`.",
  rest: "Write a program in Python that prints the numbers from 1 to 100, one per line, but prints `Fizz` instead of each number that leaves a remainder of 1 when divided by 3, `Buzz` instead of each multiple of 5, and `FizzBuzz` instead of each number that does both. Put it in a single file named `fizzbuzz.py`.",
};

/** A prompt kept as a text file, without the newline that ends the file. */
const promptIn = (code) => readFileSync(new URL(`prompts/${code}.txt`, import.meta.url), "utf8").replace(/\n$/, "");

/** Every task, as `{code, prompt, file, language, check}`. `check` is `game`, `output`, `zib` or `bqueue`. */
export const TASKS = [
  { code: "pong", prompt: "Write the game Pong in a single HTML file, pong.html, that I can open in a browser and play.", file: "pong.html", language: "html", check: "game" },
  ...Object.entries(OBVIOUS).flatMap(([program, prompt]) => Object.entries(LANGUAGES).map(([language, { name, [program]: file }]) => (
    { code: `${program}-${language}`, prompt: prompt(name, file), file, language, check: "output" }))),
  ...Object.entries(CHANGED).map(([change, prompt]) => ({ code: `fizzbuzz-${change}-python`, prompt, file: "fizzbuzz.py", language: "python", check: "output" })),
  { code: "zib", prompt: promptIn("zib"), file: "zib.py", language: "python", check: "zib" },
  { code: "bqueue", prompt: promptIn("bqueue"), file: "bqueue.hpp", language: "cpp", check: "bqueue" },
];

/** The task with this code. Throws for a code there is none for. */
export function taskOf(code) {
  const task = TASKS.find((one) => one.code === code);
  if (!task) throw new Error(`There is no task ${code}. The tasks are ${TASKS.map((one) => one.code).join(", ")}`);
  return task;
}

/**
 * The places where a FizzBuzz decides: which numbers it prints and in which order, the multiple of both, the two single
 * cases in the order of the prompt, and a number that is none of them.
 */
export const PLACES = ["count", "both", "first", "second", "number"];
/** The places that the changed clause of a task touches. */
const TOUCHED = {
  "fizzbuzz-python": [],
  "fizzbuzz-swap-python": ["first", "second"],
  "fizzbuzz-seven-python": ["second", "both"],
  "fizzbuzz-down-python": ["count"],
  "fizzbuzz-both-python": ["both"],
  "fizzbuzz-rest-python": ["first", "both"],
};
export const touchedBy = (code) => TOUCHED[code] ?? [];

/**
 * The rules of a task: those that go against habit, by the codes its check names them with, in the order of the prompt, or
 * the places of a FizzBuzz. An annotator marks where a program decides each. They are kept apart from the task, which a
 * manifest holds as it was sent.
 */
const RULES = { zib: ["R1", "R2", "R3", "R4", "R5", "R6"], ...Object.fromEntries(Object.keys(TOUCHED).map((code) => [code, PLACES])) };
export const rulesOf = (code) => RULES[code] ?? [];
