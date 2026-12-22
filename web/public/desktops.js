// The desktops: an ordered row of them, one shown at a time, the others waiting on the side of their place in the row
// (desktop.css slides them). A desktop not shown keeps its elements, so its windows and their state are there when it
// comes back; it only takes no input. The manager knows no desktop by name: start.js says which there are, and
// desktop-switcher.js is the control that goes between them.

/**
 * A row of desktops inside the element `findRoot` gives.
 * @param {() => HTMLElement} findRoot
 */
export function createDesktops(findRoot) {
  const row = []; // in order, from left to right: { id, label, host, attention, focused }
  const listeners = new Set();
  let shown = null;

  function find(id) {
    const desktop = row.find((item) => item.id === id);
    if (!desktop) throw new Error(`LittleWhale: there is no desktop "${id}".`);
    return desktop;
  }
  const of = (element) => row.find((item) => item.host.contains(element));

  /** Put every desktop where it belongs beside the one shown, and tell the listeners. */
  function changed() {
    const middle = row.indexOf(shown);
    row.forEach((desktop, i) => {
      desktop.host.dataset.place = i < middle ? "left" : i > middle ? "right" : "shown";
      desktop.host.inert = desktop !== shown;
    });
    for (const listener of listeners) listener();
  }

  const desktops = {
    /** The id of the desktop shown. */
    get shown() {
      return shown?.id ?? null;
    },

    /** The desktops from left to right; `attention` is whether one not shown has something new for the user. */
    list: () => row.map(({ id, label, attention }) => ({ id, label, attention })),

    /** The element a desktop's icons, windows, and menus go in: the one shown, or the one named. */
    host: (id) => (id === undefined ? shown : find(id)).host,

    /**
     * Add a desktop: at the right end, or just left of the desktop `before`. `render` draws it in its host, once.
     * @param {{ id: string, label: string, render?: (host: HTMLElement) => void, before?: string }} options
     */
    add({ id, label, render, before }) {
      if (row.some((item) => item.id === id)) throw new Error(`LittleWhale: there is already a desktop "${id}".`);
      const next = before === undefined ? null : find(before);
      const host = document.createElement("section");
      host.className = "desktop";
      host.dataset.desktopId = id;
      host.tabIndex = -1;
      host.setAttribute("aria-label", label);
      findRoot().insertBefore(host, next?.host ?? null);
      row.splice(next ? row.indexOf(next) : row.length, 0, { id, label, host, attention: false, focused: null });
      changed();
      render?.(host);
    },

    /** Show a desktop. The focus goes to what had it there last, or to the desktop itself. */
    show(id) {
      const target = find(id);
      if (target === shown) return;
      const left = shown;
      if (left?.host.contains(document.activeElement)) left.focused = document.activeElement;
      shown = target;
      shown.attention = false;
      changed();
      // The first desktop shown takes no focus: the page has just opened.
      if (left) (shown.focused?.isConnected ? shown.focused : shown.host).focus({ preventScroll: true });
    },

    /** Show the desktop an element is on. */
    showOf: (element) => desktops.show(of(element).id),

    /** Show the neighbour `by` places to the right (left when negative); nothing past the ends. */
    step(by) {
      const target = row[row.indexOf(shown) + by];
      if (target) desktops.show(target.id);
    },

    /** Focus an element now, or when its desktop is shown if it is not. */
    focus(element) {
      const desktop = of(element);
      if (desktop && desktop !== shown) desktop.focused = element;
      else element.focus({ preventScroll: true });
    },

    /** Say that a desktop has something new for the user, until it is shown. */
    mark(id) {
      const desktop = find(id);
      if (desktop === shown || desktop.attention) return;
      desktop.attention = true;
      changed();
    },

    /** Call `listener` after each change; returns what stops it. */
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return desktops;
}

/** LittleWhale's desktops. */
export const desktops = createDesktops(() => document.getElementById("desktops"));

/** The host of the desktop shown: where a window or a menu the user asks for opens. */
export const desktop = () => desktops.host();
