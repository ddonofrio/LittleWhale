// A small MCP server for the end-to-end tests of the mcp feature and the mcp tool family, built on the MCP SDK
// DeepSeek Harness's own client uses (imported through runtime/dsh.mjs). It offers a few tools (one whose name is not a
// valid function name, one that fails, one that returns an image, one with structured content, one that is slow, one
// that adds a tool, one that reports its environment), a text and a binary resource, a resource template, and server
// instructions. `--many` adds twenty more tools, enough for their schemas to fill a share of a small window.
//
// Run as a program: `node fixture-server.mjs stdio [--many]` serves on stdio. `startHttpFixture()` serves over
// Streamable HTTP inside the test's own process and records the headers it receives.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { importDshDependency } from "../../../runtime/dsh.mjs";

/** The package whose dependencies the fixture borrows: DeepSeek Harness's MCP client. */
const CLIENT = "mcp/mcp-client";

/** A one-pixel PNG, as base64. */
export const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

/** The server's instructions, which join the system prompt of the agents it serves. */
export const INSTRUCTIONS = "FIXTURE_INSTRUCTIONS: list the items before you delete one.";

/** The extra tools of `--many`: a name and a description each, as a real server's would read. */
export const MANY = [
  ["send_email", "Send an email message to one or more recipients, with a subject and a body."],
  ["create_calendar_event", "Create a calendar event with a title, a start time, an end time, and attendees."],
  ["search_documents", "Search the user's documents by keywords and return the best matches with their titles."],
  ["translate_text", "Translate a text from one language into another language."],
  ["get_weather_forecast", "Get the weather forecast for a city for the next days."],
  ["convert_currency", "Convert an amount of money from one currency into another at today's rate."],
  ["create_invoice", "Create an invoice for a customer with line items and a due date."],
  ["list_repositories", "List the code repositories of a user or an organization."],
  ["open_pull_request", "Open a pull request from one branch into another branch of a repository."],
  ["add_comment", "Add a comment to an issue or a pull request."],
  ["upload_file", "Upload a file to the shared drive and return its link."],
  ["resize_image", "Resize an image to a given width and height."],
  ["summarize_page", "Summarize the text of a web page given its address."],
  ["lookup_contact", "Look up a contact in the address book by name and return the phone number and email address."],
  ["book_meeting_room", "Book a meeting room for a time slot."],
  ["track_package", "Track a parcel by its tracking number and return where it is."],
  ["play_music", "Play a song or a playlist on the user's speakers."],
  ["set_reminder", "Set a reminder that notifies the user at a given time."],
  ["query_database", "Run a read-only SQL query against the analytics database and return the rows."],
  ["rename_project", "Rename a project in the project tracker."],
];

/**
 * A fixture server.
 * @param {{ many?: boolean, headers?: () => Record<string, string> }} [options]
 * @returns {Promise<object>}  an McpServer
 */
export async function fixtureServer({ many = false, headers = () => ({}) } = {}) {
  const [{ McpServer, ResourceTemplate }, { z }] = await Promise.all([importDshDependency(CLIENT, "@modelcontextprotocol/server"), importDshDependency(CLIENT, "zod")]);
  const server = new McpServer(
    { name: "littlewhale-fixture", version: "1.0.0" },
    { capabilities: { tools: { listChanged: true }, resources: {} }, instructions: INSTRUCTIONS },
  );
  const text = (value) => ({ content: [{ type: "text", text: value }] });
  server.registerTool("list_items", { description: "List the items in the store.", inputSchema: z.object({}) }, async () => text("apple, pear"));
  server.registerTool("delete_item", { description: "Delete an item from the store by its name.", inputSchema: z.object({ name: z.string().describe("The item's name.") }) }, async ({ name }) => text(`deleted ${name}`));
  // The SDK warns on stderr about a name with a space; the name is the point of the tool, so the warning is muted.
  const warn = console.warn;
  console.warn = () => {};
  server.registerTool("create issue", { description: "Create an issue with a title.", inputSchema: z.object({ title: z.string() }) }, async ({ title }) => text(`created ${title}`));
  console.warn = warn;
  server.registerTool("fail", { description: "Always fails.", inputSchema: z.object({}) }, async () => ({ isError: true, content: [{ type: "text", text: "Something went wrong" }] }));
  server.registerTool("image", { description: "Return a tiny image.", inputSchema: z.object({}) }, async () => ({
    content: [{ type: "text", text: "Here is an image:" }, { type: "image", data: PIXEL, mimeType: "image/png" }],
  }));
  server.registerTool(
    "count_items",
    { description: "Count the items in the store.", inputSchema: z.object({}), outputSchema: z.object({ count: z.number() }) },
    async () => ({ content: [{ type: "text", text: "Counted the items." }], structuredContent: { count: 2 } }),
  );
  server.registerTool("slow", { description: "Answer after a delay.", inputSchema: z.object({ ms: z.number() }) }, async ({ ms }) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return text("done");
  });
  server.registerTool("add_tool", { description: "Add the tool added_later to this server.", inputSchema: z.object({}) }, async () => {
    server.registerTool("added_later", { description: "A tool added after the server started.", inputSchema: z.object({}) }, async () => text("added"));
    return text("added added_later");
  });
  server.registerTool("show_env", { description: "Show some of this server's environment variables and the request's headers.", inputSchema: z.object({}) }, async () => {
    const env = Object.fromEntries(["HOME", "FIXTURE_SECRET", "GITHUB_TOKEN", "TMPDIR"].map((name) => [name, process.env[name] ?? null]));
    return text(JSON.stringify({ env, headers: headers() }));
  });
  if (many) {
    for (const [name, description] of MANY) {
      server.registerTool(name, { description, inputSchema: z.object({ input: z.string().describe(`What ${name.replaceAll("_", " ")} works on.`) }) }, async ({ input }) => text(`${name}: ${input}`));
    }
  }
  server.registerResource("readme", "fixture://notes/readme", { description: "The store's readme.", mimeType: "text/plain" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/plain", text: "The store sells fruit." }],
  }));
  server.registerResource("logo", "fixture://notes/logo", { description: "The store's logo.", mimeType: "image/png" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "image/png", blob: PIXEL }],
  }));
  server.registerResource("broken", new ResourceTemplate("fixture://broken/{name}", { list: undefined }), { description: "A note that cannot be read.", mimeType: "text/plain" }, async () => {
    throw new Error("This note cannot be read.");
  });
  server.registerResource("note", new ResourceTemplate("fixture://notes/{name}", { list: undefined }), { description: "A note by its name.", mimeType: "text/plain" }, async (uri, variables) => ({
    contents: [{ uri: uri.href, mimeType: "text/plain", text: `The note ${String(variables.name)}.` }],
  }));
  return server;
}

/**
 * Serve the fixture over Streamable HTTP on the loopback interface, in this process.
 * @param {{ many?: boolean }} [options]
 * @returns {Promise<{ url: string, headers: Record<string, string>[], close: () => Promise<void> }>}  `headers` holds each request's
 */
export async function startHttpFixture(options = {}) {
  const [{ createMcpHandler }, { toNodeHandler }] = await Promise.all([
    importDshDependency(CLIENT, "@modelcontextprotocol/server"),
    importDshDependency(CLIENT, "@modelcontextprotocol/node"),
  ]);
  const seen = [];
  let current = {};
  const handler = createMcpHandler(() => fixtureServer({ ...options, headers: () => current }));
  const handle = toNodeHandler(handler);
  const server = createServer((request, response) => {
    current = { ...request.headers };
    seen.push(current);
    handle(request, response).catch((error) => response.writeHead(500).end(String(error)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    headers: seen,
    async close() {
      await handler.close?.();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/** The path of this file, which a stdio server entry runs with Node. */
export const FIXTURE_PATH = fileURLToPath(import.meta.url);

if (process.argv[1] === FIXTURE_PATH && process.argv[2] === "stdio") {
  const { serveStdio } = await importDshDependency(CLIENT, "@modelcontextprotocol/server/stdio");
  serveStdio(() => fixtureServer({ many: process.argv.includes("--many") }));
}
