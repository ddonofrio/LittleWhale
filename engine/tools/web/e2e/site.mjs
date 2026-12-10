// A small website on the loopback interface for the web family's end-to-end tests: a page, a page past the
// fetcher's cap, and a 404. Closed when the test ends.
import { createServer } from "node:http";

/** The page every test fetches. */
export const PAGE = "<html><head><title>Whales</title></head><body><h1>Whales</h1><p>Blue whales eat krill.</p></body></html>";

/** Characters of the long page: more than `tool-web`'s `fetchMaxOutputChars` (200,000). */
export const LONG_PAGE_CHARS = 300_000;

/**
 * Start the site.
 * @param {import("node:test").TestContext} t
 * @returns {Promise<string>}  its base URL, without a trailing slash
 */
export async function startSite(t) {
  const server = createServer((request, response) => {
    if (request.url === "/whales") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(PAGE);
    } else if (request.url === "/long") {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end("x".repeat(LONG_PAGE_CHARS));
    } else {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not here.");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

/**
 * A loopback port nothing listens on.
 * @returns {Promise<number>}
 */
export async function closedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
