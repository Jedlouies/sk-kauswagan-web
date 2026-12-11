import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export interface StatusDialogState {
  open: boolean;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message: string;
  detail?: string;
  hideButtons?: boolean;
  isOffline?: boolean;
}

export const INITIAL_STATUS_DIALOG: StatusDialogState = {
  open: false,
  type: 'info',
  title: '',
  message: '',
  detail: undefined,
  hideButtons: false,
  isOffline: false,
};

interface StatusDialogProps {
  dialog?: StatusDialogState | null;
  onClose: () => void;
  onRetry?: () => void;
}

export function StatusDialog({ dialog, onClose, onRetry }: StatusDialogProps) {
  if (!dialog || !dialog.open) {
    return null;
  }

  const {
    type = 'info',
    title = '',
    message = '',
    detail,
    hideButtons = false,
    isOffline = false,
  } = dialog;

  const icon =
    type === 'success' ? (
      <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
    ) : type === 'error' ? (
      <XCircle className="h-5 w-5 text-rose-600 shrink-0" />
    ) : type === 'warning' ? (
      <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
    ) : (
      <Info className="h-5 w-5 text-sky-600 shrink-0" />
    );

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {icon}
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
              <p className="text-xs text-slate-600 mt-1">{message}</p>
              {detail && (
                <p className="text-[11px] text-slate-500 mt-1.5 rounded bg-slate-50 p-2 border border-slate-200 break-words">
                  {detail}
                </p>
              )}
            </div>
          </div>

          {!hideButtons && (
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {!hideButtons && (
          <div className="flex justify-end gap-2 pt-2">
            {isOffline && onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-md border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
              >
                Retry Connection
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
            >
              OK
            </button>
          </div>
        )}
      </div>
    </div>
  );
}