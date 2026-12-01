// Server for the LittleWhale Web interface: serves web/public at / and keeps
// the desktop layout (icon positions) on disk behind /api/desktop.
import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./public/", import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? "127.0.0.1";
const stateFile = join(process.env.LITTLEWHALE_HOME ?? join(homedir(), ".littlewhale"), "desktop.json");
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const ICON_ROUTE = /^\/api\/desktop\/icons\/([a-z0-9-]{1,64})$/;
const MAX_BODY = 1024;

let writing = Promise.resolve(); // serializes updates of the state file

createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (path.startsWith("/api/")) {
    try {
      await api(req, res, path);
    } catch (error) {
      console.error(error);
      json(res, 500, { error: "Could not read or write the desktop layout." });
    }
    return;
  }
  // Browsers that ask for /favicon.ico directly get the app icon too.
  if (path === "/favicon.ico") path = "/assets/little-whale-logo.png";
  const file = normalize(join(root, path.endsWith("/") ? `${path}index.html` : path));
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": types[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
  }
}).listen(port, host, () => {
  console.log(`LittleWhale Web: http://${host}:${port}`);
});

/**
 * GET /api/desktop returns the layout; PUT /api/desktop/icons/<id> stores one icon's {x, y};
 * DELETE /api/desktop/icons forgets every icon position, so icons go back to their starting places.
 */
async function api(req, res, path) {
  if (path === "/api/desktop" && req.method === "GET") {
    json(res, 200, await readDesktop());
    return;
  }
  if (path === "/api/desktop/icons" && req.method === "DELETE") {
    writing = writing.catch(() => {}).then(async () => {
      const desktop = await readDesktop();
      desktop.icons = {};
      await writeDesktop(desktop);
    });
    await writing;
    json(res, 200, { icons: {} });
    return;
  }
  const icon = ICON_ROUTE.exec(path);
  if (icon && req.method === "PUT") {
    const position = await readPosition(req);
    if (!position) {
      json(res, 400, { error: "Expected a JSON body like {\"x\": 0, \"y\": 0}." });
      return;
    }
    writing = writing.catch(() => {}).then(async () => {
      const desktop = await readDesktop();
      desktop.icons[icon[1]] = position;
      await writeDesktop(desktop);
    });
    await writing;
    json(res, 200, position);
    return;
  }
  json(res, 404, { error: "Not found" });
}

async function readPosition(req) {
  if (!req.headers["content-type"]?.startsWith("application/json")) return null;
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) return null;
  }
  try {
    return toPosition(JSON.parse(body));
  } catch {
    return null;
  }
}

function toPosition(value) {
  if (!Number.isFinite(value?.x) || !Number.isFinite(value?.y)) return null;
  return { x: Math.round(value.x), y: Math.round(value.y) };
}

/** Read the stored layout, keeping only well-formed entries; a missing file is an empty layout. */
async function readDesktop() {
  let stored;
  try {
    stored = JSON.parse(await readFile(stateFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const icons = {};
  for (const [id, value] of Object.entries(stored?.icons ?? {})) {
    const position = toPosition(value);
    if (position && /^[a-z0-9-]{1,64}$/.test(id)) icons[id] = position;
  }
  return { icons };
}

async function writeDesktop(desktop) {
  await mkdir(dirname(stateFile), { recursive: true });
  const temporary = `${stateFile}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(desktop, null, 2)}\n`);
  await rename(temporary, stateFile);
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}
