// A click inside a sandboxed frame, such as a presented game, made as a person makes it: the pointer is over the button,
// and the page in the frame feels it there, before the button is pressed. Such a frame runs in a process of its own, and
// Chrome gives the first pointer events over it to the page around it until it has asked that process what is under the
// pointer. Playwright's own click moves, presses, and releases at once, so its press may be one of those, however long
// ago the page was drawn: the click is lost, and nothing says so.

/**
 * Click an element of a page in a sandboxed frame.
 * @param {import("playwright-core").Locator} target  the element, found through its frame's `frameLocator`
 * @param {{ timeout?: number }} [options]  the most milliseconds until the pointer is felt over it
 */
export async function clickInFrame(target, { timeout = 30_000 } = {}) {
  for (const end = Date.now() + timeout; ; ) {
    await target.hover({ timeout });
    if (await target.evaluate((element) => element.matches(":hover"))) break;
    if (Date.now() > end) throw new Error("The page in the frame never felt the pointer over the element to click.");
  }
  await target.click({ timeout });
}
