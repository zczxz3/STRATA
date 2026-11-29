import FFT from 'fft.js';

const fftSize = 4096;
const bandCount = 55;
const floorDb = -80;
const windowGain = 4 / fftSize; // Hann window, single-sided amplitude
const taper = Float32Array.from({length: fftSize}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / fftSize));
const db = (power: number) => Math.max(floorDb, Math.min(0, 10 * Math.log10(Math.max(power, 1e-8))));

function curve(levels: Float32Array) {
  const y = (i: number) => +(222 - (levels[i] - floorDb) / -floorDb * 204).toFixed(1);
  const step = 940 / (levels.length - 1);
  let path = 'M0 ' + y(0);
  for (let i = 1; i < levels.length - 1; i++) {
    path += ' Q' + (i * step).toFixed(1) + ' ' + y(i) + ' ' +
      ((i + .5) * step).toFixed(1) + ' ' + ((y(i) + y(i + 1)) / 2).toFixed(1);
  }
  return path + ' T940 ' + y(levels.length - 1);
}

// Analyse decoded PCM at the media playhead. A paused seek and a playing
// frame at the same instant read the same audio, independent of output volume.
export function musicSpectrum(buffer: AudioBuffer) {
  const fft = new FFT(fftSize);
  const input = new Float32Array(fftSize);
  const output = new Float64Array(2 * fftSize);
  const power = new Float32Array(fftSize / 2);
  const channels = Array.from({length: buffer.numberOfChannels}, (_, i) => buffer.getChannelData(i));
  // Octaves have equal width, from 40 Hz to 16 kHz at the analysis sample rate.
  const high = Math.min(16000, buffer.sampleRate / 2);
  const edges = Array.from({length: bandCount + 1}, (_, i) =>
    Math.round(40 * (high / 40) ** (i / bandCount) * fftSize / buffer.sampleRate));
  const mean = new Float32Array(bandCount), peak = new Float32Array(bandCount);
  function analyse(seconds: number) {
    const start = Math.round(seconds * buffer.sampleRate) - fftSize / 2;
    power.fill(0);
    const gain = windowGain ** 2 / channels.length;
    for (const samples of channels) {
      for (let i = 0; i < fftSize; i++) input[i] = (samples[start + i] ?? 0) * taper[i];
      fft.realTransform(output, input);
      for (let i = 0; i < power.length; i++) {
        power[i] += gain * (output[2 * i] ** 2 + output[2 * i + 1] ** 2);
      }
    }
    for (let b = 0; b < bandCount; b++) {
      const lo = Math.min(edges[b], power.length - 1);
      const hi = Math.min(power.length, Math.max(lo + 1, edges[b + 1]));
      let total = 0, max = 0;
      for (let i = lo; i < hi; i++) { total += power[i]; max = Math.max(max, power[i]); }
      mean[b] = total / (hi - lo);
      peak[b] = max;
    }
  }

  function idlePreview() {
    const average = new Float32Array(bandCount), highest = new Float32Array(bandCount);
    const count = Math.max(1, Math.min(64, Math.ceil(buffer.length / fftSize)));
    for (let i=0; i<count; i++) {
      analyse((i+.5)*buffer.duration/count);
      for (let b=0; b<bandCount; b++) {
        average[b]+=mean[b]/count;
        highest[b]=Math.max(highest[b],peak[b]);
      }
    }
    return {energy:curve(average.map(db)),peak:curve(highest.map(db))};
  }
  const energy = new Float32Array(bandCount), crest = new Float32Array(bandCount);
  let preview:ReturnType<typeof idlePreview>|undefined;
  let lastFrame:ReturnType<typeof idlePreview>|undefined;
  let lastTime = -1;
  return {
    get preview() { return preview ??= idlePreview(); },
    frame(time: number, reset: boolean) {
      if (time === lastTime && lastFrame && !reset) return lastFrame;
      analyse(time);
      const dt = time - lastTime;
      const jump = reset || lastTime < 0 || dt < 0 || dt > .35;
      for (let b = 0; b < bandCount; b++) {
        const level = db(mean[b]);
        const weight = jump ? 1 : -Math.expm1(-dt / (level > energy[b] ? .045 : .14));
        energy[b] += (level - energy[b]) * weight;
        const top = db(peak[b]);
        crest[b] = jump ? top : Math.max(top, crest[b] - 18 * dt, energy[b]);
      }
      lastTime = time;
      return lastFrame = { energy: curve(energy), peak: curve(crest) };
    },
  };
}
