// A thread drawn again and again without disturbing what is live in it. A frame that is taken out of the page, or moved
// within it, loads its document again: a game being played would start over at every message. So an entry with a key
// is made once and stays where it is in the page while the entries around it are replaced. Shared by every chat that
// shows what harnesses show (run-shown.js), and by the tests.

/** The key an element was made for. */
const keys = new WeakMap();

/**
 * Draw `entries` as the children of `list`: an entry is an element, or `{ key, make }`, whose element is made once and
 * kept for as long as every drawing lists its key. Kept entries stay in the same order among themselves.
 * With `scroller`, what the user is in (the kept entry that holds the focus) stays at the same place on the screen.
 * @param {Element} list
 * @param {(Element | { key: string, make: () => Element })[]} entries
 * @param {Element | null} [scroller]  the element that scrolls the list
 * @returns {boolean}  whether the user is in a kept entry, so the caller leaves the scroll alone
 */
export function drawEntries(list, entries, scroller = null) {
  const wanted = new Set(entries.map((entry) => entry.key).filter(Boolean));
  const kept = new Map();
  for (const child of list.children) if (wanted.has(keys.get(child))) kept.set(keys.get(child), child);
  const focused = document.activeElement;
  const held = focused ? [...kept.values()].find((child) => child.contains(focused)) : null;
  // The browser's own scroll anchoring would move it a second time.
  if (held && scroller) scroller.style.overflowAnchor = "none";
  const before = held?.getBoundingClientRect().top;
  for (const child of [...list.children]) if (!wanted.has(keys.get(child))) child.remove();
  let at = 0;
  for (const entry of entries) {
    const there = list.children[at] ?? null;
    let element = entry;
    if (entry.key) {
      element = kept.get(entry.key) ?? entry.make();
      keys.set(element, entry.key);
    }
    if (element !== there) list.insertBefore(element, there);
    at += 1;
  }
  if (held && scroller) scroller.scrollTop += held.getBoundingClientRect().top - before;
  return Boolean(held);
}
