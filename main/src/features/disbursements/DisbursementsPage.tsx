import { useState, useRef, useEffect, useCallback } from 'react';
import DatabaseRecordEditDialog from '../../components/ui/DatabaseRecordEditDialog';
import { collectDocumentPageBreakHints, paginateCanvasWithMargins } from '../../components/ui/StandardDocumentPreview';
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
  Loader2,
  ChevronRight,
} from 'lucide-react';
import { PageTabs } from '../../components/ui/PageTabs';
import { GeneratedNumberField } from '../../components/ui/GeneratedNumberField';
import { StandardDocumentToolbar } from '../../components/ui/StandardDocumentToolbar';
import { PHILIPPINE_BANK_OPTIONS, StandardFormContainer } from '../../components/ui/FormControls';
import { StandardPreviewPages } from '../../components/ui/StandardPreviewPages';
import { StandardDocumentPreview } from '../../components/ui/StandardDocumentPreview';
import { printPreviewPages } from '../../lib/printPreview';
import { SaveConfirmModal } from '../../components/ui/SaveConfirmModal';
import {
  StatusDialog,
  StatusDialogState,
  INITIAL_STATUS_DIALOG,
} from '../../components/ui/StatusDialog';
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

type DisbursementTabKey = 'dv' | 'certification' | 'liquidation' | 'rer';
type PaperSizeKey = 'a4' | 'letter' | 'legal';
type PaperOrientation = 'portrait' | 'landscape';
type DisbursementSupabaseTable =
  | 'disbursement_voucher'
  | 'certification'
  | 'liquidation_reports'
  | 'reimbursement_expense_receipts';

const DISBURSEMENT_EDIT_FIELD_GROUPS: Record<DisbursementSupabaseTable, string[][]> = {
  disbursement_voucher: [['dv_date'], ['payee_name'], ['payee_address', 'payee_tin'], ['particulars'], ['items'], ['received_by_name', 'received_date'], ['check_number', 'check_date'], ['bank_name', 'bank_branch'], ['or_number', 'or_date']],
  certification: [['skc_date'], ['bank_recipient_title'], ['bank_name'], ['bank_address'], ['check_items'], ['signed_by_date'], ['received_by_name', 'received_date']],
  liquidation_reports: [['lr_date'], ['items'], ['cash_advance_dv_number', 'cash_advance_dv_date', 'amount_of_cash_advance'], ['refund_or_number', 'refund_or_date', 'amount_refunded'], ['accountable_official_name', 'accountable_official_date'], ['sk_chairperson_date', 'sk_treasurer_date']],
  reimbursement_expense_receipts: [['rer_date'], ['payee_name'], ['official_designation'], ['items'], ['certified_by_date', 'approved_by_date']],
};

interface ParticularLineItem {
  id: string;
  particulars: string;
  amount: number;
}

interface SkcCheckItem {
  id: string;
  accountNo: string;
  checkNo: string;
  date: string;
  payee: string;
  amount: number;
  purpose: string;
}

interface DisbursementPayload {
  activeTab: DisbursementTabKey;
  paperSize?: PaperSizeKey;
  orientation?: PaperOrientation;
  createdBy?: string;
  // Disbursement Voucher (DV)
  dvNumber: string;
  dvDate: string;
  dvPayeeName: string;
  dvPayeeAddress: string;
  dvPayeeTin: string;
  dvItems: ParticularLineItem[];
  dvBudgetOfficer: string;
  dvTreasurer: string;
  dvChairperson: string;
  dvReceivedBy: string;
  dvReceivedDate: string;
  dvCheckNo: string;
  dvCheckDate: string;
  dvBankName: string;
  dvBankBranch: string;
  dvOrNo: string;
  dvOrDate: string;
  // SK Certification (SKCC)
  skcNumber: string;
  skcDate: string;
  skcBankTitle: string;
  skcBankName: string;
  skcBankAddress: string;
  skcCheckItems: SkcCheckItem[];
  skcChairperson: string;
  skcDeliveredBy: string;
  skcDeliveredDate: string;
  skcReceivedBy: string;
  skcReceivedDate: string;
  // Liquidation Report (LR)
  lrNumber: string;
  lrDate: string;
  lrItems: ParticularLineItem[];
  lrCashAdvanceDvNo: string;
  lrCashAdvanceDvDate: string;
  lrCashAdvanceAmount: number;
  lrRefundOrNo: string;
  lrRefundOrDate: string;
  lrRefundAmount: number;
  lrAccountableOfficial: string;
  lrAccountableDate: string;
  lrChairperson: string;
  lrChairpersonDate: string;
  lrTreasurer: string;
  lrTreasurerDate: string;
  // Reimbursement Expense Receipt (RER)
  rerNumber: string;
  rerDate: string;
  rerPayeeName: string;
  rerOfficialDesignation: string;
  rerItems: ParticularLineItem[];
  rerCertifiedBy: string;
  rerCertifiedDate: string;
  rerApprovedBy: string;
  rerApprovedDate: string;
}

export interface DisbursementDbRecord {
  id: string;
  finalId: string;
  tableName: DisbursementSupabaseTable;
  docType: DisbursementTabKey;
  title: string;
  dateText: string;
  updatedAt: string;
  createdAt: string;
  raw: Record<string, unknown>;
  isArchived: boolean;
  printCount: number;
  downloadCount: number;
  payload: DisbursementPayload;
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

const AUTOSAVE_STORAGE_KEY = 'sk_disbursements_autosave_v1';

const PAPER_DIMENSIONS: Record<
  PaperSizeKey,
  { label: string; widthMm: number; heightMm: number; cssSize: string }
> = {
  a4: {
    label: 'A4 (210 × 297 mm)',
    widthMm: 210,
    heightMm: 297,
    cssSize: 'A4',
  },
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
  key: DisbursementTabKey;
  label: string;
  description: string;
  tableName: DisbursementSupabaseTable;
}[] = [
  {
    key: 'dv',
    label: 'Disbursement Voucher (DV)',
    description: 'Payment vouchers and obligation certifications',
    tableName: 'disbursement_voucher',
  },
  {
    key: 'certification',
    label: 'SK Certification',
    description: 'Official SK expenditure and fund availability certifications',
    tableName: 'certification',
  },
  {
    key: 'liquidation',
    label: 'Liquidation Report',
    description: 'Cash advance liquidations and supporting receipts',
    tableName: 'liquidation_reports',
  },
  {
    key: 'rer',
    label: 'Reimbursement Expense Receipt (RER)',
    description: 'Non-receipted minor expense certifications',
    tableName: 'reimbursement_expense_receipts',
  },
];

const FIXED_SK_CHAIRPERSON = 'HON. RANCE EMIL D. ACHACOSO';
const FIXED_SK_TREASURER = 'JAN MACKENXIE B. NAVARRO';
const FIXED_BUDGET_OFFICER = 'HON. ABIJAH MIGUEL C. PACANA';

const ACCOUNTABLE_OFFICIAL_OPTIONS: string[] = [
  'HON. RANCE EMIL D. ACHACOSO',
  'JAN MACKENXIE B. NAVARRO',
  'HON. ABIJAH MIGUEL C. PACANA',
  'HON. EFREN F. CORPUZ',
  'HON. MARY JULLIAN DEL PUERTO',
  'HON. ELRISH JOHN L. DAAYATA',
  'MR. ALVIN GABRIEL B. CAHOY',
  'HON. SHANNEN KATE M. RAMOS',
  'HON. RUCHELLE KYLE B. BAAL',
  'HON. DHAR KENZOE B. OBSIOMA',
];

const formatNumber = (n: number) =>
  (Number.isFinite(n) ? n : 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function formatAutoDashDate(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, '').slice(0, 8);
  if (digitsOnly.length <= 4) return digitsOnly;
  if (digitsOnly.length <= 6) {
    return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4)}`;
  }
  return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4, 6)}-${digitsOnly.slice(6)}`;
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
      .replace(/^_+|_+$/g, '') || 'Document'
  );
}

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

interface DisbursementDashboardPreviewProps {
  dashboardPreviewRecordId?: string;
  dashboardPreviewTableName?: DisbursementSupabaseTable;
}

export function DisbursementsPage({
  dashboardPreviewRecordId,
  dashboardPreviewTableName,
}: DisbursementDashboardPreviewProps = {}) {
  const [activeTab, setActiveTab] = useState<DisbursementTabKey>('dv');
  const [paperSize, setPaperSize] = useState<PaperSizeKey>('a4');
  const [orientation, setOrientation] = useState<PaperOrientation>('portrait');
  const [createdBy, setCreatedBy] = useState<string>(FIXED_SK_TREASURER);
  const [autosaveUserId, setAutosaveUserId] = useState('');

  useEffect(() => {
    let active = true;

    const resolveLoggedInUser = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const user = session?.user;
        if (!active || !user) return;
        setAutosaveUserId(user.id);

        const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
        const loggedUserName = String(
          meta.full_name ||
            meta.name ||
            meta.display_name ||
            user.email ||
            ''
        ).trim();

        if (loggedUserName) {
          setCreatedBy(loggedUserName);
        }
      } catch {
        // Ignore auth lookup issues
      }
    };

    void resolveLoggedInUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const user = session?.user;
      setAutosaveUserId(user?.id || '');
      if (!user) return;
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      const loggedUserName = String(
        meta.full_name ||
          meta.name ||
          meta.display_name ||
          user.email ||
          ''
      ).trim();
      if (loggedUserName) {
        setCreatedBy(loggedUserName);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const [, setIsConnectingSupabase] = useState<boolean>(false);
  const hasRestoredAutosaveRef = useRef<string>('');
  const skipAutosaveWriteRef = useRef(false);
  const autosaveStorageKey = autosaveUserId ? `${AUTOSAVE_STORAGE_KEY}_${autosaveUserId}` : '';

  const [isDatabaseDialogOpen, setIsDatabaseDialogOpen] =
    useState<boolean>(false);
  const [databaseSearch, setDatabaseSearch] = useState('');
  const [viewingRecord, setViewingRecord] =
    useState<DisbursementDbRecord | null>(null);
  const [viewingPreviewZoom, setViewingPreviewZoom] = useState(100);
  const [viewingPreviewPage, setViewingPreviewPage] = useState(0);
  const [isSavingRecordEdit, setIsSavingRecordEdit] = useState(false);
  const [editingRecord, setEditingRecord] =
    useState<DisbursementDbRecord | null>(null);
  const [deletingRecord, setDeletingRecord] =
    useState<DisbursementDbRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const [statusDialog, setStatusDialog] = useState<StatusDialogState>(
    INITIAL_STATUS_DIALOG
  );

  const showStatus = useCallback(
    (
      type: StatusDialogState['type'],
      title: string,
      message: string,
      detail?: string,
      hideButtons = false
    ) => {
      setStatusDialog({
        open: true,
        type,
        title,
        message,
        detail,
        hideButtons: hideButtons || isOfflineNow(),
      });
    },
    []
  );

  const showNoInternetDialog = useCallback(() => {
    setStatusDialog({
      open: true,
      type: 'warning',
      title: 'No Internet Connection',
      message:
        'You are currently offline. Your changes are automatically saved locally in this browser.',
      hideButtons: true,
      isOffline: true,
    });
  }, []);

  const closeStatusDialog = () => {
    if (isOfflineNow()) return;
    setStatusDialog((prev) => ({ ...prev, open: false, hideButtons: false }));
  };

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const [previewZoom, setPreviewZoom] = useState(100);

const zoomIn = () => {
  setPreviewZoom((prev) => Math.min(prev + 10, 200));
};

const zoomOut = () => {
  setPreviewZoom((prev) => Math.max(prev - 10, 50));
};

const resetZoom = () => setPreviewZoom(100);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [recordUuid, setRecordUuid] = useState<string>(() =>
    crypto.randomUUID()
  );
  const [, setFinalId] = useState<string>(() => generateUniqueDocNumber([]));
  const [dbRecords, setDbRecords] = useState<DisbursementDbRecord[]>([]);
  const [dashboardPreviewLoading, setDashboardPreviewLoading] = useState(Boolean(dashboardPreviewRecordId));
  const [dashboardPreviewError, setDashboardPreviewError] = useState<string | null>(null);

  const [usedDocNumbers, setUsedDocNumbers] = useState<string[]>([]);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState<boolean>(false);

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

  const openFloatingInput = (
    el: HTMLInputElement,
    type: 'text' | 'number',
    value: string | number,
    onCommit: (nextVal: string) => void,
    align: 'left' | 'right' = 'left'
  ) => {
    const rect = el.getBoundingClientRect();
    const expandedWidth = Math.max(rect.width + 80, 165);
    const maxLeft = Math.max(8, window.innerWidth - expandedWidth - 12);
    const clampedLeft = Math.min(Math.max(8, rect.left - 18), maxLeft);

    const displayValue =
      type === 'number' && (value === 0 || value === '0') ? '' : value;

    setFloatingInput({
      visible: true,
      top: rect.top - 4,
      left: clampedLeft,
      width: expandedWidth,
      height: Math.max(rect.height + 8, 32),
      type,
      value: displayValue,
      align,
      onCommit,
    });

    requestAnimationFrame(() => {
      floatingRef.current?.focus();
      floatingRef.current?.select();
    });
  };

  const closeFloatingInput = () => {
    setFloatingInput((prev) => ({ ...prev, visible: false }));
  };

  // 1. Disbursement Voucher (DV)
  const [dvNumber, setDvNumber] = useState<string>(() =>
    generateUniqueDocNumber([])
  );
  const [dvDate, setDvDate] = useState('2026-11-24');
  const [dvPayeeName, setDvPayeeName] = useState("Selwyn's Catering Services");
  const [dvPayeeAddress, setDvPayeeAddress] = useState('D-4 Puntod, CDOC');
  const [dvPayeeTin, setDvPayeeTin] = useState('648-297-215-00000');
  const [dvItems, setDvItems] = useState<ParticularLineItem[]>([
    {
      id: 'dv-1',
      particulars: 'Payment for catering services',
      amount: 0,
    },
  ]);
  const dvBudgetOfficer = FIXED_BUDGET_OFFICER;
  const dvTreasurer = FIXED_SK_TREASURER;
  const dvChairperson = FIXED_SK_CHAIRPERSON;
  const [dvReceivedBy, setDvReceivedBy] = useState('');
  const [dvReceivedDate, setDvReceivedDate] = useState('');
  const [dvCheckNo, setDvCheckNo] = useState('');
  const [dvCheckDate, setDvCheckDate] = useState('');
  const [dvBankName, setDvBankName] = useState('');
  const [dvBankBranch, setDvBankBranch] = useState('');
  const [dvOrNo, setDvOrNo] = useState('');
  const [dvOrDate, setDvOrDate] = useState('');

  // 2. SK Certification (certification)
  const [skcNumber, setSkcNumber] = useState<string>(() =>
    generateUniqueDocNumber([])
  );
  const [skcDate, setSkcDate] = useState('2026-11-24');
  const [skcBankTitle, setSkcBankTitle] = useState('The Bank Manager');
  const [skcBankName, setSkcBankName] = useState('');
  const [skcBankAddress, setSkcBankAddress] = useState('');
  const [skcCheckItems, setSkcCheckItems] = useState<SkcCheckItem[]>(Array.from({ length: 3 }, (_, index) => ({
    id: `skc-${index + 1}`, accountNo: '', checkNo: '', date: '', payee: '', amount: 0, purpose: '',
  })));
  const [expandedSkcCheckRows, setExpandedSkcCheckRows] = useState<string[]>(['skc-1']);
  const skcChairperson = FIXED_SK_CHAIRPERSON;
  const skcDeliveredBy = FIXED_SK_TREASURER;
  const [skcDeliveredDate, setSkcDeliveredDate] = useState('');
  const [skcReceivedBy, setSkcReceivedBy] = useState('');
  const [skcReceivedDate, setSkcReceivedDate] = useState('');

  // 3. Liquidation Report (liquidation)
  const [lrNumber, setLrNumber] = useState<string>(() =>
    generateUniqueDocNumber([])
  );
  const [lrDate, setLrDate] = useState('2026-11-24');
  const [lrItems, setLrItems] = useState<ParticularLineItem[]>([
    {
      id: 'lr-1',
      particulars: '',
      amount: 0,
    },
  ]);
  const [lrCashAdvanceDvNo, setLrCashAdvanceDvNo] = useState('');
  const [lrCashAdvanceDvDate, setLrCashAdvanceDvDate] = useState('');
  const [lrCashAdvanceAmount, setLrCashAdvanceAmount] = useState<number>(0);
  const [lrRefundOrNo, setLrRefundOrNo] = useState('');
  const [lrRefundOrDate, setLrRefundOrDate] = useState('');
  const [lrRefundAmount, setLrRefundAmount] = useState<number>(0);
  const [lrAccountableOfficial, setLrAccountableOfficial] = useState(
    ACCOUNTABLE_OFFICIAL_OPTIONS[0]
  );
  const [lrAccountableDate, setLrAccountableDate] = useState('');
  const lrChairperson = FIXED_SK_CHAIRPERSON;
  const [lrChairpersonDate, setLrChairpersonDate] = useState('');
  const lrTreasurer = FIXED_SK_TREASURER;
  const [lrTreasurerDate, setLrTreasurerDate] = useState('');

  // 4. Reimbursement Expense Receipt (rer)
  const [rerNumber, setRerNumber] = useState<string>(() =>
    generateUniqueDocNumber([])
  );
  const [rerDate, setRerDate] = useState('2026-11-24');
  const [rerPayeeName, setRerPayeeName] = useState('');
  const [rerOfficialDesignation, setRerOfficialDesignation] =
    useState('SK Official');
  const [rerItems, setRerItems] = useState<ParticularLineItem[]>([
    {
      id: 'rer-1',
      particulars: '',
      amount: 0,
    },
  ]);
  const rerCertifiedBy = FIXED_SK_TREASURER;
  const [rerCertifiedDate, setRerCertifiedDate] = useState('');
  const rerApprovedBy = FIXED_SK_CHAIRPERSON;
  const [rerApprovedDate, setRerApprovedDate] = useState('');

  const buildCurrentPayload = useCallback(
    (): DisbursementPayload => ({
      activeTab,
      paperSize,
      orientation,
      createdBy: (createdBy || FIXED_SK_TREASURER).trim(),
      dvNumber,
      dvDate,
      dvPayeeName,
      dvPayeeAddress,
      dvPayeeTin,
      dvItems,
      dvBudgetOfficer,
      dvTreasurer,
      dvChairperson,
      dvReceivedBy,
      dvReceivedDate,
      dvCheckNo,
      dvCheckDate,
      dvBankName,
      dvBankBranch,
      dvOrNo,
      dvOrDate,
      skcNumber,
      skcDate,
      skcBankTitle,
      skcBankName,
      skcBankAddress,
      skcCheckItems,
      skcChairperson,
      skcDeliveredBy,
      skcDeliveredDate,
      skcReceivedBy,
      skcReceivedDate,
      lrNumber,
      lrDate,
      lrItems,
      lrCashAdvanceDvNo,
      lrCashAdvanceDvDate,
      lrCashAdvanceAmount,
      lrRefundOrNo,
      lrRefundOrDate,
      lrRefundAmount,
      lrAccountableOfficial,
      lrAccountableDate,
      lrChairperson,
      lrChairpersonDate,
      lrTreasurer,
      lrTreasurerDate,
      rerNumber,
      rerDate,
      rerPayeeName,
      rerOfficialDesignation,
      rerItems,
      rerCertifiedBy,
      rerCertifiedDate,
      rerApprovedBy,
      rerApprovedDate,
    }),
    [
      activeTab,
      paperSize,
      orientation,
      createdBy,
      dvNumber,
      dvDate,
      dvPayeeName,
      dvPayeeAddress,
      dvPayeeTin,
      dvItems,
      dvBudgetOfficer,
      dvTreasurer,
      dvChairperson,
      dvReceivedBy,
      dvReceivedDate,
      dvCheckNo,
      dvCheckDate,
      dvBankName,
      dvBankBranch,
      dvOrNo,
      dvOrDate,
      skcNumber,
      skcDate,
      skcBankTitle,
      skcBankName,
      skcBankAddress,
      skcCheckItems,
      skcChairperson,
      skcDeliveredBy,
      skcDeliveredDate,
      skcReceivedBy,
      skcReceivedDate,
      lrNumber,
      lrDate,
      lrItems,
      lrCashAdvanceDvNo,
      lrCashAdvanceDvDate,
      lrCashAdvanceAmount,
      lrRefundOrNo,
      lrRefundOrDate,
      lrRefundAmount,
      lrAccountableOfficial,
      lrAccountableDate,
      lrChairperson,
      lrChairpersonDate,
      lrTreasurer,
      lrTreasurerDate,
      rerNumber,
      rerDate,
      rerPayeeName,
      rerOfficialDesignation,
      rerItems,
      rerCertifiedBy,
      rerCertifiedDate,
      rerApprovedBy,
      rerApprovedDate,
    ]
  );

  const writeAutosaveNow = useCallback(
    (overrideUuid?: string, overridePayload?: DisbursementPayload) => {
      try {
        const snapshot = {
          id: overrideUuid ?? recordUuid,
          savedAt: new Date().toISOString(),
          payload: overridePayload ?? buildCurrentPayload(),
        };
        window.localStorage.setItem(
          autosaveStorageKey,
          JSON.stringify(snapshot)
        );
      } catch {
        // Ignore storage quota or restricted storage errors
      }
    },
    [autosaveStorageKey, buildCurrentPayload, recordUuid]
  );

  const applyPayloadToEditor = useCallback(
    (p: Partial<DisbursementPayload>, overrideUuid?: string) => {
      if (overrideUuid) setRecordUuid(overrideUuid);
      if (p.activeTab) setActiveTab(p.activeTab);
      if (p.paperSize) setPaperSize(p.paperSize);
      if (p.orientation) setOrientation(p.orientation);
      if (p.createdBy !== undefined) setCreatedBy(p.createdBy);
      if (p.dvNumber !== undefined) {
        setDvNumber(p.dvNumber.trim() || generateUniqueDocNumber([]));
      }
      if (p.dvDate !== undefined) setDvDate(p.dvDate);
      if (p.dvPayeeName !== undefined) setDvPayeeName(p.dvPayeeName);
      if (p.dvPayeeAddress !== undefined) setDvPayeeAddress(p.dvPayeeAddress);
      if (p.dvPayeeTin !== undefined) setDvPayeeTin(p.dvPayeeTin);
      if (Array.isArray(p.dvItems)) setDvItems(p.dvItems);
      if (p.dvReceivedBy !== undefined) setDvReceivedBy(p.dvReceivedBy);
      if (p.dvReceivedDate !== undefined) setDvReceivedDate(p.dvReceivedDate);
      if (p.dvCheckNo !== undefined) setDvCheckNo(p.dvCheckNo);
      if (p.dvCheckDate !== undefined) setDvCheckDate(p.dvCheckDate);
      if (p.dvBankName !== undefined) setDvBankName(p.dvBankName);
      if (p.dvBankBranch !== undefined) setDvBankBranch(p.dvBankBranch);
      if (p.dvOrNo !== undefined) setDvOrNo(p.dvOrNo);
      if (p.dvOrDate !== undefined) setDvOrDate(p.dvOrDate);
      if (p.skcNumber !== undefined) {
        setSkcNumber(p.skcNumber.trim() || generateUniqueDocNumber([]));
      }
      if (p.skcDate !== undefined) setSkcDate(p.skcDate);
      if (p.skcBankTitle !== undefined) setSkcBankTitle(p.skcBankTitle);
      if (p.skcBankName !== undefined) setSkcBankName(p.skcBankName);
      if (p.skcBankAddress !== undefined) setSkcBankAddress(p.skcBankAddress);
      if (Array.isArray(p.skcCheckItems)) setSkcCheckItems(p.skcCheckItems);
      if (p.skcDeliveredDate !== undefined)
        setSkcDeliveredDate(p.skcDeliveredDate);
      if (p.skcReceivedBy !== undefined) setSkcReceivedBy(p.skcReceivedBy);
      if (p.skcReceivedDate !== undefined)
        setSkcReceivedDate(p.skcReceivedDate);
      if (p.lrNumber !== undefined) {
        setLrNumber(p.lrNumber.trim() || generateUniqueDocNumber([]));
      }
      if (p.lrDate !== undefined) setLrDate(p.lrDate);
      if (Array.isArray(p.lrItems)) setLrItems(p.lrItems);
      if (p.lrCashAdvanceDvNo !== undefined)
        setLrCashAdvanceDvNo(p.lrCashAdvanceDvNo);
      if (p.lrCashAdvanceDvDate !== undefined)
        setLrCashAdvanceDvDate(p.lrCashAdvanceDvDate);
      if (p.lrCashAdvanceAmount !== undefined)
        setLrCashAdvanceAmount(p.lrCashAdvanceAmount);
      if (p.lrRefundOrNo !== undefined) setLrRefundOrNo(p.lrRefundOrNo);
      if (p.lrRefundOrDate !== undefined) setLrRefundOrDate(p.lrRefundOrDate);
      if (p.lrRefundAmount !== undefined) setLrRefundAmount(p.lrRefundAmount);
      if (p.lrAccountableOfficial !== undefined)
        setLrAccountableOfficial(
          p.lrAccountableOfficial || ACCOUNTABLE_OFFICIAL_OPTIONS[0]
        );
      if (p.lrAccountableDate !== undefined)
        setLrAccountableDate(p.lrAccountableDate);
      if (p.lrChairpersonDate !== undefined)
        setLrChairpersonDate(p.lrChairpersonDate);
      if (p.lrTreasurerDate !== undefined)
        setLrTreasurerDate(p.lrTreasurerDate);
      if (p.rerNumber !== undefined) {
        setRerNumber(p.rerNumber.trim() || generateUniqueDocNumber([]));
      }
      if (p.rerDate !== undefined) setRerDate(p.rerDate);
      if (p.rerPayeeName !== undefined) setRerPayeeName(p.rerPayeeName);
      if (p.rerOfficialDesignation !== undefined)
        setRerOfficialDesignation(p.rerOfficialDesignation);
      if (Array.isArray(p.rerItems)) setRerItems(p.rerItems);
      if (p.rerCertifiedDate !== undefined)
        setRerCertifiedDate(p.rerCertifiedDate);
      if (p.rerApprovedDate !== undefined)
        setRerApprovedDate(p.rerApprovedDate);
    },
    []
  );

  useEffect(() => {
    if (!autosaveStorageKey || hasRestoredAutosaveRef.current === autosaveStorageKey) return;
    hasRestoredAutosaveRef.current = autosaveStorageKey;
    try {
      const raw = window.localStorage.getItem(autosaveStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        id?: string;
        payload?: Partial<DisbursementPayload>;
      };
      if (parsed?.payload) {
        skipAutosaveWriteRef.current = true;
        applyPayloadToEditor(parsed.payload, parsed.id);
      }
    } catch {
      // Ignore storage read errors
    }
  }, [applyPayloadToEditor, autosaveStorageKey]);

  useEffect(() => {
    if (!autosaveStorageKey || hasRestoredAutosaveRef.current !== autosaveStorageKey) return;
    if (skipAutosaveWriteRef.current) {
      skipAutosaveWriteRef.current = false;
      return;
    }
    writeAutosaveNow();

    const intervalId = window.setInterval(() => writeAutosaveNow(), 1000);
    const flush = () => writeAutosaveNow();

    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [autosaveStorageKey, writeAutosaveNow]);

  const getCurrentRecordTitle = useCallback((): string => {
    if (activeTab === 'dv') return dvPayeeName || `DV ${dvNumber}`;
    if (activeTab === 'certification') return skcBankName || `SKCC ${skcNumber}`;
    if (activeTab === 'liquidation')
      return lrAccountableOfficial || `LR ${lrNumber}`;
    return rerPayeeName || `RER ${rerNumber}`;
  }, [
    activeTab,
    dvPayeeName,
    dvNumber,
    skcBankName,
    skcNumber,
    lrAccountableOfficial,
    lrNumber,
    rerPayeeName,
    rerNumber,
  ]);

  const hydrateNumbersFromDbRows = useCallback((rows: DisbursementDbRecord[]) => {
    const allNos = rows
      .map((r) => r.finalId)
      .filter((v): v is string => Boolean(v));
    setUsedDocNumbers((prev) => Array.from(new Set([...prev, ...allNos])));

    const dvNos = rows
      .filter((r) => r.docType === 'dv')
      .map((r) => r.finalId || r.payload?.dvNumber)
      .filter((v): v is string => Boolean(v));
    const skcNos = rows
      .filter((r) => r.docType === 'certification')
      .map((r) => r.finalId || r.payload?.skcNumber)
      .filter((v): v is string => Boolean(v));
    const lrNos = rows
      .filter((r) => r.docType === 'liquidation')
      .map((r) => r.finalId || r.payload?.lrNumber)
      .filter((v): v is string => Boolean(v));
    const rerNos = rows
      .filter((r) => r.docType === 'rer')
      .map((r) => r.finalId || r.payload?.rerNumber)
      .filter((v): v is string => Boolean(v));

    setDvNumber((curr) =>
      dvNos.includes(curr) ? generateUniqueDocNumber(dvNos) : curr
    );
    setSkcNumber((curr) =>
      skcNos.includes(curr) ? generateUniqueDocNumber(skcNos) : curr
    );
    setLrNumber((curr) =>
      lrNos.includes(curr) ? generateUniqueDocNumber(lrNos) : curr
    );
    setRerNumber((curr) =>
      rerNos.includes(curr) ? generateUniqueDocNumber(rerNos) : curr
    );
  }, []);

  const loadDisbursementRecordsFromSupabase = useCallback(
    async (silentIfOffline = false, onlyActiveTab = false): Promise<DisbursementDbRecord[]> => {
      if (isOfflineNow()) {
        if (!silentIfOffline) {
          showNoInternetDialog();
        }
        return [];
      }

      const collected: DisbursementDbRecord[] = [];

      const tabResults = await Promise.all(
        TABS
          .filter((tab) => (!dashboardPreviewTableName || tab.tableName === dashboardPreviewTableName) && (!onlyActiveTab || Boolean(dashboardPreviewRecordId) || tab.key === activeTab))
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
          const savedPayload =
            typeof row.payload === 'object' && row.payload !== null
              ? (row.payload as Partial<DisbursementPayload>)
              : {};

          const dvNo = String(row.dv_number ?? savedPayload.dvNumber ?? '');
          const skcNo = String(row.skc_number ?? savedPayload.skcNumber ?? '');
          const lrNo = String(row.lr_number ?? savedPayload.lrNumber ?? '');
          const rerNo = String(row.rer_number ?? savedPayload.rerNumber ?? '');

          const finalDocId =
            tab.key === 'dv'
              ? dvNo || id.slice(0, 8).toUpperCase()
              : tab.key === 'certification'
              ? skcNo || id.slice(0, 8).toUpperCase()
              : tab.key === 'liquidation'
              ? lrNo || id.slice(0, 8).toUpperCase()
              : rerNo || id.slice(0, 8).toUpperCase();

          const recTitle = String(
            row.payee_name ??
              row.bank_name ??
              row.accountable_official_name ??
              savedPayload.dvPayeeName ??
              savedPayload.skcBankName ??
              savedPayload.lrAccountableOfficial ??
              savedPayload.rerPayeeName ??
              `Untitled ${tab.label}`
          );

          const recDate = String(
            row.dv_date ??
              row.skc_date ??
              row.lr_date ??
              row.rer_date ??
              savedPayload.dvDate ??
              savedPayload.skcDate ??
              savedPayload.lrDate ??
              savedPayload.rerDate ??
              ''
          );

          const payload: DisbursementPayload = {
            activeTab: tab.key,
            paperSize:
              (row.paper_size as PaperSizeKey) ||
              savedPayload.paperSize ||
              'a4',
            orientation:
              (row.orientation as PaperOrientation) ||
              savedPayload.orientation ||
              'portrait',
            createdBy: String(row.created_by ?? savedPayload.createdBy ?? ''),
            dvNumber: dvNo || generateUniqueDocNumber([]),
            dvDate: String(row.dv_date ?? savedPayload.dvDate ?? '2026-11-24'),
            dvPayeeName: String(
              row.payee_name ?? savedPayload.dvPayeeName ?? ''
            ),
            dvPayeeAddress: String(
              row.payee_address ?? savedPayload.dvPayeeAddress ?? ''
            ),
            dvPayeeTin: String(row.payee_tin ?? savedPayload.dvPayeeTin ?? ''),
            dvItems:
              Array.isArray(row.items) && tab.key === 'dv'
                ? (row.items as ParticularLineItem[])
                : savedPayload.dvItems ?? [],
            dvBudgetOfficer: FIXED_BUDGET_OFFICER,
            dvTreasurer: FIXED_SK_TREASURER,
            dvChairperson: FIXED_SK_CHAIRPERSON,
            dvReceivedBy: String(
              row.received_by_name ?? savedPayload.dvReceivedBy ?? ''
            ),
            dvReceivedDate: String(
              row.received_date ?? savedPayload.dvReceivedDate ?? ''
            ),
            dvCheckNo: String(
              row.check_number ?? savedPayload.dvCheckNo ?? ''
            ),
            dvCheckDate: String(
              row.check_date ?? savedPayload.dvCheckDate ?? ''
            ),
            dvBankName: String(row.bank_name ?? savedPayload.dvBankName ?? ''),
            dvBankBranch: String(
              row.bank_branch ?? savedPayload.dvBankBranch ?? ''
            ),
            dvOrNo: String(row.or_number ?? savedPayload.dvOrNo ?? ''),
            dvOrDate: String(row.or_date ?? savedPayload.dvOrDate ?? ''),
            skcNumber: skcNo || generateUniqueDocNumber([]),
            skcDate: String(
              row.skc_date ?? savedPayload.skcDate ?? '2026-11-24'
            ),
            skcBankTitle: String(
              row.bank_recipient_title ??
                savedPayload.skcBankTitle ??
                'The Bank Manager'
            ),
            skcBankName: String(
              row.bank_name ?? savedPayload.skcBankName ?? ''
            ),
            skcBankAddress: String(
              row.bank_address ?? savedPayload.skcBankAddress ?? ''
            ),
            skcCheckItems:
              Array.isArray(row.check_items) && tab.key === 'certification'
                ? (row.check_items as SkcCheckItem[])
                : savedPayload.skcCheckItems ?? [],
            skcChairperson: FIXED_SK_CHAIRPERSON,
            skcDeliveredBy: FIXED_SK_TREASURER,
            skcDeliveredDate: String(
              row.signed_by_date ?? savedPayload.skcDeliveredDate ?? ''
            ),
            skcReceivedBy: String(
              row.received_by_name ?? savedPayload.skcReceivedBy ?? ''
            ),
            skcReceivedDate: String(
              row.received_date ?? savedPayload.skcReceivedDate ?? ''
            ),
            lrNumber: lrNo || generateUniqueDocNumber([]),
            lrDate: String(row.lr_date ?? savedPayload.lrDate ?? '2026-11-24'),
            lrItems:
              Array.isArray(row.items) && tab.key === 'liquidation'
                ? (row.items as ParticularLineItem[])
                : savedPayload.lrItems ?? [],
            lrCashAdvanceDvNo: String(
              row.cash_advance_dv_number ?? savedPayload.lrCashAdvanceDvNo ?? ''
            ),
            lrCashAdvanceDvDate: String(
              row.cash_advance_dv_date ?? savedPayload.lrCashAdvanceDvDate ?? ''
            ),
            lrCashAdvanceAmount: Number(
              row.amount_of_cash_advance ??
                savedPayload.lrCashAdvanceAmount ??
                0
            ),
            lrRefundOrNo: String(
              row.refund_or_number ?? savedPayload.lrRefundOrNo ?? ''
            ),
            lrRefundOrDate: String(
              row.refund_or_date ?? savedPayload.lrRefundOrDate ?? ''
            ),
            lrRefundAmount: Number(
              row.amount_refunded ?? savedPayload.lrRefundAmount ?? 0
            ),
            lrAccountableOfficial: String(
              row.accountable_official_name ??
                savedPayload.lrAccountableOfficial ??
                ACCOUNTABLE_OFFICIAL_OPTIONS[0]
            ),
            lrAccountableDate: String(
              row.accountable_official_date ??
                savedPayload.lrAccountableDate ??
                ''
            ),
            lrChairperson: FIXED_SK_CHAIRPERSON,
            lrChairpersonDate: String(
              row.sk_chairperson_date ?? savedPayload.lrChairpersonDate ?? ''
            ),
            lrTreasurer: FIXED_SK_TREASURER,
            lrTreasurerDate: String(
              row.sk_treasurer_date ?? savedPayload.lrTreasurerDate ?? ''
            ),
            rerNumber: rerNo || generateUniqueDocNumber([]),
            rerDate: String(
              row.rer_date ?? savedPayload.rerDate ?? '2026-11-24'
            ),
            rerPayeeName: String(
              row.payee_name ?? savedPayload.rerPayeeName ?? ''
            ),
            rerOfficialDesignation: String(
              row.official_designation ??
                savedPayload.rerOfficialDesignation ??
                'SK Official'
            ),
            rerItems:
              Array.isArray(row.items) && tab.key === 'rer'
                ? (row.items as ParticularLineItem[])
                : savedPayload.rerItems ?? [],
            rerCertifiedBy: FIXED_SK_TREASURER,
            rerCertifiedDate: String(
              row.certified_by_date ?? savedPayload.rerCertifiedDate ?? ''
            ),
            rerApprovedBy: FIXED_SK_CHAIRPERSON,
            rerApprovedDate: String(
              row.approved_by_date ?? savedPayload.rerApprovedDate ?? ''
            ),
          };

          collected.push({
            id,
            finalId: finalDocId,
            tableName: tab.tableName,
            docType: tab.key,
            title: recTitle,
            dateText: recDate,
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
      hydrateNumbersFromDbRows(collected);
      return collected;
    },
    [hydrateNumbersFromDbRows, showNoInternetDialog, dashboardPreviewRecordId, dashboardPreviewTableName, activeTab]
  );

  useEffect(() => {
    let active = true;

    if (dashboardPreviewRecordId && dashboardPreviewTableName) {
      setDashboardPreviewLoading(true);
      setDashboardPreviewError(null);
      void loadDisbursementRecordsFromSupabase(true)
        .then((loaded) => {
          if (active && !loaded.some((record) => record.id === dashboardPreviewRecordId && record.tableName === dashboardPreviewTableName && !record.isArchived)) {
            setDashboardPreviewError('The saved Disbursement document is unavailable or access is restricted.');
          }
        })
        .catch((error) => {
          if (active) setDashboardPreviewError(error instanceof Error ? error.message : 'Unable to load the saved Disbursement document.');
        })
        .finally(() => {
          if (active) setDashboardPreviewLoading(false);
        });
      return () => {
        active = false;
      };
    }

    const handleOffline = () => {
      if (!active) return;
      writeAutosaveNow();
      showNoInternetDialog();
    };

    const handleOnline = () => {
      if (!active) return;
      setStatusDialog((prev) =>
        prev.hideButtons ? { ...prev, open: false, hideButtons: false } : prev
      );
      void loadDisbursementRecordsFromSupabase(true).catch(() => {});
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    if (isOfflineNow()) {
      showNoInternetDialog();
      return () => {
        active = false;
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('online', handleOnline);
      };
    }

    const initLoad = async () => {
      try {
        const connected = await checkSupabaseConnected();
        if (!active) return;
        if (!connected) {
          await ensureSupabaseConnected(setIsConnectingSupabase);
        }
        await loadDisbursementRecordsFromSupabase(true, true);
      } catch {
        // Ignore offline errors
      }
    };

    void initLoad();

    return () => {
      active = false;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [loadDisbursementRecordsFromSupabase, showNoInternetDialog, writeAutosaveNow]);

  const currentTabMeta = TABS.find((t) => t.key === activeTab) ?? TABS[0];
  const activeSavedRecord = dbRecords.find((record) => record.id === recordUuid && record.tableName === currentTabMeta.tableName);

  const filteredDbRecords = dbRecords.filter(
    (rec) => !rec.isArchived &&
      (rec.docType === activeTab || rec.tableName === currentTabMeta.tableName) &&
      `${rec.finalId} $ ${rec.dateText} ${rec.docType}`.toLowerCase().includes(databaseSearch.trim().toLowerCase())
  );

  const dvTotal = dvItems.reduce((sum, r) => sum + r.amount, 0);
  const skcTotal = skcCheckItems.reduce((sum, r) => sum + r.amount, 0);
  const lrTotalSpent = lrItems.reduce((sum, r) => sum + r.amount, 0);
  const lrAmountToBeReimbursed = Math.max(
    0,
    lrTotalSpent - lrCashAdvanceAmount - lrRefundAmount
  );
  const rerTotal = rerItems.reduce((sum, r) => sum + r.amount, 0);

  const getDefaultFinalIdForCurrentTab = (): string => {
    if (activeTab === 'dv') return dvNumber;
    if (activeTab === 'certification') return skcNumber;
    if (activeTab === 'liquidation') return lrNumber;
    return rerNumber;
  };

  const handleGenerateNewNumberForCurrentTab = () => {
    const dbNosForTab = dbRecords
      .filter((r) => r.docType === activeTab)
      .map((r) => r.finalId);

    if (activeTab === 'dv') {
      const next = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbNosForTab,
        dvNumber,
      ]);
      setUsedDocNumbers((prev) => Array.from(new Set([...prev, dvNumber, next])));
      setRecordUuid(crypto.randomUUID());
      setFinalId(next);
      setDvNumber(next);
    } else if (activeTab === 'certification') {
      const next = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbNosForTab,
        skcNumber,
      ]);
      setUsedDocNumbers((prev) =>
        Array.from(new Set([...prev, skcNumber, next]))
      );
      setRecordUuid(crypto.randomUUID());
      setFinalId(next);
      setSkcNumber(next);
    } else if (activeTab === 'liquidation') {
      const next = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbNosForTab,
        lrNumber,
      ]);
      setUsedDocNumbers((prev) => Array.from(new Set([...prev, lrNumber, next])));
      setRecordUuid(crypto.randomUUID());
      setFinalId(next);
      setLrNumber(next);
    } else {
      const next = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbNosForTab,
        rerNumber,
      ]);
      setUsedDocNumbers((prev) =>
        Array.from(new Set([...prev, rerNumber, next]))
      );
      setRecordUuid(crypto.randomUUID());
      setFinalId(next);
      setRerNumber(next);
    }
  };

  const paperSpec = PAPER_DIMENSIONS[paperSize];
  const pageWidthMm =
    orientation === 'portrait' ? paperSpec.widthMm : paperSpec.heightMm;
  const pageMinHeightMm =
    orientation === 'portrait' ? paperSpec.heightMm : paperSpec.widthMm;


  // Render the full document off-screen, then show it as fixed-size paper pages.
  // This prevents long records from stretching one preview sheet vertically.
  useEffect(() => {
    const source = sheetRef.current;
    if (!source) return;
    setPreviewPages([]);
    setPreviewError(null);

    let timer: ReturnType<typeof window.setTimeout> | undefined;
    let renderId = 0;
    let disposed = false;

    const renderPreview = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const thisRender = ++renderId;
        try {
          const { default: html2canvas } = await import('html2canvas-pro');

          // html2canvas cannot reliably capture an element positioned far outside
          // the viewport. Clone the paper into a temporary in-viewport host.
          const captureHost = document.createElement('div');
          const captureId = `sk-paper-capture-${activeTab}-${thisRender}`;
          captureHost.id = captureId;
          captureHost.style.position = 'fixed';
          captureHost.style.left = '0';
          captureHost.style.top = '0';
          captureHost.style.zIndex = '2147483000';
          captureHost.style.opacity = '0';
          captureHost.style.pointerEvents = 'none';
          captureHost.style.background = '#ffffff';

          const captureClone = source.cloneNode(true) as HTMLElement;
          captureClone.style.position = 'static';
          captureClone.style.left = 'auto';
          captureClone.style.top = 'auto';
          captureClone.style.zIndex = 'auto';
          captureClone.style.margin = '0';
          captureClone.style.boxShadow = 'none';
          captureClone.style.transform = 'none';
          captureClone.style.visibility = 'visible';
          captureHost.appendChild(captureClone);
          document.body.appendChild(captureHost);

          let canvas: HTMLCanvasElement;
          let pageBreakHints: ReturnType<typeof collectDocumentPageBreakHints> | undefined;
          try {
            canvas = await html2canvas(captureClone, {
              scale: 1.5,
              useCORS: true,
              backgroundColor: '#ffffff',
              logging: false,
              onclone: (clonedDocument) => {
                const host = clonedDocument.getElementById(captureId);
                if (host) {
                  host.style.opacity = '1';
                  host.style.zIndex = '2147483000';
                }
              },
            });
            pageBreakHints = collectDocumentPageBreakHints(captureClone, canvas, pageWidthMm, pageMinHeightMm, 12);
          } finally {
            captureHost.remove();
          }

          if (disposed || thisRender !== renderId || canvas.width === 0) return;
          setPreviewError(null);

          const pageCanvases = paginateCanvasWithMargins(canvas, pageWidthMm, pageMinHeightMm, 12, pageBreakHints);
          const pages = pageCanvases.map((pageCanvas) => pageCanvas.toDataURL('image/png'));
          if (!disposed && thisRender === renderId) setPreviewPages(pages);
        } catch (error) {
          console.error('Could not create paginated paper preview:', error);
          if (!disposed && thisRender === renderId) {
            setPreviewError(
              error instanceof Error ? error.message : 'Could not render the page preview.'
            );
          }
        }
      }, 180);
    };

    const observer = new MutationObserver(renderPreview);
    observer.observe(source, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    source.addEventListener('input', renderPreview, true);
    source.addEventListener('change', renderPreview, true);
    window.addEventListener('skdesk:refresh-document-preview', renderPreview);
    renderPreview();

    return () => {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      observer.disconnect();
      source.removeEventListener('input', renderPreview, true);
      source.removeEventListener('change', renderPreview, true);
      window.removeEventListener('skdesk:refresh-document-preview', renderPreview);
    };
  }, [pageWidthMm, pageMinHeightMm, activeTab]);

  const handleDownloadPdf = async () => {
    if (!activeSavedRecord || isDownloadingPdf) return;
    setPreviewZoom(100);
    closeStatusDialog();

    if (!previewPages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the document preview pages to finish rendering, then try downloading again.');
      return;
    }

      const docCode = getDefaultFinalIdForCurrentTab() || activeTab.toUpperCase();
    const fileName = `${activeTab.toUpperCase()}_${sanitizeFileSegment(docCode)}.pdf`;

    setIsDownloadingPdf(true);
    try {
      const saved = await downloadPreviewPagesAsPdf(
        previewPages,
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
      pages: previewPages,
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
          .catch((error) => console.error('Could not update the Disbursements print counter:', error));
      },
    }).catch((error) => showStatus('error', 'Print Preview Not Ready', error instanceof Error ? error.message : 'Wait for the document preview to finish rendering.'));
  };

  const handleDatabaseRowPrint = (record: DisbursementDbRecord) => {
    const p = record.payload;
    const size = PAPER_DIMENSIONS[p?.paperSize || 'a4'];
    const landscape = (p?.orientation || 'portrait') === 'landscape';
    const width = landscape ? size.heightMm : size.widthMm;
    const height = landscape ? size.widthMm : size.heightMm;
    return outputSavedRecord({ content: renderRecordDocumentPreview(record), action: 'print', fileName: `${record.docType}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'print'); setDbRecords((current) => current.map((item) => item.id === record.id ? { ...item, printCount: Number(item.printCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Print Failed', error instanceof Error ? error.message : 'Unable to print this saved record.'); throw error; });
  };
  const handleDatabaseRowDownload = (record: DisbursementDbRecord) => {
    const p = record.payload;
    const size = PAPER_DIMENSIONS[p?.paperSize || 'a4'];
    const landscape = (p?.orientation || 'portrait') === 'landscape';
    const width = landscape ? size.heightMm : size.widthMm;
    const height = landscape ? size.widthMm : size.heightMm;
    return outputSavedRecord({ content: renderRecordDocumentPreview(record), action: 'download', fileName: `${record.docType}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'download'); setDbRecords((current) => current.map((item) => item.id === record.id ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Download Failed', error instanceof Error ? error.message : 'Unable to download this saved record.'); throw error; });
  };

  const requestSaveConfirmation = () => {
    writeAutosaveNow();
    if (isOfflineNow()) {
      showNoInternetDialog();
      return;
    }
    if (!confirmSaveOpen && !isSaving && !statusDialog.open) {
      setConfirmSaveOpen(true);
    }
  };

  useEnterToSave({
    enabled:
      !confirmSaveOpen &&
      !floatingInput.visible &&
      !isDatabaseDialogOpen &&
      !viewingRecord &&
      !editingRecord &&
      !deletingRecord &&
      !statusDialog.open,
    onTriggerSave: () => {
      requestSaveConfirmation();
    },
  });

  const buildSupabaseRowForTab = (): Record<string, unknown> => {
    const actor = (createdBy || FIXED_SK_TREASURER).trim();

    if (activeTab === 'dv') {
      const effectiveDvNo =
        (dvNumber ?? '').trim() ||
        generateUniqueDocNumber([...usedDocNumbers]);
      const joinedParticulars =
        dvItems
          .map((it) => it.particulars.trim())
          .filter(Boolean)
          .join('; ') || 'Disbursement Voucher';
      return {
        id: recordUuid,
        dv_number: effectiveDvNo,
        barangay: 'Kauswagan',
        city: 'Cagayan de Oro City',
        province: 'Misamis Oriental',
        dv_date: dvDate || new Date().toISOString().slice(0, 10),
        payee_name: dvPayeeName || 'Payee',
        payee_address: dvPayeeAddress || null,
        payee_tin: dvPayeeTin || null,
        particulars: joinedParticulars,
        items: dvItems,
        total_amount: dvTotal,
        budget_officer_name: FIXED_BUDGET_OFFICER,
        sk_treasurer_name: FIXED_SK_TREASURER,
        sk_chairperson_name: FIXED_SK_CHAIRPERSON,
        received_by_name: dvReceivedBy || null,
        received_date: dvReceivedDate || null,
        check_number: dvCheckNo || null,
        check_date: dvCheckDate || null,
        bank_name: dvBankName || null,
        bank_branch: dvBankBranch || null,
        or_number: dvOrNo || null,
        or_date: dvOrDate || null,
        created_by: actor,
      };
    }

    if (activeTab === 'certification') {
      const effectiveSkcNo =
        (skcNumber ?? '').trim() ||
        generateUniqueDocNumber([...usedDocNumbers]);
      return {
        id: recordUuid,
        skc_number: effectiveSkcNo,
        skc_date: skcDate || new Date().toISOString().slice(0, 10),
        barangay: 'Kauswagan',
        city: 'Cagayan de Oro City',
        province: 'Misamis Oriental',
        region: 'Region X',
        bank_recipient_title: skcBankTitle || 'The Bank Manager',
        bank_name: skcBankName || 'Bank',
        bank_address: skcBankAddress || null,
        check_items: skcCheckItems,
        total_amount: skcTotal,
        sk_chairperson_name: FIXED_SK_CHAIRPERSON,
        signed_by_name: FIXED_SK_TREASURER,
        signed_by_date: skcDeliveredDate || null,
        received_by_name: skcReceivedBy || null,
        received_date: skcReceivedDate || null,
        created_by: actor,
      };
    }

    if (activeTab === 'liquidation') {
      const effectiveLrNo =
        (lrNumber ?? '').trim() ||
        generateUniqueDocNumber([...usedDocNumbers]);
      return {
        id: recordUuid,
        lr_number: effectiveLrNo,
        barangay: 'Kauswagan',
        city: 'Cagayan de Oro City',
        province: 'Misamis Oriental',
        lr_date: lrDate || new Date().toISOString().slice(0, 10),
        items: lrItems,
        cash_advance_dv_number: lrCashAdvanceDvNo || null,
        cash_advance_dv_date: lrCashAdvanceDvDate || null,
        amount_of_cash_advance: lrCashAdvanceAmount,
        refund_or_number: lrRefundOrNo || null,
        refund_or_date: lrRefundOrDate || null,
        amount_refunded: lrRefundAmount,
        amount_to_be_reimbursed: lrAmountToBeReimbursed,
        accountable_official_name: lrAccountableOfficial || null,
        accountable_official_date: lrAccountableDate || null,
        sk_chairperson_name: FIXED_SK_CHAIRPERSON,
        sk_chairperson_date: lrChairpersonDate || null,
        sk_treasurer_name: FIXED_SK_TREASURER,
        sk_treasurer_date: lrTreasurerDate || null,
        created_by: actor,
      };
    }

    const effectiveRerNo =
      (rerNumber ?? '').trim() ||
      generateUniqueDocNumber([...usedDocNumbers]);
    return {
      id: recordUuid,
      rer_number: effectiveRerNo,
      barangay: 'Kauswagan',
      city: 'Cagayan de Oro City',
      province: 'Misamis Oriental',
      rer_date: rerDate || new Date().toISOString().slice(0, 10),
      payee_name: rerPayeeName || 'Payee',
      official_designation: rerOfficialDesignation || 'SK Official',
      items: rerItems,
      total_amount: rerTotal,
      certified_by_name: FIXED_SK_TREASURER,
      certified_by_date: rerCertifiedDate || null,
      approved_by_name: FIXED_SK_CHAIRPERSON,
      approved_by_date: rerApprovedDate || null,
      created_by: actor,
    };
  };

  const handleSaveToSupabase = async (): Promise<DisbursementDbRecord[]> => {
    if (isOfflineNow()) {
      writeAutosaveNow();
      throw new Error(
        'No internet connection. Changes are saved locally in localStorage.'
      );
    }

    const resolvedFinalId = getDefaultFinalIdForCurrentTab();
    setFinalId(resolvedFinalId);

    const supabaseRow = buildSupabaseRowForTab();
    const { error } = await supabase
      .from(currentTabMeta.tableName as never)
      .upsert(supabaseRow as never, { onConflict: 'id' });

    if (error) {
      throw new Error(error.message);
    }

    const latestRecords = await loadDisbursementRecordsFromSupabase(false);
    showStatus(
      'success',
      'Saved to Supabase',
      `Saved (${resolvedFinalId}) to ${currentTabMeta.tableName}.`
    );
    return latestRecords;
  };

  const advanceNumbersAfterSave = (latestRecords: DisbursementDbRecord[]) => {
    const freshUuid = crypto.randomUUID();
    setRecordUuid(freshUuid);

    if (activeTab === 'dv') {
      const dbDvNos = latestRecords
        .filter((r) => r.docType === 'dv')
        .map((r) => r.finalId || r.payload?.dvNumber)
        .filter((v): v is string => Boolean(v));
      const nextDvNo = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbDvNos,
        dvNumber,
      ]);
      const freshItems: ParticularLineItem[] = [
        { id: `dv-${crypto.randomUUID()}`, particulars: '', amount: 0 },
      ];
      setUsedDocNumbers((prev) =>
        Array.from(new Set([...prev, ...dbDvNos, dvNumber, nextDvNo]))
      );
      setDvNumber(nextDvNo);
      setFinalId(nextDvNo);
      setDvItems(freshItems);
      writeAutosaveNow(freshUuid, {
        ...buildCurrentPayload(),
        dvNumber: nextDvNo,
        dvItems: freshItems,
      });
      return;
    }

    if (activeTab === 'certification') {
      const dbSkcNos = latestRecords
        .filter((r) => r.docType === 'certification')
        .map((r) => r.finalId || r.payload?.skcNumber)
        .filter((v): v is string => Boolean(v));
      const nextSkcNo = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbSkcNos,
        skcNumber,
      ]);
      const freshCheckItems: SkcCheckItem[] = [
        {
          id: `skc-${crypto.randomUUID()}`,
          accountNo: '',
          checkNo: '',
          date: '',
          payee: '',
          amount: 0,
          purpose: '',
        },
      ];
      setUsedDocNumbers((prev) =>
        Array.from(new Set([...prev, ...dbSkcNos, skcNumber, nextSkcNo]))
      );
      setSkcNumber(nextSkcNo);
      setFinalId(nextSkcNo);
      setSkcCheckItems(freshCheckItems);
      writeAutosaveNow(freshUuid, {
        ...buildCurrentPayload(),
        skcNumber: nextSkcNo,
        skcCheckItems: freshCheckItems,
      });
      return;
    }

    if (activeTab === 'liquidation') {
      const dbLrNos = latestRecords
        .filter((r) => r.docType === 'liquidation')
        .map((r) => r.finalId || r.payload?.lrNumber)
        .filter((v): v is string => Boolean(v));
      const nextLrNo = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbLrNos,
        lrNumber,
      ]);
      const freshItems: ParticularLineItem[] = [
        { id: `lr-${crypto.randomUUID()}`, particulars: '', amount: 0 },
      ];
      setUsedDocNumbers((prev) =>
        Array.from(new Set([...prev, ...dbLrNos, lrNumber, nextLrNo]))
      );
      setLrNumber(nextLrNo);
      setFinalId(nextLrNo);
      setLrItems(freshItems);
      setLrCashAdvanceAmount(0);
      setLrRefundAmount(0);
      writeAutosaveNow(freshUuid, {
        ...buildCurrentPayload(),
        lrNumber: nextLrNo,
        lrItems: freshItems,
        lrCashAdvanceAmount: 0,
        lrRefundAmount: 0,
      });
      return;
    }

    const dbRerNos = latestRecords
      .filter((r) => r.docType === 'rer')
      .map((r) => r.finalId || r.payload?.rerNumber)
      .filter((v): v is string => Boolean(v));
    const nextRerNo = generateUniqueDocNumber([
      ...usedDocNumbers,
      ...dbRerNos,
      rerNumber,
    ]);
    const freshRerItems: ParticularLineItem[] = [
      { id: `rer-${crypto.randomUUID()}`, particulars: '', amount: 0 },
    ];
    setUsedDocNumbers((prev) =>
      Array.from(new Set([...prev, ...dbRerNos, rerNumber, nextRerNo]))
    );
    setRerNumber(nextRerNo);
    setFinalId(nextRerNo);
    setRerItems(freshRerItems);
    writeAutosaveNow(freshUuid, {
      ...buildCurrentPayload(),
      rerNumber: nextRerNo,
      rerItems: freshRerItems,
    });
  };

  const handleConfirmSave = () => runSingleFlight(`save:${currentTabMeta.tableName}:${recordUuid}`, async () => {
    if (isOfflineNow()) {
      setConfirmSaveOpen(false);
      writeAutosaveNow();
      showNoInternetDialog();
      return;
    }

    setIsSaving(true);
    try {
      const latestRecords = await handleSaveToSupabase();
      advanceNumbersAfterSave(latestRecords);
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

  const openEditDialog = (rec: DisbursementDbRecord) => {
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
      await loadDisbursementRecordsFromSupabase(false);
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
      await loadDisbursementRecordsFromSupabase(false);
      if (viewingRecord?.id === rec.id) setViewingRecord(null);
      setDeletingRecord(null);
      showStatus('success', 'Record Archived', `${rec.docType === 'dv' ? rec.payload.dvNumber : rec.docType === 'certification' ? rec.payload.skcNumber : rec.docType === 'liquidation' ? rec.payload.lrNumber : rec.payload.rerNumber || ''} was archived and hidden from SK Desk. The original document remains in Supabase.`);
    } catch (err) {
      setDeletingRecord(null);
      showStatus('error', 'Archive Failed', 'Could not archive the record.', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsDeleting(false);
    }
  };



  const renderParticularsTable = (
    items: ParticularLineItem[],
    setItems: React.Dispatch<React.SetStateAction<ParticularLineItem[]>>,
    prefix: string,
    label = 'Particulars & Amounts'
  ) => {
    const addRow = () =>
      setItems((prev) => [
        ...prev,
        { id: `${prefix}-${crypto.randomUUID()}`, particulars: '', amount: 0 },
      ]);

    const updateRow = <K extends keyof ParticularLineItem>(
      id: string,
      key: K,
      val: ParticularLineItem[K]
    ) =>
      setItems((prev) =>
        prev.map((r) => (r.id === id ? { ...r, [key]: val } : r))
      );

    const removeRow = (id: string) =>
      setItems((prev) =>
        prev.length > 1 ? prev.filter((r) => r.id !== id) : prev
      );

    return (
      <div className="space-y-2 pt-2 border-t border-slate-200">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">
            {label} ({items.length})
          </span>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Row</span>
          </button>
        </div>
        <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full border-collapse text-xs">
            <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold">
                  Particulars
                </th>
                <th className="px-2 py-2 text-right font-semibold w-28">
                  Amount
                </th>
                <th className="px-2 py-2 w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((row) => (
                <tr key={row.id}>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      value={row.particulars}
                      placeholder="Enter transaction details"
                      onChange={(e) =>
                        updateRow(row.id, 'particulars', e.target.value)
                      }
                      onFocus={(e) =>
                        openFloatingInput(
                          e.currentTarget,
                          'text',
                          row.particulars,
                          (next) => updateRow(row.id, 'particulars', next)
                        )
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="number"
                      value={row.amount === 0 ? '' : row.amount}
                      placeholder="0.00"
                      onChange={(e) =>
                        updateRow(row.id, 'amount', Number(e.target.value))
                      }
                      onFocus={(e) =>
                        openFloatingInput(
                          e.currentTarget,
                          'number',
                          row.amount,
                          (next) => updateRow(row.id, 'amount', Number(next)),
                          'right'
                        )
                      }
                      className="w-full rounded border border-slate-300 px-2 py-1 text-right text-xs"
                    />
                  </td>
                  <td className="px-1.5 py-1.5 text-center">
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeRow(row.id)}
                        className="rounded p-1 text-rose-500 hover:bg-rose-50 cursor-pointer"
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
    );
  };

  const renderFormInputs = () => {
    switch (activeTab) {
      case 'dv':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <GeneratedNumberField
                label="DV No."
                value={dvNumber}
              />
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Date (YYYY-MM-DD)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={dvDate}
                  onChange={(e) =>
                    setDvDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Payee
              </label>
              <input
                type="text"
                value={dvPayeeName}
                onChange={(e) => setDvPayeeName(e.target.value)}
                onFocus={(e) =>
                  openFloatingInput(
                    e.currentTarget,
                    'text',
                    dvPayeeName,
                    (next) => setDvPayeeName(next)
                  )
                }
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter payee name"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Address
                </label>
                <input
                  type="text"
                  value={dvPayeeAddress}
                  onChange={(e) => setDvPayeeAddress(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter payee address"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  TIN
                </label>
                <input
                  type="text"
                  value={dvPayeeTin}
                  onChange={(e) => setDvPayeeTin(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter tax identification number"
                />
              </div>
            </div>

            {renderParticularsTable(dvItems, setDvItems, 'dv')}

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Received By (Payee/Rep)
                </label>
                <input
                  type="text"
                  value={dvReceivedBy}
                  onChange={(e) => setDvReceivedBy(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter name of the person who received the payment"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Received Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={dvReceivedDate}
                  onChange={(e) =>
                    setDvReceivedDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Check No.
                </label>
                <input
                  type="text"
                  value={dvCheckNo}
                  onChange={(e) => setDvCheckNo(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter check number"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Check Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={dvCheckDate}
                  onChange={(e) =>
                    setDvCheckDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Bank Name
                </label>
                <select
                  value={
                    PHILIPPINE_BANK_OPTIONS.includes(
                      dvBankName as (typeof PHILIPPINE_BANK_OPTIONS)[number]
                    )
                      ? dvBankName
                      : dvBankName
                        ? 'Other'
                        : ''
                  }
                  onChange={(event) => setDvBankName(event.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">Select a bank</option>
                  {PHILIPPINE_BANK_OPTIONS.map((bank) => (
                    <option key={bank} value={bank}>
                      {bank}
                    </option>
                  ))}
                  <option value="Other">Other / not listed</option>
                </select>
                {(dvBankName === 'Other' || (
                  dvBankName !== '' &&
                  !PHILIPPINE_BANK_OPTIONS.includes(
                    dvBankName as (typeof PHILIPPINE_BANK_OPTIONS)[number]
                  )
                )) && (
                  <input
                    type="text"
                    value={dvBankName === 'Other' ? '' : dvBankName}
                    onChange={(event) => setDvBankName(event.target.value)}
                    placeholder="Enter bank name"
                    className="mt-2 w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                  />
                )}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Bank Branch
                </label>
                <input
                  type="text"
                  value={dvBankBranch}
                  onChange={(e) => setDvBankBranch(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter bank branch"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  OR No.
                </label>
                <input
                  type="text"
                  value={dvOrNo}
                  onChange={(e) => setDvOrNo(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter official receipt number"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  OR Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={dvOrDate}
                  onChange={(e) =>
                    setDvOrDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
            </div>
          </div>
        );

      case 'certification': {
        const addSkcRow = () =>
          setSkcCheckItems((prev) => [
            ...prev,
            {
              id: `skc-${crypto.randomUUID()}`,
              accountNo: '',
              checkNo: '',
              date: '',
              payee: '',
              amount: 0,
              purpose: '',
            },
          ]);
        const updateSkcRow = <K extends keyof SkcCheckItem>(
          id: string,
          key: K,
          val: SkcCheckItem[K]
        ) =>
          setSkcCheckItems((prev) =>
            prev.map((r) => (r.id === id ? { ...r, [key]: val } : r))
          );
        const removeSkcRow = (id: string) =>
          setSkcCheckItems((prev) =>
            prev.length > 1 ? prev.filter((r) => r.id !== id) : prev
          );

        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <GeneratedNumberField
                label="SKCC No."
                value={skcNumber}
              />
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Date (YYYY-MM-DD)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={skcDate}
                  onChange={(e) =>
                    setSkcDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Bank Name
                </label>
                <input
                  type="text"
                  value={skcBankName}
                  onChange={(e) => setSkcBankName(e.target.value)}
                  onFocus={(e) =>
                    openFloatingInput(
                      e.currentTarget,
                      'text',
                      skcBankName,
                      (next) => setSkcBankName(next)
                    )
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter bank name"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Bank Address
                </label>
                <input
                  type="text"
                  value={skcBankAddress}
                  onChange={(e) => setSkcBankAddress(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter bank address"
                />
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Issued Checks ({skcCheckItems.length})
                </span>
                <button
                  type="button"
                  onClick={addSkcRow}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Row</span>
                </button>
              </div>
              <div className="max-h-80 min-w-0 space-y-2 overflow-y-auto">
                {skcCheckItems.map((row, index) => (
                  <details
                    key={row.id}
                    open={expandedSkcCheckRows.includes(row.id)}
                    onToggle={(event) => {
                      const isOpen = event.currentTarget.open;
                      setExpandedSkcCheckRows((previous) =>
                        isOpen
                          ? previous.includes(row.id) ? previous : [...previous, row.id]
                          : previous.filter((id) => id !== row.id)
                      );
                    }}
                    className="group rounded-lg border border-slate-200 bg-white"
                  >
                    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 marker:hidden [&::-webkit-details-marker]:hidden">
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform group-open:rotate-90" strokeWidth={1.5} />
                      <span>Check {index + 1}{row.checkNo ? ` · ${row.checkNo}` : ''}{row.payee ? ` · ${row.payee}` : ''}</span>
                    </summary>
                    <div className="space-y-2 border-t border-slate-100 p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <label className="block text-[10px] font-medium text-slate-600">Account No.
                          <input type="text" aria-label={`Check ${index + 1} account number`} value={row.accountNo} onChange={(e) => updateSkcRow(row.id, 'accountNo', e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs" placeholder="Enter account number" />
                        </label>
                        <label className="block text-[10px] font-medium text-slate-600">Check No.
                          <input type="text" aria-label={`Check ${index + 1} check number`} value={row.checkNo} onChange={(e) => updateSkcRow(row.id, 'checkNo', e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs" placeholder="Enter check number" />
                        </label>
                        <label className="block text-[10px] font-medium text-slate-600">Date
                          <input type="text" inputMode="numeric" placeholder="Enter date, e.g. 2026-12-09" aria-label={`Check ${index + 1} date`} value={row.date} onChange={(e) => updateSkcRow(row.id, 'date', formatAutoDashDate(e.target.value))} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
                        </label>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="block text-[10px] font-medium text-slate-600">Payee
                          <input type="text" aria-label={`Check ${index + 1} payee`} value={row.payee} onChange={(e) => updateSkcRow(row.id, 'payee', e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs" placeholder="Enter payee name" />
                        </label>
                        <label className="block text-[10px] font-medium text-slate-600">Amount
                          <input type="number" aria-label={`Check ${index + 1} amount`} value={row.amount === 0 ? '' : row.amount} onChange={(e) => updateSkcRow(row.id, 'amount', Number(e.target.value))} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-right text-xs" placeholder="0" />
                        </label>
                      </div>
                      <div className="flex items-end gap-2">
                        <label className="block min-w-0 flex-1 text-[10px] font-medium text-slate-600">Purpose
                          <input type="text" aria-label={`Check ${index + 1} purpose`} value={row.purpose} onChange={(e) => updateSkcRow(row.id, 'purpose', e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-xs" placeholder="Enter check purpose" />
                        </label>
                        {skcCheckItems.length > 1 && (
                          <button type="button" aria-label={`Remove check ${index + 1}`} onClick={() => removeSkcRow(row.id)} className="mb-0.5 rounded p-2 text-rose-500 hover:bg-rose-50 cursor-pointer">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Delivery Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={skcDeliveredDate}
                  onChange={(e) =>
                    setSkcDeliveredDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Received By (Bank Rep)
                </label>
                <input
                  type="text"
                  value={skcReceivedBy}
                  onChange={(e) => setSkcReceivedBy(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter recipient name"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Received Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={skcReceivedDate}
                  onChange={(e) =>
                    setSkcReceivedDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
            </div>
          </div>
        );
      }

      case 'liquidation': {
        const accountableChoices =
          lrAccountableOfficial &&
          !ACCOUNTABLE_OFFICIAL_OPTIONS.includes(lrAccountableOfficial)
            ? [lrAccountableOfficial, ...ACCOUNTABLE_OFFICIAL_OPTIONS]
            : ACCOUNTABLE_OFFICIAL_OPTIONS;

        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <GeneratedNumberField
                label="LR No."
                value={lrNumber}
              />
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Date (YYYY-MM-DD)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={lrDate}
                  onChange={(e) =>
                    setLrDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            {renderParticularsTable(lrItems, setLrItems, 'lr')}

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Cash Advance DV No.
                </label>
                <input
                  type="text"
                  value={lrCashAdvanceDvNo}
                  onChange={(e) => setLrCashAdvanceDvNo(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter cash advance voucher number"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Cash Advance DV Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={lrCashAdvanceDvDate}
                  onChange={(e) =>
                    setLrCashAdvanceDvDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Cash Advance Amount
                </label>
                <input
                  type="number"
                  value={lrCashAdvanceAmount === 0 ? '' : lrCashAdvanceAmount}
                  onChange={(e) =>
                    setLrCashAdvanceAmount(Number(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-right text-xs" placeholder="0"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Refund O.R. No.
                </label>
                <input
                  type="text"
                  value={lrRefundOrNo}
                  onChange={(e) => setLrRefundOrNo(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs" placeholder="Enter refund official receipt number"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Refund O.R. Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={lrRefundOrDate}
                  onChange={(e) =>
                    setLrRefundOrDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Amount Refunded
                </label>
                <input
                  type="number"
                  value={lrRefundAmount === 0 ? '' : lrRefundAmount}
                  onChange={(e) => setLrRefundAmount(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-right text-xs" placeholder="0"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Accountable SK Official
                </label>
                <select
                  value={lrAccountableOfficial}
                  onChange={(e) => setLrAccountableOfficial(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800">
                <option value="" disabled hidden>Select accountable official</option>
                  {accountableChoices.map((official) => (
                    <option key={official} value={official}>
                      {official}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Accountable Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={lrAccountableDate}
                  onChange={(e) =>
                    setLrAccountableDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Chairperson Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={lrChairpersonDate}
                  onChange={(e) =>
                    setLrChairpersonDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Treasurer Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={lrTreasurerDate}
                  onChange={(e) =>
                    setLrTreasurerDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
            </div>
          </div>
        );
      }

      case 'rer':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <GeneratedNumberField
                label="RER No."
                value={rerNumber}
              />
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Date (YYYY-MM-DD)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={rerDate}
                  onChange={(e) =>
                    setRerDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Payee / Claimant
                </label>
                <input
                  type="text"
                  value={rerPayeeName}
                  onChange={(e) => setRerPayeeName(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter claimant name"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Designation
                </label>
                <input
                  type="text"
                  value={rerOfficialDesignation}
                  onChange={(e) => setRerOfficialDesignation(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs" placeholder="Enter claimant's position or designation"
                />
              </div>
            </div>

            {renderParticularsTable(
              rerItems,
              setRerItems,
              'rer',
              'Nature of Expense & Amount'
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Certified Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={rerCertifiedDate}
                  onChange={(e) =>
                    setRerCertifiedDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">
                  Approved Date
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Enter date, e.g. 2026-12-09"
                  value={rerApprovedDate}
                  onChange={(e) =>
                    setRerApprovedDate(formatAutoDashDate(e.target.value))
                  }
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
            </div>
          </div>
        );
    }
  };

  const renderPaperSheetFromData = (data: {
    activeTab: DisbursementTabKey;
    dvNumber: string;
    dvDate: string;
    dvPayeeName: string;
    dvPayeeAddress: string;
    dvPayeeTin: string;
    dvItems: ParticularLineItem[];
    dvReceivedBy: string;
    dvReceivedDate: string;
    dvCheckNo: string;
    dvCheckDate: string;
    dvBankName: string;
    dvBankBranch: string;
    dvOrNo: string;
    dvOrDate: string;
    skcNumber: string;
    skcDate: string;
    skcBankTitle: string;
    skcBankName: string;
    skcBankAddress: string;
    skcCheckItems: SkcCheckItem[];
    skcDeliveredDate: string;
    skcReceivedBy: string;
    skcReceivedDate: string;
    lrNumber: string;
    lrDate: string;
    lrItems: ParticularLineItem[];
    lrCashAdvanceDvNo: string;
    lrCashAdvanceDvDate: string;
    lrCashAdvanceAmount: number;
    lrRefundOrNo: string;
    lrRefundOrDate: string;
    lrRefundAmount: number;
    lrAccountableOfficial: string;
    lrAccountableDate: string;
    lrChairpersonDate: string;
    lrTreasurerDate: string;
    rerNumber: string;
    rerDate: string;
    rerPayeeName: string;
    rerOfficialDesignation: string;
    rerItems: ParticularLineItem[];
    rerCertifiedDate: string;
    rerApprovedDate: string;
  }) => {
    const tabTotalSpent = data.lrItems.reduce((sum, r) => sum + r.amount, 0);
    const tabReimbursed = Math.max(
      0,
      tabTotalSpent - data.lrCashAdvanceAmount - data.lrRefundAmount
    );
    const tabRerTotal = data.rerItems.reduce((sum, r) => sum + r.amount, 0);

    switch (data.activeTab) {
      case 'dv':
        return (
          <div className="text-xs text-slate-900">
            <div className="border border-black">
              <div className="border-b border-black py-2.5 text-center">
                <p className="text-sm font-bold uppercase tracking-wide">
                  DISBURSEMENT VOUCHER
                </p>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px]">
                <div className="col-span-8 border-r border-black divide-y divide-black">
                  <div className="px-2 py-1">
                    SK of Barangay: <strong>Kauswagan</strong>
                  </div>
                  <div className="px-2 py-1">
                    City/Municipality: <strong>Cagayan de Oro City</strong>
                  </div>
                  <div className="px-2 py-1">
                    Province: <strong>Misamis Oriental</strong>
                  </div>
                  <div className="px-2 py-1">
                    Payee: <strong>{data.dvPayeeName}</strong>
                  </div>
                  <div className="px-2 py-1">
                    Address: <strong>{data.dvPayeeAddress}</strong>
                  </div>
                  <div className="px-2 py-1">
                    TIN: <strong>{data.dvPayeeTin}</strong>
                  </div>
                </div>
                <div className="col-span-4 divide-y divide-black">
                  <div className="px-2 py-1">
                    DV No.: <strong>{data.dvNumber}</strong>
                  </div>
                  <div className="px-2 py-1">
                    Date : <strong>{data.dvDate}</strong>
                  </div>
                  <div className="px-2 py-1">&nbsp;</div>
                  <div className="px-2 py-1">&nbsp;</div>
                  <div className="px-2 py-1">&nbsp;</div>
                  <div className="px-2 py-1">&nbsp;</div>
                </div>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px] font-bold text-center">
                <div className="col-span-9 border-r border-black py-1">
                  Particulars
                </div>
                <div className="col-span-3 py-1">Amount</div>
              </div>

              <div className="grid grid-cols-12 border-b border-black min-h-56 text-[11px]">
                <div className="col-span-9 border-r border-black p-2 space-y-1">
                  {data.dvItems.map((it) => (
                    <p key={it.id}>{it.particulars}</p>
                  ))}
                </div>
                <div className="col-span-3 p-2 space-y-1 text-right">
                  {data.dvItems.map((it) => (
                    <p key={it.id}>
                      {it.amount ? formatNumber(it.amount) : ''}
                    </p>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 border-b border-black text-[11px]">
                <div className="border-r border-black p-2 flex flex-col justify-between min-h-36">
                  <p>
                    <strong>A. Certified</strong> as to availability of the
                    budget or funds received for specific purpose
                  </p>
                  <div className="text-center pt-6">
                    <p className="font-bold underline uppercase">
                      {FIXED_BUDGET_OFFICER}
                    </p>
                    <p className="text-[10px]">
                      (Signature Over Printed Name)
                    </p>
                    <p className="text-[10px]">Budget Monitoring Officer</p>
                  </div>
                </div>

                <div className="border-r border-black p-2 flex flex-col justify-between min-h-36">
                  <p>
                    <strong>B. Certified</strong> as to availability of cash,
                    and completeness and propriety of supporting documents
                  </p>
                  <div className="text-center pt-6">
                    <p className="font-bold underline uppercase">
                      {FIXED_SK_TREASURER}
                    </p>
                    <p className="text-[10px]">
                      (Signature Over Printed Name)
                    </p>
                    <p className="text-[10px]">SK Treasurer</p>
                  </div>
                </div>

                <div className="p-2 flex flex-col justify-between min-h-36">
                  <p>
                    <strong>C. Certified</strong> as to necessity, validity,
                    propriety, and legality of claim; and <strong>Approved</strong>{' '}
                    for payment:
                  </p>
                  <div className="text-center pt-6">
                    <p className="font-bold underline uppercase">
                      {FIXED_SK_CHAIRPERSON}
                    </p>
                    <p className="text-[10px]">
                      (Signature Over Printed Name)
                    </p>
                    <p className="text-[10px]">SK Chairperson</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 border-b border-black text-[11px] py-1">
                <div className="px-2">
                  Date : <span>{data.dvDate}</span>
                </div>
                <div className="px-2">
                  Date : <span>{data.dvDate}</span>
                </div>
                <div className="px-2">
                  Date : <span>{data.dvDate}</span>
                </div>
              </div>

              <div className="grid grid-cols-12 text-[11px]">
                <div className="col-span-7 border-r border-black p-2 flex flex-col justify-between">
                  <p className="font-bold">D. Received Payment:</p>
                  <div className="text-center pt-6 space-y-1">
                    <p className="font-bold underline uppercase">
                      {data.dvReceivedBy}
                    </p>
                    <p className="text-[10px]">
                      Signature Over Printed Name of Payee/ Authorized
                      Representative
                    </p>
                    <p className="text-[10px] pt-2">
                      Date: <span>{data.dvReceivedDate}</span>
                    </p>
                  </div>
                </div>
                <div className="col-span-5 divide-y divide-black">
                  <div className="px-2 py-1">
                    Check No.: <strong>{data.dvCheckNo}</strong>
                  </div>
                  <div className="px-2 py-1">
                    Date: <strong>{data.dvCheckDate}</strong>
                  </div>
                  <div className="px-2 py-1">
                    Bank Name: <strong>{data.dvBankName}</strong>
                  </div>
                  <div className="px-2 py-1">
                    Bank Branch: <strong>{data.dvBankBranch}</strong>
                  </div>
                  <div className="px-2 py-1">
                    OR No.: <strong>{data.dvOrNo}</strong>
                  </div>
                  <div className="px-2 py-1">
                    Date: <strong>{data.dvOrDate}</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );

      case 'certification':
        return (
          <div className="text-xs text-slate-900 space-y-3 leading-relaxed">
            <div className="text-center leading-snug space-y-0.5">
              <p>
                SK of Barangay <strong>Kauswagan</strong>
              </p>
              <p>
                City/Municipality <strong>Cagayan de Oro City</strong>
              </p>
              <p>
                Province <strong>Misamis Oriental</strong>
              </p>
              <p className="pt-2 text-sm font-bold uppercase">
                SK CHAIRPERSON&apos;S CERTIFICATION
              </p>
            </div>

            <div className="flex justify-end text-[11px]">
              <div className="space-y-0.5">
                <p>
                  SKCC No.: <strong>{data.skcNumber}</strong>
                </p>
                <p>
                  Date: <strong>{data.skcDate}</strong>
                </p>
              </div>
            </div>

            <div className="text-[11px] space-y-0.5">
              <p className="font-bold">
                To: {data.skcBankTitle || 'The Bank Manager'}
              </p>
              <p className="pl-6">
                {data.skcBankName || '(Name of Bank)'}
              </p>
              <p className="pl-6">
                {data.skcBankAddress || '(Address)'}
              </p>
            </div>

            <p className="font-bold italic text-[11px]">Sir/Madam:</p>

            <p className="text-[11px] indent-8">
              This is to certify that the following checks were duly issued by SK
              of Barangay <strong>Kauswagan</strong>,
              <br />
              <span className="italic text-[10px]">
                (Ito ay pagpapatunay na ang mga tseke na nakalista sa ibaba ay
                na-isyu ng SK ng Barangay Kauswagan,
              </span>
            </p>

            <p className="text-[11px]">
              complete with respective Disbursement Vouchers and supporting
              documents.
              <br />
              <span className="italic text-[10px]">
                na kompleto ng kani-kanilang Disbursement Vouchers at kalakip na
                mga dokumento.)
              </span>
            </p>

            <table className="w-full border-collapse border border-black text-[11px]">
              <thead>
                <tr className="font-bold text-center">
                  <th className="border border-black px-1.5 py-1">
                    Account No.
                  </th>
                  <th className="border border-black px-1.5 py-1">Check No.</th>
                  <th className="border border-black px-1.5 py-1">Date</th>
                  <th className="border border-black px-1.5 py-1">Payee</th>
                  <th className="border border-black px-1.5 py-1">Amount</th>
                  <th className="border border-black px-1.5 py-1">Purpose</th>
                </tr>
              </thead>
              <tbody>
                {data.skcCheckItems.map((row) => (
                  <tr key={row.id} className="h-[9mm]">
                    <td className="border border-black px-1.5 py-1.5 text-center">
                      {row.accountNo}
                    </td>
                    <td className="border border-black px-1.5 py-1.5 text-center">
                      {row.checkNo}
                    </td>
                    <td className="border border-black px-1.5 py-1.5 text-center">
                      {row.date}
                    </td>
                    <td className="border border-black px-1.5 py-1.5">
                      {row.payee}
                    </td>
                    <td className="border border-black px-1.5 py-1.5 text-right">
                      {row.amount ? formatNumber(row.amount) : ''}
                    </td>
                    <td className="border border-black px-1.5 py-1.5">
                      {row.purpose}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <p className="text-[11px] indent-8">
              The undersigned attests to the truthfulness of the foregoing facts,
              under pain of
              <br />
              <span className="italic text-[10px]">
                (Pinapatotohanan ng may lagda ang mga nakasaad sa itaas batid
                ang
              </span>
            </p>

            <p className="text-[11px]">
              liability for falsification, pursuant to Article 171(4) of the
              Revised Penal Code of the Philippines.
              <br />
              <span className="italic text-[10px]">
                pananagutan sa kasong &ldquo;Falsification&rdquo;, sang-ayon sa
                Artikulo 171(4) ng Revised Penal Code ng Pilipinas.)
              </span>
            </p>

            <div className="flex justify-end pt-4 pr-6 text-[11px]">
              <div className="text-center space-y-5">
                <p>Very truly yours,</p>
                <div>
                  <p className="font-bold underline uppercase">
                    {FIXED_SK_CHAIRPERSON}
                  </p>
                  <p className="font-bold">SK Chairperson</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-8 pt-4 text-[11px]">
              <div className="space-y-4">
                <p>Delivered by:</p>
                <div className="text-center">
                  <p className="font-bold underline uppercase">
                    {FIXED_SK_TREASURER}
                  </p>
                  <p className="font-bold">SK Treasurer</p>
                  <p className="text-left pt-1">
                    Date: <span>{data.skcDeliveredDate}</span>
                  </p>
                </div>
              </div>
              <div className="space-y-4">
                <p>Received by:</p>
                <div className="text-center">
                  <p className="font-bold underline uppercase">
                    {data.skcReceivedBy}
                  </p>
                  <p className="font-bold">Bank Representative</p>
                  <p className="text-left pt-1">
                    Date: <span>{data.skcReceivedDate}</span>
                  </p>
                </div>
              </div>
            </div>
          </div>
        );

      case 'liquidation':
        return (
          <div className="text-xs text-slate-900">
            <div className="border border-black">
              <div className="grid grid-cols-12 border-b border-black text-[11px]">
                <div className="col-span-8 border-r border-black py-2 px-3 text-center">
                  <p className="text-sm font-bold uppercase tracking-wide">
                    LIQUIDATION REPORT
                  </p>
                  <p className="mt-1 font-medium">
                    Kauswagan, Cagayan de Oro City, Misamis Oriental
                  </p>
                  <p className="italic text-[10px]">
                    SK of Barangay, City/Municipality, Province
                  </p>
                </div>
                <div className="col-span-4 divide-y divide-black">
                  <div className="px-2 py-2.5">
                    LR No.: <strong>{data.lrNumber}</strong>
                  </div>
                  <div className="px-2 py-2.5">
                    Date: <strong>{data.lrDate}</strong>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px] font-bold uppercase text-center">
                <div className="col-span-9 border-r border-black py-1">
                  PARTICULARS
                </div>
                <div className="col-span-3 py-1">AMOUNT</div>
              </div>

              <div className="grid grid-cols-12 border-b border-black min-h-60 text-[11px]">
                <div className="col-span-9 border-r border-black p-2 space-y-1">
                  {data.lrItems.map((it) => (
                    <p key={it.id}>{it.particulars}</p>
                  ))}
                </div>
                <div className="col-span-3 p-2 space-y-1 text-right">
                  {data.lrItems.map((it) => (
                    <p key={it.id}>
                      {it.amount ? formatNumber(it.amount) : ''}
                    </p>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px] font-medium">
                <div className="col-span-9 border-r border-black px-2 py-1 flex items-center justify-between">
                  <span>TOTAL AMOUNT SPENT</span>
                  <span>➔</span>
                </div>
                <div className="col-span-3 px-2 py-1 text-right font-bold">
                  {tabTotalSpent ? formatNumber(tabTotalSpent) : ''}
                </div>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px] font-medium">
                <div className="col-span-9 border-r border-black px-2 py-1 flex items-center justify-between">
                  <span>
                    AMOUNT OF CASH ADVANCE PER DV NO.{' '}
                    <span>{data.lrCashAdvanceDvNo || '______'}</span> DTD.{' '}
                    <span>{data.lrCashAdvanceDvDate || '______'}</span>
                  </span>
                  <span>➔</span>
                </div>
                <div className="col-span-3 px-2 py-1 text-right">
                  {data.lrCashAdvanceAmount
                    ? formatNumber(data.lrCashAdvanceAmount)
                    : ''}
                </div>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px] font-medium">
                <div className="col-span-9 border-r border-black px-2 py-1 flex items-center justify-between">
                  <span>
                    AMOUNT REFUNDED PER O.R. NO.{' '}
                    <span>{data.lrRefundOrNo || '______'}</span> DTD.{' '}
                    <span>{data.lrRefundOrDate || '______'}</span>
                  </span>
                  <span>➔</span>
                </div>
                <div className="col-span-3 px-2 py-1 text-right">
                  {data.lrRefundAmount
                    ? formatNumber(data.lrRefundAmount)
                    : ''}
                </div>
              </div>

              <div className="grid grid-cols-12 border-b border-black text-[11px] font-medium">
                <div className="col-span-9 border-r border-black px-2 py-1 flex items-center justify-between">
                  <span>AMOUNT TO BE REIMBURSED</span>
                  <span>➔</span>
                </div>
                <div className="col-span-3 px-2 py-1 text-right font-bold">
                  {tabReimbursed ? formatNumber(tabReimbursed) : ''}
                </div>
              </div>

              <div className="grid grid-cols-3 text-[11px]">
                <div className="border-r border-black p-2 flex flex-col justify-between min-h-40">
                  <p>
                    <strong>A. Certified</strong>: Correctness of the above
                    data
                  </p>
                  <div className="text-center space-y-2 pt-6">
                    <div>
                      <p className="font-bold underline uppercase">
                        {data.lrAccountableOfficial}
                      </p>
                      <p className="text-[10px]">
                        Signature over Printed Name
                      </p>
                      <p className="text-[10px]">Accountable SK Official</p>
                    </div>
                    <div>
                      <p className="text-[10px]">
                        {data.lrAccountableDate || '____________'}
                      </p>
                      <p className="text-[10px]">Date</p>
                    </div>
                  </div>
                </div>

                <div className="border-r border-black p-2 flex flex-col justify-between min-h-40">
                  <p>
                    <strong>B. Certified</strong>: Purpose of cash advance duly
                    accomplished
                  </p>
                  <div className="text-center space-y-2 pt-6">
                    <div>
                      <p className="font-bold underline uppercase">
                        {FIXED_SK_CHAIRPERSON}
                      </p>
                      <p className="text-[10px]">
                        Signature over Printed Name
                      </p>
                      <p className="text-[10px]">SK Chairperson</p>
                    </div>
                    <div>
                      <p className="text-[10px]">
                        {data.lrChairpersonDate || '____________'}
                      </p>
                      <p className="text-[10px]">Date</p>
                    </div>
                  </div>
                </div>

                <div className="p-2 flex flex-col justify-between min-h-40">
                  <p>
                    <strong>C. Certified</strong>: Supporting documents are
                    complete and proper
                  </p>
                  <div className="text-center space-y-2 pt-6">
                    <div>
                      <p className="font-bold underline uppercase">
                        {FIXED_SK_TREASURER}
                      </p>
                      <p className="text-[10px]">
                        Signature over Printed Name
                      </p>
                      <p className="text-[10px]">SK Treasurer</p>
                    </div>
                    <div>
                      <p className="text-[10px]">
                        {data.lrTreasurerDate || '____________'}
                      </p>
                      <p className="text-[10px]">Date</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );

      case 'rer':
        return (
          <div className="text-xs text-slate-900 space-y-4">
            <div className="text-center leading-snug space-y-0.5">
              <p className="text-xs">Republic of the Philippines</p>
              <p className="text-xs">City of Cagayan de Oro</p>
              <p className="text-xs font-bold uppercase">
                SK BARANGAY KAUSWAGAN
              </p>
              <p className="pt-1 text-sm font-bold uppercase">
                REIMBURSEMENT EXPENSE RECEIPT (RER)
              </p>
            </div>

            <div className="flex justify-between text-[11px]">
              <div className="space-y-0.5">
                <p>
                  Payee:{' '}
                  <strong>{data.rerPayeeName || '________________'}</strong>
                </p>
                <p>
                  Designation:{' '}
                  <strong>
                    {data.rerOfficialDesignation || 'SK Official'}
                  </strong>
                </p>
              </div>
              <div className="space-y-0.5">
                <p>
                  RER No.: <strong>{data.rerNumber}</strong>
                </p>
                <p>
                  Date: <strong>{data.rerDate}</strong>
                </p>
              </div>
            </div>

            <table className="w-full border-collapse border border-black text-[11px]">
              <thead>
                <tr className="font-bold uppercase text-center">
                  <th className="border border-black px-2 py-1.5 text-left">
                    Nature of Expense
                  </th>
                  <th className="border border-black px-2 py-1.5 text-right w-32">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rerItems.map((it) => (
                  <tr key={it.id} className="h-[10mm]">
                    <td className="border border-black px-2 py-2">
                      {it.particulars}
                    </td>
                    <td className="border border-black px-2 py-2 text-right">
                      {it.amount ? formatNumber(it.amount) : ''}
                    </td>
                  </tr>
                ))}
                <tr className="font-bold">
                  <td className="border border-black px-2 py-1.5 text-right">
                    TOTAL
                  </td>
                  <td className="border border-black px-2 py-1.5 text-right">
                    Php {tabRerTotal ? formatNumber(tabRerTotal) : '0.00'}
                  </td>
                </tr>
              </tbody>
            </table>

            <p className="text-[11px] leading-relaxed">
              I hereby certify that the expenses listed above were incurred by me
              in the performance of official SK duties and that receipts could
              not be obtained under the circumstances.
            </p>

            <div className="grid grid-cols-2 gap-8 pt-6 text-center text-[11px]">
              <div className="space-y-5">
                <p className="text-left font-medium">Certified Correct:</p>
                <div>
                  <p className="font-bold underline uppercase">
                    {FIXED_SK_TREASURER}
                  </p>
                  <p>SK Treasurer</p>
                  <p className="text-[10px] pt-1">
                    Date: <span>{data.rerCertifiedDate}</span>
                  </p>
                </div>
              </div>
              <div className="space-y-5">
                <p className="text-left font-medium">Approved for Payment:</p>
                <div>
                  <p className="font-bold underline uppercase">
                    {FIXED_SK_CHAIRPERSON}
                  </p>
                  <p>SK Chairperson</p>
                  <p className="text-[10px] pt-1">
                    Date: <span>{data.rerApprovedDate}</span>
                  </p>
                </div>
              </div>
            </div>
          </div>
        );
    }
  };

  const renderPaperSheetContent = () =>
    renderPaperSheetFromData({
      activeTab,
      dvNumber,
      dvDate,
      dvPayeeName,
      dvPayeeAddress,
      dvPayeeTin,
      dvItems,
      dvReceivedBy,
      dvReceivedDate,
      dvCheckNo,
      dvCheckDate,
      dvBankName,
      dvBankBranch,
      dvOrNo,
      dvOrDate,
      skcNumber,
      skcDate,
      skcBankTitle,
      skcBankName,
      skcBankAddress,
      skcCheckItems,
      skcDeliveredDate,
      skcReceivedBy,
      skcReceivedDate,
      lrNumber,
      lrDate,
      lrItems,
      lrCashAdvanceDvNo,
      lrCashAdvanceDvDate,
      lrCashAdvanceAmount,
      lrRefundOrNo,
      lrRefundOrDate,
      lrRefundAmount,
      lrAccountableOfficial,
      lrAccountableDate,
      lrChairpersonDate,
      lrTreasurerDate,
      rerNumber,
      rerDate,
      rerPayeeName,
      rerOfficialDesignation,
      rerItems,
      rerCertifiedDate,
      rerApprovedDate,
    });

  const renderRecordDocumentPreview = (
    rec: DisbursementDbRecord,
    controls?: {
      zoom?: number;
      page?: number;
      onZoomChange?: (nextZoom: number) => void;
      onPageChange?: (nextPage: number) => void;
    }
  ) => {
    const p = rec.payload;
    const recDocType: DisbursementTabKey = p?.activeTab || rec.docType;
    const recPaperSize: PaperSizeKey = p?.paperSize || 'a4';
    const recOrientation: PaperOrientation = p?.orientation || 'portrait';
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
        marginMm={20}
        showZoom
        renderScale={1.25}
        zoom={controls?.zoom}
        activePage={controls?.page}
        onZoomChange={controls?.onZoomChange}
        onActivePageChange={controls?.onPageChange}
        refreshKey={`${rec.id}:${rec.updatedAt}`}
      >
        <div
          className="sk-document-paper mx-auto w-full min-w-0 bg-white text-slate-900"
          style={{ boxSizing: 'border-box' }}
        >
          {renderPaperSheetFromData({
            activeTab: recDocType,
            dvNumber: p.dvNumber || rec.finalId,
            dvDate: p.dvDate || rec.dateText || '',
            dvPayeeName:
              p.dvPayeeName || (recDocType === 'dv' ? rec.title : ''),
            dvPayeeAddress: p.dvPayeeAddress || '',
            dvPayeeTin: p.dvPayeeTin || '',
            dvItems: Array.isArray(p.dvItems) ? p.dvItems : [],
            dvReceivedBy: p.dvReceivedBy || '',
            dvReceivedDate: p.dvReceivedDate || '',
            dvCheckNo: p.dvCheckNo || '',
            dvCheckDate: p.dvCheckDate || '',
            dvBankName: p.dvBankName || '',
            dvBankBranch: p.dvBankBranch || '',
            dvOrNo: p.dvOrNo || '',
            dvOrDate: p.dvOrDate || '',
            skcNumber: p.skcNumber || rec.finalId,
            skcDate: p.skcDate || rec.dateText || '',
            skcBankTitle: p.skcBankTitle || 'The Bank Manager',
            skcBankName:
              p.skcBankName || (recDocType === 'certification' ? rec.title : ''),
            skcBankAddress: p.skcBankAddress || '',
            skcCheckItems: Array.isArray(p.skcCheckItems)
              ? p.skcCheckItems
              : [],
            skcDeliveredDate: p.skcDeliveredDate || '',
            skcReceivedBy: p.skcReceivedBy || '',
            skcReceivedDate: p.skcReceivedDate || '',
            lrNumber: p.lrNumber || rec.finalId,
            lrDate: p.lrDate || rec.dateText || '',
            lrItems: Array.isArray(p.lrItems) ? p.lrItems : [],
            lrCashAdvanceDvNo: p.lrCashAdvanceDvNo || '',
            lrCashAdvanceDvDate: p.lrCashAdvanceDvDate || '',
            lrCashAdvanceAmount: Number(p.lrCashAdvanceAmount || 0),
            lrRefundOrNo: p.lrRefundOrNo || '',
            lrRefundOrDate: p.lrRefundOrDate || '',
            lrRefundAmount: Number(p.lrRefundAmount || 0),
            lrAccountableOfficial:
              p.lrAccountableOfficial ||
              (recDocType === 'liquidation' ? rec.title : ''),
            lrAccountableDate: p.lrAccountableDate || '',
            lrChairpersonDate: p.lrChairpersonDate || '',
            lrTreasurerDate: p.lrTreasurerDate || '',
            rerNumber: p.rerNumber || rec.finalId,
            rerDate: p.rerDate || rec.dateText || '',
            rerPayeeName:
              p.rerPayeeName || (recDocType === 'rer' ? rec.title : ''),
            rerOfficialDesignation: p.rerOfficialDesignation || 'SK Official',
            rerItems: Array.isArray(p.rerItems) ? p.rerItems : [],
            rerCertifiedDate: p.rerCertifiedDate || '',
            rerApprovedDate: p.rerApprovedDate || '',
          })}
        </div>
      </StandardDocumentPreview>
    );
  };

  if (dashboardPreviewRecordId && dashboardPreviewTableName) {
    if (dashboardPreviewLoading) return <div className="flex min-h-[320px] items-center justify-center gap-2 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading the original Disbursement document...</div>;
    if (dashboardPreviewError) return <div className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">{dashboardPreviewError}</div>;
    const dashboardRecord = dbRecords.find((record) => record.id === dashboardPreviewRecordId && record.tableName === dashboardPreviewTableName && !record.isArchived);
    return dashboardRecord
      ? <div className="w-full min-w-0">{renderRecordDocumentPreview(dashboardRecord)}</div>
      : <div className="flex min-h-[220px] items-center justify-center text-xs text-amber-700">The saved Disbursement document was not found.</div>;
  }

  return (
    <div className="space-y-4">
      <style>{`@media print { @page { size: ${paperSpec.cssSize} ${orientation}; margin: 0; } }`}</style>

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
        finalIdPreview={getDefaultFinalIdForCurrentTab()}
        isSaving={isSaving}
        onCancel={() => setConfirmSaveOpen(false)}
        onConfirm={() => void handleConfirmSave()}
      />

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
                  {currentTabMeta.label} Database ({filteredDbRecords.length})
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
                    <th className="px-3 py-2 text-left font-semibold">
                      Document No.
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">Form</th>
                    <th className="px-3 py-2 text-left font-semibold">Unique ID (UUID)</th>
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
                        colSpan={8}
                        className="px-3 py-6 text-center text-slate-500"
                      >
                        No saved {currentTabMeta.label} records yet.
                      </td>
                    </tr>
                  ) : (
                    filteredDbRecords.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-[11px] font-semibold text-sky-900">
                          {rec.docType === 'dv' ? rec.payload.dvNumber : rec.docType === 'certification' ? rec.payload.skcNumber : rec.docType === 'liquidation' ? rec.payload.lrNumber : rec.payload.rerNumber || ''}
                        </td>
                        <td className="px-3 py-2 uppercase text-[11px] font-semibold text-slate-700">
                          {rec.docType}
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px] text-slate-600 break-all">{rec.id}</td>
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
                              onClick={() => { setViewingPreviewZoom(100); setViewingPreviewPage(0); setViewingRecord(rec); }}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <Eye className="h-3 w-3" /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditDialog(rec)}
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
          <div className="flex h-[92vh] max-h-[94vh] w-full max-w-[min(96vw,1200px)] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-sky-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  Document Preview — {viewingRecord.docType.toUpperCase()} (
                  {viewingRecord.finalId || 'Record'})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <DatabaseRowOutputActions onPrint={() => handleDatabaseRowPrint(viewingRecord)} onDownload={() => handleDatabaseRowDownload(viewingRecord)} />
                <button
                  type="button"
                  onClick={() => { setViewingRecord(null); setViewingPreviewPage(0); setViewingPreviewZoom(100); }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                  <span>Close</span>
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-transparent p-0">
              {renderRecordDocumentPreview(viewingRecord, {
                zoom: viewingPreviewZoom,
                page: viewingPreviewPage,
                onZoomChange: setViewingPreviewZoom,
                onPageChange: setViewingPreviewPage,
              })}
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
          fieldGroups={DISBURSEMENT_EDIT_FIELD_GROUPS[editingRecord.tableName]}
          saving={isSavingRecordEdit}
          onClose={() => setEditingRecord(null)}
          onSave={handleConfirmEditLoad}
        />
      )}

      {deletingRecord && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Archive Record?
            </h3>
            <p className="text-xs text-slate-600">
              Are you sure you want to archive{' '}
              <strong>{deletingRecord.finalId || deletingRecord.title}</strong>{' '}
              from <code>{deletingRecord.tableName}</code>? The original document remains in Supabase, but it will be hidden from SK Desk.
            </p>
            <div className="flex justify-end gap-2 pt-2">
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

      <StatusDialog
        dialog={statusDialog}
        onClose={closeStatusDialog}
        onRetry={
          statusDialog.isOffline
            ? () => {
                if (!isOfflineNow()) {
                  closeStatusDialog();
                  void loadDisbursementRecordsFromSupabase(false);
                } else {
                  showNoInternetDialog();
                }
              }
            : undefined
        }
      />

      <PageTabs
        tabs={TABS.map(({ key, label }) => ({ key, label }))}
        activeTab={activeTab}
        onChange={(key) => setActiveTab(key as DisbursementTabKey)}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <StandardFormContainer className="no-print xl:col-span-5 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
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
              <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-800">
                Enter
              </kbd>{' '}
              to save
            </span>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={handleGenerateNewNumberForCurrentTab}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New</span>
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={requestSaveConfirmation}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 transition cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isSaving ? 'Saving...' : 'Save'}</span>
              </button>
            </div>
          </div>

          {renderFormInputs()}
        </StandardFormContainer>

        <div className="xl:col-span-7 space-y-4">
          <StandardDocumentToolbar
            paperSize={paperSize}
            onPaperSizeChange={(next) => setPaperSize(next)}
            orientation={orientation}
            onOrientationChange={(next) => setOrientation(next)}
            onDatabase={() => {
              if (isOfflineNow()) {
                showNoInternetDialog();
                return;
              }
              void (async () => {
                try {
                  await loadDisbursementRecordsFromSupabase(false);
                  setIsDatabaseDialogOpen(true);
                } catch (err) {
                  showStatus(
                    'error',
                    'Database Unavailable',
                    'Could not load records from Supabase.',
                    err instanceof Error ? err.message : undefined
                  );
                }
              })();
            }}
            databaseLabel={`Database`}
            zoom={previewZoom}
            onZoomChange={setPreviewZoom}
          />

          <StandardPreviewPages
            pages={previewPages}
            paperWidthMm={pageWidthMm}
            paperHeightMm={pageMinHeightMm}
            zoom={previewZoom}
            error={previewError}
            emptyMessage="Preparing A4 preview…"
            className="border-0 bg-transparent p-0 print:border-0 print:bg-transparent print:p-0"
          />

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
                padding: '20mm',
              }}
              className="sk-document-paper mx-auto bg-white text-slate-900 shadow-lg ring-1 ring-slate-900/10 print:hidden"
            >
              {renderPaperSheetContent()}
            </div>
          </div>
        </div>
      </div>
  );
}
