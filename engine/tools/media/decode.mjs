// Reading an audio file's samples for analyze_audio: a WAV file is read by wav.mjs; any other format is decoded by
// the machine's ffmpeg, when it has one, into a float WAV that wav.mjs reads. Unsloth Studio decodes compressed audio
// with torchaudio; the engine adds no package, so it uses the program when the machine has it. Decoding stops at
// DECODE_MAX_SECONDS, like Unsloth Studio's decoded-length cap.
import { spawn } from "node:child_process";
import { isWav, readWav } from "./wav.mjs";

/** The longest stretch of a compressed file decoded, in seconds: an hour, which keeps the samples under 1.4 GB. */
export const DECODE_MAX_SECONDS = 3600;

/**
 * The samples of an audio file's bytes.
 * @param {Buffer} bytes
 * @param {{ file: string, ffmpeg: string | null, signal?: AbortSignal }} options  `ffmpeg`: the program to decode
 *   with, or null when the machine has none
 * @returns {Promise<{ channels: Float32Array[], rate: number, step: number } | { problem: "needs-decoder" } | { problem: "undecodable", why: string }>}
 */
export async function decodeAudio(bytes, { file, ffmpeg, signal }) {
  if (isWav(bytes)) {
    try {
      return readWav(bytes);
    } catch (error) {
      return { problem: "undecodable", why: String(error?.message ?? error) };
    }
  }
  if (!ffmpeg) return { problem: "needs-decoder" };
  const decoded = await run(ffmpeg, ["-v", "error", "-nostdin", "-i", file, "-t", String(DECODE_MAX_SECONDS), "-f", "wav", "-acodec", "pcm_f32le", "pipe:1"], signal);
  if (decoded.code !== 0 || !decoded.stdout.length) return { problem: "undecodable", why: decoded.stderr.trim().split("\n").pop() || "ffmpeg could not decode it" };
  try {
    return readWav(decoded.stdout);
  } catch (error) {
    return { problem: "undecodable", why: String(error?.message ?? error) };
  }
}

/** Run a program and collect what it writes. */
function run(program, args, signal) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], signal });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", (error) => resolve({ code: -1, stdout: Buffer.alloc(0), stderr: String(error?.message ?? error) }));
    child.on("close", (code) => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString("utf8") }));
  });
}
