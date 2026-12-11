// Running a node's transforms over one exchange: which of them apply, in what order they see the request, the
// answer, and each chunk of a streamed answer, and what happens when one throws. A transform that throws is
// reported and left out for the rest of the exchange, and what it was given goes on as if it were absent. This file
// reads and writes no HTTP; exchange.mjs feeds it parsed bodies and chunks.

/** @typedef {import("./types.mjs").Transform} Transform */
/** @typedef {import("./types.mjs").TransformContext} TransformContext */

/**
 * The payloads a stream transform's `chunk` or `end` returned: an array as its items, null as none, undefined as
 * the payload it was given.
 */
function payloadsOf(result, given) {
  if (result === undefined) return given === undefined ? [] : [given];
  if (result === null) return [];
  if (Array.isArray(result)) return result.filter((item) => item !== null && item !== undefined);
  return [result];
}

/**
 * The transforms of one exchange, ready to run.
 * @param {Transform[]} transforms  the node's transforms, in order
 * @param {TransformContext} context  the exchange's context, the same object for every call
 * @param {(id: string, phase: string, error: unknown) => void} onError  told of each transform that throws
 * @returns {{
 *   has: (phase: "request" | "response" | "stream") => boolean,
 *   request: (body: any) => Promise<any>,
 *   response: (body: any) => Promise<any>,
 *   stream: () => {chunk: (payload: any) => Promise<any[]>, end: () => Promise<any[]>},
 * }}
 */
export function createTransformRun(transforms, context, onError) {
  const failed = new Set();
  const fail = (transform, phase, error) => {
    failed.add(transform);
    onError(transform.id, phase, error);
  };
  const active = transforms.filter((transform) => {
    if (typeof transform.applies !== "function") return true;
    try {
      return Boolean(transform.applies(context));
    } catch (error) {
      fail(transform, "applies", error);
      return false;
    }
  });
  const live = (phase) => active.filter((transform) => !failed.has(transform) && typeof transform[phase] === "function");

  /** Each live transform's `phase` over the body in turn; each gets a copy, so one that throws changes nothing. */
  async function body(phase, value) {
    let current = value;
    for (const transform of live(phase)) {
      try {
        const copy = structuredClone(current);
        const next = await transform[phase](copy, context);
        current = next === undefined ? copy : next;
      } catch (error) {
        fail(transform, phase, error);
      }
    }
    return current;
  }

  return {
    has: (phase) => live(phase).length > 0,
    request: (value) => body("request", value),
    response: (value) => body("response", value),
    stream() {
      const stages = [];
      for (const transform of live("stream")) {
        try {
          const stage = transform.stream(context);
          if (stage) stages.push({ transform, stage });
        } catch (error) {
          fail(transform, "stream", error);
        }
      }

      /** Payloads through the stages from `from` on. */
      async function through(payloads, from) {
        let current = payloads;
        for (let index = from; index < stages.length; index++) {
          const { transform, stage } = stages[index];
          if (typeof stage.chunk !== "function") continue;
          const next = [];
          for (const payload of current) {
            if (failed.has(transform)) {
              next.push(payload);
              continue;
            }
            try {
              const copy = structuredClone(payload);
              next.push(...payloadsOf(await stage.chunk(copy), copy));
            } catch (error) {
              fail(transform, "chunk", error);
              next.push(payload);
            }
          }
          current = next;
        }
        return current;
      }

      return {
        chunk: (payload) => through([payload], 0),
        async end() {
          const out = [];
          for (let index = 0; index < stages.length; index++) {
            const { transform, stage } = stages[index];
            if (failed.has(transform) || typeof stage.end !== "function") continue;
            let flushed;
            try {
              flushed = payloadsOf(await stage.end(), undefined);
            } catch (error) {
              fail(transform, "end", error);
              continue;
            }
            out.push(...(await through(flushed, index + 1)));
          }
          return out;
        },
      };
    },
  };
}
