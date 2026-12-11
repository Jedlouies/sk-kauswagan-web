import { useEffect, type ReactNode } from 'react';
import { CheckCircle2, Save, X } from 'lucide-react';

interface SaveConfirmModalProps {
  open: boolean;
  docLabel: string;
  recordTitle: string;
  finalIdPreview?: string;
  isSaving?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  heading?: string;
  question?: ReactNode;
  confirmLabel?: string;
}

export function SaveConfirmModal({
  open,
  docLabel,
  recordTitle,
  finalIdPreview,
  isSaving = false,
  onCancel,
  onConfirm,
  heading,
  question,
  confirmLabel,
}: SaveConfirmModalProps) {
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (!isSaving) onConfirm();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isSaving, onCancel, onConfirm]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h4
              id="save-confirm-title"
              className="text-sm font-semibold text-slate-900"
            >
              {heading || `Confirm Save — ${docLabel}`}
            </h4>
            <p className="mt-1 text-xs text-slate-600">
              {question || (<>Save changes for{' '}<strong className="text-slate-900">{recordTitle || 'Untitled Record'}</strong>{finalIdPreview ? ` (${finalIdPreview})` : ''}?</>)}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close confirmation"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            Cancel (Esc)
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            {confirmLabel ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            <span>{isSaving ? 'Please wait...' : (confirmLabel || 'Confirm Save (Enter)')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}