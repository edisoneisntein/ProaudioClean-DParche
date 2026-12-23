import React from 'react';
import { ArrowRight, Power } from 'lucide-react';
import type { PipelineConfig, PipelineResult, StageTelemetry } from '../dsp/types';

interface SignalChainViewProps {
  result: PipelineResult;
  config: PipelineConfig;
  onToggleStage: (stageId: 'noiseReduction' | 'eq' | 'compressor' | 'loudness') => void;
}

export const SignalChainView: React.FC<SignalChainViewProps> = ({
  result,
  config,
  onToggleStage,
}) => {
  const isToggleable = (
    id: StageTelemetry['id']
  ): id is 'noiseReduction' | 'eq' | 'compressor' | 'loudness' => id !== 'input';

  return (
    <div className="max-w-[1360px] mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Cadena de Procesamiento y Medición por Etapa
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            Inspección en serie del flujo de señal desde la captura sin procesar hasta el limitador True Peak. Activa o desactiva cada módulo para aislar su contribución real sobre el audio actual.
          </p>
        </div>

        <div className="flex items-center gap-6 text-xs font-mono tabular-nums text-slate-400">
          <span>Frecuencia: {(result.sampleRate / 1000).toFixed(1)} kHz</span>
          <span aria-hidden="true">·</span>
          <span>Duración: {result.durationSec.toFixed(2)} s</span>
          <span aria-hidden="true">·</span>
          <span>Cálculo: {result.processingTimeMs.toFixed(0)} ms</span>
        </div>
      </div>

      {/* Horizontal Flow Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        {result.stageTelemetry.map((stage, idx) => {
          const rmsDelta = stage.rmsOutDb - stage.rmsInDb;
          const toggleableId = isToggleable(stage.id) ? stage.id : null;
          return (
            <div key={stage.id} className="relative flex flex-col">
              <div
                className={`flex-1 flex flex-col justify-between p-5 rounded-lg border transition-colors ${
                  stage.active
                    ? 'bg-[#121721] border-slate-800'
                    : 'bg-[#0D1017] border-slate-800/50 opacity-65'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-100 leading-snug">
                      {stage.label}
                    </h2>
                    {toggleableId && (
                      <button
                        type="button"
                        onClick={() => onToggleStage(toggleableId)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border shrink-0 transition-colors ${
                          stage.active
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                            : 'bg-slate-900 text-slate-500 border-slate-800'
                        }`}
                      >
                        <Power className="w-3 h-3" />
                        {stage.active ? 'On' : 'Off'}
                      </button>
                    )}
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-400">{stage.primaryMetricLabel}</div>
                    <div className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-0.5">
                      {stage.primaryMetricValue}
                    </div>
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed">{stage.detailNote}</p>
                </div>

                {/* Stage I/O Metering Footer */}
                <div className="mt-5 pt-3 border-t border-slate-800/80 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                  <div>
                    <div className="text-slate-500">RMS Salida</div>
                    <div className="text-slate-200">{stage.rmsOutDb.toFixed(1)} dBFS</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Delta RMS</div>
                    <div
                      className={
                        Math.abs(rmsDelta) < 0.1
                          ? 'text-slate-400'
                          : rmsDelta > 0
                          ? 'text-emerald-400'
                          : 'text-sky-400'
                      }
                    >
                      {rmsDelta >= 0 ? '+' : ''}
                      {rmsDelta.toFixed(1)} dB
                    </div>
                  </div>
                </div>
              </div>

              {idx < result.stageTelemetry.length - 1 && (
                <div className="hidden xl:flex absolute -right-3 top-1/2 -translate-y-1/2 z-10 w-6 h-6 items-center justify-center rounded-full bg-[#0B0E14] border border-slate-700 text-slate-400">
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Before / After Comparative Table */}
      <div className="bg-[#121721] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">
            Auditoría Acústica Comparativa (Original vs. Masterizado)
          </h3>
          <span className="text-xs font-mono text-slate-400">
            Estándar objetivo: {config.loudness.targetLufs.toFixed(1)} LUFS / {config.loudness.truePeakCeilingDb.toFixed(1)} dBTP
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 bg-[#0E121B]">
                <th className="py-3 px-5 font-medium">Parámetro Acústico</th>
                <th className="py-3 px-5 font-medium font-mono">Entrada Original</th>
                <th className="py-3 px-5 font-medium font-mono">Salida Procesada</th>
                <th className="py-3 px-5 font-medium font-mono">Diferencia / Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              <tr>
                <td className="py-3 px-5 font-sans text-slate-200">Sonoridad Integrada (ITU-R BS.1770-4)</td>
                <td className="py-3 px-5 text-sky-300">{result.rawMetrics.integratedLufs.toFixed(2)} LUFS</td>
                <td className="py-3 px-5 text-amber-300 font-semibold">{result.processedMetrics.integratedLufs.toFixed(2)} LUFS</td>
                <td className="py-3 px-5 text-slate-300">
                  {(result.processedMetrics.integratedLufs - result.rawMetrics.integratedLufs) >= 0 ? '+' : ''}
                  {(result.processedMetrics.integratedLufs - result.rawMetrics.integratedLufs).toFixed(2)} LU
                </td>
              </tr>
              <tr>
                <td className="py-3 px-5 font-sans text-slate-200">Pico Real 4× Oversampled (True Peak)</td>
                <td className="py-3 px-5 text-sky-300">{result.rawMetrics.truePeakDb.toFixed(2)} dBTP</td>
                <td className="py-3 px-5 text-amber-300 font-semibold">{result.processedMetrics.truePeakDb.toFixed(2)} dBTP</td>
                <td className="py-3 px-5 text-emerald-400">
                  {result.processedMetrics.truePeakDb <= config.loudness.truePeakCeilingDb + 0.05
                    ? 'Dentro de techo True Peak'
                    : 'Por encima del techo'}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-5 font-sans text-slate-200">Piso de Ruido Estimado (percentil 12%)</td>
                <td className="py-3 px-5 text-sky-300">{result.rawMetrics.noiseFloorDb.toFixed(1)} dBFS</td>
                <td className="py-3 px-5 text-amber-300 font-semibold">{result.processedMetrics.noiseFloorDb.toFixed(1)} dBFS</td>
                <td className="py-3 px-5 text-emerald-400">
                  +{result.snrImprovementDb.toFixed(1)} dB mejora SNR
                </td>
              </tr>
              <tr>
                <td className="py-3 px-5 font-sans text-slate-200">Rango de Sonoridad (LRA)</td>
                <td className="py-3 px-5 text-sky-300">{result.rawMetrics.lraLu.toFixed(1)} LU</td>
                <td className="py-3 px-5 text-amber-300 font-semibold">{result.processedMetrics.lraLu.toFixed(1)} LU</td>
                <td className="py-3 px-5 text-slate-300">
                  Pico GR: -{result.peakGainReductionDb.toFixed(1)} dB
                </td>
              </tr>
              <tr>
                <td className="py-3 px-5 font-sans text-slate-200">Factor de Cresta y Transitorios</td>
                <td className="py-3 px-5 text-sky-300">{result.rawMetrics.crestFactorDb.toFixed(1)} dB</td>
                <td className="py-3 px-5 text-amber-300 font-semibold">{result.processedMetrics.crestFactorDb.toFixed(1)} dB</td>
                <td className="py-3 px-5 text-emerald-400">
                  {result.transientPreservationPct.toFixed(1)}% transitorios preservados
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
