import { useState, type ReactNode } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';

interface StandardEntryAccordionProps {
  title: ReactNode;
  subtitle?: ReactNode;
  defaultOpen?: boolean;
  onRemove?: () => void;
  removeDisabled?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}

/**
 * Shared repeatable entry card used by SK Desk feature forms.
 * The surrounding group stays unboxed; each individual entry owns its border.
 */
export function StandardEntryAccordion({
  title,
  subtitle,
  defaultOpen = false,
  onRemove,
  removeDisabled = false,
  bodyClassName = 'space-y-3',
  children,
}: StandardEntryAccordionProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <details
      open={isOpen}
      className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm"
    >
      <summary
        onClick={(event) => {
          event.preventDefault();
          setIsOpen((previous) => !previous);
        }}
        className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-left marker:hidden [&::-webkit-details-marker]:hidden"
      >
        <ChevronRight
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`}
          strokeWidth={1.5}
        />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800">
          {title}
        </span>
        {subtitle ? (
          <span className="max-w-[38%] truncate text-[10px] font-normal text-slate-500">
            {subtitle}
          </span>
        ) : null}
        {onRemove && (
          <button
            type="button"
            aria-label="Remove entry"
            disabled={removeDisabled}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onRemove();
            }}
            className="ml-1 shrink-0 rounded p-1 text-rose-500 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </summary>
      {isOpen && (
        <div className={`border-t border-slate-100 p-3 ${bodyClassName}`}>
          {children}
        </div>
      )}
    </details>
  );
}

interface StandardEntryGroupProps {
  title: string;
  count?: number;
  addLabel?: string;
  onAdd?: () => void;
  children: ReactNode;
}

/** Unboxed section wrapper; only its individual entry cards have borders. */
export function StandardEntryGroup({
  title,
  count,
  addLabel = 'Add Entry',
  onAdd,
  children,
}: StandardEntryGroupProps) {
  return (
    <section className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-slate-800">
          <span>{title}</span>
          {typeof count === 'number' && (
            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
              {count}
            </span>
          )}
        </div>
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-300 bg-white px-2.5 py-1 text-xs font-medium text-sky-700 transition hover:bg-sky-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {addLabel}
          </button>
        )}
      </div>
      <div className="min-w-0 space-y-2">{children}</div>
    </section>
  );
}
