// The model of a dry run: a server in LWIE's place that plays Mini Coder's team with fixed answers, in the reply shapes
// of LWIE for a Qwen3.5 model. The thought stands in the content with its end mark and no opening one, and a call
// comes whole in one delta.

import { streamPayloads, token, sse, startFakeUpstream, wholeReply } from "../recorder/fake-upstream.mjs";

const PAGE = '<!doctype html><title>Pong</title><canvas id="court" width="640" height="400"></canvas><script>/* a dry run draws nothing */</script>\n';
const launch = (agent, description, prompt) => ({ call: { name: "subagent", args: { agent, description, prompt } } });

/** The text of a message, whatever its form. */
const textOf = ({ content }) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? `[${part.type}]`).join(""));

/**
 * What the team does at a request, told by the tools it offers and the results it carries: `{thought, text?, call?}`.
 * The builder runs a command and the checker looks at the page, and each answers with what its tools said, so that a
 * dry run shows whether the sandbox and the browser of this computer work.
 */
export function dryTurn({ messages = [], tools = [] }) {
  const names = tools.map((tool) => tool.function?.name);
  const results = messages.filter(({ role }) => role === "tool").map((message) => textOf(message).replace(/\s+/g, " ").trim());
  const step = (thought, ...turns) => ({ thought, ...(turns[results.length] ?? turns.at(-1)) });
  if (names.includes("write")) {
    return step(
      "The brief asks for one file.",
      { call: { name: "write", args: { file_path: "pong.html", content: PAGE } } },
      { call: { name: "bash", args: { description: "Look at the file", command: "wc -c pong.html" } } },
      { text: `Changed: pong.html, new. Checked: bash said: ${results.at(-1)?.slice(0, 300)}` },
    );
  }
  if (names.includes("browser_navigate")) {
    return step(
      "The page has to open.",
      { call: { name: "browser_navigate", args: { url: "pong.html" } } },
      { call: { name: "browser_screenshot", args: {} } },
      { text: `PASS: the browser said: ${results[0]?.slice(0, 300)} The picture: ${results[1]?.slice(0, 300)}` },
    );
  }
  if (names.includes("present")) {
    return step(
      "The user wants a game.",
      launch("mini-builder", "write the game", "Goal: Pong in pong.html. Files: pong.html. Must: one file."),
      launch("mini-checker", "try the game", "Open: pong.html. Must: it opens. Picture: none."),
      { call: { name: "present", args: { files: [{ path: "pong.html", description: "The game" }] } } },
      { text: `Pong is in pong.html. ${results.slice(0, 2).join(" ")}` },
    );
  }
  if (names.includes("let_through")) return step("Nothing is left.", { call: { name: "let_through", args: {} } });
  return step("A short question.", { text: "Hello." });
}

const pieces = (text) => text.match(/.{1,4}/gsu) ?? [];
/** The tokens of a turn, with IDs that follow from their text. */
function tokensOf({ thought, text = "", call }) {
  const list = [];
  const add = (words, phase) => words.forEach((word) => list.push(token([...word].reduce((id, letter) => (id * 31 + letter.codePointAt(0)) % 150_000, 7), word, phase)));
  add([...pieces(thought), "</think>"], "thinking");
  add(["\n\n", ...pieces(text)], "text");
  if (call) add(pieces(`<tool_call>\n<function=${call.name}>${JSON.stringify(call.args)}</function>\n</tool_call>`), "tool_call");
  add([""], "end");
  return list;
}

/** What `streamPayloads` needs to write a turn as LWIE would. */
export function dryReply(body, number = 0) {
  const turn = dryTurn(body);
  return {
    tokens: tokensOf(turn), marked: false, promptTokens: Math.ceil(JSON.stringify([body.messages, body.tools]).length / 4),
    call: turn.call && { id: `call_dry_${number}`, type: "function", function: { name: turn.call.name, arguments: JSON.stringify(turn.call.args) } },
  };
}

/** Starts the server. It lists the model of the experiment, since LittleWhale decides some fields by a model's ID. */
export async function startDryModel({ context }) {
  let number = 0;
  const server = await startFakeUpstream(({ json }, response) => {
    const reply = dryReply(json, (number += 1));
    if (json.stream) response.writeHead(200, { "content-type": "text/event-stream" }).end(sse(streamPayloads(json, reply)));
    else response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(wholeReply(json, reply)));
  });
  server.models = { object: "list", data: [{ id: "omnicoder-9b", object: "model", created: 0, owned_by: "local", context_length: context, max_model_len: context }] };
  return server;
}
