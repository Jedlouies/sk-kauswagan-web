import type { ReactNode } from 'react';

interface GeneratedNumberFieldProps {
  label: string;
  value: string;
  action?: ReactNode;
}

/** Compact generated reference field used across document forms. */
export function GeneratedNumberField({
  label,
  value,
  action,
}: GeneratedNumberFieldProps) {
  return (
    <div className="rounded-md border border-sky-100 bg-slate-50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
          {label} · Automatically Generated
        </span>
        {action}
      </div>
      <span className="mt-0.5 block font-mono text-sm font-semibold text-slate-800">
        {value}
      </span>
    </div>
  );
}
