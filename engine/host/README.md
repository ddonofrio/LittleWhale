# host

## What it does

The host side of a node: it prepares and starts the runtime child, serves the bridge, and is the node object the client holds ([api.md](../docs/api.md#node)). It never loads a runtime plugin.

## How to use it

Clients use it through [`engine/index.mjs`](../index.mjs); nothing here is a public interface.

| File | Job |
|---|---|
| [`process.mjs`](process.mjs) | Writes the patch (`nodes/<id>/patch.cordis.yml`, mode 0600) and builds the SDK client: profile `sdk`, `processCwd` the node folder, `dshHome` the shared `<home>/dsh`, and the environment from DeepSeek Harness's `scrubbedParentEnv` plus compile's variables and the loopback hosts in `NO_PROXY`. It refuses to start when a provider key appears in either |
| [`bridge-server.mjs`](bridge-server.mjs) | One socket server per engine (a short Unix socket path in the temporary folder, or a named pipe on Windows); one token per node; the hello/welcome handshake |
| [`node.mjs`](node.mjs) | The node: handshake, health, sends, steering, stopping, interactions, events |
| [`approvals.mjs`](approvals.mjs) | The approval interaction's fields, the answers it accepts, and when it expires: `approvalFields`, `approvalAnswerProblem`, `expiresAt`. The SDK's approvals offer `once` and `reject`; the approval-flow feature's (bridge request `approval`, closed early by the notification `approval-close`) offer what it chose and expire after the seconds it gives |
| [`attachments.mjs`](attachments.mjs) | The files of a message (`send({ files })`), checked and turned into one `<attachment name=…>` text block each |
| [`images.mjs`](images.mjs) | A picture the runtime kept, read by its id from DeepSeek Harness's attachment store (`engine.image`) |
| [`answer.mjs`](answer.mjs) | The answer of one send, from the lead's session events; error sentences |
| [`events.mjs`](events.mjs) | Event listeners and iterators |
| [`exchanges.mjs`](exchanges.mjs) | The gateway's reports of a node's requests, by the id the `usageId` request field gave each (the cost-accounting feature sets it); answers the runtime's bridge request `usage`, waiting up to `USAGE_WAIT_MS` for a report not yet in |
| [`pull-requests.mjs`](pull-requests.mjs) | The internal pull requests' store (the pull-requests feature): records in the feature's `pullRequestsFolder`, one folder per repository, numbered one at a time per repository under a lock (`begin`, then `finish` or `abort`, let go after `LOCK_TIMEOUT_MS` or when the node closes), never overwritten, with states rewritten on request; delivers a branch to an upstream with the one git command it runs unconfined. Answers the pull-requests tools' bridge request `pull-requests` |
| [`schedules.mjs`](schedules.mjs) | The engine's schedules (the scheduling feature): kept in `<home>/schedules.json`, timed with the engine's clock, delivered to the open node that holds their session through the command `scheduling-fire`, announced with the engine event `schedule-due` otherwise; answers the schedule tools' bridge request `schedule` and the runtime's notification `schedule-done`, and stops a run past its limit |
| [`e2e/`](e2e/) | The host's end-to-end tests, through the public API: opening and closing nodes, turns and their answers and events, a message's files, and steering, stopping, and interrupting; `e2e/fixtures/` holds the plugins that fail or wait as they load, for the tests that the host refuses an unhealthy runtime |

## How it works

**Opening.** The SDK client starts the child and initializes it with the environment folder as the session `cwd`, the lead's route, and `approvalRequests` set when the client answers approvals. The host waits for the runtime's bridge connection and its health report (`HEALTH_TIMEOUT_MS`). A report with failed rows, or rows waiting for a service, rejects the open with `RUNTIME_UNHEALTHY` and `error.rows`; a child that does not start rejects with `RUNTIME_UNAVAILABLE` and its stderr tail. With `session`, the host resumes it through `session/resume` and rejects with `SESSION_UNAVAILABLE` when DeepSeek Harness cannot; it never starts a new session in its place. With `session` and `fork`, the host first asks the runtime to write a branch of it (the bridge request `fork`, [runtime/fork.mjs](../runtime/fork.mjs)), then resumes the branch: `node.session` is the branch and `node.forkedFrom` the saved session; a branch the runtime cannot write rejects with `SESSION_UNAVAILABLE`; a branch it wrote but cannot resume rejects with `SESSION_UNAVAILABLE` naming the saved session, and the engine removes the branch once the runtime is closed (`discard`). A `session` longer than 200 characters is refused with `INVALID_REQUEST`. Without one, the session id is new (`session-<hex>`) and the session is created by the first send.

**The child runs outside the environment.** Its process folder is `<home>/nodes/<id>/`. The sandbox's workspace root, the file sandbox, the shell's `cwd`, each session's working directory, and the SDK's session `cwd` point at the environment, and the end-to-end tests show the file tools and the sandbox act there.

**Sends** run one at a time, in order. A send's blocks are the open request's `context` (first send only), its text, one text block per file in the attachment wrapper, then its images. A send prompts the lead's session, waits for the prompt's receipt (`agent/inbox/spliced` with its message id), collects the lead's session events, and ends at the lead's next `idle`. `answer.mjs` reads the answer: the last text, the usage summed over the turn's steps (`input`, `output`, `cached` = cache reads), and the reason from `turn/end`: `aborted` is `stopped`, or `interrupted` after `node.interrupt()`. A turn whose events hold a feature's record with `turnContinues: true` answers nothing: the turn after it takes over what it was sent, with the events of both (`sends.mjs`), unless the lead goes idle first.

**Control** goes over the bridge, never through closing the child: `steer` (resolves `false` when the agent is not running), `stop` (cancels the agent and keeps its queued messages), `interrupt` (cancels every agent and clears their queues; sends still waiting resolve with `interrupted: true` without running), `agents`, `command`.

**Interactions.** An approval request (`approval/request`) becomes an `interaction` of kind `approval` with the choices `once`, `always`, `reject`; a question (`user-question/ask`) one of kind `question`. Each waits for `node.answer` and then emits `interaction-closed` with `allowed`, `rejected`, `answered`, or `cancelled`. A call to a tool the client runs (the client-tools feature's bridge request `client-tool`, withdrawn by the notification `client-tool-close`) becomes one of kind `tool`, answered with `{ text, error? }`, `answered` or `expired` after the seconds it gives. The node's status is `waiting` while one is open. A client that did not declare approvals gets none: the runtime's approvals fail closed and the model reads DeepSeek Harness's sentence that no approval channel is available. Without `questions` the tools that ask are not offered at all (compile's note says so).

**The lead's session.** The bridge request `lead-session` (`{ session, previous }`) moves the lead to another session of the runtime, such as the branch a revert made (the file-history-revert feature): when `previous` is the lead's session and no send is pending, the node resumes `session` through the SDK, starts a new send ledger (turn numbers continue in the new session), sends there from then on, and emits `lead-session`. While a send is pending it is refused with `BUSY`.

**Requests the engine answers.** `wireNode` takes `hostRequests` and `hostNotifications`, bridge methods the engine itself answers before the node's own (`schedule`, `schedule-done`, `pull-requests`, from [`index.mjs`](../index.mjs)).

**Events.** `session` carries every session's log entries unchanged; `stream`, `agent`, `notice`, `show`, and `feature` come from the bridge; `status`, `interaction`, `interaction-closed`, and `closed` from the host. Compile's notes are emitted as `notice` events right after the node opens.

## What it took from which project

The send loop follows DeepSeek Harness's own `HarnessSession.run` (`packages/sdk/client/src/api.ts`): the receipt, then the root's idle. The SDK client, `scrubbedParentEnv`, and the approval and question protocols are DeepSeek Harness's (MIT).

## Limits

- `"always"` is answered as allowed once: DeepSeek Harness's SDK protocol has no "allow always" outcome. `feedback` in an approval answer is not passed on.
- Interactions do not expire yet; one stays open until it is answered, the runtime cancels it, or the node closes.
- `context` is sent as the first text block of the first message, so the session log shows it as the user's.
- `steer` and `stop` reach agents by session id; `node.agents()` lists them. Only the lead has a model in `node.agents()` until subagents exist.
- The host loads DeepSeek Harness's subprocess module for `scrubbedParentEnv`, which imports Cordis; nothing of it is started.
