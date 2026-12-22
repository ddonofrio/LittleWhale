# Gateway

## What it does

The gateway is one HTTP server on the loopback interface (`127.0.0.1`, a free port) that stands between each node's runtime and its model providers. The runtime is told that each provider lives at the gateway; the gateway forwards every request to the real provider with the real key, so provider keys never enter the child process. On the way, **transforms** that features contribute may edit the request before it leaves and the answer before the runtime reads it: sampling fields the runtime's adapter does not pass, `tool_choice`, a stream repaired before the adapter parses it. The gateway also keeps two time-outs and reports a summary of every exchange.

It does not choose providers or models, retry failed requests, or know any feature by name: those come from [compile](../compile/) and the features' transforms.

## How to use it

```js
import { startGateway } from "./engine/gateway/index.mjs";

const gateway = await startGateway({ log: (level, message, detail) => console.error(level, message) });
const access = gateway.register({
  node: "n1",
  routes: [{ id: "openrouter", api: "openai", baseURL: "https://openrouter.ai/api/v1", apiKey: "sk-…", headers: {} }],
  transforms: [],
  firstByteTimeoutMs: null,   // longest wait for the first byte of an answer; null: no limit
  idleTimeoutMs: null,        // longest silence inside an answer once it started; null: no limit
});

access.baseURL("openrouter"); // "http://127.0.0.1:<port>/<token>/openrouter": the runtime's base URL for that provider
const off = access.on("request", (summary) => {});
await access.close();         // ends the node's exchanges in flight; its URLs answer 401 from then on
await gateway.close();        // ends every exchange in flight and stops listening
```

| Member | Meaning |
|---|---|
| `startGateway({ log })` | Starts the server. `log(level, message, detail)` gets diagnostics, such as a transform that threw |
| `gateway.url` | `http://127.0.0.1:<port>` |
| `gateway.register(registration)` | Opens a node; throws a sentence naming the problem for a bad node id, a repeated node, a repeated route, an unknown `api`, a base URL that is not http or https, or a time-out that is not null or a positive number |
| `access.token` | A random secret (192 bits, base64url), the first segment of every URL of the node |
| `access.baseURL(routeId)` | The gateway URL of one route; throws for a route the node does not have |
| `access.setTimeouts({ firstByteTimeoutMs, idleTimeoutMs })` | Replaces the node's two time-outs (null: no limit), checked as `register` checks them; an exchange already under way keeps its own. The host sets those compile returned |
| `access.setTransforms(list)` | Replaces the node's transforms; an exchange already under way keeps the ones it started with. The host registers a node, compiles it with the URLs it got, then sets the transforms compile returned |
| `access.on("request", listener)` | Called with a summary after each exchange ends; returns a function that stops listening |
| `access.close()` | Forgets the node and ends its exchanges in flight; resolves when they have ended |
| `gateway.close()` | Ends every exchange, forgets every node, stops listening; safe to call twice |

A route's `api` is the provider's wire format, which decides where its key goes:

| `api` | Key header |
|---|---|
| `openai`, `other` | `Authorization: Bearer <key>` |
| `anthropic` | `x-api-key` |
| `google` | `x-goog-api-key` |
| `azure` | `api-key` |

A route without `apiKey` sends none.

### Labels

The runtime ([`runtime/headers.mjs`](../runtime/headers.mjs)) labels each request; the gateway reads the labels into the transform context and the summary, and never forwards them:

| Header | Context field |
|---|---|
| `x-littlewhale-session` | `session`, a non-empty text |
| `x-littlewhale-turn`, `x-littlewhale-step` | `turn`, `step`, whole numbers |
| `x-littlewhale-purpose` | `purpose`, a non-empty text |
| `x-littlewhale-request` | `fields`, a base64url-encoded JSON object of fields features set for this one request |

A label that cannot be read is left out, and the summary's `malformedLabels` names its header.

### Transforms

```js
{
  id: "sampling",
  applies(context) { return true; },          // optional; default: always
  request(body, context) { return body; },    // optional; may be async; the parsed JSON body
  response(body, context) { return body; },   // optional; may be async; a 2xx answer that is one JSON document
  stream(context) {                           // optional; once per parsed streamed answer
    return {
      chunk(payload) { return payload; },     // each parsed `data:` object: return it, another, an array, or null to hold it back
      end() { return []; },                   // the provider is done: payloads to send before [DONE]
    };
  },
}
```

`context` is `{ node, route, api, path, method, model, session, turn, step, purpose, fields, signal, note }`. It also has `keys`, the node's provider keys, which is not enumerable, so a copy or a log of the context leaves them out: a transform reads it to keep a key out of what a model reads (the secret-redaction feature). `note(text)` adds a sentence for the user to the summary's `notes`, once per text; the host sends each new one to the client as a `notice`. It is the same object for a request and its answer, so a transform may keep notes on it under its own id. `signal` aborts when the exchange ends early.

- Transforms run in the order given: for the request, for the JSON answer, and for each chunk. A chunk one transform returns goes through the transforms after it; what a transform's `end` returns goes through the transforms after it before their own `end`.
- `request`, `response`, and `chunk` may change what they are given in place and return nothing: `undefined` means "the value I was given". `null` from `chunk` holds the chunk back.
- Each call gets a copy. A transform that throws is logged, listed in the summary's `transformErrors` with the phase (`applies`, `request`, `response`, `stream`, `chunk`, or `end`), and left out for the rest of the exchange; the value it was given goes on unchanged.
- Stream transforms see only answers the gateway parses: route `api: "openai"`, a path ending in `/chat/completions`, a 2xx `text/event-stream` answer. Response transforms see only 2xx JSON answers. Everything else passes untouched; of an OpenAI Responses stream (a path ending in `/responses` on a route of `api` `openai`, `other`, or `azure`) the gateway reads only the usage, from the event that carries the finished response.

A worked example: a transform that moves a thought a small model left in its text, `<think>…</think>`, to the reasoning field of a streamed answer. It holds the text back while a thought is open and sends what it held when the thought closes or the stream ends.

```js
const OPEN = "<think>";
const CLOSE = "</think>";

export const thinkTags = {
  id: "think-tags",
  applies: (context) => context.purpose !== "title",
  stream(context) {
    let open = false;
    let held = "";
    const piece = (base, delta) => ({ ...base, choices: [{ ...base.choices[0], delta }] });
    return {
      chunk(payload) {
        const delta = payload.choices?.[0]?.delta;
        if (typeof delta?.content !== "string") return payload;
        held += delta.content;
        const out = [];
        for (;;) {
          const mark = held.indexOf(open ? CLOSE : OPEN);
          if (mark < 0) break;
          const before = held.slice(0, mark);
          if (before) out.push(piece(payload, open ? { reasoning_content: before } : { content: before }));
          held = held.slice(mark + (open ? CLOSE : OPEN).length);
          open = !open;
        }
        // Keep back only what may be the start of a tag cut between two chunks.
        const keep = held.lastIndexOf("<");
        const safe = keep < 0 ? held : held.slice(0, keep);
        if (safe) out.push(piece(payload, open ? { reasoning_content: safe } : { content: safe }));
        held = held.slice(safe.length);
        context["think-tags"] = { open };
        return out;
      },
      end() {
        if (!held) return [];
        return [{ object: "chat.completion.chunk", choices: [{ index: 0, delta: open ? { reasoning_content: held } : { content: held }, finish_reason: null }] }];
      },
    };
  },
};
```

### Request fields

Features set fields of an agent's next model request with `littlewhale.request(agent, fields)` ([runtime](../runtime/README.md)); they reach transforms as `context.fields`. The transform [`request-fields.mjs`](request-fields.mjs), which compile mounts first for every node, applies the well-known ones to an OpenAI Chat Completions request (a route of `api` `openai` or `other` posting to `chat/completions`):

| Field | Value | On the wire |
|---|---|---|
| `toolChoice` | `"auto"`, `"none"`, `"required"`, or `{ name }` | `tool_choice`; dropped when the request offers no tools, or not the one named |
| `dropTools` | `true` | removes `tools`, `tool_choice`, `parallel_tool_calls` |
| `responseFormat` | `{ type: "text" \| "json_object" }` or `{ type: "json_schema", json_schema }` | `response_format` |
| `sampling` | `{ temperature, topP, topK, minP, presencePenalty, frequencyPenalty, repetitionPenalty }`, numbers; `null` removes one | `temperature`, `top_p`, `top_k`, `min_p`, `presence_penalty`, `frequency_penalty`, `repetition_penalty` |
| `templateArguments` | an object; `null` removes a key | merged into `chat_template_kwargs`, such as `enable_thinking` |
| `stop` | a string or a list of strings | `stop` |
| `prefill` | a string | a last assistant message holding it, with `continue_final_message: true` and `add_generation_prompt: false` |
| `maxTokens` | a whole number, 1 or more, or `null` for no limit | the reply's limit, in `max_completion_tokens` when the request uses that name, else `max_tokens`; it replaces the limit the runtime's adapter wrote, and `null` removes it. On a format the gateway does not rewrite, `null` leaves the adapter's limit, with no note |

On an OpenAI Responses request (a route of `api` `openai`, `other`, or `azure` posting to `responses`; OpenAI's own API is called there, [compile](../compile/README.md)) the same fields mean the same thing in that format's own fields:

| Field | On the wire |
|---|---|
| `toolChoice` | `tool_choice`: a word, or `{ type: "function", name }`; dropped as above |
| `dropTools` | removes `tools`, `tool_choice`, `parallel_tool_calls` |
| `responseFormat` | `text.format`: `{ type }`, or `{ type: "json_schema", name, schema, description?, strict? }` from the `json_schema` object, beside any other key of `text` |
| `sampling` | `temperature` and `top_p`; `topK`, `minP`, `presencePenalty`, `frequencyPenalty`, and `repetitionPenalty` are dropped, as the format has no field for them |
| `maxTokens` | `max_output_tokens`, removed by `null` |
| `templateArguments`, `stop`, `prefill` | dropped: the format has no chat-template arguments, no stop sequences, and no way to continue an assistant message |

Fields set for one request merge in the order set: a key set again replaces the earlier value and objects merge one level deep, so `sampling` and `templateArguments` from two features combine. A field the route's format cannot carry (any route that is neither Chat Completions nor Responses, and the fields above on Responses), and a value the transform cannot use, is left out, and a note says which and why: `The request field "toolChoice" was not sent: the request offers no tools.` Other fields are left to the transforms that read them.

### Probe

`GET /<token>/<route id>/.littlewhale/probe` is answered by the gateway itself, never forwarded: `{ reachable, reason }`, after a TCP connection to the route's host and port that gives up after 5 s ([`probe.mjs`](probe.mjs)). The offline-wait feature asks it whether a provider's host is up.

### Summary

```js
{
  node, route, path, model, session, turn, step, purpose,
  fields,           // the fields features set for this request (`x-littlewhale-request`); {} when none
  status,           // what the runtime got; 0 when it left before any
  ms, stream,       // how long the exchange took; whether the answer was an event stream
  aborted,          // the runtime dropped the connection before the answer ended
  timeout,          // "first-byte", "idle", or null
  closed,           // ended because its node or the gateway closed
  usage,            // the provider's `usage` (or `usageMetadata`): from the last chunk carrying one (`response.usage` of a Responses stream's last event), or the JSON answer; null otherwise
  malformedLabels,  // label headers that could not be read
  transformErrors,  // [{ transform, phase, message }]
  notes,            // sentences transforms noted for the user, each once
}
```

An unknown token gets no summary: no node owns it.

## How it works

| File | Job |
|---|---|
| [`index.mjs`](index.mjs) | The server, the open nodes by token, registration, closing |
| [`exchange.mjs`](exchange.mjs) | One exchange: read the body, run transforms, send, keep the time-outs, bring the answer back |
| [`forwarding.mjs`](forwarding.mjs) | Rules: path parsing, the provider's URL, which headers go each way, which answers are parsed |
| [`transforms.mjs`](transforms.mjs) | Runs a node's transforms over one exchange |
| [`labels.mjs`](labels.mjs) | Reads the `x-littlewhale-*` labels |
| [`sse.mjs`](sse.mjs) | Server-sent events reader and writer, shared with other modules |
| [`request-fields.mjs`](request-fields.mjs) | The well-known request fields, applied to a Chat Completions or a Responses request |
| [`probe.mjs`](probe.mjs) | Whether a provider's host accepts a connection |
| [`errors.mjs`](errors.mjs) | The gateway's own errors and their texts |
| [`types.mjs`](types.mjs) | Shared JSDoc types |
| [`e2e/`](e2e/) | End-to-end tests, through the real runtime and the scripted model, of the protocol and path a provider is called on: OpenAI's own API on its Responses route, and a model the runtime's catalog serves on another protocol called on its provider's own |

**Forwarding.** `/<token>/<route id>/<rest>?<query>` goes to `<baseURL>/<rest>?<query>`, with the same method and the query as it was sent; a query of the base URL's own (Azure's `api-version`) comes first. Headers go on except hop-by-hop ones (and those the `connection` header names), `expect`, `host`, `content-length`, the credentials `authorization`, `x-api-key`, `api-key`, `x-goog-api-key`, and every `x-littlewhale-*` header; then the route's `headers`, then its key. Requests are sent with Node's `http` and `https` modules through the gateway's own keep-alive agents.

**Bodies.** A JSON request body (`application/json` or `+json`) is read whole, its `model` read, and, when a request transform applies, written again with a new length; otherwise the bytes go as they came. Any other body is piped to the provider with its own length, never held in memory.

**Answers.** The status and headers come back without hop-by-hop headers. A JSON answer is read whole (decoded when compressed) to read its usage and run response transforms; unchanged, its original bytes and headers go back; rewritten, it loses `content-encoding` and gets a new `content-length`. A parsed stream (see Transforms) is decoded, read with [`sse.mjs`](sse.mjs), and written again: comments as they came, each JSON `data:` through the stream transforms, an event with another name or non-JSON data as it came, and `data: [DONE]` last, whether the provider sent it or not. Every other answer is piped byte for byte; an OpenAI Responses stream is also decoded and read beside it, for its usage only. The response head is written when the first byte of the body arrives.

**Errors.** The gateway's own errors use OpenAI's envelope `{ error: { message, type, code } }`: 401 `littlewhale_unknown_node`, 404 `littlewhale_unknown_route`, 502 `upstream_unreachable`, 504 `littlewhale_timeout`, 503 `littlewhale_closed`. A provider's error status and body pass through untouched.

**Ending early.** When the runtime drops the connection, the provider request is destroyed and the summary says `aborted: true`. The first-byte time-out runs from sending the request to the first byte of the answer's body; headers alone do not stop it. The idle time-out runs between two chunks of the body, and pauses while the gateway waits for the runtime to read. When either passes, or the node or gateway closes, the provider request is destroyed and the runtime gets the error as a whole response if nothing was sent yet; in an event stream already started, a last `data:` line holding the envelope, after which the stream ends without `[DONE]`; in any other answer already started, a broken connection.

## What it took from which project

Nothing is ported. The event-stream parsing follows the WHATWG HTML standard's "Parsing an event stream".

## Limits

- Only OpenAI Chat Completions streams are parsed. Anthropic, Gemini, and OpenAI Responses streams are piped untouched, so no stream transform sees them; the usage of a Responses stream is read, that of Anthropic and Gemini streams is not.
- A JSON answer is held in memory whole before it goes back, so the runtime sees none of it until it ends.
- A stream transform that throws loses the chunks it was holding back.
- A content encoding the gateway cannot decode leaves that answer unparsed and untransformed.
- The token is the only access control; the server listens on `127.0.0.1` only.
