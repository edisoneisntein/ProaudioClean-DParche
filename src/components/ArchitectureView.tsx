import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { LOUDNESS_STANDARDS, type PipelineConfig } from '../dsp/types';

interface ArchitectureViewProps {
  config: PipelineConfig;
}

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({ config }) => {
  const [copied, setCopied] = useState(false);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sonora-dsp-pipeline-config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(config, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in some sandbox frames; fall back silently
    }
  };

  const stages = [
    {
      index: '01',
      title: 'Sustracción Espectral Adaptativa con Guarda de Transitorios',
      summary:
        'Análisis STFT con ventana Hann periódica de 2048 muestras y solapamiento del 75% (hop de 512 muestras, condición COLA exacta).',
      details: [
        'Estimación adaptativa del espectro de potencia de ruido (PSD) mediante estadísticas de percentiles mínimos en pausas de voz o perfil manual capturado sobre la forma de onda.',
        'Cálculo de SNR a-priori dirigido por decisión (Ephraim-Malah, α = 0.95–0.98) y suavizado espectral de 3 puntos para eliminar el "ruido musical" (artefactos acuosos).',
        'Detector de transitorios por flujo espectral positivo en banda consonántica (800 Hz – 7.5 kHz) que relaja la atenuación durante ataques oclusivos (/p/, /t/, /k/) y fricativos (/s/).',
        'Generación paralela de la señal residual exacta (Original − Limpio) para auditoría "Solo Ruido" y verificación de fuga vocal cero.',
      ],
    },
    {
      index: '02',
      title: 'Ecualización Correctiva en Cascada Biquad (Float64)',
      summary:
        'Filtros IIR en Forma Directa II Transpuesta calculados en doble precisión (64-bit) según ecuaciones de Robert Bristow-Johnson.',
      details: [
        'Filtro Pasa-Altos Butterworth de 4.º orden (24 dB/octava, Q₁ = 0.541, Q₂ = 1.307) para erradicar vibración de soporte, viento y energía sub-audible.',
        'Banco quirúrgico de filtros Notch de alto factor Q (Q = 20–24) en fundamental de red eléctrica (50 Hz o 60 Hz) más 2.º y 3.º armónicos.',
        'Bandas paramétricas dedicadas para limpieza de resonancia de sala (200–350 Hz), inteligibilidad consonántica (2.5–4.5 kHz) y control de sibilancia (6.8 kHz).',
      ],
    },
    {
      index: '03',
      title: 'Compresión Dinámica Vocal con Lookahead y Codo Suave',
      summary:
        'Topología feed-forward híbrida RMS (72%) + Pico (28%) con anticipación de 2.5 ms para nivelar frases sin aplastar el carácter vocal.',
      details: [
        'Curva de transición cuadrática Soft Knee (0–12 dB) con primera derivada continua para evitar cambios bruscos de timbre al cruzar el umbral.',
        'Balística exponencial en dominio logarítmico (dB) con tiempos de ataque calibrados (10–18 ms) que permiten el paso natural del transitorio inicial.',
        'Compensación automática de ganancia (Auto-Makeup) derivada de la reducción media activa sobre sílabas habladas.',
      ],
    },
    {
      index: '04',
      title: 'Normalización de Sonoridad ITU-R BS.1770-4 y Limitador True Peak',
      summary:
        'Medición integrada LUFS con ponderación K de dos etapas, compuerta absoluta (-70 LUFS) y relativa (-10 LU) sobre bloques de 400 ms.',
      details: [
        'Pre-filtro acústico de cabeza (+4 dB high-shelf a 1681.97 Hz) seguido de filtro pasa-altos RLB (38.13 Hz) transformados bilinealmente a la tasa de muestreo nativa.',
        'Limitador brickwall con anticipación de 3 ms (cola monótona O(N)) y detección de picos entre muestras (4× oversampling Catmull-Rom) garantizando cumplimiento estricto de techo dBTP.',
      ],
    },
  ];

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Arquitectura del Pipeline de Ingeniería de Audio
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            Especificación técnica de los algoritmos ejecutados en tiempo real dentro del motor DSP local. Prioriza inteligibilidad vocal, preservación de transitorios, cero artefactos espectrales y cumplimiento de norma broadcast.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={copyJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#141923] hover:bg-[#1B2230] border border-slate-700 rounded-md transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'JSON copiado' : 'Copiar configuración'}
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar JSON
          </button>
        </div>
      </div>

      {/* 4-Stage Mathematical Specification */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {stages.map((s) => (
          <article
            key={s.index}
            className="p-6 bg-[#121721] border border-slate-800 rounded-lg space-y-4"
          >
            <div className="space-y-1.5">
              <div className="text-xs font-mono text-amber-400">Etapa {s.index}</div>
              <h2 className="text-base font-semibold text-slate-100">{s.title}</h2>
              <p className="text-xs text-slate-300 leading-relaxed">{s.summary}</p>
            </div>
            <ul className="space-y-2 text-xs text-slate-400 leading-relaxed list-disc pl-4">
              {s.details.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>

      {/* Reference Broadcast Loudness Table */}
      <section className="bg-[#121721] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-slate-100">
            Referencia de Estándares Profesionales de Sonoridad Soportados
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0E121B] text-slate-400">
                <th className="py-3 px-6 font-medium">Estándar</th>
                <th className="py-3 px-6 font-medium font-mono">Sonoridad Integrada</th>
                <th className="py-3 px-6 font-medium font-mono">Techo True Peak</th>
                <th className="py-3 px-6 font-medium">Aplicación Principal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {Object.values(LOUDNESS_STANDARDS).map((std) => (
                <tr key={std.id}>
                  <td className="py-3 px-6 font-medium text-slate-100">{std.name}</td>
                  <td className="py-3 px-6 font-mono tabular-nums text-amber-300">
                    {std.targetLufs.toFixed(1)} LUFS
                  </td>
                  <td className="py-3 px-6 font-mono tabular-nums text-slate-300">
                    {std.truePeakCeilingDb.toFixed(1)} dBTP
                  </td>
                  <td className="py-3 px-6 text-slate-400">{std.context}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
