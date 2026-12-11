import { Check, Download, LoaderCircle, Printer } from 'lucide-react';
import { useState } from 'react';

interface DatabaseRowOutputActionsProps {
  onPrint: () => void | Promise<void>;
  onDownload: () => void | Promise<void>;
}

/** Print and download controls for a saved document preview. */
export function DatabaseRowOutputActions({ onPrint, onDownload }: DatabaseRowOutputActionsProps) {
  const [busy, setBusy] = useState<'print' | 'download' | null>(null);
  const [completed, setCompleted] = useState<'print' | 'download' | null>(null);

  const run = async (action: 'print' | 'download', handler: () => void | Promise<void>) => {
    if (busy) return;
    setBusy(action);
    setCompleted(null);
    try {
      await handler();
      setCompleted(action);
      window.setTimeout(() => setCompleted((current) => current === action ? null : current), 1800);
    } catch {
      setCompleted(null);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="no-print inline-flex items-center gap-1.5">
      <button type="button" onClick={() => void run('print', onPrint)} disabled={busy !== null} title="Print this saved record" aria-label={busy === 'print' ? 'Printing saved record' : 'Print this saved record'} className="inline-flex items-center gap-1.5 rounded-md border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:cursor-wait disabled:opacity-70">
        {busy === 'print' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : completed === 'print' ? <Check className="h-4 w-4" /> : <Printer className="h-4 w-4" />}{busy === 'print' ? 'Printing…' : completed === 'print' ? 'Printed' : 'Print'}
      </button>
      <button type="button" onClick={() => void run('download', onDownload)} disabled={busy !== null} title="Download this saved record" aria-label={busy === 'download' ? 'Downloading saved record' : 'Download this saved record'} className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:cursor-wait disabled:opacity-70">
        {busy === 'download' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : completed === 'download' ? <Check className="h-4 w-4" /> : <Download className="h-4 w-4" />}{busy === 'download' ? 'Downloading…' : completed === 'download' ? 'Downloaded' : 'Download'}
      </button>
    </div>
  );
}
