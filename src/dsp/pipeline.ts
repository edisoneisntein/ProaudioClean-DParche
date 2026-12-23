import { processCompressor } from './compressor';
import { processCorrectiveEq } from './eq';
import { Radix2FFT, createHannWindow, linearToDb } from './fft';
import { analyzeAudioMetrics, processLoudnessNormalization } from './loudness';
import { processAdaptiveNoiseReduction } from './noiseReduction';
import type {
  PipelineConfig,
  PipelineResult,
  SampleId,
  SpectrogramData,
  StageTelemetry,
} from './types';

/**
 * Computes both an averaged magnitude spectrum (dB) and a 2D STFT spectrogram heatmap
 * for visual inspection and A/B comparison.
 */
function computeSpectralAnalysis(
  signal: Float32Array,
  sampleRate: number,
  fftSize = 1024,
  maxFrames = 260
): {
  freqs: Float32Array;
  avgSpectrumDb: Float32Array;
  spectrogram: SpectrogramData;
} {
  const numBins = (fftSize >> 1) + 1;
  const fft = new Radix2FFT(fftSize);
  const window = createHannWindow(fftSize);
  const n = signal.length;

  const hopSize = Math.max(256, Math.floor(Math.max(1, n - fftSize) / Math.max(1, maxFrames - 1)));
  const frames = Math.max(1, Math.min(maxFrames, Math.floor((n - fftSize) / hopSize) + 1));

  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const avgPower = new Float64Array(numBins);
  const magnitudesDb = new Float32Array(frames * numBins);

  const normScale = 2 / (fftSize * 0.5);

  for (let f = 0; f < frames; f++) {
    const start = Math.min(Math.max(0, n - fftSize), f * hopSize);
    real.fill(0);
    imag.fill(0);

    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      real[i] = idx < n ? signal[idx] * window[i] : 0;
    }

    fft.forward(real, imag);

    const frameOffset = f * numBins;
    for (let k = 0; k < numBins; k++) {
      const mag = Math.hypot(real[k], imag[k]) * normScale;
      avgPower[k] += mag * mag;
      magnitudesDb[frameOffset + k] = linearToDb(mag, -100);
    }
  }

  const freqs = new Float32Array(numBins);
  const avgSpectrumDb = new Float32Array(numBins);
  const binHz = sampleRate / fftSize;

  for (let k = 0; k < numBins; k++) {
    freqs[k] = k * binHz;
    avgSpectrumDb[k] = linearToDb(Math.sqrt(avgPower[k] / frames), -100);
  }

  return {
    freqs,
    avgSpectrumDb,
    spectrogram: {
      frames,
      bins: numBins,
      durationSec: n / sampleRate,
      sampleRate,
      magnitudesDb,
    },
  };
}

/** Quick RMS & Peak measurement for per-stage telemetry */
function quickRmsPeak(signal: Float32Array): { rmsDb: number; peakDb: number } {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < signal.length; i++) {
    const v = signal[i];
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }
  return {
    rmsDb: linearToDb(Math.sqrt(sumSq / Math.max(1, signal.length)), -96),
    peakDb: linearToDb(peak, -96),
  };
}

/**
 * Executes the complete 4-stage Senior Audio Engineering DSP Pipeline:
 * 1. Adaptive Spectral Noise Subtraction + Transient Preservation
 * 2. Corrective Biquad EQ (HPF 24dB/oct, AC Hum Notch, Mud Cut, Presence, De-Esser, LPF)
 * 3. Soft-Knee Vocal Dynamics Compressor with Lookahead & Auto-Makeup
 * 4. ITU-R BS.1770-4 LUFS Normalization + 4x True Peak Brickwall Limiter
 */
export function runAudioPipeline(
  rawMono: Float32Array,
  sampleRate: number,
  config: PipelineConfig
): PipelineResult {
  const t0 = performance.now();

  const rawMetrics = analyzeAudioMetrics(rawMono, sampleRate);
  const inStats = quickRmsPeak(rawMono);

  // Stage 1: Adaptive Noise Reduction & Transient Preservation
  const nrRes = processAdaptiveNoiseReduction(rawMono, sampleRate, config.noiseReduction);
  const nrStats = quickRmsPeak(nrRes.output);

  // Stage 2: Corrective EQ
  const eqRes = processCorrectiveEq(nrRes.output, sampleRate, config.eq);
  const eqStats = quickRmsPeak(eqRes.output);

  // Stage 3: Vocal Dynamics Compressor
  const compRes = processCompressor(eqRes.output, sampleRate, config.compressor);
  const compStats = quickRmsPeak(compRes.output);

  // Stage 4: ITU-R BS.1770-4 Loudness Normalization & True Peak Limiter
  const loudRes = processLoudnessNormalization(compRes.output, sampleRate, config.loudness);
  const processedMetrics = analyzeAudioMetrics(loudRes.output, sampleRate);
  const outStats = quickRmsPeak(loudRes.output);

  // Spectral & Spectrogram comparative analysis
  const rawSpec = computeSpectralAnalysis(rawMono, sampleRate, 1024, 240);
  const procSpec = computeSpectralAnalysis(loudRes.output, sampleRate, 1024, 240);

  // Downsample 1025-bin NR noise profile to match 513-bin spectrum freqs
  const noiseProfileResampled = new Float32Array(rawSpec.freqs.length);
  for (let i = 0; i < noiseProfileResampled.length; i++) {
    const srcIdx = Math.min(nrRes.noiseProfileDb.length - 1, i * 2);
    noiseProfileResampled[i] = nrRes.noiseProfileDb[srcIdx];
  }

  // Real SNR improvement calculation: (Signal_RMS - NoiseFloor)_out - (Signal_RMS - NoiseFloor)_in
  const snrIn = rawMetrics.rmsDb - rawMetrics.noiseFloorDb;
  const snrOut = processedMetrics.rmsDb - processedMetrics.noiseFloorDb;
  const snrImprovementDb = Math.max(0, snrOut - snrIn);

  const stageTelemetry: StageTelemetry[] = [
    {
      id: 'input',
      label: 'Señal de Entrada',
      active: true,
      rmsInDb: inStats.rmsDb,
      rmsOutDb: inStats.rmsDb,
      peakOutDb: rawMetrics.truePeakDb,
      primaryMetricLabel: 'Sonoridad inicial',
      primaryMetricValue: `${rawMetrics.integratedLufs.toFixed(1)} LUFS`,
      detailNote: `Piso de ruido estimado en ${rawMetrics.noiseFloorDb.toFixed(1)} dBFS`,
    },
    {
      id: 'noiseReduction',
      label: '01. Sustracción Adaptativa',
      active: config.noiseReduction.enabled,
      rmsInDb: inStats.rmsDb,
      rmsOutDb: nrStats.rmsDb,
      peakOutDb: nrStats.peakDb,
      primaryMetricLabel: 'Atenuación ruido',
      primaryMetricValue: config.noiseReduction.enabled
        ? `-${nrRes.avgReductionDb.toFixed(1)} dB`
        : 'Bypass',
      detailNote: config.noiseReduction.enabled
        ? `Transitorios preservados: ${nrRes.transientPreservationPct.toFixed(1)}% · STFT 2048`
        : 'Etapa omitida por el usuario',
    },
    {
      id: 'eq',
      label: '02. Ecualización Correctiva',
      active: config.eq.enabled,
      rmsInDb: nrStats.rmsDb,
      rmsOutDb: eqStats.rmsDb,
      peakOutDb: eqStats.peakDb,
      primaryMetricLabel: 'Filtros activos',
      primaryMetricValue: config.eq.enabled ? `${eqRes.activeBands} biquads` : 'Bypass',
      detailNote: config.eq.enabled
        ? `HPF ${config.eq.hpfFreq} Hz (24 dB/oct)${config.eq.humFreq !== 'off' ? ` · Notch ${config.eq.humFreq} Hz` : ''}`
        : 'Etapa omitida por el usuario',
    },
    {
      id: 'compressor',
      label: '03. Compresión Dinámica',
      active: config.compressor.enabled,
      rmsInDb: eqStats.rmsDb,
      rmsOutDb: compStats.rmsDb,
      peakOutDb: compStats.peakDb,
      primaryMetricLabel: 'Reducción pico',
      primaryMetricValue: config.compressor.enabled
        ? `-${compRes.peakGainReductionDb.toFixed(1)} dB`
        : 'Bypass',
      detailNote: config.compressor.enabled
        ? `Ratio ${config.compressor.ratio.toFixed(1)}:1 · Makeup +${compRes.appliedMakeupDb.toFixed(1)} dB`
        : 'Etapa omitida por el usuario',
    },
    {
      id: 'loudness',
      label: '04. Normalización LUFS',
      active: config.loudness.enabled,
      rmsInDb: compStats.rmsDb,
      rmsOutDb: outStats.rmsDb,
      peakOutDb: processedMetrics.truePeakDb,
      primaryMetricLabel: 'Sonoridad final',
      primaryMetricValue: `${processedMetrics.integratedLufs.toFixed(1)} LUFS`,
      detailNote: config.loudness.enabled
        ? `Ganancia ${loudRes.appliedGainDb >= 0 ? '+' : ''}${loudRes.appliedGainDb.toFixed(1)} dB · True Peak ${processedMetrics.truePeakDb.toFixed(2)} dBTP`
        : 'Etapa omitida por el usuario',
    },
  ];

  const processingTimeMs = performance.now() - t0;

  return {
    sampleRate,
    durationSec: rawMono.length / sampleRate,
    rawMono,
    processedMono: loudRes.output,
    noiseResidualMono: nrRes.residual,
    rawMetrics,
    processedMetrics,
    snrImprovementDb,
    avgNoiseReductionDb: nrRes.avgReductionDb,
    transientPreservationPct: nrRes.transientPreservationPct,
    peakGainReductionDb: compRes.peakGainReductionDb,
    loudnessMakeupDb: loudRes.appliedGainDb,
    limiterAttenuationDb: loudRes.maxLimiterAttenDb,
    gainReductionTimeline: compRes.gainReductionTimeline,
    transientTimeline: nrRes.transientTimeline,
    spectrumFreqs: rawSpec.freqs,
    rawSpectrumDb: rawSpec.avgSpectrumDb,
    processedSpectrumDb: procSpec.avgSpectrumDb,
    noiseProfileDb: noiseProfileResampled,
    rawSpectrogram: rawSpec.spectrogram,
    processedSpectrogram: procSpec.spectrogram,
    stageTelemetry,
    processingTimeMs,
  };
}

/**
 * Generates realistic studio test-bench audio clips with formant-synthesized vocal
 * cadence, crisp plosive/fricative consonant transients, and real acoustic defects
 * (60 Hz AC hum + harmonics, HVAC fan noise, 260 Hz room boxiness, sibilance, wind rumble).
 */
export function generateStudioTestSample(
  sampleId: SampleId,
  sampleRate = 44100
): Float32Array {
  const durationSec = 6.5;
  const n = Math.floor(sampleRate * durationSec);
  const out = new Float32Array(n);

  // Deterministic PRNG so samples are reproducible across reloads
  let seed = sampleId === 'office_hvac' ? 1337 : sampleId === 'remote_podcast' ? 4209 : 9081;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Syllable cadence schedule: [startSec, durationSec, basePitchHz, f1, f2, f3, amplitude, hasPlosive, hasSibilance]
  const syllables: [number, number, number, number, number, number, number, boolean, boolean][] = [
    // Intro pause (0.0 - 0.85s) gives pure background noise for clear inspection
    [0.85, 0.34, 132, 520, 1450, 2550, 0.36, true, false],
    [1.26, 0.28, 145, 420, 1980, 2720, 0.42, false, true],
    [1.62, 0.42, 138, 680, 1180, 2480, 0.38, true, false],
    [2.14, 0.26, 126, 360, 2100, 2860, 0.24, false, true],
    // Mid-phrase breath pause (2.45 - 3.05s)
    [3.05, 0.38, 148, 560, 1650, 2620, sampleId === 'outdoor_wind' ? 0.56 : 0.44, true, false],
    [3.50, 0.30, 154, 460, 1850, 2750, 0.32, false, true],
    [3.88, 0.46, 136, 710, 1120, 2420, sampleId === 'outdoor_wind' ? 0.19 : 0.40, true, false],
    [4.44, 0.32, 128, 390, 2020, 2780, 0.35, false, true],
    // Final phrase
    [5.02, 0.36, 142, 540, 1520, 2580, 0.46, true, false],
    [5.46, 0.42, 124, 620, 1280, 2460, 0.34, false, true],
  ];

  // Glottal + Formant + Consonant synthesis
  const voice = new Float64Array(n);
  let phase = 0;

  // Resonant filter states for 3 vocal formants
  let y1a = 0, y2a = 0;
  let y1b = 0, y2b = 0;
  let y1c = 0, y2c = 0;
  let lastNoise = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let activeSyl: (typeof syllables)[0] | null = null;
    let localT = 0;

    for (let s = 0; s < syllables.length; s++) {
      const syl = syllables[s];
      if (t >= syl[0] && t < syl[0] + syl[1]) {
        activeSyl = syl;
        localT = t - syl[0];
        break;
      }
    }

    let sample = 0;
    if (activeSyl) {
      const [, dur, baseF0, f1, f2, f3, amp, hasPlosive, hasSibilance] = activeSyl;
      const u = localT / dur;

      // Natural pitch inflection & slight vibrato
      const f0 = baseF0 * (1 + 0.06 * Math.sin(Math.PI * u) - 0.04 * u + 0.008 * Math.sin(2 * Math.PI * 5.2 * t));
      phase += (2 * Math.PI * f0) / sampleRate;

      // Sawtooth-like glottal pulse rich in harmonics
      const saw = ((phase / Math.PI) % 2) - 1;
      const glottal = Math.tanh(saw * 1.4) - 0.35 * Math.sin(phase);

      // Smooth syllable amplitude envelope with crisp attack
      const env =
        u < 0.08 ? u / 0.08 : u > 0.8 ? (1 - u) / 0.2 : 1.0;

      // Simple 2-pole formant resonators
      const bw1 = 80, bw2 = 110, bw3 = 160;
      const r1 = Math.exp((-Math.PI * bw1) / sampleRate);
      const r2 = Math.exp((-Math.PI * bw2) / sampleRate);
      const r3 = Math.exp((-Math.PI * bw3) / sampleRate);

      const c1 = 2 * r1 * Math.cos((2 * Math.PI * f1) / sampleRate);
      const c2 = 2 * r2 * Math.cos((2 * Math.PI * f2) / sampleRate);
      const c3 = 2 * r3 * Math.cos((2 * Math.PI * f3) / sampleRate);

      const o1 = (1 - r1) * glottal + c1 * y1a - r1 * r1 * y2a;
      y2a = y1a; y1a = o1;

      const o2 = (1 - r2) * glottal + c2 * y1b - r2 * r2 * y2b;
      y2b = y1b; y1b = o2;

      const o3 = (1 - r3) * glottal + c3 * y1c - r3 * r3 * y2c;
      y2c = y1c; y1c = o3;

      sample = (o1 * 1.15 + o2 * 0.65 + o3 * 0.35) * env * amp;

      // Sharp plosive consonant burst (/p/, /t/, /k/) in first 16ms -> tests Transient Guard!
      if (hasPlosive && localT < 0.018) {
        const pEnv = Math.exp(-localT / 0.0045);
        const burst = rand() - 0.7 * lastNoise;
        sample += burst * pEnv * amp * 0.85;
      }

      // High-frequency fricative/sibilant tail (/s/, /ch/) around 6.5 kHz
      if (hasSibilance && localT > dur - 0.07) {
        const sEnv = Math.sin(((localT - (dur - 0.07)) / 0.07) * Math.PI);
        const hpNoise = rand() - lastNoise;
        const sibAmp = sampleId === 'remote_podcast' ? 0.36 : 0.18;
        sample += hpNoise * Math.sin(2 * Math.PI * 6600 * t) * sEnv * amp * sibAmp;
      }
    }

    lastNoise = rand();
    voice[i] = sample;
  }

  // Layer realistic acoustic contamination per sample profile
  let pink0 = 0, pink1 = 0, pink2 = 0;
  let windLp = 0, windLp2 = 0;
  let mudZ1 = 0, mudZ2 = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const white = rand();

    // Paul Kellet pink noise approximation
    pink0 = 0.99765 * pink0 + white * 0.099046;
    pink1 = 0.96300 * pink1 + white * 0.2965164;
    pink2 = 0.57000 * pink2 + white * 1.0526913;
    const pink = (pink0 + pink1 + pink2 + white * 0.1848) * 0.12;

    // Sub-bass wind / HVAC rumble
    windLp = 0.992 * windLp + 0.008 * white;
    windLp2 = 0.988 * windLp2 + 0.012 * windLp;

    let v = voice[i];
    let noise = 0;

    if (sampleId === 'office_hvac') {
      // 60 Hz AC mains hum + 120 Hz + 180 Hz harmonics + HVAC fan broadband + sub-rumble
      const hum =
        0.048 * Math.sin(2 * Math.PI * 60 * t) +
        0.024 * Math.sin(2 * Math.PI * 120 * t + 0.4) +
        0.012 * Math.sin(2 * Math.PI * 180 * t + 1.1);
      noise = hum + pink * 0.24 + white * 0.022 + windLp2 * 0.35;
    } else if (sampleId === 'remote_podcast') {
      // Resonant 260 Hz room boxiness on voice + street traffic + hiss
      const rMud = Math.exp((-Math.PI * 65) / sampleRate);
      const cMud = 2 * rMud * Math.cos((2 * Math.PI * 265) / sampleRate);
      const mud = (1 - rMud) * v + cMud * mudZ1 - rMud * rMud * mudZ2;
      mudZ2 = mudZ1; mudZ1 = mud;
      v = v + mud * 0.55;
      const hum50 = 0.02 * Math.sin(2 * Math.PI * 50 * t) + 0.01 * Math.sin(2 * Math.PI * 100 * t);
      noise = hum50 + pink * 0.28 + white * 0.032 + windLp2 * 0.55;
    } else {
      // Outdoor wind gusts + high ambient hiss
      const gust = 0.65 + 0.55 * Math.sin(2 * Math.PI * 0.45 * t) * Math.sin(2 * Math.PI * 0.18 * t);
      noise = windLp2 * 1.45 * gust + pink * 0.34 + white * 0.04;
    }

    out[i] = Math.max(-0.98, Math.min(0.98, (v * 0.72 + noise) * 0.78));
  }

  return out;
}

/**
 * Encodes a mono Float32Array into a standard studio 24-bit or 16-bit PCM WAV Blob.
 */
export function encodeWavBlob(
  samples: Float32Array,
  sampleRate: number,
  bitDepth: 16 | 24 = 24
): Blob {
  const bytesPerSample = bitDepth / 8;
  const numChannels = 1;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  } else {
    // 24-bit studio PCM little-endian
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      const intVal = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
      view.setUint8(offset, intVal & 0xff);
      view.setUint8(offset + 1, (intVal >> 8) & 0xff);
      view.setUint8(offset + 2, (intVal >> 16) & 0xff);
      offset += 3;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/** Mixes multi-channel AudioBuffer to clean mono Float32Array for vocal processing */
export function audioBufferToMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const numCh = buffer.numberOfChannels;
  if (numCh === 1) {
    return new Float32Array(buffer.getChannelData(0));
  }
  const mono = new Float32Array(len);
  const scale = 1 / numCh;
  for (let ch = 0; ch < numCh; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] * scale;
    }
  }
  return mono;
}
