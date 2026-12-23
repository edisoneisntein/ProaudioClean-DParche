import React, { useEffect, useRef, useState } from 'react';
import type { ListenMode, PipelineResult } from '../dsp/types';

interface WaveformAnalyzerProps {
  result: PipelineResult;
  listenMode: ListenMode;
  currentTime: number;
  isSelectingNoisePrint: boolean;
  noisePrintRegion: { startSec: number; endSec: number } | null;
  onSeek: (timeSec: number) => void;
  onNoisePrintChange: (region: { startSec: number; endSec: number } | null) => void;
}

export const WaveformAnalyzer: React.FC<WaveformAnalyzerProps> = ({
  result,
  listenMode,
  currentTime,
  isSelectingNoisePrint,
  noisePrintRegion,
  onSeek,
  onNoisePrintChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 800, height: 300 });
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    timeSec: number;
    grDb: number;
  } | null>(null);
  const [dragStartSec, setDragStartSec] = useState<number | null>(null);
  const [dragCurrentSec, setDragCurrentSec] = useState<number | null>(null);
  const [showGrOverlay, setShowGrOverlay] = useState(true);
  const [showTransients, setShowTransients] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(300, Math.floor(entry.contentRect.width));
        const h = Math.max(220, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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

    const padLeft = 48;
    const padRight = 14;
    const padTop = 18;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const midY = padTop + plotH / 2;

    // Background
    ctx.fillStyle = '#0D1119';
    ctx.fillRect(0, 0, width, height);

    // Subtle horizontal dB grid lines
    const dbLevels = [
      { label: '0 dB', amp: 1.0 },
      { label: '-6', amp: 0.5 },
      { label: '-12', amp: 0.25 },
      { label: '-∞', amp: 0 },
    ];

    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const lvl of dbLevels) {
      if (lvl.amp === 0) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, midY);
        ctx.lineTo(padLeft + plotW, midY);
        ctx.stroke();
        ctx.fillStyle = '#64748B';
        ctx.fillText(lvl.label, padLeft - 8, midY);
      } else {
        const dy = (plotH / 2) * lvl.amp;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, midY - dy);
        ctx.lineTo(padLeft + plotW, midY - dy);
        ctx.moveTo(padLeft, midY + dy);
        ctx.lineTo(padLeft + plotW, midY + dy);
        ctx.stroke();
        ctx.fillStyle = '#64748B';
        ctx.fillText(lvl.label, padLeft - 8, midY - dy);
      }
    }

    // Time ticks along bottom
    const totalDur = Math.max(0.1, result.durationSec);
    const tickStep = totalDur <= 4 ? 0.5 : totalDur <= 12 ? 1 : totalDur <= 30 ? 2 : 5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= totalDur + 0.001; t += tickStep) {
      const x = padLeft + (t / totalDur) * plotW;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.fillText(`${t.toFixed(1)}s`, x, padTop + plotH + 6);
    }

    // Draw Noise Print region highlight if selected or dragging
    const activeRegion =
      dragStartSec !== null && dragCurrentSec !== null
        ? {
            startSec: Math.min(dragStartSec, dragCurrentSec),
            endSec: Math.max(dragStartSec, dragCurrentSec),
          }
        : noisePrintRegion;

    if (activeRegion && activeRegion.endSec - activeRegion.startSec > 0.05) {
      const rx1 = padLeft + (activeRegion.startSec / totalDur) * plotW;
      const rx2 = padLeft + (activeRegion.endSec / totalDur) * plotW;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.fillRect(rx1, padTop, rx2 - rx1, plotH);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(rx1, padTop, rx2 - rx1, plotH);

      ctx.fillStyle = '#7DD3FC';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `Perfil ruido (${(activeRegion.endSec - activeRegion.startSec).toFixed(2)}s)`,
        rx1 + 6,
        padTop + 5
      );
    }

    // Helper to draw waveform peaks efficiently
    const drawWave = (
      samples: Float32Array,
      strokeColor: string,
      fillColor: string,
      alpha: number
    ) => {
      const len = samples.length;
      if (len === 0) return;
      const numCols = Math.max(1, Math.floor(plotW));
      const samplesPerCol = len / numCols;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fillColor;
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;

      ctx.beginPath();
      for (let col = 0; col < numCols; col++) {
        const start = Math.floor(col * samplesPerCol);
        const end = Math.max(start + 1, Math.floor((col + 1) * samplesPerCol));
        let maxV = 0;
        for (let i = start; i < end && i < len; i++) {
          const v = samples[i];
          if (v > maxV) maxV = v;
        }
        const x = padLeft + col;
        const y = midY - Math.min(1, maxV) * (plotH / 2);
        if (col === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      for (let col = numCols - 1; col >= 0; col--) {
        const start = Math.floor(col * samplesPerCol);
        const end = Math.max(start + 1, Math.floor((col + 1) * samplesPerCol));
        let minV = 0;
        for (let i = start; i < end && i < len; i++) {
          const v = samples[i];
          if (v < minV) minV = v;
        }
        const x = padLeft + col;
        const y = midY - Math.max(-1, minV) * (plotH / 2);
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    if (listenMode === 'residual') {
      drawWave(result.rawMono, '#334155', 'rgba(51, 65, 85, 0.25)', 0.6);
      drawWave(result.noiseResidualMono, '#FB7185', 'rgba(244, 63, 94, 0.35)', 0.95);
    } else if (listenMode === 'original') {
      drawWave(result.processedMono, '#92400E', 'rgba(245, 158, 11, 0.12)', 0.45);
      drawWave(result.rawMono, '#38BDF8', 'rgba(56, 189, 248, 0.28)', 0.95);
    } else {
      // Processed primary view with ghosted original underneath for instant visual comparison
      drawWave(result.rawMono, '#38BDF8', 'rgba(56, 189, 248, 0.14)', 0.42);
      drawWave(result.processedMono, '#F59E0B', 'rgba(245, 158, 11, 0.32)', 0.96);
    }

    // Transient protection ticks along bottom rail
    if (showTransients && result.transientTimeline.length > 0) {
      const tl = result.transientTimeline;
      const barY = padTop + plotH - 4;
      for (let i = 0; i < tl.length; i++) {
        const score = tl[i];
        if (score > 0.28) {
          const x = padLeft + (i / tl.length) * plotW;
          ctx.fillStyle = `rgba(52, 211, 153, ${Math.min(0.9, score)})`;
          ctx.fillRect(x, barY - score * 10, 2, score * 10);
        }
      }
    }

    // Gain Reduction (GR) curve hanging from top edge
    if (showGrOverlay && result.gainReductionTimeline.length > 0 && listenMode !== 'residual') {
      const gr = result.gainReductionTimeline;
      const maxGrScale = 18; // -18 dB maps to 38% of height from top
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(padLeft, padTop);
      for (let i = 0; i < gr.length; i++) {
        const x = padLeft + (i / (gr.length - 1)) * plotW;
        const depth = Math.min(1, Math.abs(gr[i]) / maxGrScale);
        const y = padTop + depth * (plotH * 0.38);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(padLeft + plotW, padTop);
      ctx.closePath();
      ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < gr.length; i++) {
        const x = padLeft + (i / (gr.length - 1)) * plotW;
        const depth = Math.min(1, Math.abs(gr[i]) / maxGrScale);
        const y = padTop + depth * (plotH * 0.38);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.85)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    }

    // Playhead cursor
    const playX = padLeft + Math.min(1, Math.max(0, currentTime / totalDur)) * plotW;
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playX, padTop);
    ctx.lineTo(playX, padTop + plotH);
    ctx.stroke();

    // Small top triangle on playhead
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(playX - 5, padTop);
    ctx.lineTo(playX + 5, padTop);
    ctx.lineTo(playX, padTop + 7);
    ctx.closePath();
    ctx.fill();

    // Crosshair hover guide
    if (hoverInfo) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverInfo.x, padTop);
      ctx.lineTo(hoverInfo.x, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Plot frame border
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft, padTop, plotW, plotH);
  }, [
    result,
    listenMode,
    currentTime,
    size,
    hoverInfo,
    noisePrintRegion,
    dragStartSec,
    dragCurrentSec,
    showGrOverlay,
    showTransients,
  ]);

  const xToTime = (clientX: number): number => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const padLeft = 48;
    const padRight = 14;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const rel = Math.min(1, Math.max(0, (clientX - rect.left - padLeft) / plotW));
    return rel * result.durationSec;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const tSec = xToTime(e.clientX);

    const grIdx = Math.min(
      result.gainReductionTimeline.length - 1,
      Math.max(0, Math.floor((tSec / Math.max(0.01, result.durationSec)) * result.gainReductionTimeline.length))
    );
    const grDb = result.gainReductionTimeline[grIdx] ?? 0;

    setHoverInfo({ x, y, timeSec: tSec, grDb });

    if (dragStartSec !== null) {
      setDragCurrentSec(tSec);
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const tSec = xToTime(e.clientX);
    if (isSelectingNoisePrint || e.shiftKey) {
      setDragStartSec(tSec);
      setDragCurrentSec(tSec);
    } else {
      onSeek(tSec);
    }
  };

  const handleMouseUp = () => {
    if (dragStartSec !== null && dragCurrentSec !== null) {
      const startSec = Math.min(dragStartSec, dragCurrentSec);
      const endSec = Math.max(dragStartSec, dragCurrentSec);
      if (endSec - startSec >= 0.12) {
        onNoisePrintChange({ startSec, endSec });
      }
    }
    setDragStartSec(null);
    setDragCurrentSec(null);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Compact Analyzer Sub-toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/80 text-xs">
        <div className="flex items-center gap-4 text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-sky-400" />
            Original
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-amber-400" />
            Procesado
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-rose-400" />
            Reducción GR
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-emerald-400" />
            Transitorios
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowGrOverlay((v) => !v)}
            className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap shrink-0 ${
              showGrOverlay
                ? 'bg-slate-800 text-slate-100 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Curva GR
          </button>
          <button
            type="button"
            onClick={() => setShowTransients((v) => !v)}
            className={`px-2.5 py-1 rounded text-xs transition-colors whitespace-nowrap shrink-0 ${
              showTransients
                ? 'bg-slate-800 text-slate-100 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Transitorios
          </button>
          {noisePrintRegion && (
            <button
              type="button"
              onClick={() => onNoisePrintChange(null)}
              className="px-2.5 py-1 rounded text-xs text-sky-300 bg-sky-500/10 border border-sky-500/30 hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              Borrar perfil manual
            </button>
          )}
        </div>
      </div>

      {/* Canvas Viewport */}
      <div ref={containerRef} className="relative flex-1 min-h-[260px] w-full select-none">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => {
            setHoverInfo(null);
            if (dragStartSec !== null) handleMouseUp();
          }}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          className={`w-full h-full block ${
            isSelectingNoisePrint ? 'cursor-col-resize' : 'cursor-crosshair'
          }`}
        />

        {/* Floating coordinate HUD */}
        {hoverInfo && (
          <div className="pointer-events-none absolute top-3 right-4 bg-[#0B0E14]/90 border border-slate-800 px-2.5 py-1 rounded text-[11px] font-mono tabular-nums text-slate-300 flex items-center gap-3">
            <span>t = {hoverInfo.timeSec.toFixed(2)} s</span>
            <span className="text-rose-400">GR = {hoverInfo.grDb.toFixed(1)} dB</span>
          </div>
        )}

        {isSelectingNoisePrint && (
          <div className="pointer-events-none absolute bottom-8 left-14 bg-sky-950/90 border border-sky-500/40 px-3 py-1 rounded text-xs text-sky-200">
            Arrastra sobre una pausa de ruido para capturar el perfil espectral de referencia
          </div>
        )}
      </div>
    </div>
  );
};
