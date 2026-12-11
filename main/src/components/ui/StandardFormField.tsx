import { cloneElement, isValidElement, type ReactElement, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes, type CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const STANDARD_FORM_CONTROL_CLASS =
  'skdesk-standard-control block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs leading-5 text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500';

export interface StandardFormFieldProps {
  id?: string;
  label: string;
  icon?: LucideIcon;
  required?: boolean;
  hint?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
}

/**
 * Shared SK Desk field pattern for new and refactored forms:
 * consistent label sizing, optional leading icon, control spacing, and errors.
 */
export function StandardFormField({
  id,
  label,
  icon: Icon,
  required = false,
  hint,
  error,
  children,
  className = '',
}: StandardFormFieldProps) {
  const controlId = id || `skdesk-field-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<{ id?: string; className?: string; style?: CSSProperties }>, {
        id: (children.props as { id?: string; style?: CSSProperties }).id || controlId,
        className: `${(children.props as { className?: string; style?: CSSProperties }).className || ''} ${STANDARD_FORM_CONTROL_CLASS} ${Icon ? 'pl-9' : ''}`.trim(),
      style: { ...((children.props as { style?: CSSProperties }).style || {}), colorScheme: 'light' },
      })
    : children;

  return (
    <div className={`skdesk-form-field min-w-0 space-y-1 ${className}`}>
      <label htmlFor={controlId} className="skdesk-form-label inline-flex min-h-5 items-center gap-1 text-[13px] font-semibold leading-5 text-slate-700">
        <span>{label}</span>
        {required && <span className="text-rose-600" aria-hidden="true">*</span>}
      </label>
      <div className="relative min-w-0">
        {Icon && <Icon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />}
        {control}
      </div>
      {error ? <p className="skdesk-field-error text-[10px] leading-4 text-rose-600" role="alert">{error}</p> : hint ? <p className="text-[10px] leading-4 text-slate-500">{hint}</p> : null}
    </div>
  );
}


export function StandardFormInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} style={{ ...props.style, colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a' }} className={`${STANDARD_FORM_CONTROL_CLASS} ${props.className || ''}`} />;
}

export interface StandardFormSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface StandardFormSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options: StandardFormSelectOption[];
  placeholder?: string;
}

export function StandardFormSelect({ options, placeholder, className = '', ...props }: StandardFormSelectProps) {
  return (
    <div className="relative min-w-0">
      <select {...props} style={{ ...props.style, colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a' }} className={`${STANDARD_FORM_CONTROL_CLASS} appearance-none pr-9 ${className}`}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
    </div>
  );
}

export function StandardFormTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} style={{ ...props.style, colorScheme: 'light', backgroundColor: '#ffffff', color: '#0f172a' }} className={`${STANDARD_FORM_CONTROL_CLASS} min-h-[88px] resize-y ${props.className || ''}`} />;
}
