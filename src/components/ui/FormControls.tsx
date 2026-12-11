import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FocusEvent, type InputHTMLAttributes, type KeyboardEventHandler, type ReactNode } from 'react';
import { StandardFormInput } from './StandardFormField';

/**
 * Single shared field/control API for SK Desk document editors.
 * Keep feature pages importing form pieces from this module so labels,
 * controls, autocomplete pickers, and repeatable rows share one design system.
 */
export {
  STANDARD_FORM_CONTROL_CLASS,
  StandardFormField,
  StandardFormInput,
  StandardFormSelect,
  StandardFormTextarea,
} from './StandardFormField';
export type {
  StandardFormFieldProps,
  StandardFormSelectOption,
  StandardFormSelectProps,
} from './StandardFormField';
export { PhilippineBankInput, PHILIPPINE_BANK_OPTIONS } from './PhilippineBankInput';
export { SignatoryNameInput } from './SignatoryNameInput';
export type { SignatoryNameInputProps } from './SignatoryNameInput';
export { StandardRepeatableSection, StandardRepeatablePanel } from './StandardRepeatableSection';
export type {
  StandardRepeatableSectionProps,
  StandardRepeatablePanelProps,
} from './StandardRepeatableSection';

export interface NumericDraftInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: number;
  onValueChange: (value: number) => void;
}

/** Numeric field that keeps the user's raw text (including empty/leading-zero states) while editing. */
export function NumericDraftInput({ value, onValueChange, inputMode = 'decimal', ...props }: NumericDraftInputProps) {
  const formatDraft = (numericValue: number) => numericValue === 0 ? '' : String(numericValue);
  const [draft, setDraft] = useState(() => formatDraft(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(formatDraft(value));
  }, [value]);

  return <input
    {...props}
    type="text"
    inputMode={inputMode}
    value={draft}
    onFocus={(event) => { focused.current = true; props.onFocus?.(event); }}
    onChange={(event) => {
      const rawValue = event.currentTarget.value;
      if (rawValue && !/^-?\d*\.?\d*$/.test(rawValue)) return;
      setDraft(rawValue);
      const parsed = Number(rawValue.replace(/,/g, '').trim());
      onValueChange(rawValue.trim() && Number.isFinite(parsed) ? parsed : 0);
    }}
    onBlur={(event) => { focused.current = false; props.onBlur?.(event); }}
  />;
}

export interface StandardPickerInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'list'> {
  options: string[];
  groupLabel?: string;
}

/** Typeable picker with the one shared dropdown surface used across forms. */
export function StandardPickerInput({ options, groupLabel = 'Options', className = '', onChange, onFocus, onBlur, onKeyDown, value, defaultValue, ...props }: StandardPickerInputProps) {
  const listId = `skdesk-picker-${useId().replace(/:/g, '')}`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? ''));
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const controlled = value !== undefined;
  const currentValue = controlled ? String(value ?? '') : internalValue;
  const normalizedOptions = useMemo(() => Array.from(new Set(options.map((item) => item.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b)), [options]);
  const filteredOptions = useMemo(() => !query.trim() ? normalizedOptions : normalizedOptions.filter((item) => item.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [normalizedOptions, query]);
  const emitChange = (nextValue: string) => {
    if (!controlled) setInternalValue(nextValue);
    onChange?.({ target: { value: nextValue }, currentTarget: { value: nextValue } } as unknown as ChangeEvent<HTMLInputElement>);
  };

  return (
    <div ref={rootRef} className="relative min-w-0 w-full">
      <StandardFormInput
        {...props}
        value={currentValue}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        autoComplete="off"
        className={`skdesk-picker-input pr-9 ${className}`}
        onChange={(event) => { emitChange(event.currentTarget.value); setQuery(event.currentTarget.value); setOpen(true); }}
        onFocus={(event: FocusEvent<HTMLInputElement>) => { onFocus?.(event); setQuery(''); setOpen(true); }}
        onBlur={(event) => { onBlur?.(event); window.setTimeout(() => setOpen(false), 100); }}
        onKeyDown={(event) => { onKeyDown?.(event); if (event.key === 'Escape') setOpen(false); if (event.key === 'ArrowDown') setOpen(true); if (event.key === 'Enter' && open && filteredOptions.length === 1) { event.preventDefault(); emitChange(filteredOptions[0]); setOpen(false); } }}
      />
      <button type="button" tabIndex={-1} aria-label={`Show ${groupLabel.toLowerCase()}`} aria-expanded={open} onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(''); setOpen((previous) => !previous); }} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg bg-transparent text-slate-500 hover:bg-slate-50 hover:text-sky-700">
        <svg aria-hidden="true" viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m5 7.5 5 5 5-5" /></svg>
      </button>
      {open && !props.disabled && (
        <div id={listId} role="listbox" aria-label={groupLabel} className="skdesk-dropdown-panel absolute left-0 right-0 top-full z-[140] mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 text-slate-800 shadow-xl">
          {filteredOptions.length ? filteredOptions.map((option) => <button key={option} type="button" role="option" aria-selected={currentValue === option} onMouseDown={(event) => event.preventDefault()} onClick={() => { emitChange(option); setOpen(false); }} className="skdesk-dropdown-option flex min-h-9 w-full items-center rounded-lg px-3 py-2 text-left text-xs text-slate-700 hover:bg-sky-50">{option}</button>) : <p className="px-3 py-2 text-[11px] text-slate-500">No suggestions. Continue typing a custom value.</p>}
        </div>
      )}
    </div>
  );
}

const FORM_CONTAINER_STYLE = `
.skdesk-form-container label { color:#334155; font-size:13px !important; font-weight:600 !important; line-height:1.4; }
.skdesk-form-container label:has(input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"]), select, textarea) { display:flex; flex-direction:column; align-items:stretch; gap:6px; color:#334155; font-size:13px; font-weight:600; line-height:1.4; }
.skdesk-form-container :is(input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"]), select, textarea, .skdesk-standard-control) { box-sizing:border-box; min-width:0; width:100%; min-height:40px; border:1px solid #cbd5e1 !important; border-radius:9px !important; background-color:#fff !important; padding:9px 12px !important; color:#0f172a !important; font-family:inherit; font-size:12px !important; line-height:1.4; color-scheme:light; box-shadow:0 1px 2px rgb(15 23 42 / 4%); }
.skdesk-form-container :is(input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"]), select, textarea, .skdesk-standard-control):focus { border-color:#0ea5e9 !important; outline:none; box-shadow:0 0 0 3px rgb(224 242 254) !important; }
.skdesk-form-container select:not(.skdesk-has-select-icon) { appearance:none; padding-right:38px !important; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") !important; background-repeat:no-repeat !important; background-position:right 12px center !important; background-size:14px !important; }
.skdesk-form-container :is(input[type="checkbox"], input[type="radio"]) { min-height:0 !important; width:auto !important; padding:0 !important; box-shadow:none !important; }
.skdesk-form-container :is([role="combobox"]) { padding-right:38px !important; }
.skdesk-form-container :is([role="listbox"], .skdesk-dropdown-panel) { z-index:140; overflow:auto; max-height:260px; border:1px solid #dbe3ed; border-radius:10px; background:#fff; padding:4px; color:#1e293b; box-shadow:0 14px 32px rgb(15 23 42 / 16%); color-scheme:light; }
.skdesk-form-container :is([role="option"], .skdesk-dropdown-option) { display:flex; width:100%; min-height:36px; align-items:center; gap:8px; border:0; border-radius:7px; background:#fff; padding:8px 10px; color:#334155; font-size:12px; text-align:left; }
.skdesk-form-container :is([role="option"], .skdesk-dropdown-option):hover, .skdesk-form-container :is([role="option"], .skdesk-dropdown-option):focus-visible { background:#f0f9ff; color:#075985; outline:none; }
.skdesk-form-container label input[type="checkbox"], .skdesk-form-container label input[type="radio"] { min-height:0; width:auto; padding:0; }
`;

/** Shared outer container used by every editable document form panel. */
export function StandardFormContainer({
  as: Element = 'div',
  className = '',
  children,
  onKeyDown,
}: {
  as?: 'div' | 'section';
  className?: string;
  children: ReactNode;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
}) {
  return (
    <Element className={`skdesk-form-container ${className}`} onKeyDown={onKeyDown}>
      <style>{FORM_CONTAINER_STYLE}</style>
      {children}
    </Element>
  );
}
