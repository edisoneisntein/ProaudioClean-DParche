import React from 'react';
import { Download } from 'lucide-react';

export type AppView = 'studio' | 'spectrogram' | 'chain' | 'architecture';

interface TopBarProps {
  activeView: AppView;
  onViewChange: (view: AppView) => void;
  onExportWav: () => void;
  canExport: boolean;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'studio', label: 'Estudio' },
  { id: 'spectrogram', label: 'Espectrograma' },
  { id: 'chain', label: 'Cadena DSP' },
  { id: 'architecture', label: 'Arquitectura' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  onViewChange,
  onExportWav,
  canExport,
}) => {
  return (
    <header className="sticky top-0 z-30 h-14 bg-[#0B0E14]/95 backdrop-blur-sm border-b border-slate-800/90 px-4 lg:px-6 flex items-center justify-between gap-8">
      {/* Zone 1: Single-line brand wordmark */}
      <button
        type="button"
        onClick={() => onViewChange('studio')}
        className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded"
      >
        Sonora DSP
      </button>

      {/* Zone 2: Clean single-line navigation links */}
      <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-7 text-sm font-medium">
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onViewChange(item.id)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                isActive
                  ? 'text-slate-100 border-amber-500'
                  : 'text-slate-400 border-transparent hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onExportWav}
          disabled={!canExport}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0E14]"
        >
          <Download className="w-3.5 h-3.5" />
          Exportar WAV
        </button>
      </div>
    </header>
  );
};
