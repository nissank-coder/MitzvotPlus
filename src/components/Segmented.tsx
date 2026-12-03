import React from 'react';

/** Two or three mutually exclusive views (a real radio group for screen readers). */
export function Segmented({ label, value, options, onChange }: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
  return (
    <div dir="rtl" role="radiogroup" aria-label={label} className="flex flex-row p-1 rounded-full bg-track gap-1">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`flex-1 min-h-[44px] rounded-full text-[15px] ${on ? 'bg-surface text-ink font-bold ds-shadow' : 'text-ink-muted font-medium'}`}
            data-testid={`seg-${o.value}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
