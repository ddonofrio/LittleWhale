// Reading a WAV file into samples, as a pure function of its bytes: 8, 16, 24, and 32-bit PCM and 32 and 64-bit IEEE
// float, plain or WAVE_FORMAT_EXTENSIBLE. Ported from Unsloth Studio's audio_metrics.py (`_float_layout`, `_read_pcm`;
// vendor/unsloth/studio/backend/core/inference/audio_metrics.py, commit 2453070, AGPL-3.0), which reads PCM with
// Python's `wave` and float by hand; here one RIFF walker reads both. Decoding other formats is decode.mjs's job.

/** RIFF format tags: PCM, IEEE float, and the extensible tag whose subformat names one of them. */
const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

/**
 * Whether bytes start like a WAV file.
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isWav(bytes) {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 12));
  return head.length >= 12 && head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WAVE";
}

/**
 * The samples of a WAV file.
 * @param {Uint8Array} bytes
 * @returns {{ channels: Float32Array[], rate: number, step: number }}  one array per channel in [-1, 1]; `step` is one
 *   quantization step of the PCM the samples came from (0 for float), which the clipping count needs
 * @throws {Error} with a sentence, for a file that is not a WAV this reads
 */
export function readWav(bytes) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!isWav(buffer)) throw new Error("it is not a WAV file");
  let format = null;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const name = buffer.toString("ascii", offset, offset + 4);
    let length = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (name === "fmt ") {
      if (length < 16 || body + 16 > buffer.length) throw new Error("its format chunk is too short");
      let tag = buffer.readUInt16LE(body);
      const channels = buffer.readUInt16LE(body + 2);
      const rate = buffer.readUInt32LE(body + 4);
      const bits = buffer.readUInt16LE(body + 14);
      if (tag === EXTENSIBLE && length >= 26) tag = buffer.readUInt16LE(body + 24);
      format = { tag, channels, rate, bits };
    } else if (name === "data") {
      if (!format) throw new Error("its data comes before its format");
      // A streamed writer leaves the size at 0 or 0xFFFFFFFF; the file length is the truth.
      if (length === 0 || length > buffer.length - body) length = buffer.length - body;
      return samples(buffer.subarray(body, body + length), format);
    }
    offset = body + length + (length % 2);
  }
  throw new Error("it has no audio data");
}

/** The samples of a data chunk in a format. */
function samples(data, { tag, channels, rate, bits }) {
  if (!channels || !rate) throw new Error("its format names no channels or no rate");
  const width = bits / 8;
  const read = reader(tag, bits);
  if (!read) throw new Error(`its ${bits}-bit samples of format ${tag} are not read here`);
  const frames = Math.floor(data.length / (width * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) out[channel][frame] = read(data, (frame * channels + channel) * width);
  }
  // float32 holds samples near full scale 2**-24 apart, coarser than 32-bit PCM's own step.
  const step = tag === FLOAT ? 0 : Math.max(2 ** (1 - bits), 2 ** -24);
  return { channels: out, rate, step };
}

/** A function that reads one sample at a byte offset, or null for a format not read here. */
function reader(tag, bits) {
  if (tag === FLOAT && bits === 32) return (data, at) => data.readFloatLE(at);
  if (tag === FLOAT && bits === 64) return (data, at) => data.readDoubleLE(at);
  if (tag !== PCM) return null;
  if (bits === 8) return (data, at) => (data[at] - 128) / 128;
  if (bits === 16) return (data, at) => data.readInt16LE(at) / 32768;
  if (bits === 24) return (data, at) => data.readIntLE(at, 3) / 2 ** 23;
  if (bits === 32) return (data, at) => data.readInt32LE(at) / 2 ** 31;
  return null;
}

/**
 * A WAV file of 16-bit PCM from samples in [-1, 1]: for tests and for audio a provider sends as raw PCM.
 * @param {Float32Array[] | number[][]} channels
 * @param {number} rate
 * @returns {Buffer}
 */
export function wavOf(channels, rate) {
  const frames = channels[0]?.length ?? 0;
  const size = frames * channels.length * 2;
  const out = Buffer.alloc(44 + size);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + size, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(PCM, 20);
  out.writeUInt16LE(channels.length, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * channels.length * 2, 28);
  out.writeUInt16LE(channels.length * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(size, 40);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels.length; channel++) {
      const value = Math.max(-1, Math.min(1, channels[channel][frame]));
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(value * 32768))), 44 + (frame * channels.length + channel) * 2);
    }
  }
  return out;
}
