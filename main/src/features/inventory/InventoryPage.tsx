import { StandardEntryAccordion, StandardEntryGroup } from '../../components/ui/StandardEntryAccordion';
import DatabaseRecordEditDialog from '../../components/ui/DatabaseRecordEditDialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Plus,
  Database,
  Save,
  Eye,
  Pencil,
  Search,
  X,
  RefreshCw,
  Download,
  Loader2,
} from 'lucide-react';
import { PageTabs } from '../../components/ui/PageTabs';
import { GeneratedNumberField } from '../../components/ui/GeneratedNumberField';
import { NumericDraftInput, SignatoryNameInput, StandardFormContainer, StandardFormField } from '../../components/ui/FormControls';
import { StandardDocumentToolbar } from '../../components/ui/StandardDocumentToolbar';
import { StandardDocumentPreview } from '../../components/ui/StandardDocumentPreview';
import { printPreviewPages } from '../../lib/printPreview';
import { SaveConfirmModal } from '../../components/ui/SaveConfirmModal';
import { StatusDialog, StatusDialogState, INITIAL_STATUS_DIALOG } from '../../components/ui/StatusDialog';
import { supabase } from '../../lib/supabaseConnection';
import { setDatabaseRecordArchived } from '../../lib/databaseArchive';
import { logArchiveActivity } from '../../lib/archiveActivity';
import { incrementDocumentUsage } from '../../lib/documentLifecycle';
import { DatabaseRowOutputActions } from '../../components/ui/DatabaseRowOutputActions';
import { downloadPreviewPagesAsPdf } from '../../lib/savedRecordOutput';
import { runSingleFlight } from '../../lib/operationGuard';
import { useAuth } from '../../hooks/useAuth';
import { ShimmerBlock } from '../../components/ui/SkeletonLoading';

type InventoryTabKey = 'stock-cards' | 'property-cards' | 'reports';
type ReportKind = 'ppe' | 'supplies';
type PaperSizeKey = 'a4' | 'letter' | 'legal';
type PaperOrientation = 'portrait' | 'landscape';
type InventoryTable = 'stock_cards' | 'property_equipment_cards' | 'inventory_ppe_reports' | 'inventory_supplies_reports';

const INVENTORY_EDIT_FIELD_GROUPS: Record<InventoryTable, string[][]> = {
  stock_cards: [['barangay', 'city'], ['province'], ['article', 'unit_of_measurement'], ['item_description'], ['stock_number'], ['entries']],
  property_equipment_cards: [['barangay', 'city'], ['province'], ['article', 'unit_of_measurement'], ['item_description'], ['totals_brought_forward'], ['entries']],
  inventory_ppe_reports: [['as_of_date', 'assumption_date'], ['barangay', 'city'], ['province'], ['accountable_official_name', 'accountable_official_designation'], ['items'], ['inventory_member_1_name', 'inventory_member_1_date'], ['inventory_member_2_name', 'inventory_member_2_date'], ['inventory_head_name', 'inventory_head_date'], ['approved_by_name', 'approved_date']],
  inventory_supplies_reports: [['as_of_date'], ['barangay', 'city'], ['province'], ['accountable_official_name', 'accountable_official_designation'], ['items'], ['inventory_member_1_name', 'inventory_member_1_date'], ['inventory_member_2_name', 'inventory_member_2_date'], ['inventory_head_name', 'inventory_head_date'], ['approved_by_name', 'approved_date']],
};

interface MovementRow {
  id: string;
  date: string;
  reference: string;
  particulars: string;
  receiptQty: number;
  receiptUnitCost: number;
  issueQty: number;
  issueTotalCost: number;
  propertyNumber: string;
  propertyDescription: string;
  transferQty: number;
  transferTotalCost: number;
  repairNature: string;
  repairAmount: number;
  remarks: string;
}

interface CardState {
  sheetNumber: string;
  barangay: string;
  city: string;
  province: string;
  treasurer: string;
  article: string;
  description: string;
  unit: string;
  stockNumber: string;
  openingQty: number;
  openingUnitCost: number;
  openingTotalCost: number;
  rows: MovementRow[];
}

interface InventoryItem {
  id: string;
  article: string;
  itemDescription: string;
  propertyNumber: string;
  unit: string;
  unitCost: number;
  balanceQty: number;
  onHandQty: number;
  shortageQty: number;
  shortageValue: number;
  remarks: string;
}

interface ReportState {
  asOfDate: string;
  barangay: string;
  city: string;
  province: string;
  accountableOfficial: string;
  designation: string;
  assumptionDate: string;
  items: InventoryItem[];
  inventoryMember1: string;
  inventoryMember1Date: string;
  inventoryMember2: string;
  inventoryMember2Date: string;
  inventoryHead: string;
  inventoryHeadDate: string;
  approvedBy: string;
  approvedDate: string;
}

interface InventoryPageProps {
  dashboardPreviewRecordId?: string;
  dashboardPreviewTableName?: string;
}

interface SavedInventoryRecord {
  id: string;
  tableName: InventoryTable;
  title: string;
  reference: string;
  date: string;
  raw: Record<string, unknown>;
  createdAt: string;
  isArchived: boolean;
  printCount: number;
  downloadCount: number;
}

const PAPER_DIMENSIONS: Record<PaperSizeKey, { label: string; widthMm: number; heightMm: number }> = {
  a4: { label: 'A4 (210 × 297 mm)', widthMm: 210, heightMm: 297 },
  letter: { label: 'Short / Letter (8.5 × 11 in)', widthMm: 215.9, heightMm: 279.4 },
  legal: { label: 'Long / Legal (8.5 × 14 in)', widthMm: 215.9, heightMm: 355.6 },
};

const TABS = [
  { key: 'stock-cards' as const, label: 'Stock Cards', description: 'Stock Card — receipts, issues, balances and remarks' },
  { key: 'property-cards' as const, label: 'Property Equipment Cards', description: 'Property Equipment Card — property receipts, transfers and balances' },
  { key: 'reports' as const, label: 'Inventory Reports', description: 'Report on Inventory of Purchased Property and Equipment' },
];

const todayISO = () => new Date().toISOString().slice(0, 10);
const makeId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `row-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const n = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[₱,\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};
const peso = (value: number) => `₱ ${n(value).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (value: string) => {
  if (!value) return '';
  const parsed = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });
};
const makeMovement = (): MovementRow => ({
  id: makeId(), date: '', reference: '', particulars: '',
  receiptQty: 0, receiptUnitCost: 0, issueQty: 0, issueTotalCost: 0,
  propertyNumber: '', propertyDescription: '', transferQty: 0, transferTotalCost: 0,
  repairNature: '', repairAmount: 0, remarks: '',
});
const makeInventoryItem = (): InventoryItem => ({ id: makeId(), article: '', itemDescription: '', propertyNumber: '', unit: '', unitCost: 0, balanceQty: 0, onHandQty: 0, shortageQty: 0, shortageValue: 0, remarks: '' });
const currentYear = () => new Date().getFullYear();

function createCard(): CardState {
  return {
    sheetNumber: `${currentYear()}-001`, barangay: 'Kauswagan', city: 'Cagayan de Oro City', province: 'Misamis Oriental',
    treasurer: 'JAN MACKENXIE B. NAVARRO', article: '', description: '', unit: '', stockNumber: '',
    openingQty: 0, openingUnitCost: 0, openingTotalCost: 0, rows: [makeMovement()],
  };
}
function createReport(): ReportState {
  return {
    asOfDate: todayISO(), barangay: 'Kauswagan', city: 'Cagayan de Oro City', province: 'Misamis Oriental',
    accountableOfficial: '', designation: 'SK Treasurer', assumptionDate: '', items: [makeInventoryItem()],
    inventoryMember1: '', inventoryMember1Date: '', inventoryMember2: '', inventoryMember2Date: '',
    inventoryHead: '', inventoryHeadDate: '', approvedBy: 'HON. RANCE EMIL D. ACHACOSO', approvedDate: '',
  };
}

function fieldLabel(key: string) {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function InventoryPage({ dashboardPreviewRecordId, dashboardPreviewTableName }: InventoryPageProps = {}) {
  const { user } = useAuth();
  const draftRecoveryReadyRef = useRef('');
  const skipDraftWriteRef = useRef(false);
  const [activeTab, setActiveTab] = useState<InventoryTabKey>('stock-cards');
  const [reportKind, setReportKind] = useState<ReportKind>('ppe');
  const [paperSize, setPaperSize] = useState<PaperSizeKey>('a4');
  const [orientation, setOrientation] = useState<PaperOrientation>('landscape');
  const [zoom, setZoom] = useState(100);
  const [previewPageImages, setPreviewPageImages] = useState<string[]>([]);
  const [recordId, setRecordId] = useState(makeId);
  const [stock, setStock] = useState<CardState>(createCard);
  const [property, setProperty] = useState<CardState>(createCard);
  const [report, setReport] = useState<ReportState>(createReport);
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [dashboardPreviewLoading, setDashboardPreviewLoading] = useState(Boolean(dashboardPreviewRecordId));
  const [dashboardPreviewError, setDashboardPreviewError] = useState<string | null>(null);
  const [isDatabaseOpen, setIsDatabaseOpen] = useState(false);
  const [viewingRecord, setViewingRecord] = useState<SavedInventoryRecord | null>(null);
  const [pendingArchiveRecord, setPendingArchiveRecord] = useState<SavedInventoryRecord | null>(null);
  const [editingRecord, setEditingRecord] = useState<SavedInventoryRecord | null>(null);
  const [isSavingRecordEdit, setIsSavingRecordEdit] = useState(false);
  const [pendingLoadRecord, setPendingLoadRecord] = useState<SavedInventoryRecord | null>(null);
  const [isArchivingRecord, setIsArchivingRecord] = useState(false);
  const [savedPreviewZoom, setSavedPreviewZoom] = useState(100);
  const [savedPreviewPageImages, setSavedPreviewPageImages] = useState<string[]>([]);
  const [records, setRecords] = useState<SavedInventoryRecord[]>([]);
  const loadedDatabaseTablesRef = useRef<Set<string>>(new Set());
  const loadingDatabaseTablesRef = useRef<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusDialogState>(INITIAL_STATUS_DIALOG);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  const tableName: InventoryTable = activeTab === 'stock-cards'
    ? 'stock_cards'
    : activeTab === 'property-cards'
      ? 'property_equipment_cards'
      : reportKind === 'ppe' ? 'inventory_ppe_reports' : 'inventory_supplies_reports';
  const currentTab = TABS.find((tab) => tab.key === activeTab) ?? TABS[0];
  const activeSavedRecord = records.find((record) => record.id === recordId && record.tableName === tableName);
  const pageWidthMm = orientation === 'portrait' ? PAPER_DIMENSIONS[paperSize].widthMm : PAPER_DIMENSIONS[paperSize].heightMm;
  const pageHeightMm = orientation === 'portrait' ? PAPER_DIMENSIONS[paperSize].heightMm : PAPER_DIMENSIONS[paperSize].widthMm;
  const card = activeTab === 'stock-cards' ? stock : property;
  const setCard = activeTab === 'stock-cards' ? setStock : setProperty;
  const cardTotals = useMemo(() => {
    const receiptQty = card.rows.reduce((sum, row) => sum + n(row.receiptQty), 0);
    const receiptCost = card.rows.reduce((sum, row) => sum + n(row.receiptQty) * n(row.receiptUnitCost), 0);
    const issueQty = card.rows.reduce((sum, row) => sum + n(row.issueQty), 0);
    const issueCost = card.rows.reduce((sum, row) => sum + n(row.issueTotalCost), 0);
    const openingQty = activeTab === 'property-cards' ? n(card.openingQty) : 0;
    const openingCost = activeTab === 'property-cards' ? n(card.openingTotalCost) : 0;
    const balanceQty = openingQty + receiptQty - issueQty;
    const balanceCost = openingCost + receiptCost - issueCost;
    return { receiptQty, receiptCost, issueQty, issueCost, balanceQty, balanceCost };
  }, [card, activeTab]);

  const reportTotals = useMemo(() => ({
    balanceQty: report.items.reduce((sum, item) => sum + n(item.balanceQty), 0),
    onHandQty: report.items.reduce((sum, item) => sum + n(item.onHandQty), 0),
    shortageValue: report.items.reduce((sum, item) => sum + n(item.shortageValue), 0),
  }), [report.items]);

  const inventoryDraftKey = user?.id ? `sk_inventory_autosave_v1_${user.id}` : '';
  useEffect(() => {
    if (!inventoryDraftKey || dashboardPreviewRecordId || draftRecoveryReadyRef.current === inventoryDraftKey) return;
    draftRecoveryReadyRef.current = inventoryDraftKey;
    try {
      const raw = localStorage.getItem(inventoryDraftKey);
      if (!raw) return;
      const draft = JSON.parse(raw) as {
        activeTab?: InventoryTabKey; reportKind?: ReportKind; recordId?: string;
        stock?: CardState; property?: CardState; report?: ReportState;
      };
      if (!draft.recordId) return;
      skipDraftWriteRef.current = true;
      if (draft.activeTab) setActiveTab(draft.activeTab);
      if (draft.reportKind) setReportKind(draft.reportKind);
      setRecordId(draft.recordId);
      if (draft.stock) setStock(draft.stock);
      if (draft.property) setProperty(draft.property);
      if (draft.report) setReport(draft.report);
    } catch (error) {
      console.warn('Could not recover the Inventory draft:', error);
    }
  }, [inventoryDraftKey, dashboardPreviewRecordId]);

  useEffect(() => {
    if (!inventoryDraftKey || dashboardPreviewRecordId || draftRecoveryReadyRef.current !== inventoryDraftKey) return;
    if (skipDraftWriteRef.current) {
      skipDraftWriteRef.current = false;
      return;
    }
    const writeDraft = () => {
      try {
        localStorage.setItem(inventoryDraftKey, JSON.stringify({
          activeTab, reportKind, recordId, stock, property, report,
          savedAt: new Date().toISOString(),
        }));
      } catch (error) {
        console.warn('Could not save the Inventory recovery draft:', error);
      }
    };
    writeDraft();
    window.addEventListener('pagehide', writeDraft);
    return () => window.removeEventListener('pagehide', writeDraft);
  }, [inventoryDraftKey, dashboardPreviewRecordId, activeTab, reportKind, recordId, stock, property, report]);

  const showStatus = (type: StatusDialogState['type'], title: string, message: string, detail?: string) => {
    setStatus({ open: true, type, title, message, detail });
  };
  const setCardField = <K extends keyof CardState>(key: K, value: CardState[K]) => setCard((previous) => ({ ...previous, [key]: value }));
  const setReportField = <K extends keyof ReportState>(key: K, value: ReportState[K]) => setReport((previous) => ({ ...previous, [key]: value }));
  const updateMovement = (rowId: string, key: keyof MovementRow, value: string | number) => {
    setCard((previous) => ({ ...previous, rows: previous.rows.map((row) => row.id === rowId ? { ...row, [key]: value } : row) }));
  };
  const updateReportItem = (rowId: string, key: keyof InventoryItem, value: string | number) => {
    setReport((previous) => ({ ...previous, items: previous.items.map((row) => row.id === rowId ? { ...row, [key]: value } : row) }));
  };

  const generateNextSheet = useCallback(async (tab: InventoryTabKey) => {
    if (tab === 'reports') return;
    const table: InventoryTable = tab === 'stock-cards' ? 'stock_cards' : 'property_equipment_cards';
    try {
      const db = supabase as any;
      const { data, error } = await db.from(table).select('sheet_number');
      if (error) throw error;
      const prefix = `${currentYear()}-`;
      const highest = (data ?? []).reduce((max: number, row: { sheet_number?: string }) => {
        const match = String(row.sheet_number ?? '').match(new RegExp(`^${currentYear()}-(\\d+)$`));
        return match ? Math.max(max, Number(match[1]) || 0) : max;
      }, 0);
      setCard((previous) => tab === activeTab ? { ...previous, sheetNumber: `${prefix}${String(highest + 1).padStart(3, '0')}` } : previous);
    } catch (error) {
      console.warn('Unable to generate the next inventory sheet number:', error);
    }
  }, [activeTab]);

  useEffect(() => {
    if (dashboardPreviewRecordId) return;
    if (activeTab === 'reports') {
      setOrientation('landscape');
      return;
    }
    setOrientation('landscape');
    void generateNextSheet(activeTab);
  }, [activeTab, generateNextSheet]);

  const getTitle = () => activeTab === 'reports'
    ? reportKind === 'ppe' ? 'Report on Inventory of Purchased Property and Equipment' : 'Inventory Supplies Report'
    : `${activeTab === 'stock-cards' ? 'Stock Card' : 'Property Equipment Card'} — ${card.article || card.description || card.sheetNumber}`;
  const getReference = () => activeTab === 'reports'
    ? `${reportKind === 'ppe' ? 'IPE' : 'ISR'}-${report.asOfDate || todayISO()}`
    : card.sheetNumber;

  const buildCardRow = () => ({
    id: recordId,
    sheet_number: card.sheetNumber,
    barangay: card.barangay,
    sk_treasurer_name: card.treasurer,
    city: card.city,
    province: card.province,
    article: card.article,
    item_description: card.description,
    unit_of_measurement: card.unit,
    ...(activeTab === 'stock-cards' ? { stock_number: card.stockNumber } : {}),
    totals_brought_forward: {
      quantity: activeTab === 'property-cards' ? n(card.openingQty) : 0,
      unit_cost: activeTab === 'property-cards' ? n(card.openingUnitCost) : 0,
      total_cost: activeTab === 'property-cards' ? n(card.openingTotalCost) : 0,
    },
    entries: card.rows,
    totals_carried_forward: { quantity: cardTotals.balanceQty, total_cost: cardTotals.balanceCost },
    current_balance_quantity: cardTotals.balanceQty,
    current_balance_cost: cardTotals.balanceCost,
  });

  const saveRecord = () => runSingleFlight(`save:${tableName}:${recordId}`, async () => {
    setIsSaving(true);
    try {
      const db = supabase as any;
      let payload: Record<string, unknown>;
      if (activeTab !== 'reports') {
        payload = { ...buildCardRow(), created_by: card.treasurer };
      } else {
        const reportPayload: Record<string, unknown> = {
          id: recordId,
          as_of_date: report.asOfDate,
          barangay: report.barangay,
          city: report.city,
          province: report.province,
          accountable_official_name: report.accountableOfficial,
          accountable_official_designation: report.designation,
          items: report.items,
          total_on_hand_qty: reportTotals.onHandQty,
          total_shortage_overage_value: reportTotals.shortageValue,
          inventory_member_1_name: report.inventoryMember1,
          inventory_member_1_date: report.inventoryMember1Date || null,
          inventory_member_2_name: report.inventoryMember2,
          inventory_member_2_date: report.inventoryMember2Date || null,
          inventory_head_name: report.inventoryHead,
          inventory_head_date: report.inventoryHeadDate || null,
          approved_by_name: report.approvedBy,
          approved_date: report.approvedDate || null,
          created_by: report.accountableOfficial,
        };
        if (reportKind === 'ppe') {
          reportPayload.assumption_date = report.assumptionDate || null;
          reportPayload.total_pec_qty = reportTotals.balanceQty;
        } else {
          reportPayload.total_stock_card_qty = reportTotals.balanceQty;
        }
        payload = reportPayload;
      }
      const { data, error } = await db.from(tableName).upsert(payload).select('*').single();
      if (error) throw error;
      setRecordId(String(data?.id ?? recordId));
      setSaveConfirmOpen(false);
      await loadDatabaseRecords(true);
      showStatus('success', 'Inventory Record Saved', `${getTitle()} was saved successfully.`, `Database ID: ${String(data?.id ?? recordId)}`);
    } catch (error) {
      console.error('Unable to save inventory record:', error);
      showStatus('error', 'Save Failed', 'Unable to save this inventory record.', `${error instanceof Error ? error.message : 'Check your Supabase table permissions and schema.'} Your recovery draft is kept on this device; retrying uses the same record ID.`);
    } finally {
      setIsSaving(false);
    }
  });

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

  const loadRecordIntoForm = (record: SavedInventoryRecord) => {
    const raw = record.raw;
    setRecordId(record.id);
    if (record.tableName === 'stock_cards' || record.tableName === 'property_equipment_cards') {
      setActiveTab(record.tableName === 'stock_cards' ? 'stock-cards' : 'property-cards');
      const opening = raw.totals_brought_forward && typeof raw.totals_brought_forward === 'object' ? raw.totals_brought_forward as Record<string, unknown> : {};
      const rows = Array.isArray(raw.entries) ? raw.entries as MovementRow[] : [];
      const loaded: CardState = {
        ...createCard(),
        sheetNumber: String(raw.sheet_number ?? ''), barangay: String(raw.barangay ?? 'Kauswagan'),
        city: String(raw.city ?? 'Cagayan de Oro City'), province: String(raw.province ?? 'Misamis Oriental'),
        treasurer: String(raw.sk_treasurer_name ?? ''), article: String(raw.article ?? ''),
        description: String(raw.item_description ?? ''), unit: String(raw.unit_of_measurement ?? ''),
        stockNumber: String(raw.stock_number ?? ''), openingQty: n(opening.quantity),
        openingUnitCost: n(opening.unit_cost), openingTotalCost: n(opening.total_cost),
        rows: rows.length ? rows.map((row) => ({ ...makeMovement(), ...row })) : [makeMovement()],
      };
      if (record.tableName === 'stock_cards') setStock(loaded); else setProperty(loaded);
    } else {
      setActiveTab('reports');
      setReportKind(record.tableName === 'inventory_ppe_reports' ? 'ppe' : 'supplies');
      const items = Array.isArray(raw.items) ? raw.items as InventoryItem[] : [];
      setReport({
        ...createReport(), asOfDate: String(raw.as_of_date ?? todayISO()),
        barangay: String(raw.barangay ?? 'Kauswagan'), city: String(raw.city ?? 'Cagayan de Oro City'), province: String(raw.province ?? 'Misamis Oriental'),
        accountableOfficial: String(raw.accountable_official_name ?? ''), designation: String(raw.accountable_official_designation ?? ''),
        assumptionDate: String(raw.assumption_date ?? ''), items: items.length ? items.map((row) => ({ ...makeInventoryItem(), ...row })) : [makeInventoryItem()],
        inventoryMember1: String(raw.inventory_member_1_name ?? ''), inventoryMember1Date: String(raw.inventory_member_1_date ?? ''),
        inventoryMember2: String(raw.inventory_member_2_name ?? ''), inventoryMember2Date: String(raw.inventory_member_2_date ?? ''),
        inventoryHead: String(raw.inventory_head_name ?? ''), inventoryHeadDate: String(raw.inventory_head_date ?? ''),
        approvedBy: String(raw.approved_by_name ?? ''), approvedDate: String(raw.approved_date ?? ''),
      });
    }
    setPaperSize('a4');
    setOrientation('landscape');
    setZoom(100);
    setIsDatabaseOpen(false);
  };

  useEffect(() => {
    if (!dashboardPreviewRecordId || !dashboardPreviewTableName) return;
    let active = true;
    const allowedTables: InventoryTable[] = ['stock_cards', 'property_equipment_cards', 'inventory_ppe_reports', 'inventory_supplies_reports'];
    const loadDashboardRecord = async () => {
      setDashboardPreviewLoading(true);
      setDashboardPreviewError(null);
      try {
        if (!allowedTables.includes(dashboardPreviewTableName as InventoryTable)) {
          throw new Error('This table is not supported by the Inventory preview.');
        }
        const { data, error } = await (supabase as any)
          .from(dashboardPreviewTableName)
          .select('*')
          .eq('id', dashboardPreviewRecordId)
          .eq('is_archived', false)
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('The saved inventory record is unavailable or access is restricted.');
        if (!active) return;
        loadRecordIntoForm({
          id: String(data.id),
          tableName: dashboardPreviewTableName as InventoryTable,
          title: String(data.article || data.accountable_official_name || data.item_description || 'Inventory Record'),
          reference: String(data.sheet_number || data.as_of_date || data.id),
          date: String(data.as_of_date || data.updated_at || ''),
          createdAt: String(data.created_at ?? ''),
          raw: data as Record<string, unknown>,
          isArchived: Boolean(data.is_archived),
          printCount: Number(data.print_count ?? 0),
          downloadCount: Number(data.download_count ?? 0),
        });
      } catch (error) {
        if (active) setDashboardPreviewError(error instanceof Error ? error.message : 'Unable to load the Inventory record.');
      } finally {
        if (active) setDashboardPreviewLoading(false);
      }
    };
    void loadDashboardRecord();
    return () => { active = false; };
  }, [dashboardPreviewRecordId, dashboardPreviewTableName]);

  const loadDatabaseRecords = async (force = false) => {
    const cacheKey = tableName;
    if (!force && loadedDatabaseTablesRef.current.has(cacheKey)) return;
    if (loadingDatabaseTablesRef.current.has(cacheKey)) return;
    loadingDatabaseTablesRef.current.add(cacheKey);
    setIsLoading(true);
    try {
      const db = supabase as any;
      const { data, error } = await db.from(tableName).select('*').order('updated_at', { ascending: false }).limit(200);
      if (error) throw error;
      const mapped: SavedInventoryRecord[] = (data ?? []).map((row: Record<string, unknown>) => {
        const isStockCard = tableName === 'stock_cards';
        const isPropertyCard = tableName === 'property_equipment_cards';
        const fallbackTitle = isStockCard
          ? 'Stock Card'
          : isPropertyCard
            ? 'Property Equipment Card'
            : tableName === 'inventory_ppe_reports'
              ? 'Inventory of Property & Equipment'
              : 'Inventory of Supplies';
        const dateValue = String(row.as_of_date ?? row.updated_at ?? row.created_at ?? '');
        return {
          id: String(row.id),
          tableName,
          raw: row,
          title: activeTab === 'reports'
            ? String(row.accountable_official_name || fallbackTitle)
            : `${String(row.article || row.item_description || fallbackTitle)}${isStockCard ? ' — Stock Card' : isPropertyCard ? ' — Property Equipment Card' : ''}`,
          reference: String(row.sheet_number ?? row.report_number ?? row.as_of_date ?? ''),
          date: dateValue.slice(0, 10),
          createdAt: String(row.created_at ?? ''),
          isArchived: Boolean(row.is_archived),
          printCount: Number(row.print_count ?? 0),
          downloadCount: Number(row.download_count ?? 0),
        };
      });
      setRecords(mapped);
      loadedDatabaseTablesRef.current.add(cacheKey);
    } catch (error) {
      console.error('Unable to load inventory database:', error);
      showStatus('error', 'Database Load Failed', 'Unable to retrieve inventory records.', error instanceof Error ? error.message : 'Check SELECT access for this table.');
    } finally {
      loadingDatabaseTablesRef.current.delete(cacheKey);
      setIsLoading(false);
    }
  };

  const openDatabase = () => {
    setSearch('');
    setIsDatabaseOpen(true);
    void loadDatabaseRecords();
  };

  const archiveRecord = async () => {
    if (!pendingArchiveRecord || isArchivingRecord) return;
    const record = pendingArchiveRecord;
    setIsArchivingRecord(true);
    try {
      await setDatabaseRecordArchived(record.tableName, record.id, true);
      await logArchiveActivity({ tableName: record.tableName, recordId: record.id, recordRef: record.reference, title: record.title });
      setRecords((current) => current.filter((item) => item.id !== record.id));
      loadedDatabaseTablesRef.current.delete(record.tableName);
      await loadDatabaseRecords(true);
      setPendingArchiveRecord(null);
      showStatus('success', 'Record Archived', `${record.title} (${record.reference}) was archived. The original record remains in Supabase.`);
    } catch (error) {
      showStatus('error', 'Archive Failed', 'Unable to archive this inventory record.', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setIsArchivingRecord(false);
    }
  };

  const renderSavedInventoryRecord = (record: SavedInventoryRecord) => {
    const raw = record.raw;
    if (record.tableName === 'stock_cards' || record.tableName === 'property_equipment_cards') {
      const opening = raw.totals_brought_forward && typeof raw.totals_brought_forward === 'object'
        ? raw.totals_brought_forward as Record<string, unknown>
        : {};
      const entries = Array.isArray(raw.entries) ? raw.entries as MovementRow[] : [];
      const savedCard: CardState = {
        ...createCard(),
        sheetNumber: String(raw.sheet_number ?? ''),
        barangay: String(raw.barangay ?? 'Kauswagan'),
        city: String(raw.city ?? 'Cagayan de Oro City'),
        province: String(raw.province ?? 'Misamis Oriental'),
        treasurer: String(raw.sk_treasurer_name ?? ''),
        article: String(raw.article ?? ''),
        description: String(raw.item_description ?? ''),
        unit: String(raw.unit_of_measurement ?? ''),
        stockNumber: String(raw.stock_number ?? ''),
        openingQty: n(opening.quantity),
        openingUnitCost: n(opening.unit_cost),
        openingTotalCost: n(opening.total_cost),
        rows: entries.length ? entries.map((row) => ({ ...makeMovement(), ...row })) : [makeMovement()],
      };
      const tab = record.tableName === 'stock_cards' ? 'stock-cards' : 'property-cards';
      return (
        <div
          className="sk-document-paper mx-auto min-w-0 bg-white text-black"
          data-sk-fit-one-page="true"
          style={{ width: '100%', minHeight: '190mm', boxSizing: 'border-box', fontFamily: 'Arial, Helvetica, sans-serif' }}
        >
          <div data-sk-fit-one-page-content="true">{renderCardPreview(savedCard, tab)}</div>
        </div>
      );
    }

    const items = Array.isArray(raw.items) ? raw.items as InventoryItem[] : [];
    const savedReport: ReportState = {
      ...createReport(),
      asOfDate: String(raw.as_of_date ?? todayISO()),
      barangay: String(raw.barangay ?? 'Kauswagan'),
      city: String(raw.city ?? 'Cagayan de Oro City'),
      province: String(raw.province ?? 'Misamis Oriental'),
      accountableOfficial: String(raw.accountable_official_name ?? ''),
      designation: String(raw.accountable_official_designation ?? ''),
      assumptionDate: String(raw.assumption_date ?? ''),
      items: items.length ? items.map((row) => ({ ...makeInventoryItem(), ...row })) : [makeInventoryItem()],
      inventoryMember1: String(raw.inventory_member_1_name ?? ''),
      inventoryMember1Date: String(raw.inventory_member_1_date ?? ''),
      inventoryMember2: String(raw.inventory_member_2_name ?? ''),
      inventoryMember2Date: String(raw.inventory_member_2_date ?? ''),
      inventoryHead: String(raw.inventory_head_name ?? ''),
      inventoryHeadDate: String(raw.inventory_head_date ?? ''),
      approvedBy: String(raw.approved_by_name ?? ''),
      approvedDate: String(raw.approved_date ?? ''),
    };
    const kind = record.tableName === 'inventory_ppe_reports' ? 'ppe' : 'supplies';
    return (
      <div
        className="sk-document-paper mx-auto min-w-0 bg-white text-black"
        data-sk-fit-one-page="true"
        style={{ width: '100%', minHeight: '190mm', boxSizing: 'border-box', fontFamily: 'Arial, Helvetica, sans-serif' }}
      >
        <div data-sk-fit-one-page-content="true">{renderReportPreview(savedReport, kind)}</div>
      </div>
    );
  };

  const openSavedInventoryPreview = (record: SavedInventoryRecord) => {
    setIsDatabaseOpen(false);
    setViewingRecord(record);
    setSavedPreviewPageImages([]);
    setSavedPreviewZoom(100);
  };

  const handleDatabaseRowPrint = (record: SavedInventoryRecord) => {
    if (!savedPreviewPageImages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the saved Inventory preview page to finish rendering.');
      return;
    }

    void printPreviewPages({
      pages: savedPreviewPageImages,
      pageWidthMm: 297,
      pageHeightMm: 210,
      title: `${record.title} ${record.reference}`,
      afterPrint: () => {
        window.alert('Print dialog closed successfully. The print request was sent to the browser.');
        void incrementDocumentUsage(record.tableName, record.id, 'print')
          .then(() => setRecords((current) => current.map((item) =>
            item.id === record.id
              ? { ...item, printCount: Number(item.printCount ?? 0) + 1 }
              : item
          )))
          .catch((error) => console.error('Could not update the Inventory print counter:', error));
      },
    }).catch((error) => showStatus(
      'error',
      'Print Failed',
      error instanceof Error ? error.message : 'Unable to print this saved Inventory document.'
    ));
  };

  const handleDatabaseRowDownload = async (record: SavedInventoryRecord) => {
    if (!savedPreviewPageImages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the saved Inventory preview page to finish rendering.');
      return;
    }

    const safeReference = record.reference.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const fileName = `${record.tableName}_${safeReference}.pdf`;
    try {
      const saved = await downloadPreviewPagesAsPdf(
        savedPreviewPageImages,
        297,
        210,
        'landscape',
        fileName
      );
      if (!saved) return;
      await incrementDocumentUsage(record.tableName, record.id, 'download');
      setRecords((current) => current.map((item) =>
        item.id === record.id
          ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 }
          : item
      ));

    } catch (error) {
      showStatus('error', 'Download Failed', error instanceof Error ? error.message : 'Unable to download this saved Inventory document.');
    }
  };


  const newForm = () => {
    setRecordId(makeId());
    if (activeTab === 'reports') setReport(createReport());
    else setCard(createCard());
    setZoom(100);
    if (activeTab !== 'reports') void generateNextSheet(activeTab);
  };

  const printDocument = () => {
    if (!activeSavedRecord) return;
    if (!previewPageImages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the inventory preview pages to finish rendering, then try printing again.');
      return;
    }
    void printPreviewPages({
      pages: previewPageImages,
      pageWidthMm,
      pageHeightMm,
      afterPrint: () => {
        window.alert('Print dialog closed successfully. The print request was sent to the browser.');
        void incrementDocumentUsage(activeSavedRecord.tableName, activeSavedRecord.id, 'print')
          .then(() => setRecords((current) => current.map((item) =>
            item.id === activeSavedRecord.id
              ? { ...item, printCount: Number(item.printCount ?? 0) + 1 }
              : item
          )))
          .catch((error) => console.error('Could not update the Inventory print counter:', error));
      },
    }).catch((error) => showStatus('error', 'Print Preview Not Ready', error instanceof Error ? error.message : 'Wait for the inventory preview to finish rendering.'));
  };

  const downloadPdf = async () => {
    if (!activeSavedRecord || isDownloadingPdf) return;
    if (!previewPageImages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the inventory preview pages to finish rendering, then try downloading again.');
      return;
    }

    setIsDownloadingPdf(true);
    try {
      const safeRef = getReference().replace(/[^a-zA-Z0-9._-]+/g, '_');
      const fileName = `${activeTab.toUpperCase()}_${safeRef}.pdf`;
      const saved = await downloadPreviewPagesAsPdf(
        previewPageImages,
        pageWidthMm,
        pageHeightMm,
        orientation,
        fileName
      );
      if (!saved) return;
      await incrementDocumentUsage(activeSavedRecord.tableName, activeSavedRecord.id, 'download');
      setRecords((current) => current.map((item) =>
        item.id === activeSavedRecord.id
          ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 }
          : item
      ));

    } catch (error) {
      console.error('Unable to create the Inventory PDF:', error);
      showStatus('error', 'PDF Download Failed', 'Unable to create a PDF from this inventory form.', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setIsDownloadingPdf(false);
    }
  };


  const renderCardPreview = (cardValue: CardState = card, tabValue: InventoryTabKey = activeTab) => {
    const isStockCard = tabValue === 'stock-cards';
    const cardPreviewRows = [...cardValue.rows];
    while (cardPreviewRows.length < 17) cardPreviewRows.push(makeMovement());
    const totals = {
      receiptQty: cardValue.rows.reduce((sum, row) => sum + n(row.receiptQty), 0),
      receiptCost: cardValue.rows.reduce((sum, row) => sum + n(row.receiptQty) * n(row.receiptUnitCost), 0),
      issueQty: cardValue.rows.reduce((sum, row) => sum + n(row.issueQty), 0),
      issueCost: cardValue.rows.reduce((sum, row) => sum + n(row.issueTotalCost), 0),
      transferQty: cardValue.rows.reduce((sum, row) => sum + n(row.transferQty), 0),
      transferCost: cardValue.rows.reduce((sum, row) => sum + n(row.transferTotalCost), 0),
    };
    const openingQty = !isStockCard ? n(cardValue.openingQty) : 0;
    const openingUnitCost = !isStockCard ? n(cardValue.openingUnitCost) : 0;
    const openingCost = !isStockCard ? n(cardValue.openingTotalCost) : 0;
    const balanceQty = openingQty + totals.receiptQty - totals.issueQty;
    const balanceCost = openingCost + totals.receiptCost - totals.issueCost;
    const propertyBalanceQty = balanceQty - totals.transferQty;
    const propertyBalanceCost = balanceCost - totals.transferCost;
    const title = isStockCard ? 'STOCK CARD' : 'PROPERTY AND EQUIPMENT CARD';

    const movementCells = (row: MovementRow, isEntered: boolean, rowBalanceQty: number, rowBalanceCost: number) => (
      <>
        <td className="border border-black px-1 py-1">{fmtDate(row.date)}</td>
        <td className="border border-black px-1 py-1">{row.reference}</td>
        <td className="border border-black px-1 py-1">{row.particulars}</td>
        <td className="border border-black px-1 py-1 text-right">{isEntered && row.receiptQty ? row.receiptQty : ''}</td>
        <td className="border border-black px-1 py-1 text-right">{isEntered && row.receiptUnitCost ? peso(row.receiptUnitCost) : ''}</td>
        <td className="border border-black px-1 py-1 text-right">{isEntered && row.receiptQty && row.receiptUnitCost ? peso(row.receiptQty * row.receiptUnitCost) : ''}</td>
        {!isStockCard && <>
          <td className="border border-black px-1 py-1" />
          <td className="border border-black px-1 py-1" />
        </>}
        <td className="border border-black px-1 py-1 text-right">{isEntered && row.issueQty ? row.issueQty : ''}</td>
        <td className="border border-black px-1 py-1 text-right">{isEntered && row.issueTotalCost ? peso(row.issueTotalCost) : ''}</td>
        <td className="border border-black px-1 py-1 text-right">{isEntered ? rowBalanceQty : ''}</td>
        <td className="border border-black px-1 py-1 text-right">{isEntered ? peso(rowBalanceCost) : ''}</td>
        {!isStockCard && <>
          <td className="border border-black px-1 py-1" />
          <td className="border border-black px-1 py-1" />
          <td className="border border-black px-1 py-1 text-right">{isEntered ? rowBalanceQty : ''}</td>
          <td className="border border-black px-1 py-1 text-right">{isEntered ? peso(rowBalanceCost) : ''}</td>
        </>}
        <td className="border border-black px-1 py-1">{row.remarks}</td>
        {!isStockCard && <>
          <td className="border border-black px-1 py-1" />
          <td className="border border-black px-1 py-1" />
        </>}
      </>
    );

    return (
      <div className="inventory-paper-body text-[9px] leading-tight text-black">
        <div className="relative mb-4 text-center">
          <h1 className="pt-1 text-[15px] font-bold">{title}</h1>
        </div>

        {isStockCard ? (
          <table className="w-full table-fixed border-collapse border border-black text-[8px] leading-tight" style={{ width: '100%', tableLayout: 'fixed' }}>
            <colgroup>{['5%', '10.5%', '19.5%', '8.5%', '8.5%', '8.5%', '7.5%', '8%', '7.5%', '8%', '8.5%'].map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
            <tbody className="text-center">
              <tr className="text-left">
                <td colSpan={3} className="border border-black px-1 py-0.5">SK of Barangay: {cardValue.barangay}</td>
                <td colSpan={7} className="border border-black px-1 py-0.5">Article: {cardValue.article}</td>
                <td rowSpan={4} className="border border-black px-1 py-0.5 align-top">Sheet No.: {cardValue.sheetNumber}</td>
              </tr>
              <tr className="text-left"><td colSpan={3} className="border border-black px-1 py-0.5">SK Treasurer: {cardValue.treasurer}</td><td colSpan={7} className="border border-black px-1 py-0.5">Item Description: {cardValue.description}</td></tr>
              <tr className="text-left"><td colSpan={3} className="border border-black px-1 py-0.5">City/Municipality: {cardValue.city}</td><td colSpan={7} className="border border-black px-1 py-0.5">Unit of Measurement: {cardValue.unit}</td></tr>
              <tr className="text-left"><td colSpan={3} className="border border-black px-1 py-0.5">Province: {cardValue.province}</td><td colSpan={7} className="border border-black px-1 py-0.5">Stock No.: {cardValue.stockNumber}</td></tr>
              <tr>
                <th rowSpan={2} className="border border-black px-1 py-3">Date</th>
                <th rowSpan={2} className="border border-black px-1 py-3">Reference</th>
                <th rowSpan={2} className="border border-black px-1 py-3">Particulars</th>
                <th colSpan={3} className="border border-black px-1 py-1">Receipts<br />(a)</th>
                <th colSpan={2} className="border border-black px-1 py-1">Issues/Losses/<br />Transfers/Disposals<br />(b)</th>
                <th colSpan={2} className="border border-black px-1 py-1">Balance<br />(Balance a+b)</th>
                <th rowSpan={2} className="border border-black px-1 py-3">Remarks</th>
              </tr>
              <tr>
                <th className="border border-black px-1 py-1">Quantity</th><th className="border border-black px-1 py-1">Unit Cost</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">Quantity</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">Quantity</th><th className="border border-black px-1 py-1">Total Cost</th>
              </tr>
              <tr className="h-[32px] italic">
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
                <td className="border border-black px-1 py-1 text-left">Totals/Balance brought forward</td>
                {Array.from({ length: 8 }, (_, index) => <td key={index} className="border border-black px-1 py-1" />)}
                <td className="border border-black px-1 py-1" />
              </tr>
              {cardPreviewRows.map((row) => {
                const rowIndex = cardValue.rows.findIndex((item) => item.id === row.id);
                const isEntered = rowIndex >= 0;
                const rowBalanceQty = openingQty + cardValue.rows.slice(0, rowIndex + 1).reduce((sum, item) => sum + n(item.receiptQty) - n(item.issueQty), 0);
                const rowBalanceCost = openingCost + cardValue.rows.slice(0, rowIndex + 1).reduce((sum, item) => sum + n(item.receiptQty) * n(item.receiptUnitCost) - n(item.issueTotalCost), 0);
                return <tr key={row.id} className="h-[18px]">{movementCells(row, isEntered, rowBalanceQty, rowBalanceCost)}</tr>;
              })}
              <tr className="h-[32px] italic">
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
                <td className="border border-black px-1 py-1 text-left">Totals/Balance carried forward</td>
                <td className="border border-black px-1 py-1 text-right">{totals.receiptQty || ''}</td><td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1 text-right">{totals.receiptCost ? peso(totals.receiptCost) : ''}</td>
                <td className="border border-black px-1 py-1 text-right">{totals.issueQty || ''}</td><td className="border border-black px-1 py-1 text-right">{totals.issueCost ? peso(totals.issueCost) : ''}</td>
                <td className="border border-black px-1 py-1 text-right">{balanceQty || ''}</td><td className="border border-black px-1 py-1 text-right">{balanceCost ? peso(balanceCost) : ''}</td><td className="border border-black px-1 py-1" />
              </tr>
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse border border-black text-[8px] leading-tight" style={{ width: '100%', tableLayout: 'fixed' }}>
            <colgroup>{['3.39%', '5.84%', '9.43%', '4.52%', '4.52%', '5.18%', '4.71%', '9.43%', '4.52%', '5.18%', '4.52%', '5.18%', '4.52%', '5.18%', '4.52%', '5.18%', '5.66%', '4.24%', '4.24%'].map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
            <tbody className="text-center">
              <tr className="text-left">
                <td colSpan={8} className="border border-black px-1 py-0.5">SK of Barangay: {cardValue.barangay}</td>
                <td colSpan={9} className="border border-black px-1 py-0.5">Article: {cardValue.article}</td>
                <td colSpan={2} rowSpan={4} className="border border-black px-1 py-0.5 align-top">Sheet No.: {cardValue.sheetNumber}</td>
              </tr>
              <tr className="text-left"><td colSpan={8} className="border border-black px-1 py-0.5">SK Treasurer: {cardValue.treasurer}</td><td colSpan={9} className="border border-black px-1 py-0.5">Item Description: {cardValue.description}</td></tr>
              <tr className="text-left"><td colSpan={8} className="border border-black px-1 py-0.5">City/Municipality: {cardValue.city}</td><td colSpan={9} className="border border-black px-1 py-0.5">Unit of Measurement: {cardValue.unit}</td></tr>
              <tr className="text-left"><td colSpan={8} className="border border-black px-1 py-0.5">Province: {cardValue.province}</td><td colSpan={9} className="border border-black px-1 py-0.5" /></tr>
              <tr>
                <th rowSpan={2} className="border border-black px-1 py-3">Date</th><th rowSpan={2} className="border border-black px-1 py-3">Reference</th><th rowSpan={2} className="border border-black px-1 py-3">Particulars</th>
                <th colSpan={3} className="border border-black px-1 py-1">Receipts<br />(a)</th><th colSpan={2} className="border border-black px-1 py-1">Property</th>
                <th colSpan={2} className="border border-black px-1 py-1">Issues<br />(b)</th><th colSpan={2} className="border border-black px-1 py-1">Balance<br />(Balance a+b)</th>
                <th colSpan={2} className="border border-black px-1 py-1">Transferred/<br />Lost/Disposed</th><th colSpan={2} className="border border-black px-1 py-1">Balance<br />(Balance a+c)</th>
                <th rowSpan={2} className="border border-black px-1 py-3">Remarks</th><th colSpan={2} className="border border-black px-1 py-1">Repair History</th>
              </tr>
              <tr>
                <th className="border border-black px-1 py-1">Qty.</th><th className="border border-black px-1 py-1">Unit Cost</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">No.</th><th className="border border-black px-1 py-1">Description</th>
                <th className="border border-black px-1 py-1">Qty.</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">Qty.</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">Qty.</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">Qty.</th><th className="border border-black px-1 py-1">Total Cost</th>
                <th className="border border-black px-1 py-1">Nature of Repair</th><th className="border border-black px-1 py-1">Amount</th>
              </tr>
              <tr className="h-[32px] italic">
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
                <td className="border border-black px-1 py-1 text-left">Totals/Balances brought forward</td>
                <td className="border border-black px-1 py-1 text-right">{openingQty || ''}</td>
                <td className="border border-black px-1 py-1 text-right">{openingUnitCost ? peso(openingUnitCost) : ''}</td>
                <td className="border border-black px-1 py-1 text-right">{openingCost ? peso(openingCost) : ''}</td>
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
                <td className="border border-black px-1 py-1 text-right">{openingQty || ''}</td><td className="border border-black px-1 py-1 text-right">{openingCost ? peso(openingCost) : ''}</td>
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
                <td className="border border-black px-1 py-1 text-right">{openingQty || ''}</td><td className="border border-black px-1 py-1 text-right">{openingCost ? peso(openingCost) : ''}</td>
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
              </tr>
              {cardPreviewRows.map((row) => {
                const rowIndex = cardValue.rows.findIndex((item) => item.id === row.id);
                const isEntered = rowIndex >= 0;
                const rowBalanceQty = cardValue.rows.slice(0, rowIndex + 1).reduce((sum, item) => sum + n(item.receiptQty) - n(item.issueQty), 0);
                const rowBalanceCost = cardValue.rows.slice(0, rowIndex + 1).reduce((sum, item) => sum + n(item.receiptQty) * n(item.receiptUnitCost) - n(item.issueTotalCost), 0);
                return <tr key={row.id} className="h-[18px]">
                  <td className="border border-black px-1 py-1">{fmtDate(row.date)}</td><td className="border border-black px-1 py-1">{row.reference}</td><td className="border border-black px-1 py-1">{row.particulars}</td>
                  <td className="border border-black px-1 py-1 text-right">{isEntered && row.receiptQty ? row.receiptQty : ''}</td><td className="border border-black px-1 py-1 text-right">{isEntered && row.receiptUnitCost ? peso(row.receiptUnitCost) : ''}</td><td className="border border-black px-1 py-1 text-right">{isEntered && row.receiptQty && row.receiptUnitCost ? peso(row.receiptQty * row.receiptUnitCost) : ''}</td>
                  <td className="border border-black px-1 py-1">{row.propertyNumber}</td><td className="border border-black px-1 py-1">{row.propertyDescription}</td>
                  <td className="border border-black px-1 py-1 text-right">{isEntered && row.issueQty ? row.issueQty : ''}</td><td className="border border-black px-1 py-1 text-right">{isEntered && row.issueTotalCost ? peso(row.issueTotalCost) : ''}</td>
                  <td className="border border-black px-1 py-1 text-right">{isEntered ? rowBalanceQty : ''}</td><td className="border border-black px-1 py-1 text-right">{isEntered ? peso(rowBalanceCost) : ''}</td>
                  <td className="border border-black px-1 py-1 text-right">{isEntered && row.transferQty ? row.transferQty : ''}</td><td className="border border-black px-1 py-1 text-right">{isEntered && row.transferTotalCost ? peso(row.transferTotalCost) : ''}</td>
                  <td className="border border-black px-1 py-1 text-right">{isEntered ? rowBalanceQty - n(row.transferQty) : ''}</td><td className="border border-black px-1 py-1 text-right">{isEntered ? peso(rowBalanceCost - n(row.transferTotalCost)) : ''}</td>
                  <td className="border border-black px-1 py-1">{row.remarks}</td><td className="border border-black px-1 py-1">{row.repairNature}</td><td className="border border-black px-1 py-1 text-right">{isEntered && row.repairAmount ? peso(row.repairAmount) : ''}</td>
                </tr>;
              })}
              <tr className="h-[32px] italic">
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1 text-left">Totals/Balances carried forward</td>
                <td className="border border-black px-1 py-1 text-right">{totals.receiptQty || ''}</td><td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1 text-right">{totals.receiptCost ? peso(totals.receiptCost) : ''}</td>
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
                <td className="border border-black px-1 py-1 text-right">{totals.issueQty || ''}</td><td className="border border-black px-1 py-1 text-right">{totals.issueCost ? peso(totals.issueCost) : ''}</td>
                <td className="border border-black px-1 py-1 text-right">{balanceQty || ''}</td><td className="border border-black px-1 py-1 text-right">{balanceCost ? peso(balanceCost) : ''}</td>
                <td className="border border-black px-1 py-1 text-right">{totals.transferQty || ''}</td><td className="border border-black px-1 py-1 text-right">{totals.transferCost ? peso(totals.transferCost) : ''}</td>
                <td className="border border-black px-1 py-1 text-right">{propertyBalanceQty || ''}</td><td className="border border-black px-1 py-1 text-right">{propertyBalanceCost ? peso(propertyBalanceCost) : ''}</td>
                <td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1" />
              </tr>
            </tbody>
          </table>
        )}
      </div>
    );
  };

  const renderReportPreview = (reportValue: ReportState = report, kindValue: ReportKind = reportKind) => {
    const reportPreviewRows = [...reportValue.items];
    while (reportPreviewRows.length < 10) reportPreviewRows.push(makeInventoryItem());
    const reportTotals = {
      balanceQty: reportValue.items.reduce((sum, item) => sum + n(item.balanceQty), 0),
      onHandQty: reportValue.items.reduce((sum, item) => sum + n(item.onHandQty), 0),
      shortageValue: reportValue.items.reduce((sum, item) => sum + n(item.shortageValue), 0),
    };
    return (
    <div className="inventory-paper-body text-[9px] leading-tight text-black">
      <div className="relative mb-2 text-center">
        {kindValue !== 'ppe' && <span className="absolute right-0 top-0 text-[9px] font-semibold">Inventory Report</span>}
        <h1 className="text-[13px] font-bold">{kindValue === 'ppe' ? 'REPORT ON INVENTORY OF PURCHASED PROPERTY AND EQUIPMENT' : 'REPORT ON INVENTORY OF SUPPLIES'}</h1>
        <p className="mt-1 text-[9px]">As at {fmtDate(reportValue.asOfDate)}</p>
      </div>
      <div className="space-y-1 text-[9px]">
        <p>SK of Barangay: <span className="inline-block min-w-[200px] border-b border-black">{reportValue.barangay}</span></p>
        <p>City/Municipality: <span className="inline-block min-w-[200px] border-b border-black">{reportValue.city}</span></p>
        <p>Province: <span className="inline-block min-w-[200px] border-b border-black">{reportValue.province}</span></p>
        <div className="mt-4 flex flex-wrap items-end gap-x-1 gap-y-1 text-[9px] leading-tight">
          <span className="whitespace-nowrap pb-[13px]">For which</span>
          <span className="inline-flex min-w-[220px] flex-col text-center">
            <span className="min-h-[13px] border-b border-black">{reportValue.accountableOfficial}</span>
            <span className="pt-0.5 text-[8px] italic">(Name of Accountable SK Official)</span>
          </span>
          <span className="whitespace-nowrap pb-[13px]">,</span>
          <span className="inline-flex min-w-[125px] flex-col text-center">
            <span className="min-h-[13px] border-b border-black">{reportValue.designation}</span>
            <span className="pt-0.5 text-[8px] italic">(Official Designation)</span>
          </span>
          <span className="pb-[13px]">is accountable, having assumed such accountability on</span>
          <span className="inline-flex min-w-[100px] flex-col text-center">
            <span className="min-h-[13px] border-b border-black">{fmtDate(reportValue.assumptionDate)}</span>
            <span className="pt-0.5 text-[8px] italic">(Date of Assumption)</span>
          </span>
          <span className="whitespace-nowrap pb-[13px]">.</span>
        </div>
      </div>
      <table className="mt-4 w-full table-fixed border-collapse border border-black text-[7.5px] leading-tight">
        <colgroup>{['7%', '19%', '9%', '10%', '6%', '11%', '12%', '8%', '8%', '10%'].map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
        <thead className="text-center">
          <tr><th rowSpan={2} className="border border-black px-1 py-2">Article (1)</th><th rowSpan={2} className="border border-black px-1 py-2">Item Description (2)</th><th rowSpan={2} className="border border-black px-1 py-2">Property No. (3)</th><th rowSpan={2} className="border border-black px-1 py-2">Unit of Measurement (4)</th><th rowSpan={2} className="border border-black px-1 py-2">Unit Cost (5)</th><th rowSpan={2} className="border border-black px-1 py-2">Balance Per PEC (Quantity) (6)</th><th rowSpan={2} className="border border-black px-1 py-2">On Hand Per Count (Quantity) (7)</th><th colSpan={2} className="border border-black px-1 py-1">Shortage/Overage</th><th rowSpan={2} className="border border-black px-1 py-2">Remarks (10)</th></tr>
          <tr><th className="border border-black px-1 py-1">Quantity (8)</th><th className="border border-black px-1 py-1">Value (9)</th></tr>
        </thead>
        <tbody>
          {reportPreviewRows.map((item) => <tr key={item.id} className="h-[18px]"><td className="border border-black px-1 py-1">{item.article}</td><td className="border border-black px-1 py-1">{item.itemDescription}</td><td className="border border-black px-1 py-1">{item.propertyNumber}</td><td className="border border-black px-1 py-1">{item.unit}</td><td className="border border-black px-1 py-1 text-right">{item.unitCost ? peso(item.unitCost) : ''}</td><td className="border border-black px-1 py-1 text-right">{item.balanceQty || ''}</td><td className="border border-black px-1 py-1 text-right">{item.onHandQty || ''}</td><td className="border border-black px-1 py-1 text-right">{item.shortageQty || ''}</td><td className="border border-black px-1 py-1 text-right">{item.shortageValue ? peso(item.shortageValue) : ''}</td><td className="border border-black px-1 py-1">{item.remarks}</td></tr>)}
          <tr className="font-bold"><td colSpan={5} className="border border-black px-1 py-1 text-right">TOTAL</td><td className="border border-black px-1 py-1 text-right">{reportTotals.balanceQty}</td><td className="border border-black px-1 py-1 text-right">{reportTotals.onHandQty}</td><td className="border border-black px-1 py-1" /><td className="border border-black px-1 py-1 text-right">{peso(reportTotals.shortageValue)}</td><td className="border border-black px-1 py-1" /></tr>
        </tbody>
      </table>
      <div className="mt-2 grid grid-cols-4 gap-3 border border-black px-2 py-2 text-center text-[8px]">
        <div className="col-span-3 text-left font-semibold">Prepared and Certified Correct by:</div><div className="font-semibold">Approved by:</div>
        {[{ name: reportValue.inventoryMember1, role: 'Member, Inventory Committee', date: reportValue.inventoryMember1Date }, { name: reportValue.inventoryMember2, role: 'Member, Inventory Committee', date: reportValue.inventoryMember2Date }, { name: reportValue.inventoryHead, role: 'Head, Inventory Committee', date: reportValue.inventoryHeadDate }, { name: reportValue.approvedBy, role: 'SK Chairperson', date: reportValue.approvedDate }].map((signatory, index) => <div key={index} className="min-w-0"><p className="mt-3 min-h-[15px] border-b border-black font-semibold">{signatory.name}</p><p>Signature over Printed Name</p><p>{signatory.role}</p><p className="mt-1">Date: {fmtDate(signatory.date)}</p></div>)}
      </div>
    </div>
    );
  };

  const renderInputs = () => activeTab === 'reports' ? (
    <div className="space-y-4 text-xs">
      <StandardFormField label="Report Type">
        <select value={reportKind} onChange={(event) => setReportKind(event.target.value as ReportKind)}>
                <option value="" disabled hidden>Select report type</option>
          <option value="ppe">Purchased Property and Equipment</option>
          <option value="supplies">Inventory of Supplies</option>
        </select>
      </StandardFormField>

      <div className="grid grid-cols-2 gap-3">
        <StandardFormField label="As of Date">
          <input type="date" value={report.asOfDate} onChange={(event) => setReportField('asOfDate', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
        </StandardFormField>
        {reportKind === 'ppe' && (
          <StandardFormField label="Date of Assumption">
            <input type="date" value={report.assumptionDate} onChange={(event) => setReportField('assumptionDate', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
          </StandardFormField>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StandardFormField label="Barangay">
          <input value={report.barangay} onChange={(event) => setReportField('barangay', event.target.value)} placeholder="Enter barangay" />
        </StandardFormField>
        <StandardFormField label="City/Municipality">
          <input value={report.city} onChange={(event) => setReportField('city', event.target.value)} placeholder="Enter city/municipality" />
        </StandardFormField>
      </div>

      <StandardFormField label="Province">
        <input value={report.province} onChange={(event) => setReportField('province', event.target.value)} placeholder="Enter province" />
      </StandardFormField>

      <div className="grid grid-cols-2 gap-3">
        <StandardFormField label="Accountable SK Official">
          <SignatoryNameInput value={report.accountableOfficial} onChange={(event) => setReportField('accountableOfficial', event.target.value)} onSelectProfile={(profile) => setReportField('designation', profile.position || report.designation)} placeholder="Type a name or select a registered official" />
        </StandardFormField>
        <StandardFormField label="Designation">
          <input value={report.designation} onChange={(event) => setReportField('designation', event.target.value)} placeholder="Enter designation" />
        </StandardFormField>
      </div>

      <StandardEntryGroup
        title="Inventory Items"
        count={report.items.length}
        addLabel="Add Item"
        onAdd={() => setReportField('items', [...report.items, makeInventoryItem()])}
      >
        {report.items.map((item, index) => (
          <StandardEntryAccordion
            key={item.id}
            title={`Item ${index + 1} · ${item.itemDescription || 'New inventory item'}`}
            defaultOpen={index === 0}
            onRemove={() => setReportField('items', report.items.filter((row) => row.id !== item.id))}
            removeDisabled={report.items.length <= 1}
          >
            <div className="grid grid-cols-2 gap-3">
              {([['article', 'Article'], ['itemDescription', 'Item Description'], ['propertyNumber', 'Property No.'], ['unit', 'Unit of Measurement']] as const).map(([key, label]) => (
                <StandardFormField key={key} label={label} className="col-span-2">
                  <input value={item[key]} onChange={(event) => updateReportItem(item.id, key, event.target.value)} placeholder="Enter label" />
                </StandardFormField>
              ))}
              {([['unitCost', 'Unit Cost'], ['balanceQty', 'Balance Per PEC Quantity'], ['onHandQty', 'On Hand Per Count'], ['shortageQty', 'Shortage/Overage Quantity'], ['shortageValue', 'Shortage/Overage Value']] as const).map(([key, label]) => (
                <StandardFormField key={key} label={label}>
                  <NumericDraftInput step="0.01" value={item[key]} onValueChange={(value) => updateReportItem(item.id, key, value)} placeholder="0.00" />
                </StandardFormField>
              ))}
              <StandardFormField label="Remarks" className="col-span-2">
                <input value={item.remarks} onChange={(event) => updateReportItem(item.id, 'remarks', event.target.value)} placeholder="Enter remarks" />
              </StandardFormField>
            </div>
          </StandardEntryAccordion>
        ))}
      </StandardEntryGroup>

      <div className="space-y-3 border-t border-slate-200 pt-3">
        <h4 className="font-semibold text-slate-800">Certification and Approval</h4>
        <div className="grid grid-cols-2 gap-3">
          <StandardFormField label="Inventory Member 1">
            <input value={report.inventoryMember1} onChange={(event) => setReportField('inventoryMember1', event.target.value)} placeholder="Enter first inventory committee member name" />
          </StandardFormField>
          <StandardFormField label="Date">
            <input type="date" value={report.inventoryMember1Date} onChange={(event) => setReportField('inventoryMember1Date', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
          </StandardFormField>
          <StandardFormField label="Inventory Member 2">
            <input value={report.inventoryMember2} onChange={(event) => setReportField('inventoryMember2', event.target.value)} placeholder="Enter second inventory committee member name" />
          </StandardFormField>
          <StandardFormField label="Date">
            <input type="date" value={report.inventoryMember2Date} onChange={(event) => setReportField('inventoryMember2Date', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
          </StandardFormField>
          <StandardFormField label="Inventory Head">
            <input value={report.inventoryHead} onChange={(event) => setReportField('inventoryHead', event.target.value)} placeholder="Enter inventory committee head name" />
          </StandardFormField>
          <StandardFormField label="Date">
            <input type="date" value={report.inventoryHeadDate} onChange={(event) => setReportField('inventoryHeadDate', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
          </StandardFormField>
          <StandardFormField label="Approved By" className="col-span-2">
            <input value={report.approvedBy} onChange={(event) => setReportField('approvedBy', event.target.value)} placeholder="Enter approving official's name" />
          </StandardFormField>
          <StandardFormField label="Approved Date">
            <input type="date" value={report.approvedDate} onChange={(event) => setReportField('approvedDate', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
          </StandardFormField>
        </div>
      </div>
    </div>
  ) : (
    <div className="space-y-4 text-xs">
      <div className="space-y-3">
        <GeneratedNumberField
          label={activeTab === 'stock-cards' ? 'Stock Card Sheet No.' : 'Property and Equipment Card Sheet No.'}
          value={card.sheetNumber}
        />

        <div className="grid grid-cols-2 gap-3">
          <StandardFormField label="Barangay">
            <input value={card.barangay} onChange={(event) => setCardField('barangay', event.target.value)} placeholder="Enter barangay" />
          </StandardFormField>
          <StandardFormField label="City/Municipality">
            <input value={card.city} onChange={(event) => setCardField('city', event.target.value)} placeholder="Enter city/municipality" />
          </StandardFormField>
          <StandardFormField label="Province" className="col-span-2">
            <input value={card.province} onChange={(event) => setCardField('province', event.target.value)} placeholder="Enter province" />
          </StandardFormField>
          <StandardFormField label="SK Treasurer" className="col-span-2">
            <input value={card.treasurer} readOnly  placeholder="Enter treasurer's name"/>
          </StandardFormField>
          <StandardFormField label="Article">
            <input value={card.article} onChange={(event) => setCardField('article', event.target.value)} placeholder="Enter article number" />
          </StandardFormField>
          <StandardFormField label="Unit of Measurement">
            <input value={card.unit} onChange={(event) => setCardField('unit', event.target.value)} placeholder="Enter unit of measurement" />
          </StandardFormField>
          <StandardFormField label="Item Description" className="col-span-2">
            <input value={card.description} onChange={(event) => setCardField('description', event.target.value)} placeholder="Enter item description" />
          </StandardFormField>
          {activeTab === 'stock-cards' && (
            <StandardFormField label="Stock No." className="col-span-2">
              <input value={card.stockNumber} onChange={(event) => setCardField('stockNumber', event.target.value)} placeholder="Enter stock number" />
            </StandardFormField>
          )}
        </div>
      </div>

      {activeTab === 'property-cards' && (
        <div className="space-y-2 border-t border-slate-200 pt-3">
          <h4 className="font-semibold text-slate-800">Totals / Balance Brought Forward</h4>
          <div className="grid grid-cols-3 gap-3">
            <StandardFormField label="Quantity">
              <NumericDraftInput step="0.01" value={card.openingQty} onValueChange={(value) => setCardField('openingQty', value)} placeholder="0.00" />
            </StandardFormField>
            <StandardFormField label="Unit Cost">
              <NumericDraftInput step="0.01" value={card.openingUnitCost} onValueChange={(value) => setCardField('openingUnitCost', value)} placeholder="0.00" />
            </StandardFormField>
            <StandardFormField label="Total Cost">
              <NumericDraftInput step="0.01" value={card.openingTotalCost} onValueChange={(value) => setCardField('openingTotalCost', value)} placeholder="0.00" />
            </StandardFormField>
          </div>
        </div>
      )}

      <StandardEntryGroup
        title="Itemized Transactions"
        count={card.rows.length}
        onAdd={() => setCardField('rows', [...card.rows, makeMovement()])}
      >
        {card.rows.map((row, index) => (
          <StandardEntryAccordion
            key={row.id}
            title={`Row ${index + 1} · ${row.particulars || 'New inventory movement'}`}
            defaultOpen={index === 0}
            onRemove={() => setCardField('rows', card.rows.filter((item) => item.id !== row.id))}
            removeDisabled={card.rows.length <= 1}
          >
            <div className="grid grid-cols-2 gap-3">
              <StandardFormField label="Date">
                <input type="date" value={row.date} onChange={(event) => updateMovement(row.id, 'date', event.target.value)} placeholder="Enter date, e.g. 2026-12-09" />
              </StandardFormField>
              <StandardFormField label="Reference">
                <input value={row.reference} onChange={(event) => updateMovement(row.id, 'reference', event.target.value)} placeholder="Enter reference number" />
              </StandardFormField>
              <StandardFormField label="Particulars" className="col-span-2">
                <input value={row.particulars} onChange={(event) => updateMovement(row.id, 'particulars', event.target.value)} placeholder="Enter transaction details" />
              </StandardFormField>
              <StandardFormField label="Receipts Quantity">
                <NumericDraftInput step="0.01" value={row.receiptQty} onValueChange={(value) => updateMovement(row.id, 'receiptQty', value)} placeholder="0.00" />
              </StandardFormField>
              <StandardFormField label="Receipt Unit Cost">
                <NumericDraftInput step="0.01" value={row.receiptUnitCost} onValueChange={(value) => updateMovement(row.id, 'receiptUnitCost', value)} placeholder="0.00" />
              </StandardFormField>
              {activeTab === 'property-cards' && <>
                <StandardFormField label="Property No.">
                  <input value={row.propertyNumber} onChange={(event) => updateMovement(row.id, 'propertyNumber', event.target.value)} placeholder="Enter property number" />
                </StandardFormField>
                <StandardFormField label="Property Description">
                  <input value={row.propertyDescription} onChange={(event) => updateMovement(row.id, 'propertyDescription', event.target.value)} placeholder="Enter property description" />
                </StandardFormField>
              </>}
              <StandardFormField label="Issues Quantity">
                <NumericDraftInput step="0.01" value={row.issueQty} onValueChange={(value) => updateMovement(row.id, 'issueQty', value)} placeholder="0.00" />
              </StandardFormField>
              <StandardFormField label="Issues Total Cost">
                <NumericDraftInput step="0.01" value={row.issueTotalCost} onValueChange={(value) => updateMovement(row.id, 'issueTotalCost', value)} placeholder="0.00" />
              </StandardFormField>
              {activeTab === 'property-cards' && <>
                <StandardFormField label="Transferred / Lost / Disposed Quantity">
                  <NumericDraftInput step="0.01" value={row.transferQty} onValueChange={(value) => updateMovement(row.id, 'transferQty', value)} placeholder="0.00" />
                </StandardFormField>
                <StandardFormField label="Transferred / Lost / Disposed Total Cost">
                  <NumericDraftInput step="0.01" value={row.transferTotalCost} onValueChange={(value) => updateMovement(row.id, 'transferTotalCost', value)} placeholder="0.00" />
                </StandardFormField>
                <StandardFormField label="Nature of Repair">
                  <input value={row.repairNature} onChange={(event) => updateMovement(row.id, 'repairNature', event.target.value)} placeholder="Enter nature of repair" />
                </StandardFormField>
                <StandardFormField label="Repair Amount">
                  <NumericDraftInput step="0.01" value={row.repairAmount} onValueChange={(value) => updateMovement(row.id, 'repairAmount', value)} placeholder="0.00" />
                </StandardFormField>
              </>}
              <StandardFormField label="Remarks" className="col-span-2">
                <input value={row.remarks} onChange={(event) => updateMovement(row.id, 'remarks', event.target.value)} placeholder="Enter remarks" />
              </StandardFormField>
            </div>
          </StandardEntryAccordion>
        ))}
      </StandardEntryGroup>
    </div>
  );

  if (dashboardPreviewRecordId && dashboardPreviewTableName) {
    if (dashboardPreviewLoading) return <div className="flex min-h-[320px] items-center justify-center gap-2 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading the original Inventory document...</div>;
    if (dashboardPreviewError) return <div className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">{dashboardPreviewError}</div>;
    return (
      <StandardDocumentPreview
        key={`${dashboardPreviewRecordId}-${dashboardPreviewTableName}-${activeTab}-${reportKind}`}
        paperWidthMm={pageWidthMm}
        paperHeightMm={pageHeightMm}
        marginMm={10}
        fixedPage
        showZoom
        refreshKey={`${dashboardPreviewRecordId}:${dashboardPreviewTableName}:${JSON.stringify({ card, report })}`}
      >
        <div
          className="sk-document-paper mx-auto min-w-0 bg-white text-black"
          style={{ width: `${pageWidthMm}mm`, minHeight: `${pageHeightMm}mm`, boxSizing: 'border-box', fontFamily: 'Arial, Helvetica, sans-serif' }}
        >
          {activeTab === 'reports' ? renderReportPreview() : renderCardPreview()}
        </div>
      </StandardDocumentPreview>
    );
  }

  const filteredRecords = records.filter((row) => !row.isArchived && `${row.title} ${row.reference} ${row.id}`.toLowerCase().includes(search.toLowerCase()));
  const paperTitle = activeTab === 'reports' ? 'INVENTORY REPORT' : activeTab === 'stock-cards' ? 'STOCK CARD' : 'PROPERTY AND EQUIPMENT CARD';

  return (
    <div className="space-y-4">
      <style>{`@media print { @page { size: ${paperSize.toUpperCase()} ${orientation}; margin: 0; } body * { visibility: hidden !important; } #inventory-paper, #inventory-paper * { visibility: visible !important; } #inventory-paper { position: absolute; inset: 0 auto auto 0; box-shadow: none !important; border: 0 !important; transform: none !important; } .inventory-no-print { display: none !important; } }`}</style>
      <PageTabs tabs={TABS} activeTab={activeTab} onChange={(tab) => { setActiveTab(tab); setZoom(100); }} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
        <StandardFormContainer
          as="section"
          className="inventory-no-print space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm xl:col-span-5"
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            const target = event.target;
            if (target instanceof HTMLInputElement && !target.disabled && target.type !== 'button' && target.type !== 'submit') {
              event.preventDefault();
              if (!isSaving) setSaveConfirmOpen(true);
            }
          }}
        >
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-bold text-slate-900">{currentTab.label}</h2>
            <p className="mt-1 text-[11px] leading-4 text-slate-500">{currentTab.description}</p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2">
            <p className="flex min-w-0 items-center gap-1.5 text-[10px] text-slate-600">
              <span>Press</span>
              <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 shadow-sm">Enter</kbd>
              <span>to save</span>
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={newForm}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New</span>
              </button>
              <button
                type="button"
                onClick={() => setSaveConfirmOpen(true)}
                disabled={isSaving}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />Save
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-800">Form Information</h3>
            {renderInputs()}
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3"><div className="flex items-center justify-between text-xs"><span>Current Balance Quantity</span><strong>{activeTab === 'reports' ? reportTotals.balanceQty : cardTotals.balanceQty}</strong></div><div className="mt-1 flex items-center justify-between text-xs"><span>Current Balance Cost / Shortage Value</span><strong>{peso(activeTab === 'reports' ? reportTotals.shortageValue : cardTotals.balanceCost)}</strong></div></div>
        </StandardFormContainer>

        <section className="min-w-0 space-y-3 xl:col-span-7">
          <StandardDocumentToolbar
            paperSize={paperSize}
            onPaperSizeChange={(next) => setPaperSize(next)}
            orientation={orientation}
            onOrientationChange={(next) => setOrientation(next)}
            onDatabase={() => void openDatabase()}
            zoom={zoom}
            onZoomChange={setZoom}
          />
          <StandardDocumentPreview
            key={`${activeTab}-${reportKind}-${paperSize}-${orientation}`}
            paperWidthMm={pageWidthMm}
            paperHeightMm={pageHeightMm}
            marginMm={10}
            fixedPage
            zoom={zoom}
            onZoomChange={setZoom}
            onPagesChange={setPreviewPageImages}
            refreshKey={JSON.stringify({ activeTab, reportKind, card, report })}
            className="inventory-no-print"
          >
            <div
              id="inventory-paper"
              ref={sheetRef}
              className="sk-document-paper w-full min-w-0 bg-white p-[10mm] text-black"
              data-sk-fit-one-page="true"
              style={{
                width: `${pageWidthMm}mm`,
                minHeight: `${pageHeightMm}mm`,
                boxSizing: 'border-box',
              }}
            >
              <div data-sk-fit-one-page-content="true">
                {activeTab === 'reports' ? renderReportPreview() : renderCardPreview()}
              </div>
            </div>
          </StandardDocumentPreview>
          <div className="inventory-no-print flex items-center justify-between text-[10px] text-slate-500"><span>{paperTitle}</span><span>Reference: <strong className="font-mono text-slate-800">{getReference()}</strong></span></div>
        </section>
      </div>

      <SaveConfirmModal open={saveConfirmOpen} docLabel={currentTab.label} recordTitle={getTitle()} finalIdPreview={getReference()} isSaving={isSaving} onCancel={() => setSaveConfirmOpen(false)} onConfirm={() => void saveRecord()} />
      <StatusDialog dialog={status} onClose={() => setStatus((previous) => ({ ...previous, open: false }))} />

      {pendingArchiveRecord && (
        <div role="presentation" className="inventory-no-print fixed inset-0 z-[2147483600] flex items-center justify-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="inventory-archive-title" className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <Archive className="h-5 w-5 text-amber-600" />
              <h3 id="inventory-archive-title" className="text-base font-semibold text-slate-900">Archive Record</h3>
            </div>
            <p className="text-sm leading-6 text-slate-600">
              Are you sure you want to archive <strong className="text-slate-900">{pendingArchiveRecord.reference}</strong> — {pendingArchiveRecord.title}? The original document will remain in Supabase but will be hidden from the active SK Desk database.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={isArchivingRecord} onClick={() => setPendingArchiveRecord(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
              <button type="button" disabled={isArchivingRecord} onClick={() => void archiveRecord()} className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60">
                {isArchivingRecord ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Archiving...</> : 'Archive'}
              </button>
            </div>
          </section>
        </div>
      )}

      {editingRecord && (
        <DatabaseRecordEditDialog
          open={true}
          title={editingRecord.title}
          reference={editingRecord.reference}
          value={editingRecord.raw}
          fieldGroups={INVENTORY_EDIT_FIELD_GROUPS[editingRecord.tableName]}
          saving={isSavingRecordEdit}
          onClose={() => setEditingRecord(null)}
          onSave={saveDatabaseRecordEdit}
        />
      )}

      {pendingLoadRecord && (
        <div role="presentation" className="inventory-no-print fixed inset-0 z-[2147483600] flex items-center justify-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="inventory-load-title" className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <Pencil className="h-5 w-5 text-sky-700" />
              <h3 id="inventory-load-title" className="text-base font-semibold text-slate-900">Load Record into Editor</h3>
            </div>
            <p className="text-sm leading-6 text-slate-600">
              Load <strong className="text-slate-900">{pendingLoadRecord.reference}</strong> — {pendingLoadRecord.title} into the editor? This will replace the current form contents.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPendingLoadRecord(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={() => { const record = pendingLoadRecord; setPendingLoadRecord(null); loadRecordIntoForm(record); }} className="rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:from-sky-800 hover:to-indigo-700">Edit</button>
            </div>
          </section>
        </div>
      )}

      {isDatabaseOpen && (
        <div role="dialog" aria-modal="true" aria-label={`${currentTab.label} database`} className="inventory-no-print fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 p-3 sm:p-4">
          <div className="flex max-h-[90vh] w-full max-w-[1500px] min-w-0 flex-col gap-4 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-sky-700" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">{currentTab.label} Database ({filteredRecords.length})</h3>
                  <p className="text-xs text-slate-500">Saved records from Supabase</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void loadDatabaseRecords(true)} disabled={isLoading} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />Refresh
                </button>
                <button type="button" onClick={() => setIsDatabaseOpen(false)} aria-label="Close database" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by reference number, title, or date..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-sky-500 pl-9" /></div>
            <p className="text-[10px] text-slate-500">Archived records are hidden from this database list and remain retained in Supabase.</p>
            <div className="min-h-0 overflow-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 text-left">Document No.</th>
                    <th className="px-3 py-2 text-left font-semibold">Unique ID (UUID)</th>
                    <th className="px-3 py-2 text-left">Date</th>
                    <th className="px-3 py-2 text-left font-semibold">Created At</th>
                    <th className="px-3 py-2 text-right">Prints</th>
                    <th className="px-3 py-2 text-right">Downloads</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {isLoading ? Array.from({ length: 5 }).map((_, index) => (
                    <tr key={`inventory-loading-${index}`} aria-hidden="true">
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-20" /><ShimmerBlock className="mt-2 h-2.5 w-28" /></td>
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-36 max-w-full" /></td>
                      <td className="px-3 py-3"><ShimmerBlock className="h-3 w-24" /></td><td className="px-3 py-3"><ShimmerBlock className="h-3 w-32" /></td>
                      <td className="px-3 py-3 text-right"><ShimmerBlock className="ml-auto h-3 w-8" /></td>
                      <td className="px-3 py-3 text-right"><ShimmerBlock className="ml-auto h-3 w-8" /></td>
                      <td className="px-3 py-3"><div className="ml-auto flex w-fit gap-1.5"><ShimmerBlock className="h-7 w-14 rounded-md" /><ShimmerBlock className="h-7 w-20 rounded-md" /></div></td>
                    </tr>
                  )) : filteredRecords.length === 0 ? (
                    <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">No saved records found for this module.</td></tr>
                  ) : filteredRecords.map((record) => (
                    <tr key={record.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono text-[10px] font-semibold text-sky-900">{record.reference}</td>
                      <td className="px-3 py-2 font-mono text-[10px] text-slate-600 break-all">{record.id}</td>
                      <td className="px-3 py-2 text-slate-600">{record.date || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{record.createdAt ? new Date(record.createdAt).toLocaleString("en-PH", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{record.printCount}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{record.downloadCount}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => openSavedInventoryPreview(record)} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"><Eye className="h-4 w-4" />View</button>
                          <button type="button" onClick={() => setEditingRecord(record)} className="inline-flex items-center gap-1.5 rounded-md border border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',minHeight:30,minWidth:64,padding:'6px 10px',border:'1px solid #7dd3fc',borderRadius:6,background:'#e0f2fe',color:'#075985',fontSize:12,fontWeight:700,visibility:'visible',opacity:1,cursor:'pointer'}}><Pencil className="h-4 w-4" />Edit</button>
                          <button type="button" onClick={() => setPendingArchiveRecord(record)} className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100">Archive</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {viewingRecord && (
        <div role="dialog" aria-modal="true" aria-label="Inventory document preview" className="inventory-no-print fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3">
          <div className="flex max-h-[94vh] w-full max-w-[min(96vw,1250px)] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <Eye className="h-4 w-4 shrink-0 text-sky-700" />
                <h3 className="truncate text-sm font-semibold text-slate-900">Document Preview — {viewingRecord.title} ({viewingRecord.reference})</h3>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <DatabaseRowOutputActions onPrint={() => handleDatabaseRowPrint(viewingRecord)} onDownload={() => handleDatabaseRowDownload(viewingRecord)} />
                <button type="button" aria-label="Close preview" onClick={() => { setViewingRecord(null); setSavedPreviewPageImages([]); }} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-slate-200 p-3">
              <StandardDocumentPreview
                key={`saved-inventory-${viewingRecord.id}`}
                paperWidthMm={297}
                paperHeightMm={210}
                marginMm={10}
                fixedPage
                showZoom
                zoom={savedPreviewZoom}
                onZoomChange={setSavedPreviewZoom}
                onPagesChange={setSavedPreviewPageImages}
                refreshKey={`${viewingRecord.id}:${viewingRecord.reference}`}
              >
                {renderSavedInventoryRecord(viewingRecord)}
              </StandardDocumentPreview>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
