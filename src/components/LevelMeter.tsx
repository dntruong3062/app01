const BARS = 32;

/** Real-time audio level meter. `level` is 0..1 on a perceptual (dB) scale. */
export function LevelMeter({ level, disabled = false }: { level: number; disabled?: boolean }) {
  const active = disabled ? 0 : Math.round(Math.max(0, Math.min(1, level)) * BARS);
  return (
    <div className="flex h-8 items-end gap-[3px]" aria-label={`Mức âm lượng ${Math.round(level * 100)}%`}>
      {Array.from({ length: BARS }, (_, index) => {
        const lit = index < active;
        const ratio = index / BARS;
        const color = ratio < 0.6 ? 'bg-emerald-400' : ratio < 0.85 ? 'bg-amber-400' : 'bg-rose-400';
        const height = 30 + Math.round(ratio * 70);
        return (
          <span
            key={index}
            className={`w-1.5 rounded-sm transition-[background-color,opacity] duration-75 ${lit ? color : 'bg-ink-600'} ${lit ? 'opacity-100' : 'opacity-60'}`}
            style={{ height: `${height}%` }}
          />
        );
      })}
    </div>
  );
}
