import { dbToLinear, linearToDb } from './fft';
import type { AudioMetrics, LoudnessConfig } from './types';

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Exact ITU-R BS.1770-4 K-Weighting Filter Cascade:
 * Stage 1: Acoustic head-effect pre-filter (+4 dB high-shelf around 1681.97 Hz)
 * Stage 2: RLB (Revised Low-Frequency B-curve) 2nd-order high-pass at ~38.13 Hz
 * Derived via bilinear transform for arbitrary sample rates (44.1k, 48k, 96k, etc.).
 */
function buildKWeightingFilters(sampleRate: number): [Biquad, Biquad] {
  // Stage 1: High-shelf (+3.999843853973347 dB, fc = 1681.974450955533 Hz, Q = 0.7071752369554196)
  const f0Shelf = 1681.974450955533;
  const G = 3.999843853973347;
  const QShelf = 0.7071752369554196;
  const K1 = Math.tan((Math.PI * f0Shelf) / sampleRate);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0_1 = 1 + K1 / QShelf + K1 * K1;
  const stage1: Biquad = {
    b0: (Vh + (Vb * K1) / QShelf + K1 * K1) / a0_1,
    b1: (2 * (K1 * K1 - Vh)) / a0_1,
    b2: (Vh - (Vb * K1) / QShelf + K1 * K1) / a0_1,
    a1: (2 * (K1 * K1 - 1)) / a0_1,
    a2: (1 - K1 / QShelf + K1 * K1) / a0_1,
  };

  // Stage 2: RLB High-pass (fc = 38.13547087602444 Hz, Q = 0.5003270373238773)
  const f0Hp = 38.13547087602444;
  const QHp = 0.5003270373238773;
  const K2 = Math.tan((Math.PI * f0Hp) / sampleRate);
  const a0_2 = 1 + K2 / QHp + K2 * K2;
  const stage2: Biquad = {
    b0: 1 / a0_2,
    b1: -2 / a0_2,
    b2: 1 / a0_2,
    a1: (2 * (K2 * K2 - 1)) / a0_2,
    a2: (1 - K2 / QHp + K2 * K2) / a0_2,
  };

  return [stage1, stage2];
}

function filterBiquad(input: Float32Array, f: Biquad): Float64Array {
  const out = new Float64Array(input.length);
  let z1 = 0;
  let z2 = 0;
  const { b0, b1, b2, a1, a2 } = f;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

function filterBiquadInPlace(data: Float64Array, f: Biquad): void {
  let z1 = 0;
  let z2 = 0;
  const { b0, b1, b2, a1, a2 } = f;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    data[i] = y;
  }
}

/**
 * 4x Cubic Catmull-Rom Oversampled True Peak Measurement (ITU-R BS.1770-4 approximation)
 * Catches inter-sample peaks (ISP) that standard sample-peak meters miss.
 */
export function measureTruePeakLinear(signal: Float32Array): number {
  const n = signal.length;
  if (n === 0) return 0;
  let maxPeak = 0;

  for (let i = 0; i < n; i++) {
    const absVal = Math.abs(signal[i]);
    if (absVal > maxPeak) maxPeak = absVal;

    if (i >= 1 && i < n - 2) {
      const y0 = signal[i - 1];
      const y1 = signal[i];
      const y2 = signal[i + 1];
      const y3 = signal[i + 2];

      // Evaluate 3 inter-sample points at t = 0.25, 0.5, 0.75
      for (let step = 1; step <= 3; step++) {
        const t = step * 0.25;
        const t2 = t * t;
        const t3 = t2 * t;
        const interp =
          0.5 *
          (2 * y1 +
            (-y0 + y2) * t +
            (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 +
            (-y0 + 3 * y1 - 3 * y2 + y3) * t3);
        const absInterp = Math.abs(interp);
        if (absInterp > maxPeak) maxPeak = absInterp;
      }
    }
  }

  return maxPeak;
}

/**
 * Comprehensive ITU-R BS.1770-4 / EBU R128 Audio Metering:
 * Integrated Loudness (LUFS), Loudness Range (LRA), True Peak (dBTP),
 * RMS (dBFS), Estimated Noise Floor (dBFS), and Crest Factor (dB).
 */
export function analyzeAudioMetrics(
  signal: Float32Array,
  sampleRate: number
): AudioMetrics {
  const n = signal.length;
  if (n === 0) {
    return {
      integratedLufs: -70,
      truePeakDb: -120,
      rmsDb: -120,
      lraLu: 0,
      noiseFloorDb: -96,
      crestFactorDb: 0,
    };
  }

  // 1. K-Weighted signal
  const [stage1, stage2] = buildKWeightingFilters(sampleRate);
  const kWeighted = filterBiquad(signal, stage1);
  filterBiquadInPlace(kWeighted, stage2);

  // 2. 400 ms gating blocks with 75% overlap (100 ms hop) per ITU-R BS.1770-4
  const blockSamples = Math.max(64, Math.round(0.4 * sampleRate));
  const hopSamples = Math.max(16, Math.round(0.1 * sampleRate));
  const blockLoudnesses: { meanSq: number; lufs: number }[] = [];

  for (let start = 0; start + blockSamples <= n; start += hopSamples) {
    let sumSq = 0;
    for (let i = start; i < start + blockSamples; i++) {
      const v = kWeighted[i];
      sumSq += v * v;
    }
    const meanSq = sumSq / blockSamples;
    const lufs = -0.691 + 10 * Math.log10(meanSq + 1e-12);
    blockLoudnesses.push({ meanSq, lufs });
  }

  // Fallback for very short clips (< 400 ms)
  if (blockLoudnesses.length === 0) {
    let sumSq = 0;
    for (let i = 0; i < n; i++) sumSq += kWeighted[i] * kWeighted[i];
    const meanSq = sumSq / n;
    blockLoudnesses.push({
      meanSq,
      lufs: -0.691 + 10 * Math.log10(meanSq + 1e-12),
    });
  }

  // Absolute gate at -70 LUFS
  const aboveAbsGate = blockLoudnesses.filter((b) => b.lufs > -70);
  let integratedLufs = -70;

  if (aboveAbsGate.length > 0) {
    const ungatedMean =
      aboveAbsGate.reduce((acc, b) => acc + b.meanSq, 0) / aboveAbsGate.length;
    const relativeThreshold = -0.691 + 10 * Math.log10(ungatedMean + 1e-12) - 10.0;
    const aboveRelGate = aboveAbsGate.filter((b) => b.lufs >= relativeThreshold);
    const finalBlocks = aboveRelGate.length > 0 ? aboveRelGate : aboveAbsGate;
    const gatedMean =
      finalBlocks.reduce((acc, b) => acc + b.meanSq, 0) / finalBlocks.length;
    integratedLufs = Math.max(-70, -0.691 + 10 * Math.log10(gatedMean + 1e-12));
  }

  // 3. Loudness Range (LRA, EBU Tech 3342 style 10th to 95th percentile of gated blocks)
  let lraLu = 0;
  if (aboveAbsGate.length >= 4) {
    const sortedLufs = aboveAbsGate.map((b) => b.lufs).sort((a, b) => a - b);
    const p10 = sortedLufs[Math.floor(sortedLufs.length * 0.1)];
    const p95 = sortedLufs[Math.min(sortedLufs.length - 1, Math.floor(sortedLufs.length * 0.95))];
    lraLu = Math.max(0, p95 - p10);
  }

  // 4. Overall RMS & Short-window (50ms) Noise Floor Estimate (10th percentile RMS)
  let totalSq = 0;
  for (let i = 0; i < n; i++) {
    totalSq += signal[i] * signal[i];
  }
  const rmsDb = linearToDb(Math.sqrt(totalSq / n), -100);

  const win50ms = Math.max(32, Math.round(0.05 * sampleRate));
  const frameRmsDb: number[] = [];
  for (let start = 0; start + win50ms <= n; start += win50ms) {
    let sSq = 0;
    for (let i = start; i < start + win50ms; i++) {
      sSq += signal[i] * signal[i];
    }
    const val = Math.sqrt(sSq / win50ms);
    if (val > 1e-7) {
      frameRmsDb.push(linearToDb(val, -100));
    }
  }
  frameRmsDb.sort((a, b) => a - b);
  const noiseFloorDb =
    frameRmsDb.length > 0
      ? frameRmsDb[Math.floor(frameRmsDb.length * 0.12)]
      : -96;

  // 5. 4x Oversampled True Peak
  const truePeakLin = measureTruePeakLinear(signal);
  const truePeakDb = linearToDb(truePeakLin, -120);
  const crestFactorDb = Math.max(0, truePeakDb - rmsDb);

  return {
    integratedLufs,
    truePeakDb,
    rmsDb,
    lraLu,
    noiseFloorDb,
    crestFactorDb,
  };
}

/**
 * Stage 4: Professional Loudness Normalization (LUFS) + Lookahead True Peak Brickwall Limiter.
 * Brings integrated loudness accurately to targetLufs while strictly respecting truePeakCeilingDb.
 */
export function processLoudnessNormalization(
  input: Float32Array,
  sampleRate: number,
  config: LoudnessConfig
): {
  output: Float32Array;
  appliedGainDb: number;
  maxLimiterAttenDb: number;
} {
  const n = input.length;
  if (!config.enabled || n === 0) {
    return {
      output: new Float32Array(input),
      appliedGainDb: 0,
      maxLimiterAttenDb: 0,
    };
  }

  const preMetrics = analyzeAudioMetrics(input, sampleRate);
  // Prevent runaway gain on near-silent tracks
  const safeInputLufs = Math.max(-55, preMetrics.integratedLufs);
  const gainDb = Math.max(-24, Math.min(28, config.targetLufs - safeInputLufs));
  const gainLinear = dbToLinear(gainDb);

  const gained = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    gained[i] = input[i] * gainLinear;
  }

  // Lookahead True Peak Brickwall Limiter (3 ms lookahead, 65 ms smooth release)
  const ceilingLinear = dbToLinear(config.truePeakCeilingDb);
  const lookahead = Math.max(16, Math.round(0.003 * sampleRate));
  const attackCoeff = Math.exp(-1 / Math.max(1, 0.0008 * sampleRate));
  const releaseCoeff = Math.exp(-1 / Math.max(1, 0.065 * sampleRate));

  // Precompute local 4x oversampled true peak envelope per sample
  const peakEnv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let p = Math.abs(gained[i]);
    if (i >= 1 && i < n - 2) {
      const y0 = gained[i - 1];
      const y1 = gained[i];
      const y2 = gained[i + 1];
      const y3 = gained[i + 2];
      // Midpoint inter-sample peak check (t = 0.5) + quarter points
      const mid = Math.abs(0.5625 * (y1 + y2) - 0.0625 * (y0 + y3));
      if (mid > p) p = mid;
    }
    peakEnv[i] = p;
  }

  // Sliding window maximum over [i, i + lookahead] using O(N) monotonic deque
  const winMax = new Float32Array(n);
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < n + lookahead; i++) {
    if (i < n) {
      const val = peakEnv[i];
      while (tail > head && peakEnv[deque[tail - 1]] <= val) {
        tail--;
      }
      deque[tail++] = i;
    }
    const outIdx = i - lookahead;
    if (outIdx >= 0) {
      while (head < tail && deque[head] < outIdx) {
        head++;
      }
      winMax[outIdx] = head < tail ? peakEnv[deque[head]] : 0;
    }
  }

  const output = new Float32Array(n);
  let smoothedGain = 1.0;
  let minGain = 1.0;

  for (let i = 0; i < n; i++) {
    const requiredGain =
      winMax[i] > ceilingLinear ? ceilingLinear / (winMax[i] + 1e-12) : 1.0;

    if (requiredGain < smoothedGain) {
      smoothedGain = attackCoeff * smoothedGain + (1 - attackCoeff) * requiredGain;
      // Guarantee strict ceiling safety on instantaneous peaks
      if (Math.abs(gained[i]) * smoothedGain > ceilingLinear) {
        smoothedGain = ceilingLinear / (Math.abs(gained[i]) + 1e-12);
      }
    } else {
      smoothedGain = releaseCoeff * smoothedGain + (1 - releaseCoeff) * requiredGain;
    }

    if (smoothedGain < minGain) minGain = smoothedGain;
    output[i] = gained[i] * smoothedGain;
  }

  // Final safety pass in case inter-sample curvature exceeded ceiling by 0.05 dB
  const finalTp = measureTruePeakLinear(output);
  if (finalTp > ceilingLinear) {
    const trim = ceilingLinear / (finalTp + 1e-12);
    for (let i = 0; i < n; i++) {
      output[i] *= trim;
    }
    minGain *= trim;
  }

  const maxLimiterAttenDb = Math.max(0, -linearToDb(minGain, -30));

  return {
    output,
    appliedGainDb: gainDb,
    maxLimiterAttenDb,
  };
}
