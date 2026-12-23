import React, { useEffect, useRef, useState } from 'react';
import type { SpectrogramData } from '../dsp/types';

interface SpectrogramViewProps {
  rawSpectrogram: SpectrogramData;
  processedSpectrogram: SpectrogramData;
  currentTime: number;
  onSeek: (timeSec: number) => void;
  expanded?: boolean;
}

type SpecMode = 'split' | 'processed' | 'original';

/** Calibrated studio acoustic colormap (Obsidian -> Deep Cobalt -> Copper -> Amber -> Ivory) */
function dbToRgb(db: number): [number, number, number] {
  const minDb = -92;
  const maxDb = -10;
  const t = Math.min(1, Math.max(0, (db - minDb) / (maxDb - minDb)));

  if (t < 0.25) {
    const u = t / 0.25;
    return [
      Math.round(9 + u * 11),
      Math.round(12 + u * 24),
      Math.round(18 + u * 44),
    ];
  } else if (t < 0.55) {
    const u = (t - 0.25) / 0.3;
    return [
      Math.round(20 + u * 118),
      Math.round(36 + u * 40),
      Math.round(62 + u * 10),
    ];
  } else if (t < 0.82) {
    const u = (t - 0.55) / 0.27;
    return [
      Math.round(138 + u * 107),
      Math.round(76 + u * 82),
      Math.round(72 - u * 61),
    ];
  } else {
    const u = (t - 0.82) / 0.18;
    return [
      Math.round(245 + u * 10),
      Math.round(158 + u * 88),
      Math.round(11 + u * 195),
    ];
  }
}

export const SpectrogramView: React.FC<SpectrogramViewProps> = ({
  rawSpectrogram,
  processedSpectrogram,
  currentTime,
  onSeek,
  expanded = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 800, height: expanded ? 460 : 300 });
  const [mode, setMode] = useState<SpecMode>('split');
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [probe, setProbe] = useState<{
    timeSec: number;
    freqHz: number;
    rawDb: number;
    procDb: number;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(300, Math.floor(entry.contentRect.width));
        const h = Math.max(expanded ? 380 : 220, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded]);

  const minFreq = 40;
  const maxFreq = Math.min(16000, rawSpectrogram.sampleRate / 2);
  const logMin = Math.log10(minFreq);
  const logMax = Math.log10(maxFreq);

  const yNormToFreq = (yNorm: number) => Math.pow(10, logMax - yNorm * (logMax - logMin));
  const freqToYNorm = (freq: number) => (logMax - Math.log10(Math.max(minFreq, freq))) / (logMax - logMin);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { width, height } = size;
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const padLeft = 52;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 26;
    const plotW = Math.max(10, Math.floor(width - padLeft - padRight));
    const plotH = Math.max(10, Math.floor(height - padTop - padBottom));

    ctx.fillStyle = '#0D1119';
    ctx.fillRect(0, 0, width, height);

    // Render pixel-accurate log-frequency spectrogram into an ImageData buffer
    const offscreen = document.createElement('canvas');
    offscreen.width = plotW;
    offscreen.height = plotH;
    const offCtx = offscreen.getContext('2d');
    if (offCtx) {
      const img = offCtx.createImageData(plotW, plotH);
      const data = img.data;
      const frames = rawSpectrogram.frames;
      const bins = rawSpectrogram.bins;
      const nyquist = rawSpectrogram.sampleRate / 2;

      // Precompute bin index per row (logarithmic frequency scale)
      const rowToBin = new Int32Array(plotH);
      for (let py = 0; py < plotH; py++) {
        const freq = yNormToFreq(py / Math.max(1, plotH - 1));
        const bin = Math.min(bins - 1, Math.max(0, Math.round((freq / nyquist) * (bins - 1))));
        rowToBin[py] = bin;
      }

      const splitPx = Math.floor(splitRatio * plotW);

      for (let px = 0; px < plotW; px++) {
        const frameIdx = Math.min(frames - 1, Math.floor((px / plotW) * frames));
        const useRaw =
          mode === 'original' || (mode === 'split' && px < splitPx);
        const srcMag = useRaw
          ? rawSpectrogram.magnitudesDb
          : processedSpectrogram.magnitudesDb;
        const frameBase = frameIdx * bins;

        for (let py = 0; py < plotH; py++) {
          const db = srcMag[frameBase + rowToBin[py]];
          const [r, g, b] = dbToRgb(db);
          const idx = (py * plotW + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      offCtx.putImageData(img, 0, 0);
      ctx.drawImage(offscreen, padLeft, padTop, plotW, plotH);
    }

    // Frequency grid lines (log scale)
    const freqTicks = [60, 120, 250, 500, 1000, 2000, 4000, 8000, 14000];
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const f of freqTicks) {
      if (f > maxFreq) continue;
      const y = padTop + freqToYNorm(f) * plotH;
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#94A3B8';
      const label = f >= 1000 ? `${f / 1000}k` : `${f}`;
      ctx.fillText(label, padLeft - 8, y);
    }

    // Time ticks
    const totalDur = Math.max(0.1, rawSpectrogram.durationSec);
    const tickStep = totalDur <= 4 ? 0.5 : totalDur <= 12 ? 1 : 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= totalDur + 0.001; t += tickStep) {
      const x = padLeft + (t / totalDur) * plotW;
      ctx.fillStyle = '#64748B';
      ctx.fillText(`${t.toFixed(1)}s`, x, padTop + plotH + 6);
    }

    // Split divider handle in A/B mode
    if (mode === 'split') {
      const sx = padLeft + splitRatio * plotW;
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, padTop);
      ctx.lineTo(sx, padTop + plotH);
      ctx.stroke();

      // Clean inline region labels
      ctx.font = '11px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
      ctx.fillRect(padLeft + 8, padTop + 8, 74, 20);
      ctx.fillStyle = '#7DD3FC';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Original', padLeft + 16, padTop + 18);

      ctx.fillStyle = 'rgba(11, 14, 20, 0.78)';
      ctx.fillRect(padLeft + plotW - 92, padTop + 8, 84, 20);
      ctx.fillStyle = '#FBBF24';
      ctx.textAlign = 'right';
      ctx.fillText('Procesado', padLeft + plotW - 16, padTop + 18);
    }

    // Playhead line
    const playX = padLeft + Math.min(1, Math.max(0, currentTime / totalDur)) * plotW;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(playX, padTop);
    ctx.lineTo(playX, padTop + plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    // Probe crosshair
    if (probe) {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(probe.x, padTop);
      ctx.lineTo(probe.x, padTop + plotH);
      ctx.moveTo(padLeft, probe.y);
      ctx.lineTo(padLeft + plotW, probe.y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft, padTop, plotW, plotH);
  }, [rawSpectrogram, processedSpectrogram, size, mode, splitRatio, currentTime, probe]);

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const padLeft = 52;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 26;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const plotH = Math.max(1, rect.height - padTop - padBottom);

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const relX = Math.min(1, Math.max(0, (x - padLeft) / plotW));
    const relY = Math.min(1, Math.max(0, (y - padTop) / plotH));

    if (isDraggingSplit && mode === 'split') {
      setSplitRatio(Math.min(0.95, Math.max(0.05, relX)));
    }

    const freqHz = yNormToFreq(relY);
    const timeSec = relX * rawSpectrogram.durationSec;
    const frameIdx = Math.min(
      rawSpectrogram.frames - 1,
      Math.floor(relX * rawSpectrogram.frames)
    );
    const nyquist = rawSpectrogram.sampleRate / 2;
    const binIdx = Math.min(
      rawSpectrogram.bins - 1,
      Math.max(0, Math.round((freqHz / nyquist) * (rawSpectrogram.bins - 1)))
    );

    const idx = frameIdx * rawSpectrogram.bins + binIdx;
    setProbe({
      timeSec,
      freqHz,
      rawDb: rawSpectrogram.magnitudesDb[idx] ?? -100,
      procDb: processedSpectrogram.magnitudesDb[idx] ?? -100,
      x: Math.min(padLeft + plotW, Math.max(padLeft, x)),
      y: Math.min(padTop + plotH, Math.max(padTop, y)),
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const padLeft = 52;
    const padRight = 16;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const relX = Math.min(1, Math.max(0, (e.clientX - rect.left - padLeft) / plotW));

    if (mode === 'split' && Math.abs(relX - splitRatio) < 0.05) {
      setIsDraggingSplit(true);
    } else {
      onSeek(relX * rawSpectrogram.durationSec);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/80 text-xs">
        {/* Segmented comparison selector */}
        <div className="flex items-center gap-1 p-0.5 bg-[#0B0E14] border border-slate-800 rounded-md">
          {(
            [
              { id: 'split', label: 'Dividido A/B' },
              { id: 'processed', label: 'Procesado' },
              { id: 'original', label: 'Original' },
            ] as { id: SpecMode; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === item.id
                  ? 'bg-slate-800 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Thermal Scale Legend */}
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <span>-90 dB</span>
          <div
            className="w-28 h-2 rounded-sm border border-slate-700"
            style={{
              background:
                'linear-gradient(90deg, #090C12 0%, #14243E 25%, #8A4C48 55%, #F59E0B 82%, #FEF3C7 100%)',
            }}
          />
          <span>-10 dB</span>
        </div>
      </div>

      <div ref={containerRef} className="relative flex-1 min-h-[260px] w-full select-none">
        <canvas
          ref={canvasRef}
          onMouseMove={handlePointerMove}
          onMouseDown={handleMouseDown}
          onMouseUp={() => setIsDraggingSplit(false)}
          onMouseLeave={() => {
            setIsDraggingSplit(false);
            setProbe(null);
          }}
          className="w-full h-full block cursor-crosshair"
        />

        {mode === 'split' && (
          <div className="pointer-events-none absolute bottom-8 right-5 bg-[#0B0E14]/85 border border-slate-800 px-2.5 py-1 rounded text-[11px] text-slate-400">
            Arrastra la línea blanca central para comparar ruido residual vs. señal limpia
          </div>
        )}

        {probe && (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 bg-[#0B0E14]/95 border border-slate-800 px-3 py-1 rounded text-[11px] font-mono tabular-nums text-slate-200 flex items-center gap-3 shadow-sm">
            <span>{probe.freqHz >= 1000 ? `${(probe.freqHz / 1000).toFixed(2)} kHz` : `${Math.round(probe.freqHz)} Hz`}</span>
            <span className="text-slate-500">·</span>
            <span>{probe.timeSec.toFixed(2)} s</span>
            <span className="text-slate-500">·</span>
            <span className="text-sky-400">Orig {probe.rawDb.toFixed(1)} dB</span>
            <span className="text-amber-400">Proc {probe.procDb.toFixed(1)} dB</span>
            <span className="text-emerald-400">
              Δ {(probe.procDb - probe.rawDb).toFixed(1)} dB
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
