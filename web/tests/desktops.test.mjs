// The desktop manager (public/desktops.js): the order of the desktops, which one is shown, where the others wait,
// what keeps the focus, and what a desktop that is not shown can ask for. A few plain objects stand in for the page's
// elements; e2e/desktops.e2e.mjs drives the real page in a browser.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createDesktops } from "../public/desktops.js";

/** As much of an element as the manager uses. */
class Element {
  constructor() {
    this.children = [];
    this.parent = null;
    this.dataset = {};
    this.attributes = {};
    this.inert = false;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  insertBefore(child, before) {
    child.parent = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
  }
  append(child) {
    this.insertBefore(child, null);
  }
  contains(other) {
    for (let el = other; el; el = el.parent) if (el === this) return true;
    return false;
  }
  get isConnected() {
    return page.contains(this);
  }
  focus() {
    for (let el = this; el; el = el.parent) if (el.inert) return;
    document.activeElement = this;
  }
}

let page;
let desktops;
beforeEach(() => {
  page = new Element();
  globalThis.document = { activeElement: page, createElement: () => new Element() };
  desktops = createDesktops(() => page);
});

const twoDesktops = () => {
  desktops.add({ id: "advanced", label: "Advanced View" });
  desktops.add({ id: "user", label: "User View" });
  desktops.show("user");
};
const places = () => page.children.map((host) => `${host.dataset.desktopId}:${host.dataset.place}`);
const child = (id) => {
  const el = new Element();
  desktops.host(id).append(el);
  return el;
};

test("the desktop shown is in the middle, and the others wait on the side of their order", () => {
  twoDesktops();
  assert.deepEqual(places(), ["advanced:left", "user:shown"]);
  desktops.show("advanced");
  assert.deepEqual(places(), ["advanced:shown", "user:right"]);
});

test("a desktop not shown takes no input and keeps its content", () => {
  twoDesktops();
  const el = child("user");
  desktops.show("advanced");
  assert.equal(desktops.host("user").inert, true);
  assert.equal(desktops.host("advanced").inert, false);
  assert.ok(desktops.host("user").contains(el));
  desktops.show("user");
  assert.equal(desktops.host("user").inert, false);
});

test("a desktop is added at either end or between two, with no change to the ones there", () => {
  twoDesktops();
  desktops.add({ id: "right", label: "Right" });
  desktops.add({ id: "left", label: "Left", before: "advanced" });
  desktops.add({ id: "middle", label: "Middle", before: "user" });
  assert.deepEqual(places(), ["left:left", "advanced:left", "middle:left", "user:shown", "right:right"]);
  assert.deepEqual(desktops.list().map((item) => item.id), ["left", "advanced", "middle", "user", "right"]);
});

test("a step goes to the neighbour and stops at the ends", () => {
  twoDesktops();
  desktops.step(1);
  assert.equal(desktops.shown, "user");
  desktops.step(-1);
  assert.equal(desktops.shown, "advanced");
  desktops.step(-1);
  assert.equal(desktops.shown, "advanced");
});

test("an unknown desktop is refused, and so is a second one with the same id", () => {
  twoDesktops();
  assert.throws(() => desktops.show("nowhere"), /no desktop "nowhere"/);
  assert.throws(() => desktops.add({ id: "user", label: "Again" }), /already a desktop "user"/);
  assert.throws(() => desktops.add({ id: "new", label: "New", before: "nowhere" }), /no desktop "nowhere"/);
  assert.equal(desktops.shown, "user");
});

test("each desktop is drawn once, in its own host", () => {
  const drawn = [];
  desktops.add({ id: "one", label: "One", render: (host) => drawn.push(host) });
  desktops.show("one");
  desktops.show("one");
  assert.deepEqual(drawn, [desktops.host("one")]);
});

test("without a name, the host is the one of the desktop shown", () => {
  twoDesktops();
  assert.equal(desktops.host(), desktops.host("user"));
  desktops.show("advanced");
  assert.equal(desktops.host(), desktops.host("advanced"));
});

test("the focus comes back to where it was on each desktop", () => {
  twoDesktops();
  const field = child("user");
  field.focus();
  desktops.show("advanced");
  assert.equal(document.activeElement, desktops.host("advanced"));
  desktops.show("user");
  assert.equal(document.activeElement, field);
});

test("an element focused on a desktop not shown gets the focus when that desktop is shown", () => {
  twoDesktops();
  const field = child("user");
  field.focus();
  const win = child("advanced");
  desktops.focus(win);
  assert.equal(document.activeElement, field);
  desktops.show("advanced");
  assert.equal(document.activeElement, win);
});

test("showing the desktop of an element goes to where the element is", () => {
  twoDesktops();
  const win = child("advanced");
  desktops.showOf(win);
  assert.equal(desktops.shown, "advanced");
});

test("a desktop not shown can ask for attention until it is shown; the one shown needs not", () => {
  twoDesktops();
  const asking = () => desktops.list().filter((item) => item.attention).map((item) => item.id);
  desktops.mark("user");
  assert.deepEqual(asking(), []);
  desktops.mark("advanced");
  assert.deepEqual(asking(), ["advanced"]);
  assert.equal(desktops.shown, "user");
  desktops.show("advanced");
  assert.deepEqual(asking(), []);
});

test("a listener hears of each change until it leaves", () => {
  twoDesktops();
  let heard = 0;
  const leave = desktops.onChange(() => heard++);
  desktops.show("advanced");
  desktops.show("advanced");
  assert.equal(heard, 1);
  desktops.mark("user");
  assert.equal(heard, 2);
  desktops.add({ id: "right", label: "Right" });
  assert.equal(heard, 3);
  leave();
  desktops.show("user");
  assert.equal(heard, 3);
});
