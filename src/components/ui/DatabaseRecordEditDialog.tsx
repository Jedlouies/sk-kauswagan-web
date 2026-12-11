import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';

type Props = {
  open: boolean;
  title: string;
  reference: string;
  value: Record<string, unknown>;
  saving?: boolean;
  /** Top-level fields grouped and ordered to match the original document form. */
  fieldGroups?: string[][];
  /** Render these fields as dropdowns using the original form choices. */
  selectOptions?: Record<string, string[]>;
  /** Keep generated/reference fields visible but read-only. */
  readOnlyFields?: string[];
  onClose: () => void;
  onSave: (nextValue: Record<string, unknown>) => Promise<void> | void;
};

const SYSTEM_FIELDS = new Set(['id', 'created_at', 'updated_at', 'print_count', 'download_count', 'is_archived', 'created_by', 'edited_by', 'edited_by_id', 'user_id', 'profile_id', 'owner_id']);
const NON_INPUT_NESTED_FIELDS = new Set(['kind', 'recordedat', 'recordingdurationsec', 'sksecretary', 'elapsedlabel', 'balance', 'label', 'section', 'papersize', 'orientation']);

const labelize = (key: string) => key
  .replace(/_/g, ' ')
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

const emptyArrayItem = (key: string, current: unknown[]): unknown => {
  if (current.length) return emptyLike(current[0]);
  return /(items|entries|rows|signatories|clauses|members|particulars|checks)/i.test(key) ? {} : '';
};

const emptyLike = (value: unknown): unknown => {
  if (Array.isArray(value)) return [];
  if (typeof value === 'number') return 0;
  if (typeof value === 'boolean') return false;
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).map((key) => [key, emptyLike((value as Record<string, unknown>)[key])]));
  return '';
};

const setAtPath = (source: Record<string, unknown>, path: (string | number)[], next: unknown): Record<string, unknown> => {
  if (!path.length) return source;
  const [head, ...tail] = path;
  const copy: any = Array.isArray(source) ? [...(source as any)] : { ...source };
  if (tail.length) copy[head] = setAtPath((copy[head] && typeof copy[head] === 'object') ? copy[head] : {}, tail, next);
  else copy[head] = next;
  return copy;
};

const isDateField = (key: string, value: string) =>
  /(^date$|_date$|date$|_month$)/i.test(key) && /^\d{4}-\d{2}-\d{2}/.test(value);

export default function DatabaseRecordEditDialog({ open, title, reference, value, saving = false, fieldGroups, selectOptions = {}, readOnlyFields = [], onClose, onSave }: Props) {
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setDraft(JSON.parse(JSON.stringify(value ?? {})));
      setError('');
    }
  }, [open, value]);

  if (!open) return null;

  // Show the database UUID separately from the human-facing document/form number.
  // The document number column varies by table (PR, PO, DV, minutes, sheet, etc.).
  const documentNumberEntry = Object.entries(value ?? {}).find(([key, fieldValue]) =>
    /(^|_)(pr_number|po_number|dv_number|minutes_number|resolution_number|request_letter_number|sheet_number|stock_number|document_number|document_no|form_number|reference_number)$/i.test(key)
    && fieldValue !== null && fieldValue !== undefined && String(fieldValue).trim() !== ''
  );
  const documentNumberLabel = documentNumberEntry
    ? labelize(documentNumberEntry[0])
    : 'Document / Form No.';
  const documentNumberValue = documentNumberEntry
    ? String(documentNumberEntry[1])
    : 'Not defined for this record';

  const update = (path: (string | number)[], next: unknown) => {
    setDraft((previous) => setAtPath(previous, path, next));
    setError('');
  };

  const renderValue = (key: string, valueAtPath: unknown, path: (string | number)[], depth = 0): React.ReactNode => {
    const systemField = SYSTEM_FIELDS.has(key.toLowerCase());
    const protectedField = systemField || readOnlyFields.includes(key);
    const commonInput = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-100 disabled:text-slate-500';
    if (Array.isArray(valueAtPath)) {
      return (
        <section className="rounded-lg border border-slate-200 bg-slate-50 p-3" key={path.join('.')}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">{labelize(key)} <span className="font-normal normal-case text-slate-500">({valueAtPath.length})</span></h4>
            <button type="button" disabled={saving} onClick={() => update(path, [...valueAtPath, emptyArrayItem(key, valueAtPath)])} className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-50 disabled:opacity-50"><Plus className="h-3.5 w-3.5" /> Add row</button>
          </div>
          <div className="space-y-2">
            {valueAtPath.map((item, index) => (
              <div key={`${path.join('.')}-${index}`} className="relative rounded-md border border-slate-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-500">Row {index + 1}</span>
                  <button type="button" disabled={saving} onClick={() => update(path, valueAtPath.filter((_, itemIndex) => itemIndex !== index))} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /> Remove</button>
                </div>
                {item && typeof item === 'object' && !Array.isArray(item)
                  ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{Object.entries(item as Record<string, unknown>).filter(([childKey]) => !SYSTEM_FIELDS.has(childKey.toLowerCase()) && !NON_INPUT_NESTED_FIELDS.has(childKey.toLowerCase())).map(([childKey, childValue]) => renderValue(childKey, childValue, [...path, index, childKey], depth + 1))}</div>
                  : <div><label className="block text-xs font-medium text-slate-600">{labelize(key)} {index + 1}</label><input className={commonInput} disabled={saving} type={typeof item === 'number' ? 'number' : 'text'} value={item == null ? '' : String(item)} onChange={(event) => update([...path, index], typeof item === 'number' ? Number(event.target.value) : event.target.value)} /></div>}
              </div>
            ))}
            {!valueAtPath.length && <p className="py-2 text-xs text-slate-500">No rows. Use Add row to add an entry.</p>}
          </div>
        </section>
      );
    }
    if (valueAtPath && typeof valueAtPath === 'object') {
      return (
        <section key={path.join('.')} className="rounded-lg border border-slate-200 p-3">
          <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-700">{labelize(key)}</h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Object.entries(valueAtPath as Record<string, unknown>).filter(([childKey]) => !SYSTEM_FIELDS.has(childKey.toLowerCase())).map(([childKey, childValue]) => renderValue(childKey, childValue, [...path, childKey], depth + 1))}
          </div>
        </section>
      );
    }
    if (typeof valueAtPath === 'boolean') {
      return <label key={path.join('.')} className="flex min-h-10 items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-700"><input type="checkbox" checked={valueAtPath} disabled={saving || protectedField} onChange={(event) => update(path, event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500" />{labelize(key)}</label>;
    }
    const stringValue = valueAtPath == null ? '' : String(valueAtPath);
    const type = typeof valueAtPath === 'number' ? 'number' : isDateField(key, stringValue) ? 'date' : 'text';
    const inputValue = type === 'date' ? stringValue.slice(0, 10) : stringValue;
    const choices = selectOptions[key];
    return (
      <div key={path.join('.')} className="min-w-0">
        <label className="block text-xs font-semibold text-slate-600">{labelize(key)}{systemField && <span className="ml-1 font-normal text-slate-400">(system)</span>}</label>
        {choices ? (
          <select className={commonInput} disabled={saving || protectedField} value={stringValue} onChange={(event) => update(path, event.target.value)}>
            <option value="">Select {labelize(key).toLowerCase()}</option>
            {choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
          </select>
        ) : stringValue.length > 100
          ? <textarea rows={3} className={commonInput} disabled={saving || protectedField} value={stringValue} onChange={(event) => update(path, event.target.value)} />
          : <input type={type} step={type === 'number' ? 'any' : undefined} className={commonInput} disabled={saving || protectedField} value={inputValue} onChange={(event) => update(path, type === 'number' ? Number(event.target.value) : event.target.value)} />}
      </div>
    );
  };

  const save = async () => {
    try {
      await onSave(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save document changes.');
    }
  };

  return (
    <div role="presentation" className="fixed inset-0 z-[2147483647] flex items-center justify-center bg-slate-950/65 p-3 sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={`Edit ${title}`} className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0"><h2 className="truncate text-base font-semibold text-slate-900">Edit Document</h2><p className="truncate text-xs text-slate-500">{reference} · {title}</p></div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close edit dialog" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50"><X className="h-4 w-4" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 rounded-lg border border-sky-200 bg-sky-50 p-3 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">Document / Form No.</p>
              <p className="mt-1 break-all text-sm font-semibold text-slate-900">{documentNumberValue}</p>
              {documentNumberEntry && <p className="mt-0.5 text-[10px] text-slate-500">Database column: {documentNumberLabel}</p>}
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">Unique Database ID (UUID)</p>
              <p className="mt-1 break-all font-mono text-xs text-slate-900">{value?.id == null ? 'Not available' : String(value.id)}</p>
            </div>
          </div>
          <p className="text-sm text-slate-600">Edit the same document fields in the same order as the original form.</p>
          {(fieldGroups?.length ? fieldGroups : Object.keys(draft).filter((key) => !SYSTEM_FIELDS.has(key.toLowerCase())).map((key) => [key])).map((group, groupIndex) => {
            const visibleFields = group.filter((key) => Object.prototype.hasOwnProperty.call(draft, key) && !SYSTEM_FIELDS.has(key.toLowerCase()));
            if (!visibleFields.length) return null;
            const wideGroup = visibleFields.some((key) => Array.isArray(draft[key]) || (draft[key] !== null && typeof draft[key] === 'object'));
            const gridColumnsClass = visibleFields.length === 2 ? 'sm:grid-cols-2' : visibleFields.length >= 3 ? 'sm:grid-cols-3' : '';
            return (
              <div key={`field-group-${groupIndex}`} className={`grid grid-cols-1 gap-3 ${visibleFields.length > 1 && !wideGroup ? gridColumnsClass : ''}`}>
                {visibleFields.map((key) => <div key={key} className={Array.isArray(draft[key]) || (draft[key] !== null && typeof draft[key] === 'object') ? 'sm:col-span-full' : ''}>{renderValue(key, draft[key], [key])}</div>)}
              </div>
            );
          })}
          {error && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4">
          <button type="button" onClick={onClose} disabled={saving} className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={saving} style={{display:'inline-flex',alignItems:'center',justifyContent:'center',minWidth:150,minHeight:40,padding:'10px 16px',border:'1px solid #1d4ed8',borderRadius:8,background:'linear-gradient(90deg,#0369a1 0%,#4f46e5 100%)',color:'#fff',fontSize:14,fontWeight:700,lineHeight:1.2,visibility:'visible',opacity:1,cursor:saving?'wait':'pointer',boxShadow:'0 2px 6px rgba(15,23,42,.16)'}}><Save className="mr-2 h-4 w-4" />{saving ? 'Saving…' : 'Save Changes'}</button>
        </footer>
      </section>
    </div>
  );
}
