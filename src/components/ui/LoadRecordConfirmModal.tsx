import { Pencil, X } from 'lucide-react';

interface LoadRecordConfirmModalProps {
  open: boolean;
  recordId?: string | null;
  recordTitle?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  isLoading?: boolean;
}

export function LoadRecordConfirmModal({
  open,
  recordId,
  recordTitle,
  onCancel,
  onConfirm,
  isLoading = false,
}: LoadRecordConfirmModalProps) {
  if (!open) return null;

  return (
    <div
      role="presentation"
      className="sk-load-confirm-overlay fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="sk-load-confirm-title"
        className="sk-load-confirm-modal w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <div className="mb-3 flex items-center gap-2">
          <span className="sk-load-confirm-icon inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
            <Pencil className="h-5 w-5" />
          </span>
          <h3 id="sk-load-confirm-title" className="text-base font-semibold text-slate-900">
            Load Record into Editor
          </h3>
          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            aria-label="Close confirmation"
            className="ml-auto rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-sm leading-6 text-slate-600">
          Load <strong className="text-slate-900">{recordId || 'Record'}</strong>
          {recordTitle ? <> — {recordTitle}</> : null} into the editor? This will replace the current form contents.
        </p>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={onCancel}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onConfirm}
            className="sk-load-confirm-primary rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoading ? 'Loading…' : 'Load into Editor'}
          </button>
        </div>
      </section>
    </div>
  );
}
