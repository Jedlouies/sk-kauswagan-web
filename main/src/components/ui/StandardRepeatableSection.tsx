import type { ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';

export interface StandardRepeatableSectionProps {
  /** Visible name of the collection, e.g. Schedule / Items or Registry Entries. */
  title: string;
  /** Current number of rows. Omit when the count is not useful. */
  count?: number;
  /** Text shown in the standard Add button. */
  addLabel?: string;
  /** Called when the Add button is activated. */
  onAdd: () => void;
  /** Optional supporting instruction below the title. */
  description?: string;
  /** Content wrapper classes. Use p-0 for content which manages its own spacing. */
  contentClassName?: string;
  className?: string;
  disabled?: boolean;
  children: ReactNode;
}

/**
 * Shared SK Desk container for every repeatable form collection.
 * All row collections use the same title/count/Add action treatment.
 */
export function StandardRepeatableSection({
  title,
  count,
  addLabel = 'Add Row',
  onAdd,
  description,
  contentClassName = 'space-y-2.5 bg-slate-50/40 p-3',
  className = '',
  disabled = false,
  children,
}: StandardRepeatableSectionProps) {
  return (
    <section className={`min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-3 py-2.5">
        <div className="min-w-0">
          <h4 className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
            <span>{title}</span>
            {typeof count === 'number' && (
              <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600">{count}</span>
            )}
          </h4>
          {description && <p className="mt-0.5 text-[10px] leading-4 text-slate-500">{description}</p>}
        </div>
        <button
          type="button"
          onClick={onAdd}
          disabled={disabled}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-1.5 text-[11px] font-semibold text-sky-800 shadow-sm transition hover:border-sky-400 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-sky-300 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{addLabel}</span>
        </button>
      </div>
      <div className={contentClassName}>{children}</div>
    </section>
  );
}

export interface StandardRepeatablePanelProps {
  /** Header shown in the collapsible panel, e.g. "Row 1 · New inventory movement". */
  title: string;
  /** Optional small secondary line in the panel header. */
  subtitle?: string;
  /** First panel can be expanded by default; users can collapse/expand each panel. */
  defaultOpen?: boolean;
  /** Optional remove action, rendered consistently in the panel footer. */
  onRemove?: () => void;
  removeLabel?: string;
  removeDisabled?: boolean;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

/**
 * Default editable row pattern for SK Desk forms:
 * collapsible bordered card, tinted row header, labelled input body,
 * and a bottom-right remove action.
 */
export function StandardRepeatablePanel({
  title,
  subtitle,
  defaultOpen = false,
  onRemove,
  removeLabel = 'Remove',
  removeDisabled = false,
  className = '',
  bodyClassName = '',
  children,
}: StandardRepeatablePanelProps) {
  return (
    <details
      open={defaultOpen}
      className={`group min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white ${className}`}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 bg-slate-50/80 px-3 py-2.5 text-xs font-semibold text-slate-800 marker:hidden [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="shrink-0 text-slate-600 transition-transform group-open:rotate-90">▶</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {subtitle && <span className="hidden shrink-0 truncate text-[10px] font-normal text-slate-500 sm:inline">{subtitle}</span>}
      </summary>
      <div className={`space-y-2.5 border-t border-slate-100 p-3 ${bodyClassName}`}>
        {children}
        {onRemove && (
          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              disabled={removeDisabled}
              onClick={onRemove}
              className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[10px] font-medium text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              {removeLabel}
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
