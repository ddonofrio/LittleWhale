// Measuring a take: duration, integrated loudness (ITU-R BS.1770-4), true peak, clipping, and the span that holds
// sound, and a word match against the text it should say. Pure functions over samples.
//
// Ported from Unsloth Studio, vendor/unsloth/studio/backend/core/inference/audio_metrics.py (commit 2453070,
// AGPL-3.0): the same constants, gates, filters, and rules. Unsloth Studio walks long takes in chunks with numpy
// and applies the K-weighting as a one-second impulse response by FFT; here the same two biquads run as a recursion
// sample by sample, which differs from the truncated response only below float precision, and every take is read whole.

// BS.1770 gating: 400 ms blocks with 75% overlap, an absolute gate at -70 LUFS and a relative gate 10 LU below the ungated mean.
const BLOCK_S = 0.4;
const HOP_S = 0.1;
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = 10;
// 3+ identical full-scale samples reached or left by a jump no smooth peak makes; step capped at CLIP_STEP_MAX so
// 8-bit steps cannot hide overdrive; CLIP_LEVEL 0.99 lets 127/128 count.
const CLIP_LEVEL = 0.99;
const CLIP_RUN = 3;
const CLIP_EDGE = 2;
const CLIP_STEP_MAX = 2 ** -13;
// Sound span: 20 ms frames louder than 40 dB under the loudest frame, never below -60 dBFS.
const FRAME_S = 0.02;
const SPAN_RANGE_DB = 40;
const SPAN_FLOOR_DB = -60;
// True peak: 4x oversampling with a Kaiser-windowed sinc of 12 taps a phase (BS.1770 Annex 2).
const OVERSAMPLE = 4;
const TAPS_PER_PHASE = 12;
const KAISER_BETA = 8;
// Alignment compares every expected word with every heard word; past this many pairs, no score.
const MATCH_MAX_PAIRS = 50_000_000;

/** `round(value, digits)` as Python rounds a float for display. */
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * The two K-weighting stages (high shelf, then RLB high-pass) at a rate, from the BS.1770 analog prototypes.
 * @param {number} rate
 * @returns {{ b: number[], a: number[] }[]}
 */
export function kWeighting(rate) {
  const stages = [];
  // Stage 1: high shelf, +4 dB above about 1.7 kHz.
  let f0 = 1681.974450955533;
  const gainDb = 3.999843853973347;
  let q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / rate);
  const vh = 10 ** (gainDb / 20);
  const vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  stages.push({
    b: [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0],
    a: [1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0],
  });
  // Stage 2: second-order high-pass at about 38 Hz.
  f0 = 38.13547087602444;
  q = 0.5003270373238773;
  k = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + k / q + k * k;
  stages.push({ b: [1, -2, 1], a: [1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0] });
  return stages;
}

/** A channel run through the K-weighting filter, in float64. */
function weighted(samples, stages) {
  let x = Float64Array.from(samples);
  for (const { b, a } of stages) {
    const y = new Float64Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const xi = x[i];
      const yi = b[0] * xi + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = yi;
      y[i] = yi;
    }
    x = y;
  }
  return x;
}

/**
 * Gated integrated loudness in LUFS, or null when every block sits under the absolute gate (silence, or shorter
 * than one block).
 * @param {Float32Array[]} channels
 * @param {number} rate
 * @returns {number | null}
 */
export function integratedLoudness(channels, rate) {
  const frames = channels[0]?.length ?? 0;
  const block = Math.round(BLOCK_S * rate);
  const hop = Math.max(Math.round(HOP_S * rate), 1);
  if (frames < block || block <= 0) return null;
  const count = 1 + Math.floor((frames - block) / hop);
  const powers = new Float64Array(count);
  const stages = kWeighting(rate);
  for (const channel of channels) {
    const filtered = weighted(channel, stages);
    // sums[i]: the energy of the first i filtered samples.
    const sums = new Float64Array(frames + 1);
    for (let i = 0; i < frames; i++) sums[i + 1] = sums[i] + filtered[i] * filtered[i];
    // Channel weights are 1.0 for mono, L, R and C.
    for (let j = 0; j < count; j++) powers[j] += (sums[j * hop + block] - sums[j * hop]) / block;
  }
  const loudness = (power) => -0.691 + 10 * Math.log10(power);
  let kept = [...powers].filter((power) => loudness(power) > ABSOLUTE_GATE);
  if (!kept.length) return null;
  const relative = loudness(mean(kept)) - RELATIVE_GATE;
  kept = kept.filter((power) => loudness(power) > relative);
  if (!kept.length) return null;
  return loudness(mean(kept));
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The modified Bessel function of the first kind, order 0, as a series. */
function besselI0(x) {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 64; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

/**
 * The interpolation filter of the true-peak meter, by phase: a windowed sinc (numpy's `sinc` and `kaiser`).
 * @returns {number[][]}  OVERSAMPLE phases of TAPS_PER_PHASE taps
 */
export function oversampler() {
  const length = OVERSAMPLE * TAPS_PER_PHASE;
  const taps = Array.from({ length }, (_, i) => {
    const n = i - (length - 1) / 2;
    const x = n / OVERSAMPLE;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const kaiser = besselI0(KAISER_BETA * Math.sqrt(1 - ((2 * i) / (length - 1) - 1) ** 2)) / besselI0(KAISER_BETA);
    return sinc * kaiser;
  });
  const total = taps.reduce((sum, tap) => sum + tap, 0);
  const scaled = taps.map((tap) => (tap * OVERSAMPLE) / total);
  // numpy's reshape(taps_per_phase, factor).T: phase p holds taps p, p + factor, p + 2 factor, …
  return Array.from({ length: OVERSAMPLE }, (_, phase) => Array.from({ length: TAPS_PER_PHASE }, (_, k) => scaled[k * OVERSAMPLE + phase]));
}

/**
 * The largest absolute sample after 4x oversampling (BS.1770 Annex 2), linear.
 * @param {Float32Array[]} channels
 * @returns {number}
 */
export function truePeak(channels) {
  const phases = oversampler();
  const length = TAPS_PER_PHASE;
  // numpy's convolve "same" reads input i - before .. i + after.
  const after = Math.floor((length - 1) / 2);
  const before = length - 1 - after;
  let peak = 0;
  for (const x of channels) {
    const n = x.length;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
    const at = (i) => (i >= 0 && i < n ? x[i] : 0);
    for (const taps of phases) {
      // convolve(window, taps, "valid")[j] = sum taps[k] * window[j + length - 1 - k], window[i] = x[i - before].
      for (let j = 0; j < n; j++) {
        let sum = 0;
        for (let k = 0; k < length; k++) sum += taps[k] * at(j + length - 1 - k - before);
        const value = Math.abs(sum);
        if (value > peak) peak = value;
      }
    }
  }
  return peak;
}

/**
 * Samples in identical full-scale runs of at least CLIP_RUN per channel, reached or left more steeply than a smooth
 * peak could.
 * @param {Float32Array[]} channels
 * @param {number} step  the quantization step of the PCM the samples came from (0 for float)
 * @returns {number}
 */
export function clippedSamples(channels, step = 0) {
  let total = 0;
  for (const x of channels) {
    let first = -1;
    for (let i = 0; i <= x.length; i++) {
      const rail = i < x.length && Math.abs(x[i]) >= CLIP_LEVEL;
      const continues = rail && first >= 0 && x[i] === x[i - 1];
      if (continues) continue;
      if (first >= 0) total += steep(x, first, i - first, step);
      first = rail ? i : -1;
    }
  }
  return total;
}

/** The run's length when it is long enough and reached or left too steeply, else 0. */
function steep(x, first, length, step) {
  if (length < CLIP_RUN) return 0;
  const last = first + length - 1;
  const top = x[first];
  // The larger jump onto or off the run; -1 at an audio end; a full-channel run counts.
  const into = first > 0 ? Math.abs(top - x[first - 1]) : -1;
  const out = last < x.length - 1 ? Math.abs(top - x[last + 1]) : -1;
  const edge = Math.max(into, out);
  const limit = CLIP_EDGE * Math.min(step, CLIP_STEP_MAX) * ((length + 1) / (length - 1)) ** 2;
  return edge > limit || edge < 0 ? length : 0;
}

/**
 * `[start_s, end_s]` of the part that holds sound, or null for silence.
 * @param {Float32Array[]} channels
 * @param {number} rate
 * @returns {[number, number] | null}
 */
export function soundSpan(channels, rate) {
  if (rate <= 0) return null;
  const frame = Math.max(Math.floor(rate * FRAME_S), 1);
  const total = channels[0]?.length ?? 0;
  const count = Math.ceil(total / frame);
  if (!count) return null;
  // Energy over every channel, so channels in opposite phase do not cancel out; the last, shorter frame counts too.
  const rms = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    const start = f * frame;
    const stop = Math.min(start + frame, total);
    let sum = 0;
    for (const channel of channels) for (let i = start; i < stop; i++) sum += channel[i] * channel[i];
    rms[f] = Math.sqrt(sum / ((stop - start) * channels.length));
  }
  const loudest = Math.max(...rms);
  if (loudest <= 0) return null;
  const floor = Math.max(20 * Math.log10(loudest) - SPAN_RANGE_DB, SPAN_FLOOR_DB);
  let first = -1;
  let last = -1;
  for (let f = 0; f < count; f++) {
    if (20 * Math.log10(rms[f]) > floor) {
      if (first < 0) first = f;
      last = f;
    }
  }
  if (first < 0) return null;
  const end = Math.min((last + 1) * frame, total);
  return [round((first * frame) / rate, 3), round(end / rate, 3)];
}

/** A linear level in dB, or null for silence. */
const db = (value) => (value > 0 ? round(20 * Math.log10(value), 2) : null);

/**
 * The metrics of a take: Unsloth Studio's `measure`, with its field names.
 * @param {{ channels: Float32Array[], rate: number, step?: number }} audio
 * @returns {{ duration_s: number, sample_rate: number, channels: number, integrated_lufs: number | null, true_peak_dbtp: number | null,
 *   clipped_samples: number, clipping_ratio: number, speech_start_s: number | null, speech_end_s: number | null }}
 */
export function measure({ channels, rate, step = 0 }) {
  const frames = channels[0]?.length ?? 0;
  const lufs = integratedLoudness(channels, rate);
  const clipped = clippedSamples(channels, step);
  const span = soundSpan(channels, rate);
  const size = frames * channels.length;
  return {
    duration_s: round(rate ? frames / rate : 0, 3),
    sample_rate: rate,
    channels: channels.length,
    integrated_lufs: lufs === null ? null : round(lufs, 2),
    true_peak_dbtp: db(truePeak(channels)),
    clipped_samples: clipped,
    clipping_ratio: size ? round(clipped / size, 6) : 0,
    speech_start_s: span ? span[0] : null,
    speech_end_s: span ? span[1] : null,
  };
}

// Scripts written without spaces between words: each character counts as a word.
const UNSPACED = /[฀-๿぀-ヿ㐀-䶿一-鿿豈-﫿]/gu;

/**
 * A text's words as the match compares them: folded, without punctuation and symbols, "don't" and "dont" one word.
 * @param {string} text
 * @returns {string[]}
 */
export function words(text) {
  let folded = String(text ?? "").normalize("NFKC").toLowerCase().replace(/ß/g, "ss");
  folded = folded.replace(/(?<=[\p{L}\p{N}_])['’](?=[\p{L}\p{N}_])/gu, "");
  folded = folded.replace(/[\p{P}\p{S}]/gu, " ");
  return folded.replace(UNSPACED, (match) => ` ${match} `).split(/\s+/).filter(Boolean);
}

/**
 * One minus the word error rate after normalisation, floored at 0; null when the texts are too long to align.
 * @param {string} expected
 * @param {string} heard
 * @returns {number | null}
 */
export function matchScore(expected, heard) {
  const ref = words(expected);
  const hyp = words(heard);
  if (!ref.length) return hyp.length ? 0 : 1;
  if (!hyp.length) return 0;
  if (ref.length * hyp.length > MATCH_MAX_PAIRS) return null;
  let previous = Array.from({ length: hyp.length + 1 }, (_, j) => j);
  for (let i = 1; i <= ref.length; i++) {
    const current = [i];
    for (let j = 1; j <= hyp.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (hyp[j - 1] === ref[i - 1] ? 0 : 1));
    }
    previous = current;
  }
  return round(Math.max(0, 1 - previous[hyp.length] / ref.length), 4);
}
