// The media family: tools that make or read images, video, and audio. generate_image and generate_video are
// LittleWhale's own, merging Kilo Code's generate_image with Unsloth Studio's two of each; generate_audio (its speak
// and clone workflows), transcribe, and analyze_audio are ported from Unsloth Studio. All run in the family's plugin
// (plugin.mjs) in the agent's preset. Every tool but analyze_audio needs a model that is not a chat model, named in
// the definition's services; analyze_audio measures a file itself, and reads formats other than WAV with the
// machine's ffmpeg when it has one.
/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The row id of the family's plugin in an agent's preset. */
export const ROW = "littlewhale-media";

/** The program that decodes audio other than WAV for analyze_audio. */
export const DECODER = "ffmpeg";

/** A note when analyze_audio is offered on a machine without the decoder. */
export const DECODER_NOTE = (agent) => `The tool analyze_audio given to ${agent} reads only WAV files on this machine: other formats need the program ffmpeg, which is not on the PATH.`;

const VALID = { id: "valid", on: "scripted" };
const UNAVAILABLE = { id: "unavailable", on: "scripted" };
const INVALID = { id: "invalid-arguments", on: "scripted" };
const FAILURE = { id: "failure", on: "scripted" };
const BOUNDARY = { id: "boundary", on: "scripted" };
const LIMITS = { id: "limits", on: "scripted" };
const LIVE = { id: "live", on: "live" };

export default {
  id: "media",
  title: "Media",
  tools: [
    {
      id: "generate_image",
      needs: { service: "image" },
      paths: ["image"],
      classes: [
        VALID,
        // A parameter group: `image`, an image of the folder to edit.
        { id: "edit", on: "scripted" },
        // The chat-completions form (the image service's format "chat"), Kilo Code's.
        { id: "chat", on: "scripted" },
        UNAVAILABLE,
        // No prompt.
        INVALID,
        // The provider's error, and an answer without an image.
        FAILURE,
        // An image to edit outside the folder (environment feature).
        BOUNDARY,
        // An image to edit past IMAGE_MAX_BYTES.
        LIMITS,
        LIVE,
      ],
    },
    {
      id: "generate_video",
      needs: { service: "video" },
      classes: [
        VALID,
        // The video service's format "openai".
        { id: "openai", on: "scripted" },
        UNAVAILABLE,
        INVALID,
        // A failed job.
        FAILURE,
        // A job still running at the service's timeoutSeconds.
        LIMITS,
        LIVE,
      ],
    },
    {
      id: "generate_audio",
      needs: { service: "speech" },
      paths: ["reference"],
      classes: [
        VALID,
        // A parameter group: `reference`, a clip whose voice to clone.
        { id: "clone", on: "scripted" },
        UNAVAILABLE,
        INVALID,
        // The provider's error, and a reference that does not exist.
        FAILURE,
        // A reference outside the folder (environment feature).
        BOUNDARY,
        // A reference past AUDIO_MAX_BYTES.
        LIMITS,
        LIVE,
      ],
    },
    {
      id: "transcribe",
      needs: { service: "transcription" },
      paths: ["audio"],
      readOnly: true,
      classes: [
        VALID,
        // A parameter group: `timestamps`, segments with their times.
        { id: "timestamps", on: "scripted" },
        // A parameter group: `expected_text`, a match score.
        { id: "expected-text", on: "scripted" },
        UNAVAILABLE,
        INVALID,
        FAILURE,
        BOUNDARY,
        // A file past the 25 MB upload cap.
        LIMITS,
        LIVE,
      ],
    },
    {
      id: "analyze_audio",
      paths: ["audio"],
      readOnly: true,
      classes: [
        VALID,
        // A parameter group: `expected_text`, which transcribes the clip with the transcription service.
        { id: "expected-text", on: "scripted" },
        // A file that is not WAV, read without a decoder, or that cannot be decoded.
        { id: "decoder", on: "scripted" },
        INVALID,
        // A file that does not exist, and expected_text without a transcription service.
        FAILURE,
        BOUNDARY,
        // A file past AUDIO_MAX_BYTES.
        LIMITS,
        LIVE,
      ],
    },
  ],
  /**
   * The row of the family's plugin in the agent's preset, and a note when analyze_audio can read only WAV files.
   * @param {{ agent: { name: string }, tools: string[], paths: { environment: string }, binaries?: (name: string) => boolean }} input
   */
  compile({ agent, tools, paths, binaries = () => true }) {
    const ffmpeg = binaries(DECODER) ? DECODER : null;
    return {
      preset: [{ id: ROW, name: PLUGIN, config: { tools: [...tools], environment: paths.environment, ffmpeg } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
      notes: tools.includes("analyze_audio") && !ffmpeg ? [DECODER_NOTE(agent.name)] : [],
    };
  },
};
