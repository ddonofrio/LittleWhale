// The media family's Cordis plugin, mounted in an agent's preset: it registers the media tools the agent has.
// generate_image, generate_video, and generate_audio ask the definition's image, video, and speech services through
// `littlewhaleServices`, save what comes back in the environment's media folder (files.mjs), return its path, and ask
// the client to show it with a `show` event; an image also goes back to a model that sees images, where the
// media-in-context feature places it. transcribe asks the transcription service; analyze_audio measures a file
// itself (metrics.mjs), and transcribes it too when given the words it should say. The requests are requests.mjs's
// and video.mjs's; the texts texts.mjs's.
import { realpath } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { importDsh } from "../../runtime/dsh.mjs";
import { fileShow } from "../../runtime/shown-files.mjs";
import { decodeAudio } from "./decode.mjs";
import { AUDIO_MAX_BYTES, IMAGE_MAX_BYTES, IMAGE_TYPES, mediaName, mediaTypeOf, readInput, saveMedia, TRANSCRIPTION_MAX_BYTES } from "./files.mjs";
import { matchScore, measure } from "./metrics.mjs";
import { dataURL, imageOfAnswer, imageRequest, speechBody, transcriptionForm, transcriptOf } from "./requests.mjs";
import { ANALYZE_AUDIO, audioSaved, GENERATE_AUDIO, GENERATE_IMAGE, GENERATE_VIDEO, imageSaved, TEXT, TRANSCRIBE, videoSaved } from "./texts.mjs";
import { pollDelay, VIDEO_TIMEOUT_SECONDS, videoFormat } from "./video.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-media";

/** The tool registry, the bridge to the host (for `show`), and the services. */
export const inject = ["tools", "littlewhale", "littlewhaleServices"];

/** What an image result holds: the text, and the image's attachment when the model sees images. */
const IMAGE_RESULT = { type: "object", additionalProperties: false, properties: { text: { type: "string", required: true }, image: { type: "object", additionalProperties: true } } };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], environment: string, ffmpeg: string | null }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const services = ctx.littlewhaleServices;
  // The environment's real path, as the environment feature resolves the paths it checks.
  const environment = await realpath(config.environment).catch(() => config.environment);
  const fail = (message) => new HarnessError(message, "MEDIA");
  const text = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };
  const sessionOf = (exec) => exec.agent?.session?.id ?? null;

  /** Send a request to a service; a provider's refusal becomes the model's sentence. */
  async function ask(id, request, exec) {
    let answer;
    try {
      answer = await services.request(id, { ...request, signal: exec.signal });
    } catch (error) {
      if (exec.signal?.aborted) throw error;
      throw fail(`${error?.message ?? error}`);
    }
    if (!answer.ok) throw fail(`${services.errorText(id, answer)}`);
    return answer;
  }

  /** Read an input file the model named, or fail with a sentence. */
  async function input(path, maxBytes) {
    const read = await readInput(environment, path, maxBytes);
    if (read.problem === "missing") throw fail(TEXT.missing(path));
    if (read.problem === "too-large") throw fail(TEXT.tooLarge(path, maxBytes));
    return read;
  }

  /** Save what a tool made and ask the client to show it. */
  async function keep(kind, bytes, declared, fallback, exec, description) {
    const mediaType = mediaTypeOf(bytes, declared, fallback);
    const saved = await saveMedia(environment, mediaName(kind, mediaType), bytes);
    const show = await fileShow({ session: sessionOf(exec), base: environment, files: [{ path: saved.full, mediaType, description }] });
    if (show) ctx.littlewhale.emit("show", show);
    return { ...saved, mediaType };
  }

  /** Whether the model behind a call takes images; a model that declares nothing is taken to see. */
  async function seesImages(exec) {
    try {
      const routed = exec.agent?.session.requestHeader()?.config;
      const provider = routed?.provider ?? exec.agent?.options?.provider;
      const model = routed?.model ?? exec.agent?.options?.model;
      const info = provider && model ? await ctx.get("llm")?.resolveModelInfo(provider, model, exec.signal) : undefined;
      return !info?.inputModalities || info.inputModalities.includes("image");
    } catch {
      return true;
    }
  }

  /** The transcript of an audio file's bytes. */
  async function transcribe({ bytes, name, mediaType, language, timestamps }, exec) {
    const form = transcriptionForm({ bytes, name, mediaType: mediaType ?? "application/octet-stream", language, timestamps });
    const answer = await ask("transcription", { path: "/audio/transcriptions", form, session: sessionOf(exec) }, exec);
    return transcriptOf(answer.json ?? answer.text, { timestamps });
  }

  const tools = {
    generate_image: () =>
      defineTool({
        name: "generate_image",
        ...GENERATE_IMAGE,
        output: { schema: IMAGE_RESULT, render: (_args, value) => [{ type: "text", text: value.text }, ...(value.image ? [{ type: "image", attachment: value.image }] : [])] },
        async execute(args, exec) {
          const prompt = String(args?.prompt ?? "").trim();
          if (!prompt) throw fail(TEXT.noPrompt("generate_image"));
          let image = null;
          if (args.image) {
            const read = await input(args.image, IMAGE_MAX_BYTES);
            const type = IMAGE_TYPES.includes(read.mediaType) ? read.mediaType : null;
            if (!type) throw fail(TEXT.notImage(args.image));
            image = dataURL(read.bytes, type);
          }
          const settings = services.get("image")?.settings ?? {};
          const format = settings.format === "chat" ? "chat" : "images";
          const request = imageRequest({ prompt, image, settings });
          // A chat request carries no session label, so the gateway's transforms for the agent's chat leave it alone.
          const answer = await ask("image", { ...request, ...(format === "chat" ? {} : { session: sessionOf(exec) }) }, exec);
          const found = imageOfAnswer(format, answer.json);
          if (!found) throw fail(TEXT.noImage);
          let bytes;
          if ("base64" in found) bytes = Buffer.from(found.base64, "base64");
          else {
            const download = await fetch(found.url, { signal: exec.signal }).catch(() => null);
            if (!download?.ok) throw fail(TEXT.noImage);
            bytes = Buffer.from(await download.arrayBuffer());
          }
          if (!bytes.length) throw fail(TEXT.noImage);
          const saved = await keep("image", bytes, found.mediaType, "image/png", exec, prompt);
          let ref = null;
          const attachments = ctx.get("attachments");
          if (attachments && IMAGE_TYPES.includes(saved.mediaType) && (await seesImages(exec))) {
            try {
              ref = JSON.parse(JSON.stringify(await attachments.saveImage({ data: new Uint8Array(bytes), mediaType: saved.mediaType, name: saved.path.split("/").pop() })));
            } catch {
              ref = null;
            }
          }
          return { text: imageSaved({ path: saved.path, width: ref?.width, height: ref?.height, prompt }), ...(ref ? { image: ref } : {}) };
        },
      }),

    generate_video: () =>
      defineTool({
        name: "generate_video",
        ...GENERATE_VIDEO,
        output: text,
        async execute(args, exec) {
          const prompt = String(args?.prompt ?? "").trim();
          if (!prompt) throw fail(TEXT.noPrompt("generate_video"));
          const settings = services.get("video")?.settings ?? {};
          // The call's length, else the service's `seconds` setting, else the model's default.
          const asked = [args.seconds, settings.seconds].map(Number).find((value) => Number.isFinite(value) && value > 0);
          const seconds = asked ? Math.round(asked) : null;
          let adapter;
          try {
            adapter = videoFormat(settings);
          } catch (error) {
            throw fail(`${error.message}`);
          }
          const session = sessionOf(exec);
          const limit = Number(settings.timeoutSeconds) > 0 ? Number(settings.timeoutSeconds) : VIDEO_TIMEOUT_SECONDS;
          const deadline = Date.now() + limit * 1000;
          const created = await ask("video", { ...adapter.create({ prompt, seconds, settings }), session }, exec);
          let job = created.json;
          let state = adapter.state(job);
          const id = state.id;
          if (!id) throw fail(TEXT.videoFailed("the video service answered without a job id."));
          for (let polls = 0; !state.done; polls++) {
            if (state.failed) throw fail(TEXT.videoFailed(state.failed));
            const wait = pollDelay(polls);
            if (Date.now() + wait > deadline) throw fail(TEXT.stillRendering(limit));
            try {
              await sleep(wait, undefined, { signal: exec.signal });
            } catch {
              throw fail(TEXT.stopped("generate_video"));
            }
            job = (await ask("video", { path: adapter.poll(id), method: "GET", session }, exec)).json;
            state = adapter.state(job);
          }
          const content = await ask("video", { path: adapter.content(id, job), method: "GET", session }, exec);
          if (!content.bytes.length) throw fail(TEXT.videoFailed("the finished video was empty."));
          const saved = await keep("video", content.bytes, content.contentType, "video/mp4", exec, prompt);
          return videoSaved({ path: saved.path, seconds: seconds ?? job?.duration ?? job?.seconds, prompt });
        },
      }),

    generate_audio: () =>
      defineTool({
        name: "generate_audio",
        ...GENERATE_AUDIO,
        output: text,
        async execute(args, exec) {
          const said = String(args?.text ?? "").trim();
          if (!said) throw fail(TEXT.noText);
          let reference = null;
          if (args.reference) {
            const read = await input(args.reference, AUDIO_MAX_BYTES);
            reference = dataURL(read.bytes, read.mediaType ?? "audio/wav");
          }
          const settings = services.get("speech")?.settings ?? {};
          const body = speechBody({ text: said, instructions: args.instructions, reference, referenceText: args.reference_text, settings });
          const answer = await ask("speech", { path: "/audio/speech", body, session: sessionOf(exec) }, exec);
          // An answer in JSON is the provider's inline form: base64 audio under `audio`.
          const bytes = answer.json && typeof answer.json.audio === "string" ? Buffer.from(answer.json.audio, "base64") : answer.bytes;
          if (!bytes.length) throw fail(TEXT.noSpeech);
          const saved = await keep("audio", bytes, answer.json?.media_type ?? answer.contentType, `audio/${body.response_format === "mp3" ? "mpeg" : body.response_format}`, exec, said);
          return audioSaved({ path: saved.path, cloned: Boolean(reference) });
        },
      }),

    transcribe: () =>
      defineTool({
        name: "transcribe",
        ...TRANSCRIBE,
        output: text,
        isConcurrencySafe: () => true,
        async execute(args, exec) {
          if (!args?.audio) throw fail(TEXT.noAudio("transcribe"));
          const read = await input(args.audio, TRANSCRIPTION_MAX_BYTES);
          const result = await transcribe({ ...read, language: args.language, timestamps: Boolean(args.timestamps) }, exec);
          if (typeof args.expected_text === "string" && args.expected_text.trim()) result.match_score = matchScore(args.expected_text, result.text);
          return JSON.stringify(result);
        },
      }),

    analyze_audio: () =>
      defineTool({
        name: "analyze_audio",
        ...ANALYZE_AUDIO,
        output: text,
        isConcurrencySafe: () => true,
        async execute(args, exec) {
          if (!args?.audio) throw fail(TEXT.noAudio("analyze_audio"));
          const expected = typeof args.expected_text === "string" && args.expected_text.trim() ? args.expected_text : null;
          if (expected && !services.has("transcription")) throw fail(TEXT.noTranscription);
          const read = await input(args.audio, AUDIO_MAX_BYTES);
          const audio = await decodeAudio(read.bytes, { file: read.full, ffmpeg: config.ffmpeg, signal: exec.signal });
          if (audio.problem === "needs-decoder") throw fail(TEXT.needsDecoder(args.audio));
          if (audio.problem === "undecodable") throw fail(TEXT.undecodable(args.audio, audio.why));
          const result = measure(audio);
          if (expected) {
            if (read.bytes.length > TRANSCRIPTION_MAX_BYTES) throw fail(TEXT.tooLarge(args.audio, TRANSCRIPTION_MAX_BYTES));
            const heard = await transcribe(read, exec);
            result.transcript = heard.text;
            result.match_score = matchScore(expected, heard.text);
          }
          return JSON.stringify(result);
        },
      }),
  };

  for (const id of config.tools) if (tools[id]) ctx.tools.register(tools[id]());
}
