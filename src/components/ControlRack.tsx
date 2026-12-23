import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Mic,
  Power,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import {
  LOUDNESS_STANDARDS,
  PIPELINE_PRESETS,
  STUDIO_SAMPLES,
  type HumFrequency,
  type LoudnessStandardId,
  type PipelineConfig,
  type SampleId,
} from '../dsp/types';

interface ControlRackProps {
  config: PipelineConfig;
  activePresetId: string | null;
  activeSourceName: string;
  activeSampleId: SampleId | null;
  isRecording: boolean;
  recordingSec: number;
  isProcessing: boolean;
  isSelectingNoisePrint: boolean;
  onConfigChange: (next: PipelineConfig) => void;
  onApplyPreset: (presetId: string) => void;
  onSelectSample: (sampleId: SampleId) => void;
  onUploadFile: (file: File) => void;
  onToggleRecord: () => void;
  onToggleNoisePrintMode: () => void;
  onResetDefault: () => void;
}

interface SliderRowProps {
  label: string;
  valueDisplay: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled?: boolean;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  valueDisplay,
  min,
  max,
  step,
  value,
  disabled,
  onChange,
}) => (
  <div className={`space-y-1 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
    <div className="flex items-center justify-between text-xs">
      <span className="text-slate-300">{label}</span>
      <span className="font-mono tabular-nums text-amber-300/95">{valueDisplay}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full dsp-slider"
    />
  </div>
);

export const ControlRack: React.FC<ControlRackProps> = ({
  config,
  activePresetId,
  activeSourceName,
  activeSampleId,
  isRecording,
  recordingSec,
  isProcessing,
  isSelectingNoisePrint,
  onConfigChange,
  onApplyPreset,
  onSelectSample,
  onUploadFile,
  onToggleRecord,
  onToggleNoisePrintMode,
  onResetDefault,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [openStages, setOpenStages] = useState<Record<string, boolean>>({
    nr: true,
    eq: true,
    comp: false,
    loud: false,
  });

  const toggleStageOpen = (key: string) => {
    setOpenStages((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
      e.target.value = '';
    }
  };

  const handleStandardChange = (stdId: LoudnessStandardId) => {
    const spec = LOUDNESS_STANDARDS[stdId];
    onConfigChange({
      ...config,
      loudness: {
        ...config.loudness,
        standard: stdId,
        targetLufs: spec.targetLufs,
        truePeakCeilingDb: spec.truePeakCeilingDb,
      },
    });
  };

  return (
    <aside className="w-full lg:w-[368px] shrink-0 bg-[#10141D] border-r border-slate-800/90 flex flex-col lg:h-[calc(100vh-3.5rem)]">
      {/* Scrollable Rack Area */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
        {/* Source Input Section */}
        <section className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-300 tracking-wide">
              Fuente de Audio
            </h2>
            <span className="text-[11px] font-mono text-slate-400 truncate max-w-[190px]" title={activeSourceName}>
              {activeSourceName}
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-[#161C28] hover:bg-[#1D2535] border border-slate-700/80 rounded-md transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-slate-400" />
              Cargar archivo
            </button>

            <button
              type="button"
              onClick={onToggleRecord}
              className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                isRecording
                  ? 'bg-rose-500/20 text-rose-200 border-rose-500/60 hover:bg-rose-500/30'
                  : 'bg-[#161C28] text-slate-200 border-slate-700/80 hover:bg-[#1D2535]'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-3 h-3 fill-rose-400 text-rose-400" />
                  <span className="font-mono tabular-nums">Detener {recordingSec.toFixed(1)}s</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5 text-amber-400" />
                  Grabar voz
                </>
              )}
            </button>
          </div>

          {/* Studio Test Bench Samples */}
          <div className="space-y-1.5 pt-1">
            <label htmlFor="sample-select" className="block text-[11px] text-slate-400">
              Banco de pruebas calibrado
            </label>
            <select
              id="sample-select"
              value={activeSampleId ?? ''}
              onChange={(e) => {
                if (e.target.value) onSelectSample(e.target.value as SampleId);
              }}
              className="w-full px-2.5 py-2 text-xs text-slate-200 bg-[#0B0E14] border border-slate-800 rounded-md focus:outline-none focus:border-amber-500"
            >
              {!activeSampleId && <option value="">Audio personalizado cargado</option>}
              {STUDIO_SAMPLES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Presets Bar */}
        <section className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-300 tracking-wide">
              Perfiles de Ingeniería
            </h2>
            <button
              type="button"
              onClick={onResetDefault}
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Restablecer
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {PIPELINE_PRESETS.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyPreset(preset.id)}
                  className={`px-2.5 py-1.5 text-left text-xs rounded-md border transition-colors truncate ${
                    active
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-200 font-medium'
                      : 'bg-[#0B0E14] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-slate-100'
                  }`}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>
        </section>

        {/* Stage 01: Adaptive Noise Reduction & Transient Preservation */}
        <section className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleStageOpen('nr')}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-100 hover:text-amber-300 transition-colors text-left"
            >
              {openStages.nr ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>01. Sustracción de Ruido</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onConfigChange({
                  ...config,
                  noiseReduction: {
                    ...config.noiseReduction,
                    enabled: !config.noiseReduction.enabled,
                  },
                })
              }
              aria-label="Activar o desactivar reducción de ruido"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                config.noiseReduction.enabled
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-slate-900 text-slate-500 border-slate-800'
              }`}
            >
              <Power className="w-3 h-3" />
              {config.noiseReduction.enabled ? 'Activo' : 'Bypass'}
            </button>
          </div>

          {openStages.nr && (
            <div className="space-y-3 pt-1">
              <SliderRow
                label="Reducción de fondo"
                valueDisplay={`-${config.noiseReduction.reductionDb.toFixed(0)} dB`}
                min={0}
                max={30}
                step={1}
                value={config.noiseReduction.reductionDb}
                disabled={!config.noiseReduction.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    noiseReduction: { ...config.noiseReduction, reductionDb: v },
                  })
                }
              />

              <SliderRow
                label="Protección de transitorios"
                valueDisplay={`${config.noiseReduction.transientGuard.toFixed(0)}%`}
                min={0}
                max={100}
                step={2}
                value={config.noiseReduction.transientGuard}
                disabled={!config.noiseReduction.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    noiseReduction: { ...config.noiseReduction, transientGuard: v },
                  })
                }
              />

              <SliderRow
                label="Sensibilidad adaptativa"
                valueDisplay={`${config.noiseReduction.sensitivity.toFixed(2)}×`}
                min={0.6}
                max={2.2}
                step={0.05}
                value={config.noiseReduction.sensitivity}
                disabled={!config.noiseReduction.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    noiseReduction: { ...config.noiseReduction, sensitivity: v },
                  })
                }
              />

              <SliderRow
                label="Piso espectral (anti-artefactos)"
                valueDisplay={`${config.noiseReduction.spectralFloorDb.toFixed(0)} dB`}
                min={-36}
                max={-8}
                step={1}
                value={config.noiseReduction.spectralFloorDb}
                disabled={!config.noiseReduction.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    noiseReduction: { ...config.noiseReduction, spectralFloorDb: v },
                  })
                }
              />

              <button
                type="button"
                disabled={!config.noiseReduction.enabled}
                onClick={onToggleNoisePrintMode}
                className={`w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded text-xs border transition-colors ${
                  isSelectingNoisePrint
                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                    : 'bg-[#0B0E14] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                {isSelectingNoisePrint
                  ? 'Seleccionando región en la onda...'
                  : config.noiseReduction.noisePrintRegion
                  ? `Perfil manual (${(
                      config.noiseReduction.noisePrintRegion.endSec -
                      config.noiseReduction.noisePrintRegion.startSec
                    ).toFixed(2)}s)`
                  : 'Capturar perfil de ruido en onda'}
              </button>
            </div>
          )}
        </section>

        {/* Stage 02: Corrective EQ */}
        <section className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleStageOpen('eq')}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-100 hover:text-amber-300 transition-colors text-left"
            >
              {openStages.eq ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>02. Ecualización Correctiva</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onConfigChange({
                  ...config,
                  eq: { ...config.eq, enabled: !config.eq.enabled },
                })
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                config.eq.enabled
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-slate-900 text-slate-500 border-slate-800'
              }`}
            >
              <Power className="w-3 h-3" />
              {config.eq.enabled ? 'Activo' : 'Bypass'}
            </button>
          </div>

          {openStages.eq && (
            <div className="space-y-3 pt-1">
              <SliderRow
                label="Filtro Pasa-Altos (24 dB/oct)"
                valueDisplay={`${config.eq.hpfFreq} Hz`}
                min={40}
                max={180}
                step={5}
                value={config.eq.hpfFreq}
                disabled={!config.eq.enabled}
                onChange={(v) =>
                  onConfigChange({ ...config, eq: { ...config.eq, hpfFreq: v } })
                }
              />

              {/* AC Mains Hum Notch Selector */}
              <div className={`space-y-1.5 ${!config.eq.enabled ? 'opacity-45 pointer-events-none' : ''}`}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">Notch zumbido eléctrico</span>
                  <span className="font-mono text-[11px] text-slate-400">1°–3° armónico</span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0B0E14] border border-slate-800 rounded-md">
                  {(
                    [
                      { id: 'off', label: 'Off' },
                      { id: '50', label: '50 Hz' },
                      { id: '60', label: '60 Hz' },
                    ] as { id: HumFrequency; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onConfigChange({ ...config, eq: { ...config.eq, humFreq: opt.id } })
                      }
                      className={`py-1 text-xs font-mono rounded transition-colors ${
                        config.eq.humFreq === opt.id
                          ? 'bg-slate-800 text-amber-300 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <SliderRow
                label={`Corte resonancia / barro (${config.eq.mudFreq} Hz)`}
                valueDisplay={`${config.eq.mudGainDb.toFixed(1)} dB`}
                min={-8}
                max={0}
                step={0.2}
                value={config.eq.mudGainDb}
                disabled={!config.eq.enabled}
                onChange={(v) =>
                  onConfigChange({ ...config, eq: { ...config.eq, mudGainDb: v } })
                }
              />

              <SliderRow
                label={`Presencia vocal (${(config.eq.presenceFreq / 1000).toFixed(1)} kHz)`}
                valueDisplay={`${config.eq.presenceGainDb >= 0 ? '+' : ''}${config.eq.presenceGainDb.toFixed(1)} dB`}
                min={-2}
                max={5}
                step={0.2}
                value={config.eq.presenceGainDb}
                disabled={!config.eq.enabled}
                onChange={(v) =>
                  onConfigChange({ ...config, eq: { ...config.eq, presenceGainDb: v } })
                }
              />

              <SliderRow
                label="Control de sibilancia (6.8 kHz)"
                valueDisplay={`${config.eq.deEssGainDb.toFixed(1)} dB`}
                min={-8}
                max={0}
                step={0.2}
                value={config.eq.deEssGainDb}
                disabled={!config.eq.enabled}
                onChange={(v) =>
                  onConfigChange({ ...config, eq: { ...config.eq, deEssGainDb: v } })
                }
              />

              <SliderRow
                label="Pasa-Bajos ultrasónico"
                valueDisplay={`${(config.eq.lpfFreq / 1000).toFixed(1)} kHz`}
                min={10000}
                max={20000}
                step={500}
                value={config.eq.lpfFreq}
                disabled={!config.eq.enabled}
                onChange={(v) =>
                  onConfigChange({ ...config, eq: { ...config.eq, lpfFreq: v } })
                }
              />
            </div>
          )}
        </section>

        {/* Stage 03: Dynamics Compressor */}
        <section className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleStageOpen('comp')}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-100 hover:text-amber-300 transition-colors text-left"
            >
              {openStages.comp ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>03. Compresión Dinámica</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onConfigChange({
                  ...config,
                  compressor: { ...config.compressor, enabled: !config.compressor.enabled },
                })
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                config.compressor.enabled
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-slate-900 text-slate-500 border-slate-800'
              }`}
            >
              <Power className="w-3 h-3" />
              {config.compressor.enabled ? 'Activo' : 'Bypass'}
            </button>
          </div>

          {openStages.comp && (
            <div className="space-y-3 pt-1">
              <SliderRow
                label="Umbral (Threshold)"
                valueDisplay={`${config.compressor.thresholdDb.toFixed(0)} dB`}
                min={-36}
                max={-4}
                step={1}
                value={config.compressor.thresholdDb}
                disabled={!config.compressor.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    compressor: { ...config.compressor, thresholdDb: v },
                  })
                }
              />

              <SliderRow
                label="Relación (Ratio)"
                valueDisplay={`${config.compressor.ratio.toFixed(1)}:1`}
                min={1.2}
                max={8.0}
                step={0.1}
                value={config.compressor.ratio}
                disabled={!config.compressor.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    compressor: { ...config.compressor, ratio: v },
                  })
                }
              />

              <SliderRow
                label="Ataque (preserva pegada)"
                valueDisplay={`${config.compressor.attackMs.toFixed(0)} ms`}
                min={2}
                max={50}
                step={1}
                value={config.compressor.attackMs}
                disabled={!config.compressor.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    compressor: { ...config.compressor, attackMs: v },
                  })
                }
              />

              <SliderRow
                label="Liberación (Release)"
                valueDisplay={`${config.compressor.releaseMs.toFixed(0)} ms`}
                min={40}
                max={350}
                step={5}
                value={config.compressor.releaseMs}
                disabled={!config.compressor.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    compressor: { ...config.compressor, releaseMs: v },
                  })
                }
              />

              <SliderRow
                label="Codo suave (Soft Knee)"
                valueDisplay={`${config.compressor.kneeDb.toFixed(0)} dB`}
                min={0}
                max={12}
                step={1}
                value={config.compressor.kneeDb}
                disabled={!config.compressor.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    compressor: { ...config.compressor, kneeDb: v },
                  })
                }
              />
            </div>
          )}
        </section>

        {/* Stage 04: Professional Loudness Normalization */}
        <section className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleStageOpen('loud')}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-100 hover:text-amber-300 transition-colors text-left"
            >
              {openStages.loud ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>04. Normalización LUFS</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onConfigChange({
                  ...config,
                  loudness: { ...config.loudness, enabled: !config.loudness.enabled },
                })
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                config.loudness.enabled
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-slate-900 text-slate-500 border-slate-800'
              }`}
            >
              <Power className="w-3 h-3" />
              {config.loudness.enabled ? 'Activo' : 'Bypass'}
            </button>
          </div>

          {openStages.loud && (
            <div className="space-y-3 pt-1">
              <div className={`space-y-1.5 ${!config.loudness.enabled ? 'opacity-45 pointer-events-none' : ''}`}>
                <label htmlFor="loudness-std" className="block text-xs text-slate-300">
                  Estándar profesional
                </label>
                <select
                  id="loudness-std"
                  value={config.loudness.standard}
                  onChange={(e) => handleStandardChange(e.target.value as LoudnessStandardId)}
                  className="w-full px-2.5 py-2 text-xs text-slate-200 bg-[#0B0E14] border border-slate-800 rounded-md focus:outline-none focus:border-amber-500"
                >
                  {Object.values(LOUDNESS_STANDARDS).map((spec) => (
                    <option key={spec.id} value={spec.id}>
                      {spec.name} ({spec.targetLufs} LUFS)
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {LOUDNESS_STANDARDS[config.loudness.standard].context}
                </p>
              </div>

              <SliderRow
                label="Objetivo integrado"
                valueDisplay={`${config.loudness.targetLufs.toFixed(1)} LUFS`}
                min={-26}
                max={-11}
                step={0.5}
                value={config.loudness.targetLufs}
                disabled={!config.loudness.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    loudness: { ...config.loudness, targetLufs: v },
                  })
                }
              />

              <SliderRow
                label="Techo True Peak (4× oversamp.)"
                valueDisplay={`${config.loudness.truePeakCeilingDb.toFixed(1)} dBTP`}
                min={-3.0}
                max={-0.3}
                step={0.1}
                value={config.loudness.truePeakCeilingDb}
                disabled={!config.loudness.enabled}
                onChange={(v) =>
                  onConfigChange({
                    ...config,
                    loudness: { ...config.loudness, truePeakCeilingDb: v },
                  })
                }
              />
            </div>
          )}
        </section>
      </div>

      {/* Bottom Compact Processing Indicator */}
      <div className="px-4 py-3 border-t border-slate-800/90 bg-[#0D1119] flex items-center justify-between text-xs">
        <span className="text-slate-400">
          {isProcessing ? 'Procesando cadena DSP...' : 'Cadena actualizada en tiempo real'}
        </span>
        <span className="font-mono text-[11px] text-slate-500">4 etapas</span>
      </div>
    </aside>
  );
};
