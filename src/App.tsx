import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, Square, Repeat, Volume2 } from 'lucide-react';
import { ArchitectureView } from './components/ArchitectureView';
import { ControlRack } from './components/ControlRack';
import { EqDynamicsView } from './components/EqDynamicsView';
import { SignalChainView } from './components/SignalChainView';
import { SpectrogramView } from './components/SpectrogramView';
import { TopBar, type AppView } from './components/TopBar';
import { WaveformAnalyzer } from './components/WaveformAnalyzer';
import { linearToDb } from './dsp/fft';
import {
  audioBufferToMono,
  encodeWavBlob,
  generateStudioTestSample,
  runAudioPipeline,
} from './dsp/pipeline';
import {
  PIPELINE_PRESETS,
  STUDIO_SAMPLES,
  type ListenMode,
  type PipelineConfig,
  type PipelineResult,
  type SampleId,
} from './dsp/types';

type AnalyzerTab = 'waveform' | 'spectrogram' | 'eq' | 'dynamics';

function cloneConfig(cfg: PipelineConfig): PipelineConfig {
  return {
    noiseReduction: {
      ...cfg.noiseReduction,
      noisePrintRegion: cfg.noiseReduction.noisePrintRegion
        ? { ...cfg.noiseReduction.noisePrintRegion }
        : null,
    },
    eq: { ...cfg.eq },
    compressor: { ...cfg.compressor },
    loudness: { ...cfg.loudness },
  };
}

function formatTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('studio');
  const [analyzerTab, setAnalyzerTab] = useState<AnalyzerTab>('waveform');

  // Pipeline state
  const [config, setConfig] = useState<PipelineConfig>(() =>
    cloneConfig(PIPELINE_PRESETS[0].config)
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(
    PIPELINE_PRESETS[0].id
  );
  const [activeSampleId, setActiveSampleId] = useState<SampleId | null>('office_hvac');
  const [sourceName, setSourceName] = useState<string>(STUDIO_SAMPLES[0].title);

  // Raw source audio
  const [rawAudio, setRawAudio] = useState<{
    samples: Float32Array;
    sampleRate: number;
  }>(() => ({
    samples: generateStudioTestSample('office_hvac', 44100),
    sampleRate: 44100,
  }));

  // Processed DSP output
  const [result, setResult] = useState<PipelineResult>(() =>
    runAudioPipeline(rawAudio.samples, rawAudio.sampleRate, PIPELINE_PRESETS[0].config)
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Noise Print interactive selection mode
  const [isSelectingNoisePrint, setIsSelectingNoisePrint] = useState(false);

  // Audio playback & metering state
  const [listenMode, setListenMode] = useState<ListenMode>('processed');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [liveMeterDb, setLiveMeterDb] = useState(-72);

  // Microphone recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Web Audio engine refs (3 phase-locked sources for zero-click A/B/Delta switching)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourcesRef = useRef<{
    raw: AudioBufferSourceNode;
    proc: AudioBufferSourceNode;
    res: AudioBufferSourceNode;
  } | null>(null);
  const gainsRef = useRef<{
    raw: GainNode;
    proc: GainNode;
    res: GainNode;
  } | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playbackMetaRef = useRef<{
    startedAtCtxTime: number;
    offsetSec: number;
    durationSec: number;
    looping: boolean;
  }>({
    startedAtCtxTime: 0,
    offsetSec: 0,
    durationSec: 0,
    looping: true,
  });
  const rafRef = useRef<number | null>(null);
  const currentTimeRef = useRef<number>(0);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const stopPlaybackNodes = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourcesRef.current) {
      const { raw, proc, res } = sourcesRef.current;
      try {
        raw.stop();
        proc.stop();
        res.stop();
      } catch {
        // Already stopped
      }
      raw.disconnect();
      proc.disconnect();
      res.disconnect();
      sourcesRef.current = null;
    }
    if (gainsRef.current) {
      gainsRef.current.raw.disconnect();
      gainsRef.current.proc.disconnect();
      gainsRef.current.res.disconnect();
      gainsRef.current = null;
    }
    setLiveMeterDb(-72);
  }, []);

  // Re-run DSP pipeline cleanly with a short debounce whenever rawAudio or config changes
  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }

    setIsProcessing(true);
    const timer = window.setTimeout(() => {
      try {
        const nextRes = runAudioPipeline(rawAudio.samples, rawAudio.sampleRate, config);
        setResult(nextRes);
        setErrorMessage(null);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Error al ejecutar el pipeline DSP.'
        );
      } finally {
        setIsProcessing(false);
      }
    }, 95);

    return () => window.clearTimeout(timer);
  }, [rawAudio, config]);

  // Smoothly crossfade active A/B/Delta gain nodes without interrupting playback
  useEffect(() => {
    const ctx = audioCtxRef.current;
    const gains = gainsRef.current;
    if (!ctx || !gains) return;

    const now = ctx.currentTime;
    const tc = 0.014; // 14ms click-free crossfade
    gains.proc.gain.setTargetAtTime(listenMode === 'processed' ? 1 : 0, now, tc);
    gains.raw.gain.setTargetAtTime(listenMode === 'original' ? 1 : 0, now, tc);
    gains.res.gain.setTargetAtTime(listenMode === 'residual' ? 1 : 0, now, tc);
  }, [listenMode]);

  const startPlaybackFrom = useCallback(
    (offsetSec: number, targetResult: PipelineResult = result) => {
      stopPlaybackNodes();
      const ctx = ensureAudioContext();
      const dur = targetResult.durationSec;
      const clampedOffset = offsetSec >= dur - 0.03 ? 0 : Math.max(0, offsetSec);

      const makeBuffer = (samples: Float32Array) => {
        const buf = ctx.createBuffer(1, samples.length, targetResult.sampleRate);
        buf.getChannelData(0).set(samples);
        return buf;
      };

      const rawSrc = ctx.createBufferSource();
      const procSrc = ctx.createBufferSource();
      const resSrc = ctx.createBufferSource();

      rawSrc.buffer = makeBuffer(targetResult.rawMono);
      procSrc.buffer = makeBuffer(targetResult.processedMono);
      resSrc.buffer = makeBuffer(targetResult.noiseResidualMono);

      rawSrc.loop = isLooping;
      procSrc.loop = isLooping;
      resSrc.loop = isLooping;

      const rawGain = ctx.createGain();
      const procGain = ctx.createGain();
      const resGain = ctx.createGain();

      rawGain.gain.value = listenMode === 'original' ? 1 : 0;
      procGain.gain.value = listenMode === 'processed' ? 1 : 0;
      resGain.gain.value = listenMode === 'residual' ? 1 : 0;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyserRef.current = analyser;

      rawSrc.connect(rawGain);
      procSrc.connect(procGain);
      resSrc.connect(resGain);

      rawGain.connect(analyser);
      procGain.connect(analyser);
      resGain.connect(analyser);
      analyser.connect(ctx.destination);

      const startAt = ctx.currentTime + 0.015;
      rawSrc.start(startAt, clampedOffset);
      procSrc.start(startAt, clampedOffset);
      resSrc.start(startAt, clampedOffset);

      sourcesRef.current = { raw: rawSrc, proc: procSrc, res: resSrc };
      gainsRef.current = { raw: rawGain, proc: procGain, res: resGain };
      playbackMetaRef.current = {
        startedAtCtxTime: startAt,
        offsetSec: clampedOffset,
        durationSec: dur,
        looping: isLooping,
      };
      setIsPlaying(true);

      const meterBuf = new Float32Array(analyser.fftSize);
      const tick = () => {
        const meta = playbackMetaRef.current;
        const elapsed = Math.max(0, ctx.currentTime - meta.startedAtCtxTime);
        let pos = meta.offsetSec + elapsed;

        if (meta.looping && meta.durationSec > 0) {
          pos = pos % meta.durationSec;
        } else if (pos >= meta.durationSec) {
          currentTimeRef.current = 0;
          setCurrentTime(0);
          setIsPlaying(false);
          stopPlaybackNodes();
          return;
        }

        currentTimeRef.current = pos;
        setCurrentTime(pos);

        if (analyserRef.current) {
          analyserRef.current.getFloatTimeDomainData(meterBuf);
          let peak = 0;
          for (let i = 0; i < meterBuf.length; i++) {
            const v = Math.abs(meterBuf[i]);
            if (v > peak) peak = v;
          }
          setLiveMeterDb(linearToDb(peak, -72));
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [ensureAudioContext, isLooping, listenMode, result, stopPlaybackNodes]
  );

  // If pipeline finishes reprocessing while playing, seamlessly reload buffers at current position
  const prevResultRef = useRef<PipelineResult>(result);
  useEffect(() => {
    if (prevResultRef.current !== result) {
      prevResultRef.current = result;
      if (isPlaying) {
        startPlaybackFrom(currentTimeRef.current, result);
      }
    }
  }, [result, isPlaying, startPlaybackFrom]);

  // Keep loop flag synced on live nodes
  useEffect(() => {
    playbackMetaRef.current.looping = isLooping;
    if (sourcesRef.current) {
      sourcesRef.current.raw.loop = isLooping;
      sourcesRef.current.proc.loop = isLooping;
      sourcesRef.current.res.loop = isLooping;
    }
  }, [isLooping]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      stopPlaybackNodes();
      if (recordTimerRef.current !== null) clearInterval(recordTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close();
      }
    };
  }, [stopPlaybackNodes]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      stopPlaybackNodes();
      setIsPlaying(false);
    } else {
      startPlaybackFrom(currentTimeRef.current);
    }
  }, [isPlaying, startPlaybackFrom, stopPlaybackNodes]);

  const handleStop = useCallback(() => {
    stopPlaybackNodes();
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
  }, [stopPlaybackNodes]);

  const handleSeek = useCallback(
    (timeSec: number) => {
      const clamped = Math.min(result.durationSec, Math.max(0, timeSec));
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      if (isPlaying) {
        startPlaybackFrom(clamped);
      }
    },
    [isPlaying, result.durationSec, startPlaybackFrom]
  );

  // Studio keyboard shortcuts (Space = Play/Pause, A = A/B toggle, D = Residual Delta)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key.toLowerCase() === 'a') {
        setListenMode((prev) => (prev === 'processed' ? 'original' : 'processed'));
      } else if (e.key.toLowerCase() === 'd') {
        setListenMode((prev) => (prev === 'residual' ? 'processed' : 'residual'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay]);

  const handleSelectSample = (sampleId: SampleId) => {
    handleStop();
    const info = STUDIO_SAMPLES.find((s) => s.id === sampleId);
    const samples = generateStudioTestSample(sampleId, 44100);
    setActiveSampleId(sampleId);
    setSourceName(info?.title ?? sampleId);
    setRawAudio({ samples, sampleRate: 44100 });
    setConfig((prev) => ({
      ...prev,
      noiseReduction: { ...prev.noiseReduction, noisePrintRegion: null },
      eq: {
        ...prev.eq,
        humFreq: sampleId === 'remote_podcast' ? '50' : '60',
      },
    }));
  };

  const handleUploadFile = async (file: File) => {
    handleStop();
    setErrorMessage(null);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const ctx = ensureAudioContext();
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      // Cap extremely long files cleanly to 90 seconds for interactive browser STFT speed
      const maxSamples = decoded.sampleRate * 90;
      const monoFull = audioBufferToMono(decoded);
      const mono =
        monoFull.length > maxSamples ? monoFull.slice(0, maxSamples) : monoFull;

      setActiveSampleId(null);
      setSourceName(file.name);
      setRawAudio({ samples: mono, sampleRate: decoded.sampleRate });
      setConfig((prev) => ({
        ...prev,
        noiseReduction: { ...prev.noiseReduction, noisePrintRegion: null },
      }));
    } catch {
      setErrorMessage(
        'No se pudo decodificar el archivo de audio. Prueba con un formato WAV, MP3, OGG o M4A válido.'
      );
    }
  };

  const handleToggleRecord = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      if (recordTimerRef.current !== null) {
        clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      setIsRecording(false);
      return;
    }

    handleStop();
    setErrorMessage(null);
    try {
      // Request raw microphone signal without browser auto-denoising so our DSP pipeline cleans it
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      mediaStreamRef.current = stream;
      recordChunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        try {
          const blob = new Blob(recordChunksRef.current, {
            type: recorder.mimeType || 'audio/webm',
          });
          const buf = await blob.arrayBuffer();
          const ctx = ensureAudioContext();
          const decoded = await ctx.decodeAudioData(buf);
          const mono = audioBufferToMono(decoded);
          setActiveSampleId(null);
          setSourceName(`Grabación micrófono (${decoded.duration.toFixed(1)}s)`);
          setRawAudio({ samples: mono, sampleRate: decoded.sampleRate });
          setConfig((prev) => ({
            ...prev,
            noiseReduction: { ...prev.noiseReduction, noisePrintRegion: null },
          }));
        } catch {
          setErrorMessage('Error al decodificar la grabación del micrófono.');
        }
      };

      recorder.start();
      setRecordingSec(0);
      setIsRecording(true);
      const tStart = performance.now();
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((performance.now() - tStart) / 1000);
      }, 100);
    } catch {
      setErrorMessage(
        'No se obtuvo permiso de micrófono o no hay dispositivo de entrada disponible.'
      );
    }
  };

  const handleConfigChange = (next: PipelineConfig) => {
    setActivePresetId(null);
    setConfig(next);
  };

  const handleApplyPreset = (presetId: string) => {
    const found = PIPELINE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(presetId);
    const next = cloneConfig(found.config);
    // Preserve any manual noise print region if user captured one
    next.noiseReduction.noisePrintRegion = config.noiseReduction.noisePrintRegion;
    setConfig(next);
  };

  const handleToggleStage = (
    stageId: 'noiseReduction' | 'eq' | 'compressor' | 'loudness'
  ) => {
    setActivePresetId(null);
    setConfig((prev) => ({
      ...prev,
      [stageId]: {
        ...prev[stageId],
        enabled: !prev[stageId].enabled,
      },
    }));
  };

  const handleExportWav = () => {
    const blob = encodeWavBlob(result.processedMono, result.sampleRate, 24);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const cleanBase = sourceName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .toLowerCase();
    a.href = url;
    a.download = `${cleanBase || 'sonora_audio'}_master_${config.loudness.targetLufs.toFixed(0)}lufs_24bit.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const meterPercent = Math.min(100, Math.max(0, ((liveMeterDb + 60) / 60) * 100));
  const lufsDeltaFromTarget = Math.abs(
    result.processedMetrics.integratedLufs - config.loudness.targetLufs
  );
  const tpCompliant =
    result.processedMetrics.truePeakDb <= config.loudness.truePeakCeilingDb + 0.08;

  return (
    <div
      className="min-h-screen bg-[#0B0E14] text-[#E6EDF5] flex flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleUploadFile(file);
      }}
    >
      <TopBar
        activeView={activeView}
        onViewChange={setActiveView}
        onExportWav={handleExportWav}
        canExport={result.processedMono.length > 0}
      />

      {/* Compact mobile nav row (< md only) */}
      <div className="md:hidden flex items-center gap-1 px-3 py-1.5 border-b border-slate-800 bg-[#0E121B] overflow-x-auto">
        {(
          [
            { id: 'studio', label: 'Estudio' },
            { id: 'spectrogram', label: 'Espectrograma' },
            { id: 'chain', label: 'Cadena DSP' },
            { id: 'architecture', label: 'Arquitectura' },
          ] as { id: AppView; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveView(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
              activeView === item.id
                ? 'bg-slate-800 text-amber-300'
                : 'text-slate-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Drag & Drop File Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-[#0B0E14]/90 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
          <div className="border border-dashed border-amber-400/70 bg-[#121721] rounded-lg px-10 py-8 text-center space-y-2">
            <div className="text-base font-semibold text-amber-300">
              Suelta el archivo de audio para analizarlo
            </div>
            <div className="text-xs text-slate-400">
              Formatos compatibles: WAV, MP3, M4A, OGG, FLAC (procesamiento local sin subir archivos)
            </div>
          </div>
        </div>
      )}

      {/* Main Content Switcher */}
      {activeView === 'studio' && (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          {/* Left Mastering Control Rack */}
          <ControlRack
            config={config}
            activePresetId={activePresetId}
            activeSourceName={sourceName}
            activeSampleId={activeSampleId}
            isRecording={isRecording}
            recordingSec={recordingSec}
            isProcessing={isProcessing}
            isSelectingNoisePrint={isSelectingNoisePrint}
            onConfigChange={handleConfigChange}
            onApplyPreset={handleApplyPreset}
            onSelectSample={handleSelectSample}
            onUploadFile={handleUploadFile}
            onToggleRecord={handleToggleRecord}
            onToggleNoisePrintMode={() => {
              setAnalyzerTab('waveform');
              setIsSelectingNoisePrint((v) => !v);
            }}
            onResetDefault={() => handleApplyPreset(PIPELINE_PRESETS[0].id)}
          />

          {/* Main Mastering Stage */}
          <main className="flex-1 flex flex-col min-w-0 lg:h-[calc(100vh-3.5rem)] overflow-y-auto">
            {errorMessage && (
              <div className="mx-5 mt-4 px-4 py-2.5 bg-rose-950/60 border border-rose-500/40 rounded text-xs text-rose-200 flex items-center justify-between">
                <span>{errorMessage}</span>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="text-rose-300 hover:text-rose-100 ml-4"
                >
                  Cerrar
                </button>
              </div>
            )}

            {/* Transport + Real-Time A/B/Delta Switch + Live Output Meter */}
            <section className="px-5 py-3.5 border-b border-slate-800/90 bg-[#0E121B] flex flex-wrap items-center justify-between gap-4">
              {/* Transport controls */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pausar reproducción' : 'Iniciar reproducción'}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  {isPlaying ? (
                    <Pause className="w-4 h-4 fill-slate-950" />
                  ) : (
                    <Play className="w-4 h-4 fill-slate-950 ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleStop}
                  aria-label="Detener reproducción"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-[#161C28] hover:bg-[#1E2636] text-slate-300 border border-slate-800 transition-colors"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsLooping((v) => !v)}
                  aria-label="Alternar reproducción en bucle"
                  title="Bucle continuo"
                  className={`inline-flex items-center justify-center w-9 h-9 rounded-md border transition-colors ${
                    isLooping
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'bg-[#161C28] text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>

                <div className="ml-2 font-mono text-xs tabular-nums text-slate-300">
                  <span>{formatTime(currentTime)}</span>
                  <span className="text-slate-600 mx-1">/</span>
                  <span className="text-slate-500">{formatTime(result.durationSec)}</span>
                </div>
              </div>

              {/* Zero-Click Sample-Synced A/B/Delta Switcher */}
              <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-slate-800 rounded-md">
                {(
                  [
                    { id: 'processed', label: 'Procesado' },
                    { id: 'original', label: 'Original' },
                    { id: 'residual', label: 'Solo Ruido (Delta)' },
                  ] as { id: ListenMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setListenMode(m.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      listenMode === m.id
                        ? m.id === 'processed'
                          ? 'bg-amber-500/20 text-amber-300'
                          : m.id === 'original'
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-rose-500/20 text-rose-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Real-Time Output Peak Meter */}
              <div className="hidden xl:flex items-center gap-2.5 min-w-[180px]">
                <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <div className="flex-1 h-2 bg-[#0B0E14] border border-slate-800 rounded-xs overflow-hidden">
                  <div
                    className={`h-full transition-[width] duration-75 ${
                      liveMeterDb > -1.5
                        ? 'bg-rose-500'
                        : liveMeterDb > -8
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${meterPercent}%` }}
                  />
                </div>
                <span className="w-14 text-right font-mono text-[11px] tabular-nums text-slate-400">
                  {liveMeterDb <= -70 ? '-∞' : `${liveMeterDb.toFixed(1)}`} dB
                </span>
              </div>
            </section>

            {/* Primary Multi-Mode Analyzer Stage */}
            <section className="flex-1 flex flex-col min-h-[340px] bg-[#0D1119] border-b border-slate-800/90">
              {/* Analyzer Tab Bar */}
              <div className="flex items-center justify-between gap-4 px-5 pt-3 border-b border-slate-800/80 bg-[#10141D]">
                <div className="flex items-center gap-5 text-xs font-medium overflow-x-auto">
                  {(
                    [
                      { id: 'waveform', label: 'Forma de Onda y GR' },
                      { id: 'spectrogram', label: 'Espectrograma A/B' },
                      { id: 'eq', label: 'Curva EQ y FFT' },
                      { id: 'dynamics', label: 'Compresión Dinámica' },
                    ] as { id: AnalyzerTab; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setAnalyzerTab(tab.id)}
                      className={`pb-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        analyzerTab === tab.id
                          ? 'text-slate-100 border-amber-500'
                          : 'text-slate-400 border-transparent hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="hidden sm:flex items-center gap-2 pb-2.5 text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  <span>{(result.sampleRate / 1000).toFixed(1)} kHz</span>
                  <span aria-hidden="true">·</span>
                  <span>STFT 2048</span>
                  <span aria-hidden="true">·</span>
                  <span>Espacio: Play · A: A/B · D: Delta</span>
                </div>
              </div>

              {/* Active Visualizer */}
              <div className="flex-1 flex flex-col min-h-0">
                {analyzerTab === 'waveform' && (
                  <WaveformAnalyzer
                    result={result}
                    listenMode={listenMode}
                    currentTime={currentTime}
                    isSelectingNoisePrint={isSelectingNoisePrint}
                    noisePrintRegion={config.noiseReduction.noisePrintRegion}
                    onSeek={handleSeek}
                    onNoisePrintChange={(region) => {
                      setIsSelectingNoisePrint(false);
                      setConfig((prev) => ({
                        ...prev,
                        noiseReduction: {
                          ...prev.noiseReduction,
                          noisePrintRegion: region,
                        },
                      }));
                    }}
                  />
                )}

                {analyzerTab === 'spectrogram' && (
                  <SpectrogramView
                    rawSpectrogram={result.rawSpectrogram}
                    processedSpectrogram={result.processedSpectrogram}
                    currentTime={currentTime}
                    onSeek={handleSeek}
                  />
                )}

                {analyzerTab === 'eq' && (
                  <EqDynamicsView result={result} config={config} mode="eq" />
                )}

                {analyzerTab === 'dynamics' && (
                  <EqDynamicsView result={result} config={config} mode="dynamics" />
                )}
              </div>
            </section>

            {/* Bottom Quantitative Engineering Readout Strip (4 calibrated columns) */}
            <section className="grid grid-cols-2 xl:grid-cols-4 divide-y xl:divide-y-0 divide-x divide-slate-800/80 bg-[#10141D]">
              {/* Metric 1: Integrated Loudness */}
              <div className="p-4 space-y-1">
                <div className="text-[11px] text-slate-400">Sonoridad Integrada</div>
                <div className="flex items-baseline">
                  <span className="text-2xl font-mono font-semibold tabular-nums text-slate-100">
                    {result.processedMetrics.integratedLufs.toFixed(1)}
                  </span>
                  <span className="text-xs font-mono text-slate-400 ml-1.5">LUFS</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center gap-1.5">
                  <span>Orig {result.rawMetrics.integratedLufs.toFixed(1)}</span>
                  <span aria-hidden="true">·</span>
                  <span className={lufsDeltaFromTarget <= 0.6 ? 'text-emerald-400' : 'text-amber-300'}>
                    Obj {config.loudness.targetLufs.toFixed(1)}
                  </span>
                </div>
              </div>

              {/* Metric 2: True Peak */}
              <div className="p-4 space-y-1">
                <div className="text-[11px] text-slate-400">Pico Real (4× True Peak)</div>
                <div className="flex items-baseline">
                  <span className="text-2xl font-mono font-semibold tabular-nums text-slate-100">
                    {result.processedMetrics.truePeakDb.toFixed(2)}
                  </span>
                  <span className="text-xs font-mono text-slate-400 ml-1.5">dBTP</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums flex items-center gap-1.5">
                  <span className={tpCompliant ? 'text-emerald-400' : 'text-rose-400'}>
                    {tpCompliant ? 'Techo seguro' : 'Sobre techo'}
                  </span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-slate-400">
                    Lim -{result.limiterAttenuationDb.toFixed(1)} dB
                  </span>
                </div>
              </div>

              {/* Metric 3: SNR Improvement */}
              <div className="p-4 space-y-1">
                <div className="text-[11px] text-slate-400">Mejora de Ruido (SNR)</div>
                <div className="flex items-baseline">
                  <span className="text-2xl font-mono font-semibold tabular-nums text-amber-400">
                    +{result.snrImprovementDb.toFixed(1)}
                  </span>
                  <span className="text-xs font-mono text-slate-400 ml-1.5">dB</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center gap-1.5">
                  <span>Piso {result.processedMetrics.noiseFloorDb.toFixed(1)} dBFS</span>
                  <span aria-hidden="true">·</span>
                  <span>NR -{result.avgNoiseReductionDb.toFixed(1)} dB</span>
                </div>
              </div>

              {/* Metric 4: Transient Integrity & Compression */}
              <div className="p-4 space-y-1">
                <div className="text-[11px] text-slate-400">Preservación de Transitorios</div>
                <div className="flex items-baseline">
                  <span className="text-2xl font-mono font-semibold tabular-nums text-emerald-400">
                    {result.transientPreservationPct.toFixed(1)}
                  </span>
                  <span className="text-xs font-mono text-slate-400 ml-1.5">%</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-400 flex items-center gap-1.5">
                  <span>GR pico -{result.peakGainReductionDb.toFixed(1)} dB</span>
                  <span aria-hidden="true">·</span>
                  <span>LRA {result.processedMetrics.lraLu.toFixed(1)} LU</span>
                </div>
              </div>
            </section>
          </main>
        </div>
      )}

      {activeView === 'spectrogram' && (
        <div className="flex-1 flex flex-col max-w-[1440px] w-full mx-auto px-6 py-6 gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-xl font-semibold tracking-tight text-slate-100">
                Inspector Espectrográfico Comparativo A/B
              </h1>
              <p className="text-xs text-slate-400">
                Verifica la eliminación del piso de ruido y zumbidos armónicos mientras los armónicos vocales y líneas verticales de transitorios permanecen nítidos.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5 fill-slate-950" /> : <Play className="w-3.5 h-3.5 fill-slate-950" />}
                {isPlaying ? 'Pausar' : 'Reproducir'}
              </button>
              <button
                type="button"
                onClick={() =>
                  setListenMode((prev) => (prev === 'processed' ? 'original' : 'processed'))
                }
                className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#141923] border border-slate-700 rounded-md hover:bg-[#1B2230] transition-colors"
              >
                Escuchando: {listenMode === 'processed' ? 'Procesado' : listenMode === 'original' ? 'Original' : 'Solo Ruido'}
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-[480px] border border-slate-800 rounded-lg overflow-hidden bg-[#0D1119]">
            <SpectrogramView
              rawSpectrogram={result.rawSpectrogram}
              processedSpectrogram={result.processedSpectrogram}
              currentTime={currentTime}
              onSeek={handleSeek}
              expanded
            />
          </div>
        </div>
      )}

      {activeView === 'chain' && (
        <div className="flex-1 overflow-y-auto">
          <SignalChainView
            result={result}
            config={config}
            onToggleStage={handleToggleStage}
          />
        </div>
      )}

      {activeView === 'architecture' && (
        <div className="flex-1 overflow-y-auto">
          <ArchitectureView config={config} />
        </div>
      )}
    </div>
  );
}
