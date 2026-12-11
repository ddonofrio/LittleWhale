// The expected values are what Unsloth Studio's audio_metrics.py (commit 2453070) gives for the same signals, run
// with numpy: the port must agree with it to the digit it rounds to.
import assert from "node:assert/strict";
import { test } from "node:test";
import { clippedSamples, matchScore, measure, oversampler, soundSpan, words } from "./metrics.mjs";
import { readWav, wavOf } from "./wav.mjs";

const RATE = 48000;
const sine = (f, amp, n, rate = RATE, phase = 0) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate + phase));
/** A signal as Unsloth Studio reads it: written as 16-bit PCM and read back. */
const take = (channels, rate = RATE) => readWav(wavOf(channels, rate));

test("a quiet stereo sine measures as Unsloth Studio measures it", () => {
  assert.deepEqual(measure(take([sine(1000, 0.1, RATE * 2), sine(1000, 0.1, RATE * 2, RATE, 0.5)])), {
    duration_s: 2, sample_rate: 48000, channels: 2, integrated_lufs: -19.99, true_peak_dbtp: -20, clipped_samples: 0, clipping_ratio: 0, speech_start_s: 0, speech_end_s: 2,
  });
});

test("an overdriven sine counts its clipped samples and a true peak over full scale", () => {
  const clipped = sine(220, 1.5, RATE).map((value) => Math.max(-1, Math.min(1, value)));
  assert.deepEqual(measure(take([clipped])), {
    duration_s: 1, sample_rate: 48000, channels: 1, integrated_lufs: -2.43, true_peak_dbtp: 0.03, clipped_samples: 25720, clipping_ratio: 0.535833, speech_start_s: 0, speech_end_s: 1,
  });
});

test("a burst in silence is found where it is", () => {
  const burst = new Float32Array(RATE * 3);
  burst.set(sine(440, 0.5, RATE), RATE);
  assert.deepEqual(measure(take([burst])), {
    duration_s: 3, sample_rate: 48000, channels: 1, integrated_lufs: -10.85, true_peak_dbtp: -6.02, clipped_samples: 0, clipping_ratio: 0, speech_start_s: 1, speech_end_s: 2,
  });
});

test("a mix at another rate measures as Unsloth Studio measures it", () => {
  const rate = 22050;
  const mix = sine(60, 0.3, rate * 1.5).map((value, i) => value + 0.2 * Math.sin(i * 0.7));
  assert.deepEqual(measure(take([mix], rate)), {
    duration_s: 1.5, sample_rate: 22050, channels: 1, integrated_lufs: -13.57, true_peak_dbtp: -6.02, clipped_samples: 0, clipping_ratio: 0, speech_start_s: 0, speech_end_s: 1.5,
  });
});

test("silence has no loudness, no peak, and no span", () => {
  const silence = measure({ channels: [new Float32Array(RATE)], rate: RATE });
  assert.equal(silence.integrated_lufs, null);
  assert.equal(silence.true_peak_dbtp, null);
  assert.equal(silence.speech_start_s, null);
  assert.equal(soundSpan([new Float32Array(0)], RATE), null);
  assert.equal(measure({ channels: [sine(100, 0.5, 100)], rate: RATE }).integrated_lufs, null, "shorter than one block");
});

test("a run of full-scale samples reached smoothly is not clipping; one reached by a jump is", () => {
  assert.equal(clippedSamples([Float32Array.from([0, 0.5, 1, 1, 1, 0.5, 0])], 0), 3);
  assert.equal(clippedSamples([Float32Array.from([0, 1, 1, 0])], 0), 0, "two samples are no run");
  assert.equal(clippedSamples([Float32Array.from([1, 1, 1])], 0), 3, "a whole channel counts");
});

test("the oversampler has four phases of twelve taps summing to one each, about", () => {
  const phases = oversampler();
  assert.equal(phases.length, 4);
  for (const taps of phases) {
    assert.equal(taps.length, 12);
    assert.ok(Math.abs(taps.reduce((sum, tap) => sum + tap, 0) - 1) < 0.01);
  }
});

test("words are folded, without punctuation, and unspaced scripts count per character", () => {
  assert.deepEqual(words("Hello, World! Don't"), ["hello", "world", "dont"]);
  assert.deepEqual(words("我爱你"), ["我", "爱", "你"]);
});

test("the match score is one minus the word error rate, as Unsloth Studio computes it", () => {
  assert.equal(matchScore("Hello, world! Don't stop.", "hello world dont stop"), 1);
  assert.equal(matchScore("the cat sat", "the bat sat on"), 0.3333);
  assert.equal(matchScore("我爱你", "我你"), 0.6667);
  assert.equal(matchScore("", ""), 1);
  assert.equal(matchScore("", "x"), 0);
  assert.equal(matchScore("x", ""), 0);
});
