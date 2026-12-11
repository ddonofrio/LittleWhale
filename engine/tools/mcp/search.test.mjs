import assert from "node:assert/strict";
import { test } from "node:test";
import { DESCRIPTION_HEAD, descriptionOf, limitOf, listingOf, loadedText, noMatchText, pick, rank, rawNameOf, SEARCH_LIMIT, stem, summaryOf, tooLargeText, wordsOf } from "./search.mjs";

const TOOLS = [
  { name: "mcp__notion__notion-create-pages", description: "Create one or more pages in Notion.", parameters: { properties: { title: { description: "The page title." } } } },
  { name: "mcp__notion__notion-update-page", description: "Update a page's properties or content.", parameters: { properties: {} } },
  { name: "mcp__notion__notion-search", description: "Search the workspace for pages and databases.", parameters: { properties: { query: { description: "Words to search for." } } } },
  { name: "mcp__mail__send_email", description: "Send an email message to one or more recipients.", parameters: { properties: { to: { description: "Addresses." } } } },
  { name: "mcp__gh__search", description: "Search code on GitHub.", parameters: { properties: {} } },
  { name: "mcp__web__search", description: "Search the web.", parameters: { properties: {} } },
];

const names = (order) => order.map((index) => TOOLS[index].name);

test("a summary is the description's first sentence, its whitespace collapsed, and cut with an ellipsis", () => {
  assert.equal(summaryOf("# Send   an email.\nMore text."), "Send an email.");
  assert.equal(summaryOf("No end mark here"), "No end mark here");
  assert.equal(summaryOf("x".repeat(100), 20), `${"x".repeat(17)}...`);
});

test("the listing groups tools by server, cuts at the character budget with a count of the rest, and gives only the count at none", () => {
  const groups = [{ title: "Notion", tools: [{ name: "a", summary: "First." }, { name: "b", summary: "Second." }] }, { title: "Mail", tools: [{ name: "c", summary: "" }] }];
  assert.equal(listingOf(groups, null), "Notion:\n- a: First.\n- b: Second.\nMail:\n- c");
  assert.equal(listingOf(groups, 12), "Notion:\n- a: First.\n- and 1 more\nMail:\n- and 1 more");
  assert.equal(listingOf(groups, 0), "3 tools, found by searching.");
});

test("the description's listing is halved until the declaration fits its budget", () => {
  const groups = [{ title: "S", tools: Array.from({ length: 40 }, (_, index) => ({ name: `tool_${index}`, summary: "Does a thing to something." })) }];
  const tokens = (text) => Math.ceil(text.length / 4);
  const fitted = descriptionOf(groups, 150, tokens);
  assert.ok(fitted.startsWith(DESCRIPTION_HEAD));
  assert.ok(tokens(fitted) <= 150);
  assert.match(fitted, /- and \d+ more$/);
  assert.equal(descriptionOf(groups, null, tokens), DESCRIPTION_HEAD + listingOf(groups, null));
});

test("words are split at punctuation and case, lower-cased, and stemmed", () => {
  assert.deepEqual(wordsOf("notion-createPages"), ["notion", "creat", "pag"]);
  assert.equal(stem("creating"), stem("create"));
  assert.equal(stem("pages"), stem("page"));
  assert.equal(rawNameOf("mcp__gh__search"), "search");
});

test("a query of exact names gives those tools only, and a raw name two servers share gives both", () => {
  assert.deepEqual(rank(TOOLS, "mcp__mail__send_email"), { order: [3], exact: 1 });
  assert.deepEqual(rank(TOOLS, "search"), { order: [4, 5], exact: 2 });
});

test("a query in the user's words ranks the tool whose name and description fit first, with verb synonyms", () => {
  assert.equal(names(rank(TOOLS, "add a page").order)[0], "mcp__notion__notion-create-pages");
  assert.equal(names(rank(TOOLS, "edit the page properties").order)[0], "mcp__notion__notion-update-page");
  assert.equal(names(rank(TOOLS, "mail someone a message").order)[0], "mcp__mail__send_email");
  assert.deepEqual(rank(TOOLS, "   "), { order: [], exact: 0 });
});

test("a search loads at most its limit, at least every exact name, within half a known window", () => {
  assert.equal(limitOf(undefined), SEARCH_LIMIT);
  assert.equal(limitOf(50), 10);
  assert.equal(limitOf(0), 1);
  const tokensOf = () => 100;
  assert.equal(pick({ tools: TOOLS, query: "page", limit: 1, window: null, tokensOf }).found.length, 1);
  const tight = pick({ tools: TOOLS, query: "page", limit: 3, window: 300, tokensOf });
  assert.equal(tight.found.length, 1);
  assert.equal(tight.tooLarge.length, 2);
  assert.deepEqual(pick({ tools: TOOLS, query: "page", window: 100, tokensOf }).found, []);
});

test("the texts the model reads", () => {
  assert.equal(loadedText([TOOLS[3]]), "Loaded 1 MCP tool. They are in your tool list now: call the one that fits directly, with the parameters in its schema:\n- mcp__mail__send_email: Send an email message to one or more recipients.");
  assert.match(loadedText(TOOLS.slice(0, 2)), /^Loaded 2 MCP tools\./);
  assert.equal(noMatchText(" zeppelin "), "No MCP tool matched 'zeppelin'. Try other keywords, or one of the tool names listed in the mcp_tool_search description.");
  assert.equal(tooLargeText(["a", "b"]), "the matching MCP tools (a, b) are too large for this model's context window.");
});
