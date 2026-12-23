import type { CorrectiveEqConfig } from './types';

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Audio EQ Cookbook (Robert Bristow-Johnson) biquad design equations.
 * Normalized so a0 = 1.
 */
function designHighPass(freq: number, sampleRate: number, q = Math.SQRT1_2): BiquadCoeffs {
  const clampedFreq = Math.min(sampleRate * 0.45, Math.max(20, freq));
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  const a0 = 1 + alpha;
  return {
    b0: ((1 + cosW0) / 2) / a0,
    b1: -(1 + cosW0) / a0,
    b2: ((1 + cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function designLowPass(freq: number, sampleRate: number, q = Math.SQRT1_2): BiquadCoeffs {
  const clampedFreq = Math.min(sampleRate * 0.48, Math.max(1000, freq));
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  const a0 = 1 + alpha;
  return {
    b0: ((1 - cosW0) / 2) / a0,
    b1: (1 - cosW0) / a0,
    b2: ((1 - cosW0) / 2) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function designNotch(freq: number, sampleRate: number, q = 18): BiquadCoeffs {
  const clampedFreq = Math.min(sampleRate * 0.45, Math.max(20, freq));
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  const a0 = 1 + alpha;
  return {
    b0: 1 / a0,
    b1: (-2 * cosW0) / a0,
    b2: 1 / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function designPeaking(
  freq: number,
  sampleRate: number,
  gainDb: number,
  q: number
): BiquadCoeffs {
  const clampedFreq = Math.min(sampleRate * 0.45, Math.max(20, freq));
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cosW0) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

/** Builds the complete cascade of corrective EQ biquads */
export function buildCorrectiveEqFilters(
  config: CorrectiveEqConfig,
  sampleRate: number
): BiquadCoeffs[] {
  if (!config.enabled) return [];

  const filters: BiquadCoeffs[] = [];

  // 1. 4th-order Butterworth High-Pass Filter (24 dB/oct) for rumble & plosive control
  // Butterworth 4th order Q values: 0.5411961 and 1.3065630
  if (config.hpfFreq > 22) {
    filters.push(designHighPass(config.hpfFreq, sampleRate, 0.5411961));
    filters.push(designHighPass(config.hpfFreq, sampleRate, 1.306563));
  }

  // 2. Surgical AC Mains Hum Eliminator (fundamental + 2nd & 3rd harmonics)
  if (config.humFreq !== 'off') {
    const baseHz = config.humFreq === '50' ? 50 : 60;
    filters.push(designNotch(baseHz, sampleRate, 20));
    filters.push(designNotch(baseHz * 2, sampleRate, 22));
    filters.push(designNotch(baseHz * 3, sampleRate, 24));
  }

  // 3. Mud / Boxy Room Resonance Cut (200 - 400 Hz)
  if (Math.abs(config.mudGainDb) > 0.05) {
    filters.push(designPeaking(config.mudFreq, sampleRate, config.mudGainDb, 1.7));
  }

  // 4. Vocal Clarity & Intelligibility Presence Lift (2.5 - 4.5 kHz)
  if (Math.abs(config.presenceGainDb) > 0.05) {
    filters.push(designPeaking(config.presenceFreq, sampleRate, config.presenceGainDb, 1.35));
  }

  // 5. Sibilance / Harshness Control (6.8 kHz)
  if (Math.abs(config.deEssGainDb) > 0.05) {
    filters.push(designPeaking(6800, sampleRate, config.deEssGainDb, 2.4));
  }

  // 6. Smooth Ultrasonic Low-Pass Filter to trim out-of-band hiss
  if (config.lpfFreq < 19800) {
    filters.push(designLowPass(config.lpfFreq, sampleRate, Math.SQRT1_2));
  }

  return filters;
}

/** Applies a single biquad filter using Direct Form II Transposed in Float64 */
function applyBiquadInPlace(data: Float64Array, c: BiquadCoeffs): void {
  let z1 = 0;
  let z2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    data[i] = y;
  }
}

/** Stage 2: Execute Corrective EQ cascade on mono signal */
export function processCorrectiveEq(
  input: Float32Array,
  sampleRate: number,
  config: CorrectiveEqConfig
): { output: Float32Array; activeBands: number } {
  const filters = buildCorrectiveEqFilters(config, sampleRate);
  if (filters.length === 0) {
    return { output: new Float32Array(input), activeBands: 0 };
  }

  const work = new Float64Array(input.length);
  for (let i = 0; i < input.length; i++) {
    work[i] = input[i];
  }

  for (const f of filters) {
    applyBiquadInPlace(work, f);
  }

  const output = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    output[i] = work[i];
  }

  return { output, activeBands: filters.length };
}

/**
 * Exact magnitude frequency response |H(e^{jw})| in dB across an array of frequencies
 * Used to plot the real-time Bode curve on the EQ canvas.
 */
export function computeEqMagnitudeResponseDb(
  config: CorrectiveEqConfig,
  sampleRate: number,
  frequenciesHz: Float32Array
): Float32Array {
  const filters = buildCorrectiveEqFilters(config, sampleRate);
  const responseDb = new Float32Array(frequenciesHz.length);

  if (filters.length === 0) return responseDb;

  for (let i = 0; i < frequenciesHz.length; i++) {
    const w = (2 * Math.PI * frequenciesHz[i]) / sampleRate;
    const cosW = Math.cos(w);
    const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w);
    const sin2W = Math.sin(2 * w);

    let totalMagSq = 1.0;

    for (let j = 0; j < filters.length; j++) {
      const { b0, b1, b2, a1, a2 } = filters[j];
      const numRe = b0 + b1 * cosW + b2 * cos2W;
      const numIm = -(b1 * sinW + b2 * sin2W);
      const denRe = 1 + a1 * cosW + a2 * cos2W;
      const denIm = -(a1 * sinW + a2 * sin2W);

      const numSq = numRe * numRe + numIm * numIm;
      const denSq = denRe * denRe + denIm * denIm + 1e-18;
      totalMagSq *= numSq / denSq;
    }

    responseDb[i] = Math.max(-42, Math.min(24, 10 * Math.log10(totalMagSq + 1e-18)));
  }

  return responseDb;
}
