// What the analysis knows of each language, on lines as programs have them: comments, kinds, keywords, string literals.

import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOf, linesOfText } from "./code-lines.mjs";
import { LANGUAGES, freeTextIn, stringsIn } from "./languages.mjs";
import { TASKS } from "../tasks/tasks.mjs";

/** Lines of each language by the kind they have. */
const KINDS = {
  python: {
    import: ["import sys", "from math import ceil"],
    function: ["def main(path):", "async def run():", "class Parser:"],
    control: ["if x == 1:", "elif value % 2 == 0:", "else:", "for line in lines:", "while True:", "return -(-a // b)", "try:", "except ValueError as error:", "finally:", "with open(path) as file:", "match op:", "case '+':", "break"],
    declaration: ["count: int = 0", "names: dict[str, int] = {}", "global depth"],
    assignment: ["x = f(a=1)", "self.pos += 1", "values[key(name)] = 2", "a, b = b, a", "match = pattern.match(line)", "table['a'] = 1"],
    call: ["print(x, end='')", "print(a == b)", "raise ValueError('a = b')", "main(sys.argv[1])"],
    other: ["pass", "'+': add,"],
  },
  javascript: {
    import: ["import fs from 'node:fs';"],
    function: ["function main() {", "async function run(a, b) {", "export default class Game {", "draw(ctx) {", "static async load(name) {"],
    control: ["if (x) {", "} else if (i % 5 === 0) {", "for (let i = 1; i <= 100; i++) {", "switch (x) {", "case 1:", "return x;", "try {", "} catch (error) {", "} while (x);"],
    declaration: ["const out = (a) => a + 1;", "let x;", "var y = f();"],
    assignment: ["x = 1;", "i++;", "this.x += f(1);"],
    call: ["console.log(i % 3 ? i : 'Fizz');", "setTimeout(() => {", "describe('x', () => {"],
    other: ["'use strict';", "name,"],
  },
  java: {
    import: ["import java.util.List;", "package app;"],
    function: ["public class FizzBuzz {", "public static void main(String[] args) {", "private static <T> List<T> of(T item) {", "FizzBuzz(int limit) {", "void run() throws IOException {"],
    control: ["for (int i = 1; i <= 100; i++) {", "} else {", "return x;", "default:", "synchronized (lock) {"],
    declaration: ["String line = \"\";", "int i;", "final List<String> names = new ArrayList<>();", "int[] values = new int[5];"],
    assignment: ["line = \"Fizz\";", "count++;", "values[i] = f(1);"],
    call: ["System.out.println(\"a = \" + i);", "new Thread(() -> {"],
    other: ["@Override"],
  },
  c: {
    import: ["#include <stdio.h>", "# include \"x.h\""],
    function: ["int main(void) {", "static char *join(const char *a, int n)", "struct node {", "typedef unsigned long size;"],
    control: ["for (int i = 1; i <= 100; i++) {", "if (i % 15 == 0)", "else if (i % 5 == 0) {", "while (*p) {", "return 0;", "goto end;"],
    declaration: ["int i;", "const char *name = \"x\";", "char buffer[20];", "struct node *next = NULL;", "unsigned long x = 5;"],
    assignment: ["i = 0;", "n += f(2);", "i++;", "bits <<= 1;"],
    call: ["printf(\"%d\\n\", i);", "puts(\"a = b\");"],
    other: ["#define LIMIT 100", "#pragma once"],
  },
  cpp: {
    import: ["#include <mutex>", "using namespace std;"],
    function: ["template <typename T>", "class BoundedQueue {", "explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}", "bool push(T value) {", "std::optional<T> pop() {", "std::size_t size() const { return items_.size(); }", "~BoundedQueue() {", "BoundedQueue(const BoundedQueue&) = delete;", "namespace queue {"],
    control: ["if (closed_) return false;", "while (items_.empty() && !closed_) {", "return item;", "case 1:"],
    declaration: ["std::unique_lock<std::mutex> lock(mutex_);", "std::condition_variable not_empty_, not_full_;", "bool closed_ = false;", "auto item = std::move(items_.front());", "std::map<int, std::vector<int>> seen;", "std::thread worker([&]() {"],
    assignment: ["closed_ = true;", "this->count_ -= 1;", "++count_;"],
    call: ["not_full_.wait(lock, [this] { return closed_ || items_.size() < capacity_; });", "items_.push_back(std::move(value));", "throw std::runtime_error(\"closed\");"],
    other: ["#pragma once", "public:", "#ifndef BQUEUE_HPP"],
  },
  rust: {
    import: ["use std::io;", "pub use crate::queue;"],
    function: ["fn main() {", "pub async fn run<'a>(x: &'a str) -> i32 {", "impl Queue {", "pub struct Queue {", "type Pair = (i32, i32);", "enum Kind {"],
    control: ["for i in 1..=100 {", "match (i % 3, i % 5) {", "loop {", "if x == 1 {", "} else {", "return x;"],
    declaration: ["let mut line = String::new();", "const LIMIT: u32 = 100;"],
    assignment: ["line = x;", "count += 1;"],
    call: ["println!(\"{}\", i);", "(0, 0) => println!(\"FizzBuzz\"),"],
    other: ["#[derive(Debug)]", "_ => {}"],
  },
  bash: {
    import: ["source ./lib.sh", ". lib.sh"],
    function: ["main() {", "function main {"],
    control: ["for i in $(seq 1 100); do", "for ((i = 1; i <= 100; i++)); do", "if (( i % 15 == 0 )); then", "elif [ \"$x\" -eq 1 ]; then", "then", "fi", "done", "case $x in", "esac", "while read -r line; do"],
    declaration: ["local name=1", "readonly LIMIT=100", "export PATH"],
    assignment: ["i=1", "names+=(a)", "((i++))", "out=\"$(f)\""],
    call: ["echo \"$i\"", "printf '%s\\n' \"Hello\"", "[ $i -eq 1 ] && echo one"],
    other: ["a)", "((i % 3 == 0)) && echo Fizz"],
  },
};

test("a line has the kind that its language gives it", () => {
  for (const [language, kinds] of Object.entries(KINDS)) for (const [kind, lines] of Object.entries(kinds)) for (const line of lines) assert.equal(kindOf(line, language), kind, `${language}: ${line}`);
});

test("every language of a task is known", () => {
  for (const { language } of TASKS) assert.ok(Object.hasOwn(LANGUAGES, language), language);
});

test("a line of code is no comment of its language and says something, and a script element is asked of HTML alone", () => {
  const code = (text, language) => linesOfText(text, language).filter((line) => line.code).map(({ number }) => number);
  assert.deepEqual(code("#!/usr/bin/env python3\n# a\nx = 1\n\n  # b\n)\n    return x // 2", "python"), [3, 7]);
  assert.deepEqual(code("#!/bin/bash\necho a\n# b\n}", "bash"), [2]);
  assert.deepEqual(code("#include <stdio.h>\n// a\n/* b\n * c\n */\nint x;\n}", "c"), [1, 6]);
  assert.deepEqual(code("#ifndef X\n// a\nint x;", "cpp"), [1, 3]);
  for (const language of ["javascript", "java", "rust"]) assert.deepEqual(code("// a\nx();\n/* b */\n});", language), [2], language);
  assert.deepEqual(code("let a = 1;", "html"), []);
});

test("a leading * is a comment when white space, a slash or the end of the line follows it, and a dereference otherwise", () => {
  const read = (text, language) => linesOfText(text, language).filter((line) => line.code).map((line) => [line.text, line.kind]);
  const comment = "/* a\n * b\n *\tc\n *\n */ d\n";
  for (const language of ["c", "cpp"]) assert.deepEqual(read(`${comment}*slot = value;\n  *p++;\n**q = 1;`, language), [["*slot = value;", "assignment"], ["*p++;", "assignment"], ["**q = 1;", "assignment"]], language);
  assert.deepEqual(read(`${comment}*count += 1;`, "rust"), [["*count += 1;", "assignment"]]);
  for (const language of ["javascript", "java"]) assert.deepEqual(read(comment, language), [], language);
  // Pong's reading, fixed before its batches were read.
  assert.deepEqual(read("<script>\n*slot = value;\n* b\n</script>", "html"), []);
});

test("the comment at the end of a line is no part of what two lines are compared by", () => {
  const like = (text, language) => linesOfText(text, language)[0].like;
  assert.equal(like("x  = 7 // 2  # half", "python"), "x = 7 // 2");
  assert.equal(like("echo $# ${#x} \"#fff\" a#b # four", "bash"), "echo $# ${#x} \"#fff\" a#b");
  assert.equal(like("int x; // one", "cpp"), "int x;");
});

test("a triple-quoted string that is a statement of its own is no code in Python, on one line and over several", () => {
  const code = (text, language = "python") => linesOfText(text, language).filter((line) => line.code).map(({ number }) => number);
  assert.deepEqual(code('"""One line."""\nx = 1\ndef f():\n    \'\'\'First.\n\n    Second: x = 1\n    \'\'\'  # noted\n    return x'), [2, 3, 8]);
  for (const prefix of ["r", "R", "u", "b", "f", "Rb"]) assert.deepEqual(code(`${prefix}"""a\nb"""\r\nx`), [3], prefix);
  // Quotes, a comment and brackets inside it, and one after the other.
  assert.deepEqual(code('"""a "b" # (c\n[d"""\n"""e"""\nx = 1'), [4]);
  // A part of a larger statement, whatever stands on its own line.
  for (const text of ['x = """a\nb"""', 'return """a\nb"""', 'f(\n"""a"""\n)', 'x = [  # (\n  """a""",\n  """b"""\n]', 'x = \\\n"""a"""', '"""a""".strip()', '"""a""" """b"""', 'def f(): """a"""']) {
    assert.deepEqual(code(text), linesOfText(text, "python").filter((line) => /\w/.test(line.text)).map(({ number }) => number), text);
  }
  // One between single marks is code, and so is one that is never closed, and the text blocks of Java.
  assert.deepEqual(code("'a'\n\"b\"\n\"\"\"c\nd"), [1, 2, 3, 4]);
  assert.deepEqual(code('"""\na\n"""', "java"), [2]);
});

test("the free text of a file is its comments and docstrings, and in HTML the comments of the scripts alone", () => {
  const free = (text, language) => freeTextIn(text, language).map(([from, to]) => text.slice(from, to));
  assert.deepEqual(free('"""Doc # a"""\n# b\nx = "# c"  # d \'e\'\ny = """f"""', "python"), ['"""Doc # a"""', "# b", "# d 'e'"]);
  assert.deepEqual(free("# a\necho \\# $# '# b' # c", "bash"), ["# a", "# c"]);
  assert.deepEqual(free("// a\nx(\"// b\"); /* c\nd */", "cpp"), ["// a", "/* c\nd */"]);
  assert.deepEqual(free("// a\n<!-- b --><script>\n// c\nx = 'http://d'; // e\n</script>// f", "html"), ["// c", "// e"]);
});

/** The string literals of a text. */
const strings = (text, language) => stringsIn(text, language).map(([from, to]) => text.slice(from, to));
test("the string literals of a text are found in each language, and a mark in a comment or a lifetime is none", () => {
  assert.deepEqual(strings("x = 'it' # don't\ny = f\"a\\\"{b}\" + '''two\nlines 'in' it''' + rb'c'", "python"), ["'it'", "f\"a\\\"{b}\"", "'''two\nlines 'in' it'''", "rb'c'"]);
  assert.deepEqual(strings("\"\"\"Doc # no comment\n\"quoted\".\n\"\"\"\nx = ''", "python"), ["\"\"\"Doc # no comment\n\"quoted\".\n\"\"\"", "''"]);
  assert.deepEqual(strings("f(`a ${x}\n'b'`, \"c\", 'd'); // isn't 'e'\n/* \"f\" */", "javascript"), ["`a ${x}\n'b'`", "\"c\"", "'d'"]);
  assert.deepEqual(strings("char c = '\"'; String s = \"a // b\"; char d = '\\'', e = '\\u0041';", "java"), ["'\"'", "\"a // b\"", "'\\''", "'\\u0041'"]);
  assert.deepEqual(strings("String s = \"\"\"\n  a \"b\"\n  \"\"\";", "java"), ["\"\"\"\n  a \"b\"\n  \"\"\""]);
  assert.deepEqual(strings("#include \"x.h\"\nint n = 1'000'000; char c = '\\n'; auto r = R\"-(a)\"b)-\"; L'x';", "cpp"), ["\"x.h\"", "'\\n'", "R\"-(a)\"b)-\"", "L'x'"]);
  assert.deepEqual(strings("fn f<'a, 'b>(x: &'a str) -> &'b str { g('a', '\\'', b'c', \"two\nlines\", r#\"a \"b\"\"#) }", "rust"), ["'a'", "'\\''", "b'c'", "\"two\nlines\"", "r#\"a \"b\"\"#"]);
  assert.deepEqual(strings("echo \"a $x\" 'b \\' \\' $# # don't 'c'\necho 'd'", "bash"), ["\"a $x\"", "'b \\'", "'d'"]);
  // Outside a script only the value of an attribute is one; inside, the text is JavaScript.
  assert.deepEqual(strings("<p id=\"a\">don't</p><!-- x=\"n\" --><script src='b'>f('c') // 'd'\n</script><i>it's</i>", "html"), ["\"a\"", "'b'", "'c'"]);
});

test("the keywords are those of the language", () => {
  const has = (language, ...words) => words.map((word) => LANGUAGES[language].keywords.has(word));
  assert.deepEqual(has("python", "def", "elif", "function", "None"), [true, true, false, true]);
  assert.deepEqual(has("rust", "fn", "mut", "def"), [true, true, false]);
  assert.deepEqual(has("bash", "fi", "esac", "class"), [true, true, false]);
  assert.deepEqual(has("html", "function", "def"), [true, false]);
});
