// A node's events: every event gets its `at` time, reaches the listeners of its type and of every type, and the
// async iterators opened with `events()`. An iterator sees the events from the moment it was opened; it ends
// after the `closed` event. Holds no knowledge of what the events mean.

/**
 * Create an event hub.
 * @returns {{ emit: (type: string, fields?: object) => object, on: (type: string, listener: Function) => () => void,
 *   events: () => AsyncIterableIterator<object>, end: () => void }}
 */
export function createEventHub() {
  const listeners = new Map();
  const iterators = new Set();
  let ended = false;

  const deliver = (listener, event) => {
    try {
      listener(event);
    } catch (error) {
      // A client's listener must not break the node; its error goes to stderr like an unhandled one would.
      queueMicrotask(() => {
        throw error;
      });
    }
  };

  return {
    emit(type, fields = {}) {
      const event = { type, at: Date.now(), ...fields };
      if (ended) return event;
      for (const listener of [...(listeners.get(type) ?? [])]) deliver(listener, event);
      for (const listener of [...(listeners.get("*") ?? [])]) deliver(listener, event);
      for (const iterator of iterators) iterator.push(event);
      return event;
    },
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
      return () => listeners.get(type)?.delete(listener);
    },
    events() {
      const queue = [];
      const waiting = [];
      let done = ended;
      const iterator = {
        push(event) {
          if (waiting.length) waiting.shift()({ value: event, done: false });
          else queue.push(event);
        },
        finish() {
          done = true;
          iterators.delete(iterator);
          for (const resolve of waiting.splice(0)) resolve({ value: undefined, done: true });
        },
      };
      if (!done) iterators.add(iterator);
      return {
        next() {
          if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
          if (done) return Promise.resolve({ value: undefined, done: true });
          return new Promise((resolve) => waiting.push(resolve));
        },
        return() {
          iterator.finish();
          queue.length = 0;
          return Promise.resolve({ value: undefined, done: true });
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
    },
    end() {
      ended = true;
      for (const iterator of [...iterators]) iterator.finish();
    },
  };
}
