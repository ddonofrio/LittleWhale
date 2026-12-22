// Live end-to-end tests: which small models they use, which suite mode runs them (`LITTLEWHALE_E2E`), the OpenRouter
// key they read from the user's LittleWhale profile, and `liveTest`, which skips without a key and tries up to
// three times. The key is read only here, handed to the engine as a node's secret, and never printed or written.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

/**
 * The live models, each under one dollar per million tokens on OpenRouter: two chat models, an embeddings model
 * for the tests whose definition declares the `embeddings` service (`liveHarness`, `services: { embeddings: {} }`),
 * and the models of the media family's live tests, which name them in their services.
 */
export const LIVE_MODELS = {
  primary: "qwen/qwen4-35b-a3b",
  second: "qwen/qwen3.5-9b",
  embeddings: "baai/bge-base-en-v1.5",
  // The media family's services, each among OpenRouter's cheapest of its kind: an image at $0.007, a video at $0.02 a
  // second at 480p, speech at $0.99 a million characters, and transcription at $0.0000033 a second of audio.
  image: "recraft/recraft-v4.1-flash",
  video: "x-ai/grok-imagine-video-1.5-lite",
  speech: "hexgrad/kokoro-82m",
  transcription: "openai/whisper-large-v3-turbo",
};

/** Tries a live test gets: live models vary from run to run (docs/testing.md). */
export const LIVE_TRIES = 3;

/** The modes of the end-to-end suite, chosen with `LITTLEWHALE_E2E`. */
export const E2E_MODES = ["scripted", "live", "all"];

/**
 * The suite's mode: `scripted` (the default) runs scripted tests, `live` live ones, `all` both.
 * @param {Record<string, string | undefined>} [env]
 * @returns {"scripted" | "live" | "all"}
 */
export function e2eMode(env = process.env) {
  const mode = env.LITTLEWHALE_E2E || "scripted";
  if (!E2E_MODES.includes(mode)) throw new Error(`LITTLEWHALE_E2E is ${JSON.stringify(mode)}; use one of ${E2E_MODES.join(", ")}.`);
  return mode;
}

/**
 * The key of the OpenRouter provider saved in a LittleWhale profile, or null when there is none.
 * @param {string} [file]  `~/.littlewhale/providers.json` by default
 * @returns {string | null}
 */
export function liveKey(file = join(homedir(), ".littlewhale", "providers.json")) {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    const providers = Array.isArray(saved) ? saved : saved?.providers;
    const openrouter = (providers ?? []).find((provider) => provider?.kind === "openrouter" && typeof provider.apiKey === "string" && provider.apiKey.trim());
    return openrouter ? openrouter.apiKey.trim() : null;
  } catch {
    return null;
  }
}

/**
 * A live test: skipped unless the suite's mode runs live tests and a key is found; otherwise `fn` runs with the
 * key, up to `tries` times until it passes. The test's diagnostics say how many tries it took.
 * @param {string} name
 * @param {(t: import("node:test").TestContext, live: { key: string, model: string, attempt: number }) => Promise<void>} fn
 * @param {{ tries?: number }} [options]  `tries` is LIVE_TRIES unless a try is too long to repeat
 */
export function liveTest(name, fn, { tries = LIVE_TRIES } = {}) {
  const mode = e2eMode();
  const key = mode === "scripted" ? null : liveKey();
  const skip = mode === "scripted" ? "live tests run with LITTLEWHALE_E2E=live or all" : key ? false : "no OpenRouter key in ~/.littlewhale/providers.json";
  test(name, { skip }, async (t) => {
    let last;
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        // Each try opens its own folders and node; their cleanup runs when the test ends.
        await fn(t, { key, model: LIVE_MODELS.primary, attempt });
        t.diagnostic(`passed on try ${attempt} of ${tries}`);
        return;
      } catch (error) {
        last = error;
        t.diagnostic(`try ${attempt} of ${tries} failed: ${error?.message ?? error}`);
      }
    }
    throw last;
  });
}
