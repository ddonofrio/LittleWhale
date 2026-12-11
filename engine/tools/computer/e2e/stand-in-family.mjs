// What the computer family's and the computer-use-policy feature's end-to-end tests share: the computer family with
// the stand-in driver in place of the real one (the option no form offers: compile's `driver`), a harness whose lead
// has `computer` on a model that sees images, the stand-in's scenes, and readers of what the tool did and answered.
// Nothing here touches this machine's desktop.
import computer from "../family.mjs";
import { harness } from "../../../testing/index.mjs";

/** A plain screen, the Notes app filling it, and nothing else shown. */
export const NOTES = { app: "Notes", appId: "com.apple.Notes", title: "Shopping", bounds: [0, 0, 1280, 800] };

/** A scene: a white screen with Notes in front and on top, the pointer at the middle. */
export const SCENE = { screen: { fill: "#ffffff" }, front: NOTES, windows: [{ id: 1, ...NOTES }], cursor: [640, 400] };

/** The same scene with a dark box where the model meant to click, as if a dialog opened. */
export const MOVED = { ...SCENE, screen: { fill: "#ffffff", rects: [{ x: 500, y: 300, width: 300, height: 200, fill: "#202020" }] } };

/**
 * The computer family with a stand-in driver, offered on any platform.
 * @param {object} [config]  the stand-in's configuration (stand-in.mjs), `kind` set here
 * @returns {object}
 */
export function standInFamily(config = {}) {
  return {
    ...computer,
    tools: computer.tools.map((tool) => ({ ...tool, needs: {} })),
    compile: (input) => computer.compile({ ...input, driver: { kind: "stand-in", scenes: [SCENE], apps: { Notes: "Notes" }, ...config } }),
  };
}

/** Approve every approval once. */
export const approveOnce = () => ({ choice: "once" });

/**
 * A harness whose lead has `computer` on a model that sees images, the computer-use-policy feature mounted with
 * `computerUse` on, and the stand-in driver.
 * @param {import("node:test").TestContext} t
 * @param {{ standIn?: object, features?: string[], options?: Record<string, object>, policy?: Record<string, unknown>, agents?: object[], [key: string]: unknown }} spec
 */
export function computerHarness(t, { standIn = {}, features = [], options = {}, policy = {}, agents, client = { approvals: true }, answer = approveOnce, ...rest }) {
  return harness(t, {
    features: ["computer-use-policy", ...features],
    families: [standInFamily(standIn)],
    options: { ...options, "computer-use-policy": { computerUse: true, ...policy } },
    agents: agents ?? [{ tools: ["computer"], input: ["text", "image"] }],
    client,
    answer,
    ...rest,
  });
}

/**
 * What the stand-in recorded and shows: its calls, the scene, the pointer, the clock.
 * @param {{ node: { command: (name: string, params?: object) => Promise<any> } }} h
 * @param {object} [params]  a change first (stand-in.mjs `command`)
 * @returns {Promise<{ calls: object[], scene: number, cursor: number[], now: number }>}
 */
export function standIn(h, params = {}) {
  return h.node.command("computer-stand-in", params);
}

/** The inputs the stand-in was asked for (everything but captures). */
export async function inputs(h) {
  return (await standIn(h)).calls.filter((entry) => entry.op !== "capture");
}

/**
 * The tool results of the lead's session, in order: text, whether an error, and whether an image came with it.
 * @param {{ sessionEvents: () => object[] }} h
 * @returns {{ text: string, error: boolean, image: boolean }[]}
 */
export function results(h) {
  return h.sessionEvents()
    .filter((event) => event.type === "tool/result")
    .map((event) => {
      const content = event.data.message?.content ?? [];
      const text = content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
      return { text, error: Boolean(event.data.message?.isError), image: content.some((block) => block.type === "image"), attachment: content.find((block) => block.type === "image")?.attachment ?? null };
    });
}

/** The approvals the client was asked, in order. */
export function approvals(h) {
  return h.eventsOf("interaction").filter((request) => request.kind === "approval");
}
