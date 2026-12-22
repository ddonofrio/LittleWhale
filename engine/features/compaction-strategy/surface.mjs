// The shape of a conversation the context features cut: which cuts keep every tool call with its result, the turn
// groups Unsloth Studio evicts as single units, and contiguous spans of positions. Pure functions over "items",
// one per message in request order: `{ seq, message, tokens, protected? }`, where `seq` is the surface node's seq
// or null for a message not on the surface yet (one about to enter). They know no option and touch no session.
//
// The grouping is ported from Unsloth Studio, studio/backend/core/inference/context_window.py `group_turns` and
// `truncate_oldest_messages` (AGPL-3.0); the balance rule follows DeepSeek Harness's
// packages/compaction/compaction/src/tool-pairing.ts (MIT).

/** The source kind of the marker a drop leaves in place of what it removed. */
export const DROP_SOURCE = "littlewhale-context-drop";

/** The source kind DeepSeek Harness gives a summary that replaced a span (`compactCheckpointSource`). */
export const CHECKPOINT_SOURCE = "compact-checkpoint";

/** The role of a message, with `tool` for a tool result. */
export const roleOf = (message) => message?.role ?? null;

/** Whether a message is an assistant message that calls tools. */
export const callsTools = (message) => roleOf(message) === "assistant" && (message.content ?? []).some((block) => block?.type === "tool-call");

/** Whether a message is a marker a drop left. */
export const isDropMarker = (message) => message?.source?.kind === DROP_SOURCE;

/** The source kinds of a message the user wrote: DeepSeek Harness's, and the engine's own for one its client sends to an agent. */
const USER_SOURCES = ["user", "littlewhale-user"];

/**
 * Whether a message opens a turn of an agent the user speaks to: a user message the user wrote. The runtime's own user
 * messages (its `runtime-context` reminder), harness notices, summaries, and drop markers do not. For any agent,
 * `turnStartOf` is the rule.
 */
export const isTurnStart = (message) => roleOf(message) === "user" && (!message.source || USER_SOURCES.includes(message.source.kind));

/**
 * What opens a turn of an agent: a message of the one it works for. That is the user, and, for a subagent, also the
 * agent that launched it, whose messages are its launch prompt, each continuation, and what it is told meanwhile. A
 * message of any other agent, a collaborator's to the one that launched it included, is something the agent reads
 * while it works and opens none.
 * @param {{ session?: { header?: { parentSession?: string } } }} agent
 * @returns {(message: object) => boolean}
 */
export function turnStartOf(agent) {
  const parent = agent?.session?.header?.parentSession;
  if (parent === undefined || parent === null) return isTurnStart;
  return (message) => isTurnStart(message) || (roleOf(message) === "user" && message.source?.kind === "agent-message" && String(message.source.senderSessionId) === String(parent));
}

/** Whether a message is a summary that replaced a span. */
export const isSummary = (message) => roleOf(message) === "user" && message?.source?.kind === CHECKPOINT_SOURCE;

/**
 * The text of a message's text blocks.
 * @param {{ content?: unknown }} message
 * @returns {string}
 */
export function textOf(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  return (content ?? []).filter((block) => block?.type === "text").map((block) => block.text).join("\n");
}

/**
 * Whether each cut is balanced: entry `i` is the cut before item `i`, the last the cut after every item. A cut is
 * balanced when every tool call before it has its result before it.
 * @param {{ message: object | null }[]} items
 * @returns {boolean[]}
 */
export function balancedCuts(items) {
  const cuts = [true];
  let open = 0;
  for (const item of items) {
    const message = item.message;
    if (callsTools(message)) open += message.content.filter((block) => block?.type === "tool-call").length;
    else if (roleOf(message) === "tool") open = Math.max(0, open - 1);
    cuts.push(open === 0);
  }
  return cuts;
}

/**
 * Unsloth Studio's turn groups, as lists of item indexes: a group starts at every system, developer, or user
 * message, at every assistant message that calls tools, and after a system or developer group; tool results and
 * plain assistant text join the current group.
 * @param {{ message: object | null }[]} items
 * @returns {number[][]}
 */
export function groupTurns(items) {
  const groups = [];
  items.forEach((item, index) => {
    const role = roleOf(item.message);
    const last = groups.at(-1);
    const followsInstruction = last && ["system", "developer"].includes(roleOf(items[last[0]].message)) && !isDropMarker(items[last[0]].message);
    if (["system", "developer", "user"].includes(role) || callsTools(item.message) || followsInstruction || !last) groups.push([index]);
    else last.push(index);
  });
  return groups;
}

/**
 * Which groups no drop may remove: system and developer groups (a drop's marker aside), the group with the newest
 * user message, the last group, and any group holding a protected item.
 * @param {{ message: object | null, protected?: boolean }[]} items
 * @param {number[][]} groups
 * @param {(message: object) => boolean} [startsTurn]  turnStartOf the agent
 * @returns {Set<number>}
 */
export function protectedGroups(items, groups, startsTurn = isTurnStart) {
  let newestUser = -1;
  for (let index = groups.length - 1; index >= 0 && newestUser < 0; index -= 1) {
    if (groups[index].some((at) => startsTurn(items[at].message))) newestUser = index;
  }
  const held = new Set();
  groups.forEach((group, index) => {
    const instruction = group.some((at) => ["system", "developer"].includes(roleOf(items[at].message)) && !isDropMarker(items[at].message));
    if (index === groups.length - 1 || index === newestUser || instruction || group.some((at) => items[at].protected)) held.add(index);
  });
  return held;
}

/**
 * Unsloth Studio's eviction units, oldest first: a user group with the non-user groups after it, or another
 * unprotected group alone. A unit that would hold a protected group is not a unit.
 * @param {{ message: object | null }[]} items
 * @param {number[][]} groups
 * @param {Set<number>} held
 * @returns {number[][]}  each a list of group indexes
 */
export function evictionUnits(items, groups, held) {
  const units = [];
  let index = 0;
  while (index < groups.length) {
    if (held.has(index)) {
      index += 1;
      continue;
    }
    const unit = [index];
    const startsUser = roleOf(items[groups[index][0]].message) === "user" && !isDropMarker(items[groups[index][0]].message);
    let next = index + 1;
    if (startsUser) {
      while (next < groups.length && !["system", "developer", "user"].includes(roleOf(items[groups[next][0]].message))) {
        unit.push(next);
        next += 1;
      }
    }
    if (!unit.some((at) => held.has(at))) units.push(unit);
    index = startsUser ? next : index + 1;
  }
  return units;
}

/**
 * Sorted positions as contiguous runs.
 * @param {number[]} positions
 * @returns {number[][]}
 */
export function runsOf(positions) {
  const sorted = [...new Set(positions)].sort((a, b) => a - b);
  const runs = [];
  for (const position of sorted) {
    const last = runs.at(-1);
    if (last && last.at(-1) === position - 1) last.push(position);
    else runs.push([position]);
  }
  return runs;
}

/**
 * The total tokens of items.
 * @param {{ tokens: number }[]} items
 * @returns {number}
 */
export const tokensOf = (items) => items.reduce((total, item) => total + (item.tokens ?? 0), 0);
