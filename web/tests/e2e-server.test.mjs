// The end-to-end tests start the Web server from one place, tests/e2e/web-server.mjs, whose stand-in for the file
// manager keeps a test's clicks off the screen of whoever runs it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const FOLDER = fileURLToPath(new URL("./e2e/", import.meta.url));

test("every end-to-end test starts the server from web-server.mjs, so that none opens the computer's file manager", () => {
  const own = readdirSync(FOLDER).filter((name) => name.endsWith(".mjs") && name !== "web-server.mjs" && readFileSync(`${FOLDER}${name}`, "utf8").includes("../../server.mjs"));
  assert.deepEqual(own, [], "take startWebServer or SERVER from ./web-server.mjs");
});
