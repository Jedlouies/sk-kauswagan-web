import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, FileText, Loader2, X } from 'lucide-react';
import { supabase } from '../../lib/supabaseConnection';
import { SkBannerHeader } from './SkBannerHeader';
import { SkSystemProvider } from '../../hooks/useSkSystem';
import { StandardDocumentPreview, ChangedFieldHighlightContext } from './StandardDocumentPreview';
import { BudgetPage } from '../../features/budget/BudgetPage';
import { GovernancePage } from '../../features/governance/GovernancePage';
import { ProcurementPage } from '../../features/procurement/ProcurementPage';
import { DisbursementsPage } from '../../features/disbursements/DisbursementsPage';
import { CashBankPage } from '../../features/cash-bank/CashBankPage';
import { InventoryPage } from '../../features/inventory/InventoryPage';

export interface DocumentPreviewTarget {
  tableName: string;
  recordId: string;
  recordRef?: string | null;
  title?: string | null;
  action?: 'INSERT' | 'UPDATE' | 'DELETE';
  /** Audit log metadata of the opened entry; used to highlight edited values. */
  metadata?: Record<string, unknown> | null;
  actorName?: string | null;
  actorPosition?: string | null;
  activityAt?: string | null;
}

interface DocumentRecordPreviewDialogProps {
  open: boolean;
  target: DocumentPreviewTarget | null;
  onClose: () => void;
}

const ALLOWED_TABLES = new Set([
  'profiles', 'header_info', 'suppliers',
  'minutes_of_meeting', 'resolution', 'request_letters', 'resolutions',
  'program_design', 'budget_registries', 'budget_summaries',
  'purchase_request', 'request_for_quotation', 'abstract_of_quotation',
  'purchase_order', 'inspection_and_acceptance', 'disbursement_voucher',
  'certification', 'liquidation_reports', 'reimbursement_expense_receipts',
  'cash_registers', 'check_logbook_entries', 'bank_reconciliation_statements',
  'stock_cards', 'property_equipment_cards', 'inventory_supplies_reports',
  'inventory_ppe_reports', 'budget_actual_comparisons',
]);

const PAPER_MM: Record<string, { width: number; height: number }> = {
  a4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
  legal: { width: 215.9, height: 355.6 },
};

function humanize(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isInternalField(key: string): boolean {
  return ['id', 'created_at', 'updated_at', 'created_by', 'payload'].includes(key.toLowerCase());
}

function DisplayValue({ value, fieldName = '' }: { value: unknown; fieldName?: string }) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'boolean') return <span>{value ? 'Yes' : 'No'}</span>;
  if (typeof value === 'number') {
    const isMoney = /(amount|budget|payment|commitment|balance|cost|price|total|refund|cash|receipt|withdrawal|deposit)/i.test(fieldName);
    return <span className="tabular-nums">{isMoney ? `₱ ${value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : value.toLocaleString('en-PH')}</span>;
  }
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return <span className="break-all">{value}</span>;
    return <span className="whitespace-pre-wrap break-words">{value}</span>;
  }
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-slate-400">No entries</span>;
    if (value.every((item) => item === null || typeof item !== 'object')) {
      return <ul className="list-disc space-y-0.5 pl-4">{value.map((item, index) => <li key={index}><DisplayValue value={item} /></li>)}</ul>;
    }
    return (
      <div className="space-y-2">
        {value.map((item, index) => (
          <div key={index} className="break-inside-avoid rounded-md border border-slate-300 p-2">
            <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Entry {index + 1}</p>
            {item && typeof item === 'object' ? (
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
                {Object.entries(item as Record<string, unknown>)
                  .filter(([key]) => !['id', 'created_at', 'updated_at'].includes(key.toLowerCase()))
                  .map(([key, nested]) => (
                    <div key={key} className="min-w-0">
                      <p className="text-[9px] font-semibold uppercase text-slate-500">{humanize(key)}</p>
                      <div className="mt-0.5 text-[10px] leading-relaxed"><DisplayValue value={nested} fieldName={key} /></div>
                    </div>
                  ))}
              </div>
            ) : <DisplayValue value={item} />}
          </div>
        ))}
      </div>
    );
  }
  if (typeof value === 'object') {
    return (
      <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
        {Object.entries(value as Record<string, unknown>)
          .filter(([key]) => !['id', 'created_at', 'updated_at'].includes(key.toLowerCase()))
          .map(([key, nested]) => (
            <div key={key} className="min-w-0">
              <p className="text-[9px] font-semibold uppercase text-slate-500">{humanize(key)}</p>
              <div className="mt-0.5 text-[10px] leading-relaxed"><DisplayValue value={nested} fieldName={key} /></div>
            </div>
          ))}
      </div>
    );
  }
  return <span>{String(value)}</span>;
}

function renderEntries(record: Record<string, unknown>): Array<[string, unknown]> {
  const payload = record.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
    ? record.payload as Record<string, unknown>
    : {};
  const payloadEntries = Object.entries(payload)
    .filter(([key, value]) => !isInternalField(key) && value !== undefined);
  const payloadKeys = new Set(payloadEntries.map(([key]) => key.toLowerCase()));
  const rowEntries = Object.entries(record)
    .filter(([key, value]) => !isInternalField(key) && !payloadKeys.has(key.toLowerCase()) && value !== undefined && value !== null && value !== '');
  return [...rowEntries, ...payloadEntries];
}

const HIGHLIGHT_IGNORED_KEYS = new Set([
  'id', 'created_at', 'updated_at', 'created_by', 'print_count', 'download_count',
  'is_archived', 'archived_at',
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function flattenLeaves(value: unknown, path: string, out: Map<string, string>): void {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      const itemId = item && typeof item === 'object' && !Array.isArray(item) && (item as Record<string, unknown>).id != null
        ? String((item as Record<string, unknown>).id)
        : String(index);
      flattenLeaves(item, `${path}[${itemId}]`, out);
    });
    return;
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (HIGHLIGHT_IGNORED_KEYS.has(key.toLowerCase())) continue;
      flattenLeaves(nested, path ? `${path}.${key}` : key, out);
    }
    return;
  }
  const text = String(value).trim();
  if (text) out.set(path, text);
}

function normalizeValueKey(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim().toLowerCase();
  const numeric = collapsed.replace(/[₱,\s]|php/g, '');
  return numeric && /^-?\d+(\.\d+)?$/.test(numeric) ? String(Number(numeric)) : collapsed;
}

/**
 * Compares the old and new saved row stored in the audit log entry and returns
 * the values that were edited. Values that also appear unchanged elsewhere in
 * the document are skipped so that only the edited part is highlighted.
 */
function collectEditedValues(target: DocumentPreviewTarget | null): string[] {
  if (!target || target.action !== 'UPDATE') return [];
  const metadata = asRecord(target.metadata);
  const changes = asRecord(metadata.changes);
  const oldRow = asRecord(changes.old ?? metadata.old_values ?? metadata.old ?? metadata.old_record);
  const newRow = asRecord(changes.new ?? metadata.new_values ?? metadata.new ?? metadata.new_record);
  if (!Object.keys(oldRow).length || !Object.keys(newRow).length) return [];

  const oldLeaves = new Map<string, string>();
  const newLeaves = new Map<string, string>();
  flattenLeaves(oldRow, '', oldLeaves);
  flattenLeaves(newRow, '', newLeaves);

  const unchanged = new Set<string>();
  const edited: string[] = [];
  for (const [path, value] of newLeaves) {
    if (oldLeaves.get(path) === value) unchanged.add(normalizeValueKey(value));
    else edited.push(value);
  }

  return Array.from(new Set(edited.filter((value) => {
    const key = normalizeValueKey(value);
    if (key.length < 2 || key === 'true' || key === 'false') return false;
    if (/^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}/i.test(value)) return false;
    return !unchanged.has(key);
  })));
}

const BUDGET_TABLES = new Set(['program_design', 'budget_registries', 'budget_summaries']);
const GOVERNANCE_TABLES = new Set(['minutes_of_meeting', 'resolution', 'request_letters', 'resolutions']);
const PROCUREMENT_TABLES = new Set(['purchase_request', 'request_for_quotation', 'abstract_of_quotation', 'purchase_order', 'inspection_and_acceptance']);
const DISBURSEMENT_TABLES = new Set(['disbursement_voucher', 'certification', 'liquidation_reports', 'reimbursement_expense_receipts']);
const CASH_BANK_TABLES = new Set(['cash_registers', 'check_logbook_entries', 'bank_reconciliation_statements']);
const INVENTORY_TABLES = new Set(['stock_cards', 'property_equipment_cards', 'inventory_supplies_reports', 'inventory_ppe_reports']);

function isModuleDocument(tableName: string): boolean {
  return BUDGET_TABLES.has(tableName) ||
    GOVERNANCE_TABLES.has(tableName) ||
    PROCUREMENT_TABLES.has(tableName) ||
    DISBURSEMENT_TABLES.has(tableName) ||
    CASH_BANK_TABLES.has(tableName) ||
    INVENTORY_TABLES.has(tableName);
}

export function DocumentRecordPreviewDialog({ open, target, onClose }: DocumentRecordPreviewDialogProps) {
  const [record, setRecord] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const previewContentRef = useRef<HTMLDivElement | null>(null);
  const isFeatureDocument = Boolean(target && isModuleDocument(target.tableName));
  const editedValues = useMemo(() => collectEditedValues(target), [target?.action, target?.metadata]);

  useEffect(() => {
    if (!open || !target) return;
    let active = true;
    setRecord(null);
    setErrorMessage('');

    if (target.action === 'DELETE') {
      setErrorMessage('This document was deleted. The audit log retains the reference and activity details, but the saved form is no longer available.');
      setLoading(false);
      return () => { active = false; };
    }

    if (!ALLOWED_TABLES.has(target.tableName)) {
      setErrorMessage(`The table public.${target.tableName} is not enabled for document preview.`);
      setLoading(false);
      return () => { active = false; };
    }

    // Module pages load only the selected row and render their original official
    // document template. Do not prefetch the same row a second time here.
    if (isModuleDocument(target.tableName)) {
      setLoading(false);
      return () => { active = false; };
    }

    setLoading(true);
    void (async () => {
      try {
        const { data, error } = await (supabase as any)
          .from(target.tableName)
          .select('*')
          .eq('id', target.recordId)
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('The database record was not found or is unavailable under the current access policy.');
        if (active) setRecord(data as Record<string, unknown>);
      } catch (error) {
        if (active) setErrorMessage(error instanceof Error ? error.message : 'Unable to load this saved document.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => { active = false; };
  }, [open, target?.tableName, target?.recordId, target?.action]);

  const payload = record?.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
    ? record.payload as Record<string, unknown>
    : {};
  const paperKey = String(record?.paper_size ?? payload.paperSize ?? 'a4').toLowerCase();
  const orientation = String(record?.orientation ?? payload.orientation ?? 'portrait').toLowerCase() === 'landscape' ? 'landscape' : 'portrait';
  const basePaper = PAPER_MM[paperKey] || PAPER_MM.a4;
  const paperWidthMm = orientation === 'landscape' ? basePaper.height : basePaper.width;
  const paperHeightMm = orientation === 'landscape' ? basePaper.width : basePaper.height;
  const entries = useMemo(() => record ? renderEntries(record) : [], [record]);
  const documentTitle = String(
    target?.tableName === 'profiles'
      ? record?.full_name || target?.title || 'Official Profile'
      : target?.title || record?.title || record?.purpose || record?.program_project_activity || target?.recordRef || 'Saved Document'
  );
  const isProfileRecord = target?.tableName === 'profiles';
  const dateValue = String(record?.doc_date ?? record?.date ?? record?.session_date ?? record?.requested_date ?? record?.as_of_date ?? record?.statement_month ?? record?.period_ended ?? payload.dateText ?? payload.letterDate ?? payload.sessionDate ?? '');

  const renderOriginalModuleDocument = () => {
    if (!target) return null;
    const key = `${target.tableName}:${target.recordId}`;
    if (BUDGET_TABLES.has(target.tableName)) {
      return <BudgetPage
        key={key}
        dashboardPreviewRecordId={target.recordId}
        dashboardPreviewTableName={target.tableName as any}
      />;
    }
    if (GOVERNANCE_TABLES.has(target.tableName)) {
      return <GovernancePage
        key={key}
        dashboardPreviewRecordId={target.recordId}
        dashboardPreviewTableName={target.tableName as any}
      />;
    }
    if (PROCUREMENT_TABLES.has(target.tableName)) {
      return <ProcurementPage
        key={key}
        dashboardPreviewRecordId={target.recordId}
        dashboardPreviewTableName={target.tableName as any}
      />;
    }
    if (DISBURSEMENT_TABLES.has(target.tableName)) {
      return <DisbursementsPage
        key={key}
        dashboardPreviewRecordId={target.recordId}
        dashboardPreviewTableName={target.tableName as any}
      />;
    }
    if (CASH_BANK_TABLES.has(target.tableName)) {
      return <CashBankPage
        key={key}
        dashboardPreviewRecordId={target.recordId}
        dashboardPreviewTableName={target.tableName as any}
      />;
    }
    if (INVENTORY_TABLES.has(target.tableName)) {
      return <InventoryPage
        key={key}
        dashboardPreviewRecordId={target.recordId}
        dashboardPreviewTableName={target.tableName as any}
      />;
    }
    return null;
  };



  if (!open || !target) return null;

  return (
    <div className="no-print fixed inset-0 z-[170] flex items-center justify-center bg-slate-950/60 p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="Document preview" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-2xl">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="rounded-lg bg-sky-100 p-2 text-sky-800"><FileText className="h-4 w-4" /></span>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-slate-900">{documentTitle}</h3>
              <p className="truncate text-[10px] text-slate-500">
                {target.recordRef || humanize(target.tableName)} · {isProfileRecord ? 'Official profile record' : isFeatureDocument ? 'Original module document preview' : 'Saved record preview'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={onClose} aria-label="Close document preview" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div ref={previewContentRef} className="min-h-0 flex-1 overflow-auto p-3 sm:p-5" aria-busy={loading}>
          {editedValues.length > 0 && !errorMessage && (
            <p className="mx-auto mb-3 flex max-w-xl items-center justify-center gap-2 text-[10px] text-slate-600">
              <span className="inline-block h-3 w-5 rounded-sm bg-yellow-300" />
              Highlighted text shows what was edited in the latest update.
            </p>
          )}
          <ChangedFieldHighlightContext.Provider value={editedValues.length ? editedValues : null}>
          {errorMessage ? (
            <div className="mx-auto flex max-w-xl items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><p>{errorMessage}</p></div>
          ) : isFeatureDocument ? (
            <SkSystemProvider>
              <div className="w-full min-w-0">
                {renderOriginalModuleDocument()}
              </div>
            </SkSystemProvider>
          ) : loading ? (
            <div className="flex min-h-64 items-center justify-center gap-2 text-xs text-slate-500" role="status"><Loader2 className="h-4 w-4 animate-spin" />Loading saved document...</div>
          ) : isProfileRecord && record ? (
            <StandardDocumentPreview
              paperWidthMm={210}
              paperHeightMm={297}
              marginMm={12}
              showZoom
              refreshKey={`profiles:${target.recordId}:${String(record.updated_at || record.created_at || '')}`}
            >
              <div
                className="sk-document-paper mx-auto min-w-0 bg-white text-slate-900"
                style={{ width: '210mm', minHeight: '297mm', boxSizing: 'border-box', fontFamily: 'Arial, Helvetica, sans-serif' }}
              >
                <SkBannerHeader formTitle="OFFICIAL PROFILE RECORD" bleedMm={12} />
                <div className="mt-5 space-y-4 text-xs">
                  <section className="border-b border-slate-300 pb-3">
                    <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Full Name</p>
                    <p className="text-base font-bold text-slate-900">{String(record.full_name || '—')}</p>
                  </section>

                  <div className="grid grid-cols-2 gap-x-8 gap-y-5">
                    <section className="border-b border-slate-300 pb-3">
                      <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Login Email</p>
                      <p className="break-words text-xs text-slate-900">{String(record.email || '—')}</p>
                    </section>

                    <section className="border-b border-slate-300 pb-3">
                      <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Position</p>
                      <p className="text-xs text-slate-900">{String(record.position || '—')}</p>
                    </section>

                    <section className="border-b border-slate-300 pb-3">
                      <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Committee</p>
                      <p className="text-xs text-slate-900">{String(record.committee || '—')}</p>
                    </section>

                    <section className="border-b border-slate-300 pb-3">
                      <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Account Status</p>
                      <p className={`text-xs font-semibold ${record.is_active === false ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {record.is_active === false ? 'Inactive' : record.is_active === true ? 'Active' : 'Not specified'}
                      </p>
                    </section>

                    <section className="border-b border-slate-300 pb-3">
                      <p className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">Account Created</p>
                      <p className="text-xs text-slate-900">
                        {record.created_at
                          ? new Date(String(record.created_at)).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' })
                          : '—'}
                      </p>
                    </section>
                  </div>
                </div>
              </div>
            </StandardDocumentPreview>
          ) : record ? (
            <StandardDocumentPreview
              paperWidthMm={paperWidthMm}
              paperHeightMm={paperHeightMm}
              marginMm={12}
              showZoom
              refreshKey={`${target.tableName}:${target.recordId}:${String(record.updated_at || record.created_at || '')}`}
            >
              <div className="space-y-4 text-[10px] leading-relaxed text-slate-900">
                <SkBannerHeader formTitle={documentTitle} bleedMm={12} />
                <div className="border-b border-black pb-3">
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                    <p><strong>Document / Form ID:</strong> {target.recordRef || 'Not assigned'}</p>
                    <p><strong>Date:</strong> {dateValue || '—'}</p>
                    <p><strong>Form:</strong> {humanize(target.tableName)}</p>
                    <p><strong>Status:</strong> {String(record.status ?? record.approval_status ?? record.acceptance_status ?? 'Saved')}</p>
                  </div>
                </div>
                <div className="space-y-3">
                  {entries.map(([key, value]) => (
                    <section key={key} className="break-inside-avoid border-b border-slate-300 pb-2">
                      <h2 className="mb-1 text-[9px] font-bold uppercase tracking-wide text-slate-700">{humanize(key)}</h2>
                      <div className="text-[10px] leading-relaxed"><DisplayValue value={value} fieldName={key} /></div>
                    </section>
                  ))}
                </div>
              </div>
            </StandardDocumentPreview>
          ) : null}
          </ChangedFieldHighlightContext.Provider>
        </div>
      </div>
    </div>
  );
}