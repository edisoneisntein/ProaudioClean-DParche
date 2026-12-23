import React, { useMemo, useState } from 'react';
import { computeCompressorOutputDb } from '../dsp/compressor';
import { computeEqMagnitudeResponseDb } from '../dsp/eq';
import type { PipelineConfig, PipelineResult } from '../dsp/types';

interface EqDynamicsViewProps {
  result: PipelineResult;
  config: PipelineConfig;
  mode: 'eq' | 'dynamics';
}

export const EqDynamicsView: React.FC<EqDynamicsViewProps> = ({
  result,
  config,
  mode,
}) => {
  const [eqProbe, setEqProbe] = useState<{ freq: number; eqDb: number; x: number } | null>(null);

  const minFreq = 20;
  const maxFreq = 20000;
  const logMin = Math.log10(minFreq);
  const logMax = Math.log10(maxFreq);

  const eqChartData = useMemo(() => {
    const numPoints = 220;
    const freqs = new Float32Array(numPoints);
    for (let i = 0; i < numPoints; i++) {
      const u = i / (numPoints - 1);
      freqs[i] = Math.pow(10, logMin + u * (logMax - logMin));
    }
    const responseDb = computeEqMagnitudeResponseDb(config.eq, result.sampleRate, freqs);
    return { freqs, responseDb };
  }, [config.eq, result.sampleRate]);

  if (mode === 'eq') {
    const W = 820;
    const H = 280;
    const padL = 48;
    const padR = 20;
    const padT = 20;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const freqToX = (f: number) =>
      padL + ((Math.log10(Math.min(maxFreq, Math.max(minFreq, f))) - logMin) / (logMax - logMin)) * plotW;

    // EQ Gain Y axis: +12 dB to -24 dB
    const eqDbToY = (db: number) => padT + ((12 - Math.max(-24, Math.min(12, db))) / 36) * plotH;

    // Spectrum Magnitude Y axis: -10 dB to -95 dB mapped nicely into background
    const specDbToY = (db: number) => padT + ((-10 - Math.max(-95, Math.min(-10, db))) / 85) * plotH;

    const buildSpectrumPath = (specDb: Float32Array) => {
      const pts: string[] = [];
      for (let i = 1; i < result.spectrumFreqs.length; i++) {
        const f = result.spectrumFreqs[i];
        if (f < minFreq || f > maxFreq) continue;
        const x = freqToX(f);
        const y = specDbToY(specDb[i]);
        pts.push(`${pts.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
      }
      return pts.join(' ');
    };

    const eqPath = Array.from(eqChartData.freqs)
      .map((f, i) => `${i === 0 ? 'M' : 'L'}${freqToX(f).toFixed(1)},${eqDbToY(eqChartData.responseDb[i]).toFixed(1)}`)
      .join(' ');

    const rawSpecPath = buildSpectrumPath(result.rawSpectrumDb);
    const procSpecPath = buildSpectrumPath(result.processedSpectrumDb);
    const noiseSpecPath = buildSpectrumPath(result.noiseProfileDb);

    const gridFreqs = [30, 60, 100, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const gridDbs = [12, 6, 0, -6, -12, -18, -24];

    const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const scaleX = W / rect.width;
      const svgX = (e.clientX - rect.left) * scaleX;
      const u = Math.min(1, Math.max(0, (svgX - padL) / plotW));
      const freq = Math.pow(10, logMin + u * (logMax - logMin));
      const idx = Math.min(eqChartData.responseDb.length - 1, Math.round(u * (eqChartData.responseDb.length - 1)));
      setEqProbe({ freq, eqDb: eqChartData.responseDb[idx], x: padL + u * plotW });
    };

    return (
      <div className="flex flex-col h-full">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/80 text-xs">
          <div className="flex items-center gap-4 text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 bg-amber-400" />
              Transferencia EQ (dB)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 bg-sky-400/70" />
              Espectro Original
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 bg-emerald-400/80" />
              Espectro Limpio
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 border-t border-dashed border-rose-400" />
              Perfil de Ruido
            </span>
          </div>

          {eqProbe && (
            <div className="font-mono text-[11px] tabular-nums text-slate-200">
              {eqProbe.freq >= 1000 ? `${(eqProbe.freq / 1000).toFixed(2)} kHz` : `${Math.round(eqProbe.freq)} Hz`}
              <span className="mx-2 text-slate-600">·</span>
              <span className="text-amber-400">
                EQ {eqProbe.eqDb >= 0 ? '+' : ''}{eqProbe.eqDb.toFixed(1)} dB
              </span>
            </div>
          )}
        </div>

        <div className="flex-1 min-h-[260px] p-3 bg-[#0D1119] flex items-center justify-center">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-full max-h-[320px] cursor-crosshair select-none"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setEqProbe(null)}
          >
            {/* Vertical log frequency lines */}
            {gridFreqs.map((f) => {
              const x = freqToX(f);
              return (
                <g key={f}>
                  <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#1E293B" strokeWidth="1" />
                  <text
                    x={x}
                    y={padT + plotH + 16}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {f >= 1000 ? `${f / 1000}k` : f}
                  </text>
                </g>
              );
            })}

            {/* Horizontal dB grid lines */}
            {gridDbs.map((db) => {
              const y = eqDbToY(db);
              const isZero = db === 0;
              return (
                <g key={db}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={padL + plotW}
                    y2={y}
                    stroke={isZero ? 'rgba(148,163,184,0.32)' : '#1E293B'}
                    strokeWidth={isZero ? '1.2' : '1'}
                  />
                  <text
                    x={padL - 8}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {db > 0 ? `+${db}` : db}
                  </text>
                </g>
              );
            })}

            {/* Raw FFT Spectrum */}
            <path d={rawSpecPath} fill="none" stroke="rgba(56, 189, 248, 0.45)" strokeWidth="1.25" />

            {/* Estimated Noise Floor Profile */}
            <path
              d={noiseSpecPath}
              fill="none"
              stroke="rgba(244, 63, 94, 0.6)"
              strokeWidth="1.2"
              strokeDasharray="4 3"
            />

            {/* Processed FFT Spectrum */}
            <path d={procSpecPath} fill="none" stroke="rgba(52, 211, 153, 0.72)" strokeWidth="1.35" />

            {/* Exact Biquad EQ Transfer Curve */}
            <path
              d={eqPath}
              fill="none"
              stroke={config.eq.enabled ? '#F59E0B' : '#475569'}
              strokeWidth="2.2"
            />

            {/* Active EQ node markers */}
            {config.eq.enabled && (
              <>
                <circle
                  cx={freqToX(config.eq.hpfFreq)}
                  cy={eqDbToY(-3)}
                  r="4"
                  fill="#0B0E14"
                  stroke="#F59E0B"
                  strokeWidth="2"
                />
                <circle
                  cx={freqToX(config.eq.mudFreq)}
                  cy={eqDbToY(config.eq.mudGainDb)}
                  r="4"
                  fill="#0B0E14"
                  stroke="#F59E0B"
                  strokeWidth="2"
                />
                <circle
                  cx={freqToX(config.eq.presenceFreq)}
                  cy={eqDbToY(config.eq.presenceGainDb)}
                  r="4"
                  fill="#0B0E14"
                  stroke="#F59E0B"
                  strokeWidth="2"
                />
                <circle
                  cx={freqToX(6800)}
                  cy={eqDbToY(config.eq.deEssGainDb)}
                  r="4"
                  fill="#0B0E14"
                  stroke="#F59E0B"
                  strokeWidth="2"
                />
              </>
            )}

            {/* Hover crosshair */}
            {eqProbe && (
              <line
                x1={eqProbe.x}
                y1={padT}
                x2={eqProbe.x}
                y2={padT + plotH}
                stroke="rgba(248, 250, 252, 0.35)"
                strokeDasharray="3 3"
              />
            )}

            <rect x={padL} y={padT} width={plotW} height={plotH} fill="none" stroke="#1E293B" />
          </svg>
        </div>
      </div>
    );
  }

  // Dynamics Transfer Curve & Gain Reduction Timeline View
  const { thresholdDb, ratio, kneeDb, enabled } = config.compressor;
  const minDb = -48;
  const maxDb = 0;

  const boxSize = 240;
  const pad = 34;
  const inner = boxSize - pad * 1.5;

  const dbToCoordX = (db: number) => pad + ((db - minDb) / (maxDb - minDb)) * inner;
  const dbToCoordY = (db: number) => pad * 0.5 + ((maxDb - db) / (maxDb - minDb)) * inner;

  const transferPts: string[] = [];
  for (let db = minDb; db <= maxDb; db += 0.5) {
    const outDb = enabled
      ? computeCompressorOutputDb(db, thresholdDb, ratio, kneeDb)
      : db;
    const x = dbToCoordX(db);
    const y = dbToCoordY(Math.min(maxDb, Math.max(minDb, outDb)));
    transferPts.push(`${transferPts.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const grW = 460;
  const grH = 210;
  const grPts = Array.from(result.gainReductionTimeline)
    .map((val, i) => {
      const x = 36 + (i / Math.max(1, result.gainReductionTimeline.length - 1)) * (grW - 48);
      const y = 16 + (Math.min(18, Math.abs(val)) / 18) * (grH - 42);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800/80 text-xs text-slate-400">
        <span>Característica de compresión (Soft Knee) y envolvente de reducción de ganancia</span>
        <span className="font-mono tabular-nums text-amber-300">
          Umbral {thresholdDb} dB · Ratio {ratio.toFixed(1)}:1 · Codo {kneeDb} dB
        </span>
      </div>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 bg-[#0D1119] items-center">
        {/* Transfer Curve */}
        <div className="lg:col-span-5 flex flex-col items-center">
          <svg viewBox={`0 0 ${boxSize} ${boxSize}`} className="w-full max-w-[260px] h-auto">
            {[-48, -36, -24, -12, 0].map((tick) => {
              const x = dbToCoordX(tick);
              const y = dbToCoordY(tick);
              return (
                <g key={tick}>
                  <line x1={x} y1={pad * 0.5} x2={x} y2={pad * 0.5 + inner} stroke="#1E293B" />
                  <line x1={pad} y1={y} x2={pad + inner} y2={y} stroke="#1E293B" />
                  <text
                    x={x}
                    y={pad * 0.5 + inner + 14}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="9"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {tick}
                  </text>
                  <text
                    x={pad - 6}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748B"
                    fontSize="9"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {/* 1:1 Unity Reference Line */}
            <line
              x1={dbToCoordX(minDb)}
              y1={dbToCoordY(minDb)}
              x2={dbToCoordX(maxDb)}
              y2={dbToCoordY(maxDb)}
              stroke="#475569"
              strokeDasharray="4 4"
            />

            {/* Threshold marker */}
            {enabled && (
              <line
                x1={dbToCoordX(thresholdDb)}
                y1={pad * 0.5}
                x2={dbToCoordX(thresholdDb)}
                y2={pad * 0.5 + inner}
                stroke="rgba(56, 189, 248, 0.45)"
                strokeDasharray="2 2"
              />
            )}

            {/* Transfer Function */}
            <path
              d={transferPts.join(' ')}
              fill="none"
              stroke={enabled ? '#F59E0B' : '#64748B'}
              strokeWidth="2.5"
            />
            <rect x={pad} y={pad * 0.5} width={inner} height={inner} fill="none" stroke="#334155" />
          </svg>
          <span className="text-[11px] font-mono text-slate-400 mt-1">
            Entrada (dBFS) → Salida (dBFS)
          </span>
        </div>

        {/* Gain Reduction Timeline */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="text-slate-300 font-medium">Reducción de ganancia temporal (GR)</span>
            <span className="font-mono tabular-nums text-rose-400">
              Pico GR: -{result.peakGainReductionDb.toFixed(1)} dB
            </span>
          </div>
          <svg viewBox={`0 0 ${grW} ${grH}`} className="w-full h-auto bg-[#0B0E14] border border-slate-800 rounded">
            {[0, -6, -12, -18].map((db) => {
              const y = 16 + (Math.abs(db) / 18) * (grH - 42);
              return (
                <g key={db}>
                  <line x1={36} y1={y} x2={grW - 12} y2={y} stroke="#1E293B" />
                  <text
                    x={30}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748B"
                    fontSize="9"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {db}
                  </text>
                </g>
              );
            })}
            <path d={grPts} fill="none" stroke="#FB7185" strokeWidth="1.6" />
          </svg>
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 mt-1.5 tabular-nums">
            <span>Ataque {config.compressor.attackMs} ms · Liberación {config.compressor.releaseMs} ms</span>
            <span>Rango dinámico (LRA): {result.processedMetrics.lraLu.toFixed(1)} LU</span>
          </div>
        </div>
      </div>
    </div>
  );
};
