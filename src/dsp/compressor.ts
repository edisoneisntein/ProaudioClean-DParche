import { dbToLinear, linearToDb } from './fft';
import type { CompressorConfig } from './types';

export interface CompressorResult {
  output: Float32Array;
  /** Peak gain reduction in dB (positive magnitude, e.g. 6.4 means -6.4 dB GR) */
  peakGainReductionDb: number;
  /** Average active gain reduction in dB */
  avgGainReductionDb: number;
  /** Effective makeup gain applied in dB */
  appliedMakeupDb: number;
  /** Downsampled gain reduction envelope (<= 0 dB) aligned with waveform */
  gainReductionTimeline: Float32Array;
}

/**
 * Computes static soft-knee gain curve output dB for any input level in dB.
 * Used by both the real-time envelope computer and the interactive Dynamics Transfer Curve plot.
 */
export function computeCompressorOutputDb(
  inputDb: number,
  thresholdDb: number,
  ratio: number,
  kneeDb: number
): number {
  const halfKnee = kneeDb * 0.5;
  const overshoot = inputDb - thresholdDb;

  if (kneeDb <= 0.01) {
    if (overshoot <= 0) return inputDb;
    return thresholdDb + overshoot / ratio;
  }

  if (overshoot <= -halfKnee) {
    return inputDb;
  } else if (overshoot >= halfKnee) {
    return thresholdDb + overshoot / ratio;
  } else {
    // Quadratic soft-knee interpolation (smooth first derivative)
    const x = overshoot + halfKnee;
    return inputDb + ((1 / ratio - 1) * x * x) / (2 * kneeDb);
  }
}

/**
 * Stage 3: Feed-Forward Vocal Dynamics Compressor with Soft Knee, Hybrid RMS/Peak
 * Sidechain Detection, 2ms Lookahead, and Program-Aware Auto Makeup Gain.
 */
export function processCompressor(
  input: Float32Array,
  sampleRate: number,
  config: CompressorConfig
): CompressorResult {
  const n = input.length;
  const timelineLen = 600;
  const gainReductionTimeline = new Float32Array(timelineLen);

  if (!config.enabled) {
    return {
      output: new Float32Array(input),
      peakGainReductionDb: 0,
      avgGainReductionDb: 0,
      appliedMakeupDb: 0,
      gainReductionTimeline,
    };
  }

  const { thresholdDb, ratio, attackMs, releaseMs, kneeDb, autoMakeup, makeupGainDb } = config;

  // Exponential time constants (ballistics)
  const attackCoeff = Math.exp(-1 / Math.max(1, (attackMs / 1000) * sampleRate));
  const releaseCoeff = Math.exp(-1 / Math.max(1, (releaseMs / 1000) * sampleRate));
  const rmsWindowSamples = Math.max(16, Math.round(0.008 * sampleRate)); // 8 ms vocal RMS window
  const rmsCoeff = Math.exp(-1 / rmsWindowSamples);

  // Subtle 2.5 ms lookahead so vocal transients are caught smoothly without hard clipping
  const lookaheadSamples = Math.round(0.0025 * sampleRate);

  const grPerSampleDb = new Float32Array(n);

  let rmsSqEnv = 0;
  let grEnvDb = 0; // <= 0 dB
  let maxGrDb = 0;
  let grActiveSum = 0;
  let grActiveCount = 0;

  for (let i = 0; i < n; i++) {
    // Sidechain reads slightly ahead for transparent transient leveling
    const scIdx = Math.min(n - 1, i + lookaheadSamples);
    const x = input[scIdx];
    const absX = Math.abs(x);

    // Hybrid RMS (75%) + Peak (25%) detector preserves vocal warmth while catching plosives
    rmsSqEnv = rmsCoeff * rmsSqEnv + (1 - rmsCoeff) * (x * x);
    const rmsLevel = Math.sqrt(rmsSqEnv);
    const detectorLinear = 0.72 * rmsLevel + 0.28 * absX;
    const detectorDb = linearToDb(detectorLinear, -96);

    const outDb = computeCompressorOutputDb(detectorDb, thresholdDb, ratio, kneeDb);
    const targetGrDb = Math.min(0, outDb - detectorDb); // <= 0

    // Smooth ballistics in the dB domain (attack when GR deepens, release when recovering)
    if (targetGrDb < grEnvDb) {
      grEnvDb = attackCoeff * grEnvDb + (1 - attackCoeff) * targetGrDb;
    } else {
      grEnvDb = releaseCoeff * grEnvDb + (1 - releaseCoeff) * targetGrDb;
    }

    grPerSampleDb[i] = grEnvDb;

    const absGr = -grEnvDb;
    if (absGr > maxGrDb) maxGrDb = absGr;
    if (absGr > 0.25) {
      grActiveSum += absGr;
      grActiveCount++;
    }
  }

  const avgGainReductionDb = grActiveCount > 0 ? grActiveSum / grActiveCount : 0;

  // Estimate clean auto-makeup gain based on active average reduction
  const appliedMakeupDb = autoMakeup
    ? Math.min(12, avgGainReductionDb * 0.85)
    : makeupGainDb;

  const makeupLinear = dbToLinear(appliedMakeupDb);
  const output = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const gainLinear = dbToLinear(grPerSampleDb[i]) * makeupLinear;
    output[i] = input[i] * gainLinear;
  }

  // Downsample GR curve (keeping the deepest GR per visual bucket)
  const step = n / timelineLen;
  for (let b = 0; b < timelineLen; b++) {
    const start = Math.floor(b * step);
    const end = Math.max(start + 1, Math.floor((b + 1) * step));
    let minGr = 0;
    for (let j = start; j < end && j < n; j++) {
      if (grPerSampleDb[j] < minGr) minGr = grPerSampleDb[j];
    }
    gainReductionTimeline[b] = minGr;
  }

  return {
    output,
    peakGainReductionDb: maxGrDb,
    avgGainReductionDb,
    appliedMakeupDb,
    gainReductionTimeline,
  };
}
