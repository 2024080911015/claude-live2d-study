/**
 * Shorten only quiet parts of decoded, mono TTS. The original samples are
 * left intact, so the Web Audio analyser can follow the edited playback.
 */
export function tightenPauses(samples: Float32Array, sampleRate: number, pauseMs: number): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(pauseMs) || pauseMs <= 0) return samples;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (!peak) return samples;

  const ms = (value: number) => Math.round(value * sampleRate / 1000);
  const lead = ms(50), tail = ms(125), threshold = ms(500);
  const pause = Math.max(ms(100), ms(pauseMs));
  const guard = ms(20), frame = Math.max(1, ms(5));
  const cuts: Array<[number, number]> = [];
  let removed = 0;

  // Measure perceived gaps at about -40 dBFS, lowered for quiet recordings.
  // Require much quieter PCM at the splice itself. Peak protects consonants,
  // while short-window energy also catches sustained low-level breaths.
  const voice = Math.min(0.01, peak * 0.015);
  const quietPeak = voice * 0.09;
  const quietPower = (voice * 0.018) ** 2;
  function consider(start: number, end: number) {
    const leading = start === 0;
    const trailing = end === samples.length;
    if (!leading && !trailing && end - start <= threshold) return;
    let from = leading ? 0 : start + (trailing ? tail : Math.floor(pause / 2));
    let to = trailing ? end : end - (leading ? lead : Math.ceil(pause / 2));
    if (to <= from) return;

    const limit = Math.min(end, to + guard);
    for (let i = Math.max(start, from - guard); i < limit; i += frame) {
      const stop = Math.min(i + frame, limit);
      let energy = 0, loudest = 0;
      for (let j = i; j < stop; j++) {
        loudest = Math.max(loudest, Math.abs(samples[j]));
        energy += samples[j] * samples[j];
      }
      if (loudest < quietPeak && energy < quietPower * (stop - i)) continue;
      // Move an edge away from soft speech. A breath inside a phrase is an
      // intentional break, so keep its timing instead of cutting through it.
      if (leading) to = Math.min(to, i - lead);
      else if (trailing) from = Math.max(from, stop + tail);
      else return;
    }
    if (to > from) {
      cuts.push([from, to]);
      removed += to - from;
    }
  }

  let start = 0;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) < voice) continue;
    if (i - start > threshold || start === 0) consider(start, i);
    start = i + 1;
  }
  consider(start, samples.length);
  if (!removed) return samples;

  const output = new Float32Array(samples.length - removed);
  const fade = ms(4);
  let source = 0, dest = 0;
  for (const [from, to] of cuts) {
    output.set(samples.subarray(source, from), dest);
    dest += from - source;
    source = to;
  }
  output.set(samples.subarray(source), dest);

  // Fade the low-level noise floor to zero on both sides of each splice.
  let skipped = 0;
  for (const [from, to] of cuts) {
    const join = from - skipped;
    for (let i = 0; i < fade; i++) {
      const gain = 0.5 - 0.5 * Math.cos(Math.PI * i / fade);
      if (join > i) output[join - 1 - i] *= gain;
      if (join + i < output.length) output[join + i] *= gain;
    }
    skipped += to - from;
  }
  return output;
}
