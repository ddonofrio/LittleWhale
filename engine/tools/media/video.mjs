// Video jobs. There is no common video API: each provider runs a job that is created, polled until it ends, and
// downloaded. One small adapter per API says how to create a job, how to read its state, and where its content is;
// plugin.mjs runs the loop. Two adapters, each checked against its provider's documentation:
//
// - `openrouter`: OpenRouter's video generation API (`POST /videos` with `duration`, `resolution`, `aspect_ratio`,
//   `generate_audio`; `GET /videos/{id}` with `status` pending, in_progress, completed, failed, cancelled, expired;
//   the content at the job's `unsigned_urls`, `GET /videos/{id}/content?index=0`). The default.
// - `openai`: OpenAI's Videos API (`POST /videos` with `seconds` as a string and `size`; `status` queued,
//   in_progress, completed, failed; `GET /videos/{id}/content`), which OpenAI has shut down and servers that copy it,
//   such as Unsloth Studio's `/v1/videos`, still speak.

/** How long a job may run before the tool gives up waiting, by default (Unsloth Studio `_DEFAULT_TIMEOUT_S`). */
export const VIDEO_TIMEOUT_SECONDS = 900;

/** The waits between polls, in seconds: short at first, then every POLL_MAX_SECONDS (OpenRouter's guide polls every 30). */
export const POLL_SECONDS = [1, 2, 4, 8];
export const POLL_MAX_SECONDS = 15;

/**
 * The wait before the poll after `polls` earlier polls, in milliseconds.
 * @param {number} polls
 * @returns {number}
 */
export function pollDelay(polls) {
  return (POLL_SECONDS[polls] ?? POLL_MAX_SECONDS) * 1000;
}

/** A job's state as the loop reads it: its id, whether it ended well, and why it failed. */
/** @typedef {{ id: string | null, done: boolean, failed: string | null }} JobState */

/** The path of a job's content from an absolute URL the provider gave: its part from `/videos/` on. */
function videosPath(url) {
  try {
    const parsed = new URL(url);
    const at = parsed.pathname.indexOf("/videos/");
    return at < 0 ? null : `${parsed.pathname.slice(at)}${parsed.search}`;
  } catch {
    return null;
  }
}

const message = (error) => (typeof error === "string" ? error : typeof error?.message === "string" ? error.message : null);

/** The adapters, by the video service's `format` setting. */
export const VIDEO_FORMATS = {
  openrouter: {
    create: ({ prompt, seconds, settings = {} }) => ({
      path: "/videos",
      body: {
        prompt,
        ...(seconds ? { duration: seconds } : {}),
        ...(settings.resolution ? { resolution: settings.resolution } : {}),
        ...(settings.aspectRatio ? { aspect_ratio: settings.aspectRatio } : {}),
        ...(typeof settings.audio === "boolean" ? { generate_audio: settings.audio } : {}),
      },
    }),
    /** @returns {JobState} */
    state: (json) => ({
      id: typeof json?.id === "string" ? json.id : null,
      done: json?.status === "completed",
      failed: ["failed", "cancelled", "expired"].includes(json?.status) ? message(json?.error) ?? `video generation ${json.status}.` : null,
    }),
    poll: (id) => `/videos/${encodeURIComponent(id)}`,
    content: (id, json) => (Array.isArray(json?.unsigned_urls) && videosPath(json.unsigned_urls[0])) || `/videos/${encodeURIComponent(id)}/content?index=0`,
  },
  openai: {
    create: ({ prompt, seconds, settings = {} }) => ({
      path: "/videos",
      body: { prompt, ...(seconds ? { seconds: String(seconds) } : {}), ...(settings.size ? { size: settings.size } : {}) },
    }),
    /** @returns {JobState} */
    state: (json) => ({
      id: typeof json?.id === "string" ? json.id : null,
      done: json?.status === "completed",
      failed: json?.status === "failed" ? message(json?.error) ?? "video generation failed." : null,
    }),
    poll: (id) => `/videos/${encodeURIComponent(id)}`,
    content: (id) => `/videos/${encodeURIComponent(id)}/content`,
  },
};

/**
 * The adapter a video service's settings name.
 * @param {{ format?: string }} settings
 * @returns {typeof VIDEO_FORMATS.openrouter}
 * @throws {Error} naming the formats, for one there is no adapter of
 */
export function videoFormat(settings = {}) {
  const id = settings.format ?? "openrouter";
  const adapter = VIDEO_FORMATS[id];
  if (!adapter) throw new Error(`The video service's format ${JSON.stringify(id)} is not one this engine speaks. Use one of ${Object.keys(VIDEO_FORMATS).join(", ")}.`);
  return adapter;
}
