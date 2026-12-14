// What the Kanban windows ask of the server: a board and its tickets, followed by polling the tickets route with its
// signature (one poll per board, shared by its board window and its tickets' windows), the person's actions, whose
// refusal is the rules' sentence, what a folder is before it is given to a board, and making it a repository. The answers are drawn by board-view.js and ticket-view.js.

const POLL_MS = 3000;

/** A request whose answer is read whatever its status: `{ ok, status, body }`. */
export async function call(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) };
}

/** The sentence of a refused answer: the rules' refusal, the server's error, or its problems. */
export function refusalOf(answer) {
  const { body } = answer;
  const problems = Array.isArray(body.problems) && body.problems.length ? ` ${body.problems.join(" ")}` : "";
  return `${body.refusal ?? body.error ?? `The server answered ${answer.status}.`}${problems}`;
}

const boardUrl = (id) => `/api/boards/${encodeURIComponent(id)}`;

// The boards watched now: id → { listeners, view, signature, timer }.
const watched = new Map();

/**
 * Call `listener({ board, state, pump })` with the board as it is now and whenever its signature changes, or
 * `listener({ error })` when it cannot be read; returns a function that stops watching. The tickets route answers
 * `{ unchanged }` while the signature it was given holds, so a board that does not change costs one small answer.
 */
export function watchBoard(id, listener) {
  let entry = watched.get(id);
  if (!entry) {
    entry = { listeners: new Set(), view: null, signature: null, timer: null, version: 0 };
    watched.set(id, entry);
  }
  entry.listeners.add(listener);
  if (entry.view) listener(entry.view);
  if (entry.listeners.size === 1) poll(id);
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size) return;
    clearTimeout(entry.timer);
    entry.version++;
    watched.delete(id);
  };
}

/** Ask again now, for a board that is watched: after an action, a pause, or a change of its settings. */
export function refreshBoard(id) {
  if (watched.has(id)) poll(id);
}

async function poll(id) {
  const entry = watched.get(id);
  if (!entry) return;
  clearTimeout(entry.timer);
  const version = ++entry.version;
  let view = null;
  try {
    const tickets = await call("GET", `${boardUrl(id)}/tickets${entry.signature ? `?signature=${encodeURIComponent(entry.signature)}` : ""}`);
    if (!tickets.ok) throw new Error(refusalOf(tickets));
    if (!tickets.body.unchanged) {
      const board = await call("GET", boardUrl(id));
      if (!board.ok) throw new Error(refusalOf(board));
      view = { board: board.body, state: tickets.body.state, pump: tickets.body.pump ?? null };
      entry.signature = tickets.body.signature;
    } else if (tickets.body.pump && entry.view && JSON.stringify(tickets.body.pump) !== JSON.stringify(entry.view.pump)) {
      view = { ...entry.view, pump: tickets.body.pump };
    }
  } catch (error) {
    view = { error: error.message };
    entry.signature = null;
  }
  if (version !== entry.version || watched.get(id) !== entry) return;
  if (view) {
    entry.view = view.error ? null : view;
    for (const listener of entry.listeners) listener(view);
  }
  entry.timer = setTimeout(() => poll(id), POLL_MS);
}

/**
 * Send the person's action (`{ action, ticket, revision, ... }`, from board-display.js) and ask the board again.
 * Answers `{ state }`, or `{ refusal }`: the rules' sentence, or why the request failed.
 */
export async function sendAction(boardId, body) {
  let answer;
  try {
    answer = await call("POST", `${boardUrl(boardId)}/actions`, body);
  } catch (error) {
    return { refusal: `The action could not be sent (${error.message}).` };
  }
  refreshBoard(boardId);
  document.dispatchEvent(new Event("boards-changed"));
  return answer.ok ? { state: answer.body.state } : { refusal: refusalOf(answer) };
}

/** Pause or resume a board; answers null, or the sentence of a failure. */
export async function setPaused(boardId, paused) {
  try {
    const answer = await call("POST", `${boardUrl(boardId)}/${paused ? "pause" : "resume"}`);
    refreshBoard(boardId);
    document.dispatchEvent(new Event("boards-changed"));
    return answer.ok ? null : refusalOf(answer);
  } catch (error) {
    return `The board could not be ${paused ? "paused" : "resumed"} (${error.message}).`;
  }
}

/**
 * Delete a user's board; answers null, or the sentence of a failure. On success it dispatches `boards-changed`, and
 * `board-deleted` with `detail.id`, on which the board's window, its settings, and its tickets' windows close.
 */
export async function deleteBoard(boardId) {
  let answer;
  try {
    answer = await call("DELETE", boardUrl(boardId));
  } catch (error) {
    return `The board could not be deleted (${error.message}).`;
  }
  if (!answer.ok) return refusalOf(answer);
  document.dispatchEvent(new Event("boards-changed"));
  document.dispatchEvent(new CustomEvent("board-deleted", { detail: { id: boardId } }));
  return null;
}

/**
 * What a folder is, changing nothing, before it is given to a board: the workspaces' `inspect` (`{ kind, count?,
 * more?, entries?, message? }`), or `{ error }`.
 */
export async function inspectFolder(folder) {
  try {
    const answer = await call("POST", "/api/boards/directory", { folder });
    return answer.ok ? answer.body : { error: refusalOf(answer) };
  } catch (error) {
    return { error: `The folder could not be looked at (${error.message}).` };
  }
}

/** Make a board's directory, a folder with files, a git repository, the person having said yes; answers null, or the sentence of a failure. */
export async function makeRepository(boardId) {
  try {
    const answer = await call("POST", `${boardUrl(boardId)}/directory`, { make: true });
    refreshBoard(boardId);
    document.dispatchEvent(new Event("boards-changed"));
    return answer.ok ? null : refusalOf(answer);
  } catch (error) {
    return `The folder could not be made a repository (${error.message}).`;
  }
}

/** A ticket with its text (`{ ticket }`), or `{ error }`. */
export async function readTicket(boardId, ticketId) {
  try {
    const answer = await call("GET", `${boardUrl(boardId)}/tickets/${encodeURIComponent(ticketId)}`);
    return answer.ok ? { ticket: answer.body.ticket } : { error: refusalOf(answer) };
  } catch (error) {
    return { error: error.message };
  }
}

export { boardUrl };
