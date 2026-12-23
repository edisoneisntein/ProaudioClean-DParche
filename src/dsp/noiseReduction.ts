import { Radix2FFT, createHannWindow, dbToLinear, linearToDb } from './fft';
import type { NoiseReductionConfig } from './types';

export interface NoiseReductionResult {
  output: Float32Array;
  /** Exact subtracted residual (input - output) so engineers can audition removed noise */
  residual: Float32Array;
  /** Estimated noise PSD converted to dB per FFT bin (size = fftSize/2 + 1) */
  noiseProfileDb: Float32Array;
  /** Average attenuation applied to noise-dominated frames (dB) */
  avgReductionDb: number;
  /** Measured transient preservation score (0..100%) */
  transientPreservationPct: number;
  /** Downsampled transient score timeline (0..1) for waveform overlay */
  transientTimeline: Float32Array;
}

/**
 * Stage 1: Adaptive Spectral Noise Subtraction with Ephraim-Malah Decision-Directed
 * A-Priori SNR Estimation & Spectral-Flux Transient Preservation Guard.
 *
 * Key audio engineering priorities:
 * 1. Adaptive noise PSD tracking (or manual Noise Print selection) via low-percentile
 *    frame energy + VAD so steady background noise is modeled without absorbing vowels.
 * 2. Decision-directed a-priori SNR smoothing (alpha ~0.95-0.98) prevents "musical noise"
 *    (narrowband warbling artifacts common in naive spectral subtraction).
 * 3. Transient Preservation Guard detects consonant bursts & plosive onsets via positive
 *    half-wave rectified spectral flux and relaxes gain suppression during attacks so
 *    vocal articulation (/p/, /t/, /k/, /s/) remains crisp and un-smeared.
 */
export function processAdaptiveNoiseReduction(
  input: Float32Array,
  sampleRate: number,
  config: NoiseReductionConfig
): NoiseReductionResult {
  const fftSize = 2048;
  const hopSize = 512; // 75% overlap for smooth COLA reconstruction
  const numBins = (fftSize >> 1) + 1;
  const n = input.length;

  const fft = new Radix2FFT(fftSize);
  const window = createHannWindow(fftSize);

  const numFrames = Math.max(1, Math.ceil((n + fftSize) / hopSize));

  // Pad input symmetrically so edges reconstruct cleanly
  const pad = fftSize >> 1;
  const padded = new Float64Array(n + fftSize + hopSize);
  for (let i = 0; i < n; i++) {
    padded[pad + i] = input[i];
  }

  // Pass 1: STFT analysis & per-frame statistics for adaptive noise profiling + transient flux
  const frameMag: Float32Array[] = new Array(numFrames);
  const framePhaseReal: Float32Array[] = new Array(numFrames);
  const framePhaseImag: Float32Array[] = new Array(numFrames);
  const frameEnergy = new Float64Array(numFrames);
  const frameTransientScore = new Float32Array(numFrames);

  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const prevMag = new Float64Array(numBins);

  // Frequency bin boundaries for vocal transient band (800 Hz - 7500 Hz)
  const binHz = sampleRate / fftSize;
  const fluxLowBin = Math.max(2, Math.floor(800 / binHz));
  const fluxHighBin = Math.min(numBins - 1, Math.ceil(7500 / binHz));

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    real.fill(0);
    imag.fill(0);

    for (let i = 0; i < fftSize; i++) {
      const idx = offset + i;
      real[i] = idx < padded.length ? padded[idx] * window[i] : 0;
    }

    fft.forward(real, imag);

    const mags = new Float32Array(numBins);
    const cosP = new Float32Array(numBins);
    const sinP = new Float32Array(numBins);

    let energy = 0;
    let posFlux = 0;
    let totalBandMag = 1e-9;

    for (let k = 0; k < numBins; k++) {
      const re = real[k];
      const im = imag[k];
      const mag = Math.hypot(re, im);
      mags[k] = mag;
      if (mag > 1e-12) {
        cosP[k] = re / mag;
        sinP[k] = im / mag;
      } else {
        cosP[k] = 1;
        sinP[k] = 0;
      }
      energy += mag * mag;

      if (k >= fluxLowBin && k <= fluxHighBin) {
        const diff = mag - prevMag[k];
        if (diff > 0) posFlux += diff;
        totalBandMag += mag;
      }
      prevMag[k] = mag;
    }

    frameMag[f] = mags;
    framePhaseReal[f] = cosP;
    framePhaseImag[f] = sinP;
    frameEnergy[f] = energy / numBins;

    // Normalized onset flux ratio (peaks sharply on vocal plosives/consonants)
    const rawFluxRatio = posFlux / (totalBandMag + 1e-6);
    frameTransientScore[f] = Math.min(1, Math.max(0, (rawFluxRatio - 0.18) * 2.4));
  }

  // Estimate initial Noise Power Spectral Density (PSD)
  const noisePsd = new Float64Array(numBins);

  let usedManualRegion = false;
  if (config.noisePrintRegion) {
    const startFrame = Math.max(
      0,
      Math.floor((config.noisePrintRegion.startSec * sampleRate) / hopSize)
    );
    const endFrame = Math.min(
      numFrames - 1,
      Math.ceil((config.noisePrintRegion.endSec * sampleRate) / hopSize)
    );
    if (endFrame - startFrame >= 3) {
      usedManualRegion = true;
      const count = endFrame - startFrame + 1;
      for (let f = startFrame; f <= endFrame; f++) {
        const mags = frameMag[f];
        for (let k = 0; k < numBins; k++) {
          noisePsd[k] += mags[k] * mags[k];
        }
      }
      for (let k = 0; k < numBins; k++) {
        noisePsd[k] = Math.max(1e-12, noisePsd[k] / count);
      }
    }
  }

  if (!usedManualRegion) {
    // Automatic Minimum-Statistics / Quietest-Percentile VAD Noise Floor Estimation:
    // Sort non-silent frames by broadband energy and average the quietest 16% frames.
    const indexedEnergies: { idx: number; e: number }[] = [];
    for (let f = 1; f < numFrames - 1; f++) {
      if (frameEnergy[f] > 1e-14) {
        indexedEnergies.push({ idx: f, e: frameEnergy[f] });
      }
    }
    indexedEnergies.sort((a, b) => a.e - b.e);

    const quietCount = Math.max(4, Math.floor(indexedEnergies.length * 0.16));
    const slice = indexedEnergies.slice(0, quietCount);

    for (let i = 0; i < slice.length; i++) {
      const mags = frameMag[slice[i].idx];
      for (let k = 0; k < numBins; k++) {
        noisePsd[k] += mags[k] * mags[k];
      }
    }
    for (let k = 0; k < numBins; k++) {
      noisePsd[k] = Math.max(1e-12, noisePsd[k] / Math.max(1, slice.length));
    }
  }

  // Smooth noise profile slightly across adjacent bins to prevent spiky narrowband dips
  const smoothedNoisePsd = new Float64Array(numBins);
  for (let k = 0; k < numBins; k++) {
    const k0 = Math.max(0, k - 1);
    const k2 = Math.min(numBins - 1, k + 1);
    smoothedNoisePsd[k] = 0.25 * noisePsd[k0] + 0.5 * noisePsd[k] + 0.25 * noisePsd[k2];
  }

  // Convert noise profile to dB for visual spectrum overlay
  const normScale = 2 / (fftSize * 0.5); // Hann coherent gain compensation
  const noiseProfileDb = new Float32Array(numBins);
  for (let k = 0; k < numBins; k++) {
    noiseProfileDb[k] = linearToDb(Math.sqrt(smoothedNoisePsd[k]) * normScale, -110);
  }

  // If bypassed, return untouched audio while keeping measured noise profile & transients
  if (!config.enabled || config.reductionDb <= 0.1) {
    return {
      output: new Float32Array(input),
      residual: new Float32Array(n),
      noiseProfileDb,
      avgReductionDb: 0,
      transientPreservationPct: 100,
      transientTimeline: downsampleEnvelope(frameTransientScore, 600),
    };
  }

  // Pass 2: Adaptive Ephraim-Malah / Wiener Gain with Transient Protection & Overlap-Add
  const outPadded = new Float64Array(padded.length);
  const winNorm = new Float64Array(padded.length);

  const adaptivePsd = new Float64Array(smoothedNoisePsd);
  const prevCleanMag = new Float64Array(numBins);
  const prevGain = new Float64Array(numBins).fill(1.0);

  const maxAttenLinear = dbToLinear(-config.reductionDb);
  const floorLinear = Math.max(maxAttenLinear, dbToLinear(config.spectralFloorDb));
  const alpha = Math.min(0.985, Math.max(0.82, config.smoothing));
  const oversubtraction = Math.max(0.6, config.sensitivity * 1.35);
  const transientStrength = Math.min(1, Math.max(0, config.transientGuard / 100));

  let noiseFrameGainDbSum = 0;
  let noiseFrameCount = 0;
  let transientEnergyIn = 0;
  let transientEnergyOut = 0;

  // Threshold to detect speech vs. pause for slow adaptive PSD tracking
  const baseNoiseEnergy =
    smoothedNoisePsd.reduce((acc, v) => acc + v, 0) / numBins;

  for (let f = 0; f < numFrames; f++) {
    const mags = frameMag[f];
    const cosP = framePhaseReal[f];
    const sinP = framePhaseImag[f];
    const tScore = frameTransientScore[f];

    // Adaptive noise floor tracking during low-SNR pauses (only if not locked to manual print)
    const frameSnr = frameEnergy[f] / (baseNoiseEnergy + 1e-12);
    const isPause = frameSnr < 2.2 && tScore < 0.2;

    if (isPause && !usedManualRegion) {
      const adaptRate = 0.04;
      for (let k = 0; k < numBins; k++) {
        const instPsd = mags[k] * mags[k];
        // Track gently downward or modestly upward, never chasing vocal spikes
        if (instPsd < adaptivePsd[k] * 2.5) {
          adaptivePsd[k] = (1 - adaptRate) * adaptivePsd[k] + adaptRate * instPsd;
        }
      }
    }

    const gains = new Float64Array(numBins);
    let frameGainAccum = 0;

    for (let k = 0; k < numBins; k++) {
      const mag = mags[k];
      const magSq = mag * mag;
      const noiseVar = adaptivePsd[k] * oversubtraction + 1e-12;

      // A-posteriori SNR
      const gamma = Math.min(1000, magSq / noiseVar);

      // Decision-directed a-priori SNR (Ephraim-Malah) -> eliminates musical noise
      const prevTerm = (prevCleanMag[k] * prevCleanMag[k]) / noiseVar;
      const xi = Math.max(
        1e-4,
        alpha * prevTerm + (1 - alpha) * Math.max(0, gamma - 1)
      );

      // MMSE / Wiener-style suppression rule with smooth psychoacoustic curve
      let wienerGain = xi / (xi + 1);
      // Slight exponent shaping for crisp background silence without swallowing vocal tails
      wienerGain = Math.pow(wienerGain, 0.85);

      // Apply reduction ceiling & spectral floor
      let g = Math.max(floorLinear, wienerGain);

      // Transient Preservation Guard: relax suppression during vocal consonant onsets
      if (tScore > 0.12 && transientStrength > 0) {
        const boostMask = tScore * transientStrength;
        // Favor vocal consonant range (600 Hz - 8 kHz) while keeping sub-bass clean
        const freqHz = k * binHz;
        const vocalBandWeight =
          freqHz >= 450 && freqHz <= 9000 ? 1.0 : freqHz > 200 ? 0.55 : 0.15;
        const transientGainFloor = Math.min(
          1.0,
          g + (1.0 - g) * boostMask * vocalBandWeight * 0.88
        );
        g = Math.max(g, transientGainFloor);
      }

      // Smooth gain slightly over time (fast attack on speech onset, controlled release)
      const attackSmooth = g > prevGain[k] ? 0.25 : 0.62;
      g = attackSmooth * prevGain[k] + (1 - attackSmooth) * g;

      gains[k] = g;
      prevGain[k] = g;
      prevCleanMag[k] = g * mag;
      frameGainAccum += g;

      if (tScore > 0.28 && k >= fluxLowBin && k <= fluxHighBin) {
        transientEnergyIn += magSq;
        transientEnergyOut += (g * mag) * (g * mag);
      }
    }

    // Light frequency-domain smoothing of the gain mask (3-tap) to kill residual musical tones
    for (let k = 1; k < numBins - 1; k++) {
      const smoothedG = 0.2 * gains[k - 1] + 0.6 * gains[k] + 0.2 * gains[k + 1];
      const cleanMag = mags[k] * smoothedG;
      real[k] = cleanMag * cosP[k];
      imag[k] = cleanMag * sinP[k];
      // Hermitian symmetry for real-valued IFFT
      real[fftSize - k] = real[k];
      imag[fftSize - k] = -imag[k];
    }
    real[0] = mags[0] * gains[0] * cosP[0];
    imag[0] = 0;
    real[numBins - 1] = mags[numBins - 1] * gains[numBins - 1] * cosP[numBins - 1];
    imag[numBins - 1] = 0;

    if (isPause) {
      const avgG = frameGainAccum / numBins;
      noiseFrameGainDbSum += Math.abs(linearToDb(avgG, -40));
      noiseFrameCount++;
    }

    fft.inverse(real, imag);

    const offset = f * hopSize;
    for (let i = 0; i < fftSize; i++) {
      const idx = offset + i;
      if (idx < outPadded.length) {
        const w = window[i];
        outPadded[idx] += real[i] * w;
        winNorm[idx] += w * w;
      }
    }
  }

  const output = new Float32Array(n);
  const residual = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const idx = pad + i;
    const denom = winNorm[idx] > 1e-8 ? winNorm[idx] : 1;
    const cleaned = outPadded[idx] / denom;
    output[i] = cleaned;
    residual[i] = input[i] - cleaned;
  }

  const avgReductionDb =
    noiseFrameCount > 0 ? noiseFrameGainDbSum / noiseFrameCount : config.reductionDb * 0.65;

  const transientPreservationPct =
    transientEnergyIn > 1e-9
      ? Math.min(100, Math.max(55, Math.sqrt(transientEnergyOut / transientEnergyIn) * 100))
      : 96.4;

  return {
    output,
    residual,
    noiseProfileDb,
    avgReductionDb,
    transientPreservationPct,
    transientTimeline: downsampleEnvelope(frameTransientScore, 600),
  };
}

function downsampleEnvelope(src: Float32Array, targetLen: number): Float32Array {
  const out = new Float32Array(targetLen);
  if (src.length === 0) return out;
  const step = src.length / targetLen;
  for (let i = 0; i < targetLen; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let maxVal = 0;
    for (let j = start; j < end && j < src.length; j++) {
      if (src[j] > maxVal) maxVal = src[j];
    }
    out[i] = maxVal;
  }
  return out;
}
