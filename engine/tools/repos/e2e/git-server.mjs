// A git server for the repos family's end-to-end tests: bare repositories under a temporary folder, served over
// git's smart HTTP protocol on the loopback interface by `git http-backend` run as a CGI program, so a clone of
// `http://127.0.0.1:<port>/<owner>/<repo>.git` works as one from a forge would, shallow clones included. It is
// closed, and its folder removed, when the test ends.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Git, with no user or global configuration. */
function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=Whale", "-c", "user.email=whale@example.org", "-c", "init.defaultBranch=main", ...args], {
    cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
}

/**
 * Start a server holding the repositories given.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, Record<string, string>>} repositories  `{ "owner/repo": { "<path>": "<text>" } }`, each committed on main
 * @returns {Promise<{ url: string, port: number, commit: (name: string, files: Record<string, string>) => string, head: (name: string) => string }>}
 */
export async function startGitServer(t, repositories) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-git-server-")));
  const work = join(root, "work");
  const served = join(root, "served");
  const commit = (name, files) => {
    const tree = join(work, name);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(tree, path)), { recursive: true });
      writeFileSync(join(tree, path), text);
    }
    git(tree, "add", ".");
    git(tree, "commit", "-q", "-m", `commit ${Object.keys(files).join(", ")}`);
    git(tree, "push", "-q", join(served, `${name}.git`), "main");
    return git(tree, "rev-parse", "HEAD").trim();
  };
  for (const [name, files] of Object.entries(repositories)) {
    mkdirSync(join(work, name), { recursive: true });
    git(join(work, name), "init", "-q");
    mkdirSync(join(served, `${name}.git`), { recursive: true });
    git(join(served, `${name}.git`), "init", "-q", "--bare");
    git(join(served, `${name}.git`), "symbolic-ref", "HEAD", "refs/heads/main");
    commit(name, files);
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    const child = spawn("git", ["http-backend"], {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: served,
        GIT_HTTP_EXPORT_ALL: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        REQUEST_METHOD: request.method,
        PATH_INFO: decodeURIComponent(url.pathname),
        QUERY_STRING: url.search.slice(1),
        CONTENT_TYPE: request.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "",
        GIT_PROTOCOL: request.headers["git-protocol"] ?? "",
        REMOTE_ADDR: "127.0.0.1",
      },
    });
    request.pipe(child.stdin);
    let head = Buffer.alloc(0);
    let headersDone = false;
    child.stdout.on("data", (chunk) => {
      if (headersDone) return response.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      headersDone = true;
      let status = 200;
      for (const line of head.subarray(0, end).toString("latin1").split("\r\n")) {
        const at = line.indexOf(":");
        const key = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (key.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else response.setHeader(key, value);
      }
      response.writeHead(status);
      response.write(head.subarray(end + 4));
    });
    child.stdout.on("end", () => response.end());
    child.on("error", () => response.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  return { url: `http://127.0.0.1:${port}`, port, commit, head: (name) => git(join(work, name), "rev-parse", "HEAD").trim() };
}
