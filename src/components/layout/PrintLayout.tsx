import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';

interface PrintLayoutProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
}

export function PrintLayout({ title, subtitle, children }: PrintLayoutProps) {
  return (
    <div className="space-y-4">
      <div className="no-print flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-400 transition cursor-pointer"
        >
          <Printer className="h-3.5 w-3.5" />
          <span>Print Document</span>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xs print:rounded-none print:border-none print:p-0 print:shadow-none">
        {children}
      </div>
    </div>
  );
}