export type HumFrequency = 'off' | '50' | '60';

export type LoudnessStandardId = 'podcast' | 'ebu_r128' | 'atsc_a85' | 'streaming';

export interface NoiseReductionConfig {
  enabled: boolean;
  /** Target attenuation in dB (0 to 30 dB) */
  reductionDb: number;
  /** Adaptive sensitivity multiplier for noise threshold (0.6 to 2.2) */
  sensitivity: number;
  /** Transient protection strength 0 to 100% */
  transientGuard: number;
  /** Minimum spectral gain floor in dB (-36 to -6 dB) to prevent musical artifacts */
  spectralFloorDb: number;
  /** Decision-directed temporal smoothing factor alpha (0.85 to 0.98) */
  smoothing: number;
  /** Optional user-selected noise print region in seconds */
  noisePrintRegion: { startSec: number; endSec: number } | null;
}

export interface CorrectiveEqConfig {
  enabled: boolean;
  /** 24 dB/oct Butterworth high-pass frequency (40 to 180 Hz) */
  hpfFreq: number;
  /** AC mains hum removal (50Hz or 60Hz + 2nd & 3rd harmonics) */
  humFreq: HumFrequency;
  /** Mud / room resonance cut frequency (180 to 450 Hz) */
  mudFreq: number;
  /** Mud cut gain (-8 to 0 dB) */
  mudGainDb: number;
  /** Vocal clarity / presence frequency (2200 to 4800 Hz) */
  presenceFreq: number;
  /** Vocal presence gain (-2 to +5 dB) */
  presenceGainDb: number;
  /** High-frequency sibilance / harshness trim at 6.8 kHz (-8 to 0 dB) */
  deEssGainDb: number;
  /** Ultrasonic air / hiss low-pass filter (10000 to 20000 Hz) */
  lpfFreq: number;
}

export interface CompressorConfig {
  enabled: boolean;
  /** Threshold in dBFS (-36 to 0 dB) */
  thresholdDb: number;
  /** Compression ratio (1.2 to 10.0) */
  ratio: number;
  /** Attack time in milliseconds (1 to 60 ms) */
  attackMs: number;
  /** Release time in milliseconds (30 to 400 ms) */
  releaseMs: number;
  /** Soft knee width in dB (0 to 12 dB) */
  kneeDb: number;
  /** Automatic makeup gain compensation */
  autoMakeup: boolean;
  /** Manual makeup gain if autoMakeup is disabled (-6 to +18 dB) */
  makeupGainDb: number;
}

export interface LoudnessConfig {
  enabled: boolean;
  standard: LoudnessStandardId;
  /** Target integrated loudness in LUFS */
  targetLufs: number;
  /** Brickwall True Peak ceiling in dBTP */
  truePeakCeilingDb: number;
}

export interface PipelineConfig {
  noiseReduction: NoiseReductionConfig;
  eq: CorrectiveEqConfig;
  compressor: CompressorConfig;
  loudness: LoudnessConfig;
}

export interface LoudnessStandardSpec {
  id: LoudnessStandardId;
  name: string;
  targetLufs: number;
  truePeakCeilingDb: number;
  context: string;
}

export const LOUDNESS_STANDARDS: Record<LoudnessStandardId, LoudnessStandardSpec> = {
  podcast: {
    id: 'podcast',
    name: 'Podcast / Voz Estéreo (AES)',
    targetLufs: -16.0,
    truePeakCeilingDb: -1.0,
    context: 'Apple Podcasts, Spotify Spoken Word, distribución digital',
  },
  ebu_r128: {
    id: 'ebu_r128',
    name: 'Broadcast EBU R128',
    targetLufs: -23.0,
    truePeakCeilingDb: -1.0,
    context: 'Televisión europea, radio pública y posproducción cine/TV',
  },
  atsc_a85: {
    id: 'atsc_a85',
    name: 'Broadcast ATSC A/85',
    targetLufs: -24.0,
    truePeakCeilingDb: -2.0,
    context: 'Estándar norteamericano y latinoamericano de radiodifusión',
  },
  streaming: {
    id: 'streaming',
    name: 'Streaming Web / YouTube',
    targetLufs: -14.0,
    truePeakCeilingDb: -1.0,
    context: 'YouTube, cursos en línea y plataformas de video web',
  },
};

export interface PipelinePreset {
  id: string;
  name: string;
  summary: string;
  config: PipelineConfig;
}

export const PIPELINE_PRESETS: PipelinePreset[] = [
  {
    id: 'broadcast_voice',
    name: 'Voz Broadcast',
    summary: 'Equilibrio preciso entre limpieza espectral, control de resonancias y sonoridad -16 LUFS.',
    config: {
      noiseReduction: {
        enabled: true,
        reductionDb: 16,
        sensitivity: 1.25,
        transientGuard: 82,
        spectralFloorDb: -24,
        smoothing: 0.96,
        noisePrintRegion: null,
      },
      eq: {
        enabled: true,
        hpfFreq: 85,
        humFreq: '60',
        mudFreq: 260,
        mudGainDb: -2.8,
        presenceFreq: 3200,
        presenceGainDb: 1.8,
        deEssGainDb: -2.2,
        lpfFreq: 16500,
      },
      compressor: {
        enabled: true,
        thresholdDb: -20,
        ratio: 3.2,
        attackMs: 12,
        releaseMs: 115,
        kneeDb: 6,
        autoMakeup: true,
        makeupGainDb: 0,
      },
      loudness: {
        enabled: true,
        standard: 'podcast',
        targetLufs: -16.0,
        truePeakCeilingDb: -1.0,
      },
    },
  },
  {
    id: 'ebu_master',
    name: 'Estándar EBU R128',
    summary: 'Cumplimiento estricto de radiodifusión (-23 LUFS / -1 dBTP) con dinámica natural.',
    config: {
      noiseReduction: {
        enabled: true,
        reductionDb: 13,
        sensitivity: 1.15,
        transientGuard: 88,
        spectralFloorDb: -26,
        smoothing: 0.97,
        noisePrintRegion: null,
      },
      eq: {
        enabled: true,
        hpfFreq: 80,
        humFreq: '50',
        mudFreq: 240,
        mudGainDb: -2.0,
        presenceFreq: 3000,
        presenceGainDb: 1.2,
        deEssGainDb: -1.5,
        lpfFreq: 18000,
      },
      compressor: {
        enabled: true,
        thresholdDb: -22,
        ratio: 2.5,
        attackMs: 16,
        releaseMs: 140,
        kneeDb: 8,
        autoMakeup: true,
        makeupGainDb: 0,
      },
      loudness: {
        enabled: true,
        standard: 'ebu_r128',
        targetLufs: -23.0,
        truePeakCeilingDb: -1.0,
      },
    },
  },
  {
    id: 'field_interview',
    name: 'Entrevista Exterior',
    summary: 'Corte agresivo de viento sub-115 Hz, supresión de ambiente y nivelación vocal firme.',
    config: {
      noiseReduction: {
        enabled: true,
        reductionDb: 21,
        sensitivity: 1.45,
        transientGuard: 76,
        spectralFloorDb: -22,
        smoothing: 0.95,
        noisePrintRegion: null,
      },
      eq: {
        enabled: true,
        hpfFreq: 115,
        humFreq: '60',
        mudFreq: 290,
        mudGainDb: -3.5,
        presenceFreq: 3400,
        presenceGainDb: 2.2,
        deEssGainDb: -3.0,
        lpfFreq: 14500,
      },
      compressor: {
        enabled: true,
        thresholdDb: -23,
        ratio: 4.2,
        attackMs: 10,
        releaseMs: 95,
        kneeDb: 6,
        autoMakeup: true,
        makeupGainDb: 0,
      },
      loudness: {
        enabled: true,
        standard: 'streaming',
        targetLufs: -14.0,
        truePeakCeilingDb: -1.0,
      },
    },
  },
  {
    id: 'gentle_restore',
    name: 'Restauración Transparente',
    summary: 'Intervención mínima orientada a voz de estudio con alta preservación de transitorios.',
    config: {
      noiseReduction: {
        enabled: true,
        reductionDb: 9,
        sensitivity: 1.0,
        transientGuard: 94,
        spectralFloorDb: -30,
        smoothing: 0.97,
        noisePrintRegion: null,
      },
      eq: {
        enabled: true,
        hpfFreq: 65,
        humFreq: 'off',
        mudFreq: 230,
        mudGainDb: -1.4,
        presenceFreq: 3600,
        presenceGainDb: 0.8,
        deEssGainDb: -1.2,
        lpfFreq: 19500,
      },
      compressor: {
        enabled: true,
        thresholdDb: -18,
        ratio: 2.2,
        attackMs: 18,
        releaseMs: 150,
        kneeDb: 9,
        autoMakeup: true,
        makeupGainDb: 0,
      },
      loudness: {
        enabled: true,
        standard: 'podcast',
        targetLufs: -16.0,
        truePeakCeilingDb: -1.0,
      },
    },
  },
];

export interface AudioMetrics {
  integratedLufs: number;
  truePeakDb: number;
  rmsDb: number;
  lraLu: number;
  noiseFloorDb: number;
  crestFactorDb: number;
}

export interface StageTelemetry {
  id: 'input' | 'noiseReduction' | 'eq' | 'compressor' | 'loudness';
  label: string;
  active: boolean;
  rmsInDb: number;
  rmsOutDb: number;
  peakOutDb: number;
  primaryMetricLabel: string;
  primaryMetricValue: string;
  detailNote: string;
}

export interface SpectrogramData {
  frames: number;
  bins: number;
  durationSec: number;
  sampleRate: number;
  /** Flattened [frame * bins + bin] in dB (-100 to 0) */
  magnitudesDb: Float32Array;
}

export interface PipelineResult {
  sampleRate: number;
  durationSec: number;
  rawMono: Float32Array;
  processedMono: Float32Array;
  /** Exact subtracted noise residual (raw - postNR) for Delta audition */
  noiseResidualMono: Float32Array;
  rawMetrics: AudioMetrics;
  processedMetrics: AudioMetrics;
  snrImprovementDb: number;
  avgNoiseReductionDb: number;
  transientPreservationPct: number;
  peakGainReductionDb: number;
  loudnessMakeupDb: number;
  limiterAttenuationDb: number;
  /** Downsampled gain reduction envelope (dB, <= 0) aligned with waveform */
  gainReductionTimeline: Float32Array;
  /** Downsampled transient detection envelope (0..1) aligned with waveform */
  transientTimeline: Float32Array;
  /** Average FFT spectra in dB across frequency bins */
  spectrumFreqs: Float32Array;
  rawSpectrumDb: Float32Array;
  processedSpectrumDb: Float32Array;
  noiseProfileDb: Float32Array;
  rawSpectrogram: SpectrogramData;
  processedSpectrogram: SpectrogramData;
  stageTelemetry: StageTelemetry[];
  processingTimeMs: number;
}

export type ListenMode = 'processed' | 'original' | 'residual';
export type SampleId = 'office_hvac' | 'remote_podcast' | 'outdoor_wind';

export interface StudioSampleInfo {
  id: SampleId;
  title: string;
  subtitle: string;
  noiseProfile: string;
  durationSec: number;
}

export const STUDIO_SAMPLES: StudioSampleInfo[] = [
  {
    id: 'office_hvac',
    title: 'Voz en oficina + HVAC 60 Hz',
    subtitle: 'Locución con zumbido eléctrico 60/120 Hz, aire acondicionado y transitorios consonánticos.',
    noiseProfile: 'Zumbido AC + Banda ancha',
    durationSec: 6.5,
  },
  {
    id: 'remote_podcast',
    title: 'Podcast remoto + Resonancia',
    subtitle: 'Voz con caja en 260 Hz, sibilancia pronunciada y ruido de tráfico de fondo.',
    noiseProfile: 'Resonancia sala + Tráfico',
    durationSec: 6.5,
  },
  {
    id: 'outdoor_wind',
    title: 'Entrevista exterior + Viento',
    subtitle: 'Ráfagas sub-100 Hz, estática ambiental y saltos bruscos de volumen entre frases.',
    noiseProfile: 'Viento grave + Dinámica amplia',
    durationSec: 6.5,
  },
];
