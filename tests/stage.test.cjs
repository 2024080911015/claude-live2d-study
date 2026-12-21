const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");
const rig = require("../public/assets/rig_metadata.json");

function load(source) {
  const script = buildSync({
    entryPoints: [require.resolve("../src/lib/" + source + ".ts")],
    bundle: true, write: false, platform: "node", format: "cjs",
  }).outputFiles[0].text;
  return new Function("module", script + "\nreturn module.exports;")({ exports: {} });
}
const { ClaudePose, PoseMesh } = load("pose");
const { deliveryFor, syllables } = load("prosody");
const tuning = { breath: 0, head: 1, gaze: 1 };

test("contacts track the deformed head and ignore empty space", () => {
  const mesh = new PoseMesh(rig);
  const pose = new ClaudePose();
  const anchor = { x: 0, y: 0 };
  for (const direction of [-1, 0, 1]) {
    const pointer = { x: direction, y: -direction };
    for (let i = 0; i < 60; i++) {
      mesh.update(pose.update(1 / 60, i / 60, pointer, tuning, "thinking", false), anchor);
    }
    const { x, y } = anchor;
    assert.equal(mesh.hitTest(x, y - 0.11), "head");
    assert.equal(mesh.hitTest(x - 0.06, y), "leftCheek");
    assert.equal(mesh.hitTest(x + 0.06, y), "rightCheek");
    assert.equal(mesh.hitTest(0.63, 0.37), "shoulder");
    assert.equal(mesh.hitTest(0.1, 0.12), null);
  }
});

test("a press shorter than a frame is visible, then springs back", () => {
  for (const fps of [20, 60, 120]) {
    const pose = new ClaudePose();
    pose.touch("head", 0, 0);
    pose.touch(null, 0, 0);
    const frame = i => pose.update(1 / fps, i / fps, { x: 0, y: 0 }, tuning, "neutral", false);
    const frames = Array.from({ length: fps * 2 }, (_, i) => frame(i));
    assert.ok(Math.max(...frames.map(p => p.pat)) > 0.6);
    assert.ok(Math.abs(frames.at(-1).pat) < 0.001);
  }
});

test("voice delivery varies with expression and protects question endings", () => {
  const options = { rate: 1, pitch: 1, delivery: "natural" };
  const happy = deliveryFor("来たの？", "happy", options);
  const shy = deliveryFor("えっと……。", "shy", options);
  assert.ok(happy.rate > shy.rate && happy.pause < shy.pause);
  assert.ok(happy.question);
  assert.equal(shy.text, "えっと…");
  const beats = syllables("ほら、ここ。", 1, 320);
  assert.equal(beats[2].amplitude, 0);
  assert.equal(beats.at(-1).end - beats.at(-1).start, 320);
});
