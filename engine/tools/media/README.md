# media

## What it does

Tools that make or read images, video, and audio:

- `generate_image` makes a picture from a prompt, or edits an image of the folder, with the definition's `image` service.
- `generate_video` makes a short clip with the `video` service.
- `generate_audio` speaks text with the `speech` service, in the model's voice or in the voice of a reference clip.
- `transcribe` writes down what an audio file says, with the `transcription` service.
- `analyze_audio` measures an audio file itself: duration, loudness, true peak, clipping, and where the sound is; given the words it should say, it also transcribes it and scores the match.

What a tool makes is saved in the engine's folder of the environment, `.littlewhale/media/`, under a new name such as `generated-image-1a2b3c4d.png`; the result gives that path, relative to the folder, so the agent's file tools can use it. The client is asked to show it with a `show` event, and an image also goes back to a model that sees images.

## How to use it

Name a model for each service the agents' tools need ([architecture.md](../../docs/architecture.md#services-models-that-are-not-chat-models)). A tool whose service the definition lacks is not offered, and a note says which and why.

```js
services: {
  image: { providerId: "openrouter", modelId: "recraft/recraft-v4.1-flash" },
  video: { providerId: "openrouter", modelId: "x-ai/grok-imagine-video-1.5-lite", resolution: "480p" },
  speech: { providerId: "openrouter", modelId: "hexgrad/kokoro-82m", voice: "af_heart" },
  transcription: { providerId: "openrouter", modelId: "openai/whisper-large-v3-turbo" },
},
agents: [{ id: "producer", tools: ["generate_image", "generate_video", "generate_audio", "transcribe", "analyze_audio"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `generate_image` | `prompt`; `image`, an image of the folder to edit | `valid`, `edit`, `chat`, `unavailable`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |
| `generate_video` | `prompt`; `seconds` | `valid`, `openai`, `unavailable`, `invalid-arguments`, `failure`, `limits`, `live` |
| `generate_audio` | `text`; `instructions`; `reference`, a clip of the folder whose voice to speak in; `reference_text`, its transcript | `valid`, `clone`, `unavailable`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |
| `transcribe` | `audio`; `language`; `timestamps`; `expected_text` | `valid`, `timestamps`, `expected-text`, `unavailable`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |
| `analyze_audio` | `audio`; `expected_text` | `valid`, `expected-text`, `decoder`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |

Each tool's description is its prompt file under [prompts/littlewhale/tools](../../../prompts/littlewhale/tools/) (such as [generate-image.md](../../../prompts/littlewhale/tools/generate-image.md)) and its parameters its library file under [tools/littlewhale/media](../../../tools/littlewhale/media/), read by [texts.mjs](texts.mjs), so the libraries show what the model reads.

### Settings of each service

Beside `providerId` and `modelId`, a service takes settings of its own:

| Service | Setting | Meaning | Default |
|---|---|---|---|
| `image` | `format` | `images`: `POST /images/generations`; `chat`: `POST /chat/completions` with `modalities: ["image", "text"]` | `images` |
| | `size`, `aspectRatio` | Sent as `size` and `aspect_ratio` (`images` only) | none: the model's own |
| `video` | `format` | `openrouter` or `openai` (below) | `openrouter` |
| | `seconds` | The length when the call gives none | none: the model's own |
| | `resolution`, `aspectRatio`, `audio` | OpenRouter's `resolution`, `aspect_ratio`, `generate_audio` | none |
| | `size` | OpenAI's `size` | none |
| | `timeoutSeconds` | How long a job may run before the tool gives up | 900 |
| `speech` | `voice` | The voice the model speaks in; many models require one | none |
| | `format` | The audio format asked for: `mp3`, `wav`, `opus`, `flac`, `aac` (`pcm` is saved headerless) | `mp3` |

### What the tools send, and what a provider must offer

| Tool | Request | A provider must offer |
|---|---|---|
| `generate_image` | `POST /images/generations` `{ model, prompt, n: 1, size?, aspect_ratio?, input_references? }`; the answer's `data[0].b64_json` (or `url`, downloaded) | OpenAI's image generation endpoint. An image to edit goes as OpenRouter's `input_references` (`{ type: "image_url", image_url: { url: <data URL> } }`): OpenAI's own API edits only at `/images/edits` (multipart), which is not sent |
| `generate_image`, format `chat` | `POST /chat/completions` `{ model, messages: [{ role: "user", content }], modalities: ["image", "text"] }`, the image to edit as an `image_url` part; the answer's `choices[0].message.images[0].image_url.url`, a data URL | Image output from chat completions, as OpenRouter gives it (Kilo Code's form) |
| `generate_video`, format `openrouter` | `POST /videos` `{ model, prompt, duration?, resolution?, aspect_ratio?, generate_audio? }`; `GET /videos/{id}` until `status` is `completed` (or `failed`, `cancelled`, `expired`); the content at the job's `unsigned_urls[0]`, `GET /videos/{id}/content?index=0` | OpenRouter's video generation API |
| `generate_video`, format `openai` | `POST /videos` `{ model, prompt, seconds: "<n>", size? }`; `GET /videos/{id}` until `completed` or `failed`; `GET /videos/{id}/content` | OpenAI's Videos API as servers that copy it serve it (Unsloth Studio's `/v1/videos`); OpenAI itself has shut that API down |
| `generate_audio` | `POST /audio/speech` `{ model, input, response_format, voice?, instructions?, input_references? }`; the answer's bytes | OpenAI's speech endpoint. A clone sends the reference as OpenRouter's `input_references` (`input_audio` with a data URL, then its transcript as `text`) and no voice: only models that clone voices accept it |
| `transcribe`, `analyze_audio` with `expected_text` | `POST /audio/transcriptions`, multipart: `file`, `model`, `language?`, and with timestamps `response_format=verbose_json` and `timestamp_granularities[]=segment` | OpenAI's transcription endpoint |

Every request goes through `littlewhaleServices` and the gateway, which adds the provider's key. OpenRouter offers all five services; its live tests ran on it.

### Results

- `generate_image`: `Generated a WxH image and saved it as <path>. Prompt used: <prompt, 300 characters>`, with the image itself for a model that sees images (the size is known once the image is stored for the model).
- `generate_video`: `Generated a video (<n>s) saved as <path>. Prompt: <prompt>`.
- `generate_audio`: `Saved the speech as <path>[, in the voice of the reference clip]. Check it with analyze_audio or transcribe if it matters that every word is right.`
- `transcribe`: JSON `{ text, language?, duration_s?, segments?: [{ start, end, text }], match_score? }`.
- `analyze_audio`: JSON `{ duration_s, sample_rate, channels, integrated_lufs, true_peak_dbtp, clipped_samples, clipping_ratio, speech_start_s, speech_end_s }`, with `transcript` and `match_score` given `expected_text`.

The `show` event of a saved file is the engine's show event of files ([api.md](../../docs/api.md#show-events)): `mediaType` such as `image/png`, `video/mp4`, `audio/mpeg`, `description` the prompt or the spoken text.

Class notes: `edit`, `clone`, `timestamps`, and `expected-text` are parameter groups; `chat` and `openai` are the services' other formats; `decoder` is a file that is not WAV (read with ffmpeg, or refused without it); `failure` covers the provider's refusals, an answer without an image, a failed job, missing files, and `expected_text` without a transcription service; `boundary` is a path outside the folder, refused by the environment feature on the declared `paths`; `limits` an image to edit past 24 MiB, an audio file past 200 MiB, a transcription past 25 MB, and a video job past `timeoutSeconds`. `generate_video` has no `boundary`: it reads no file. `analyze_audio` has no `unavailable`: it needs no service.

## How it works

[family.mjs](family.mjs) declares the tools, what each needs (`needs: { service }`) and which arguments are paths, and mounts [plugin.mjs](plugin.mjs) (row `littlewhale-media`) in the agent's preset with the agent's tools, the environment's folder, and whether the machine has ffmpeg; without it, a note says that `analyze_audio` reads only WAV files.

| File | Role |
|---|---|
| [plugin.mjs](plugin.mjs) | Registers the tools; sends each request through `littlewhaleServices`; saves, shows, and returns what comes back; runs a video job's poll loop (1, 2, 4, 8, then every 15 seconds, until `timeoutSeconds`, stopped with the call) |
| [requests.mjs](requests.mjs) | The image, speech, and transcription requests and how their answers are read |
| [video.mjs](video.mjs) | The video adapters, `openrouter` and `openai`: how to create a job, read its state, and find its content |
| [files.mjs](files.mjs) | Inputs (read relative to the folder, with their size caps), media types by extension and by bytes, the media folder and its names |
| [metrics.mjs](metrics.mjs) | analyze_audio's measures and the match score |
| [wav.mjs](wav.mjs) | Reading WAV files (8, 16, 24, 32-bit PCM; 32, 64-bit float; extensible headers) |
| [decode.mjs](decode.mjs) | Any other format, through ffmpeg into a float WAV, at most an hour |
| [texts.mjs](texts.mjs) | Descriptions, parameters, results, and refusals |

An image goes back to the model as an attachment of DeepSeek Harness's attachment store, as `read_image`'s does, when the model's route declares image input or declares nothing; the [media-in-context](../../features/media-in-context/README.md) feature then decides where it goes in the request, how many stay, and what a text-only model reads. A chat-form image request carries no session label, so the gateway's transforms for the agent's own chat leave it alone. The environment feature checks `image`, `reference`, and `audio` before a call runs; the tools resolve them against the folder.

Unit tests cover every rule; the measures are checked against what Unsloth Studio's `audio_metrics.py` gives for the same signals. The end-to-end tests ([e2e/media.e2e.mjs](e2e/media.e2e.mjs)) run on the scripted model, which answers the image, speech, transcription, and video endpoints; [e2e/live.e2e.mjs](e2e/live.e2e.mjs) makes one real call to each service on OpenRouter, with the models in [testing/live.mjs](../../testing/live.mjs): an image (recraft-v4.1-flash, $0.007), a one-second video at 480p (grok-imagine-video-1.5-lite, $0.02 a second), a sentence of speech (kokoro-82m, $0.99 a million characters: under a cent), and a second of audio transcribed (whisper-large-v3-turbo, $0.0000033 a second).

## What it took from which project

- `generate_image` merges Kilo Code's (`vendor/kilo/packages/opencode/src/kilocode/tool/generate-image.ts`, commit 7c44bcc, MIT: the chat-completions request with `modalities`, the answer's data URL, the image to edit as an `image_url` part) and Unsloth Studio's two (`studio/backend/core/inference/generate_image_tool.py`, commit 2453070, AGPL-3.0: one image a call, the file in the working folder as `generated-image-<id8>.png`, the result text and its 300-character prompt echo). Kilo's `path` and `model`, and Unsloth's sizes, seeds, LoRAs, and negative prompt, became service settings or were left out: a small model writes the prompt, the harness picks the model.
- `generate_video` merges Unsloth Studio's two (`generate_video_tool.py`: prompt and seconds, the 900-second wait, `generated-video-<id8>.mp4`, the result text). The poll loop and the adapters are LittleWhale's, after OpenRouter's documented video API.
- `generate_audio` is Unsloth Studio's MCP server tool reduced to its speak and clone workflows, which have a common provider API; `edit`, `convert`, `music`, and `separate` have none and are left out, with `model`, `language`, `emotion`, `speed`, `seed`, `duration_s`, `variations`, `cancel_id`, `options`, and `return_media`, which served Unsloth Studio's own engine and galleries.
- `transcribe` is Unsloth Studio's, without `translate` (OpenRouter has no translations endpoint; a chat model translates the transcript), `speakers` (few providers label speakers), and `model`.
- `analyze_audio` and the match score are ported from `studio/backend/core/inference/audio_metrics.py` (BS.1770-4 loudness and gating, the 4x true-peak oversampler, the clipping rule, the sound span, the word normalization and alignment), with its output fields.
- The descriptions of the three ported tools keep Unsloth Studio's sentences where they still hold; they are LittleWhale's adaptations in the tool library, and Unsloth Studio's own texts stay in the prompt library (`prompts/vendor/unsloth-studio/mcp-server/tools/`).

## Limits

- A model the provider routes elsewhere may refuse a parameter: a video model with a fixed list of lengths refuses others, and the tool reports the provider's words. Which lengths and sizes a model takes is the provider's catalog, not read here.
- An image to edit is sent only as OpenRouter's `input_references` or in the chat form; OpenAI's `/images/edits` is not spoken.
- A clone needs a model that clones voices; OpenAI's own speech endpoint has none.
- `analyze_audio` reads only WAV files on a machine without ffmpeg. Without it, `generate_audio`'s default MP3 cannot be measured; set the speech service's `format` to `wav` for that.
- Every take is measured whole in memory; a decoded hour of stereo audio at 48 kHz is about 1.4 GB.
- A video still rendering when the tool gives up keeps rendering at the provider, and is not fetched later.
- What the tools save is not removed: `.littlewhale/media` grows with every call.
