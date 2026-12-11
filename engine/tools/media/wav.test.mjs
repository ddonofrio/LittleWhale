import assert from "node:assert/strict";
import { test } from "node:test";
import { isWav, readWav, wavOf } from "./wav.mjs";

/** A WAV file of one format from its data bytes. */
function wav({ tag, channels, rate, bits, extensible = false }, data) {
  const fmt = Buffer.alloc(extensible ? 40 : 16);
  fmt.writeUInt16LE(extensible ? 0xfffe : tag, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE((rate * channels * bits) / 8, 8);
  fmt.writeUInt16LE((channels * bits) / 8, 12);
  fmt.writeUInt16LE(bits, 14);
  if (extensible) {
    fmt.writeUInt16LE(22, 16);
    fmt.writeUInt16LE(tag, 24);
  }
  const chunk = (name, body) => Buffer.concat([Buffer.from(name, "ascii"), Buffer.from(new Uint32Array([body.length]).buffer), body]);
  const body = Buffer.concat([Buffer.from("WAVE"), chunk("LIST", Buffer.from("abc\0")), chunk("fmt ", fmt), chunk("data", data)]);
  return Buffer.concat([Buffer.from("RIFF"), Buffer.from(new Uint32Array([body.length]).buffer), body]);
}

test("16-bit PCM is read per channel, with its quantization step", () => {
  const audio = readWav(wavOf([[0.5, -0.5], [0.25, 0]], 8000));
  assert.equal(audio.rate, 8000);
  assert.deepEqual(audio.channels.map((channel) => [...channel]), [[0.5, -0.5], [0.25, 0]]);
  assert.equal(audio.step, 2 ** -15);
});

test("8, 24, and 32-bit PCM and 32 and 64-bit float are read, an extensible header too", () => {
  assert.deepEqual([...readWav(wav({ tag: 1, channels: 1, rate: 8000, bits: 8 }, Buffer.from([128, 192, 0]))).channels[0]], [0, 0.5, -1]);
  const pcm24 = Buffer.alloc(3);
  pcm24.writeIntLE(-(2 ** 22), 0, 3);
  assert.deepEqual([...readWav(wav({ tag: 1, channels: 1, rate: 8000, bits: 24 }, pcm24)).channels[0]], [-0.5]);
  const pcm32 = Buffer.alloc(4);
  pcm32.writeInt32LE(2 ** 30);
  assert.deepEqual([...readWav(wav({ tag: 1, channels: 1, rate: 8000, bits: 32, extensible: true }, pcm32)).channels[0]], [0.5]);
  const float = readWav(wav({ tag: 3, channels: 1, rate: 8000, bits: 32 }, Buffer.from(new Float32Array([0.25, 1.5]).buffer)));
  assert.deepEqual([...float.channels[0]], [0.25, 1.5]);
  assert.equal(float.step, 0);
  assert.deepEqual([...readWav(wav({ tag: 3, channels: 1, rate: 8000, bits: 64 }, Buffer.from(new Float64Array([-0.75]).buffer))).channels[0]], [-0.75]);
});

test("a streamed WAV whose data size is unknown is read to the end of the file", () => {
  const file = wavOf([[0.5, 0.5, 0.5]], 8000);
  file.writeUInt32LE(0xffffffff, 40);
  assert.equal(readWav(file).channels[0].length, 3);
});

test("what is not a WAV this reads is refused with a reason", () => {
  assert.equal(isWav(Buffer.from("ID3abc")), false);
  assert.throws(() => readWav(Buffer.from("ID3abcdefghijk")), /not a WAV file/);
  assert.throws(() => readWav(wav({ tag: 2, channels: 1, rate: 8000, bits: 4 }, Buffer.alloc(4))), /are not read here/);
});
