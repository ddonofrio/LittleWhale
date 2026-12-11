import assert from "node:assert/strict";
import { test } from "node:test";
import { cachePath, GITHUB_BASE_ENV, hostnameOf, INVALID_BRANCH_TEXT, INVALID_REFERENCE_TEXT, LOCAL_REPOSITORY_TEXT, parseReference, parseRemote, sameRepository, validateBranch } from "./repository.mjs";

const env = {};

test("GitHub shorthand, github: references, host/path, scp, and URLs are read as Kilo reads them", () => {
  assert.deepEqual(parseReference("Kilo-Org/kilocode", env), { host: "github.com", path: "Kilo-Org/kilocode", segments: ["Kilo-Org", "kilocode"], owner: "Kilo-Org", repo: "kilocode", remote: "https://github.com/Kilo-Org/kilocode.git", label: "Kilo-Org/kilocode", protocol: undefined });
  assert.equal(parseReference("github:a/b", env).remote, "https://github.com/a/b.git");
  assert.deepEqual([parseReference("gitlab.com/group/sub/proj", env).remote, parseReference("gitlab.com/group/sub/proj", env).label], ["https://gitlab.com/group/sub/proj.git", "gitlab.com/group/sub/proj"]);
  assert.deepEqual([parseReference("git@github.com:a/b.git", env).remote, parseReference("git@github.com:a/b.git", env).label], ["git@github.com:a/b.git", "a/b"]);
  const url = parseReference("http://127.0.0.1:8080/pods/orca.git", env);
  assert.deepEqual([url.host, url.segments, url.remote, url.label], ["127.0.0.1:8080", ["pods", "orca"], "http://127.0.0.1:8080/pods/orca.git", "127.0.0.1:8080/pods/orca"]);
  assert.equal(parseReference("https://github.com/a/b/", env).remote, "https://github.com/a/b.git");
  assert.equal(parseReference("git+https://example.org/x/y.git#main", env).remote, "https://example.org/x/y.git");
});

test("GitHub shorthand follows the base URL the environment names", () => {
  assert.equal(parseReference("a/b", { [GITHUB_BASE_ENV]: "http://127.0.0.1:9/git" }).remote, "http://127.0.0.1:9/git/a/b.git");
});

test("unsafe or empty references are no reference, and a file repository is refused", () => {
  for (const input of ["", "just-a-name", "-host.com/a/b", "host.com/../b", "a b/c"]) assert.equal(parseReference(input, env), undefined, input);
  assert.throws(() => parseRemote("nothing", env), { kind: "reference", message: INVALID_REFERENCE_TEXT });
  assert.throws(() => parseRemote("file:///tmp/repo.git", env), { kind: "local", message: LOCAL_REPOSITORY_TEXT });
});

test("a branch is letters, digits, / _ . -, not leading - nor holding ..", () => {
  assert.doesNotThrow(() => validateBranch("release/1.2_x-y"));
  for (const branch of ["-x", "a..b", "a b", "a;b"]) assert.throws(() => validateBranch(branch), { kind: "branch", message: INVALID_BRANCH_TEXT });
});

test("a reference's cache folder is keyed by host, segments, and branch", () => {
  const reference = parseReference("http://localhost:8080/pods/orca.git", env);
  assert.equal(cachePath("/env/.littlewhale/repos", reference), "/env/.littlewhale/repos/localhost/8080/pods/orca");
  assert.equal(cachePath("/c", reference, "feature/x"), "/c/localhost/8080/pods/orca@feature%2Fx");
  assert.equal(sameRepository(reference, parseReference("http://localhost:8080/pods/orca", env)), true);
  assert.equal(hostnameOf(reference), "localhost");
  assert.equal(hostnameOf(parseReference("a/b", env)), "github.com");
});
