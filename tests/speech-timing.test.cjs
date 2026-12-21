const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");

const script = buildSync({
  entryPoints: [require.resolve("../src/lib/speechTiming.ts")],
  bundle: true, write: false, format: "cjs", platform: "node",
}).outputFiles[0].text;
const { tightenPauses } = new Function("module", script + "\nreturn module.exports;")({ exports: {} });

// Durations are in milliseconds. Keep each segment aligned to sample boundaries.
function track(rate, ...segments) {
  const lengths = segments.map(([ms]) => Math.round(ms * rate / 1000));
  const pcm = new Float32Array(lengths.reduce((a, b) => a + b, 0));
  let offset = 0;
  segments.forEach(([, value], i) => {
    pcm.fill(value, offset, offset + lengths[i]);
    offset += lengths[i];
  });
  return pcm;
}

for (const rate of [24000, 44100, 48000]) {
  test(`tightens only long gaps at ${rate} Hz and preserves the original PCM`, () => {
    const speech = [[110, -0.54], [155, 0], [310, 0.61], [500, 0], [130, -0.4]];
    const input = track(rate, [230, 0], [200, 0.45], [990, 0], ...speech, [818, 0]);
    const before = input.slice();
    for (const pause of [310, 375, 460]) {
      const result = tightenPauses(input, rate, pause);
      assert.deepEqual(result, track(rate, [50, 0], [200, 0.45], [pause, 0], ...speech, [125, 0]));
      assert.deepEqual(tightenPauses(result, rate, pause), result);
    }
    assert.deepEqual(input, before);
  });
}

test("leaves a breath and an isolated consonant intact even below the speech threshold", () => {
  const rate = 24000;
  for (const soft of [[130, 0.00026], [1, 0.0015]]) {
    const input = track(rate, [80, 0.6], [415, 0], soft, [435, 0], [75, -0.4]);
    assert.deepEqual(tightenPauses(input, rate, 350), input);
  }
});

test("protects soft first and last syllables and quiet recordings", () => {
  const rate = 24000;
  for (const gain of [1, 0.01]) {
    const words = [[95, gain * 0.002], [220, gain * 0.6], [165, gain * -0.003]];
    const input = track(rate, [240, 0], ...words, [830, 0]);
    const output = tightenPauses(input, rate, 350);
    assert.deepEqual(output, track(rate, [50, 0], ...words, [125, 0]));
  }
});

test("fades near-silent noise at cuts without altering voiced samples", () => {
  const rate = 24000;
  const input = track(rate, [250, 0.00005], [130, 0.6], [450, 0.00005], [450, -0.00005], [90, -0.55], [600, -0.00005]);
  const output = tightenPauses(input, rate, 320);
  const join = Math.round(rate * 0.34);
  assert.equal(Math.abs(output[0]), 0);
  assert.equal(Math.abs(output.at(-1)), 0);
  assert.equal(Math.abs(output[join] - output[join - 1]), 0);
  assert.ok(Math.abs(output[join - 20]) < Math.abs(output[join - 100]));
  assert.ok(Math.abs(output[join + 20]) < Math.abs(output[join + 100]));
  assert.equal(output[rate * 0.1], Math.fround(0.6));
  assert.equal(output[Math.round(rate * 0.55)], Math.fround(-0.55));
});

test("no extra padding or edits for empty audio, silence or short pauses", () => {
  const short = track(24000, [20, 0], [40, 0.6], [130, 0], [90, 0.3], [35, 0]);
  for (const audio of [new Float32Array(), new Float32Array(48000), short]) {
    assert.equal(tightenPauses(audio, 24000, 380), audio);
  }
});
