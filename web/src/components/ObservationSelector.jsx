import React from 'react';
import { MessageSquareWarning, Check } from 'lucide-react';

export const OBSERVATION_OPTIONS = [
  { label: 'Sin novedad', value: null, tone: 'neutral' },
  { label: 'Rollo dañado', value: 'Rollo dañado', tone: 'danger' },
  { label: 'Nueva colada', value: 'Nueva colada', tone: 'warning' },
  { label: 'Colada repetida', value: 'Colada repetida', tone: 'info' },
];

export default function ObservationSelector({
  value = null,
  onChange,
  disabled = false,
  compact = false,
  label = 'Observación de patio (Opcional)',
}) {
  const normalizedValue = value && String(value).trim() !== '' ? String(value).trim() : null;

  const getButtonClasses = (opt, isSelected) => {
    const base = compact
      ? 'px-2.5 py-1.5 rounded-lg text-[11px] font-black tracking-wide transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-900 flex items-center justify-center gap-1 cursor-pointer border disabled:opacity-50 disabled:cursor-not-allowed'
      : 'px-3 py-2.5 rounded-xl text-xs font-black tracking-wide transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 flex items-center justify-center gap-1.5 cursor-pointer border disabled:opacity-50 disabled:cursor-not-allowed';

    if (!isSelected) {
      return `${base} bg-slate-900/80 border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:border-slate-500 hover:text-white`;
    }

    switch (opt.tone) {
      case 'danger':
        return `${base} bg-red-500/20 hover:bg-red-500/30 border-red-400 text-red-200 shadow-sm shadow-red-500/20`;
      case 'warning':
        return `${base} bg-amber-500/20 hover:bg-amber-500/30 border-amber-400 text-amber-200 shadow-sm shadow-amber-500/20`;
      case 'info':
        return `${base} bg-sky-500/20 hover:bg-sky-500/30 border-sky-400 text-sky-200 shadow-sm shadow-sky-500/20`;
      default:
        return `${base} bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400 text-emerald-200 shadow-sm shadow-emerald-500/20`;
    }
  };

  if (compact) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {OBSERVATION_OPTIONS.map((opt) => {
          const isSelected = normalizedValue === opt.value;
          return (
            <button
              key={opt.label}
              type="button"
              disabled={disabled}
              onClick={() => onChange && onChange(opt.value)}
              className={getButtonClasses(opt, isSelected)}
            >
              {isSelected && <Check className="w-3 h-3 shrink-0" />}
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-[10px] font-black text-slate-400 tracking-wider uppercase flex items-center gap-1.5">
          <MessageSquareWarning className="w-3.5 h-3.5 text-amber-400" />
          <span>{label}</span>
        </label>
        {normalizedValue && (
          <span className="text-[10px] font-bold text-amber-300 bg-amber-950/60 border border-amber-500/40 px-2 py-0.5 rounded-md">
            {normalizedValue}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {OBSERVATION_OPTIONS.map((opt) => {
          const isSelected = normalizedValue === opt.value;
          return (
            <button
              key={opt.label}
              type="button"
              disabled={disabled}
              onClick={() => onChange && onChange(opt.value)}
              className={getButtonClasses(opt, isSelected)}
            >
              {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
