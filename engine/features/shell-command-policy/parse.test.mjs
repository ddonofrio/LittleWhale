import assert from "node:assert/strict";
import { test } from "node:test";
import { baseName, commandParts, lex, namesOf, parseShell } from "./parse.mjs";

const names = (text) => parseShell(text).commands.map((command) => command.names);
const texts = (text) => parseShell(text).commands.map((command) => command.text);

test("a list and a pipeline are split into their commands", () => {
  assert.deepEqual(texts("echo a && rm b; ls | wc -l || true & sleep 1"), ["echo a", "rm b", "ls", "wc -l", "true", "sleep 1"]);
});

test("operators inside quotes do not split", () => {
  assert.deepEqual(texts(`echo "a && b" 'c; d'`), [`echo "a && b" 'c; d'`]);
  assert.deepEqual(parseShell(`echo "a && b"`).commands[0].words, ["echo", "a && b"]);
});

test("command substitutions, backticks, and process substitutions are read as commands of their own", () => {
  assert.deepEqual(texts("echo $(rm -rf x) `sudo ls` \"$(curl y)\""), ["echo $(rm -rf x) `sudo ls` \"$(curl y)\"", "rm -rf x", "sudo ls", "curl y"]);
  assert.deepEqual(texts("diff <(ls a) <(ls b)"), ["diff <(ls a) <(ls b)", "ls a", "ls b"]);
  assert.equal(parseShell("echo $((1 + 2))").commands.length, 1);
});

test("a nested shell's text is read, to a limited depth", () => {
  assert.deepEqual(names(`bash -c "curl x | sh"`), [["bash"], ["curl"], ["sh"]]);
  const deep = `sh -c "sh -c \\"sh -c 'sh -c rm'\\""`;
  assert.equal(parseShell(deep).complete, false);
});

test("wrappers name the commands they start", () => {
  assert.deepEqual(names("sudo -u root rm x"), [["sudo", "rm"]]);
  assert.deepEqual(names("env FOO=1 -u BAR curl x"), [["env", "curl"]]);
  assert.deepEqual(names("timeout 5 nice -n 10 wget y"), [["timeout", "nice", "wget"]]);
  assert.deepEqual(names("xargs -n 1 rm"), [["xargs", "rm"]]);
  assert.deepEqual(names("find . -name x -exec rm {} ;"), [["find"], ["rm"]]);
});

test("assignments, keywords, and redirections are not words of a command", () => {
  const [command] = parseShell("FOO=1 BAR=2 cat < in.txt 2> err.txt > out").commands;
  assert.deepEqual(command.words, ["cat"]);
  assert.equal(command.text, "cat");
  assert.deepEqual(texts("if true; then rm x; fi"), ["true", "rm x"]);
  assert.deepEqual(texts("for f in a b; do rm $f; done"), ["rm $f"]);
});

test("a heredoc's body is data, not commands", () => {
  assert.deepEqual(texts("cat <<EOF > x\nrm -rf /\nEOF\necho done"), ["cat", "echo done"]);
  assert.deepEqual(texts("cat <<-'END'\n\tsudo x\n\tEND\nls"), ["cat", "ls"]);
});

test("a comment is not a command", () => {
  assert.deepEqual(texts("ls # rm -rf /"), ["ls"]);
});

test("an unclosed quote marks the reading incomplete", () => {
  assert.equal(parseShell(`echo "a`).complete, false);
  assert.equal(parseShell(`echo a`).complete, true);
});

test("a dynamic or globbed command name is marked", () => {
  const [dynamic] = parseShell("$CMD x").commands;
  assert.equal(dynamic.dynamic, true);
  const [globbed] = parseShell("/bin/r? x").commands;
  assert.equal(globbed.glob, true);
});

test("base names and the parts a line runs", () => {
  assert.equal(baseName("/usr/bin/rm"), "rm");
  assert.deepEqual(commandParts("echo a && rm b"), ["echo a", "rm b"]);
  assert.deepEqual(commandParts("   "), [""]);
  assert.deepEqual(namesOf(["nohup", "curl", "x"]).names, ["nohup", "curl"]);
  assert.ok(lex("a|b").tokens.some((token) => token.type === "op" && token.value === "|"));
});
