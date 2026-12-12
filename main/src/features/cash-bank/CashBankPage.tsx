import { StandardEntryAccordion } from '../../components/ui/StandardEntryAccordion';
import DatabaseRecordEditDialog from '../../components/ui/DatabaseRecordEditDialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Database,
  Save,
  Eye,
  Pencil,
  Search,
  X,
  Download,
  RefreshCw,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { PageTabs } from '../../components/ui/PageTabs';
import { GeneratedNumberField } from '../../components/ui/GeneratedNumberField';
import { StandardDocumentToolbar } from '../../components/ui/StandardDocumentToolbar';
import { capturePaginatedDocumentPages } from '../../components/ui/StandardDocumentPreview';
import { StandardPreviewPages } from '../../components/ui/StandardPreviewPages';
import { StandardDocumentPreview } from '../../components/ui/StandardDocumentPreview';
import { printPreviewPages } from '../../lib/printPreview';
import { NumericDraftInput, PHILIPPINE_BANK_OPTIONS, StandardFormContainer } from '../../components/ui/FormControls';
import { SaveConfirmModal } from '../../components/ui/SaveConfirmModal';
import {
  StatusDialog,
  StatusDialogState,
  INITIAL_STATUS_DIALOG,
} from '../../components/ui/StatusDialog';
import { useEnterToSave } from '../../hooks/useEnterToSave';
import { ShimmerBlock } from '../../components/ui/SkeletonLoading';
import { supabase } from '../../lib/supabaseConnection';
import { setDatabaseRecordArchived } from '../../lib/databaseArchive';
import { logArchiveActivity } from '../../lib/archiveActivity';
import { incrementDocumentUsage } from '../../lib/documentLifecycle';
import { DatabaseRowOutputActions } from '../../components/ui/DatabaseRowOutputActions';
import { outputSavedRecord, downloadPreviewPagesAsPdf } from '../../lib/savedRecordOutput';
import { runSingleFlight } from '../../lib/operationGuard';
import { useAuth } from '../../hooks/useAuth';
import { SkSystemProvider, useOptionalSkSystem, useSkSystem } from '../../hooks/useSkSystem';

type CashBankTabKey = 'rcrd' | 'rcb' | 'checks' | 'recon';
type PaperSizeKey = 'a4' | 'letter' | 'legal';
type PaperOrientation = 'portrait' | 'landscape';
type SavedTableName =
  | 'cash_registers'
  | 'check_logbook_entries'
  | 'bank_reconciliation_statements';

const CASH_BANK_EDIT_FIELD_GROUPS: Record<SavedTableName, string[][]> = {
  cash_registers: [['barangay', 'city'], ['province', 'fund'], ['totals_brought_forward'], ['entries'], ['prepared_date']],
  check_logbook_entries: [['barangay', 'city'], ['province'], ['entry_date'], ['check_number'], ['particulars'], ['payee_name'], ['payee_signature_ref', 'payee_date_received'], ['authorized_rep_name'], ['authorized_rep_signature_ref', 'authorized_rep_date_received']],
  bank_reconciliation_statements: [['statement_month'], ['barangay', 'bank_name'], ['city', 'branch'], ['province', 'current_account_number'], ['unadjusted_rcb_balance', 'unadjusted_bank_balance'], ['reconciling_items'], ['prepared_date'], ['approved_by_name', 'approved_date']],
};

type NumericField = number;

interface CommonFields {
  barangay: string;
  city: string;
  province: string;
  treasurer: string;
  preparedBy: string;
  preparedDate: string;
  fund: string;
  sheetNumber: string;
}

interface RcrdEntry {
  id: string;
  date: string;
  reference: string;
  payor: string;
  particulars: string;
  receipt: NumericField;
  deposit: NumericField;
  balance: NumericField;
  directDeposit: NumericField;
  subsidyBarangay: NumericField;
  grantSpecific: NumericField;
  grantNonSpecific: NumericField;
  refundAdvance: NumericField;
  others: NumericField;
}

interface RcbEntry {
  id: string;
  date: string;
  reference: string;
  payee: string;
  particulars: string;
  deposit: NumericField;
  withdrawal: NumericField;
  balance: NumericField;
  training: NumericField;
  officeSupplies: NumericField;
  travelling: NumericField;
  water: NumericField;
  electricity: NumericField;
  membership: NumericField;
  semiExpendable: NumericField;
  otherSupplies: NumericField;
  ictEquipment: NumericField;
  officeEquipment: NumericField;
  otherStructures: NumericField;
  advancesOfficials: NumericField;
  advancesTreasurer: NumericField;
  others: NumericField;
  vat: NumericField;
  ewt: NumericField;
}

interface CheckEntry {
  id: string;
  date: string;
  checkNumber: string;
  particulars: string;
  payee: string;
  payeeSignature: string;
  payeeDateReceived: string;
  representative: string;
  representativeSignature: string;
  representativeDateReceived: string;
  status: string;
}

interface ReconLine {
  id: string;
  label: string;
  kind: 'section' | 'entry' | 'total';
  rcb: number;
  bank: number;
  comment: string;
}

interface ReconFields {
  statementMonth: string;
  bankName: string;
  branch: string;
  accountNumber: string;
  unadjustedRcb: number;
  unadjustedBank: number;
  approvedBy: string;
  approvedDate: string;
}

interface CashBankSnapshot {
  tab: CashBankTabKey;
  id: string;
  paperSize: PaperSizeKey;
  orientation: PaperOrientation;
  common: CommonFields;
  rcrdSheetNumber: string;
  rcbSheetNumber: string;
  rcrdOpening: number;
  rcrdRows: RcrdEntry[];
  rcbOpening: number;
  rcbRows: RcbEntry[];
  checkRows: CheckEntry[];
  recon: ReconFields;
  reconRows: ReconLine[];
}

interface SavedRecord {
  id: string;
  tableName: SavedTableName;
  finalId: string;
  title: string;
  dateText: string;
  raw: Record<string, unknown>;
  createdAt: string;
  isArchived: boolean;
  printCount: number;
  downloadCount: number;
}

interface ColumnConfig {
  key: keyof RcrdEntry;
  label: string;
  width: string;
  numeric?: boolean;
}

interface RcbColumnConfig {
  key: keyof RcbEntry;
  label: string;
  width: string;
  numeric?: boolean;
}

const PAPER_DIMENSIONS: Record<
  PaperSizeKey,
  { label: string; widthMm: number; heightMm: number }
> = {
  a4: { label: 'A4 (210 × 297 mm)', widthMm: 210, heightMm: 297 },
  letter: { label: 'Short / Letter (8.5 × 11 in)', widthMm: 215.9, heightMm: 279.4 },
  legal: { label: 'Long / Legal (8.5 × 14 in)', widthMm: 215.9, heightMm: 355.6 },
};

const TABS: { key: CashBankTabKey; label: string; description: string; tableName: SavedTableName }[] = [
  {
    key: 'rcrd',
    tableName: 'cash_registers',
    label: 'RCRD',
    description: 'Register of Cash Receipts, Deposits and Other Related Financial Transactions',
  },
  {
    key: 'rcb',
    tableName: 'cash_registers',
    label: 'RCB',
    description: 'Register of Cash in Bank and Other Related Financial Transactions',
  },
  {
    key: 'checks',
    tableName: 'check_logbook_entries',
    label: 'Check Logbook',
    description: 'Logbook of checks issued and cancelled',
  },
  {
    key: 'recon',
    tableName: 'bank_reconciliation_statements',
    label: 'Bank Reconciliation',
    description: 'Monthly bank statement versus book balance reconciliation',
  },
];

const RCRD_COLUMNS: ColumnConfig[] = [
  { key: 'date', label: 'Date', width: '7%' },
  { key: 'reference', label: 'Reference', width: '7%' },
  { key: 'payor', label: 'Name of Payor', width: '9%' },
  { key: 'particulars', label: 'Particulars', width: '18%' },
  { key: 'receipt', label: 'Receipt', width: '6%', numeric: true },
  { key: 'deposit', label: 'Deposit', width: '6%', numeric: true },
  { key: 'balance', label: 'Balance', width: '7%', numeric: true },
  { key: 'directDeposit', label: 'Direct Deposit', width: '6%', numeric: true },
  { key: 'subsidyBarangay', label: 'Subsidy from Barangay', width: '7%', numeric: true },
  { key: 'grantSpecific', label: 'With Specific Purpose', width: '7%', numeric: true },
  { key: 'grantNonSpecific', label: 'Without Specific Purpose', width: '7%', numeric: true },
  { key: 'refundAdvance', label: 'Refund of Cash Advances', width: '7%', numeric: true },
  { key: 'others', label: 'Others', width: '6%', numeric: true },
];

const RCB_COLUMNS: RcbColumnConfig[] = [
  { key: 'date', label: 'Date', width: '5%' },
  { key: 'reference', label: 'Reference', width: '5%' },
  { key: 'payee', label: 'Name of Payee', width: '7%' },
  { key: 'particulars', label: 'Particulars', width: '10%' },
  { key: 'deposit', label: 'Deposit', width: '3.5%', numeric: true },
  { key: 'withdrawal', label: 'Withdrawal', width: '3.5%', numeric: true },
  { key: 'balance', label: 'Balance', width: '3.5%', numeric: true },
  { key: 'training', label: 'Training Expenses', width: '3.5%', numeric: true },
  { key: 'officeSupplies', label: 'Office Supplies Expenses', width: '3.5%', numeric: true },
  { key: 'travelling', label: 'Travelling Expenses', width: '3.5%', numeric: true },
  { key: 'water', label: 'Water Expenses', width: '3.5%', numeric: true },
  { key: 'electricity', label: 'Electricity Expenses', width: '3.5%', numeric: true },
  { key: 'membership', label: 'Membership Dues and Contribution to Organization Expenses', width: '3.5%', numeric: true },
  { key: 'semiExpendable', label: 'Semi-Expendable Property Expenses', width: '3.5%', numeric: true },
  { key: 'otherSupplies', label: 'Other Supplies and Materials Expenses', width: '3.5%', numeric: true },
  { key: 'ictEquipment', label: 'ICT Equipment', width: '4%', numeric: true },
  { key: 'officeEquipment', label: 'Office Equipment', width: '4%', numeric: true },
  { key: 'otherStructures', label: 'Other Structures', width: '4%', numeric: true },
  { key: 'advancesOfficials', label: 'Advances to SK Officials', width: '4%', numeric: true },
  { key: 'advancesTreasurer', label: 'Advances to SK Treasurer', width: '4%', numeric: true },
  { key: 'others', label: 'Others', width: '4%', numeric: true },
  { key: 'vat', label: 'VAT', width: '5.25%', numeric: true },
  { key: 'ewt', label: 'EWT', width: '5.25%', numeric: true },
];

const makeId = () => crypto.randomUUID();
const toNumber = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};
const formatMoney = (value: number) =>
  value
    ? value.toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
    : '—';
const hasText = (value: string) => Boolean(value.trim());
const todayIso = () => new Date().toISOString().slice(0, 10);
const withMinimumBlankRows = <T,>(rows: T[], minimum: number): (T | null)[] => [
  ...rows,
  ...Array.from({ length: Math.max(0, minimum - rows.length) }, () => null),
];

function makeRcrdEntry(): RcrdEntry {
  return {
    id: makeId(), date: '', reference: '', payor: '', particulars: '',
    receipt: 0, deposit: 0, balance: 0, directDeposit: 0, subsidyBarangay: 0,
    grantSpecific: 0, grantNonSpecific: 0, refundAdvance: 0, others: 0,
  };
}

function makeRcbEntry(): RcbEntry {
  return {
    id: makeId(), date: '', reference: '', payee: '', particulars: '',
    deposit: 0, withdrawal: 0, balance: 0, training: 0, officeSupplies: 0, travelling: 0,
    water: 0, electricity: 0, membership: 0, semiExpendable: 0,
    otherSupplies: 0, ictEquipment: 0, officeEquipment: 0, otherStructures: 0,
    advancesOfficials: 0, advancesTreasurer: 0, others: 0, vat: 0, ewt: 0,
  };
}

function makeCheckEntry(): CheckEntry {
  return {
    id: makeId(), date: '', checkNumber: '', particulars: '', payee: '',
    payeeSignature: '', payeeDateReceived: '', representative: '',
    representativeSignature: '', representativeDateReceived: '', status: 'issued',
  };
}

function makeReconRows(): ReconLine[] {
  const rows: Omit<ReconLine, 'id'>[] = [
    { label: 'Check Issued not taken up:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'In the Books', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'By the Bank', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Check Issued Overstated:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'In the Books', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'By the Bank', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Check Issued Understated:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'In the Books', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'By the Bank', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Deposits not taken up:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'In the Books', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'By the Bank', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Deposits Overstated:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'In the Books', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'By the Bank', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Deposit Understated:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'In the Books', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'By the Bank', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Bank Debit/Credit Memos, Not taken up in the books:', kind: 'section', rcb: 0, bank: 0, comment: '' },
    { label: 'Debit Memo', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Credit Memo', kind: 'entry', rcb: 0, bank: 0, comment: '' },
    { label: 'Other Reconciling Items', kind: 'entry', rcb: 0, bank: 0, comment: '' },
  ];
  return rows.map((row) => ({ ...row, id: makeId() }));
}

function normalizeReconRows(savedRows: ReconLine[] | undefined): ReconLine[] {
  const fixedRows = makeReconRows();
  if (!Array.isArray(savedRows) || savedRows.length === 0) return fixedRows;
  return fixedRows.map((row, index) => {
    const saved = savedRows[index];
    if (row.kind !== 'entry' || saved?.kind !== 'entry') return row;
    return {
      ...row,
      id: saved.id || row.id,
      rcb: toNumber(saved.rcb),
      bank: toNumber(saved.bank),
      comment: String(saved.comment || ''),
    };
  });
}

function moneySum<T extends Record<string, unknown>>(rows: T[], key: keyof T): number {
  return rows.reduce((sum, row) => sum + toNumber(row[key]), 0);
}

function emptyCommon(): CommonFields {
  return {
    barangay: 'Kauswagan',
    city: 'Cagayan de Oro City',
    province: 'Misamis Oriental',
    treasurer: 'JAN MACKENXIE B. NAVARRO',
    preparedBy: '',
    preparedDate: todayIso(),
    fund: 'General Fund',
    sheetNumber: `${new Date().getFullYear()}-001`,
  };
}

function emptyRecon(): ReconFields {
  return {
    statementMonth: todayIso().slice(0, 7) + '-01',
    bankName: '',
    branch: '',
    accountNumber: '',
    unadjustedRcb: 0,
    unadjustedBank: 0,
    approvedBy: 'HON. RANCE EMIL D. ACHACOSO',
    approvedDate: '',
  };
}

function safeJsonArray<T>(value: unknown, fallback: T[]): T[] {
  return Array.isArray(value) ? (value as T[]) : fallback;
}

function titleForTab(tab: CashBankTabKey): string {
  if (tab === 'rcrd') return 'REGISTER OF CASH RECEIPTS, DEPOSITS AND OTHER RELATED FINANCIAL TRANSACTIONS';
  if (tab === 'rcb') return 'REGISTER OF CASH IN BANK AND OTHER RELATED FINANCIAL TRANSACTIONS';
  if (tab === 'checks') return 'LOGBOOK OF CHECKS ISSUED AND CANCELLED';
  return 'BANK RECONCILIATION STATEMENT';
}

function displayDate(value: string): string {
  if (!value) return '';
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString('en-PH', {
    year: 'numeric', month: 'long', day: 'numeric',
  });
}

interface CashBankDashboardPreviewProps {
  dashboardPreviewRecordId?: string;
  dashboardPreviewTableName?: SavedTableName;
}

export function CashBankPage(props: CashBankDashboardPreviewProps = {}) {
  const existingSystem = useOptionalSkSystem();

  if (existingSystem) {
    return <CashBankPageContent {...props} />;
  }

  // Notification/activity previews can mount this page outside the main app
  // provider. Supply a lightweight local context rather than crashing.
  return (
    <SkSystemProvider enableRealtime={false}>
      <CashBankPageContent {...props} />
    </SkSystemProvider>
  );
}

function CashBankPageContent({
  dashboardPreviewRecordId,
  dashboardPreviewTableName,
}: CashBankDashboardPreviewProps = {}) {
  const { committee } = useSkSystem();
  const { user } = useAuth();
  const currentTreasurerName = committee.skTreasurer.trim() || 'JAN MACKENXIE B. NAVARRO';
  const [activeTab, setActiveTab] = useState<CashBankTabKey>('rcrd');
  const [paperSize, setPaperSize] = useState<PaperSizeKey>('a4');
  const [orientation, setOrientation] = useState<PaperOrientation>('landscape');
  const [previewZoom, setPreviewZoom] = useState(100);
  const [currentId, setCurrentId] = useState<string>(makeId);
  const autosaveReadyRef = useRef('');
  const skipAutosaveRef = useRef(false);
  const [common, setCommon] = useState<CommonFields>(emptyCommon);
  const [rcrdSheetNumber, setRcrdSheetNumber] = useState(() => emptyCommon().sheetNumber);
  const [rcbSheetNumber, setRcbSheetNumber] = useState(() => emptyCommon().sheetNumber);
  const [rcrdOpening, setRcrdOpening] = useState(0);
  const [rcrdRows, setRcrdRows] = useState<RcrdEntry[]>(() => [makeRcrdEntry()]);
  const [rcbOpening, setRcbOpening] = useState(0);
  const [rcbRows, setRcbRows] = useState<RcbEntry[]>(() => [makeRcbEntry()]);
  const [checkRows, setCheckRows] = useState<CheckEntry[]>(() => [makeCheckEntry()]);
  const [recon, setRecon] = useState<ReconFields>(emptyRecon);
  const [reconRows, setReconRows] = useState<ReconLine[]>(makeReconRows);

  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isDatabaseDialogOpen, setIsDatabaseDialogOpen] = useState(false);
  const [isLoadingDatabase, setIsLoadingDatabase] = useState(false);
  const [savedRecords, setSavedRecords] = useState<SavedRecord[]>([]);
  const loadedDatabaseKeysRef = useRef<Set<string>>(new Set());
  const loadingDatabaseKeysRef = useRef<Set<string>>(new Set());
  const [dashboardPreviewSnapshot, setDashboardPreviewSnapshot] = useState<CashBankSnapshot | null>(null);
  const [dashboardPreviewLoading, setDashboardPreviewLoading] = useState(Boolean(dashboardPreviewRecordId));
  const [dashboardPreviewError, setDashboardPreviewError] = useState<string | null>(null);

  const [databaseSearch, setDatabaseSearch] = useState('');
  const [viewingRecord, setViewingRecord] = useState<SavedRecord | null>(null);
  const [deletingRecord, setDeletingRecord] = useState<SavedRecord | null>(null);
  const [editingRecord, setEditingRecord] = useState<SavedRecord | null>(null);
  const [isSavingRecordEdit, setIsSavingRecordEdit] = useState(false);
  const [pendingLoadRecord, setPendingLoadRecord] = useState<SavedRecord | null>(null);
  const [statusDialog, setStatusDialog] = useState<StatusDialogState>(INITIAL_STATUS_DIALOG);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const [isPreviewRendering, setIsPreviewRendering] = useState(true);

  useEffect(() => {
    setCommon((previous) => ({
      ...previous,
      treasurer: currentTreasurerName,
      preparedBy: currentTreasurerName,
    }));
  }, [currentTreasurerName]);

  const currentTabMeta = TABS.find((tab) => tab.key === activeTab) ?? TABS[0];
  const activeSavedRecord = savedRecords.find((record) => record.id === currentId && (activeTab === 'rcrd' || activeTab === 'rcb' ? record.tableName === 'cash_registers' : activeTab === 'checks' ? record.tableName === 'check_logbook_entries' : record.tableName === 'bank_reconciliation_statements'));
  const activeUsageRecords = activeTab === 'checks'
    ? checkRows.filter((row) => [row.date, row.checkNumber, row.particulars, row.payee].some(hasText)).map((row) => savedRecords.find((record) => record.id === row.id && record.tableName === 'check_logbook_entries')).filter((record): record is SavedRecord => Boolean(record))
    : activeSavedRecord ? [activeSavedRecord] : [];
  const canUseDocumentActions = activeUsageRecords.length > 0 && (activeTab !== 'checks' || activeUsageRecords.length === checkRows.filter((row) => [row.date, row.checkNumber, row.particulars, row.payee].some(hasText)).length);
  const pageWidthMm =
    orientation === 'portrait'
      ? PAPER_DIMENSIONS[paperSize].widthMm
      : PAPER_DIMENSIONS[paperSize].heightMm;
  const pageHeightMm =
    orientation === 'portrait'
      ? PAPER_DIMENSIONS[paperSize].heightMm
      : PAPER_DIMENSIONS[paperSize].widthMm;
  const cssPixelsPerMm = 96 / 25.4;
  const basePageWidth = pageWidthMm * cssPixelsPerMm;
  const basePageHeight = pageHeightMm * cssPixelsPerMm;

  const showStatus = useCallback(
    (type: StatusDialogState['type'], title: string, message: string, detail?: string) => {
      setStatusDialog({ open: true, type, title, message, detail });
    },
    []
  );
  const closeStatusDialog = useCallback(() => {
    setStatusDialog((previous) => ({ ...previous, open: false, hideButtons: false }));
  }, []);

  const activeSheetNumber = activeTab === 'rcrd' ? rcrdSheetNumber : rcbSheetNumber;

  const currentSnapshot: CashBankSnapshot = useMemo(() => ({
    tab: activeTab,
    id: currentId,
    paperSize,
    orientation,
    common: { ...common, sheetNumber: activeTab === 'rcrd' ? rcrdSheetNumber : rcbSheetNumber },
    rcrdSheetNumber,
    rcbSheetNumber,
    rcrdOpening,
    rcrdRows,
    rcbOpening,
    rcbRows,
    checkRows,
    recon,
    reconRows,
  }), [activeTab, currentId, paperSize, orientation, common, rcrdSheetNumber, rcbSheetNumber, rcrdOpening, rcrdRows, rcbOpening, rcbRows, checkRows, recon, reconRows]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof window.setTimeout> | undefined;
    const renderPages = async () => {
      const source = sheetRef.current;
      if (!source) return;
      setIsPreviewRendering(true);
      try {
        const pages = await capturePaginatedDocumentPages(source, pageWidthMm, pageHeightMm, activeTab === 'recon' ? 15 : 8);
        if (!disposed) {
          setPreviewPages(pages);
        }
      } catch (error) {
        console.error('Could not paginate the Cash & Bank preview:', error);
        if (!disposed) {
          setPreviewPages([]);
        }
      } finally {
        if (!disposed) setIsPreviewRendering(false);
      }
    };
    timer = window.setTimeout(() => void renderPages(), 220);
    window.addEventListener('skdesk:refresh-document-preview', renderPages);
    return () => { disposed = true; window.removeEventListener('skdesk:refresh-document-preview', renderPages); if (timer) window.clearTimeout(timer); };
  }, [currentSnapshot, pageWidthMm, pageHeightMm, activeTab]);

  const autosaveKey = user?.id ? `sk_cash_bank_autosave_v1_${user.id}` : '';
  useEffect(() => {
    if (!autosaveKey || autosaveReadyRef.current === autosaveKey) return;
    autosaveReadyRef.current = autosaveKey;
    try {
      const raw = localStorage.getItem(autosaveKey);
      if (!raw) return;
      const draft = JSON.parse(raw) as Partial<CashBankSnapshot>;
      if (!draft.tab || !draft.id) return;
      skipAutosaveRef.current = true;
      setActiveTab(draft.tab);
      setCurrentId(draft.id);
      if (draft.paperSize) setPaperSize(draft.paperSize);
      if (draft.orientation) setOrientation(draft.orientation);
      if (draft.common) setCommon({ ...emptyCommon(), ...draft.common });
      if (draft.rcrdSheetNumber) setRcrdSheetNumber(draft.rcrdSheetNumber);
      if (draft.rcbSheetNumber) setRcbSheetNumber(draft.rcbSheetNumber);
      if (Number.isFinite(draft.rcrdOpening)) setRcrdOpening(Number(draft.rcrdOpening));
      if (draft.rcrdRows?.length) setRcrdRows(draft.rcrdRows);
      if (Number.isFinite(draft.rcbOpening)) setRcbOpening(Number(draft.rcbOpening));
      if (draft.rcbRows?.length) setRcbRows(draft.rcbRows);
      if (draft.checkRows?.length) setCheckRows(draft.checkRows);
      if (draft.recon) setRecon({ ...emptyRecon(), ...draft.recon });
      if (draft.reconRows?.length) setReconRows(normalizeReconRows(draft.reconRows));
    } catch (error) {
      console.warn('Could not recover the Cash & Bank draft:', error);
    }
  }, [autosaveKey]);

  useEffect(() => {
    if (!autosaveKey || autosaveReadyRef.current !== autosaveKey) return;
    if (skipAutosaveRef.current) {
      skipAutosaveRef.current = false;
      return;
    }
    const writeDraft = () => {
      try {
        localStorage.setItem(autosaveKey, JSON.stringify({ ...currentSnapshot, savedAt: new Date().toISOString() }));
      } catch (error) {
        console.warn('Could not save the Cash & Bank recovery draft:', error);
      }
    };
    writeDraft();
    window.addEventListener('pagehide', writeDraft);
    return () => window.removeEventListener('pagehide', writeDraft);
  }, [autosaveKey, currentSnapshot]);

  const currentRecordTitle = useMemo(() => {
    if (activeTab === 'rcrd') return `${common.fund || 'Cash Receipts'} — ${rcrdSheetNumber}`;
    if (activeTab === 'rcb') return `${common.fund || 'Cash in Bank'} — ${rcbSheetNumber}`;
    if (activeTab === 'checks') {
      const populated = checkRows.find((row) => hasText(row.checkNumber) || hasText(row.payee));
      return populated ? `${populated.checkNumber || 'Check'} — ${populated.payee || populated.particulars}` : 'Check Logbook';
    }
    return `${recon.bankName || 'Bank'} — ${recon.statementMonth}`;
  }, [activeTab, common.fund, rcrdSheetNumber, rcbSheetNumber, checkRows, recon.bankName, recon.statementMonth]);

  const currentFinalId = activeTab === 'checks'
    ? checkRows.find((row) => hasText(row.checkNumber))?.checkNumber || 'Check Logbook'
    : activeTab === 'recon'
      ? recon.statementMonth
      : activeSheetNumber;

  const setCommonField = <K extends keyof CommonFields>(key: K, value: CommonFields[K]) => {
    setCommon((previous) => ({ ...previous, [key]: value }));
  };

  const setReconField = <K extends keyof ReconFields>(key: K, value: ReconFields[K]) => {
    setRecon((previous) => ({ ...previous, [key]: value }));
  };

  const updateRcrd = <K extends keyof RcrdEntry>(id: string, key: K, value: RcrdEntry[K]) => {
    setRcrdRows((previous) => previous.map((row) => row.id === id ? { ...row, [key]: value } : row));
  };
  const updateRcb = <K extends keyof RcbEntry>(id: string, key: K, value: RcbEntry[K]) => {
    setRcbRows((previous) => previous.map((row) => row.id === id ? { ...row, [key]: value } : row));
  };
  const updateCheck = <K extends keyof CheckEntry>(id: string, key: K, value: CheckEntry[K]) => {
    setCheckRows((previous) => previous.map((row) => row.id === id ? { ...row, [key]: value } : row));
  };
  const updateReconLine = <K extends keyof ReconLine>(id: string, key: K, value: ReconLine[K]) => {
    setReconRows((previous) => previous.map((row) => row.id === id ? { ...row, [key]: value } : row));
  };

  const resetCurrentForm = () => {
    setCurrentId(makeId());
    setCommon({ ...emptyCommon(), treasurer: currentTreasurerName, preparedBy: currentTreasurerName });
    if (activeTab === 'rcrd') {
      setRcrdSheetNumber(emptyCommon().sheetNumber);
      setRcrdOpening(0);
      setRcrdRows([makeRcrdEntry()]);
    } else if (activeTab === 'rcb') {
      setRcbSheetNumber(emptyCommon().sheetNumber);
      setRcbOpening(0);
      setRcbRows([makeRcbEntry()]);
    } else if (activeTab === 'checks') {
      setCheckRows([makeCheckEntry()]);
    } else {
      setRecon(emptyRecon());
      setReconRows(makeReconRows());
    }
    setPreviewZoom(100);
  };

  const loadDatabaseRecords = useCallback(async (force = false) => {
    const cacheKey = activeTab;
    if (!force && loadedDatabaseKeysRef.current.has(cacheKey)) return;
    if (loadingDatabaseKeysRef.current.has(cacheKey)) return;
    loadingDatabaseKeysRef.current.add(cacheKey);
    setIsLoadingDatabase(true);
    try {
      const db = supabase as any;
      let result: { data: Record<string, unknown>[] | null; error: { message: string } | null };
      if (activeTab === 'rcrd' || activeTab === 'rcb') {
        result = await db.from('cash_registers').select('*').eq('register_type', activeTab).order('created_at', { ascending: false }).limit(200);
      } else if (activeTab === 'checks') {
        result = await db.from('check_logbook_entries').select('*').order('entry_date', { ascending: false }).limit(200);
      } else {
        result = await db.from('bank_reconciliation_statements').select('*').order('statement_month', { ascending: false }).limit(200);
      }
      if (result.error) throw new Error(result.error.message);

      const mapped: SavedRecord[] = (result.data ?? []).map((row) => {
        if (activeTab === 'rcrd' || activeTab === 'rcb') {
          return {
            id: String(row.id),
            tableName: 'cash_registers',
            finalId: String(row.sheet_number || ''),
            title: `${String(row.fund || 'Fund')} — ${activeTab.toUpperCase()}`,
            dateText: String(row.prepared_date || row.created_at || ''),
            createdAt: String(row.created_at ?? ''),
            raw: row,
            isArchived: Boolean(row.is_archived),
            printCount: Number(row.print_count ?? 0), downloadCount: Number(row.download_count ?? 0),
          };
        }
        if (activeTab === 'checks') {
          return {
            id: String(row.id),
            tableName: 'check_logbook_entries',
            finalId: String(row.check_number || ''),
            title: `${String(row.payee_name || 'Unassigned Payee')} — ${String(row.particulars || 'Check entry')}`,
            dateText: String(row.entry_date || ''),
            createdAt: String(row.created_at ?? ''),
            raw: row,
            isArchived: Boolean(row.is_archived),
            printCount: Number(row.print_count ?? 0), downloadCount: Number(row.download_count ?? 0),
          };
        }
        return {
          id: String(row.id),
          tableName: 'bank_reconciliation_statements',
          finalId: String(row.statement_month || ''),
          title: `${String(row.bank_name || 'Bank')} — ${String(row.branch || 'Statement')}`,
          dateText: String(row.statement_month || ''),
          createdAt: String(row.created_at ?? ''),
          raw: row,
          isArchived: Boolean(row.is_archived),
          printCount: Number(row.print_count ?? 0), downloadCount: Number(row.download_count ?? 0),
        };
      });
      setSavedRecords(mapped);
      loadedDatabaseKeysRef.current.add(cacheKey);
    } catch (error) {
      showStatus('error', 'Database Load Failed', 'Unable to load Cash & Bank records from Supabase.', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      loadingDatabaseKeysRef.current.delete(cacheKey);
      setIsLoadingDatabase(false);
    }
  }, [activeTab, showStatus]);

  const openDatabase = () => {
    // Show the dialog immediately; use cached rows on repeat opens and fetch
    // only the first time this tab is opened.
    setDatabaseSearch('');
    setIsDatabaseDialogOpen(true);
    void loadDatabaseRecords();
  };

  const buildCashRegisterRow = async () => {
    const authResult = await supabase.auth.getUser();
    const actor = authResult.data.user?.email || authResult.data.user?.id || null;
    const rows = activeTab === 'rcrd' ? rcrdRows : rcbRows;
    const entries = rows.filter((row) =>
      Object.entries(row).some(([key, value]) => key !== 'id' && (typeof value === 'string' ? value.trim() !== '' : toNumber(value) !== 0))
    );
    const isRcrd = activeTab === 'rcrd';
    const moneyKeys = isRcrd
      ? ['receipt', 'deposit', 'directDeposit', 'subsidyBarangay', 'grantSpecific', 'grantNonSpecific', 'refundAdvance', 'others']
      : ['deposit', 'withdrawal', 'training', 'officeSupplies', 'travelling', 'water', 'electricity', 'membership', 'semiExpendable', 'otherSupplies', 'ictEquipment', 'officeEquipment', 'otherStructures', 'advancesOfficials', 'advancesTreasurer', 'others', 'vat', 'ewt'];
    const totalByKey: Record<string, number> = {};
    for (const key of moneyKeys) {
      totalByKey[key] = entries.reduce((sum, row) => sum + toNumber((row as unknown as Record<string, unknown>)[key]), 0);
    }
    const opening = isRcrd ? rcrdOpening : rcbOpening;
    const closing = isRcrd
      ? opening + totalByKey.receipt - totalByKey.deposit
      : opening + totalByKey.deposit - totalByKey.withdrawal;
    return {
      id: currentId,
      register_type: activeTab,
      sheet_number: activeSheetNumber || `${new Date().getFullYear()}-001`,
      fund: common.fund || null,
      barangay: common.barangay || 'Kauswagan',
      city: common.city || 'Cagayan de Oro City',
      province: common.province || 'Misamis Oriental',
      sk_treasurer_name: currentTreasurerName || null,
      breakdown_columns: (isRcrd ? RCRD_COLUMNS : RCB_COLUMNS).map(({ key, label }) => ({ key, label })),
      totals_brought_forward: { opening_balance: opening },
      entries,
      totals_for_quarter: totalByKey,
      totals_carried_forward: { closing_balance: closing },
      prepared_by_name: currentTreasurerName || null,
      prepared_date: common.preparedDate || null,
      created_by: actor,
    };
  };

  const saveCurrentRecord = () => runSingleFlight(`save:${currentTabMeta.tableName}:${currentId}`, async () => {
    setIsSaving(true);
    try {
      const db = supabase as any;
      if (activeTab === 'rcrd' || activeTab === 'rcb') {
        const payload = await buildCashRegisterRow();
        const { error } = await db.from('cash_registers').upsert(payload, { onConflict: 'id' });
        if (error) throw new Error(error.message);
      } else if (activeTab === 'checks') {
        const populated = checkRows.filter((row) =>
          [row.date, row.checkNumber, row.particulars, row.payee, row.payeeSignature, row.payeeDateReceived, row.representative, row.representativeSignature, row.representativeDateReceived].some(hasText)
        );
        if (populated.length === 0) {
          showStatus('warning', 'No Check Entries', 'Add at least one check entry before saving.');
          setIsSaving(false);
          return;
        }
        const invalid = populated.find((row) => !row.date || !row.checkNumber.trim() || !row.particulars.trim() || !row.payee.trim());
        if (invalid) {
          showStatus('warning', 'Required Check Information', 'Each saved check needs a Date, Check No., Particulars, and Name of Payee.', `Check row: ${invalid.checkNumber || 'not numbered'}`);
          setIsSaving(false);
          return;
        }
        const payload = populated.map((row) => ({
          id: row.id,
          barangay: common.barangay || 'Kauswagan',
          city: common.city || 'Cagayan de Oro City',
          province: common.province || 'Misamis Oriental',
          entry_date: row.date,
          check_number: row.checkNumber,
          particulars: row.particulars,
          status: row.status || 'issued',
          amount: 0,
          payee_name: row.payee,
          payee_signature_ref: row.payeeSignature || null,
          payee_date_received: row.payeeDateReceived || null,
          authorized_rep_name: row.representative || null,
          authorized_rep_signature_ref: row.representativeSignature || null,
          authorized_rep_date_received: row.representativeDateReceived || null,
        }));
        const { error } = await db.from('check_logbook_entries').upsert(payload, { onConflict: 'id' });
        if (error) throw new Error(error.message);
      } else {
        if (!recon.statementMonth || !recon.bankName.trim() || recon.bankName === 'Other') {
          showStatus('warning', 'Required Information', 'Enter the statement month and bank name before saving.');
          setIsSaving(false);
          return;
        }
        const authResult = await supabase.auth.getUser();
        const actor = authResult.data.user?.email || authResult.data.user?.id || null;
        const adjustedRcb = recon.unadjustedRcb + reconRows.reduce((sum, row) => sum + (row.kind === 'entry' ? toNumber(row.rcb) : 0), 0);
        const adjustedBank = recon.unadjustedBank + reconRows.reduce((sum, row) => sum + (row.kind === 'entry' ? toNumber(row.bank) : 0), 0);
        const payload = {
          id: currentId,
          statement_month: recon.statementMonth,
          barangay: common.barangay || 'Kauswagan',
          city: common.city || 'Cagayan de Oro City',
          province: common.province || 'Misamis Oriental',
          bank_name: recon.bankName,
          branch: recon.branch || null,
          current_account_number: recon.accountNumber || null,
          unadjusted_rcb_balance: recon.unadjustedRcb,
          unadjusted_bank_balance: recon.unadjustedBank,
          unadjusted_comment: '',
          reconciling_items: reconRows,
          adjusted_rcb_balance: adjustedRcb,
          adjusted_bank_balance: adjustedBank,
          prepared_by_name: currentTreasurerName || null,
          prepared_date: common.preparedDate || null,
          approved_by_name: recon.approvedBy || null,
          approved_date: recon.approvedDate || null,
          created_by: actor,
        };
        const { error } = await db.from('bank_reconciliation_statements').upsert(payload, { onConflict: 'id' });
        if (error) throw new Error(error.message);
      }

      setSaveConfirmOpen(false);
      showStatus('success', 'Record Saved', `${currentTabMeta.label} record has been saved to the SK Desk database.`, `Reference: ${currentFinalId}`);
      await loadDatabaseRecords(true);
    } catch (error) {
      showStatus('error', 'Save Failed', 'The record could not be saved to Supabase.', `${error instanceof Error ? error.message : 'Please check your connection and database columns.'} Your recovery draft is kept on this device; retrying uses the same record ID.`);
    } finally {
      setIsSaving(false);
    }
  });

  const requestSave = () => {
    if (!navigator.onLine) {
      showStatus('warning', 'No Internet Connection', 'Connect to the internet before saving this record to Supabase.');
      return;
    }
    setSaveConfirmOpen(true);
  };

  const saveDatabaseRecordEdit = async (nextRaw: Record<string, unknown>) => {
    if (!editingRecord) return;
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
      const { error } = await (supabase as any).from(editingRecord.tableName)
        .update({ ...updateRow, updated_at: new Date().toISOString() })
        .eq('id', editingRecord.id);
      if (error) throw new Error(error.message);
      await loadDatabaseRecords(true);
      setEditingRecord(null);
      showStatus('success', 'Document Updated', `${editingRecord.title || 'Record'} was updated in the database.`);
    } catch (error) {
      showStatus('error', 'Update Failed', 'Could not update the saved document.', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setIsSavingRecordEdit(false);
    }
  };

  const loadSavedRecordIntoEditor = (record: SavedRecord) => {
    const raw = record.raw;
    setCurrentId(record.id);
    if (record.tableName === 'cash_registers') {
      const tab = String(raw.register_type) === 'rcb' ? 'rcb' : 'rcrd';
      setActiveTab(tab);
      setOrientation('landscape');
      setPaperSize('a4');
      setCommon({
        barangay: String(raw.barangay || 'Kauswagan'),
        city: String(raw.city || 'Cagayan de Oro City'),
        province: String(raw.province || 'Misamis Oriental'),
        treasurer: currentTreasurerName,
        preparedBy: currentTreasurerName,
        preparedDate: String(raw.prepared_date || ''),
        fund: String(raw.fund || 'General Fund'),
        sheetNumber: String(raw.sheet_number || ''),
      });
      if (tab === 'rcrd') setRcrdSheetNumber(String(raw.sheet_number || ''));
      else setRcbSheetNumber(String(raw.sheet_number || ''));
      const opening = toNumber((raw.totals_brought_forward as Record<string, unknown> | null)?.opening_balance);
      const entries = safeJsonArray<Record<string, unknown>>(raw.entries, []);
      if (tab === 'rcrd') {
        setRcrdOpening(opening);
        setRcrdRows(entries.length ? entries.map((item) => ({ ...makeRcrdEntry(), ...item } as RcrdEntry)) : [makeRcrdEntry()]);
      } else {
        setRcbOpening(opening);
        setRcbRows(entries.length ? entries.map((item) => ({ ...makeRcbEntry(), ...item } as RcbEntry)) : [makeRcbEntry()]);
      }
    } else if (record.tableName === 'check_logbook_entries') {
      setActiveTab('checks');
      setOrientation('landscape');
      setPaperSize('a4');
      setCommon((previous) => ({
        ...previous,
        barangay: String(raw.barangay || 'Kauswagan'),
        city: String(raw.city || 'Cagayan de Oro City'),
        province: String(raw.province || 'Misamis Oriental'),
      }));
      setCheckRows([{
        id: record.id,
        date: String(raw.entry_date || ''),
        checkNumber: String(raw.check_number || ''),
        particulars: String(raw.particulars || ''),
        payee: String(raw.payee_name || ''),
        payeeSignature: String(raw.payee_signature_ref || ''),
        payeeDateReceived: String(raw.payee_date_received || ''),
        representative: String(raw.authorized_rep_name || ''),
        representativeSignature: String(raw.authorized_rep_signature_ref || ''),
        representativeDateReceived: String(raw.authorized_rep_date_received || ''),
        status: String(raw.status || 'issued'),
      }]);
    } else {
      setActiveTab('recon');
      setOrientation('portrait');
      setPaperSize('a4');
      setCommon((previous) => ({
        ...previous,
        barangay: String(raw.barangay || 'Kauswagan'),
        city: String(raw.city || 'Cagayan de Oro City'),
        province: String(raw.province || 'Misamis Oriental'),
        preparedBy: currentTreasurerName,
        preparedDate: String(raw.prepared_date || ''),
      }));
      setRecon({
        statementMonth: String(raw.statement_month || ''),
        bankName: String(raw.bank_name || ''),
        branch: String(raw.branch || ''),
        accountNumber: String(raw.current_account_number || ''),
        unadjustedRcb: toNumber(raw.unadjusted_rcb_balance),
        unadjustedBank: toNumber(raw.unadjusted_bank_balance),
        approvedBy: String(raw.approved_by_name || ''),
        approvedDate: String(raw.approved_date || ''),
      });
      setReconRows(normalizeReconRows(safeJsonArray<ReconLine>(raw.reconciling_items, [])));
    }
    setPreviewZoom(100);
    setIsDatabaseDialogOpen(false);
    setViewingRecord(null);
    showStatus('info', 'Record Loaded', `${record.finalId} is now loaded into the editor. Review it before saving any changes.`);
  };

  const archiveSavedRecord = async () => {
    if (!deletingRecord) return;
    try {
      await setDatabaseRecordArchived(deletingRecord.tableName, deletingRecord.id, true);
      await logArchiveActivity({ tableName: deletingRecord.tableName, recordId: deletingRecord.id, recordRef: deletingRecord.finalId, title: deletingRecord.title });
      const archived = deletingRecord;
      setDeletingRecord(null);
      showStatus('success', 'Record Archived', `${archived.finalId} was archived and hidden from SK Desk. The original record remains in Supabase.`);
      await loadDatabaseRecords(true);
    } catch (error) {
      showStatus('error', 'Archive Failed', 'The selected record could not be archived.', error instanceof Error ? error.message : 'Please try again.');
    }
  };



  const makeSnapshotFromSaved = (record: SavedRecord): CashBankSnapshot => {
    const raw = record.raw;
    const snapshot: CashBankSnapshot = {
      tab: activeTab,
      id: record.id,
      paperSize: (String(raw.paper_size || 'a4') as PaperSizeKey),
      orientation: (String(raw.orientation || 'portrait') as PaperOrientation),
      rcrdSheetNumber: String(raw.rcrd_sheet_number || raw.sheet_number || record.finalId),
      rcbSheetNumber: String(raw.rcb_sheet_number || raw.sheet_number || record.finalId),
      common: {
        barangay: String(raw.barangay || 'Kauswagan'),
        city: String(raw.city || 'Cagayan de Oro City'),
        province: String(raw.province || 'Misamis Oriental'),
        treasurer: String(raw.sk_treasurer_name || ''),
        preparedBy: String(raw.prepared_by_name || ''),
        preparedDate: String(raw.prepared_date || ''),
        fund: String(raw.fund || 'General Fund'),
        sheetNumber: String(raw.sheet_number || record.finalId),
      },
      rcrdOpening: toNumber((raw.totals_brought_forward as Record<string, unknown> | null)?.opening_balance),
      rcrdRows: [],
      rcbOpening: toNumber((raw.totals_brought_forward as Record<string, unknown> | null)?.opening_balance),
      rcbRows: [],
      checkRows: [],
      recon: {
        statementMonth: String(raw.statement_month || ''),
        bankName: String(raw.bank_name || ''),
        branch: String(raw.branch || ''),
        accountNumber: String(raw.current_account_number || ''),
        unadjustedRcb: toNumber(raw.unadjusted_rcb_balance),
        unadjustedBank: toNumber(raw.unadjusted_bank_balance),
        approvedBy: String(raw.approved_by_name || ''),
        approvedDate: String(raw.approved_date || ''),
      },
      reconRows: normalizeReconRows(safeJsonArray<ReconLine>(raw.reconciling_items, [])),
    };
    if (record.tableName === 'cash_registers') {
      const rows = safeJsonArray<Record<string, unknown>>(raw.entries, []);
      if (String(raw.register_type) === 'rcb') {
        snapshot.tab = 'rcb';
        snapshot.rcbRows = rows.map((row) => ({ ...makeRcbEntry(), ...row } as RcbEntry));
      } else {
        snapshot.tab = 'rcrd';
        snapshot.rcrdRows = rows.map((row) => ({ ...makeRcrdEntry(), ...row } as RcrdEntry));
      }
    } else if (record.tableName === 'check_logbook_entries') {
      snapshot.tab = 'checks';
      snapshot.checkRows = [{
        id: record.id,
        date: String(raw.entry_date || ''),
        checkNumber: String(raw.check_number || ''),
        particulars: String(raw.particulars || ''),
        payee: String(raw.payee_name || ''),
        payeeSignature: String(raw.payee_signature_ref || ''),
        payeeDateReceived: String(raw.payee_date_received || ''),
        representative: String(raw.authorized_rep_name || ''),
        representativeSignature: String(raw.authorized_rep_signature_ref || ''),
        representativeDateReceived: String(raw.authorized_rep_date_received || ''),
        status: String(raw.status || 'issued'),
      }];
    } else {
      snapshot.tab = 'recon';
    }
    return snapshot;
  };

  const handlePrint = () => {
    if (!canUseDocumentActions) return;
    setPreviewZoom(100);
    closeStatusDialog();
    if (!previewPages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the Cash & Bank page images to finish rendering, then try printing again.');
      return;
    }
    void printPreviewPages({
      pages: previewPages,
      pageWidthMm,
      pageHeightMm,
      afterPrint: () => {
        window.alert('Print dialog closed successfully. The print request was sent to the browser.');
        void Promise.all(activeUsageRecords.map((record) => incrementDocumentUsage(record.tableName, record.id, 'print')))
          .then(() => {
            const printedIds = new Set(activeUsageRecords.map((record) => record.id));
            setSavedRecords((current) => current.map((record) =>
              printedIds.has(record.id)
                ? { ...record, printCount: Number(record.printCount ?? 0) + 1 }
                : record
            ));
          })
          .catch((error) => console.error('Could not update the Cash & Bank print counters:', error));
      },
    }).catch((error) => showStatus('error', 'Print Preview Not Ready', error instanceof Error ? error.message : 'Wait for the document preview to finish rendering.'));
  };

  const handleDownloadPdf = async () => {
    if (!canUseDocumentActions) return;
    setPreviewZoom(100);
    const sheet = sheetRef.current;
    if (!sheet || isDownloadingPdf) return;
    setIsDownloadingPdf(true);
    try {
      if (!previewPages.length) throw new Error('Wait for the Cash & Bank preview pages to finish rendering.');
      const filePart = String(currentFinalId || activeTab).replace(/[^a-zA-Z0-9._-]+/g, '_');
      const fileName = `${activeTab.toUpperCase()}_${filePart}.pdf`;
      const saved = await downloadPreviewPagesAsPdf(
        previewPages,
        pageWidthMm,
        pageHeightMm,
        orientation,
        fileName
      );
      if (!saved) return;
      await Promise.all(activeUsageRecords.map((record) => incrementDocumentUsage(record.tableName, record.id, 'download')));
      const downloadedIds = new Set(activeUsageRecords.map((record) => record.id));
      setSavedRecords((current) => current.map((record) =>
        downloadedIds.has(record.id)
          ? { ...record, downloadCount: Number(record.downloadCount ?? 0) + 1 }
          : record
      ));

    } catch (error) {
      showStatus('error', 'PDF Download Failed', 'Unable to create a PDF from this form.', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleDatabaseRowPrint = (record: SavedRecord) => {
    const snapshot = makeSnapshotFromSaved(record);
    const landscape = snapshot.tab !== 'recon';
    const width = landscape ? 297 : 210;
    const height = landscape ? 210 : 297;
    return outputSavedRecord({ content: <div className="sk-document-paper bg-white p-3 text-black" style={{ width: `${width}mm`, minHeight: `${height}mm`, boxSizing: 'border-box' }}>{renderDocument(snapshot, true)}</div>, action: 'print', fileName: `${snapshot.tab}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', marginMm: snapshot.tab === 'recon' ? 15 : 8, onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'print'); setSavedRecords((current) => current.map((item) => item.id === record.id ? { ...item, printCount: Number(item.printCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Print Failed', error instanceof Error ? error.message : 'Unable to print this saved record.'); throw error; });
  };
  const handleDatabaseRowDownload = (record: SavedRecord) => {
    const snapshot = makeSnapshotFromSaved(record);
    const landscape = snapshot.tab !== 'recon';
    const width = landscape ? 297 : 210;
    const height = landscape ? 210 : 297;
    const safeName = record.finalId.replace(/[^a-zA-Z0-9._-]+/g, '_');
    return outputSavedRecord({ content: <div className="sk-document-paper bg-white p-3 text-black" style={{ width: `${width}mm`, minHeight: `${height}mm`, boxSizing: 'border-box' }}>{renderDocument(snapshot, true)}</div>, action: 'download', fileName: `${snapshot.tab}_${safeName}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', marginMm: snapshot.tab === 'recon' ? 15 : 8, onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'download'); setSavedRecords((current) => current.map((item) => item.id === record.id ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Download Failed', error instanceof Error ? error.message : 'Unable to download this saved record.'); throw error; });
  };

  useEnterToSave({
    enabled: !saveConfirmOpen && !isDatabaseDialogOpen && !viewingRecord && !deletingRecord && !statusDialog.open,
    onTriggerSave: requestSave,
  });

  const cellInput = (
    value: string | number,
    onChange: (next: string) => void,
    readOnly: boolean,
    numeric = false,
    align: 'left' | 'right' | 'center' = 'left'
  ) => readOnly ? (
    <span className={align === 'right' ? 'block text-right' : align === 'center' ? 'block text-center' : 'block'}>
      {numeric ? (toNumber(value) ? formatMoney(toNumber(value)) : '') : String(value || '')}
    </span>
  ) : (
    <input
      type={numeric ? 'number' : 'text'}
      step={numeric ? '0.01' : undefined}
      value={numeric && toNumber(value) === 0 ? '' : String(value ?? '')}
      onChange={(event) => onChange(event.target.value)}
      className={`w-full min-w-0 border-0 bg-transparent px-0.5 py-0.5 text-[inherit] leading-tight text-slate-950 outline-none focus:bg-sky-50 focus:ring-1 focus:ring-sky-300 ${align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'}`} placeholder={numeric ? '0.00' : 'Enter value'}
    />
  );

  const documentHeader = (snapshot: CashBankSnapshot, title: string, readOnly = false) => (
    <>
      <h1 className="mb-2 text-center text-[10px] font-bold leading-tight tracking-wide">{title}</h1>
      <table className="mb-0 w-full border-collapse text-[7px] leading-tight">
        <tbody>
          <tr>
            <td className="w-1/2 border border-black px-1 py-0.5">SK of Barangay: {snapshot.common.barangay}</td>
            <td className="w-1/2 border border-black px-1 py-0.5">City/Municipality: {snapshot.common.city}</td>
          </tr>
          <tr>
            <td className="border border-black px-1 py-0.5">SK Treasurer: {snapshot.common.treasurer}</td>
            <td className="border border-black px-1 py-0.5">Province: {snapshot.common.province}</td>
          </tr>
          <tr>
            <td className="border border-black px-1 py-0.5">Fund: {snapshot.common.fund}</td>
            <td className="border border-black px-1 py-0.5">Sheet No.: {snapshot.common.sheetNumber}</td>
          </tr>
        </tbody>
      </table>
    </>
  );

  const renderRcrdDocument = (snapshot: CashBankSnapshot, readOnly: boolean) => {
    const entries = snapshot.rcrdRows;
    const totals = Object.fromEntries(RCRD_COLUMNS.filter((col) => col.numeric).map((col) => [col.key, moneySum(entries as unknown as Record<string, unknown>[], col.key)])) as Record<string, number>;
    let runningBalance = snapshot.rcrdOpening;
    const balancesById = new Map<string, number>();
    entries.forEach((row) => {
      runningBalance += toNumber(row.receipt) - toNumber(row.deposit);
      balancesById.set(row.id, runningBalance);
    });
    const filledRows = entries.filter((row) => row.date || row.reference || row.payor || row.particulars || RCRD_COLUMNS.some((col) => col.numeric && toNumber(row[col.key]) !== 0));
    const displayRows = readOnly ? (filledRows.length ? filledRows : entries) : entries;
    return (
      <div className="cashbank-paper-content text-[7px] text-slate-950">
        {documentHeader(snapshot, titleForTab('rcrd'), readOnly)}
        <table className="mt-0 w-full table-fixed border-collapse border border-black text-[6.5px] leading-[1.15]">
          <colgroup>{RCRD_COLUMNS.map((col) => <col key={col.key} style={{ width: col.width }} />)}</colgroup>
          <thead>
            <tr className="text-center">
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Date</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Reference</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Name of Payor</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Particulars</th>
              <th colSpan={3} className="border border-black px-0.5 py-0.5">Cash on Hand</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Direct Deposit</th>
              <th colSpan={3} className="border border-black px-0.5 py-0.5">Breakdown of Receipts / Direct Deposit</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Refund of Cash Advances</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Others</th>
            </tr>
            <tr className="text-center">
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Receipt</th>
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Deposit</th>
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Balance</th>
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Subsidy from Barangay</th>
              <th colSpan={2} className="border border-black px-0.5 py-0.5">Grants and Donations in Cash</th>
            </tr>
            <tr className="text-center">
              <th className="border border-black px-0.5 py-0.5">With Specific Purpose</th>
              <th className="border border-black px-0.5 py-0.5">Without Specific Purpose</th>
            </tr>
          </thead>
          <tbody className="text-[8px]">
            <tr className="italic">
              <td colSpan={4} className="border border-black px-1 py-1 text-right">Totals/Balance brought forward</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(snapshot.rcrdOpening)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td colSpan={3} className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
            </tr>
            {withMinimumBlankRows(displayRows, 8).map((row, index) => {
              if (!row) {
                return <tr key={`rcrd-preview-blank-${index}`} className="h-[6mm] text-[8px]">{RCRD_COLUMNS.map((column) => <td key={column.key} className="border border-black px-0.5 py-0.5" />)}</tr>;
              }
              const editable = (key: keyof RcrdEntry, numeric = false, align: 'left' | 'right' | 'center' = 'left') => cellInput(
                row[key] as string | number,
                (next) => updateRcrd(row.id, key, (numeric ? toNumber(next) : next) as RcrdEntry[typeof key]),
                readOnly,
                numeric,
                align
              );
              return (
                <tr key={row.id} className="h-[6mm] text-[8px]">
                  <td className="border border-black px-0.5 py-0.5">{editable('date')}</td>
                  <td className="border border-black px-0.5 py-0.5">{editable('reference')}</td>
                  <td className="border border-black px-0.5 py-0.5">{editable('payor')}</td>
                  <td className="border border-black px-0.5 py-0.5">{editable('particulars')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('receipt', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('deposit', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(balancesById.get(row.id) || 0)}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('directDeposit', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('subsidyBarangay', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('grantSpecific', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('grantNonSpecific', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('refundAdvance', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{editable('others', true, 'right')}</td>
                </tr>
              );
            })}
            <tr className="font-bold">
              <td colSpan={4} className="border border-black px-1 py-1 text-right">Totals for the quarter</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.receipt || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.deposit || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.directDeposit || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.subsidyBarangay || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.grantSpecific || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.grantNonSpecific || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.refundAdvance || 0)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.others || 0)}</td>
            </tr>
            <tr className="font-bold italic">
              <td colSpan={4} className="border border-black px-1 py-1 text-right">Balance carried forward</td>
              <td colSpan={2} className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(runningBalance || snapshot.rcrdOpening)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.directDeposit || 0)}</td>
              <td colSpan={3} className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.subsidyBarangay + totals.grantSpecific + totals.grantNonSpecific)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.refundAdvance)}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(totals.others)}</td>
            </tr>
          </tbody>
        </table>
        <div className="mt-2 border border-black px-2 py-2 text-[7px]">
          <p>Prepared and Certified Correct by:</p>
          <div className="mt-4 flex justify-around text-center">
            <div className="min-w-[110px]"><div className="border-b border-black px-2 pb-0.5 font-semibold">{snapshot.common.treasurer || '—'}</div><p>Signature over Printed Name</p><p>SK Treasurer</p></div>
            <div className="min-w-[100px]"><div className="border-b border-black px-2 pb-0.5">{displayDate(snapshot.common.preparedDate)}</div><p>Date</p></div>
          </div>
        </div>
      </div>
    );
  };

  const renderRcbDocument = (snapshot: CashBankSnapshot, readOnly: boolean) => {
    const entries = snapshot.rcbRows;
    let runningBalance = snapshot.rcbOpening;
    const balancesById = new Map<string, number>();
    entries.forEach((row) => { runningBalance += toNumber(row.deposit) - toNumber(row.withdrawal); balancesById.set(row.id, runningBalance); });
    const finalBalance = runningBalance;
    const filledRows = entries.filter((row) => row.date || row.reference || row.payee || row.particulars || RCB_COLUMNS.some((col) => col.numeric && toNumber(row[col.key]) !== 0));
    const displayRows = readOnly ? (filledRows.length ? filledRows : entries) : entries;
    const total = (key: keyof RcbEntry) => moneySum(entries as unknown as Record<string, unknown>[], key);
    const expenseKeys = RCB_COLUMNS.filter((col) => !['date', 'reference', 'payee', 'particulars', 'deposit', 'withdrawal', 'balance'].includes(String(col.key)));
    return (
      <div className="cashbank-paper-content text-[6px] text-slate-950">
        {documentHeader(snapshot, titleForTab('rcb'), readOnly)}
        <table className="mt-0 w-full table-fixed border-collapse border border-black text-[5.1px] leading-[1.05]">
          <colgroup>{RCB_COLUMNS.map((col) => <col key={col.key} style={{ width: col.width }} />)}</colgroup>
          <thead>
            <tr className="text-center">
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Date</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Reference</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Name of Payee</th>
              <th rowSpan={3} className="border border-black px-0.5 py-0.5">Particulars</th>
              <th colSpan={3} className="border border-black px-0.5 py-0.5">Cash in Bank</th>
              <th colSpan={16} className="border border-black px-0.5 py-0.5">BREAKDOWN OF WITHDRAWALS / PAYMENTS</th>
            </tr>
            <tr className="text-center">
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Deposit</th>
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Withdrawal</th>
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Balance</th>
              <th colSpan={8} className="border border-black px-0.5 py-0.5">Maintenance and Other Operating Expenses</th>
              <th colSpan={3} className="border border-black px-0.5 py-0.5">Capital Outlay</th>
              <th colSpan={2} className="border border-black px-0.5 py-0.5">Advances</th>
              <th rowSpan={2} className="border border-black px-0.5 py-0.5">Others</th>
              <th colSpan={2} className="border border-black px-0.5 py-0.5">Withholding Tax</th>
            </tr>
            <tr className="text-center">
              {expenseKeys.filter((col) => col.key !== 'others').map((col) => (
                <th key={col.key} className="border border-black px-0.5 py-0.5">{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="text-[8px]">
            <tr className="italic">
              <td colSpan={4} className="border border-black px-1 py-1 text-right">Totals/Balance brought forward</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">—</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(snapshot.rcbOpening)}</td>
              {expenseKeys.map((col) => <td key={col.key} className="border border-black px-0.5 py-0.5 text-right">—</td>)}
            </tr>
            {withMinimumBlankRows(displayRows, 9).map((row, index) => {
              if (!row) {
                return <tr key={`rcb-preview-blank-${index}`} className="h-[6mm] text-[8px]">{RCB_COLUMNS.map((column) => <td key={column.key} className="border border-black px-0.5 py-0.5" />)}</tr>;
              }
              const valueFor = (key: keyof RcbEntry, numeric = false, align: 'left' | 'right' | 'center' = 'left') => cellInput(
                row[key] as string | number,
                (next) => updateRcb(row.id, key, (numeric ? toNumber(next) : next) as RcbEntry[typeof key]),
                readOnly,
                numeric,
                align
              );
              return (
                <tr key={row.id} className="h-[6mm] text-[8px]">
                  <td className="border border-black px-0.5 py-0.5">{valueFor('date')}</td>
                  <td className="border border-black px-0.5 py-0.5">{valueFor('reference')}</td>
                  <td className="border border-black px-0.5 py-0.5">{valueFor('payee')}</td>
                  <td className="border border-black px-0.5 py-0.5">{valueFor('particulars')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{valueFor('deposit', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{valueFor('withdrawal', true, 'right')}</td>
                  <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(balancesById.get(row.id) || 0)}</td>
                  {expenseKeys.map((col) => <td key={col.key} className="border border-black px-0.5 py-0.5 text-right">{valueFor(col.key, true, 'right')}</td>)}
                </tr>
              );
            })}
            <tr className="font-bold">
              <td colSpan={4} className="border border-black px-1 py-1 text-right">Totals for the quarter</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(total('deposit'))}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(total('withdrawal'))}</td>
              <td className="border border-black px-0.5 py-0.5 text-right">{formatMoney(finalBalance)}</td>
              {expenseKeys.map((col) => <td key={col.key} className="border border-black px-0.5 py-0.5 text-right">{formatMoney(total(col.key))}</td>)}
            </tr>
            <tr className="font-bold italic">
              <td colSpan={4} className="border border-black px-1 py-1 text-right">Balance carried forward</td>
              <td colSpan={3} className="border border-black px-0.5 py-0.5 text-right">{formatMoney(finalBalance)}</td>
              {expenseKeys.map((col) => <td key={col.key} className="border border-black px-0.5 py-0.5 text-right">{formatMoney(total(col.key))}</td>)}
            </tr>
          </tbody>
        </table>
        <div className="mt-2 border border-black px-2 py-2 text-[7px]">
          <p>Prepared and Certified Correct by:</p>
          <div className="mt-4 flex justify-around text-center">
            <div className="min-w-[110px]"><div className="border-b border-black px-2 pb-0.5 font-semibold">{snapshot.common.treasurer || '—'}</div><p>Signature over Printed Name</p><p>SK Treasurer</p></div>
            <div className="min-w-[100px]"><div className="border-b border-black px-2 pb-0.5">{displayDate(snapshot.common.preparedDate)}</div><p>Date</p></div>
          </div>
        </div>
      </div>
    );
  };

  const renderChecksDocument = (snapshot: CashBankSnapshot, readOnly: boolean) => (
    <div className="cashbank-paper-content text-[8px] text-slate-950">
      <div className="relative mb-4 text-center">
        <h1 className="pt-3 text-center text-[14px] font-bold">LOGBOOK OF CHECKS ISSUED AND CANCELLED</h1>
        <p className="mt-1 text-[10px]">{snapshot.common.barangay}, {snapshot.common.city}, {snapshot.common.province}</p>
      </div>
      <table className="mt-4 w-full table-fixed border-collapse border border-black text-[8px] leading-tight">
        <colgroup>
          {['10%', '11%', '19%', '10%', '8%', '8%', '12%', '12%', '10%'].map((width, index) => <col key={index} style={{ width }} />)}
        </colgroup>
        <thead>
          <tr className="text-center">
            <th className="border border-black px-1 py-2">Date</th>
            <th className="border border-black px-1 py-2">Check No.</th>
            <th className="border border-black px-1 py-2">Particulars</th>
            <th className="border border-black px-1 py-2">Name of Payee</th>
            <th className="border border-black px-1 py-2">Signature of Payee</th>
            <th className="border border-black px-1 py-2">Date Received</th>
            <th className="border border-black px-1 py-2">Name of Authorized Representative</th>
            <th className="border border-black px-1 py-2">Signature of Authorized Representative</th>
            <th className="border border-black px-1 py-2">Date Received</th>
          </tr>
        </thead>
        <tbody>
          {withMinimumBlankRows(snapshot.checkRows, 21).map((row, index) => {
            if (!row) {
              return <tr key={`check-preview-blank-${index}`} className="h-[21px]">{Array.from({ length: 9 }, (_, cell) => <td key={cell} className="border border-black px-1 py-1" />)}</tr>;
            }
            const value = (key: keyof CheckEntry) => cellInput(row[key], (next) => updateCheck(row.id, key, next), readOnly, false, 'left');
            return (
              <tr key={row.id} className="h-[21px]">
                <td className="border border-black px-1 py-1">{value('date')}</td>
                <td className="border border-black px-1 py-1">{value('checkNumber')}</td>
                <td className="border border-black px-1 py-1">{value('particulars')}</td>
                <td className="border border-black px-1 py-1">{value('payee')}</td>
                <td className="border border-black px-1 py-1">{value('payeeSignature')}</td>
                <td className="border border-black px-1 py-1">{value('payeeDateReceived')}</td>
                <td className="border border-black px-1 py-1">{value('representative')}</td>
                <td className="border border-black px-1 py-1">{value('representativeSignature')}</td>
                <td className="border border-black px-1 py-1">{value('representativeDateReceived')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const renderReconDocument = (snapshot: CashBankSnapshot, readOnly: boolean) => {
    const reconFields = snapshot.recon;
    const adjustedRcb = reconFields.unadjustedRcb + snapshot.reconRows.reduce((sum, row) => sum + (row.kind === 'entry' ? toNumber(row.rcb) : 0), 0);
    const adjustedBank = reconFields.unadjustedBank + snapshot.reconRows.reduce((sum, row) => sum + (row.kind === 'entry' ? toNumber(row.bank) : 0), 0);
    return (
      <div className="cashbank-paper-content mx-auto max-w-[175mm] text-[9px] text-slate-950">
        <h1 className="text-center text-[15px] font-bold">BANK RECONCILIATION STATEMENT</h1>
        <div className="mb-3 mt-1 text-center text-[10px]">
          For the month of <span className="inline-block min-w-[110px] border-b border-black px-2">{displayDate(reconFields.statementMonth)}</span>
          <p className="text-[8px] italic">(Date)</p>
        </div>
        <table className="w-full border-collapse border border-black text-[9px] leading-tight">
          <tbody>
            <tr>
              <td className="w-1/2 border border-black px-2 py-1">SK of Barangay: {snapshot.common.barangay}</td>
              <td className="w-1/2 border border-black px-2 py-1">Bank Name: {readOnly ? reconFields.bankName : <select aria-label="Bank Name" value={PHILIPPINE_BANK_OPTIONS.includes(reconFields.bankName as typeof PHILIPPINE_BANK_OPTIONS[number]) ? reconFields.bankName : reconFields.bankName ? 'Other' : ''} onChange={(event) => setReconField('bankName', event.target.value)} className="max-w-full border-b border-black bg-transparent outline-none"><option value="">Select bank</option>{PHILIPPINE_BANK_OPTIONS.map((bank) => <option key={bank} value={bank}>{bank}</option>)}<option value="Other">Other / not listed</option></select>}</td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1">City/Municipality: {snapshot.common.city}</td>
              <td className="border border-black px-2 py-1">Branch: {readOnly ? reconFields.branch : cellInput(reconFields.branch, (next) => setReconField('branch', next), false)}</td>
            </tr>
            <tr>
              <td className="border border-black px-2 py-1">Province: {snapshot.common.province}</td>
              <td className="border border-black px-2 py-1">Current Account No.: {readOnly ? reconFields.accountNumber : cellInput(reconFields.accountNumber, (next) => setReconField('accountNumber', next), false)}</td>
            </tr>
          </tbody>
        </table>
        <table className="w-full table-fixed border-collapse border-x border-b border-black text-[9px] leading-tight">
          <colgroup><col style={{ width: '42%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /><col style={{ width: '26%' }} /></colgroup>
          <thead><tr className="text-center font-semibold"><th className="border border-black px-2 py-1">Particulars</th><th className="border border-black px-2 py-1">RCB</th><th className="border border-black px-2 py-1">Bank</th><th className="border border-black px-2 py-1">Explanatory Comment</th></tr></thead>
          <tbody>
            <tr>
              <td className="border border-black px-2 py-1 font-medium">Unadjusted Balances</td>
              <td className="border border-black px-2 py-1 text-center">{readOnly ? formatMoney(reconFields.unadjustedRcb) : cellInput(reconFields.unadjustedRcb, (next) => setReconField('unadjustedRcb', toNumber(next)), false, true, 'right')}</td>
              <td className="border border-black px-2 py-1 text-center">{readOnly ? formatMoney(reconFields.unadjustedBank) : cellInput(reconFields.unadjustedBank, (next) => setReconField('unadjustedBank', toNumber(next)), false, true, 'right')}</td>
              <td className="border border-black px-2 py-1" />
            </tr>
            <tr><td colSpan={4} className="border border-black px-2 py-1 font-semibold">Reconciling Items:</td></tr>
            {snapshot.reconRows.map((row) => row.kind === 'section' ? (
              <tr key={row.id}><td colSpan={4} className="border border-black px-2 py-1 font-medium">{row.label}</td></tr>
            ) : (
              <tr key={row.id}>
                <td className="border border-black px-2 py-1 pl-5">{row.label}</td>
                <td className="border border-black px-2 py-1 text-center">{readOnly ? (row.rcb ? formatMoney(row.rcb) : '') : cellInput(row.rcb, (next) => updateReconLine(row.id, 'rcb', toNumber(next)), false, true, 'right')}</td>
                <td className="border border-black px-2 py-1 text-center">{readOnly ? (row.bank ? formatMoney(row.bank) : '') : cellInput(row.bank, (next) => updateReconLine(row.id, 'bank', toNumber(next)), false, true, 'right')}</td>
                <td className="border border-black px-2 py-1">{readOnly ? row.comment : cellInput(row.comment, (next) => updateReconLine(row.id, 'comment', next), false)}</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td className="border border-black px-2 py-1">Adjusted Balances</td>
              <td className="border border-black px-2 py-1 text-center">{formatMoney(adjustedRcb)}</td>
              <td className="border border-black px-2 py-1 text-center">{formatMoney(adjustedBank)}</td>
              <td className="border border-black px-2 py-1" />
            </tr>
          </tbody>
        </table>
        <div className="mt-3 grid grid-cols-2 gap-8 border border-black px-3 py-3 text-center">
          <div>
            <p className="mb-5 text-left">Prepared and Certified Correct by:</p>
            <p className="mx-auto max-w-[165px] border-b border-black pb-1 font-semibold">{snapshot.common.treasurer}</p>
            <p>Signature over Printed Name</p><p>of SK Treasurer</p>
            <p className="mx-auto mt-2 max-w-[110px] border-b border-black pb-1">{displayDate(snapshot.common.preparedDate)}</p><p>Date</p>
          </div>
          <div>
            <p className="mb-5 text-left">Approved by:</p>
            <p className="mx-auto max-w-[165px] border-b border-black pb-1 font-semibold">{reconFields.approvedBy}</p>
            <p>Signature over Printed Name</p><p>of SK Chairperson</p>
            <p className="mx-auto mt-2 max-w-[110px] border-b border-black pb-1">{displayDate(reconFields.approvedDate)}</p><p>Date</p>
          </div>
        </div>
      </div>
    );
  };

  const renderDocument = (snapshot: CashBankSnapshot, readOnly = false) => {
    if (snapshot.tab === 'rcrd') return renderRcrdDocument(snapshot, readOnly);
    if (snapshot.tab === 'rcb') return renderRcbDocument(snapshot, readOnly);
    if (snapshot.tab === 'checks') return renderChecksDocument(snapshot, readOnly);
    return renderReconDocument(snapshot, readOnly);
  };

  useEffect(() => {
    if (!dashboardPreviewRecordId || !dashboardPreviewTableName) return;
    let active = true;

    const loadDashboardPreviewRecord = async () => {
      setDashboardPreviewLoading(true);
      setDashboardPreviewError(null);
      try {
        const { data, error } = await (supabase as any)
          .from(dashboardPreviewTableName)
          .select('*')
          .eq('id', dashboardPreviewRecordId)
          .eq('is_archived', false)
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('The saved Cash & Bank document is unavailable or access is restricted.');

        const row = data as Record<string, unknown>;
        const finalId = dashboardPreviewTableName === 'cash_registers'
          ? String(row.sheet_number ?? dashboardPreviewRecordId)
          : dashboardPreviewTableName === 'check_logbook_entries'
            ? String(row.check_number ?? dashboardPreviewRecordId)
            : String(row.statement_month ?? dashboardPreviewRecordId);
        const record: SavedRecord = {
          id: dashboardPreviewRecordId,
          tableName: dashboardPreviewTableName,
          finalId,
          title: dashboardPreviewTableName === 'cash_registers'
            ? `${String(row.fund || 'Fund')} — ${String(row.register_type || 'RCRD').toUpperCase()}`
            : dashboardPreviewTableName === 'check_logbook_entries'
              ? `${String(row.payee_name || 'Unassigned Payee')} — ${String(row.particulars || 'Check entry')}`
              : `${String(row.bank_name || 'Bank')} — ${String(row.branch || 'Statement')}`,
          dateText: String(row.prepared_date ?? row.entry_date ?? row.statement_month ?? row.created_at ?? ''),
          createdAt: String(row.created_at ?? ''),
          raw: row,
          isArchived: Boolean(row.is_archived),
          printCount: Number(row.print_count ?? 0),
          downloadCount: Number(row.download_count ?? 0),
        };
        const snapshot = makeSnapshotFromSaved(record);
        if (active) setDashboardPreviewSnapshot(snapshot);
      } catch (error) {
        if (active) setDashboardPreviewError(error instanceof Error ? error.message : 'Unable to load the Cash & Bank document.');
      } finally {
        if (active) setDashboardPreviewLoading(false);
      }
    };

    void loadDashboardPreviewRecord();
    return () => { active = false; };
  }, [dashboardPreviewRecordId, dashboardPreviewTableName]);

  const filteredSavedRecords = savedRecords.filter((record) =>
    !record.isArchived &&
    `${record.finalId} ${record.title} ${record.dateText}`.toLowerCase().includes(databaseSearch.toLowerCase())
  );

  if (dashboardPreviewRecordId && dashboardPreviewTableName) {
    if (dashboardPreviewLoading) return <div className="flex min-h-[320px] items-center justify-center gap-2 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading the original Cash & Bank document...</div>;
    if (dashboardPreviewError) return <div className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">{dashboardPreviewError}</div>;
    if (!dashboardPreviewSnapshot) return <div className="flex min-h-[220px] items-center justify-center text-xs text-amber-700">The saved Cash & Bank document was not found.</div>;
    const isReconPreview = dashboardPreviewSnapshot.tab === 'recon';
    const previewWidthMm = isReconPreview ? 210 : 297;
    const previewHeightMm = isReconPreview ? 297 : 210;
    return (
      <StandardDocumentPreview
        key={`${dashboardPreviewRecordId}-${dashboardPreviewSnapshot.tab}`}
        paperWidthMm={previewWidthMm}
        paperHeightMm={previewHeightMm}
        marginMm={isReconPreview ? 15 : 8}
        showZoom
        refreshKey={`${dashboardPreviewRecordId}:${JSON.stringify(dashboardPreviewSnapshot)}`}
      >
        <div
          className="sk-document-paper mx-auto w-full min-w-0 bg-white text-black"
          style={{ padding: `${isReconPreview ? 15 : 8}mm`, boxSizing: 'border-box', fontFamily: 'Arial, Helvetica, sans-serif' }}
        >
          {renderDocument(dashboardPreviewSnapshot, true)}
        </div>
      </StandardDocumentPreview>
    );
  }

  return (
    <div className="space-y-4 cashbank-page">
      <style>{`
        @media print {
          @page { size: ${pageWidthMm}mm ${pageHeightMm}mm; margin: 0; }
          body { background: #fff !important; }
          .no-print, .cashbank-page > .no-print { display: none !important; }
          .cashbank-preview-shell { border: 0 !important; padding: 0 !important; background: #fff !important; overflow: visible !important; }
          .cashbank-print-sheet { box-shadow: none !important; border: 0 !important; margin: 0 !important; transform: none !important; }
          .cashbank-preview-scroll { overflow: visible !important; }
          .cashbank-preview-stage { position: static !important; width: auto !important; height: auto !important; filter: none !important; }
          .cashbank-print-sheet { position: static !important; left: auto !important; width: ${pageWidthMm}mm !important; min-height: ${pageHeightMm}mm !important; transform: none !important; }
          body.cashbank-print-saved .cashbank-page > :not(.cashbank-view-dialog) { display: none !important; }
          body.cashbank-print-saved .cashbank-view-dialog { position: static !important; display: block !important; padding: 0 !important; background: #fff !important; }
          body.cashbank-print-saved .cashbank-view-dialog > div { max-width: none !important; max-height: none !important; overflow: visible !important; padding: 0 !important; box-shadow: none !important; background: #fff !important; }
          body.cashbank-print-saved .cashbank-view-actions { display: none !important; }
          body.cashbank-print-saved .cashbank-view-scroll { overflow: visible !important; padding: 0 !important; background: #fff !important; }
          body.cashbank-print-saved .cashbank-view-sheet { box-shadow: none !important; margin: 0 !important; }
          body.cashbank-print-saved .cashbank-page { display: block !important; }
        }
      `}</style>

      <div className="no-print">
        <PageTabs
        tabs={TABS.map(({ key, label }) => ({ key, label }))}
        activeTab={activeTab}
        onChange={(nextTab) => {
          if (nextTab !== activeTab) setCurrentId(makeId());
          setActiveTab(nextTab);
          const nextOrientation: PaperOrientation = nextTab === 'recon' ? 'portrait' : 'landscape';
          setOrientation(nextOrientation);
          setPaperSize('a4');
          setPreviewZoom(100);
        }}
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
        <StandardFormContainer as="section" className="no-print space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs xl:col-span-5">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">{currentTabMeta.label}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{currentTabMeta.description}</p>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="text-[11px] text-slate-600">Press <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono">Enter</kbd> to save</span>
            <div className="flex gap-1.5">
              <button type="button" onClick={resetCurrentForm}                 
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
                >
                <Plus className="h-3.5 w-3.5" />
                  <span>New</span>
                </button>
              <button type="button" onClick={requestSave} disabled={isSaving} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"><Save className="h-3.5 w-3.5" />Save</button>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-800">Form Information</h3>
            {activeTab === 'recon' && (
              <label className="block text-xs font-medium text-slate-700">Statement Month<input type="date" value={recon.statementMonth} onChange={(event) => setReconField('statementMonth', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-medium text-slate-700">Barangay<input value={common.barangay} onChange={(event) => setCommonField('barangay', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2 text-xs font-normal" placeholder="Enter barangay" /></label>
              {activeTab === 'recon' ? (
                <label className="block text-xs font-medium text-slate-700">Bank Name
                  <select value={PHILIPPINE_BANK_OPTIONS.includes(recon.bankName as typeof PHILIPPINE_BANK_OPTIONS[number]) ? recon.bankName : recon.bankName ? 'Other' : ''} onChange={(event) => setReconField('bankName', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-normal">
                    <option value="">Select a bank</option>
                    {PHILIPPINE_BANK_OPTIONS.map((bank) => <option key={bank} value={bank}>{bank}</option>)}
                    <option value="Other">Other / not listed</option>
                  </select>
                  {!PHILIPPINE_BANK_OPTIONS.includes(recon.bankName as typeof PHILIPPINE_BANK_OPTIONS[number]) && <input value={recon.bankName === 'Other' ? '' : recon.bankName} onChange={(event) => setReconField('bankName', event.target.value)} placeholder="Enter bank name" className="mt-2 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" />}
                </label>
              ) : (
                <label className="block text-xs font-medium text-slate-700">City/Municipality<input value={common.city} onChange={(event) => setCommonField('city', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2 text-xs font-normal" placeholder="Enter city/municipality" /></label>
              )}
            </div>
            {activeTab === 'recon' ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-medium text-slate-700">City/Municipality<input value={common.city} onChange={(event) => setCommonField('city', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2 text-xs font-normal" placeholder="Enter city/municipality" /></label>
                <label className="block text-xs font-medium text-slate-700">Branch<input value={recon.branch} onChange={(event) => setReconField('branch', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter branch" /></label>
              </div>
            ) : (
              <label className="block text-xs font-medium text-slate-700">Province<input value={common.province} onChange={(event) => setCommonField('province', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter province" /></label>
            )}
            {activeTab === 'recon' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-medium text-slate-700">Province<input value={common.province} onChange={(event) => setCommonField('province', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter province" /></label>
                <label className="block text-xs font-medium text-slate-700">Current Account No.<input value={recon.accountNumber} onChange={(event) => setReconField('accountNumber', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter account number" /></label>
              </div>
            )}
            {activeTab !== 'recon' && activeTab !== 'checks' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-medium text-slate-700">Fund<input value={common.fund} onChange={(event) => setCommonField('fund', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter fund name" /></label>
                  <GeneratedNumberField label={`${activeTab.toUpperCase()} Sheet No.`} value={activeSheetNumber} />
                </div>
                <label className="block text-xs font-medium text-slate-700">Opening Balance<NumericDraftInput step="0.01" value={activeTab === 'rcrd' ? rcrdOpening : rcbOpening} onValueChange={(value) => activeTab === 'rcrd' ? setRcrdOpening(value) : setRcbOpening(value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="0.00" /></label>
              </>
            )}
            {activeTab === 'recon' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-medium text-slate-700">Unadjusted RCB<NumericDraftInput step="0.01" value={recon.unadjustedRcb} onValueChange={(value) => setReconField('unadjustedRcb', value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="0.00" /></label>
                  <label className="block text-xs font-medium text-slate-700">Unadjusted Bank<NumericDraftInput step="0.01" value={recon.unadjustedBank} onValueChange={(value) => setReconField('unadjustedBank', value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="0.00" /></label>
                </div>
              </>
            )}
            {activeTab === 'checks' && (
              <p className="rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">Enter check information in the row fields below. Each completed row is saved as an individual check record.</p>
            )}
          </div>

          <div className="border-t border-slate-200 pt-3">
            {activeTab !== 'recon' && <div className="mb-2 flex justify-end">
              <button type="button" onClick={() => {
                if (activeTab === 'rcrd') setRcrdRows((previous) => [...previous, makeRcrdEntry()]);
                else if (activeTab === 'rcb') setRcbRows((previous) => [...previous, makeRcbEntry()]);
                else if (activeTab === 'checks') setCheckRows((previous) => [...previous, makeCheckEntry()]);
              }} className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"><Plus className="h-3.5 w-3.5" />Add Row</button>
            </div>}
            <div className="max-h-[60vh] min-w-0 space-y-3 overflow-y-auto">
              {activeTab === 'rcrd' && rcrdRows.map((row, index) => <StandardEntryAccordion key={row.id} title={`Row ${index + 1}`} subtitle={row.reference || row.particulars || ''} defaultOpen={index === 0} bodyClassName="space-y-3">
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Transaction</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Date</span><input aria-label={`Row ${index + 1} date`} type="date" value={row.date} onChange={(event) => updateRcrd(row.id, 'date', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Reference</span><input aria-label={`Row ${index + 1} reference`} value={row.reference} onChange={(event) => updateRcrd(row.id, 'reference', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter reference number" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Name of Payor</span><input aria-label={`Row ${index + 1} payor`} value={row.payor} onChange={(event) => updateRcrd(row.id, 'payor', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter name of person making the payment" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-4"><span>Particulars</span><input aria-label={`Row ${index + 1} particulars`} value={row.particulars} onChange={(event) => updateRcrd(row.id, 'particulars', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter transaction details" /></label>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Amount breakdown</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {RCRD_COLUMNS.filter((column) => column.numeric && column.key !== 'balance').map((column) => {
                      const shortLabel: Record<string, string> = { receipt: 'Receipt', deposit: 'Deposit', directDeposit: 'Direct deposit', subsidyBarangay: 'Barangay subsidy', grantSpecific: 'Grant: specific', grantNonSpecific: 'Grant: non-specific', refundAdvance: 'Refund advance', others: 'Other' };
                      const fieldLabel = shortLabel[column.key] || column.label;
                      return (
                        <label key={column.key} className="block min-w-0 text-xs font-medium text-slate-700">
                          <span className="block truncate" title={fieldLabel}>{fieldLabel}</span>
                          <NumericDraftInput aria-label={`Row ${index + 1} ${column.label}`} title={column.label} placeholder="0.00" step="0.01" value={Number(row[column.key] || 0)} onValueChange={(value) => updateRcrd(row.id, column.key, value)} className="mt-1 w-full min-w-0 text-right text-xs tabular-nums" />
                        </label>
                      );
                    })}
                  </div>
                </div>
              </StandardEntryAccordion>)}
              {activeTab === 'rcb' && rcbRows.map((row, index) => <StandardEntryAccordion key={row.id} title={`Row ${index + 1}`} subtitle={row.reference || row.particulars || ''} defaultOpen={index === 0} bodyClassName="space-y-3">
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Transaction</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Date</span><input aria-label={`Row ${index + 1} date`} type="date" value={row.date} onChange={(event) => updateRcb(row.id, 'date', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Reference</span><input aria-label={`Row ${index + 1} reference`} value={row.reference} onChange={(event) => updateRcb(row.id, 'reference', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter reference number" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Name of Payee</span><input aria-label={`Row ${index + 1} payee`} value={row.payee} onChange={(event) => updateRcb(row.id, 'payee', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter payee name" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-4"><span>Particulars</span><input aria-label={`Row ${index + 1} particulars`} value={row.particulars} onChange={(event) => updateRcb(row.id, 'particulars', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter transaction details" /></label>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Bank movement</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {RCB_COLUMNS.filter((column) => ['deposit', 'withdrawal'].includes(column.key)).map((column) => (
                      <label key={column.key} className="block min-w-0 text-xs font-medium text-slate-700">
                        <span>{column.label}</span>
                        <NumericDraftInput aria-label={`Row ${index + 1} ${column.label}`} title={column.label} placeholder="0.00" step="0.01" value={Number(row[column.key] || 0)} onValueChange={(value) => updateRcb(row.id, column.key, value)} className="mt-1 w-full min-w-0 text-right text-xs tabular-nums" />
                      </label>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Expense breakdown</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {RCB_COLUMNS.filter((column) => column.numeric && !['deposit', 'withdrawal', 'balance'].includes(column.key)).map((column) => {
                      const shortLabel: Record<string, string> = { training: 'Training', officeSupplies: 'Office supplies', travelling: 'Travel', water: 'Water', electricity: 'Electricity', membership: 'Membership dues', semiExpendable: 'Semi-expendable', otherSupplies: 'Other supplies', ictEquipment: 'ICT equipment', officeEquipment: 'Office equipment', otherStructures: 'Other structures', advancesOfficials: 'Advances: officials', advancesTreasurer: 'Advances: treasurer', others: 'Other', vat: 'VAT', ewt: 'EWT' };
                      const fieldLabel = shortLabel[column.key] || column.label;
                      return (
                        <label key={column.key} className="block min-w-0 text-xs font-medium text-slate-700">
                          <span className="block truncate" title={fieldLabel}>{fieldLabel}</span>
                          <NumericDraftInput aria-label={`Row ${index + 1} ${column.label}`} title={column.label} placeholder="0.00" step="0.01" value={Number(row[column.key] || 0)} onValueChange={(value) => updateRcb(row.id, column.key, value)} className="mt-1 w-full min-w-0 text-right text-xs tabular-nums" />
                        </label>
                      );
                    })}
                  </div>
                </div>
              </StandardEntryAccordion>)}
              {activeTab === 'checks' && checkRows.map((row, index) => <StandardEntryAccordion key={row.id} title={`Row ${index + 1}`} subtitle={row.checkNumber || row.payee || ''} defaultOpen={index === 0} bodyClassName="space-y-3">
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Check details</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Date</span><input aria-label={`Row ${index + 1} date`} type="date" value={row.date} onChange={(event) => updateCheck(row.id, 'date', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Check No.</span><input aria-label={`Row ${index + 1} check number`} value={row.checkNumber} onChange={(event) => updateCheck(row.id, 'checkNumber', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter check number" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-2"><span>Particulars</span><input aria-label={`Row ${index + 1} particulars`} value={row.particulars} onChange={(event) => updateCheck(row.id, 'particulars', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter transaction details" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-2"><span>Name of Payee</span><input aria-label={`Row ${index + 1} payee`} value={row.payee} onChange={(event) => updateCheck(row.id, 'payee', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter payee name" /></label>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Receipt and representative</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-2"><span>Payee Signature</span><input aria-label={`Row ${index + 1} payee signature`} value={row.payeeSignature} onChange={(event) => updateCheck(row.id, 'payeeSignature', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter payee signature" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Date Received</span><input aria-label={`Row ${index + 1} date received`} type="date" value={row.payeeDateReceived} onChange={(event) => updateCheck(row.id, 'payeeDateReceived', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-2"><span>Authorized Representative</span><input aria-label={`Row ${index + 1} representative`} value={row.representative} onChange={(event) => updateCheck(row.id, 'representative', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter representative name" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-2"><span>Representative Signature</span><input aria-label={`Row ${index + 1} representative signature`} value={row.representativeSignature} onChange={(event) => updateCheck(row.id, 'representativeSignature', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter representative signature" /></label>
                    <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Representative Date Received</span><input aria-label={`Row ${index + 1} representative date received`} type="date" value={row.representativeDateReceived} onChange={(event) => updateCheck(row.id, 'representativeDateReceived', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
                  </div>
                </div>
              </StandardEntryAccordion>)}
              {activeTab === 'recon' && reconRows.flatMap((section, sectionIndex) => {
                if (section.kind !== 'section') return [];
                let endIndex = sectionIndex + 1;
                while (endIndex < reconRows.length && reconRows[endIndex].kind !== 'section') endIndex += 1;
                const rows = reconRows.slice(sectionIndex + 1, endIndex);
                return [<section key={section.id} className="rounded-lg border border-slate-300 bg-white p-3">
                  <h4 className="mb-2 text-xs font-semibold text-slate-800">{section.label}</h4>
                  <div className="space-y-2">
                    {rows.map((row) => <div key={row.id} className="grid grid-cols-2 items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-2 sm:grid-cols-4">
                      <div className="text-xs font-medium text-slate-700 sm:col-span-4">{row.label}</div>
                      <label className="block min-w-0 text-xs font-medium text-slate-700"><span>RCB Amount</span><NumericDraftInput aria-label={`${section.label} ${row.label} RCB Amount`} placeholder="0.00" step="0.01" value={row.rcb} onValueChange={(value) => updateReconLine(row.id, 'rcb', value)} className="mt-1 w-full min-w-0 text-right text-xs tabular-nums" /></label>
                      <label className="block min-w-0 text-xs font-medium text-slate-700"><span>Bank Amount</span><NumericDraftInput aria-label={`${section.label} ${row.label} Bank Amount`} placeholder="0.00" step="0.01" value={row.bank} onValueChange={(value) => updateReconLine(row.id, 'bank', value)} className="mt-1 w-full min-w-0 text-right text-xs tabular-nums" /></label>
                      <label className="block min-w-0 text-xs font-medium text-slate-700 sm:col-span-2"><span>Explanatory Comment</span><input aria-label={`${section.label} ${row.label} Explanatory Comment`} value={row.comment} onChange={(event) => updateReconLine(row.id, 'comment', event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-xs font-normal" placeholder="Enter explanatory comment" /></label>
                    </div>)}
                  </div>
                </section>];
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {activeTab === 'rcrd' && <button type="button" onClick={() => setRcrdRows((previous) => previous.length > 1 ? previous.slice(0, -1) : previous)} className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-700 hover:bg-rose-50">Remove Last Row</button>}
              {activeTab === 'rcb' && <button type="button" onClick={() => setRcbRows((previous) => previous.length > 1 ? previous.slice(0, -1) : previous)} className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-700 hover:bg-rose-50">Remove Last Row</button>}
              {activeTab === 'checks' && <button type="button" onClick={() => setCheckRows((previous) => previous.length > 1 ? previous.slice(0, -1) : previous)} className="rounded border border-rose-200 px-2 py-1 text-[11px] text-rose-700 hover:bg-rose-50">Remove Last Row</button>}
            </div>
          </div>

          {activeTab !== 'checks' && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <h3 className="text-xs font-semibold text-slate-800">Prepared and Certified</h3>
              <div className="text-sm font-semibold text-slate-700">SK Treasurer<div className="mt-1 flex min-h-10 items-center rounded-md border border-slate-300 bg-slate-100 px-3 py-2 text-sm font-medium text-slate-800">{currentTreasurerName}</div></div>
              <div className="text-sm font-semibold text-slate-700">Prepared By<div className="mt-1 flex min-h-10 items-center rounded-md border border-slate-300 bg-slate-100 px-3 py-2 text-sm font-medium text-slate-800">{currentTreasurerName}</div></div>
              <label className="block text-xs font-medium text-slate-700">Prepared Date<input type="date" value={common.preparedDate} onChange={(event) => setCommonField('preparedDate', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
              {activeTab === 'recon' && <>
                <h3 className="border-t border-slate-200 pt-3 text-xs font-semibold text-slate-800">Approved By</h3>
                <label className="block text-xs font-medium text-slate-700">Approved By<input value={recon.approvedBy} onChange={(event) => setReconField('approvedBy', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter approving official's name" /></label>
                <label className="block text-xs font-medium text-slate-700">Approved Date<input type="date" value={recon.approvedDate} onChange={(event) => setReconField('approvedDate', event.target.value)} className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs font-normal" placeholder="Enter date, e.g. 2026-12-09" /></label>
              </>}
            </div>
          )}
        </StandardFormContainer>

        <section className="min-w-0 space-y-4 xl:col-span-7">
          <StandardDocumentToolbar
            paperSize={paperSize}
            onPaperSizeChange={(next) => setPaperSize(next)}
            orientation={orientation}
            onOrientationChange={(next) => setOrientation(next)}
            onDatabase={() => void openDatabase()}
            zoom={previewZoom}
            onZoomChange={setPreviewZoom}
          />
          <StandardPreviewPages
            pages={previewPages}
            paperWidthMm={pageWidthMm}
            paperHeightMm={pageHeightMm}
            zoom={previewZoom}
            resetKey={`${activeTab}:${currentId}`}
            emptyMessage={isPreviewRendering ? 'Preparing document pages…' : 'Preview could not be rendered'}
            className="cashbank-preview-shell border-0 bg-transparent p-0 print:border-0 print:bg-transparent print:p-0"
          />
          <div aria-hidden="true" className="pointer-events-none" style={{ position: 'absolute', left: '-100000px', top: 0 }}>
            <div
              ref={sheetRef}
              aria-hidden="true"
              className="cashbank-print-sheet sk-document-paper pointer-events-none"
              style={{
                position: 'fixed', left: '-100000px', top: 0,
                width: `${basePageWidth}px`, minHeight: `${basePageHeight}px`, height: 'auto',
                padding: `${activeTab === 'recon' ? 15 : 8}mm`,
                fontFamily: 'Arial, Helvetica, sans-serif', transform: 'none',
              }}
            >
{renderDocument(currentSnapshot, true)}
            </div>
          </div>
        </section>
      </div>

      <SaveConfirmModal
        open={saveConfirmOpen}
        docLabel={currentTabMeta.label}
        recordTitle={currentRecordTitle}
        finalIdPreview={currentFinalId}
        isSaving={isSaving}
        onCancel={() => setSaveConfirmOpen(false)}
        onConfirm={() => void saveCurrentRecord()}
      />
      <StatusDialog dialog={statusDialog} onClose={closeStatusDialog} />

      {isDatabaseDialogOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 p-3 sm:p-4">
          <div className="flex max-h-[90vh] w-full max-w-[1500px] min-w-0 flex-col gap-4 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2"><Database className="h-4 w-4 text-sky-700" /><div><h3 className="text-base font-semibold text-slate-900">{currentTabMeta.label} Database ({filteredSavedRecords.length})</h3><p className="text-xs text-slate-500">Saved records from Supabase</p></div></div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void loadDatabaseRecords(true)} disabled={isLoadingDatabase} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${isLoadingDatabase ? 'animate-spin' : ''}`} />Refresh</button>
                <button type="button" onClick={() => setIsDatabaseDialogOpen(false)} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" /><input value={databaseSearch} onChange={(event) => setDatabaseSearch(event.target.value)} placeholder="Search by reference number, title, or date..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-sky-500 pl-9" /></div>
            <p className="text-[10px] text-slate-500">Archived records are hidden from this database list and remain retained in Supabase.</p>
            <div className="min-h-0 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-700"><tr><th className="px-3 py-2 text-left">Document No.</th><th className="px-3 py-2 text-left font-semibold">Unique ID (UUID)</th><th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-left font-semibold">Created At</th><th className="px-3 py-2 text-right">Prints</th><th className="px-3 py-2 text-right">Downloads</th><th className="px-3 py-2 text-right">Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-200">
                  {isLoadingDatabase ? Array.from({ length: 5 }).map((_, index) => (
                    <tr key={`cash-bank-loading-${index}`} aria-hidden="true">
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-20" /><ShimmerBlock className="mt-2 h-2.5 w-28" /></td>
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-36 max-w-full" /></td>
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-24" /></td><td className="px-3 py-3"><ShimmerBlock className="h-3 w-32" /></td>
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-14" /></td><td className="px-3 py-3"><ShimmerBlock className="h-3 w-8" /></td>
                      <td className="px-3 py-3"><div className="ml-auto flex w-fit gap-1.5"><ShimmerBlock className="h-7 w-14 rounded-md" /><ShimmerBlock className="h-7 w-20 rounded-md" /></div></td>
                    </tr>
                  )) : filteredSavedRecords.length === 0 ? <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">No saved records found for this module.</td></tr> : filteredSavedRecords.map((record) => (
                    <tr key={record.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono text-[10px] font-semibold text-sky-900">{record.finalId}</td>
                      <td className="px-3 py-2 font-mono text-[10px] text-slate-600 break-all">{record.id}</td>
                      <td className="px-3 py-2 text-slate-600">{record.dateText || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{record.createdAt ? new Date(record.createdAt).toLocaleString("en-PH", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{record.printCount}</td><td className="px-3 py-2 text-right tabular-nums">{record.downloadCount}</td>
                      <td className="px-3 py-2 text-right"><div className="inline-flex items-center gap-1.5">
                        <button type="button" onClick={() => { setIsDatabaseDialogOpen(false); setViewingRecord(record); }} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"><Eye className="h-4 w-4" />View</button>
                        <button type="button" onClick={() => setEditingRecord(record)} className="inline-flex items-center gap-1.5 rounded-md border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',minHeight:30,minWidth:64,padding:'6px 10px',border:'1px solid #7dd3fc',borderRadius:6,background:'#e0f2fe',color:'#075985',fontSize:12,fontWeight:700,visibility:'visible',opacity:1,cursor:'pointer'}}><Pencil className="h-4 w-4" />Edit</button>
                        <button type="button" onClick={() => setDeletingRecord(record)} className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100">Archive</button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {viewingRecord && (
        <div role="dialog" aria-modal="true" aria-label="Cash & Bank document preview" className="cashbank-view-dialog fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3">
          <div className="flex h-[92vh] max-h-[94vh] w-full max-w-[min(96vw,1250px)] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <Eye className="h-4 w-4 shrink-0 text-sky-700" />
                <h3 className="truncate text-sm font-semibold text-slate-900">
                  Document Preview — {viewingRecord.title || viewingRecord.finalId}
                  {viewingRecord.finalId ? ` (${viewingRecord.finalId})` : ''}
                </h3>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <DatabaseRowOutputActions
                  onPrint={() => handleDatabaseRowPrint(viewingRecord)}
                  onDownload={() => handleDatabaseRowDownload(viewingRecord)}
                />
                <button
                  type="button"
                  aria-label="Close preview"
                  onClick={() => setViewingRecord(null)}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto bg-transparent p-0">
              {(() => {
                const savedSnapshot = makeSnapshotFromSaved(viewingRecord);
                const savedLandscape = savedSnapshot.tab !== 'recon';
                const savedWidth = savedLandscape ? 297 : 210;
                const savedHeight = savedLandscape ? 210 : 297;
                return (
                  <StandardDocumentPreview
                    key={`cashbank-saved-${viewingRecord.tableName}-${viewingRecord.id}`}
                    paperWidthMm={savedWidth}
                    paperHeightMm={savedHeight}
                    marginMm={savedSnapshot.tab === 'recon' ? 15 : 8}
                    showZoom
                    renderScale={1.5}
                    refreshKey={`${viewingRecord.id}:${String(viewingRecord.raw.updated_at ?? viewingRecord.dateText)}`}
                  >
                    <div
                      className="cashbank-view-sheet sk-document-paper mx-auto w-full min-w-0 bg-white text-black"
                      style={{
                        boxSizing: 'border-box',
                        fontFamily: 'Arial, Helvetica, sans-serif',
                      }}
                    >
                      {renderDocument(savedSnapshot, true)}
                    </div>
                  </StandardDocumentPreview>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {editingRecord && (
        <DatabaseRecordEditDialog
          open={true}
          title={editingRecord.title}
          reference={editingRecord.finalId}
          value={editingRecord.raw}
          fieldGroups={CASH_BANK_EDIT_FIELD_GROUPS[editingRecord.tableName]}
          saving={isSavingRecordEdit}
          onClose={() => setEditingRecord(null)}
          onSave={saveDatabaseRecordEdit}
        />
      )}

      {pendingLoadRecord && (
        <div role="presentation" className="fixed inset-0 z-[2147483600] flex items-center justify-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="cashbank-load-title" className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <Pencil className="h-5 w-5 text-sky-700" />
              <h3 id="cashbank-load-title" className="text-base font-semibold text-slate-900">Load Record into Editor</h3>
            </div>
            <p className="text-sm leading-6 text-slate-600">
              Load <strong className="text-slate-900">{pendingLoadRecord.finalId}</strong> — {pendingLoadRecord.title} into the editor? This will replace the current form contents.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPendingLoadRecord(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={() => { const record = pendingLoadRecord; setPendingLoadRecord(null); loadSavedRecordIntoEditor(record); }} className="rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:from-sky-800 hover:to-indigo-700">Edit</button>
            </div>
          </section>
        </div>
      )}

      {deletingRecord && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-3 sm:p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center gap-2"><AlertCircle className="h-5 w-5 text-rose-600" /><h3 className="text-sm font-semibold text-slate-900">Archive Record?</h3></div>
            <p className="text-xs leading-relaxed text-slate-600">Archive <strong className="text-slate-900">{deletingRecord.finalId} — {deletingRecord.title}</strong> from the active list? The original document remains in the database and will be hidden from SK Desk.</p>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3"><button type="button" onClick={() => setDeletingRecord(null)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">Cancel</button><button type="button" onClick={() => void archiveSavedRecord()} className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700">Archive</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
