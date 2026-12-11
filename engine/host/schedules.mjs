// The engine's schedules, on the host side: a node's runtime does not outlive the node, so the engine keeps every
// schedule in its home (`schedules.json`), times them with a clock the engine is given, and delivers each due
// occurrence to the node that holds its session, through the scheduling feature's `scheduling-fire` command. When
// no open node holds the session, or the schedule targets a new session, the engine emits `schedule-due` and the
// client decides. It answers the schedule tools' bridge requests (`create`, `list`, `view`, `edit`), times an
// unattended run and stops it at its limit, and applies the missed-occurrence policy after a restart. The timing
// rules are the scheduling feature's (features/scheduling/rules.mjs).
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { firingText, firstFiring, HISTORY, missedOccurrences, queueOccurrence, scheduleError } from "../features/scheduling/rules.mjs";

/** The longest a title may be (DeepSeek Harness, packages/schedule/schedule `MAX_TITLE_LENGTH`). */
export const MAX_TITLE_LENGTH = 120;

/** The page size of a list without a limit, and the largest (DeepSeek Harness's `DEFAULT_LIST_LIMIT`, `MAX_LIST_LIMIT`). */
export const LIST_LIMIT = { default: 100, max: 500 };

/** The longest single timer Node keeps; a later time is reached in several. */
const MAX_TIMER_MS = 2_147_483_647;

/** The clock of an engine that was given none. */
export const systemClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle) };

/** An ISO time, or null. */
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

/**
 * A schedule as the engine's API and the tools show it.
 * @param {object} record
 * @returns {object}
 */
export function scheduleView(record) {
  const last = record.history.at(-1);
  return {
    id: record.id,
    title: record.title,
    prompt: record.prompt,
    rrule: record.rrule,
    target: record.target,
    status: record.status,
    node: record.node,
    session: record.session,
    scheduledAt: record.scheduledAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    due: [...record.due],
    running: record.running ? { ...record.running } : null,
    ...(last ? { lastDelivery: { ...last } } : {}),
    history: record.history.map((entry) => ({ ...entry })),
  };
}

/**
 * Start the engine's scheduler over its file.
 * @param {object} input
 * @param {string} input.file  the store, `<home>/schedules.json`
 * @param {{ now: () => number, setTimeout: Function, clearTimeout: Function }} [input.clock]
 * @param {(expression: string) => { kind: string, rule?: object, reason?: string, detail?: string }} input.parseRule  DeepSeek Harness's `RRule.parse`
 * @param {(type: string, data: object) => void} input.emit  an event on the engine
 * @param {(level: string, message: string, detail?: unknown) => void} [input.log]
 * @returns {object}
 */
export function createScheduler({ file, clock = systemClock, parseRule, emit, log = () => {} }) {
  /** @type {Map<string, object>} */
  const records = new Map();
  /** The open nodes, by node id: `{ session(), deliver(params), stop(session) }`. */
  const nodes = new Map();
  /** The time-out of each schedule's running delivery, by id. */
  const timeouts = new Map();
  let timer = null;
  let closed = false;

  const ruleOf = (record) => {
    if (record.oneShot) return null;
    const parsed = parseRule(record.rrule);
    return parsed.kind === "accepted" ? parsed.rule : null;
  };

  const save = () => {
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ version: 1, schedules: [...records.values()] }, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  };

  const finish = (record, entry) => {
    record.history = [...record.history, entry].slice(-HISTORY);
    emit("schedule-run", { schedule: record.id, session: record.session, ...entry });
  };

  /** The open node that holds a session. */
  const nodeOf = (session) => [...nodes.values()].find((node) => node.session() === session) ?? null;

  /** Deliver a schedule's next due occurrence, or tell the client it is due. */
  async function flush(record) {
    if (closed || record.running || !record.due.length) return;
    if (record.target !== "this_session") {
      for (const at of record.due) {
        emit("schedule-due", { schedule: scheduleView(record), node: record.node, session: null, scheduledAt: at, text: record.prompt });
        finish(record, { scheduledAt: at, deliveredAt: iso(clock.now()), status: "handed" });
      }
      record.due = [];
      save();
      return;
    }
    const node = nodeOf(record.session);
    // A node the client holds (a paused run) keeps what comes due until it is released.
    if (node?.held) return;
    if (!node) {
      const fresh = record.due.filter((at) => !record.announced.includes(at));
      for (const at of fresh) emit("schedule-due", { schedule: scheduleView(record), node: record.node, session: record.session, scheduledAt: at, text: firingText(record, Date.parse(at), record.policy.notice) });
      if (fresh.length) {
        record.announced = [...record.due];
        save();
      }
      return;
    }
    const [at, ...rest] = record.due;
    record.due = rest;
    record.announced = record.announced.filter((item) => item !== at);
    record.running = { scheduledAt: at, deliveredAt: iso(clock.now()) };
    save();
    try {
      await node.deliver({ session: record.session, id: record.id, scheduledAt: at, text: firingText(record, Date.parse(at), record.policy.notice) });
    } catch (error) {
      log("warn", `schedule ${record.id}: delivery failed: ${error?.message ?? error}`);
      record.running = null;
      finish(record, { scheduledAt: at, deliveredAt: iso(clock.now()), status: "failed", error: String(error?.message ?? error) });
      save();
      return flush(record);
    }
    const seconds = record.policy.timeoutSeconds;
    if (seconds && record.running?.scheduledAt === at) {
      timeouts.set(record.id, clock.setTimeout(() => timedOut(record.id, at), seconds * 1000));
    }
  }

  /** A run that outlived its limit is stopped and recorded as `timeout`. */
  async function timedOut(id, at) {
    timeouts.delete(id);
    const record = records.get(id);
    if (!record?.running || record.running.scheduledAt !== at) return;
    const running = record.running;
    record.running = null;
    finish(record, { ...running, status: "timeout" });
    save();
    try {
      await nodeOf(record.session)?.stop(record.session);
    } catch (error) {
      log("warn", `schedule ${id}: could not stop the run: ${error?.message ?? error}`);
    }
    flush(record);
  }

  /** Move every schedule that came due into its due list, advance it, and arm the timer for the next. */
  function tick() {
    if (closed) return;
    clock.clearTimeout(timer);
    timer = null;
    const now = clock.now();
    for (const record of records.values()) {
      if (record.status !== "active" || record.scheduledAt === null) continue;
      let at = Date.parse(record.scheduledAt);
      if (at > now) continue;
      const rule = ruleOf(record);
      const endsAt = record.endsAt === null ? null : Date.parse(record.endsAt);
      while (at !== null && at <= now) {
        record.due = queueOccurrence(record.due, iso(at), record.policy.missed);
        const next = rule ? rule.next(at) : undefined;
        at = next === undefined ? null : Date.parse(next);
        if (at !== null && endsAt !== null && at > endsAt) at = null;
      }
      record.scheduledAt = iso(at);
      if (at === null) record.status = "ended";
      record.updatedAt = iso(now);
      save();
      flush(record);
    }
    arm();
  }

  function arm() {
    if (closed) return;
    const next = [...records.values()].filter((record) => record.status === "active" && record.scheduledAt !== null).map((record) => Date.parse(record.scheduledAt));
    if (!next.length) return;
    const wait = Math.max(0, Math.min(...next) - clock.now());
    timer = clock.setTimeout(tick, Math.min(wait, MAX_TIMER_MS));
  }

  // ---- loading: what came due while the engine was down ----
  try {
    const stored = JSON.parse(readFileSync(file, "utf8"));
    const now = clock.now();
    for (const record of stored.schedules ?? []) {
      record.due ??= [];
      record.announced = [];
      record.history ??= [];
      if (record.running) {
        finish(record, { ...record.running, status: "interrupted" });
        record.running = null;
      }
      if (record.status === "active" && record.scheduledAt !== null && Date.parse(record.scheduledAt) <= now) {
        const missed = missedOccurrences(ruleOf(record), { from: Date.parse(record.scheduledAt), now, policy: record.policy.missed, endsAt: record.endsAt === null ? null : Date.parse(record.endsAt) });
        record.due = [...record.due, ...missed.due.map(iso)];
        record.scheduledAt = iso(missed.next);
        if (missed.next === null) record.status = "ended";
      }
      records.set(record.id, record);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") log("warn", `the schedules in ${file} could not be read: ${error?.message ?? error}`);
  }
  setImmediate(() => {
    if (closed) return;
    if (records.size) save();
    for (const record of records.values()) flush(record);
  });
  arm();

  // ---- the schedule tools' requests ----

  /** The record of an id, or DeepSeek Harness's not-found result. */
  const found = (id) => records.get(String(id)) ?? null;
  const notFound = (id) => ({ id: String(id), code: "schedule_not_found" });

  /** Check a title, a prompt, and a rule; returns an error or the rule. */
  function checkFields({ title, prompt, rrule }) {
    if (title !== undefined && (typeof title !== "string" || !title.trim())) return scheduleError("invalid_prompt", "title must not be empty.");
    if (typeof title === "string" && title.length > MAX_TITLE_LENGTH) return scheduleError("invalid_prompt", `title must be at most ${MAX_TITLE_LENGTH} characters.`);
    if (prompt !== undefined && (typeof prompt !== "string" || !prompt.trim())) return scheduleError("invalid_prompt", "prompt must not be empty.");
    if (rrule === undefined) return null;
    const parsed = typeof rrule === "string" ? parseRule(rrule) : { kind: "rejected", reason: "syntax", detail: "rrule must be a string." };
    if (parsed.kind !== "accepted") return scheduleError(parsed.reason === "time_zone" ? "invalid_time_zone" : "invalid_rule", parsed.detail ?? "The rule is not valid.");
    return { rule: parsed.rule };
  }

  /** Set a record's timing from a rule, with the limits. */
  function time(record, rule, limits) {
    const first = firstFiring(rule, { now: clock.now(), minSeconds: limits.minSeconds, horizonDays: limits.horizonDays });
    if (first.error) return first;
    record.oneShot = first.oneShot;
    record.scheduledAt = iso(first.at);
    record.endsAt = iso(first.endsAt);
    return { notice: first.notice };
  }

  const requests = {
    create({ node, session, title, prompt, rrule, target = "this_session", limits }) {
      const checked = checkFields({ title: title ?? "", prompt: prompt ?? "", rrule: rrule ?? "" });
      if (checked?.error) return checked;
      if (!["this_session", "new_once", "new"].includes(target)) return scheduleError("invalid_selector", "target must be this_session, new_once, or new.");
      const pending = [...records.values()].filter((record) => record.session === session && record.status === "active").length;
      // Kilo Code's limit (wakeup/schema.ts `TooMany`).
      if (limits.maxPerSession !== null && pending >= limits.maxPerSession) return scheduleError("too_many", `A session can hold at most ${limits.maxPerSession} pending scheduled tasks`);
      const now = iso(clock.now());
      const record = {
        id: `sched-${randomBytes(6).toString("hex")}`,
        node, session, title: title.trim(), prompt: prompt.trim(), rrule, target,
        oneShot: false, createdAt: now, updatedAt: now, status: "active", scheduledAt: null, endsAt: null,
        policy: { missed: limits.missed, timeoutSeconds: limits.timeoutSeconds, notice: limits.notice },
        due: [], announced: [], running: null, history: [],
      };
      const timed = time(record, checked.rule, limits);
      if (timed.error) return timed;
      records.set(record.id, record);
      save();
      clock.clearTimeout(timer);
      arm();
      return { schedule: scheduleView(record), notice: timed.notice };
    },
    list({ active, limit = LIST_LIMIT.default, offset = 0 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > LIST_LIMIT.max || !Number.isInteger(offset) || offset < 0) {
        return scheduleError("invalid_rule", `limit must be from 1 to ${LIST_LIMIT.max}, and offset a whole number from 0.`);
      }
      const rank = (record) => (record.status === "active" ? 0 : 1);
      const all = [...records.values()]
        .filter((record) => active === undefined || (record.status === "active") === active)
        .sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt) : Date.parse(b.updatedAt) - Date.parse(a.updatedAt)));
      const items = all.slice(offset, offset + limit).map(scheduleView);
      return { items, shown: items.length, total: all.length, limit, offset };
    },
    view({ id }) {
      const record = found(id);
      return record ? { schedule: scheduleView(record) } : notFound(id);
    },
    edit({ id, action, patch = {}, expectedUpdatedAt, limits }) {
      const record = found(id);
      if (!record) return notFound(id);
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== record.updatedAt) return { id: record.id, code: "schedule_conflict" };
      if (action === "delete") {
        cancel(record.id);
        return { id: record.id, deleted: true };
      }
      const checked = checkFields(patch);
      if (checked?.error) return checked;
      if (patch.target !== undefined && !["this_session", "new_once", "new"].includes(patch.target)) return scheduleError("invalid_selector", "target must be this_session, new_once, or new.");
      if (checked?.rule) {
        const timed = time(record, checked.rule, limits);
        if (timed.error) return timed;
        record.rrule = patch.rrule;
        record.status = "active";
      }
      if (patch.title !== undefined) record.title = patch.title.trim();
      if (patch.prompt !== undefined) record.prompt = patch.prompt.trim();
      if (patch.target !== undefined) record.target = patch.target;
      if (patch.active === false) record.status = "paused";
      if (patch.active === true) {
        if (record.scheduledAt === null) return scheduleError("not_future", "The task has no future occurrence; provide a new rrule.");
        record.status = "active";
      }
      record.updatedAt = iso(clock.now());
      save();
      clock.clearTimeout(timer);
      arm();
      return { schedule: scheduleView(record) };
    },
  };

  /**
   * Remove a schedule; a delivery already made is not taken back.
   * @param {string} id
   * @returns {boolean}  whether there was one
   */
  function cancel(id) {
    const record = records.get(String(id));
    if (!record) return false;
    records.delete(record.id);
    clock.clearTimeout(timeouts.get(record.id));
    timeouts.delete(record.id);
    save();
    clock.clearTimeout(timer);
    arm();
    return true;
  }

  return {
    /**
     * Answer a schedule tool's request from a node.
     * @param {string} nodeId
     * @param {{ op: string, session: string }} params
     * @returns {object}
     */
    request(nodeId, { op, ...params }) {
      const handler = requests[op];
      if (!handler) throw Object.assign(new Error(`The schedule request "${op}" is unknown.`), { code: "INVALID_REQUEST" });
      return handler({ ...params, node: nodeId });
    },
    /**
     * A run a node delivered has ended.
     * @param {{ id: string, scheduledAt: string, status: string }} params
     */
    done({ id, scheduledAt, status }) {
      const record = records.get(String(id));
      if (!record?.running || record.running.scheduledAt !== scheduledAt) return;
      clock.clearTimeout(timeouts.get(record.id));
      timeouts.delete(record.id);
      const running = record.running;
      record.running = null;
      finish(record, { ...running, status: status === "completed" ? "completed" : status });
      save();
      flush(record);
    },
    /**
     * An open node: schedules of its session are delivered to it from now on, the ones already due first.
     * @param {string} nodeId
     * @param {{ session: () => string, deliver: (params: object) => Promise<unknown>, stop: (session: string) => Promise<unknown> }} handle
     * @returns {() => void}  detaches it
     */
    attach(nodeId, handle) {
      nodes.set(nodeId, handle);
      setImmediate(() => {
        for (const record of records.values()) if (record.session === handle.session()) flush(record);
      });
      return () => nodes.delete(nodeId);
    },
    /**
     * Hold or release a node's deliveries (`node.holdSchedules`): a held node takes none, and what comes due for its
     * session waits, as for a session no node holds but without the `schedule-due` event; released, it is delivered.
     * @param {string} nodeId
     * @param {boolean} held
     * @returns {{ held: boolean }}
     */
    hold(nodeId, held) {
      const handle = nodes.get(nodeId);
      if (!handle) return { held: false };
      handle.held = Boolean(held);
      if (!handle.held) setImmediate(() => {
        for (const record of records.values()) if (record.session === handle.session()) flush(record);
      });
      return { held: handle.held };
    },
    /** Every schedule, as `scheduleView` shows it. */
    list: () => [...records.values()].map(scheduleView),
    cancel,
    close() {
      closed = true;
      clock.clearTimeout(timer);
      for (const handle of timeouts.values()) clock.clearTimeout(handle);
      timeouts.clear();
    },
  };
}
