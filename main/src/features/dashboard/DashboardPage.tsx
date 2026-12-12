import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Archive,
  Banknote,
  Wallet,
  PiggyBank,
  ReceiptText,
  ArrowDownToLine,
  Eye,
  FilePlus2,
  Filter,
  History,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseConnection';
import { ShimmerBlock, SkeletonStyles } from '../../components/ui/SkeletonLoading';
import { DocumentRecordPreviewDialog } from '../../components/ui/DocumentRecordPreviewDialog';

type AuditAction = 'INSERT' | 'UPDATE' | 'DELETE';
type ActionFilter = 'ALL' | AuditAction | 'ARCHIVED' | 'OUTPUT';

interface AuditLogDbRow {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_position: string | null;
  action: AuditAction;
  table_name: string;
  record_id: string;
  record_ref: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

interface ActionLogEntry extends AuditLogDbRow {
  moduleLabel: string;
  title: string;
  creatorName: string;
  creatorAvatarUrl: string | null;
  editorName: string;
  editorAvatarUrl: string | null;
}

const AUDITABLE_TABLES = new Set([
  'profiles',
  'header_info',
  'suppliers',
  'minutes_of_meeting',
  'resolution',
  'request_letters',
  'resolutions',
  'program_design',
  'budget_registries',
  'budget_summaries',
  'purchase_request',
  'request_for_quotation',
  'abstract_of_quotation',
  'purchase_order',
  'inspection_and_acceptance',
  'disbursement_voucher',
  'certification',
  'liquidation_reports',
  'reimbursement_expense_receipts',
  'cash_registers',
  'check_logbook_entries',
  'stock_cards',
  'property_equipment_cards',
  'bank_reconciliation_statements',
  'inventory_supplies_reports',
  'inventory_ppe_reports',
  'budget_actual_comparisons',
]);


// Preferred document/form numbers by table. These are the real business IDs,
// not the UUID used internally by Supabase.
const TRIGGER_DOCUMENT_ID_FIELDS = new Set(['minutes_number', 'resolution_number', 'pr_number', 'po_number', 'dv_number', 'sheet_number', 'skc_number', 'lr_number', 'rer_number']);

const DOCUMENT_ID_FIELDS: Record<string, string[]> = {
  minutes_of_meeting: ['minutes_number'],
  resolution: ['resolution_number'],
  resolutions: ['doc_ref_no', 'resolution_no'],
  request_letters: ['doc_ref_no'],
  budget_registries: ['sheet_number'],
  budget_summaries: ['sheet_number', 'summary_number', 'as_of_date'],
  purchase_request: ['pr_number'],
  request_for_quotation: ['rfq_number', 'pr_number'],
  abstract_of_quotation: ['abstract_number', 'pr_number'],
  purchase_order: ['po_number'],
  inspection_and_acceptance: ['iar_number', 'air_number', 'cntrl_ris_number', 'po_number'],
  disbursement_voucher: ['dv_number'],
  certification: ['skc_number'],
  liquidation_reports: ['lr_number'],
  reimbursement_expense_receipts: ['rer_number'],
  cash_registers: ['sheet_number'],
  check_logbook_entries: ['check_number'],
  stock_cards: ['sheet_number', 'stock_number'],
  property_equipment_cards: ['sheet_number'],
  bank_reconciliation_statements: ['statement_number', 'statement_month'],
  inventory_supplies_reports: ['report_number', 'as_of_date'],
  inventory_ppe_reports: ['report_number', 'as_of_date'],
  budget_actual_comparisons: ['report_number', 'period_ended', 'fiscal_year'],
};

function getDocumentFormId(tableName: string, record?: Record<string, unknown> | null): string {
  if (!record) return '';
  const candidates = DOCUMENT_ID_FIELDS[tableName] ?? [];
  for (const field of candidates) {
    const value = record[field];
    if (value === null || value === undefined || value === '') continue;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
      return value.slice(0, 10);
    }
    return String(value);
  }
  return '';
}

function getRecordTitleFromRow(record?: Record<string, unknown> | null, fallback = ''): string {
  if (!record) return fallback;
  const candidates = [
    record.title,
    record.purpose,
    record.program_project_activity,
    record.supplier_name,
    record.payee_name,
    record.particulars,
    record.article,
    record.item_description,
    record.full_name,
    record.name,
  ];
  const value = candidates.find((item) => typeof item === 'string' && item.trim());
  return typeof value === 'string' ? value.trim() : fallback;
}


function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

type DashboardQuarter = 1 | 2 | 3 | 4;

interface FinancialSummary {
  totalBudget: number;
  commitments: number;
  payments: number;
  availableBudget: number;
  cashOnHand: number;
  cashInBank: number;
}

const EMPTY_FINANCIAL_SUMMARY: FinancialSummary = {
  totalBudget: 0,
  commitments: 0,
  payments: 0,
  availableBudget: 0,
  cashOnHand: 0,
  cashInBank: 0,
};

function numericValue(value: unknown): number {
  const parsed = typeof value === 'number'
    ? value
    : Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatPeso(value: number): string {
  return `₱ ${numericValue(value).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function isMoneyField(key = ''): boolean {
  return /(amount|balance|budget|commitment|payment|deposit|withdrawal|receipt|cost|price|total|refund|advance|reimburs|cash|tax|vat|ewt|allotment)/i.test(key);
}

function humanize(value: string): string {
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isArchivedAuditEntry(entry: Pick<AuditLogDbRow, 'metadata'>): boolean {
  const metadata = entry.metadata ?? {};
  const eventType = String(metadata.event_type ?? metadata.action ?? '').toUpperCase();
  if (eventType === 'ARCHIVED' || eventType === 'ARCHIVE' || metadata.is_archived === true || metadata.archived === true) {
    return true;
  }

  const changes = metadata.changes && typeof metadata.changes === 'object'
    ? metadata.changes as Record<string, unknown>
    : {};
  const oldValues = (changes.old ?? metadata.old_values ?? metadata.old) as Record<string, unknown> | undefined;
  const newValues = (changes.new ?? metadata.new_values ?? metadata.new) as Record<string, unknown> | undefined;
  return newValues?.is_archived === true && oldValues?.is_archived !== true;
}

function documentOutputAction(entry: AuditLogDbRow): 'Printed' | 'Downloaded' | null {
  if (entry.action !== 'UPDATE') return null;
  const changes = entry.metadata?.changes as Record<string, unknown> | undefined;
  const oldValues = changes?.old as Record<string, unknown> | undefined;
  const newValues = changes?.new as Record<string, unknown> | undefined;
  if (!oldValues || !newValues) return null;
  if (Number(newValues.print_count ?? 0) > Number(oldValues.print_count ?? 0)) return 'Printed';
  if (Number(newValues.download_count ?? 0) > Number(oldValues.download_count ?? 0)) return 'Downloaded';
  return null;
}

function actionLabel(entry: AuditLogDbRow): string {
  if (isArchivedAuditEntry(entry)) return 'Archived';
  const outputAction = documentOutputAction(entry);
  if (outputAction) return outputAction;
  if (entry.action === 'INSERT') return 'Created';
  if (entry.action === 'UPDATE') return 'Updated';
  return 'Deleted';
}

function getEntryTitle(row: AuditLogDbRow): string {
  const metadataTitle = row.metadata?.title;
  if (typeof metadataTitle === 'string' && metadataTitle.trim()) {
    return metadataTitle;
  }
  return row.record_ref || humanize(row.table_name);
}

function formatTimestamp(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}


function CreatorAvatar({ name, avatarUrl }: { name: string; avatarUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  const initials = name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() || '').join('') || 'SK';
  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        onError={() => setFailed(true)}
        className="h-7 w-7 shrink-0 rounded-full border border-slate-200 object-cover"
      />
    );
  }
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[10px] font-bold text-sky-800">
      {initials}
    </span>
  );
}

export function DashboardPage() {
  const [logs, setLogs] = useState<ActionLogEntry[]>([]);
  const initialFinancialDate = new Date();
  const [financialYear, setFinancialYear] = useState(initialFinancialDate.getFullYear());
  const [financialQuarter, setFinancialQuarter] = useState<DashboardQuarter>((Math.floor(initialFinancialDate.getMonth() / 3) + 1) as DashboardQuarter);
  const [financialSummary, setFinancialSummary] = useState<FinancialSummary>(EMPTY_FINANCIAL_SUMMARY);
  const [isFinancialLoading, setIsFinancialLoading] = useState(true);
  const [financeMessage, setFinanceMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('ALL');
  const [moduleFilter, setModuleFilter] = useState('ALL');

  const [previewEntry, setPreviewEntry] = useState<ActionLogEntry | null>(null);

  const loadFinancialSummary = useCallback(async () => {
    setIsFinancialLoading(true);
    try {
      const db = supabase as any;
      const firstMonth = (financialQuarter - 1) * 3 + 1;
      const lastMonth = firstMonth + 2;
      const quarterStart = `${financialYear}-${String(firstMonth).padStart(2, '0')}-01`;
      const quarterEnd = `${financialYear}-${String(lastMonth).padStart(2, '0')}-${String(new Date(financialYear, lastMonth, 0).getDate()).padStart(2, '0')}`;
      const [budgetResult, cashResult] = await Promise.all([
        db.from('budget_registries')
          .select('total_budget, total_commitments, total_payments, balance_available_budget, prepared_date, created_at, updated_at')
          .order('updated_at', { ascending: false }),
        db.from('cash_registers')
          .select('register_type, totals_carried_forward, prepared_date, updated_at, created_at')
          .gte('prepared_date', quarterStart)
          .lte('prepared_date', quarterEnd)
          .order('prepared_date', { ascending: false })
          .order('updated_at', { ascending: false }),
      ]);
      if (budgetResult.error) throw budgetResult.error;
      if (cashResult.error) throw cashResult.error;

      const budgetRows = ((budgetResult.data ?? []) as Record<string, unknown>[]).filter((row) => {
        // Older or newly-created registry rows can have a blank prepared_date.
        // Fall back to the database creation date so they still appear in the
        // correct dashboard quarter instead of being silently excluded.
        const recordDate = String(row.prepared_date || row.created_at || row.updated_at || '').slice(0, 10);
        return recordDate >= quarterStart && recordDate <= quarterEnd;
      });
      const cashRows = ((cashResult.data ?? []) as Record<string, unknown>[]).filter((row) => {
        const recordDate = String(row.prepared_date || row.created_at || row.updated_at || '').slice(0, 10);
        return recordDate >= quarterStart && recordDate <= quarterEnd;
      });
      const totalBudget = budgetRows.reduce((sum, row) => sum + numericValue(row.total_budget), 0);
      const commitments = budgetRows.reduce((sum, row) => sum + numericValue(row.total_commitments), 0);
      const payments = budgetRows.reduce((sum, row) => sum + numericValue(row.total_payments), 0);
      const availableBudget = budgetRows.reduce((sum, row) => {
        const stored = row.balance_available_budget;
        return sum + (stored === null || stored === undefined
          ? numericValue(row.total_budget) - numericValue(row.total_commitments)
          : numericValue(stored));
      }, 0);

      const latestRcrd = cashRows.find((row) => String(row.register_type).toLowerCase() === 'rcrd');
      const latestRcb = cashRows.find((row) => String(row.register_type).toLowerCase() === 'rcb');
      const closingBalance = (row?: Record<string, unknown>) => {
        const totals = row?.totals_carried_forward;
        return totals && typeof totals === 'object'
          ? numericValue((totals as Record<string, unknown>).closing_balance)
          : 0;
      };

      setFinancialSummary({
        totalBudget,
        commitments,
        payments,
        availableBudget,
        cashOnHand: closingBalance(latestRcrd),
        cashInBank: closingBalance(latestRcb),
      });
      setFinanceMessage(null);
    } catch (error) {
      console.error('Unable to load the financial dashboard summary:', error);
      setFinanceMessage(error instanceof Error
        ? error.message
        : 'Financial summary is unavailable. Check access to budget_registries and cash_registers.');
    } finally {
      setIsFinancialLoading(false);
    }
  }, [financialYear, financialQuarter]);

  const loadActionLogs = useCallback(async (showRefreshState = false) => {
    if (showRefreshState) setIsRefreshing(true);
    else setIsLoading(true);

    setErrorMessage(null);

    try {
      const auditTable = (supabase as any).from('audit_log');
      const { data, error } = await auditTable
        .select('id, actor_id, actor_name, actor_position, action, table_name, record_id, record_ref, metadata, created_at')
        .order('created_at', { ascending: false })
        .limit(400);

      if (error) throw error;

      // Keep only the newest event for each saved document. This avoids a row
      // for every minor UPDATE making the dashboard look like duplicate forms.
      const latestByRecord = new Map<string, AuditLogDbRow>();
      for (const rawRow of (data ?? []) as AuditLogDbRow[]) {
        const key = `${rawRow.table_name}:${rawRow.record_id}`;
        if (!latestByRecord.has(key)) latestByRecord.set(key, rawRow);
      }
      const uniqueRows = Array.from(latestByRecord.values()).slice(0, 100);

      // Resolve the original creator independently from the latest activity
      // event. The most recent event may have been created by a later editor.
      const creatorByRecord = new Map<string, string>();
      const creatorIdByRecord = new Map<string, string>();
      const creatorIds = Array.from(new Set(uniqueRows.map((row) => row.record_id).filter(Boolean)));
      if (creatorIds.length) {
        const { data: creatorRows, error: creatorError } = await (supabase as any)
          .from('audit_log')
          .select('table_name, record_id, actor_id, actor_name, action, created_at')
          .in('record_id', creatorIds)
          .eq('action', 'INSERT')
          .order('created_at', { ascending: true });
        if (creatorError) {
          console.warn('Could not resolve original Activity Log creators:', creatorError);
        } else {
          for (const creator of (creatorRows ?? []) as Array<{
            table_name: string;
            record_id: string;
            actor_id: string | null;
            actor_name: string | null;
          }>) {
            const key = `${creator.table_name}:${creator.record_id}`;
            if (!creatorByRecord.has(key) && creator.actor_name?.trim()) {
              creatorByRecord.set(key, creator.actor_name.trim());
              if (creator.actor_id) creatorIdByRecord.set(key, creator.actor_id);
            }
          }
        }
      }

      // Load the profile pictures of the creators shown in the Created By column.
      const avatarByActorId = new Map<string, string>();
      const actorIds = Array.from(new Set([
        ...Array.from(creatorIdByRecord.values()),
        ...uniqueRows.filter((row) => (row.action === 'INSERT' || row.action === 'UPDATE') && row.actor_id).map((row) => String(row.actor_id)),
      ]));
      if (actorIds.length) {
        try {
          const { data: profileRows, error: profileError } = await (supabase as any)
            .from('profiles')
            .select('id, avatar_url')
            .in('id', actorIds);
          if (profileError) {
            console.warn('Could not load creator profile pictures:', profileError);
          } else {
            for (const profile of (profileRows ?? []) as Array<{ id: string; avatar_url: string | null }>) {
              if (profile.avatar_url) avatarByActorId.set(profile.id, profile.avatar_url);
            }
          }
        } catch (profileLoadError) {
          console.warn('Could not load creator profile pictures:', profileLoadError);
        }
      }

      // Read current source rows in batches by table to derive the real Form ID
      // (PR No., PO No., Sheet No., DV No., etc.), not the database UUID/title.
      const rowsByTable = new Map<string, AuditLogDbRow[]>();
      for (const row of uniqueRows) {
        if (row.action === 'DELETE' || !AUDITABLE_TABLES.has(row.table_name)) continue;
        const group = rowsByTable.get(row.table_name) ?? [];
        group.push(row);
        rowsByTable.set(row.table_name, group);
      }

      const sourceRows = new Map<string, Record<string, unknown>>();
      await Promise.all(Array.from(rowsByTable.entries()).map(async ([tableName, tableRows]) => {
        try {
          const ids = tableRows.map((row) => row.record_id).filter(Boolean);
          if (!ids.length) return;
          const { data: records, error: recordError } = await (supabase as any)
            .from(tableName)
            .select('*')
            .in('id', ids);
          if (recordError) return;
          for (const record of (records ?? []) as Record<string, unknown>[]) {
            sourceRows.set(`${tableName}:${String(record.id)}`, record);
          }
        } catch {
          // Keep the safe audit reference if the source table is inaccessible.
        }
      }));

      const entries: ActionLogEntry[] = uniqueRows.map((row) => {
        const sourceRecord = sourceRows.get(`${row.table_name}:${row.record_id}`) ?? null;
        const derivedDocumentId = getDocumentFormId(row.table_name, sourceRecord);
        const hasTriggerBusinessId = (DOCUMENT_ID_FIELDS[row.table_name] ?? []).some((field) => TRIGGER_DOCUMENT_ID_FIELDS.has(field));
        const fallbackRef = !sourceRecord && hasTriggerBusinessId && row.record_ref && !isUuidLike(row.record_ref) ? row.record_ref : '';
        const documentRef = derivedDocumentId || fallbackRef;
        const title = getRecordTitleFromRow(sourceRecord, getEntryTitle(row));
        // The source record's current archive state is authoritative. The
        // database audit trigger may write a later generic UPDATE row after
        // logArchiveActivity(), which otherwise makes the dashboard relabel
        // an archived document as Updated. Keep the archive state visible even
        // when that generic UPDATE is the newest audit row.
        const effectiveMetadata = sourceRecord?.is_archived === true
          ? { ...(row.metadata ?? {}), event_type: 'ARCHIVED', action: 'ARCHIVED', is_archived: true }
          : row.metadata;

        return {
          ...row,
          metadata: effectiveMetadata,
          record_ref: documentRef || null,
          moduleLabel: humanize(row.table_name),
          title,
          creatorName: creatorByRecord.get(`${row.table_name}:${row.record_id}`)
            || (row.action === 'INSERT' ? row.actor_name?.trim() : '')
            || 'Creator name unavailable',
          creatorAvatarUrl: avatarByActorId.get(
            creatorIdByRecord.get(`${row.table_name}:${row.record_id}`)
              || (row.action === 'INSERT' ? String(row.actor_id ?? '') : '')
          ) ?? null,
          // The latest UPDATE is made by whoever edited the document, who may
          // be a different user from the creator.
          editorName: row.action === 'UPDATE'
            && !isArchivedAuditEntry({ metadata: effectiveMetadata })
            && !documentOutputAction(row)
            ? row.actor_name?.trim() || ''
            : '',
          editorAvatarUrl: row.actor_id ? avatarByActorId.get(String(row.actor_id)) ?? null : null,
        };
      });

      setLogs(entries);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (error) {
      console.error('Unable to load dashboard audit log:', error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to load the action log. Check the audit_log table and its SELECT policy.'
      );
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const syncFinancialYear = () => {
      const now = new Date();
      if (now.getFullYear() !== financialYear) {
        setFinancialYear(now.getFullYear());
        setFinancialQuarter(1);
      }
    };
    const yearCheck = window.setInterval(syncFinancialYear, 60_000);
    window.addEventListener('focus', syncFinancialYear);
    document.addEventListener('visibilitychange', syncFinancialYear);
    return () => {
      window.clearInterval(yearCheck);
      window.removeEventListener('focus', syncFinancialYear);
      document.removeEventListener('visibilitychange', syncFinancialYear);
    };
  }, [financialYear]);

  useEffect(() => {
    void loadFinancialSummary();
  }, [loadFinancialSummary]);

  useEffect(() => {
    void loadActionLogs();

    const channel = supabase
      .channel('dashboard-audit-log')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'audit_log' },
        () => void loadActionLogs(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadActionLogs]);

  const moduleOptions = useMemo(
    () => Array.from(new Set(logs.map((entry) => entry.table_name))).sort(),
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return logs.filter((entry) => {
      const matchesAction = actionFilter === 'ALL'
        || (actionFilter === 'ARCHIVED'
          ? isArchivedAuditEntry(entry)
          : actionFilter === 'OUTPUT'
            ? Boolean(documentOutputAction(entry))
            : !isArchivedAuditEntry(entry) && !documentOutputAction(entry) && entry.action === actionFilter);
      const matchesModule = moduleFilter === 'ALL' || entry.table_name === moduleFilter;
      const searchable = [
        entry.title,
        entry.table_name,
        entry.moduleLabel,
        entry.record_ref,
        entry.record_id,
        entry.actor_name,
        entry.actor_position,
        entry.creatorName,
        entry.editorName,
        actionLabel(entry),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return matchesAction && matchesModule && (!query || searchable.includes(query));
    });
  }, [logs, searchTerm, actionFilter, moduleFilter]);

  const openRecordPreview = useCallback((entry: ActionLogEntry) => {
    setPreviewEntry(entry);
  }, []);

  const scrollToActionLog = () => {
    document.getElementById('dashboard-action-log')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openLatestForm = () => {
    const latest = logs.find((entry) => entry.action !== 'DELETE');
    if (latest) void openRecordPreview(latest);
  };

  return (
    <div className="space-y-5">
      <SkeletonStyles />

      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="rounded-lg bg-sky-100 p-2 text-sky-800">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Dashboard Overview</h2>
              <p className="text-xs text-slate-500">SK Desk records, system activity, and document access</p>
            </div>
          </div>
        </div>


      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Financial Overview</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">Calculated from saved Budget Registries and the latest Cash & Bank register balances.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-medium text-slate-600" htmlFor="dashboard-financial-quarter">Quarter</label>
            <select
              id="dashboard-financial-quarter"
              value={financialQuarter}
              onChange={(event) => setFinancialQuarter(Number(event.target.value) as DashboardQuarter)}
              className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800"
            >
              <option value={1}>Q1 · January–March</option>
              <option value={2}>Q2 · April–June</option>
              <option value={3}>Q3 · July–September</option>
              <option value={4}>Q4 · October–December</option>
            </select>
            <label className="sr-only" htmlFor="dashboard-financial-year">Year</label>
            <select
              id="dashboard-financial-year"
              value={financialYear}
              onChange={(event) => { setFinancialYear(Number(event.target.value)); setFinancialQuarter(1); }}
              className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800"
            >
              {Array.from({ length: 7 }, (_, index) => new Date().getFullYear() - 5 + index).map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
            <span className="text-[10px] text-slate-400">{isFinancialLoading ? 'Updating…' : `Q${financialQuarter} ${financialYear} totals`}</span>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[
            { label: 'Total Budget', value: financialSummary.totalBudget, icon: Banknote, tone: 'bg-sky-50 text-sky-700' },
            { label: 'Commitments', value: financialSummary.commitments, icon: ReceiptText, tone: 'bg-amber-50 text-amber-700' },
            { label: 'Payments', value: financialSummary.payments, icon: ArrowDownToLine, tone: 'bg-rose-50 text-rose-700' },
            { label: 'Remaining Available Budget', value: financialSummary.availableBudget, icon: PiggyBank, tone: 'bg-emerald-50 text-emerald-700' },
            { label: 'Cash on Hand (RCRD)', value: financialSummary.cashOnHand, icon: Wallet, tone: 'bg-violet-50 text-violet-700' },
            { label: 'Cash in Bank (RCB)', value: financialSummary.cashInBank, icon: Banknote, tone: 'bg-indigo-50 text-indigo-700' },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <div key={card.label} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-slate-500">{card.label}</p>
                    {isFinancialLoading ? (
                      <ShimmerBlock className="mt-2 h-6 w-28 max-w-full rounded-md" />
                    ) : (
                      <p className="mt-1 break-words text-lg font-bold tabular-nums text-slate-900">{formatPeso(card.value)}</p>
                    )}
                  </div>
                  <span className={`rounded-lg p-2 ${card.tone}`}><Icon className="h-4 w-4" /></span>
                </div>
              </div>
            );
          })}
        </div>
        {financeMessage && <p className="mt-3 text-[11px] text-amber-700">{financeMessage}</p>}
      </section>

      <section id="dashboard-action-log" className="scroll-mt-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-sky-700" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">System Action Log</h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Recent database events across SK Desk modules
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-[10px] text-slate-400 sm:inline">{lastUpdated ? `Updated ${lastUpdated}` : 'Not yet refreshed'}</span>
            <button
              type="button"
              onClick={() => void loadActionLogs(true)}
              disabled={isRefreshing || isLoading}
              className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Could not load audit logs</p>
              <p className="mt-0.5 break-words">{errorMessage}</p>
              <p className="mt-1 text-rose-700">
                Confirm that the audit_log SQL setup has been run and the signed-in user can SELECT from public.audit_log.
              </p>
            </div>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-[minmax(220px,1fr)_180px_220px]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Search by document title, record number, creator, or module..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-800 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
            />
          </div>
          <div className="relative">
            <Filter className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <select
              value={actionFilter}
              onChange={(event) => setActionFilter(event.target.value as ActionFilter)}
              className="w-full appearance-none rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-700 outline-none focus:border-sky-500">
                <option value="" disabled hidden>Select action filter</option>
              <option value="ALL">All actions</option>
              <option value="INSERT">Created</option>
              <option value="UPDATE">Updated</option>
              <option value="OUTPUT">Printed / Downloaded</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>
          <select
            value={moduleFilter}
            onChange={(event) => setModuleFilter(event.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 outline-none focus:border-sky-500">
                <option value="" disabled hidden>Select module filter</option>
            <option value="ALL">All modules</option>
            {moduleOptions.map((module) => (
              <option key={module} value={module}>{humanize(module)}</option>
            ))}
          </select>
        </div>

        <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[700px] border-collapse text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <tr>
                <th className="px-3 py-3 text-left font-semibold">Action</th>
                <th className="px-3 py-3 text-left font-semibold">Module</th>
                <th className="px-3 py-3 text-left font-semibold">Document / Form ID</th>
                <th className="px-3 py-3 text-left font-semibold">Record</th>
                <th className="px-3 py-3 text-left font-semibold">Created By</th>
                <th className="px-3 py-3 text-right font-semibold">Date / Time</th>
                <th className="px-3 py-3 text-center font-semibold">View</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {isLoading ? (
                Array.from({ length: 6 }).map((_, index) => (
                  <tr key={`activity-skeleton-${index}`} aria-hidden="true">
                    <td className="px-3 py-3"><ShimmerBlock className="h-6 w-20 rounded-md" /></td>
                    <td className="px-3 py-3"><ShimmerBlock className="h-3 w-24" /></td>
                    <td className="px-3 py-3"><ShimmerBlock className="h-3 w-28" /></td>
                    <td className="px-3 py-3"><ShimmerBlock className="h-3 w-36 max-w-full" /></td>
                    <td className="px-3 py-3"><ShimmerBlock className="h-3 w-28" /></td>
                    <td className="px-3 py-3"><ShimmerBlock className="ml-auto h-3 w-28" /></td>
                    <td className="px-3 py-3"><ShimmerBlock className="mx-auto h-7 w-16 rounded-md" /></td>
                  </tr>
                ))
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-slate-500">
                    {logs.length === 0
                      ? 'No audit entries yet. Database inserts, updates, and deletes will appear here after the audit triggers are installed.'
                      : 'No activity matches the current search or filters.'}
                  </td>
                </tr>
              ) : (
                filteredLogs.map((entry) => (
                  <tr key={entry.id} className="align-top hover:bg-slate-50/80">
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-semibold ${
                          isArchivedAuditEntry(entry)
                            ? 'bg-amber-100 text-amber-800'
                            : entry.action === 'INSERT'
                              ? 'bg-emerald-100 text-emerald-800'
                              : entry.action === 'UPDATE'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {isArchivedAuditEntry(entry) ? (
                          <Archive className="h-3 w-3" />
                        ) : entry.action === 'INSERT' ? (
                          <FilePlus2 className="h-3 w-3" />
                        ) : entry.action === 'UPDATE' ? (
                          <Pencil className="h-3 w-3" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        {actionLabel(entry)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-700">{entry.moduleLabel}</td>
                    <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] font-semibold text-sky-900">
                      {entry.record_ref || <span className="font-sans font-normal text-slate-400">No number</span>}
                    </td>
                    <td className="max-w-[220px] px-3 py-3 font-medium text-slate-800">
                      <span className="block truncate" title={entry.title}>{entry.title}</span>
                    </td>
                    <td className="px-3 py-3 font-medium text-slate-800">
                      <span className="flex items-center gap-2">
                        <CreatorAvatar name={entry.creatorName} avatarUrl={entry.creatorAvatarUrl} />
                        <span className="min-w-0">{entry.creatorName}</span>
                      </span>
                      {entry.editorName && (
                        <span className="mt-1.5 flex max-w-[220px] items-center gap-2 text-[10px] font-normal text-slate-500">
                          <CreatorAvatar name={entry.editorName} avatarUrl={entry.editorAvatarUrl} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate" title={`Edited by ${entry.editorName}`}>Edited by {entry.editorName}</span>
                            <span className="block truncate text-slate-400">{formatTimestamp(entry.created_at)}</span>
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right text-slate-500">
                      {formatTimestamp(entry.created_at)}
                    </td>
                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => openRecordPreview(entry)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[10px] font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        <Eye className="h-3 w-3" />
                        {entry.action === 'DELETE' ? 'View Log' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
          <span>Showing one latest activity per document (up to 100 documents).</span>
          <span>{lastUpdated ? `Last refreshed ${lastUpdated}` : 'Not yet refreshed'}</span>
        </div>
      </section>


      <DocumentRecordPreviewDialog
        open={Boolean(previewEntry)}
        target={previewEntry ? {
          tableName: previewEntry.table_name,
          recordId: previewEntry.record_id,
          recordRef: previewEntry.record_ref,
          title: previewEntry.title,
          action: previewEntry.action,
          metadata: previewEntry.metadata,
          actorName: previewEntry.actor_name,
          actorPosition: previewEntry.actor_position,
          activityAt: previewEntry.created_at,
        } : null}
        onClose={() => setPreviewEntry(null)}
      />
    </div>
  );
}