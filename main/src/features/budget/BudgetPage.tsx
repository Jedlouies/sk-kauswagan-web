import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import DatabaseRecordEditDialog from '../../components/ui/DatabaseRecordEditDialog';
import {
  Archive,
  Plus,
  Trash2,
  Database,
  Save,
  Eye,
  Pencil,
  Search,
  X,
  Download,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { PageTabs } from '../../components/ui/PageTabs';
import { GeneratedNumberField } from '../../components/ui/GeneratedNumberField';
import { StandardDocumentToolbar } from '../../components/ui/StandardDocumentToolbar';
import { SignatoryNameInput, StandardFormContainer } from '../../components/ui/FormControls';
import { SkBannerHeader } from '../../components/ui/SkBannerHeader';
import { StandardDocumentPreview, paginateCanvasWithMargins } from '../../components/ui/StandardDocumentPreview';
import { printPreviewPages } from '../../lib/printPreview';
import { SaveConfirmModal } from '../../components/ui/SaveConfirmModal';
import {
  StatusDialog,
  StatusDialogState,
  INITIAL_STATUS_DIALOG,
} from '../../components/ui/StatusDialog';
import { SkSystemProvider, useOptionalSkSystem, useSkSystem } from '../../hooks/useSkSystem';
import { useEnterToSave } from '../../hooks/useEnterToSave';
import {
  supabase,
  checkSupabaseConnected,
  ensureSupabaseConnected,
} from '../../lib/supabaseConnection';
import { setDatabaseRecordArchived } from '../../lib/databaseArchive';
import { logArchiveActivity } from '../../lib/archiveActivity';
import { incrementDocumentUsage } from '../../lib/documentLifecycle';
import { DatabaseRowOutputActions } from '../../components/ui/DatabaseRowOutputActions';
import { outputSavedRecord, downloadPreviewPagesAsPdf } from '../../lib/savedRecordOutput';
import { runSingleFlight } from '../../lib/operationGuard';

type BudgetTabKey = 'program-design' | 'registries' | 'summaries';
type PaperSizeKey = 'a4' | 'letter' | 'legal';
type PaperOrientation = 'portrait' | 'landscape';
type BudgetTableName =
  | 'program_design'
  | 'budget_registries'
  | 'budget_summaries';
type RegistryVariantKey = 'mooe' | 'co' | 'spf';
type SummaryVariantKey = 'budget' | 'spf';

const BUDGET_EDIT_FIELD_GROUPS: Record<BudgetTableName, string[][]> = {
  program_design: [['title'], ['start_date', 'end_date'], ['items'], ['prepared_by'], ['prepared_date'], ['approved_by'], ['approved_date']],
  budget_registries: [['budget_monitoring_officer'], ['program_project_activity'], ['expense_columns'], ['budget_entries'], ['commitment_entries'], ['payment_entries'], ['prepared_by_name', 'prepared_date']],
  budget_summaries: [['as_of_date'], ['items'], ['prepared_by_name', 'prepared_date'], ['approved_by_name', 'approved_date']],
};

interface BudgetLine {
  id: string;
  item: string;
  quantity: string;
  amount: number;
}

interface RegistryEntryRow {
  id: string;
  section: 'budget' | 'commitments' | 'payments';
  particulars: string;
  date: string;
  reference: string;
  amount: number;
  expenseBreakdown: Record<string, number>;
}

interface SummaryProgramRow {
  id: string;
  group: 'current' | 'continuing';
  programCode: string;
  particulars: string;
  allotmentClass: 'MOOE' | 'CO';
  budget: number;
  commitments: number;
  payments: number;
}

interface ProgramDesignSignatory {
  id: string;
  name: string;
  role: string;
}

interface BudgetPayload {
  activeTab: BudgetTabKey;
  paperSize?: PaperSizeKey;
  orientation?: PaperOrientation;
  sheetNumber: string;
  preparedByName?: string;
  preparedByRole?: string;
  approvedByName?: string;
  approvedByRole?: string;
  programPreparedSignatories?: ProgramDesignSignatory[];
  programApprovedSignatories?: ProgramDesignSignatory[];
  title: string;
  dateText: string;
  lines: BudgetLine[];
  registryVariant?: RegistryVariantKey;
  programActivity?: string;
  expenseColumns?: string[];
  registryEntries?: RegistryEntryRow[];
  registryCertifiedDate?: string;
  summaryVariant?: SummaryVariantKey;
  asOfDate?: string;
  summaryFromDate?: string;
  summaryQuarter?: 1 | 2 | 3 | 4;
  summaryYear?: number;
  summaryRows?: SummaryProgramRow[];
  summaryPreparedDate?: string;
  summaryApprovedDate?: string;
  summaryApprovedByName?: string;
}

export interface BudgetDbRecord {
  id: string;
  finalId: string;
  tableName: BudgetTableName;
  docType: BudgetTabKey;
  title: string;
  dateText: string;
  updatedAt: string;
  createdAt: string;
  raw: Record<string, unknown>;
  isArchived: boolean;
  printCount: number;
  downloadCount: number;
  payload: BudgetPayload;
}

interface FloatingInputState {
  visible: boolean;
  top: number;
  left: number;
  width: number;
  height: number;
  type: 'text' | 'number';
  value: string | number;
  align: 'left' | 'right';
  onCommit: (nextVal: string) => void;
}

const FIXED_BUDGET_OFFICER = 'HON. ABIJAH MIGUEL C. PACANA';
const FIXED_SK_TREASURER = 'JAN MACKENXIE B. NAVARRO';
const FIXED_SK_CHAIRPERSON = 'HON. RANCE EMIL D. ACHACOSO';
const DEFAULT_EXPENSE_COLUMNS = [
  'Travelling Expenses',
  'Office Supplies Expenses',
  'Water Expenses',
  'Electricity Expenses',
  'Advertising Expenses',
  'Rent/Lease Expenses',
  'Membership Dues and Contribution to Organization Expenses',
  'Other MOOE',
];
const BUDGET_AUTOSAVE_PREFIX = 'sk_budget_autosave_v2';

const PAPER_DIMENSIONS: Record<
  PaperSizeKey,
  { label: string; widthMm: number; heightMm: number; cssSize: string }
> = {
  a4: { label: 'A4 (210 × 297 mm)', widthMm: 210, heightMm: 297, cssSize: 'A4' },
  letter: {
    label: 'Short / Letter (8.5 × 11 in)',
    widthMm: 215.9,
    heightMm: 279.4,
    cssSize: 'letter',
  },
  legal: {
    label: 'Long / Legal (8.5 × 14 in)',
    widthMm: 215.9,
    heightMm: 355.6,
    cssSize: 'legal',
  },
};

const TABS: {
  key: BudgetTabKey;
  label: string;
  description: string;
  tableName: BudgetTableName;
  defaultOrientation: PaperOrientation;
}[] = [
  {
    key: 'program-design',
    label: 'Program Design',
    description:
      'SK Program Design prepared by SK officials and approved by the SK Chairperson.',
    tableName: 'program_design',
    defaultOrientation: 'portrait',
  },
  {
    key: 'registries',
    label: 'Budget Registries',
    description:
      'Registry of Budget / Specific Purpose Fund, Commitments, Payments and Balances.',
    tableName: 'budget_registries',
    defaultOrientation: 'landscape',
  },
  {
    key: 'summaries',
    label: 'Budget Summaries',
    description:
      'Summary of Budget / Specific Purpose Fund, Commitments, Payments and Balances.',
    tableName: 'budget_summaries',
    defaultOrientation: 'landscape',
  },
];

function formatPeso(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `₱ ${safeValue.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatAutoDashDate(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, '').slice(0, 8);
  if (digitsOnly.length <= 4) return digitsOnly;
  if (digitsOnly.length <= 6) {
    return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4)}`;
  }
  return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4, 6)}-${digitsOnly.slice(6)}`;
}

type QuarterNumber = 1 | 2 | 3 | 4;

function getQuarterDateRange(year: number, quarter: QuarterNumber) {
  const safeYear = Number.isFinite(year) && year >= 2000 ? Math.floor(year) : new Date().getFullYear();
  const firstMonth = (quarter - 1) * 3 + 1;
  const lastMonth = firstMonth + 2;
  const lastDay = new Date(safeYear, lastMonth, 0).getDate();
  return {
    startDate: `${safeYear}-${String(firstMonth).padStart(2, '0')}-01`,
    endDate: `${safeYear}-${String(lastMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

function getQuarterLabel(quarter: QuarterNumber): string {
  return `${quarter}${quarter === 1 ? 'st' : quarter === 2 ? 'nd' : quarter === 3 ? 'rd' : 'th'} Quarter`;
}

function inferQuarterFromDate(value: string | undefined): { year: number; quarter: QuarterNumber } {
  const match = String(value || '').match(/^(\d{4})-(\d{2})/);
  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), quarter: (Math.floor(now.getMonth() / 3) + 1) as QuarterNumber };
  }
  const month = Number(match[2]);
  return { year: Number(match[1]), quarter: (Math.min(4, Math.max(1, Math.ceil(month / 3))) as QuarterNumber) };
}

function normalizeProgramSignatories(
  value: unknown,
  fallbackName: string,
  fallbackRole: string,
  prefix: string
): ProgramDesignSignatory[] {
  const source = Array.isArray(value)
    ? value
    : value && typeof value === 'object'
      ? [value]
      : [];
  const normalized = source.map((entry, index) => {
    const item = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
    return {
      id: String(item.id || `${prefix}-${index}-${crypto.randomUUID()}`),
      name: String(item.name ?? item.full_name ?? item.fullName ?? ''),
      role: String(item.role ?? item.position ?? item.designation ?? ''),
    };
  }).filter((entry) => entry.name.trim() || entry.role.trim());
  if (normalized.length) return normalized;
  return fallbackName.trim() ? [{ id: `${prefix}-default`, name: fallbackName, role: fallbackRole }] : [];
}

function generateUniqueDocNumber(existingNumbers: Iterable<string>): string {
  const used = new Set(existingNumbers);
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `${year}-${month}-`;

  let counter = 1;
  let candidate = `${prefix}${String(counter).padStart(3, '0')}`;
  while (used.has(candidate)) {
    counter += 1;
    candidate = `${prefix}${String(counter).padStart(3, '0')}`;
  }
  return candidate;
}

function sanitizeFileSegment(name: string): string {
  return (
    name
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'Budget_Document'
  );
}

function computeBreakdownSum(
  breakdown: Record<string, number> | undefined,
  cols: string[],
  fallbackAmount = 0
): number {
  if (!breakdown || typeof breakdown !== 'object') {
    return Number(fallbackAmount || 0);
  }
  if (cols.length === 0) {
    const vals = Object.values(breakdown);
    if (vals.length === 0) return Number(fallbackAmount || 0);
    return vals.reduce((sum, v) => sum + Number(v || 0), 0);
  }
  return cols.reduce((sum, colName, idx) => {
    const byIdx = breakdown[String(idx)];
    const byName = breakdown[colName];
    const val = byIdx !== undefined ? byIdx : byName !== undefined ? byName : 0;
    return sum + Number(val || 0);
  }, 0);
}

function getBreakdownCellValue(
  breakdown: Record<string, number> | undefined,
  colName: string,
  colIndex: number
): number {
  if (!breakdown || typeof breakdown !== 'object') return 0;
  if (breakdown[String(colIndex)] !== undefined) {
    return Number(breakdown[String(colIndex)] || 0);
  }
  if (breakdown[colName] !== undefined) {
    return Number(breakdown[colName] || 0);
  }
  return 0;
}

function normalizeRegistryEntriesToFixedColumns(
  entries: RegistryEntryRow[],
  sourceColumns: string[] = DEFAULT_EXPENSE_COLUMNS
): RegistryEntryRow[] {
  const aliases: Record<string, string> = {
    travel: 'Travelling Expenses',
    travelling: 'Travelling Expenses',
    'travelling expenses': 'Travelling Expenses',
    'office supplies': 'Office Supplies Expenses',
    'office supplies expenses': 'Office Supplies Expenses',
    water: 'Water Expenses',
    'water expenses': 'Water Expenses',
    electricity: 'Electricity Expenses',
    'electricity expenses': 'Electricity Expenses',
    advertising: 'Advertising Expenses',
    'advertising expenses': 'Advertising Expenses',
    'rent/lease': 'Rent/Lease Expenses',
    'rent lease': 'Rent/Lease Expenses',
    'rent/lease expenses': 'Rent/Lease Expenses',
    'membership dues': 'Membership Dues and Contribution to Organization Expenses',
    'membership dues and contribution to organization expenses': 'Membership Dues and Contribution to Organization Expenses',
    other: 'Other MOOE',
    'other mooe': 'Other MOOE',
  };
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9/ ]/g, '').replace(/\s+/g, ' ').trim();
  const fixedIndexes = new Map(DEFAULT_EXPENSE_COLUMNS.map((name, index) => [name, index]));

  return entries.map((entry) => {
    const old = entry.expenseBreakdown || {};
    const next: Record<string, number> = {};

    sourceColumns.forEach((oldName, oldIndex) => {
      const target = DEFAULT_EXPENSE_COLUMNS.includes(oldName)
        ? oldName
        : aliases[normalize(oldName)] ||
          DEFAULT_EXPENSE_COLUMNS.find((name) => normalize(name) === normalize(oldName));
      if (!target) return;
      const value = old[oldName] !== undefined
        ? Number(old[oldName] || 0)
        : Number(old[String(oldIndex)] || 0);
      const targetIndex = fixedIndexes.get(target);
      if (targetIndex !== undefined) {
        next[String(targetIndex)] = value;
        next[target] = value;
      }
    });

    DEFAULT_EXPENSE_COLUMNS.forEach((name, index) => {
      if (old[name] !== undefined) {
        const value = Number(old[name] || 0);
        next[String(index)] = value;
        next[name] = value;
      }
    });

    return {
      ...entry,
      expenseBreakdown: next,
      amount: computeBreakdownSum(next, DEFAULT_EXPENSE_COLUMNS, entry.amount),
    };
  });
}

function createEmptyRegistryEntry(
  section: RegistryEntryRow['section'] = 'budget',
  date = ''
): RegistryEntryRow {
  return {
    id: `reg-${crypto.randomUUID()}`,
    section,
    particulars: '',
    date,
    reference: '',
    amount: 0,
    expenseBreakdown: {},
  };
}

function createEmptySummaryRow(
  group: SummaryProgramRow['group'] = 'current'
): SummaryProgramRow {
  return {
    id: `sum-${crypto.randomUUID()}`,
    group,
    programCode: '',
    particulars: '',
    allotmentClass: 'MOOE',
    budget: 0,
    commitments: 0,
    payments: 0,
  };
}

function parseEntryArray(
  val: unknown,
  section: RegistryEntryRow['section'],
  cols: string[]
): RegistryEntryRow[] {
  if (!Array.isArray(val)) return [];
  return val.map((item, idx) => {
    const obj =
      typeof item === 'object' && item !== null
        ? (item as Record<string, unknown>)
        : {};
    const breakdown =
      typeof obj.expenseBreakdown === 'object' && obj.expenseBreakdown !== null
        ? (obj.expenseBreakdown as Record<string, number>)
        : {};
    const computedAmount = computeBreakdownSum(
      breakdown,
      cols,
      Number(obj.amount ?? 0)
    );
    return {
      id: String(obj.id ?? `reg-${section}-${idx}`),
      section,
      particulars: String(obj.particulars ?? ''),
      date: String(obj.date ?? ''),
      reference: String(obj.reference ?? ''),
      amount: computedAmount,
      expenseBreakdown: breakdown,
    };
  });
}

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

interface BudgetDashboardPreviewProps {
  dashboardPreviewRecordId?: string;
  dashboardPreviewTableName?: BudgetTableName;
}

export function BudgetPage(props: BudgetDashboardPreviewProps = {}) {
  const existingSystem = useOptionalSkSystem();

  if (existingSystem) {
    return <BudgetPageContent {...props} />;
  }

  // Notification/activity previews can mount this page outside the main app
  // provider. Supply a lightweight local context rather than crashing.
  return (
    <SkSystemProvider enableRealtime={false}>
      <BudgetPageContent {...props} />
    </SkSystemProvider>
  );
}

function BudgetPageContent({
  dashboardPreviewRecordId,
  dashboardPreviewTableName,
}: BudgetDashboardPreviewProps = {}) {
  const { committee } = useSkSystem();

  // Multi-user session isolation key for drafts
  const [currentUserId, setCurrentUserId] = useState<string>('anonymous');
  const [isUserResolved, setIsUserResolved] = useState<boolean>(false);
  const restoredForUserRef = useRef<string | null>(null);

  const [activeTab, setActiveTab] = useState<BudgetTabKey>('program-design');
  const [paperSize, setPaperSize] = useState<PaperSizeKey>('a4');
  const [orientation, setOrientation] = useState<PaperOrientation>('portrait');

  const [isSupabaseConnected, setIsSupabaseConnected] = useState<boolean>(false);
  const [isConnectingSupabase, setIsConnectingSupabase] = useState<boolean>(true);

  const [isDatabaseDialogOpen, setIsDatabaseDialogOpen] =
    useState<boolean>(false);
  const [databaseSearch, setDatabaseSearch] = useState('');
  const [viewingRecord, setViewingRecord] = useState<BudgetDbRecord | null>(
    null
  );
  const [isSavingRecordEdit, setIsSavingRecordEdit] = useState(false);
  const [editingRecord, setEditingRecord] = useState<BudgetDbRecord | null>(
    null
  );
  const [deletingRecord, setDeletingRecord] = useState<BudgetDbRecord | null>(
    null
  );
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const [statusDialog, setStatusDialog] = useState<StatusDialogState>(
    INITIAL_STATUS_DIALOG
  );

  const showStatus = useCallback(
    (
      type: StatusDialogState['type'],
      title: string,
      message: string,
      detail?: string
    ) => {
      setStatusDialog({
        open: true,
        type,
        title,
        message,
        detail,
      });
    },
    []
  );

  const showNoInternetDialog = useCallback(() => {
    setStatusDialog({
      open: true,
      type: 'warning',
      title: 'No Internet Connection',
      message: 'You are currently offline. Reconnect to the internet before archiving this record.',
      hideButtons: true,
      isOffline: true,
    });
  }, []);

  const closeStatusDialog = () => {
    setStatusDialog((prev) => ({ ...prev, open: false, hideButtons: false }));
  };

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(100);
  const [previewPageImages, setPreviewPageImages] = useState<string[]>([]);
  const [previewPageIndex, setPreviewPageIndex] = useState(0);
  const [previewManualRefreshKey, setPreviewManualRefreshKey] = useState(0);
  const budgetPreviewViewportRef = useRef<HTMLDivElement | null>(null);
  const [budgetPreviewViewportWidth, setBudgetPreviewViewportWidth] = useState(0);

  useEffect(() => {
    const node = budgetPreviewViewportRef.current;
    if (!node) return;
    const measure = () => setBudgetPreviewViewportWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const handlePreviewPagesChange = useCallback((pages: string[]) => {
    // Ignore transient empty callbacks during a refresh so print-ready pages are retained.
    if (pages.length > 0) {
      setPreviewPageImages(pages);
      setPreviewPageIndex(0);
    }
  }, []);

  const [recordUuid, setRecordUuid] = useState<string>(() =>
    crypto.randomUUID()
  );
  // Tracks the loaded record's last known updated_at timestamp for optimistic concurrency
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState<string | null>(null);
  const [sheetNumber, setSheetNumber] = useState<string>(() =>
    generateUniqueDocNumber([])
  );
  const [usedDocNumbers, setUsedDocNumbers] = useState<string[]>([]);
  const [dbRecords, setDbRecords] = useState<BudgetDbRecord[]>([]);
  const [hasLoadedDashboardRecords, setHasLoadedDashboardRecords] = useState(false);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState<boolean>(false);

  // Program Design state
  const [title, setTitle] = useState('');
  const [dateText, setDateText] = useState('');
  const [preparedByName, setPreparedByName] = useState(committee.requestedBy || FIXED_SK_TREASURER);
  const [approvedByName, setApprovedByName] = useState(committee.approvedBy || FIXED_SK_CHAIRPERSON);
  const [programPreparedSignatories, setProgramPreparedSignatories] = useState<ProgramDesignSignatory[]>(() => [{ id: `prepared-${crypto.randomUUID()}`, name: committee.requestedBy || FIXED_SK_TREASURER, role: committee.requestedRole || 'SK Treasurer' }]);
  const [programApprovedSignatories, setProgramApprovedSignatories] = useState<ProgramDesignSignatory[]>(() => [{ id: `approved-${crypto.randomUUID()}`, name: committee.approvedBy || FIXED_SK_CHAIRPERSON, role: committee.approvedRole || 'SK Chairperson' }]);
  const [lines, setLines] = useState<BudgetLine[]>([
    { id: 'pd-1', item: '', quantity: '', amount: 0 },
  ]);

  // Registry state
  const [registryVariant, setRegistryVariant] =
    useState<RegistryVariantKey>('mooe');
  const [programActivity, setProgramActivity] = useState('');
  const [expenseColumns, setExpenseColumns] = useState<string[]>(() => [
    ...DEFAULT_EXPENSE_COLUMNS,
  ]);
  const [registryEntries, setRegistryEntries] = useState<RegistryEntryRow[]>(
    () => [createEmptyRegistryEntry('budget', '')]
  );
  // Each registry entry expands/collapses independently. The first entry is
  // expanded by default until the user changes an accordion state.
  const [expandedRegistryEntryIds, setExpandedRegistryEntryIds] = useState<Set<string> | null>(null);
  const toggleRegistryEntryExpanded = (entryId: string) => {
    setExpandedRegistryEntryIds((current) => {
      const next = new Set(current ?? (registryEntries[0] ? [registryEntries[0].id] : []));
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  };
  const [registryCertifiedDate, setRegistryCertifiedDate] = useState('');

  // Summary state
  const [summaryVariant, setSummaryVariant] =
    useState<SummaryVariantKey>('budget');
  const [selectedSpecificRegistryId, setSelectedSpecificRegistryId] =
    useState<string>('');
  const currentDateForSummary = new Date();
  const [summaryYear, setSummaryYear] = useState<number>(currentDateForSummary.getFullYear());
  const [summaryQuarter, setSummaryQuarter] = useState<QuarterNumber>((Math.floor(currentDateForSummary.getMonth() / 3) + 1) as QuarterNumber);
  const summaryQuarterDates = getQuarterDateRange(summaryYear, summaryQuarter);
  const summaryFromDate = summaryQuarterDates.startDate;
  const asOfDate = summaryQuarterDates.endDate;
  const [summaryRows, setSummaryRows] = useState<SummaryProgramRow[]>([]);
  const [summaryPreparedDate, setSummaryPreparedDate] = useState('');
  const [summaryApprovedDate, setSummaryApprovedDate] = useState('');
  const [summaryApprovedByName, setSummaryApprovedByName] = useState(committee.approvedBy || FIXED_SK_CHAIRPERSON);

  const preparedRole = committee.requestedRole || 'SK Kagawad';
  const budgetOfficerName = committee.budgetOfficer || FIXED_BUDGET_OFFICER;
  const approvedRole = committee.approvedRole || 'SK Chairperson';
  const floatingRef = useRef<HTMLInputElement | null>(null);
  const [floatingInput, setFloatingInput] = useState<FloatingInputState>({
    visible: false,
    top: 0,
    left: 0,
    width: 180,
    height: 32,
    type: 'text',
    value: '',
    align: 'left',
    onCommit: () => {},
  });

  // Resolve authenticated user ID so each user's local draft is strictly isolated
  useEffect(() => {
    let active = true;

    const resolveUser = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!active) return;
        setCurrentUserId(session?.user?.id || 'anonymous');
      } catch {
        if (active) setCurrentUserId('anonymous');
      } finally {
        if (active) setIsUserResolved(true);
      }
    };

    void resolveUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setCurrentUserId(session?.user?.id || 'anonymous');
      setIsUserResolved(true);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const getUserAutosaveKey = useCallback(
    () => `${BUDGET_AUTOSAVE_PREFIX}_${currentUserId}`,
    [currentUserId]
  );

  const buildCurrentDraftSnapshot = useCallback(
    (): BudgetPayload => ({
      activeTab,
      paperSize,
      orientation,
      sheetNumber,
      preparedByName,
      preparedByRole: programPreparedSignatories[0]?.role || preparedRole,
      approvedByName,
      approvedByRole: programApprovedSignatories[0]?.role || approvedRole,
      programPreparedSignatories,
      programApprovedSignatories,
      title,
      dateText,
      lines,
      registryVariant,
      programActivity,
      expenseColumns,
      registryEntries,
      registryCertifiedDate,
      summaryVariant,
      summaryQuarter,
      summaryYear,
      asOfDate,
      summaryRows,
      summaryPreparedDate,
      summaryApprovedDate,
      summaryApprovedByName,
    }),
    [
      activeTab,
      paperSize,
      orientation,
      sheetNumber,
      preparedByName,
      preparedRole,
      approvedByName,
      approvedRole,
      programPreparedSignatories,
      programApprovedSignatories,
      title,
      dateText,
      lines,
      registryVariant,
      programActivity,
      expenseColumns,
      registryEntries,
      registryCertifiedDate,
      summaryVariant,
      summaryQuarter,
      summaryYear,
      asOfDate,
      summaryRows,
      summaryPreparedDate,
      summaryApprovedDate,
      summaryApprovedByName,
    ]
  );

  // The active preview updates from its own DOM observer. Do not change its
  // refreshKey on every form edit: that forces a full page recapture and shows
  // the loading overlay even for a single character change.

  // Restore user-specific draft when user identity resolves or changes
  useEffect(() => {
    if (!isUserResolved) return;
    if (restoredForUserRef.current === currentUserId) return;
    restoredForUserRef.current = currentUserId;

    try {
      const raw = window.localStorage.getItem(getUserAutosaveKey());
      if (!raw) {
        // Reset to clean slate if switching to a user with no saved draft
        setRecordUuid(crypto.randomUUID());
        setLoadedUpdatedAt(null);
        setTitle('');
        setDateText('');
        setLines([{ id: `pd-${crypto.randomUUID()}`, item: '', quantity: '', amount: 0 }]);
        setProgramActivity('');
        setExpenseColumns([...DEFAULT_EXPENSE_COLUMNS]);
        setRegistryEntries([createEmptyRegistryEntry('budget', '')]);
        setRegistryCertifiedDate('');
        const now = new Date();
        setSummaryYear(now.getFullYear());
        setSummaryQuarter((Math.floor(now.getMonth() / 3) + 1) as QuarterNumber);
        setProgramPreparedSignatories([{ id: `prepared-${crypto.randomUUID()}`, name: committee.requestedBy || FIXED_SK_TREASURER, role: committee.requestedRole || 'SK Treasurer' }]);
        setProgramApprovedSignatories([{ id: `approved-${crypto.randomUUID()}`, name: committee.approvedBy || FIXED_SK_CHAIRPERSON, role: committee.approvedRole || 'SK Chairperson' }]);
        setPreparedByName(committee.requestedBy || FIXED_SK_TREASURER);
        setApprovedByName(committee.approvedBy || FIXED_SK_CHAIRPERSON);
        setSummaryRows([]);
        setSummaryPreparedDate('');
        setSummaryApprovedDate('');
        setSummaryApprovedByName(committee.approvedBy || FIXED_SK_CHAIRPERSON);
        return;
      }

      const parsed = JSON.parse(raw) as {
        id?: string;
        loadedUpdatedAt?: string | null;
        payload?: Partial<BudgetPayload>;
      };

      if (parsed.id) setRecordUuid(parsed.id);
      setLoadedUpdatedAt(parsed.loadedUpdatedAt ?? null);

      const p = parsed.payload;
      if (!p) return;

      if (p.activeTab) setActiveTab(p.activeTab);
      if (p.paperSize) setPaperSize(p.paperSize);
      if (p.orientation) setOrientation(p.orientation);
      if (p.sheetNumber) setSheetNumber(p.sheetNumber);
      if (p.preparedByName !== undefined) setPreparedByName(p.preparedByName);
      if (p.approvedByName !== undefined) setApprovedByName(p.approvedByName);
      if (Array.isArray(p.programPreparedSignatories)) setProgramPreparedSignatories(p.programPreparedSignatories);
      if (Array.isArray(p.programApprovedSignatories)) setProgramApprovedSignatories(p.programApprovedSignatories);
      if (p.title !== undefined) setTitle(p.title);
      if (p.dateText !== undefined) setDateText(p.dateText);
      if (Array.isArray(p.lines) && p.lines.length > 0) setLines(p.lines);
      if (p.registryVariant) setRegistryVariant(p.registryVariant);
      if (p.programActivity !== undefined) setProgramActivity(p.programActivity);
      setExpenseColumns([...DEFAULT_EXPENSE_COLUMNS]);
      if (Array.isArray(p.registryEntries) && p.registryEntries.length > 0) {
        const previousColumns = Array.isArray(p.expenseColumns) ? p.expenseColumns : DEFAULT_EXPENSE_COLUMNS;
        setRegistryEntries(normalizeRegistryEntriesToFixedColumns(p.registryEntries, previousColumns));
      }
      if (p.registryCertifiedDate !== undefined) {
        setRegistryCertifiedDate(p.registryCertifiedDate);
      }
      if (p.summaryVariant) setSummaryVariant(p.summaryVariant);
      if (p.summaryYear !== undefined) setSummaryYear(Number(p.summaryYear));
      if (p.summaryQuarter !== undefined) setSummaryQuarter(p.summaryQuarter);
      else if (p.asOfDate) { const inferred = inferQuarterFromDate(p.asOfDate); setSummaryYear(inferred.year); setSummaryQuarter(inferred.quarter); }
      if (Array.isArray(p.summaryRows)) setSummaryRows(p.summaryRows);
      if (p.summaryPreparedDate !== undefined) {
        setSummaryPreparedDate(p.summaryPreparedDate);
      }
      if (p.summaryApprovedDate !== undefined) {
        setSummaryApprovedDate(p.summaryApprovedDate);
      }
      if (p.summaryApprovedByName !== undefined) setSummaryApprovedByName(p.summaryApprovedByName);
    } catch {
      // Ignore storage errors
    }
  }, [currentUserId, getUserAutosaveKey, isUserResolved, committee]);

  // Persist current user's draft isolated by user ID
  useEffect(() => {
    if (dashboardPreviewRecordId || !isUserResolved || restoredForUserRef.current !== currentUserId) return;
    try {
      window.localStorage.setItem(
        getUserAutosaveKey(),
        JSON.stringify({
          id: recordUuid,
          loadedUpdatedAt,
          savedAt: new Date().toISOString(),
          payload: buildCurrentDraftSnapshot(),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    buildCurrentDraftSnapshot,
    currentUserId,
    getUserAutosaveKey,
    isUserResolved,
    loadedUpdatedAt,
    recordUuid,
    dashboardPreviewRecordId,
  ]);

  const handleTabChange = (nextTab: BudgetTabKey) => {
    setActiveTab(nextTab);
    const meta = TABS.find((t) => t.key === nextTab);
    if (meta) {
      setOrientation(meta.defaultOrientation);
    }
  };

  const hydrateNumbersFromDbRows = useCallback((rows: BudgetDbRecord[]) => {
    const nos = rows
      .map((r) => r.finalId || r.payload?.sheetNumber)
      .filter((v): v is string => Boolean(v));
    setUsedDocNumbers((prev) => Array.from(new Set([...prev, ...nos])));
    setSheetNumber((curr) =>
      nos.includes(curr) ? generateUniqueDocNumber(nos) : curr
    );
  }, []);

  const loadBudgetRecordsFromSupabase = useCallback(async () => {
    setIsConnectingSupabase(false);
    setIsSupabaseConnected(true);

    const collected: BudgetDbRecord[] = [];

    const tabResults = await Promise.all(
      TABS
        .filter((tab) => !dashboardPreviewTableName || tab.tableName === dashboardPreviewTableName)
        .map(async (tab) => {
          const recordQuery = supabase.from(tab.tableName as never).select('*').order('created_at', { ascending: false });
          const result = dashboardPreviewRecordId
            ? await recordQuery.eq('id', dashboardPreviewRecordId).limit(1)
            : await recordQuery.limit(200);
          if (result.error) throw new Error(result.error.message);
          return { tab, rows: (result.data ?? []) as Record<string, unknown>[] };
        })
    );

    for (const { tab, rows } of tabResults) {
      for (const row of rows) {
        const id = String(row.id ?? crypto.randomUUID());
        const savedPayload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
          ? row.payload as Partial<BudgetPayload>
          : {};
        const stableFallbackId = `${tab.key === 'program-design' ? 'PD' : tab.key === 'summaries' ? 'SUM' : 'REG'}-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
        // program_design and budget_summaries in the current Supabase schema do
        // not have a sheet_number column. Their reference is retained in payload
        // where available; program design uses a stable ID-based display reference.
        const sheetId = String(row.sheet_number ?? savedPayload.sheetNumber ?? stableFallbackId);

        const rowTitle = String(
          row.title ?? row.program_project_activity ??
          (tab.key === 'summaries' ? String(row.summary_type || 'Budget Summary').replace(/_/g, ' ') : `Untitled ${tab.label}`)
        );

        const rowDate = String(
          row.start_date ?? row.prepared_date ?? row.as_of_date ?? ''
        );

        const rowLines = Array.isArray(row.items)
          ? (row.items as BudgetLine[])
          : [];

        const cols: string[] = Array.isArray(row.expense_columns)
          ? (row.expense_columns as string[])
          : [...DEFAULT_EXPENSE_COLUMNS];

        let hydratedEntries: RegistryEntryRow[] = [
          ...parseEntryArray(row.budget_entries, 'budget', cols),
          ...parseEntryArray(row.commitment_entries, 'commitments', cols),
          ...parseEntryArray(row.payment_entries, 'payments', cols),
        ];

        const dbTotalBudget = Number(row.total_budget ?? 0);
        if (hydratedEntries.length === 0 && dbTotalBudget > 0) {
          hydratedEntries = [
            {
              id: `reg-db-${id}`,
              section: 'budget',
              particulars: String(row.program_project_activity ?? 'Budget'),
              date: String(row.prepared_date ?? ''),
              reference: '',
              amount: dbTotalBudget,
              expenseBreakdown: {},
            },
          ];
        }

        const allotmentUpper = String(row.allotment_class || '').toUpperCase();
        const resolvedRegistryVariant: RegistryVariantKey =
          allotmentUpper === 'CO'
            ? 'co'
            : allotmentUpper === 'SPF'
            ? 'spf'
            : 'mooe';

        const resolvedSummaryVariant: SummaryVariantKey = String(
          row.summary_type || ''
        )
          .toUpperCase()
          .includes('SPF')
          ? 'spf'
          : 'budget';

        const rowItems = Array.isArray(row.items)
          ? row.items
          : Array.isArray(savedPayload.summaryRows)
            ? savedPayload.summaryRows
            : row.items && typeof row.items === 'object' && Array.isArray((row.items as Record<string, unknown>).rows)
              ? (row.items as { rows: unknown[] }).rows
              : [];
        const resolvedSummaryRows: SummaryProgramRow[] =
          tab.key === 'summaries' ? rowItems as SummaryProgramRow[] : [];
        const preparedBySignatories = normalizeProgramSignatories(
          row.prepared_by,
          committee.requestedBy || FIXED_SK_TREASURER,
          committee.requestedRole || 'SK Treasurer',
          `prepared-${id}`
        );
        const approvedBySignatories = normalizeProgramSignatories(
          row.approved_by,
          committee.approvedBy || FIXED_SK_CHAIRPERSON,
          committee.approvedRole || 'SK Chairperson',
          `approved-${id}`
        );
        const inferredSummaryPeriod = inferQuarterFromDate(String(row.as_of_date ?? savedPayload.asOfDate ?? rowDate));
        const loadedSummaryQuarter = savedPayload.summaryQuarter || inferredSummaryPeriod.quarter;
        const loadedSummaryYear = Number(savedPayload.summaryYear || inferredSummaryPeriod.year);
        const loadedSummaryRange = getQuarterDateRange(loadedSummaryYear, loadedSummaryQuarter);

        const payload: BudgetPayload = {
          ...savedPayload,
          activeTab: tab.key,
          paperSize: savedPayload.paperSize || 'a4',
          orientation: savedPayload.orientation || tab.defaultOrientation,
          sheetNumber: sheetId,
          preparedByName: String(preparedBySignatories[0]?.name ?? row.prepared_by_name ?? savedPayload.preparedByName ?? committee.requestedBy ?? FIXED_SK_TREASURER),
          preparedByRole: String(preparedBySignatories[0]?.role ?? savedPayload.preparedByRole ?? committee.requestedRole ?? 'SK Kagawad'),
          approvedByName: String(approvedBySignatories[0]?.name ?? row.approved_by_name ?? savedPayload.approvedByName ?? committee.approvedBy ?? FIXED_SK_CHAIRPERSON),
          approvedByRole: String(approvedBySignatories[0]?.role ?? savedPayload.approvedByRole ?? committee.approvedRole ?? 'SK Chairperson'),
          programPreparedSignatories: preparedBySignatories,
          programApprovedSignatories: approvedBySignatories,
          title: rowTitle,
          dateText: rowDate,
          lines: rowLines,
          registryVariant: resolvedRegistryVariant,
          programActivity: String(row.program_project_activity ?? ''),
          expenseColumns: cols,
          registryEntries: hydratedEntries,
          registryCertifiedDate: String(row.prepared_date ?? rowDate),
          summaryVariant: resolvedSummaryVariant,
          summaryFromDate: loadedSummaryRange.startDate,
          summaryQuarter: loadedSummaryQuarter,
          summaryYear: loadedSummaryYear,
          asOfDate: loadedSummaryRange.endDate,
          summaryRows: resolvedSummaryRows,
          summaryPreparedDate: String(row.prepared_date ?? rowDate),
          summaryApprovedDate: String(row.approved_date ?? rowDate),
          summaryApprovedByName: String(row.approved_by_name ?? savedPayload.summaryApprovedByName ?? committee.approvedBy ?? FIXED_SK_CHAIRPERSON),
        };

        collected.push({
          id,
          finalId: sheetId,
          tableName: tab.tableName,
          docType: tab.key,
          title: rowTitle,
          dateText: rowDate,
          updatedAt: String(
            row.updated_at ?? row.created_at ?? new Date().toISOString()
          ),
            createdAt: String(row.created_at ?? ''),
            raw: row,
          payload,
        isArchived: Boolean(row.is_archived),
          printCount: Number(row.print_count ?? 0),
          downloadCount: Number(row.download_count ?? 0),
        });
      }
    }

    setDbRecords(collected);
    setHasLoadedDashboardRecords(true);
    hydrateNumbersFromDbRows(collected);
    return collected;
  }, [hydrateNumbersFromDbRows, committee, dashboardPreviewRecordId, dashboardPreviewTableName]);

  // Initial load + Realtime multi-user synchronization
  useEffect(() => {
    let active = true;

    const initConnectionAndLoad = async () => {
      const connected = await checkSupabaseConnected();
      if (!active) return;

      if (!connected) {
        setIsSupabaseConnected(false);
        setIsConnectingSupabase(true);
        await ensureSupabaseConnected((connecting) => {
          if (active) setIsConnectingSupabase(connecting);
        });
        if (!active) return;
      }

      setIsSupabaseConnected(true);
      setIsConnectingSupabase(false);
      await loadBudgetRecordsFromSupabase();
    };

    if (dashboardPreviewRecordId) {
      void loadBudgetRecordsFromSupabase().catch((error) => {
        if (active) {
          setHasLoadedDashboardRecords(true);
          console.error('Could not load the requested Budget preview:', error);
        }
      });
      return () => {
        active = false;
      };
    }

    void initConnectionAndLoad();

    const channel = supabase
      .channel('budget-realtime-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'program_design' },
        () => {
          if (active) void loadBudgetRecordsFromSupabase();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'budget_registries' },
        () => {
          if (active) void loadBudgetRecordsFromSupabase();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'budget_summaries' },
        () => {
          if (active) void loadBudgetRecordsFromSupabase();
        }
      )
      .subscribe();

    const intervalId = window.setInterval(async () => {
      const connected = await checkSupabaseConnected();
      if (!active) return;
      setIsSupabaseConnected(connected);
      setIsConnectingSupabase(!connected);
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      void supabase.removeChannel(channel);
    };
  }, [loadBudgetRecordsFromSupabase]);

  // Keep this derived list referentially stable so the summary-generation effect
  // does not loop by receiving a fresh array on every render.
  const registryRecords = useMemo(
    () => dbRecords.filter((r) => !r.isArchived && r.docType === 'registries'),
    [dbRecords]
  );
  const hasValidSummaryDateRange = Boolean(
    summaryFromDate && asOfDate && summaryFromDate <= asOfDate
  );
  const isRegistryEntryInSummaryRange = (entry: RegistryEntryRow) => {
    if (!hasValidSummaryDateRange) return false;
    const entryDate = String(entry.date || '').slice(0, 10);
    return Boolean(entryDate && entryDate >= summaryFromDate && entryDate <= asOfDate);
  };

  const computeAutoBudgetSummaryRows = useCallback((): SummaryProgramRow[] => {
    if (!hasValidSummaryDateRange) return [];
    const otherRegistryRecords = registryRecords.filter(
      (rec) => rec.id !== recordUuid
    );

    const sources: {
      variant: RegistryVariantKey;
      activity: string;
      entries: RegistryEntryRow[];
      cols: string[];
    }[] = otherRegistryRecords.map((rec) => {
      const cols = DEFAULT_EXPENSE_COLUMNS;
      const entries = normalizeRegistryEntriesToFixedColumns(
        Array.isArray(rec.payload.registryEntries) ? rec.payload.registryEntries : [],
        Array.isArray(rec.payload.expenseColumns) ? rec.payload.expenseColumns : cols
      ).filter(isRegistryEntryInSummaryRange);
      return {
        variant: rec.payload.registryVariant || 'mooe',
        activity:
          rec.payload.programActivity?.trim() ||
          rec.title.trim() ||
          'Program / Project / Activity',
        entries,
        cols,
      };
    }).filter((source) => source.entries.length > 0);

    const normalizedCurrentEntries = normalizeRegistryEntriesToFixedColumns(
      registryEntries,
      DEFAULT_EXPENSE_COLUMNS
    ).filter(isRegistryEntryInSummaryRange);

    const hasCurrentEntries = normalizedCurrentEntries.some(
      (e) =>
        e.particulars.trim() ||
        e.reference.trim() ||
        Number(e.amount || 0) !== 0
    );

    if (hasCurrentEntries) {
      sources.push({
        variant: registryVariant,
        activity: programActivity.trim() || 'Program / Project / Activity',
        entries: normalizedCurrentEntries,
        cols: DEFAULT_EXPENSE_COLUMNS,
      });
    }

    const grouped = new Map<string, SummaryProgramRow>();

    for (const src of sources) {
      const allotmentClass: 'MOOE' | 'CO' =
        src.variant === 'co' || src.variant === 'spf' ? 'CO' : 'MOOE';
      const group: SummaryProgramRow['group'] = 'current';
      const key = `${group}::${allotmentClass}::${src.activity}`;

      const budgetAmt = src.entries
        .filter((e) => e.section === 'budget')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const commitmentsAmt = src.entries
        .filter((e) => e.section === 'commitments')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const paymentsAmt = src.entries
        .filter((e) => e.section === 'payments')
        .reduce((s, e) => s + Number(e.amount || 0), 0);

      const existing = grouped.get(key);
      if (existing) {
        existing.budget += budgetAmt;
        existing.commitments += commitmentsAmt;
        existing.payments += paymentsAmt;
      } else {
        grouped.set(key, {
          id: `auto-sum-${allotmentClass}-${encodeURIComponent(src.activity)}`,
          group,
          programCode: '',
          particulars: src.activity,
          allotmentClass,
          budget: budgetAmt,
          commitments: commitmentsAmt,
          payments: paymentsAmt,
        });
      }
    }

    return Array.from(grouped.values());
  }, [
    registryRecords,
    recordUuid,
    registryEntries,
    expenseColumns,
    registryVariant,
    programActivity,
    summaryFromDate,
    asOfDate,
  ]);

  useEffect(() => {
    if (activeTab === 'summaries' && summaryVariant === 'budget') {
      setSummaryRows(computeAutoBudgetSummaryRows());
    }
  }, [activeTab, summaryVariant, computeAutoBudgetSummaryRows]);

  const handlePickSpecificRegistry = (recId: string) => {
    setSelectedSpecificRegistryId(recId);
    if (!recId) return;
    if (!hasValidSummaryDateRange) {
      showStatus('warning', 'No Entries in Quarter', `The selected registry has no dated entries in ${getQuarterLabel(summaryQuarter)} ${summaryYear}.`);
      setSelectedSpecificRegistryId('');
      return;
    }

    if (recId === '__current__') {
      const normalized = registryEntries.map((e) => ({
        ...e,
        amount: computeBreakdownSum(e.expenseBreakdown, expenseColumns, e.amount),
      })).filter(isRegistryEntryInSummaryRange);
      const budgetAmt = normalized
        .filter((e) => e.section === 'budget')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const commitmentsAmt = normalized
        .filter((e) => e.section === 'commitments')
        .reduce((s, e) => s + Number(e.amount || 0), 0);
      const paymentsAmt = normalized
        .filter((e) => e.section === 'payments')
        .reduce((s, e) => s + Number(e.amount || 0), 0);

      if (normalized.length === 0) {
        showStatus('info', 'No Entries in Range', 'The selected registry has no dated entries within this summary period.');
        return;
      }
      const pickedRow: SummaryProgramRow = {
        id: `spf-sum-${crypto.randomUUID()}`,
        group: 'current',
        programCode: '',
        particulars: programActivity.trim() || 'Current Registry',
        allotmentClass: registryVariant === 'mooe' ? 'MOOE' : 'CO',
        budget: budgetAmt,
        commitments: commitmentsAmt,
        payments: paymentsAmt,
      };
      setSummaryRows((prev) => [...prev, pickedRow]);
      return;
    }

    const found = registryRecords.find((r) => r.id === recId);
    if (!found) return;

    const cols = DEFAULT_EXPENSE_COLUMNS;
    const entries = normalizeRegistryEntriesToFixedColumns(
      Array.isArray(found.payload.registryEntries) ? found.payload.registryEntries : [],
      Array.isArray(found.payload.expenseColumns) ? found.payload.expenseColumns : cols
    ).filter(isRegistryEntryInSummaryRange);
    const budgetAmt = entries
      .filter((e) => e.section === 'budget')
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const commitmentsAmt = entries
      .filter((e) => e.section === 'commitments')
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const paymentsAmt = entries
      .filter((e) => e.section === 'payments')
      .reduce((s, e) => s + Number(e.amount || 0), 0);

    if (entries.length === 0) {
      showStatus('info', 'No Entries in Range', 'The selected registry has no dated entries within this summary period.');
      return;
    }
    const pickedRow: SummaryProgramRow = {
      id: `spf-sum-${crypto.randomUUID()}`,
      group: 'current',
      programCode: '',
      particulars:
        found.payload.programActivity?.trim() ||
        found.title.trim() ||
        found.finalId,
      allotmentClass:
        found.payload.registryVariant === 'mooe' ? 'MOOE' : 'CO',
      budget: budgetAmt,
      commitments: commitmentsAmt,
      payments: paymentsAmt,
    };

    setSummaryRows((prev) => [...prev, pickedRow]);
  };

  const parseQtyCount = (qtyStr: string) => {
    const match = qtyStr.match(/[\d,.]+/);
    return match ? Number(match[0].replace(/,/g, '')) || 1 : 1;
  };

  const grandTotal = lines.reduce(
    (sum, l) => sum + parseQtyCount(l.quantity) * (l.amount || 0),
    0
  );

  const computedRegistryEntries: RegistryEntryRow[] = registryEntries.map(
    (entry) => ({
      ...entry,
      amount: computeBreakdownSum(
        entry.expenseBreakdown,
        expenseColumns,
        entry.amount
      ),
    })
  );

  const regBudgetTotal = computedRegistryEntries
    .filter((e) => e.section === 'budget')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const regCommitmentsTotal = computedRegistryEntries
    .filter((e) => e.section === 'commitments')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const regPaymentsTotal = computedRegistryEntries
    .filter((e) => e.section === 'payments')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const regAvailableBalance = regBudgetTotal - regCommitmentsTotal;

  const currentSummaryRows = summaryRows.filter((r) => r.group === 'current');
  const continuingSummaryRows = summaryRows.filter(
    (r) => r.group === 'continuing'
  );

  const currentSubBudget = currentSummaryRows.reduce(
    (s, r) => s + Number(r.budget || 0),
    0
  );
  const currentSubCommitments = currentSummaryRows.reduce(
    (s, r) => s + Number(r.commitments || 0),
    0
  );
  const currentSubPayments = currentSummaryRows.reduce(
    (s, r) => s + Number(r.payments || 0),
    0
  );

  const continuingSubBudget = continuingSummaryRows.reduce(
    (s, r) => s + Number(r.budget || 0),
    0
  );
  const continuingSubCommitments = continuingSummaryRows.reduce(
    (s, r) => s + Number(r.commitments || 0),
    0
  );
  const continuingSubPayments = continuingSummaryRows.reduce(
    (s, r) => s + Number(r.payments || 0),
    0
  );

  const sumGrandBudget = currentSubBudget + continuingSubBudget;
  const sumGrandCommitments = currentSubCommitments + continuingSubCommitments;
  const sumGrandPayments = currentSubPayments + continuingSubPayments;

  const currentTabMeta = TABS.find((t) => t.key === activeTab) ?? TABS[0];
  const activeSavedRecord = dbRecords.find((record) => record.id === recordUuid && record.tableName === currentTabMeta.tableName);

  const getCurrentRecordTitle = (): string => {
    if (activeTab === 'program-design')
      return title.trim() || 'Program Design';
    if (activeTab === 'registries')
      return programActivity.trim() || `Registry ${sheetNumber}`;
    return `Summary (${getQuarterLabel(summaryQuarter)} ${summaryYear})`;
  };

  const getCurrentRecordDate = (): string => {
    if (activeTab === 'program-design') return dateText;
    if (activeTab === 'registries') return registryCertifiedDate || dateText;
    return asOfDate || dateText;
  };

  const requestSaveConfirmation = async () => {
    if (activeTab === 'summaries' && summaryRows.length === 0) {
      showStatus('warning', 'No Summary Data', `There are no registry entries for ${getQuarterLabel(summaryQuarter)} ${summaryYear} to include in this summary.`);
      return;
    }
    await ensureSupabaseConnected(setIsConnectingSupabase);
    setIsSupabaseConnected(true);
    if (!confirmSaveOpen && !isSaving) {
      setConfirmSaveOpen(true);
    }
  };

  useEnterToSave({
    enabled:
      !dashboardPreviewRecordId &&
      isSupabaseConnected &&
      !isConnectingSupabase &&
      !confirmSaveOpen &&
      !floatingInput.visible &&
      !isDatabaseDialogOpen &&
      !viewingRecord &&
      !editingRecord &&
      !deletingRecord &&
      !statusDialog.open,
    onTriggerSave: () => {
      void requestSaveConfirmation();
    },
  });

  const handleGenerateNewSheetNumber = () => {
    const dbNos = dbRecords.map((r) => r.finalId || r.payload?.sheetNumber);
    const next = generateUniqueDocNumber([
      ...usedDocNumbers,
      ...dbNos,
      sheetNumber,
    ]);
    setUsedDocNumbers((prev) => Array.from(new Set([...prev, sheetNumber, next])));
    setRecordUuid(crypto.randomUUID());
    setLoadedUpdatedAt(null);
    setSheetNumber(next);
  };

  const handleRegistryVariantChange = (nextVariant: RegistryVariantKey) => {
    setRegistryVariant(nextVariant);
    setExpenseColumns([...DEFAULT_EXPENSE_COLUMNS]);
    setRegistryEntries([createEmptyRegistryEntry('budget', dateText)]);
  };

  const paperSpec = PAPER_DIMENSIONS[paperSize];
  const pageWidthMm =
    orientation === 'portrait' ? paperSpec.widthMm : paperSpec.heightMm;
  const pageMinHeightMm =
    orientation === 'portrait' ? paperSpec.heightMm : paperSpec.widthMm;


  
  const budgetPreviewCssPixelsPerMm = 96 / 25.4;
  const budgetPreviewAvailableWidth = Math.max(0, budgetPreviewViewportWidth - 32);
  const budgetPreviewFitScale = budgetPreviewViewportWidth > 0
    ? Math.min(1, budgetPreviewAvailableWidth / (pageWidthMm * budgetPreviewCssPixelsPerMm))
    : 1;
  const budgetPreviewScale = budgetPreviewFitScale * (previewZoom / 100);
  const budgetPreviewWidthPx = pageWidthMm * budgetPreviewCssPixelsPerMm * budgetPreviewScale;
  const budgetPreviewHeightPx = pageMinHeightMm * budgetPreviewCssPixelsPerMm * budgetPreviewScale;
const handleDownloadPdf = async () => {
  if (!activeSavedRecord || isDownloadingPdf) return;
  setPreviewZoom(100);
  closeStatusDialog();

  if (!previewPageImages.length) {
    showStatus('error', 'Preview Not Ready', 'Wait for the document preview pages to finish rendering, then try downloading again.');
    return;
  }

  const code = sanitizeFileSegment(
    activeTab === 'program-design'
      ? getCurrentRecordTitle()
      : sheetNumber || getCurrentRecordTitle() || activeTab
  );
  const fileName = `${activeTab.toUpperCase()}_${code}.pdf`;

  setIsDownloadingPdf(true);
  try {
    const saved = await downloadPreviewPagesAsPdf(
      previewPageImages,
      pageWidthMm,
      pageMinHeightMm,
      orientation,
      fileName
    );
      if (!saved) return;
      await incrementDocumentUsage(currentTabMeta.tableName, activeSavedRecord.id, 'download');
    setDbRecords((current) => current.map((item) =>
      item.id === activeSavedRecord.id
        ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 }
        : item
    ));

  } catch (err) {
    showStatus(
      'error',
      'Download Failed',
      'Unable to generate the PDF from the rendered preview pages.',
      err instanceof Error ? err.message : 'Please try again when connected.'
    );
  } finally {
    setIsDownloadingPdf(false);
  }
};

  const handlePrint = () => {
    if (!activeSavedRecord) return;
    setPreviewZoom(100);
    closeStatusDialog();
    void printPreviewPages({
      pages: previewPageImages,
      pageWidthMm,
      pageHeightMm: pageMinHeightMm,
      afterPrint: () => {
        window.alert('Print dialog closed successfully. The print request was sent to the browser.');
        void incrementDocumentUsage(currentTabMeta.tableName, activeSavedRecord.id, 'print')
          .then(() => setDbRecords((current) => current.map((item) =>
            item.id === activeSavedRecord.id
              ? { ...item, printCount: Number(item.printCount ?? 0) + 1 }
              : item
          )))
          .catch((error) => console.error('Could not update the Budget print counter:', error));
      },
    }).catch((error) => showStatus('error', 'Print Preview Not Ready', error instanceof Error ? error.message : 'Wait for the document preview to finish rendering.'));
  };

  const handleDatabaseRowPrint = (record: BudgetDbRecord) => {
    const p = record.payload;
    const size = PAPER_DIMENSIONS[p?.paperSize || 'a4'];
    const landscape = (p?.orientation || TABS.find((tab) => tab.key === (p?.activeTab || record.docType))?.defaultOrientation || 'portrait') === 'landscape';
    const width = landscape ? size.heightMm : size.widthMm;
    const height = landscape ? size.widthMm : size.heightMm;
    return outputSavedRecord({ content: renderRecordDocumentPreview(record), action: 'print', fileName: `${record.docType}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'print'); setDbRecords((current) => current.map((item) => item.id === record.id ? { ...item, printCount: Number(item.printCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Print Failed', error instanceof Error ? error.message : 'Unable to print this saved record.'); throw error; });
  };

  const handleDatabaseRowDownload = (record: BudgetDbRecord) => {
    const p = record.payload;
    const size = PAPER_DIMENSIONS[p?.paperSize || 'a4'];
    const landscape = (p?.orientation || TABS.find((tab) => tab.key === (p?.activeTab || record.docType))?.defaultOrientation || 'portrait') === 'landscape';
    const width = landscape ? size.heightMm : size.widthMm;
    const height = landscape ? size.widthMm : size.heightMm;
    return outputSavedRecord({ content: renderRecordDocumentPreview(record), action: 'download', fileName: `${record.docType}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'download'); setDbRecords((current) => current.map((item) => item.id === record.id ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Download Failed', error instanceof Error ? error.message : 'Unable to download this saved record.'); throw error; });
  };

  const buildSupabaseRowForTab = (
    resolvedFinalId: string
  ): Record<string, unknown> => {
    const currentDate = getCurrentRecordDate();
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(currentDate)
      ? currentDate
      : null;

    if (activeTab === 'program-design') {
      return {
        id: recordUuid,
        title: title.trim() || 'Untitled Program Design',
        start_date: validDate,
        end_date: validDate,
        total_amount: grandTotal,
        items: lines,
        prepared_by: programPreparedSignatories.filter((entry) => entry.name.trim()).map(({ name, role }) => ({ name: name.trim(), role: role.trim() })),
        approved_by: programApprovedSignatories.filter((entry) => entry.name.trim()).map(({ name, role }) => ({ name: name.trim(), role: role.trim() })),
        prepared_date: validDate,
        approved_date: validDate,
        created_by: currentUserId === 'anonymous' ? null : currentUserId,
      };
    }

    if (activeTab === 'registries') {
      const allotmentClass =
        registryVariant === 'co'
          ? 'CO'
          : registryVariant === 'spf'
          ? 'SPF'
          : 'MOOE';

      const budgetEntriesList = computedRegistryEntries.filter(
        (e) => e.section === 'budget'
      );
      const commitmentEntriesList = computedRegistryEntries.filter(
        (e) => e.section === 'commitments'
      );
      const paymentEntriesList = computedRegistryEntries.filter(
        (e) => e.section === 'payments'
      );

      return {
        id: recordUuid,
        registry_type:
          registryVariant === 'spf' ? 'SK_SPF_REGISTRY' : 'SK_REGISTRY',
        allotment_class: allotmentClass,
        sheet_number: resolvedFinalId,
        barangay: 'Kauswagan',
        city: 'Cagayan de Oro City',
        province: 'Misamis Oriental',
        budget_monitoring_officer: budgetOfficerName,
        program_project_activity: programActivity.trim(),
        expense_columns: expenseColumns,
        budget_entries: budgetEntriesList,
        commitment_entries: commitmentEntriesList,
        payment_entries: paymentEntriesList,
        total_budget: regBudgetTotal,
        total_commitments: regCommitmentsTotal,
        total_payments: regPaymentsTotal,
        balance_available_budget: regAvailableBalance,
        balance_unpaid_commitment: regCommitmentsTotal - regPaymentsTotal,
        prepared_by_name: budgetOfficerName,
        prepared_date: /^\d{4}-\d{2}-\d{2}$/.test(registryCertifiedDate)
          ? registryCertifiedDate
          : validDate,
      };
    }

    return {
      id: recordUuid,
      summary_type:
        summaryVariant === 'spf' ? 'SPF_SUMMARY' : 'BUDGET_SUMMARY',
      as_of_date: /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : null,
      barangay: 'Kauswagan',
      city: 'Cagayan de Oro City',
      province: 'Misamis Oriental',
      items: summaryRows,
      grand_total_budget: sumGrandBudget,
      grand_total_commitments: sumGrandCommitments,
      grand_total_payments: sumGrandPayments,
      grand_total_available_budget: sumGrandBudget - sumGrandCommitments,
      grand_total_unpaid_commitments: sumGrandCommitments - sumGrandPayments,
      prepared_by_name: budgetOfficerName,
      prepared_date: /^\d{4}-\d{2}-\d{2}$/.test(summaryPreparedDate)
        ? summaryPreparedDate
        : validDate,
      approved_by_name: summaryApprovedByName,
      approved_date: /^\d{4}-\d{2}-\d{2}$/.test(summaryApprovedDate)
        ? summaryApprovedDate
        : validDate,
      created_by: currentUserId === 'anonymous' ? null : currentUserId,
      payload: { ...buildCurrentDraftSnapshot(), sheetNumber: resolvedFinalId, summaryQuarter, summaryYear, summaryFromDate, asOfDate },
    };
  };

  const handleSaveToSupabase = async (): Promise<BudgetDbRecord[]> => {
    await ensureSupabaseConnected(setIsConnectingSupabase);
    setIsSupabaseConnected(true);

    // Concurrency check: fetch current DB state for this table before writing
    const isSummaryRecord = currentTabMeta.key === 'summaries';
    const hasSheetNumberColumn = currentTabMeta.key === 'registries';
    const selectColumns = isSummaryRecord
      ? 'id, payload, updated_at'
      : hasSheetNumberColumn
        ? 'id, sheet_number, updated_at'
        : 'id, updated_at';
    const { data: existingRows, error: fetchError } = await supabase
      .from(currentTabMeta.tableName as never)
      .select(selectColumns as never);

    if (fetchError) {
      throw new Error(fetchError.message);
    }

    const existingList = (existingRows ?? []) as {
      id: string;
      sheet_number?: string;
      payload?: { sheetNumber?: string } | null;
      updated_at?: string;
    }[];

    const existingSameRecord = existingList.find((r) => r.id === recordUuid);

    // Optimistic lock check if editing an existing record
    if (
      existingSameRecord &&
      loadedUpdatedAt &&
      existingSameRecord.updated_at &&
      existingSameRecord.updated_at !== loadedUpdatedAt
    ) {
      throw new Error(
        'Concurrent edit conflict: Another user updated this record while you were editing it. Reload the latest version from the Database dialog before saving.'
      );
    }

    // Ensure unique sheet_number across concurrent inserts
    const dbSheetNumbers = existingList
      .filter((r) => r.id !== recordUuid)
      .map((r) => r.sheet_number || r.payload?.sheetNumber)
      .filter((v): v is string => Boolean(v));

    let resolvedFinalId =
      sheetNumber.trim() || generateUniqueDocNumber(dbSheetNumbers);

    if (!existingSameRecord && dbSheetNumbers.includes(resolvedFinalId)) {
      resolvedFinalId = generateUniqueDocNumber([
        ...dbSheetNumbers,
        ...usedDocNumbers,
      ]);
    }
    setSheetNumber(resolvedFinalId);

    const supabaseRow = buildSupabaseRowForTab(resolvedFinalId);

    const { error } = await supabase
      .from(currentTabMeta.tableName as never)
      .upsert(supabaseRow as never, { onConflict: 'id' });

    if (error) {
      throw new Error(error.message);
    }

    const latest = await loadBudgetRecordsFromSupabase();
    showStatus(
      'success',
      'Saved to Supabase',
      activeTab === 'program-design'
        ? `Saved "${getCurrentRecordTitle()}" to ${currentTabMeta.tableName}.`
        : `Saved (${resolvedFinalId}) to ${currentTabMeta.tableName}.`
    );
    return latest;
  };

  const advanceAfterSave = (latestRecords: BudgetDbRecord[]) => {
    const dbNos = latestRecords.map((r) => r.finalId || r.payload?.sheetNumber);
    const nextNo = generateUniqueDocNumber([
      ...usedDocNumbers,
      ...dbNos,
      sheetNumber,
    ]);
    setUsedDocNumbers((prev) =>
      Array.from(new Set([...prev, ...dbNos, sheetNumber, nextNo]))
    );
    setRecordUuid(crypto.randomUUID());
    setLoadedUpdatedAt(null);
    setSheetNumber(nextNo);
  };

  const handleConfirmSave = () => runSingleFlight(`save:${currentTabMeta.tableName}:${recordUuid}`, async () => {
    setIsSaving(true);
    try {
      const latest = await handleSaveToSupabase();
      advanceAfterSave(latest);
      setConfirmSaveOpen(false);
    } catch (err) {
      setConfirmSaveOpen(false);
      showStatus(
        'error',
        'Save Failed',
        'Could not save the record to Supabase.',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsSaving(false);
    }
  });

  const handleNewDraft = () => {
    handleGenerateNewSheetNumber();
    if (activeTab === 'program-design') {
      setTitle('');
      setDateText('');
      setLines([
        { id: `pd-${crypto.randomUUID()}`, item: '', quantity: '', amount: 0 },
      ]);
    } else if (activeTab === 'registries') {
      setProgramActivity('');
      setExpenseColumns([...DEFAULT_EXPENSE_COLUMNS]);
      setRegistryEntries([createEmptyRegistryEntry('budget', '')]);
      setRegistryCertifiedDate('');
    } else {
      setSelectedSpecificRegistryId('');
      const now = new Date();
      setSummaryYear(now.getFullYear());
      setSummaryQuarter((Math.floor(now.getMonth() / 3) + 1) as QuarterNumber);
      setSummaryRows([]);
      setSummaryPreparedDate('');
      setSummaryApprovedDate('');
    }
  };

  const openEditDialog = async (rec: BudgetDbRecord) => {
    await ensureSupabaseConnected(setIsConnectingSupabase);
    setIsSupabaseConnected(true);
    setEditingRecord(rec);
  };

  const handleConfirmEditLoad = async (nextRaw: Record<string, unknown>) => {
    if (!editingRecord) return;
    const rec = editingRecord;
    setIsSavingRecordEdit(true);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw new Error(authError.message);
      if (!user) throw new Error('You must be signed in to edit this record.');
      const { data: editorProfile, error: profileError } = await (supabase as any)
        .from('profiles')
        .select('full_name')
        .eq('id', user.id)
        .maybeSingle();
      if (profileError) throw new Error(profileError.message);
      const editedBy = String(editorProfile?.full_name || user.email || user.id).trim();
      const protectedKeys = new Set(['id', 'created_at', 'updated_at', 'print_count', 'download_count', 'is_archived']);
      const updateRow = Object.fromEntries(Object.entries(nextRaw).filter(([key]) => !protectedKeys.has(key.toLowerCase())));
      updateRow.edited_by = editedBy;
      updateRow.edited_by_id = user.id;
      const { error } = await (supabase as any)
        .from(rec.tableName)
        .update({ ...updateRow, updated_at: new Date().toISOString() })
        .eq('id', rec.id);
      if (error) throw new Error(error.message);
      await loadBudgetRecordsFromSupabase();
      setEditingRecord(null);
      showStatus('success', 'Document Updated', `${rec.finalId || 'Record'} was updated in the database.`);
    } catch (error) {
      showStatus('error', 'Update Failed', 'Could not update the saved document.', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setIsSavingRecordEdit(false);
    }
  };

  const handleConfirmArchiveRecord = async () => {
    if (!deletingRecord) return;
    if (isOfflineNow()) {
      setDeletingRecord(null);
      showNoInternetDialog();
      return;
    }
    setIsDeleting(true);
    try {
      const rec = deletingRecord;
      await setDatabaseRecordArchived(rec.tableName, rec.id, true);
      await logArchiveActivity({ tableName: rec.tableName, recordId: rec.id, recordRef: rec.finalId, title: rec.title });
      await loadBudgetRecordsFromSupabase();
      if (viewingRecord?.id === rec.id) setViewingRecord(null);
      setDeletingRecord(null);
      showStatus('success', 'Record Archived', `${rec.payload.sheetNumber || ''} was archived and hidden from SK Desk. The original document remains in Supabase.`);
    } catch (err) {
      setDeletingRecord(null);
      showStatus('error', 'Archive Failed', 'Could not archive the record.', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsDeleting(false);
    }
  };



  const openFloatingInput = (
    el: HTMLInputElement,
    type: 'text' | 'number',
    value: string | number,
    onCommit: (nextVal: string) => void,
    align: 'left' | 'right' = 'left'
  ) => {
    const rect = el.getBoundingClientRect();
    const expandedWidth = Math.max(rect.width + 72, 160);
    const maxLeft = Math.max(8, window.innerWidth - expandedWidth - 12);
    const clampedLeft = Math.min(Math.max(8, rect.left - 16), maxLeft);

    setFloatingInput({
      visible: true,
      top: rect.top - 4,
      left: clampedLeft,
      width: expandedWidth,
      height: Math.max(rect.height + 8, 32),
      type,
      value,
      align,
      onCommit,
    });

    requestAnimationFrame(() => {
      floatingRef.current?.focus();
    });
  };

  const closeFloatingInput = () => {
    setFloatingInput((prev) => ({ ...prev, visible: false }));
  };

  const addLine = () =>
    setLines((prev) => [
      ...prev,
      { id: `pd-${crypto.randomUUID()}`, item: '', quantity: '', amount: 0 },
    ]);

  const updateLine = <K extends keyof BudgetLine>(
    id: string,
    key: K,
    val: BudgetLine[K]
  ) =>
    setLines((prev) =>
      prev.map((l) => (l.id === id ? { ...l, [key]: val } : l))
    );

  const removeLine = (id: string) =>
    setLines((prev) =>
      prev.length > 1 ? prev.filter((l) => l.id !== id) : prev
    );

  const addRegistryEntry = () => {
    const nextEntry = createEmptyRegistryEntry('commitments', dateText);
    setRegistryEntries((prev) => [...prev, nextEntry]);
    setExpandedRegistryEntryIds((current) => {
      const next = new Set(current ?? (registryEntries[0] ? [registryEntries[0].id] : []));
      next.add(nextEntry.id);
      return next;
    });
  };

  const updateRegistryEntry = <K extends keyof RegistryEntryRow>(
    id: string,
    key: K,
    val: RegistryEntryRow[K]
  ) =>
    setRegistryEntries((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [key]: val } : row))
    );

  const updateRegistryBreakdown = (
    entryId: string,
    colIndex: number,
    colName: string,
    rawVal: string
  ) => {
    const numVal = Number(rawVal) || 0;
    setRegistryEntries((prev) =>
      prev.map((row) => {
        if (row.id !== entryId) return row;
        const nextBreakdown: Record<string, number> = {
          ...(row.expenseBreakdown || {}),
          [String(colIndex)]: numVal,
        };
        if (colName) {
          nextBreakdown[colName] = numVal;
        }
        const nextTotal = computeBreakdownSum(nextBreakdown, expenseColumns, 0);
        return {
          ...row,
          expenseBreakdown: nextBreakdown,
          amount: nextTotal,
        };
      })
    );
  };

  const sumSectionByColumn = (
    rows: RegistryEntryRow[],
    colName: string,
    colIndex: number
  ) =>
    rows.reduce(
      (sum, r) =>
        sum + getBreakdownCellValue(r.expenseBreakdown, colName, colIndex),
      0
    );

  const removeRegistryEntry = (id: string) =>
    setRegistryEntries((prev) =>
      prev.length > 1 ? prev.filter((row) => row.id !== id) : prev
    );

  const addSummaryRow = () =>
    setSummaryRows((prev) => [...prev, createEmptySummaryRow('current')]);

  const updateSummaryRow = <K extends keyof SummaryProgramRow>(
    id: string,
    key: K,
    val: SummaryProgramRow[K]
  ) =>
    setSummaryRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [key]: val } : row))
    );

  const removeSummaryRow = (id: string) =>
    setSummaryRows((prev) => prev.filter((row) => row.id !== id));

  const renderFormInputs = () => {
    if (activeTab === 'program-design') {
      return (
        <div className="flex flex-col gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Program / Activity Title
            </label>
            <input
              type="text"
              placeholder="Enter program or activity title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onFocus={(e) =>
                openFloatingInput(e.currentTarget, 'text', title, (next) =>
                  setTitle(next)
                )
              }
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="order-last space-y-3">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-800">Prepared by</label>
                <button type="button" onClick={() => setProgramPreparedSignatories((prev) => [...prev, { id: `prepared-${crypto.randomUUID()}`, name: '', role: 'SK Kagawad' }])} className="rounded border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-100">+ Add Signatory</button>
              </div>
              <div className="space-y-2">
                {programPreparedSignatories.map((entry, index) => (
                  <details key={entry.id} open={index === 0} className="group rounded-lg border border-slate-200 bg-white">
                    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-t-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 marker:hidden [&::-webkit-details-marker]:hidden"><ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform group-open:rotate-90" strokeWidth={1.5} /><span className="flex-1">Prepared by {index + 1}</span><span className="truncate text-[10px] font-normal text-slate-500">{entry.name || 'Select official'}</span></summary>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-slate-100 p-3">
                    <div><SignatoryNameInput value={entry.name} onChange={(e) => { const value = e.target.value; setProgramPreparedSignatories((prev) => prev.map((item) => item.id === entry.id ? { ...item, name: value } : item)); if (index === 0) setPreparedByName(value); }} onSelectProfile={(profile) => setProgramPreparedSignatories((prev) => prev.map((item) => item.id === entry.id ? { ...item, role: profile.position || item.role } : item))} placeholder="Type a name or select a registered official" className="w-full min-w-0" /><span className="mt-1 block text-[10px] text-slate-500">{entry.role || 'Position fills automatically'}</span></div>
                    <button type="button" aria-label="Remove prepared signatory" onClick={() => { setProgramPreparedSignatories((prev) => prev.filter((item) => item.id !== entry.id)); if (index === 0) setPreparedByName(''); }} className="rounded p-1.5 text-rose-600 hover:bg-rose-50"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  </details>
                ))}
              </div>
            </div>
            <div className="pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-800">Approved by</label>
                <button type="button" onClick={() => setProgramApprovedSignatories((prev) => [...prev, { id: `approved-${crypto.randomUUID()}`, name: '', role: 'SK Kagawad' }])} className="rounded border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-100">+ Add Signatory</button>
              </div>
              <div className="space-y-2">
                {programApprovedSignatories.map((entry, index) => (
                  <details key={entry.id} open={index === 0} className="group rounded-lg border border-slate-200 bg-white">
                    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-t-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 marker:hidden [&::-webkit-details-marker]:hidden"><ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform group-open:rotate-90" strokeWidth={1.5} /><span className="flex-1">Approved by {index + 1}</span><span className="truncate text-[10px] font-normal text-slate-500">{entry.name || 'Select official'}</span></summary>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-slate-100 p-3">
                    <div><SignatoryNameInput value={entry.name} onChange={(e) => { const value = e.target.value; setProgramApprovedSignatories((prev) => prev.map((item) => item.id === entry.id ? { ...item, name: value } : item)); if (index === 0) setApprovedByName(value); }} onSelectProfile={(profile) => setProgramApprovedSignatories((prev) => prev.map((item) => item.id === entry.id ? { ...item, role: profile.position || item.role } : item))} placeholder="Type a name or select a registered official" className="w-full min-w-0" /><span className="mt-1 block text-[10px] text-slate-500">{entry.role || 'Position fills automatically'}</span></div>
                    <button type="button" aria-label="Remove approved signatory" onClick={() => { setProgramApprovedSignatories((prev) => prev.filter((item) => item.id !== entry.id)); if (index === 0) setApprovedByName(''); }} className="rounded p-1.5 text-rose-600 hover:bg-rose-50"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  </details>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Date (YYYY-MM-DD)
            </label>
            <input
              type="date"
              inputMode="numeric"
              placeholder="Enter date, e.g. 2026-12-09"
              value={dateText}
              onChange={(e) => setDateText(formatAutoDashDate(e.target.value))}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Line Item Budget
              </span>
              <button
                type="button"
                onClick={addLine}
                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Line</span>
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 text-slate-700 border-b border-slate-200">
                  <tr>
                    <th className="px-2.5 py-2 text-left font-semibold">
                      Item
                    </th>
                    <th className="px-2.5 py-2 text-left font-semibold w-24">
                      Qty
                    </th>
                    <th className="px-2.5 py-2 text-right font-semibold w-24">
                      Amount
                    </th>
                    <th className="px-2.5 py-2 w-8" aria-label="Remove row" />
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {lines.map((line) => (
                    <tr
                      key={line.id}
                      className="bg-white hover:bg-slate-50/70"
                    >
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={line.item}
                          placeholder="Enter item or expense name"
                          onChange={(e) =>
                            updateLine(line.id, 'item', e.target.value)
                          }
                          onFocus={(e) =>
                            openFloatingInput(
                              e.currentTarget,
                              'text',
                              line.item,
                              (next) => updateLine(line.id, 'item', next)
                            )
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-sky-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <input
                          type="text"
                          value={line.quantity}
                          placeholder="Enter quantity"
                          onChange={(e) =>
                            updateLine(line.id, 'quantity', e.target.value)
                          }
                          onFocus={(e) =>
                            openFloatingInput(
                              e.currentTarget,
                              'text',
                              line.quantity,
                              (next) => updateLine(line.id, 'quantity', next)
                            )
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus:border-sky-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <input
                          type="number"
                          value={line.amount === 0 ? '' : line.amount}
                          placeholder="0"
                          onChange={(e) =>
                            updateLine(line.id, 'amount', Number(e.target.value))
                          }
                          onFocus={(e) =>
                            openFloatingInput(
                              e.currentTarget,
                              'number',
                              line.amount,
                              (next) =>
                                updateLine(line.id, 'amount', Number(next)),
                              'right'
                            )
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-right text-xs text-slate-800 focus:border-sky-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-1.5 text-center">
                        {lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeLine(line.id)}
                            title="Remove line"
                            className="inline-flex items-center justify-center rounded p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-700 transition cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      );
    }

    if (activeTab === 'registries') {
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <GeneratedNumberField label="Sheet No." value={sheetNumber} />

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Registry Form Type
              </label>
              <select
                value={registryVariant}
                onChange={(e) =>
                  handleRegistryVariantChange(
                    e.target.value as RegistryVariantKey
                  )
                }
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800">
                <option value="" disabled hidden>Select registry type</option>
                <option value="mooe">MOOE Registry</option>
                <option value="co">Capital Outlay Registry</option>
                <option value="spf">Specific Purpose Fund Registry</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Program / Project / Activity
              </label>
              <input
                type="text"
                placeholder="Enter program or activity"
                value={programActivity}
                onChange={(e) => setProgramActivity(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Certified Date (YYYY-MM-DD)
              </label>
              <input
                type="date"
                inputMode="numeric"
                placeholder="Enter date, e.g. 2026-12-09"
                value={registryCertifiedDate}
                onChange={(e) =>
                  setRegistryCertifiedDate(formatAutoDashDate(e.target.value))
                }
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Registry Entries
              </span>
              <button
                type="button"
                onClick={addRegistryEntry}
                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Entry</span>
              </button>
            </div>

            <div className="space-y-2">
              {computedRegistryEntries.map((entry, index) => {
                const isExpanded = expandedRegistryEntryIds
                  ? expandedRegistryEntryIds.has(entry.id)
                  : index === 0;
                const entryLabel = entry.section === 'budget'
                  ? (registryVariant === 'spf' ? 'Specific Purpose Fund' : 'Budget')
                  : entry.section === 'commitments' ? 'Commitments' : 'Payments';
                const entrySummary = entry.particulars.trim() || entry.reference.trim() || `Entry ${index + 1}`;
                return (
                  <section key={entry.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                    <div className="flex items-center gap-2 bg-slate-50 px-3 py-2">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-controls={`registry-entry-panel-${entry.id}`}
                        onClick={() => toggleRegistryEntryExpanded(entry.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {isExpanded
                          ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" strokeWidth={1.5} />
                          : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" strokeWidth={1.5} />}
                        <span className="truncate text-xs font-semibold text-slate-800">
                          {entryLabel} — {entrySummary}
                        </span>
                        <span className="ml-auto shrink-0 text-[10px] font-semibold tabular-nums text-slate-600">
                          {formatPeso(entry.amount)}
                        </span>
                      </button>
                      {computedRegistryEntries.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove ${entryLabel} entry ${index + 1}`}
                          onClick={() => removeRegistryEntry(entry.id)}
                          className="shrink-0 rounded p-1 text-rose-500 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {isExpanded && (
                      <div id={`registry-entry-panel-${entry.id}`} className="space-y-2 p-3 text-xs">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label className="block min-w-0 text-[10px] font-medium text-slate-600">
                      <span className="mb-1 block">Entry Type</span>
                      <div className="flex min-w-0 items-center gap-1">
                        <select
                          value={entry.section}
                          onChange={(e) =>
                            updateRegistryEntry(
                              entry.id,
                              'section',
                              e.target.value as RegistryEntryRow['section']
                            )
                          }
                          className="min-w-0 w-full rounded border border-slate-300 bg-slate-50 px-2 py-2 text-xs font-semibold text-slate-800">
                <option value="" disabled hidden>Select entry type</option>
                          <option value="budget">
                            {registryVariant === 'spf'
                              ? 'a. Specific Purpose Fund'
                              : 'a. Budget'}
                          </option>
                          <option value="commitments">b. Commitments</option>
                          <option value="payments">c. Payments</option>
                        </select>
                        {computedRegistryEntries.length > 1 && (
                          <button
                            type="button"
                            aria-label="Remove registry entry"
                            onClick={() => removeRegistryEntry(entry.id)}
                            className="shrink-0 rounded p-1 text-rose-500 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </label>

                    <label className="block min-w-0 text-[10px] font-medium text-slate-600">
                      <span className="mb-1 block">Date</span>
                      <input
                        type="date"
                        value={entry.date}
                        onChange={(e) =>
                          updateRegistryEntry(
                            entry.id,
                            'date',
                            formatAutoDashDate(e.target.value)
                          )
                        }
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09"
                      />
                    </label>

                    <label className="block min-w-0 text-[10px] font-medium text-slate-600">
                      <span className="mb-1 block">Reference</span>
                      <input
                        type="text"
                        value={entry.reference}
                        onChange={(e) =>
                          updateRegistryEntry(
                            entry.id,
                            'reference',
                            e.target.value
                          )
                        }
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-2 text-xs font-normal" placeholder="Enter reference number"
                      />
                    </label>

                    <div className="min-w-0">
                      <span className="mb-1 block text-[10px] font-medium text-slate-600">Total Amount</span>
                      <div className="flex min-h-[34px] items-center justify-end rounded border border-slate-200 bg-slate-100 px-2 py-1 text-right text-xs font-semibold text-slate-800">
                        {formatPeso(entry.amount)}
                      </div>
                    </div>
                  </div>

                  <label className="block text-[10px] font-medium text-slate-600">
                    <span className="mb-1 block">Particulars</span>
                    <input
                      type="text"
                      value={entry.particulars}
                      onChange={(e) =>
                        updateRegistryEntry(
                          entry.id,
                          'particulars',
                          e.target.value
                        )
                      }
                      className="w-full min-w-0 rounded border border-slate-300 px-2 py-2 text-xs font-normal" placeholder="Enter transaction details"
                    />
                  </label>

                  {expenseColumns.length > 0 && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-2 space-y-1.5">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                        Breakdown of Object of Expenditures
                      </span>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                        {expenseColumns.map((colName, idx) => {
                          const colVal = getBreakdownCellValue(
                            entry.expenseBreakdown,
                            colName,
                            idx
                          );
                          return (
                            <div key={`bd-input-${idx}`}>
                              <label
                                title={colName || `Column ${idx + 1}`}
                                className="block truncate text-[10px] text-slate-700"
                              >
                                {colName || `Column ${idx + 1}`}
                              </label>
                              <input
                                type="number"
                                placeholder="0"
                                value={colVal === 0 ? '' : colVal}
                                onChange={(e) =>
                                  updateRegistryBreakdown(
                                    entry.id,
                                    idx,
                                    colName,
                                    e.target.value
                                  )
                                }
                                className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-right text-[11px]"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      );
    }

    const isSpecificSummary = summaryVariant === 'spf';

    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          <GeneratedNumberField label="Summary No." value={sheetNumber} />

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Summary Type
            </label>
            <select
              value={summaryVariant}
              onChange={(e) => {
                const next = e.target.value as SummaryVariantKey;
                setSummaryVariant(next);
                if (next === 'spf') {
                  setSummaryRows([]);
                } else {
                  setSummaryRows(computeAutoBudgetSummaryRows());
                }
              }}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800">
                <option value="" disabled hidden>Select summary type</option>
              <option value="budget">Budget Summary</option>
              <option value="spf">Specific Purpose Fund Summary</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-700">Quarter</label>
            <select value={summaryQuarter} onChange={(e) => { setSummaryQuarter(Number(e.target.value) as QuarterNumber); setSummaryRows([]); setSelectedSpecificRegistryId(''); }} className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs">
                <option value="" disabled hidden>Select summary quarter</option>
              <option value={1}>1st Quarter (January–March)</option>
              <option value={2}>2nd Quarter (April–June)</option>
              <option value={3}>3rd Quarter (July–September)</option>
              <option value={4}>4th Quarter (October–December)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700">Year</label>
            <select value={summaryYear} onChange={(e) => { setSummaryYear(Number(e.target.value)); setSummaryRows([]); setSelectedSpecificRegistryId(''); }} className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs">
                <option value="" disabled hidden>Select summary year</option>
              {Array.from(new Set([...Array.from({ length: 16 }, (_, index) => new Date().getFullYear() - 10 + index), summaryYear])).sort((a, b) => b - a).map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </div>
          <p className="col-span-full text-[10px] text-slate-500">
            Includes registry entries from {summaryFromDate} through {asOfDate} for the selected quarter.
          </p>
          <div>
            <label className="block text-[11px] font-medium text-slate-700">
              Prepared Date
            </label>
            <input
              type="date"
              inputMode="numeric"
              placeholder="Enter date, e.g. 2026-12-09"
              value={summaryPreparedDate}
              onChange={(e) =>
                setSummaryPreparedDate(formatAutoDashDate(e.target.value))
              }
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-700">
              Approved Date
            </label>
            <input
              type="date"
              inputMode="numeric"
              placeholder="Enter date, e.g. 2026-12-09"
              value={summaryApprovedDate}
              onChange={(e) =>
                setSummaryApprovedDate(formatAutoDashDate(e.target.value))
              }
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
            />
          </div>
        </div>

        {isSpecificSummary ? (
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <label className="block text-xs font-semibold text-slate-800">
              Pick Registry to Summarize
            </label>
            <select
              value={selectedSpecificRegistryId}
              onChange={(e) => handlePickSpecificRegistry(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800">
              <option value="">— Select a registry to add —</option>
              <option value="__current__">
                Current Draft Registry ({programActivity.trim() || 'Untitled'})
              </option>
              {registryRecords.map((rec) => (
                <option key={rec.id} value={rec.id}>
                  {rec.finalId} —{' '}
                  {rec.payload.programActivity?.trim() || rec.title}
                </option>
              ))}
            </select>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs font-semibold text-slate-800">
                Selected Summary Lines
              </span>
              <button
                type="button"
                onClick={addSummaryRow}
                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-100 transition cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>Add Line</span>
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
              {summaryRows.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Pick a registry above to include it in this Specific Purpose
                  Fund Summary.
                </div>
              ) : (
                summaryRows.map((row) => (
                  <div key={row.id} className="p-2.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-1.5">
                      <select
                        value={row.allotmentClass}
                        onChange={(e) =>
                          updateSummaryRow(
                            row.id,
                            'allotmentClass',
                            e.target.value as SummaryProgramRow['allotmentClass']
                          )
                        }
                        className="rounded border border-slate-300 bg-slate-50 px-1.5 py-1 text-[11px] font-medium">
                <option value="" disabled hidden>Select allotment class</option>
                        <option value="MOOE">MOOE</option>
                        <option value="CO">CO</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => removeSummaryRow(row.id)}
                        className="rounded p-1 text-rose-500 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <input
                      type="text"
                      placeholder="Enter program or expense details"
                      value={row.particulars}
                      onChange={(e) =>
                        updateSummaryRow(row.id, 'particulars', e.target.value)
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                    />

                    <div className="grid grid-cols-3 gap-1.5">
                      <input
                        type="number"
                        placeholder="Enter budget amount"
                        value={row.budget === 0 ? '' : row.budget}
                        onChange={(e) =>
                          updateSummaryRow(
                            row.id,
                            'budget',
                            Number(e.target.value)
                          )
                        }
                        className="rounded border border-slate-300 px-2 py-1 text-right text-xs"
                      />
                      <input
                        type="number"
                        placeholder="Enter committed amount"
                        value={row.commitments === 0 ? '' : row.commitments}
                        onChange={(e) =>
                          updateSummaryRow(
                            row.id,
                            'commitments',
                            Number(e.target.value)
                          )
                        }
                        className="rounded border border-slate-300 px-2 py-1 text-right text-xs"
                      />
                      <input
                        type="number"
                        placeholder="Enter payment amount"
                        value={row.payments === 0 ? '' : row.payments}
                        onChange={(e) =>
                          updateSummaryRow(
                            row.id,
                            'payments',
                            Number(e.target.value)
                          )
                        }
                        className="rounded border border-slate-300 px-2 py-1 text-right text-xs"
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Summary Lines
              </span>
            </div>

            <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/70 divide-y divide-slate-200">
              {summaryRows.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No registry entries fall within the selected date range.
                </div>
              ) : (
                summaryRows.map((row) => (
                  <div key={row.id} className="p-2.5 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">
                        {row.particulars}
                      </span>
                      <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                        {row.allotmentClass}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-600">
                      <span>Budget: {formatPeso(row.budget)}</span>
                      <span>
                        Commitments: {formatPeso(row.commitments)}
                      </span>
                      <span>Payments: {formatPeso(row.payments)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderPaperSheetFromPayload = (p: BudgetPayload, headerBleedMm = 20) => {
    const docType = p.activeTab || 'program-design';

    if (docType === 'program-design') {
      const docLines = Array.isArray(p.lines) ? p.lines : [];
      const total = docLines.reduce(
        (sum, l) => sum + parseQtyCount(l.quantity) * (l.amount || 0),
        0
      );
      const blankRowCount = Math.max(0, 3 - docLines.length);

      return (
        <div className="w-full min-w-0 text-xs text-slate-900">
          <div className="w-full min-w-0 overflow-visible">
            <SkBannerHeader formTitle="PROGRAM DESIGN" bleedMm={headerBleedMm} />
          </div>

          <div className="mt-6 max-w-xl grid grid-cols-[110px_1fr] gap-y-1 text-xs">
            <span className="text-slate-800 py-0.5">Title</span>
            <span className="border-b border-black py-0.5 font-bold">
              {p.title || <span className="font-normal italic text-slate-400">Program title</span>}
            </span>
            <span className="text-slate-800 py-0.5">Date:</span>
            <span className="border-b border-black py-0.5">
              {p.dateText || <span className="italic text-slate-400">Date</span>}
            </span>
            <span className="text-slate-800 py-0.5">Amount</span>
            <span className="border-b border-black py-0.5">
              {formatPeso(total)}
            </span>
          </div>

          <div className="mt-7">
            <p className="mb-2 text-xs font-bold underline">Line Item Budget</p>

            <table className="w-full border-collapse border border-black text-xs">
              <thead>
                <tr>
                  <th className="border border-black px-3 py-1.5 text-left font-bold uppercase w-[36%]">
                    ITEM
                  </th>
                  <th className="border border-black px-3 py-1.5 text-left font-bold uppercase w-[22%]">
                    QUANTITY
                  </th>
                  <th className="border border-black px-3 py-1.5 text-left font-bold uppercase w-[20%]">
                    AMOUNT
                  </th>
                  <th className="border border-black px-3 py-1.5 text-left font-bold uppercase underline w-[22%]">
                    TOTAL
                  </th>
                </tr>
              </thead>
              <tbody>
                {docLines.map((l) => {
                  const rowTotal = parseQtyCount(l.quantity) * (l.amount || 0);
                  return (
                    <tr key={l.id}>
                      <td className="border border-black px-3 py-1.5">
                        {l.item || <span className="italic text-slate-400">Item description</span>}
                      </td>
                      <td className="border border-black px-3 py-1.5">
                        {l.quantity || <span className="italic text-slate-400">Qty</span>}
                      </td>
                      <td className="border border-black px-3 py-1.5">
                        {l.amount ? formatPeso(l.amount) : <span className="italic text-slate-400">₱ 0.00</span>}
                      </td>
                      <td className="border border-black px-3 py-1.5">
                        {rowTotal ? formatPeso(rowTotal) : <span className="italic text-slate-400">₱ 0.00</span>}
                      </td>
                    </tr>
                  );
                })}

                {Array.from({ length: blankRowCount }).map((_, idx) => (
                  <tr key={`blank-${idx}`}>
                    <td className="border border-black px-3 py-2.5">&nbsp;</td>
                    <td className="border border-black px-3 py-2.5">&nbsp;</td>
                    <td className="border border-black px-3 py-2.5">&nbsp;</td>
                    <td className="border border-black px-3 py-2.5">&nbsp;</td>
                  </tr>
                ))}

                <tr>
                  <td
                    colSpan={3}
                    className="border border-black px-3 py-1.5 text-right font-bold uppercase"
                  >
                    GRAND TOTAL
                  </td>
                  <td className="border border-black px-3 py-1.5 font-medium">
                    {total ? formatPeso(total) : <span className="italic text-slate-400">₱ 0.00</span>}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-6 text-xs">
            <div className="space-y-5">
              <p className="text-slate-800">Prepared by:</p>
              {(Array.isArray(p.programPreparedSignatories) ? p.programPreparedSignatories : normalizeProgramSignatories([{ name: p.preparedByName || preparedByName || committee.requestedBy || FIXED_SK_TREASURER, role: p.preparedByRole || preparedRole }], '', '', 'prepared-preview')).map((entry) => (
                <div key={entry.id} className="text-center">
                  <p className="mt-5 border-b border-black pb-0.5 font-bold uppercase">{entry.name || '\u00a0'}</p>
                  <p className="text-slate-800">{entry.role}</p>
                </div>
              ))}
            </div>
            <div className="space-y-5">
              <p className="text-slate-800">Approved by:</p>
              {(Array.isArray(p.programApprovedSignatories) ? p.programApprovedSignatories : normalizeProgramSignatories([{ name: p.approvedByName || approvedByName || committee.approvedBy || FIXED_SK_CHAIRPERSON, role: p.approvedByRole || approvedRole }], '', '', 'approved-preview')).map((entry) => (
                <div key={entry.id} className="text-center">
                  <p className="mt-5 border-b border-black pb-0.5 font-medium uppercase">{entry.name || '\u00a0'}</p>
                  <p className="text-slate-800">{entry.role}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (docType === 'registries') {
      const variant = p.registryVariant || registryVariant;
      const cols = DEFAULT_EXPENSE_COLUMNS;
      const rawEntries = Array.isArray(p.registryEntries) ? p.registryEntries : [];
      const entries = normalizeRegistryEntriesToFixedColumns(
        rawEntries,
        Array.isArray(p.expenseColumns) ? p.expenseColumns : cols
      );

      const hasRegistryContent = (entry: RegistryEntryRow) =>
        Boolean(
          entry.particulars.trim() ||
          entry.date.trim() ||
          entry.reference.trim() ||
          Number(entry.amount || 0) ||
          Object.values(entry.expenseBreakdown || {}).some((value) => Number(value || 0) !== 0)
        );
      const budgetRows = entries.filter((e) => e.section === 'budget' && hasRegistryContent(e));
      const commitmentRows = entries.filter((e) => e.section === 'commitments' && hasRegistryContent(e));
      const paymentRows = entries.filter((e) => e.section === 'payments' && hasRegistryContent(e));

      const sumSection = (rows: RegistryEntryRow[]) =>
        rows.reduce((s, r) => s + Number(r.amount || 0), 0);

      const totBudget = sumSection(budgetRows);
      const totCommit = sumSection(commitmentRows);
      const totPay = sumSection(paymentRows);
      const availBal = totBudget - totCommit;
      const unpaidComm = totCommit - totPay;

      const registryHeading =
        variant === 'spf'
          ? 'REGISTRY OF SPECIFIC PURPOSE FUND, COMMITMENTS, PAYMENTS AND BALANCES'
          : 'REGISTRY OF BUDGET, COMMITMENTS, PAYMENTS AND BALANCES';
      const subHeading =
        variant === 'co' || variant === 'spf'
          ? 'CAPITAL OUTLAY'
          : 'MAINTENANCE AND OTHER OPERATING EXPENSES';

      return (
        <div className="text-xs text-slate-900 space-y-2">
          <div className="text-center font-bold uppercase leading-snug space-y-0.5">
            <p className="text-xs underline">{registryHeading}</p>
            <p className="text-[11px]">{subHeading}</p>
          </div>

          <div className="border border-black text-[10px]">
            <div className="grid grid-cols-12 border-b border-black">
              <div className="col-span-6 border-r border-black px-1 py-[1px]">
                SK of Barangay: <strong>Kauswagan</strong>
              </div>
              <div className="col-span-4 border-r border-black px-1 py-[1px]">
                City/Municipality: <strong>Cagayan de Oro City</strong>
              </div>
              <div className="col-span-2 px-1 py-[1px]">
                Sheet No.: <strong>{p.sheetNumber || sheetNumber}</strong>
              </div>
            </div>
            <div className="grid grid-cols-12 border-b border-black">
              <div className="col-span-6 border-r border-black px-1 py-[1px]">
                Budget Monitoring Officer: <strong>{budgetOfficerName}</strong>
              </div>
              <div className="col-span-6 px-1 py-[1px]">
                Province: <strong>Misamis Oriental</strong>
              </div>
            </div>
            <div className="border-b border-black px-1 py-[1px]">
              Program/Project/Activity:{' '}
              <strong>{p.programActivity || ''}</strong>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead className="text-[9px]">
                  <tr>
                    <th
                      rowSpan={cols.length > 0 ? 2 : 1}
                      className="border-r border-b border-black px-1 py-0.5 text-left w-36"
                    >
                      Particulars
                    </th>
                    <th
                      rowSpan={cols.length > 0 ? 2 : 1}
                      className="border-r border-b border-black px-1 py-0.5 text-center w-20"
                    >
                      Date
                    </th>
                    <th
                      rowSpan={cols.length > 0 ? 2 : 1}
                      className="border-r border-b border-black px-1 py-0.5 text-center w-24"
                    >
                      Reference
                    </th>
                    <th
                      rowSpan={cols.length > 0 ? 2 : 1}
                      className="border-r border-b border-black px-1 py-0.5 text-right w-20"
                    >
                      Total Amount
                    </th>
                    {cols.length > 0 && (
                      <th
                        colSpan={cols.length}
                        className="border-b border-black px-1 py-[1px] text-center"
                      >
                        Breakdown of Object of Expenditures
                      </th>
                    )}
                  </tr>
                  {cols.length > 0 && (
                    <tr>
                      {cols.map((colName, idx) => (
                        <th
                          key={`th-col-${idx}`}
                          className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-center font-semibold"
                        >
                          {colName}
                        </th>
                      ))}
                    </tr>
                  )}
                </thead>
                <tbody className="text-[11px]">
                  <tr className="font-bold sk-document-label-row">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      {variant === 'spf'
                        ? 'a. Specific Purpose Fund'
                        : 'a. Budget'}
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    {cols.map((_, idx) => (
                      <td
                        key={`hdr-a-${idx}`}
                        className="border-r border-b border-black last:border-r-0"
                      />
                    ))}
                  </tr>
                  {budgetRows.map((r) => (
                    <tr key={r.id}>
                      <td className="border-r border-b border-black px-1 py-[1px]">
                        {r.particulars}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-center">
                        {r.date}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-center">
                        {r.reference}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-right">
                        {r.amount ? formatPeso(r.amount) : ''}
                      </td>
                      {cols.map((c, idx) => {
                        const cellVal = getBreakdownCellValue(
                          r.expenseBreakdown,
                          c,
                          idx
                        );
                        return (
                          <td
                            key={`row-a-${r.id}-${idx}`}
                            className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                          >
                            {cellVal ? formatPeso(cellVal) : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className="font-bold">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      {variant === 'spf'
                        ? 'Total Specific Purpose Fund carried forward'
                        : 'Total Budget carried forward'}
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black px-1 py-[1px] text-right">
                      {formatPeso(totBudget)}
                    </td>
                    {cols.map((c, idx) => {
                      const colBudget = sumSectionByColumn(budgetRows, c, idx);
                      return (
                        <td
                          key={`tot-a-${idx}`}
                          className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                        >
                          {colBudget ? formatPeso(colBudget) : '-'}
                        </td>
                      );
                    })}
                  </tr>

                  <tr className="font-bold sk-document-label-row">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      b. Commitments
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    {cols.map((_, idx) => (
                      <td
                        key={`hdr-b-${idx}`}
                        className="border-r border-b border-black last:border-r-0"
                      />
                    ))}
                  </tr>
                  {commitmentRows.map((r) => (
                    <tr key={r.id}>
                      <td className="border-r border-b border-black px-1 py-[1px]">
                        {r.particulars}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-center">
                        {r.date}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-center">
                        {r.reference}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-right">
                        {r.amount ? formatPeso(r.amount) : ''}
                      </td>
                      {cols.map((c, idx) => {
                        const cellVal = getBreakdownCellValue(
                          r.expenseBreakdown,
                          c,
                          idx
                        );
                        return (
                          <td
                            key={`row-b-${r.id}-${idx}`}
                            className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                          >
                            {cellVal ? formatPeso(cellVal) : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className="font-bold">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      Total Commitments carried forward
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black px-1 py-[1px] text-right">
                      {totCommit ? formatPeso(totCommit) : '-'}
                    </td>
                    {cols.map((c, idx) => {
                      const colCommit = sumSectionByColumn(
                        commitmentRows,
                        c,
                        idx
                      );
                      return (
                        <td
                          key={`tot-b-${idx}`}
                          className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                        >
                          {colCommit ? formatPeso(colCommit) : '-'}
                        </td>
                      );
                    })}
                  </tr>

                  <tr className="font-bold sk-document-label-row">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      c. Payments
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    {cols.map((_, idx) => (
                      <td
                        key={`hdr-c-${idx}`}
                        className="border-r border-b border-black last:border-r-0"
                      />
                    ))}
                  </tr>
                  {paymentRows.map((r) => (
                    <tr key={r.id}>
                      <td className="border-r border-b border-black px-1 py-[1px]">
                        {r.particulars}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-center">
                        {r.date}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-center">
                        {r.reference}
                      </td>
                      <td className="border-r border-b border-black px-1 py-[1px] text-right">
                        {r.amount ? formatPeso(r.amount) : ''}
                      </td>
                      {cols.map((c, idx) => {
                        const cellVal = getBreakdownCellValue(
                          r.expenseBreakdown,
                          c,
                          idx
                        );
                        return (
                          <td
                            key={`row-c-${r.id}-${idx}`}
                            className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                          >
                            {cellVal ? formatPeso(cellVal) : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className="font-bold">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      Total Payments carried forward
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black px-1 py-[1px] text-right">
                      {totPay ? formatPeso(totPay) : '-'}
                    </td>
                    {cols.map((c, idx) => {
                      const colPay = sumSectionByColumn(paymentRows, c, idx);
                      return (
                        <td
                          key={`tot-c-${idx}`}
                          className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                        >
                          {colPay ? formatPeso(colPay) : '-'}
                        </td>
                      );
                    })}
                  </tr>

                  <tr className="font-bold">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      {variant === 'spf'
                        ? 'Balance, Available Specific Purpose Fund (a-b)'
                        : 'Balance, Available Budget (a-b)'}
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black px-1 py-[1px] text-right">
                      {formatPeso(availBal)}
                    </td>
                    {cols.map((c, idx) => {
                      const colAvail =
                        sumSectionByColumn(budgetRows, c, idx) -
                        sumSectionByColumn(commitmentRows, c, idx);
                      return (
                        <td
                          key={`avail-${idx}`}
                          className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-right"
                        >
                          {colAvail ? formatPeso(colAvail) : '-'}
                        </td>
                      );
                    })}
                  </tr>

                  <tr className="font-bold">
                    <td className="border-r border-b border-black px-1 py-[1px]">
                      Balance, Unpaid Commitment (b-c)
                    </td>
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black" />
                    <td className="border-r border-b border-black px-1 py-[1px] text-center">
                      {unpaidComm ? formatPeso(unpaidComm) : '-'}
                    </td>
                    {cols.map((c, idx) => {
                      const colUnpaid =
                        sumSectionByColumn(commitmentRows, c, idx) -
                        sumSectionByColumn(paymentRows, c, idx);
                      return (
                        <td
                          key={`unpaid-${idx}`}
                          className="border-r border-b border-black last:border-r-0 px-0.5 py-[1px] text-center"
                        >
                          {colUnpaid ? formatPeso(colUnpaid) : '-'}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="p-2 grid grid-cols-12 gap-4 text-[10px]">
              <div className="col-span-6 space-y-4">
                <p>Prepared and Certified Correct by:</p>
                <div className="text-center w-52">
                  <p className="border-b border-black pb-0.5 font-semibold uppercase">
                    {budgetOfficerName}
                  </p>
                  <p className="pt-0.5">Signature over Printed Name of</p>
                  <p>Budget Monitoring Officer</p>
                </div>
              </div>
              <div className="col-span-6 flex items-end">
                <div className="text-center w-36">
                  <p className="border-b border-black pb-0.5">
                    {p.registryCertifiedDate || ''}
                  </p>
                  <p className="pt-0.5">Date</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    const sVariant = p.summaryVariant || summaryVariant;
    const sRows = Array.isArray(p.summaryRows) ? p.summaryRows : [];
    const curRows = sRows.filter((r) => r.group === 'current');
    const conRows = sRows.filter((r) => r.group === 'continuing');

    const cBud = curRows.reduce((s, r) => s + Number(r.budget || 0), 0);
    const cCom = curRows.reduce((s, r) => s + Number(r.commitments || 0), 0);
    const cPay = curRows.reduce((s, r) => s + Number(r.payments || 0), 0);

    const nBud = conRows.reduce((s, r) => s + Number(r.budget || 0), 0);
    const nCom = conRows.reduce((s, r) => s + Number(r.commitments || 0), 0);
    const nPay = conRows.reduce((s, r) => s + Number(r.payments || 0), 0);

    const gBud = cBud + nBud;
    const gCom = cCom + nCom;
    const gPay = cPay + nPay;

    const summaryTitle =
      sVariant === 'spf'
        ? 'SUMMARY OF SPECIFIC PURPOSE FUND, COMMITMENTS, PAYMENTS AND BALANCES'
        : 'SUMMARY OF BUDGET, COMMITMENTS, PAYMENTS AND BALANCES';

    return (
      <div className="text-xs text-slate-900 space-y-3">
        <div className="text-center leading-snug space-y-0.5">
          <p className="text-[11px]">SK of Barangay Kauswagan</p>
          <p className="text-[11px]">City/Municipality: Cagayan de Oro City</p>
          <p className="text-[11px]">Province: Misamis Oriental</p>
          <p className="pt-2 text-xs font-bold uppercase">{summaryTitle}</p>
          <p className="text-[11px]">For {getQuarterLabel((p.summaryQuarter || summaryQuarter) as QuarterNumber)} of {p.summaryYear || summaryYear}</p>
        </div>

        <table className="w-full border-collapse border border-black text-[10px]">
          <thead>
            <tr className="font-bold text-center">
              <th className="border border-black px-2 py-1 text-left">
                Particulars
              </th>
              <th className="border border-black px-2 py-1 w-24">
                {sVariant === 'spf'
                  ? 'Specific Purpose Fund (a)'
                  : 'Budget (a)'}
              </th>
              <th className="border border-black px-2 py-1 w-24">
                Commitments (b)
              </th>
              <th className="border border-black px-2 py-1 w-24">
                Payments (c)
              </th>
              <th className="border border-black px-2 py-1 w-28">
                {sVariant === 'spf'
                  ? 'Balance, Available Specific Purpose Fund (a-b)'
                  : 'Balance, Available Budget (a-b)'}
              </th>
              <th className="border border-black px-2 py-1 w-28">
                Balance, Unpaid Commitments (b-c)
              </th>
            </tr>
          </thead>
          <tbody>
            {sVariant === 'budget' && (
              <tr className="font-bold">
                <td colSpan={6} className="border border-black px-1 py-[1px]">
                  I. Current Year Budget
                </td>
              </tr>
            )}
            {curRows.map((r) => {
              const avail = Number(r.budget || 0) - Number(r.commitments || 0);
              const unpaid =
                Number(r.commitments || 0) - Number(r.payments || 0);
              return (
                <tr key={r.id}>
                  <td className="border border-black px-1 py-[1px]">
                    <div>
                      {r.programCode ? `${r.programCode} ` : ''}
                      {r.particulars}
                    </div>
                    <div className="pl-4 font-semibold">
                      {r.allotmentClass}
                    </div>
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right align-bottom">
                    {r.budget ? formatPeso(r.budget) : ''}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right align-bottom">
                    {r.commitments ? formatPeso(r.commitments) : '-'}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right align-bottom">
                    {r.payments ? formatPeso(r.payments) : '-'}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right align-bottom">
                    {avail ? formatPeso(avail) : ''}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-center align-bottom">
                    {unpaid ? formatPeso(unpaid) : '-'}
                  </td>
                </tr>
              );
            })}
            {sVariant === 'budget' && (
              <>
                <tr className="font-bold">
                  <td className="border border-black px-1 py-[1px]">Sub-total</td>
                  <td className="border border-black px-1 py-[1px] text-right">
                    {formatPeso(cBud)}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right">
                    {formatPeso(cCom)}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right">
                    {formatPeso(cPay)}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-right">
                    {formatPeso(cBud - cCom)}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-center">
                    {cCom - cPay ? formatPeso(cCom - cPay) : '-'}
                  </td>
                </tr>
                <tr className="font-bold">
                  <td colSpan={6} className="border border-black px-1 py-[1px]">
                    II. Continuing Budget
                  </td>
                </tr>
                {conRows.map((r) => {
                  const avail =
                    Number(r.budget || 0) - Number(r.commitments || 0);
                  const unpaid =
                    Number(r.commitments || 0) - Number(r.payments || 0);
                  return (
                    <tr key={r.id}>
                      <td className="border border-black px-1 py-[1px]">
                        <div>
                          {r.programCode ? `${r.programCode} ` : ''}
                          {r.particulars}
                        </div>
                        <div className="pl-4 font-semibold">
                          {r.allotmentClass}
                        </div>
                      </td>
                      <td className="border border-black px-1 py-[1px] text-right align-bottom">
                        {r.budget ? formatPeso(r.budget) : ''}
                      </td>
                      <td className="border border-black px-1 py-[1px] text-right align-bottom">
                        {r.commitments ? formatPeso(r.commitments) : '-'}
                      </td>
                      <td className="border border-black px-1 py-[1px] text-right align-bottom">
                        {r.payments ? formatPeso(r.payments) : '-'}
                      </td>
                      <td className="border border-black px-1 py-[1px] text-right align-bottom">
                        {avail ? formatPeso(avail) : ''}
                      </td>
                      <td className="border border-black px-1 py-[1px] text-center align-bottom">
                        {unpaid ? formatPeso(unpaid) : '-'}
                      </td>
                    </tr>
                  );
                })}
                <tr className="font-bold">
                  <td className="border border-black px-1 py-[1px]">Sub-total</td>
                  <td className="border border-black px-1 py-[1px] text-center">
                    {nBud ? formatPeso(nBud) : '-'}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-center">
                    {nCom ? formatPeso(nCom) : '-'}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-center">
                    {nPay ? formatPeso(nPay) : '-'}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-center">
                    {nBud - nCom ? formatPeso(nBud - nCom) : '-'}
                  </td>
                  <td className="border border-black px-1 py-[1px] text-center">
                    {nCom - nPay ? formatPeso(nCom - nPay) : '-'}
                  </td>
                </tr>
              </>
            )}

            <tr className="font-bold">
              <td className="border border-black px-1 py-[1px]">Grand Total</td>
              <td className="border border-black px-1 py-[1px] text-right">
                {formatPeso(gBud)}
              </td>
              <td className="border border-black px-1 py-[1px] text-right">
                {formatPeso(gCom)}
              </td>
              <td className="border border-black px-1 py-[1px] text-right">
                {formatPeso(gPay)}
              </td>
              <td className="border border-black px-1 py-[1px] text-right">
                {formatPeso(gBud - gCom)}
              </td>
              <td className="border border-black px-1 py-[1px] text-center">
                {gCom - gPay ? formatPeso(gCom - gPay) : '-'}
              </td>
            </tr>

            <tr>
              <td colSpan={3} className="border border-black p-2 align-top">
                <p>Prepared and Certified Correct by:</p>
                <div className="mt-5 flex items-end gap-4 text-center">
                  <div className="flex-1">
                    <p className="border-b border-black pb-0.5 font-semibold uppercase">
                      {budgetOfficerName}
                    </p>
                    <p className="pt-0.5">Signature over Printed Name</p>
                    <p>of Budget Monitoring Officer</p>
                  </div>
                  <div className="w-24">
                    <p className="border-b border-black pb-0.5">
                      {p.summaryPreparedDate || ''}
                    </p>
                    <p className="pt-0.5">Date</p>
                  </div>
                </div>
              </td>
              <td colSpan={3} className="border border-black p-2 align-top">
                <p>Approved by:</p>
                <div className="mt-5 flex items-end gap-4 text-center">
                  <div className="flex-1">
                    <p className="border-b border-black pb-0.5 font-semibold uppercase">
                      {p.summaryApprovedByName || summaryApprovedByName || committee.approvedBy || FIXED_SK_CHAIRPERSON}
                    </p>
                    <p className="pt-0.5">Signature over Printed Name</p>
                    <p>of SK Chairperson</p>
                  </div>
                  <div className="w-24">
                    <p className="border-b border-black pb-0.5">
                      {p.summaryApprovedDate || ''}
                    </p>
                    <p className="pt-0.5">Date</p>
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  };

  const renderRecordDocumentPreview = (rec: BudgetDbRecord) => {
    const p = rec.payload;
    const recTab = p?.activeTab || rec.docType;
    const tabDefaultOrientation =
      TABS.find((t) => t.key === recTab)?.defaultOrientation || 'portrait';
    const recPaperSize: PaperSizeKey = p?.paperSize || 'a4';
    const recOrientation: PaperOrientation =
      p?.orientation || tabDefaultOrientation;
    const spec = PAPER_DIMENSIONS[recPaperSize];
    const widthMm =
      recOrientation === 'portrait' ? spec.widthMm : spec.heightMm;
    const minHeightMm =
      recOrientation === 'portrait' ? spec.heightMm : spec.widthMm;

    return (
      <StandardDocumentPreview
        key={`${rec.id}-${recPaperSize}-${recOrientation}`}
        paperWidthMm={widthMm}
        paperHeightMm={minHeightMm}
        marginMm={12}
        showZoom
        refreshKey={`${rec.id}:${rec.updatedAt}:${JSON.stringify(p)}`}
      >
        <div
          className={`sk-document-paper w-full min-w-0 bg-white text-slate-900 ${recOrientation === 'landscape' ? 'sk-landscape-paper' : ''} ${recTab === 'registries' && recOrientation === 'landscape' ? 'sk-registry-paper' : ''}`}
          style={{ boxSizing: 'border-box' }}
        >
          {renderPaperSheetFromPayload({
            ...p,
            activeTab: recTab,
            sheetNumber: p?.sheetNumber || rec.finalId,
            title: p?.title || rec.title,
            dateText: p?.dateText || rec.dateText,
          }, 12)}
        </div>
      </StandardDocumentPreview>
    );
  };

  const renderPaperSheetContent = (headerBleedMm = 12) =>
    renderPaperSheetFromPayload({
      activeTab,
      paperSize,
      orientation,
      sheetNumber,
      preparedByName,
      preparedByRole: preparedRole,
      approvedByName,
      approvedByRole: approvedRole,
      programPreparedSignatories,
      programApprovedSignatories,
      title,
      dateText,
      lines,
      registryVariant,
      programActivity,
      expenseColumns,
      registryEntries: computedRegistryEntries,
      registryCertifiedDate,
      summaryVariant,
      summaryFromDate,
      summaryQuarter,
      summaryYear,
      asOfDate,
      summaryRows,
      summaryPreparedDate,
      summaryApprovedDate,
      summaryApprovedByName,
    }, headerBleedMm);

  if (dashboardPreviewRecordId) {
    if (!hasLoadedDashboardRecords) {
      return <div className="flex min-h-[320px] items-center justify-center text-xs text-slate-500">Loading the original Budget document preview…</div>;
    }
    const dashboardRecord = dbRecords.find((record) => record.id === dashboardPreviewRecordId && !record.isArchived);
    return dashboardRecord
      ? <div className="w-full min-w-0">{renderRecordDocumentPreview(dashboardRecord)}</div>
      : <div className="flex min-h-[220px] items-center justify-center text-xs text-amber-700">This Budget record is not available in the module database view.</div>;
  }

  const filteredDbRecords = dbRecords.filter(
    (rec) => !rec.isArchived &&
      (rec.docType === activeTab || rec.tableName === currentTabMeta.tableName) &&
      `${rec.finalId} ${rec.docType === 'program-design' ? rec.title : ''} ${rec.dateText} ${rec.docType}`.toLowerCase().includes(databaseSearch.trim().toLowerCase())
  );

  return (
    <div className="space-y-4">
      <style>{`.sk-landscape-paper { display: flex; flex-direction: column; height: 100%; min-height: 100%; box-sizing: border-box; } .sk-landscape-paper > div:first-child { display: flex; flex: 1 1 auto; flex-direction: column; justify-content: space-between; min-height: 100%; } .sk-landscape-paper.sk-registry-paper > div:first-child { justify-content: flex-start; gap: 4mm; } @media print { @page { size: ${paperSpec.cssSize} ${orientation}; margin: 0; } }`}</style>

      {floatingInput.visible && (
        <input
          ref={floatingRef}
          type={floatingInput.type}
          value={floatingInput.value}
          style={{
            top: `${floatingInput.top}px`,
            left: `${floatingInput.left}px`,
            width: `${floatingInput.width}px`,
            height: `${floatingInput.height}px`,
          }}
          onChange={(e) => {
            const raw = e.target.value;
            const next =
              floatingInput.type === 'number'
                ? raw.replace(/^0+(?=\d)/, '')
                : raw;
            setFloatingInput((prev) => ({ ...prev, value: next }));
            floatingInput.onCommit(next);
          }}
          onBlur={closeFloatingInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              closeFloatingInput();
            }
          }}
          className={`fixed z-50 rounded-md border-2 border-sky-600 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 shadow-xl ring-4 ring-sky-500/20 focus:outline-none ${
            floatingInput.align === 'right' ? 'text-right' : 'text-left'
          }`} placeholder="Type here"
        />
      )}

      <SaveConfirmModal
        open={confirmSaveOpen}
        docLabel={currentTabMeta.label}
        recordTitle={getCurrentRecordTitle()}
        finalIdPreview={
          activeTab === 'program-design' ? getCurrentRecordTitle() : sheetNumber
        }
        isSaving={isSaving}
        onCancel={() => setConfirmSaveOpen(false)}
        onConfirm={() => void handleConfirmSave()}
      />

      <StatusDialog dialog={statusDialog} onClose={closeStatusDialog} />

      {isDatabaseDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 p-3 sm:p-4"
        >
          <div className="flex max-h-[90vh] w-full max-w-[1500px] min-w-0 flex-col gap-4 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-sky-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {currentTabMeta.label} Database
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsDatabaseDialogOpen(false)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="h-4 w-4" />
                <span>Close</span>
              </button>
            </div>

            <p className="text-[10px] text-slate-500">Archived records are hidden from this database list and remain retained in Supabase.</p>
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" /><input value={databaseSearch} onChange={(event) => setDatabaseSearch(event.target.value)} placeholder="Search by reference number, title, date, or form..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-sky-500 pl-9" /></div>
            <div className="overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                  <tr>
                    {activeTab !== 'program-design' && (
                      <>
                        <th className="px-3 py-2 text-left font-semibold">Document No.</th>
                        <th className="px-3 py-2 text-left font-semibold">Unique ID (UUID)</th>
                      </>
                    )}
                    <th className="px-3 py-2 text-left font-semibold">Title</th>
                    <th className="px-3 py-2 text-left font-semibold">Date</th>
                    <th className="px-3 py-2 text-left font-semibold">Created At</th>
                    <th className="px-3 py-2 text-right font-semibold">Prints</th>
                    <th className="px-3 py-2 text-right font-semibold">Downloads</th>
                    <th className="px-3 py-2 text-right font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredDbRecords.length === 0 ? (
                    <tr>
                      <td
                        colSpan={activeTab === 'program-design' ? 6 : 8}
                        className="px-3 py-6 text-center text-slate-500"
                      >
                        No saved {currentTabMeta.label} records yet.
                      </td>
                    </tr>
                  ) : (
                    filteredDbRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50">
                        {activeTab !== 'program-design' && (
                          <>
                            <td className="px-3 py-2 font-mono text-[11px] font-semibold text-sky-900">{rec.payload.sheetNumber || ''}</td>
                            <td className="px-3 py-2 font-mono text-[10px] text-slate-600 break-all">{rec.id}</td>
                          </>
                        )}
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {rec.docType === 'program-design' ? rec.title : ''}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {rec.dateText || '—'}
                        </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{rec.createdAt ? new Date(rec.createdAt).toLocaleString("en-PH", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{rec.printCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{rec.downloadCount}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingRecord(rec)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <Eye className="h-3 w-3" /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => void openEditDialog(rec)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',minHeight:30,minWidth:64,padding:'6px 10px',border:'1px solid #7dd3fc',borderRadius:6,background:'#e0f2fe',color:'#075985',fontSize:12,fontWeight:700,visibility:'visible',opacity:1,cursor:'pointer'}}
                            >
                              <Pencil className="h-3 w-3" /> Edit
                            </button>
                            <button type="button" onClick={() => setDeletingRecord(rec)} className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100">Archive</button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {viewingRecord && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 sm:p-4"
        >
          <div className="flex max-h-[92vh] w-full max-w-[min(96vw,1200px)] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-sky-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  Document Preview — {viewingRecord.docType.toUpperCase()} (
                  {viewingRecord.docType === 'program-design'
                    ? viewingRecord.title
                    : viewingRecord.finalId || 'Record'}
                  )
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <DatabaseRowOutputActions onPrint={() => handleDatabaseRowPrint(viewingRecord)} onDownload={() => handleDatabaseRowDownload(viewingRecord)} />
                <button
                  type="button"
                  onClick={() => setViewingRecord(null)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                  <span>Close</span>
                </button>
              </div>
            </div>

            <div className="min-h-0 overflow-y-auto pt-2">
              {renderRecordDocumentPreview(viewingRecord)}
            </div>
          </div>
        </div>
      )}


      {editingRecord && (
        <DatabaseRecordEditDialog
          open={true}
          title={editingRecord.title || editingRecord.docType}
          reference={editingRecord.finalId}
          value={editingRecord.raw}
          fieldGroups={BUDGET_EDIT_FIELD_GROUPS[editingRecord.tableName]}
          saving={isSavingRecordEdit}
          onClose={() => setEditingRecord(null)}
          onSave={handleConfirmEditLoad}
        />
      )}

      {deletingRecord && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div className="flex items-center gap-2">
                <Archive className="h-4 w-4 text-amber-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Archive Record
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeletingRecord(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              Are you sure you want to archive{' '}
              <strong className="text-slate-900">
                {deletingRecord.docType === 'program-design'
                  ? deletingRecord.title
                  : `${deletingRecord.finalId || 'Record'} — ${deletingRecord.title}`}
              </strong>
              ? The original document remains in Supabase, but it will be hidden from SK Desk.
            </p>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingRecord(null)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmArchiveRecord()}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PageTabs
        tabs={TABS.map(({ key, label }) => ({ key, label }))}
        activeTab={activeTab}
        onChange={handleTabChange}
      />

      <div className="grid min-w-0 grid-cols-1 items-start gap-6 2xl:grid-cols-[minmax(360px,0.82fr)_minmax(0,1.18fr)]">
        <StandardFormContainer className="no-print min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              {currentTabMeta.label}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {currentTabMeta.description}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2">
            <span className="text-[11px] text-slate-600">
              Press{' '}
              <kbd className="rounded border border-slate-300 bg-white px-1 py-[1px] font-mono text-[10px] text-slate-800">
                Enter
              </kbd>{' '}
              to save
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleNewDraft}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New</span>
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void requestSaveConfirmation()}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 transition cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isSaving ? 'Saving...' : 'Save'}</span>
              </button>
            </div>
          </div>

          {activeTab === 'program-design' && (
            <div className="rounded-md border border-sky-100 bg-slate-50 px-3 py-2">
              <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">Document ID</span>
              <span className="mt-0.5 block font-mono text-xs font-semibold text-slate-800">{sheetNumber}</span>
            </div>
          )}
          {renderFormInputs()}
        </StandardFormContainer>

        <div className="min-w-0 space-y-4">
          <StandardDocumentToolbar
            paperSize={paperSize}
            onPaperSizeChange={(next) => setPaperSize(next)}
            orientation={orientation}
            onOrientationChange={(next) => setOrientation(next)}
            onDatabase={() => {
              void (async () => {
                await loadBudgetRecordsFromSupabase();
                setIsDatabaseDialogOpen(true);
              })();
            }}
            zoom={previewZoom}
            onZoomChange={setPreviewZoom}
          />

          <div className="flex items-center justify-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <button type="button" onClick={() => setPreviewManualRefreshKey((value) => value + 1)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700" aria-label="Refresh document preview" title="Refresh document preview">↻ Refresh</button>
            <button
              type="button"
              onClick={() => setPreviewPageIndex((current) => Math.max(0, current - 1))}
              disabled={previewPageIndex <= 0 || previewPageImages.length === 0}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              &lt; Previous
            </button>
            <span className="min-w-[90px] text-center text-xs text-slate-600">
              Page {previewPageImages.length ? previewPageIndex + 1 : 0} of {previewPageImages.length}
            </span>
            <button
              type="button"
              onClick={() => setPreviewPageIndex((current) => Math.min(previewPageImages.length - 1, current + 1))}
              disabled={previewPageIndex >= previewPageImages.length - 1 || previewPageImages.length === 0}
              className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next &gt;
            </button>
          </div>

          <div ref={budgetPreviewViewportRef} className="min-w-0 overflow-auto rounded-none border-0 bg-transparent p-0">
            {previewPageImages.length > 0 ? (
              <div
                className="mx-auto origin-top"
                style={{
                  width: `${budgetPreviewWidthPx}px`,
                  height: `${budgetPreviewHeightPx}px`,
                }}
              >
                <img
                  src={previewPageImages[Math.min(previewPageIndex, previewPageImages.length - 1)]}
                  alt={`Budget document page ${previewPageIndex + 1}`}
                  draggable={false}
                  className="block select-none bg-white shadow-lg ring-1 ring-slate-900/10"
                  style={{
                    width: `${budgetPreviewWidthPx}px`,
                    height: `${budgetPreviewHeightPx}px`,
                    objectFit: 'fill',
                    userSelect: 'none',
                    WebkitUserDrag: 'none',
                  } as React.CSSProperties}
                />
              </div>
            ) : (
              <div
                className="mx-auto flex items-center justify-center bg-white text-xs text-slate-500 shadow-lg ring-1 ring-slate-900/10"
                style={{
                  width: `${budgetPreviewWidthPx || pageWidthMm * budgetPreviewCssPixelsPerMm}px`,
                  height: `${budgetPreviewHeightPx || pageMinHeightMm * budgetPreviewCssPixelsPerMm}px`,
                }}
              >
                Preparing document preview...
              </div>
            )}
          </div>

          {/* Keep the paginated image renderer off-screen for print-ready page images.
              Its refresh key updates the print snapshot without interrupting the live preview. */}
          <div
            aria-hidden="true"
            className="pointer-events-none"
            style={{
              position: 'absolute',
              left: '-100000px',
              top: 0,
              width: `${pageWidthMm}mm`,
            }}
          >
            <StandardDocumentPreview
              key={`${activeTab}-${paperSize}-${orientation}-print`}
              paperWidthMm={pageWidthMm}
              paperHeightMm={pageMinHeightMm}
              marginMm={12}
              zoom={100}
              refreshKey={`${previewManualRefreshKey}:${JSON.stringify(buildCurrentDraftSnapshot())}`}
              onPagesChange={handlePreviewPagesChange}
            >
              <div className={`sk-document-paper w-full min-w-0 bg-white text-slate-900 ${orientation === 'landscape' ? 'sk-landscape-paper' : ''} ${activeTab === 'registries' && orientation === 'landscape' ? 'sk-registry-paper' : ''}`}>
                {renderPaperSheetContent(12)}
              </div>
            </StandardDocumentPreview>
          </div>

          <div
              ref={sheetRef}
              aria-hidden="true"
              style={{
                position: 'fixed',
                left: '-10000px',
                top: '0',
                zIndex: -1,
                width: `${pageWidthMm}mm`,
                minHeight: `${pageMinHeightMm}mm`,
                height: orientation === 'landscape' ? `${pageMinHeightMm}mm` : undefined,
                padding: '12mm',
              }}
              className={`sk-document-paper mx-auto bg-white text-slate-900 shadow-lg ring-1 ring-slate-900/10 print:hidden ${orientation === 'landscape' ? 'sk-landscape-paper' : ''} ${activeTab === 'registries' && orientation === 'landscape' ? 'sk-registry-paper' : ''}`}
            >
              {renderPaperSheetContent()}
            </div>

        </div>
      </div>
    </div>
  );
}
