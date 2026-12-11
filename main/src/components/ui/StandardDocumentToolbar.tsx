import type { ReactNode } from 'react';
import { Database } from 'lucide-react';

export type StandardPaperSize = 'a4' | 'letter' | 'legal';
export type StandardPaperOrientation = 'portrait' | 'landscape';

export interface StandardDocumentToolbarProps {
  paperSize: StandardPaperSize;
  onPaperSizeChange: (next: StandardPaperSize) => void;
  orientation: StandardPaperOrientation;
  onOrientationChange: (next: StandardPaperOrientation) => void;
  onDatabase: () => void | Promise<void>;
  databaseLabel?: string;
  zoom: number;
  onZoomChange: (next: number) => void;
  disabled?: boolean;
  className?: string;
  trailingContent?: ReactNode;
}

const PAPER_OPTIONS: { value: StandardPaperSize; label: string }[] = [
  { value: 'a4', label: 'A4 (210 × 297 mm)' },
  { value: 'letter', label: 'Short / Letter (8.5 × 11 in)' },
  { value: 'legal', label: 'Long / Legal (8.5 × 14 in)' },
];

/**
 * Shared document action bar used by every SK Desk document module.
 * Keep the control order consistent: paper size, orientation, database, then zoom.
 */
export function StandardDocumentToolbar({
  paperSize,
  onPaperSizeChange,
  orientation,
  onOrientationChange,
  onDatabase,
  databaseLabel = 'Database',
  zoom,
  onZoomChange,
  disabled = false,
  className = '',
  trailingContent,
}: StandardDocumentToolbarProps) {
  const safeZoom = Math.min(200, Math.max(50, Math.round(zoom / 10) * 10));

  return (
    <div
      className={`no-print flex w-full flex-wrap items-center justify-end gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs print:hidden ${className}`}
      role="toolbar"
      aria-label="Document controls"
    >
      <select
        aria-label="Paper Size"
        value={paperSize}
        onChange={(event) => onPaperSizeChange(event.target.value as StandardPaperSize)}
        disabled={disabled}
        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
      >
        {PAPER_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>

      <select
        aria-label="Paper Orientation"
        value={orientation}
        onChange={(event) => onOrientationChange(event.target.value as StandardPaperOrientation)}
        disabled={disabled}
        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
      >
        <option value="portrait">Portrait</option>
        <option value="landscape">Landscape</option>
      </select>

      <button
        type="button"
        onClick={() => void onDatabase()}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Database className="h-3.5 w-3.5 text-sky-700" />
        <span>{databaseLabel}</span>
      </button>

      <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1" aria-label="Preview zoom controls">
        <button
          type="button"
          onClick={() => onZoomChange(Math.max(50, safeZoom - 10))}
          disabled={disabled || safeZoom <= 50}
          aria-label="Zoom out"
          className="rounded px-2 py-1 text-sm font-semibold text-slate-700 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
        >−</button>
        <button
          type="button"
          onClick={() => onZoomChange(100)}
          disabled={disabled}
          aria-label="Reset zoom to 100 percent"
          className="min-w-[48px] rounded px-1.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white disabled:opacity-50"
        >{safeZoom}%</button>
        <button
          type="button"
          onClick={() => onZoomChange(Math.min(200, safeZoom + 10))}
          disabled={disabled || safeZoom >= 200}
          aria-label="Zoom in"
          className="rounded px-2 py-1 text-sm font-semibold text-slate-700 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
        >+</button>
      </div>
      {trailingContent}
    </div>
  );
}
