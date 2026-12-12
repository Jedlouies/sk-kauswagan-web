import { useState, useRef, useEffect, useCallback, type CSSProperties } from 'react';
import DatabaseRecordEditDialog from '../../components/ui/DatabaseRecordEditDialog';
import { useDragToPan } from '../../hooks/useDragToPan';
import { useWheelScrollOutsidePreview } from '../../hooks/useWheelScrollOutsidePreview';
import { StandardDocumentPreview, collectDocumentPageBreakHints, paginateCanvasWithMargins } from '../../components/ui/StandardDocumentPreview';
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
  Play,
  Square,
  RotateCcw,
  UserPlus,
  Truck,
  ChevronRight,
} from 'lucide-react';
import { PageTabs } from '../../components/ui/PageTabs';
import { GeneratedNumberField } from '../../components/ui/GeneratedNumberField';
import { SignatoryNameInput, StandardFormContainer, StandardPickerInput } from '../../components/ui/FormControls';
import { StandardDocumentToolbar } from '../../components/ui/StandardDocumentToolbar';
import { SkBannerHeader } from '../../components/ui/SkBannerHeader';
import { inlineStylesIntoClone } from '../../lib/captureStyles';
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
import { printPreviewPages } from '../../lib/printPreview';
import { DatabaseRowOutputActions } from '../../components/ui/DatabaseRowOutputActions';
import { outputSavedRecord, downloadPreviewPagesAsPdf } from '../../lib/savedRecordOutput';
import { runSingleFlight } from '../../lib/operationGuard';

type GovernanceTabKey = 'request-letter' | 'minutes' | 'resolutions';
type PaperSizeKey = 'a4' | 'letter' | 'legal';
type PaperOrientation = 'portrait' | 'landscape';
type GovernanceTableName =
  | 'request_letters'
  | 'minutes_of_meeting'
  | 'resolutions';
type ResolutionStage = 'proposal' | 'final';

const GOVERNANCE_EDIT_FIELD_GROUPS: Record<GovernanceTableName, string[][]> = {
  request_letters: [['recipient_name', 'doc_date'], ['recipient_office'], ['title'], ['body'], ['signatories']],
  minutes_of_meeting: [['session_type'], ['session_date', 'time_started'], ['venue'], ['presiding_officer'], ['present_members'], ['absent_members'], ['discussion_logs']],
  resolutions: [['doc_date'], ['title'], ['resolution_stage', 'resolution_no'], ['session_excerpt_text'], ['resolution_present_entries'], ['resolution_absent_text'], ['introducers'], ['whereas_clauses'], ['now_therefore_clause'], ['resolution_signatory_name', 'resolution_signatory_role']],
};

interface TimedNoteEntry {
  id: string;
  elapsedLabel: string;
  recordedAt: string;
  text: string;
}

/** Convert older free-form proceedings text into editable timestamped entries. */
function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function normalizeTimedNoteEntries(
  value: unknown,
  legacyText: unknown
): TimedNoteEntry[] {
  if (Array.isArray(value) && value.length > 0) {
    return value.map((entry, index) => {
      const item = entry as Partial<TimedNoteEntry>;
      return {
        id: String(item.id || `timed-note-${index}-${crypto.randomUUID()}`),
        elapsedLabel: String(item.elapsedLabel || 'Note'),
        recordedAt: String(item.recordedAt || ''),
        text: String(item.text || ''),
      };
    });
  }

  const source = typeof legacyText === 'string' ? legacyText.trim() : '';
  if (!source) return [];

  return source
    .split(/\r?\n(?=\[[^\]]+\]\s*)/)
    .map((chunk, index) => {
      const match = chunk.match(/^\[([^\]]+)\]\s*/);
      return {
        id: `legacy-note-${index}-${crypto.randomUUID()}`,
        elapsedLabel: match?.[1] || 'Older Note',
        recordedAt: '',
        text: chunk.replace(/^\[[^\]]+\]\s*/, '').trim() || chunk.trim(),
      };
    })
    .filter((entry) => entry.text.length > 0);
}

function serializeTimedNoteEntries(entries: TimedNoteEntry[]): string {
  return entries
    .map((entry) => `[${entry.elapsedLabel}] ${entry.text.trim()}`)
    .filter((line) => line.length > 0)
    .join('\n');
}


/** Store agenda, individually editable timestamped notes, and editor metadata
 * inside the minutes_of_meeting.discussion_logs JSONB column. */
function buildMinutesDiscussionLogs(args: {
  agendaItems: string[];
  timedNotes: TimedNoteEntry[];
  recordingDurationSec: number;
  skSecretary: string;
  paperSize: PaperSizeKey;
  orientation: PaperOrientation;
}): Record<string, unknown>[] {
  return [
    { kind: 'agenda', items: args.agendaItems },
    ...args.timedNotes.map((note) => ({ kind: 'note', ...note })),
    {
      kind: 'metadata',
      recordingDurationSec: args.recordingDurationSec,
      skSecretary: args.skSecretary,
      paperSize: args.paperSize,
      orientation: args.orientation,
    },
  ];
}

function parseMinutesDiscussionLogs(value: unknown): {
  agendaItems: string[];
  timedNotes: TimedNoteEntry[];
  recordingDurationSec: number;
  paperSize?: PaperSizeKey;
  orientation?: PaperOrientation;
} {
  const entries = Array.isArray(value)
    ? value.filter((entry) => entry && typeof entry === 'object') as Record<string, unknown>[]
    : [];
  const agendaEntry = entries.find((entry) => entry.kind === 'agenda');
  const metadataEntry = entries.find((entry) => entry.kind === 'metadata');
  const agendaItems = Array.isArray(agendaEntry?.items)
    ? agendaEntry.items.map((item) => String(item ?? ''))
    : [...DEFAULT_AGENDA_ITEMS];
  const timedNotes = entries
    .filter((entry) => entry.kind === 'note')
    .map((entry, index) => ({
      id: String(entry.id || `db-note-${index}-${crypto.randomUUID()}`),
      elapsedLabel: String(entry.elapsedLabel || 'Note'),
      recordedAt: String(entry.recordedAt || ''),
      text: String(entry.text || ''),
    }))
    .filter((entry) => entry.text.trim().length > 0);
  const paperSize = metadataEntry?.paperSize;
  const orientation = metadataEntry?.orientation;
  return {
    agendaItems,
    timedNotes,
    recordingDurationSec: Number(metadataEntry?.recordingDurationSec || 0),
    paperSize: paperSize === 'a4' || paperSize === 'letter' || paperSize === 'legal'
      ? paperSize
      : undefined,
    orientation: orientation === 'portrait' || orientation === 'landscape'
      ? orientation
      : undefined,
  };
}

function toManilaTimestamp(dateValue: string, timeLabel?: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return null;
  if (!timeLabel) return `${dateValue}T00:00:00+08:00`;
  const match = timeLabel.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return `${dateValue}T00:00:00+08:00`;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  return `${dateValue}T${String(hour).padStart(2, '0')}:${match[2]}:00+08:00`;
}

function databaseDateToInput(value: unknown, fallback: string): string {
  if (!value) return fallback;
  const raw = String(value);
  const datePrefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (datePrefix) return datePrefix[1];
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(parsed);
}

function databaseTimeToInput(value: unknown, fallback: string): string {
  if (!value) return fallback;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return fallback;
  return parsed.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit',
  }).toUpperCase();
}

function jsonMembersToInput(value: unknown, fallback = ''): string {
  if (Array.isArray(value)) {
    return value.map((member) => {
      if (typeof member === 'string') return member;
      if (member && typeof member === 'object') {
        const item = member as Record<string, unknown>;
        return String(item.name ?? item.full_name ?? item.fullName ?? item.value ?? '');
      }
      return String(member ?? '');
    }).filter(Boolean).join(', ');
  }
  return typeof value === 'string' ? value : fallback;
}

interface LetterSignatory {
  id: string;
  name: string;
  role: string;
}

interface ResolutionPresentEntry {
  roleLabel: string;
  name: string;
  designation: string;
}

interface IntroducerEntry {
  name: string;
  role: string;
}

interface GovernancePayload {
  activeTab: GovernanceTabKey;
  paperSize?: PaperSizeKey;
  orientation?: PaperOrientation;
  docRefNo: string;
  // Request Letter
  letterDate: string;
  recipientName: string;
  recipientOffice: string;
  letterSubject: string;
  letterBody: string;
  signatoryName: string;
  signatoryRole: string;
  signatories: LetterSignatory[];
  // Minutes of Meeting
  sessionNo: string;
  sessionType: 'Regular Session' | 'Special Session';
  sessionDate: string;
  sessionTime: string;
  venue: string;
  presidingOfficer: string;
  skSecretary: string;
  presentMembers: string;
  absentMembers: string;
  agendaItems: string[];
  proceedingsNotes: string;
  timedNotes: TimedNoteEntry[];
  recordingDurationSec: number;
  // Resolutions (Proposal & Final)
  resolutionStage: ResolutionStage;
  resolutionNo: string;
  resolutionTitle: string;
  sessionExcerptText: string;
  resolutionPresentEntries: ResolutionPresentEntry[];
  resolutionAbsentText: string;
  introducers: IntroducerEntry[];
  whereasClauses: string[];
  nowThereforeClause: string;
  resolutionSignatoryName: string;
  resolutionSignatoryRole: string;
}

export interface GovernanceDbRecord {
  id: string;
  finalId: string;
  tableName: GovernanceTableName;
  docType: GovernanceTabKey;
  title: string;
  dateText: string;
  updatedAt: string;
  createdAt: string;
  raw: Record<string, unknown>;
  isArchived: boolean;
  printCount: number;
  downloadCount: number;
  payload: GovernancePayload;
}

const FIXED_SK_CHAIRPERSON = 'HON. RANCE EMIL D. ACHACOSO';

// Time Started is selected from a controlled list (15-minute intervals), not typed.
const SESSION_TIME_OPTIONS: string[] = Array.from({ length: 65 }, (_, index) => {
  const totalMinutes = 6 * 60 + index * 15; // 6:00 AM through 10:00 PM
  const hour24 = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  const hour12 = hour24 % 12 || 12;
  const period = hour24 < 12 ? 'AM' : 'PM';
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
});

const GOVERNANCE_AUTOSAVE_PREFIX = 'sk_governance_autosave_v5';
const TIMES_NEW_ROMAN_STYLE = {
  fontFamily: '"Times New Roman", Times, Georgia, serif',
} as const;

const DEFAULT_AGENDA_ITEMS = [
  'Call to Order and Roll Call',
  'Approval of Agenda',
  'Deliberation on Priority Youth Programs, Resolutions, and Budget Matters',
  'Adjournment',
];


const DEFAULT_RESOLUTION_PRESENT: ResolutionPresentEntry[] = [];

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
  key: GovernanceTabKey;
  label: string;
  description: string;
  tableName: GovernanceTableName;
}[] = [
  {
    key: 'request-letter',
    label: 'Request Letter',
    description: 'Draft official SK request letters and endorsements using the SK header.',
    tableName: 'request_letters',
  },
  {
    key: 'minutes',
    label: 'Minutes of Meeting',
    description: 'Record session details, agenda items, attendees and proceedings notes.',
    tableName: 'minutes_of_meeting',
  },
  {
    key: 'resolutions',
    label: 'Resolutions',
    description: 'Draft Proposal and Final SK resolutions using the uploaded SK resolution format.',
    tableName: 'resolutions',
  },
];

function formatAutoDashDate(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, '').slice(0, 8);
  if (digitsOnly.length <= 4) return digitsOnly;
  if (digitsOnly.length <= 6) {
    return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4)}`;
  }
  return `${digitsOnly.slice(0, 4)}-${digitsOnly.slice(4, 6)}-${digitsOnly.slice(6)}`;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(
      2,
      '0'
    )}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function splitAttendeeList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.toLowerCase() !== 'none');
}

function appendAttendee(currentRaw: string, addition: string): string {
  const trimmed = addition.trim();
  if (!trimmed) return currentRaw;
  if (trimmed.toLowerCase() === 'none') return 'None';
  const existing = splitAttendeeList(currentRaw);
  if (existing.includes(trimmed)) return existing.join(', ');
  return [...existing, trimmed].join(', ');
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

function generateUniqueSessionNumber(existingNumbers: Iterable<string>): string {
  const used = new Set(
    Array.from(existingNumbers).map((s) => s.trim().toUpperCase())
  );
  const year = new Date().getFullYear();
  const prefix = `SK-MIN-${year}-`;

  let counter = 1;
  let candidate = `${prefix}${String(counter).padStart(3, '0')}`;
  while (used.has(candidate.toUpperCase())) {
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
      .replace(/^_+|_+$/g, '') || 'Governance_Document'
  );
}

function stripClausePrefix(text: string): string {
  return text
    .trim()
    .replace(/^(?:WHEREAS,?\s*|NOW,\s*THEREFORE,?\s*)/i, '')
    .trimStart();
}

function renderBoldLeadClause(text: string, automaticLead: string) {
  const body = stripClausePrefix(text);
  if (!body) return null;

  const originalLead = text.trim().match(
    /^(WHEREAS,?\s*|NOW,\s*THEREFORE,?\s*)/i
  )?.[1];

  return (
    <>
      <strong className="font-bold">{originalLead || automaticLead}</strong>
      <span>{body}</span>
    </>
  );
}

interface GovernanceDashboardPreviewProps {
  dashboardPreviewRecordId?: string;
  dashboardPreviewTableName?: GovernanceTableName;
}

export function GovernancePage(props: GovernanceDashboardPreviewProps = {}) {
  const existingSystem = useOptionalSkSystem();

  if (existingSystem) {
    return <GovernancePageContent {...props} />;
  }

  // Notification/activity previews can mount this page outside the main app
  // provider. Supply a lightweight local context rather than crashing.
  return (
    <SkSystemProvider enableRealtime={false}>
      <GovernancePageContent {...props} />
    </SkSystemProvider>
  );
}

function GovernancePageContent({
  dashboardPreviewRecordId,
  dashboardPreviewTableName,
}: GovernanceDashboardPreviewProps = {}) {
  const { committee, headerCitation, suppliers, addSupplier, removeSupplier } = useSkSystem();
  // Minutes of Meeting uses the SK Secretary assigned in Profiles.
  const skSecretary = committee.skSecretary?.trim() || committee.bacSecretariat?.trim() || '';
  const [currentSkMemberOptions, setCurrentSkMemberOptions] = useState<string[]>([]);
  const [profileOptions, setProfileOptions] = useState<Array<{ full_name: string; position: string | null }>>([]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const { data, error } = await (supabase as any).rpc('skdesk_list_signatory_profiles');
      if (error) {
        console.warn('Could not load active official names for meeting attendance.', error);
        if (active) setCurrentSkMemberOptions([]);
        return;
      }
      const profiles = (data ?? []) as Array<{ full_name?: string | null; position?: string | null }>;
      const names = Array.from(new Set(profiles.map((row) => row.full_name?.trim()).filter((name): name is string => Boolean(name)))).sort((a, b) => a.localeCompare(b));
      if (active) {
        setCurrentSkMemberOptions(names);
        setProfileOptions(profiles.filter((row): row is { full_name: string; position: string | null } => Boolean(row.full_name?.trim())).map((row) => ({ full_name: row.full_name!.trim(), position: row.position ?? null })));
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('skdesk:profiles-updated', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('skdesk:profiles-updated', refresh);
    };
  }, []);

  // Multi-user draft isolation state
  const [currentUserId, setCurrentUserId] = useState<string>('anonymous');
  const [isUserResolved, setIsUserResolved] = useState<boolean>(false);
  const restoredForUserRef = useRef<string | null>(null);

  const [activeTab, setActiveTab] = useState<GovernanceTabKey>('request-letter');
  const [showSuppliers, setShowSuppliers] = useState(false);
  const [supplierNameDraft, setSupplierNameDraft] = useState('');
  const [supplierDealerDraft, setSupplierDealerDraft] = useState('');
  const [supplierAddressDraft, setSupplierAddressDraft] = useState('');
  const [supplierTinDraft, setSupplierTinDraft] = useState('');
  const [paperSize, setPaperSize] = useState<PaperSizeKey>('a4');
  const [orientation, setOrientation] = useState<PaperOrientation>('portrait');

  const [isSupabaseConnected, setIsSupabaseConnected] = useState<boolean>(false);
  const [isConnectingSupabase, setIsConnectingSupabase] = useState<boolean>(true);

  const [isDatabaseDialogOpen, setIsDatabaseDialogOpen] =
    useState<boolean>(false);
  const [databaseSearch, setDatabaseSearch] = useState('');
  const [viewingRecord, setViewingRecord] =
    useState<GovernanceDbRecord | null>(null);
  const [isSavingRecordEdit, setIsSavingRecordEdit] = useState(false);
  const [editingRecord, setEditingRecord] =
    useState<GovernanceDbRecord | null>(null);
  const [deletingRecord, setDeletingRecord] =
    useState<GovernanceDbRecord | null>(null);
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
  const { panHandlers, isDragging: isDraggingPreview } = useDragToPan();
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewPageIndex, setPreviewPageIndex] = useState<number>(0);
  const [previewZoom, setPreviewZoom] = useState<number>(100);
  const previewPanViewportRef = useRef<HTMLDivElement | null>(null);
  useWheelScrollOutsidePreview(previewZoom > 100, previewPanViewportRef);
  useEffect(() => {
    const viewport = previewPanViewportRef.current;
    if (!viewport) return;
    const frame = requestAnimationFrame(() => {
      viewport.scrollLeft = previewZoom > 100
        ? Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2)
        : 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [previewZoom, previewPages.length]);
  const zoomIn = () => setPreviewZoom((prev) => Math.min(prev + 10, 200));
  const zoomOut = () => setPreviewZoom((prev) => Math.max(prev - 10, 50));
  const resetZoom = () => setPreviewZoom(100);

  const activePageIndex =
    previewPages.length > 0
      ? Math.min(Math.max(0, previewPageIndex), previewPages.length - 1)
      : 0;
  const currentPreviewPage = previewPages[activePageIndex] ?? null;
  const liveNoteInputRef = useRef<HTMLInputElement | null>(null);

  const [recordUuid, setRecordUuid] = useState<string>(() =>
    crypto.randomUUID()
  );
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState<string | null>(null);
  const [docRefNo, setDocRefNo] = useState<string>(() =>
    generateUniqueDocNumber([])
  );
  const [usedDocNumbers, setUsedDocNumbers] = useState<string[]>([]);
  const [usedSessionNumbers, setUsedSessionNumbers] = useState<string[]>([]);
  const [dbRecords, setDbRecords] = useState<GovernanceDbRecord[]>([]);
  const [hasLoadedDashboardRecords, setHasLoadedDashboardRecords] = useState(false);

  const [confirmSaveOpen, setConfirmSaveOpen] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState<boolean>(false);

  // Tab 1: Request Letter state
  const [letterDate, setLetterDate] = useState('2026-11-25');
  const [recipientName, setRecipientName] = useState('HON. PUNONG BARANGAY');
  const [recipientOffice, setRecipientOffice] = useState(
    'Office of the Punong Barangay, Barangay Kauswagan, Cagayan de Oro City'
  );
  const [letterSubject, setLetterSubject] = useState(
    'Request for Endorsement / Release of SK Program Support'
  );
  const [letterBody, setLetterBody] = useState(
    'Greetings!\n\nIn line with the approved Sangguniang Kabataan Annual Barangay Youth Investment Program (ABYIP) of Barangay Kauswagan, Cagayan de Oro City, we respectfully request your good office for endorsement and assistance regarding our upcoming youth program.\n\nAttached herewith are the pertinent documents for your perusal and favorable action.'
  );
  const [letterSignatories, setLetterSignatories] = useState<LetterSignatory[]>([
    {
      id: crypto.randomUUID(),
      name: committee.approvedBy || FIXED_SK_CHAIRPERSON,
      role: 'SK Chairperson',
    },
  ]);

  // Tab 2: Minutes of Meeting + Automated Session No. + Itemized Agenda + Timed Recording
  const [sessionNo, setSessionNo] = useState(() =>
    generateUniqueSessionNumber([])
  );
  const [sessionType, setSessionType] = useState<
    'Regular Session' | 'Special Session'
  >('Regular Session');
  const [sessionDate, setSessionDate] = useState('2026-11-25');
  const [sessionTime, setSessionTime] = useState('2:00 PM');
  const [venue, setVenue] = useState(
    'SK Session Hall, Barangay Kauswagan, Cagayan de Oro City'
  );
  const [presidingOfficer, setPresidingOfficer] = useState(
    FIXED_SK_CHAIRPERSON
  );
  const [presentMembers, setPresentMembers] = useState(
    `HON. RANCE EMIL D. ACHACOSO (SK Chairperson), HON. EFREN F. CORPUZ (SK Kagawad), HON. SHANNEN KATE M. RAMOS (SK Kagawad), HON. RUCHELLE KYLE B. BAAL (SK Kagawad), HON. DHAR KENZOE B. OBSIOMA (SK Kagawad), HON. ABIJAH MIGUEL C. PACANA (SK Kagawad), HON. JAN MACKENXIE B. NAVARRO (SK Treasurer), ${skSecretary ? `${skSecretary} (SK Secretary)` : 'SK Secretary'}`
  );
  const [absentMembers, setAbsentMembers] = useState('None');
  const [customPresentInput, setCustomPresentInput] = useState('');
  const [customAbsentInput, setCustomAbsentInput] = useState('');
  const [agendaItems, setAgendaItems] = useState<string[]>([
    ...DEFAULT_AGENDA_ITEMS,
  ]);
  const [newAgendaItemInput, setNewAgendaItemInput] = useState('');
  // Each stamped entry is stored and edited independently by timestamp.
  const [timedNotes, setTimedNotes] = useState<TimedNoteEntry[]>([]);
  const [editingTimedNoteId, setEditingTimedNoteId] = useState<string | null>(null);
  const [isRecordingNotes, setIsRecordingNotes] = useState<boolean>(false);
  const [recordingDurationSec, setRecordingDurationSec] = useState<number>(0);
  const [liveNoteDraft, setLiveNoteDraft] = useState<string>('');

  // Tab 3: Resolutions (Proposal & Final) modeled on uploaded SK Resolution template
  const [resolutionStage, setResolutionStage] =
    useState<ResolutionStage>('proposal');
  const [resolutionNo, setResolutionNo] = useState('RESOLUTION NO. 01, s. 2026');
  const [resolutionTitle, setResolutionTitle] = useState(
    'A RESOLUTION ADOPTING AND APPROVING PRIORITY YOUTH DEVELOPMENT INITIATIVES OF THE SANGGUNIANG KABATAAN OF BARANGAY KAUSWAGAN, CAGAYAN DE ORO CITY'
  );
  const [sessionExcerptText, setSessionExcerptText] = useState(
    'Excerpt from the minutes of the meeting of the Regular Session of the Sangguniang Kabataan of Barangay Kauswagan, Cagayan de Oro City, which held at the SK Session Hall, November 25, 2026, at 2:00 o’clock in the afternoon.'
  );
  const [resolutionPresentEntries, setResolutionPresentEntries] = useState<
    ResolutionPresentEntry[]
  >([...DEFAULT_RESOLUTION_PRESENT]);
  const [customResDesignation, setCustomResDesignation] = useState('Member');
  const [resolutionAbsentText, setResolutionAbsentText] = useState('None');
  const [introducers, setIntroducers] = useState<IntroducerEntry[]>([
    {
      name: 'HON. EFREN F. CORPUZ',
      role: 'SK Kagawad',
    },
    {
      name: 'HON. SHANNEN KATE M. RAMOS',
      role: 'SK Kagawad',
    },
  ]);
  const [whereasClauses, setWhereasClauses] = useState<string[]>([
    'WHEREAS, Section 8(c) of Republic Act No. 10742 (Sangguniang Kabataan Reform Act of 2015), as amended by Republic Act No. 11768, provides that the Sangguniang Kabataan shall promulgate resolutions necessary to carry out the objectives of the youth in the barangay in accordance with the Comprehensive Barangay Youth Development Plan (CBYDP) and Annual Barangay Youth Investment Program (ABYIP);',
    'WHEREAS, the Sangguniang Kabataan of Barangay Kauswagan, Cagayan de Oro City prioritizes youth development, governance participation, and community programs aligned with the approved youth development plans;',
  ]);
  const [nowThereforeClause, setNowThereforeClause] = useState(
    'NOW, THEREFORE, on motion duly seconded, BE IT RESOLVED by the Sangguniang Kabataan of Barangay Kauswagan, Cagayan de Oro City, in session assembled, to adopt and approve this resolution subject to existing laws, accounting, and auditing rules.'
  );
  const [resolutionSignatoryName, setResolutionSignatoryName] = useState(
    FIXED_SK_CHAIRPERSON
  );
  const [resolutionSignatoryRole, setResolutionSignatoryRole] =
    useState('SK Chairperson');

  // Live timer while recording meeting notes
  useEffect(() => {
    if (!isRecordingNotes) return;
    const timer = window.setInterval(() => {
      setRecordingDurationSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecordingNotes]);

  const handleStartTimedRecording = () => {
    setIsRecordingNotes(true);
    setTimeout(() => {
      liveNoteInputRef.current?.focus();
    }, 50);
  };

  const appendTimedNoteEntry = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const elapsedLabel = formatDuration(recordingDurationSec);
    setEditingTimedNoteId(null);
    setTimedNotes((prev) => [
      ...prev,
      {
        id: `tn-${crypto.randomUUID()}`,
        elapsedLabel,
        recordedAt: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        text: trimmed,
      },
    ]);
    setLiveNoteDraft('');
  };

  const handleStopTimedRecording = () => {
    setIsRecordingNotes(false);
    appendTimedNoteEntry(liveNoteDraft);
  };

  const handleAddTimedNoteEntry = () => {
    appendTimedNoteEntry(liveNoteDraft);
  };

  const handleUpdateTimedNoteEntry = (id: string, text: string) => {
    setTimedNotes((prev) =>
      prev.map((entry) => (entry.id === id ? { ...entry, text } : entry))
    );
  };

  const handleDeleteTimedNoteEntry = (id: string) => {
    if (editingTimedNoteId === id) setEditingTimedNoteId(null);
    setTimedNotes((prev) => prev.filter((entry) => entry.id !== id));
  };

  const handleResetTimer = () => {
    setIsRecordingNotes(false);
    setRecordingDurationSec(0);
    setLiveNoteDraft('');
  };

  const handleAddAgendaItem = () => {
    const trimmed = newAgendaItemInput.trim();
    if (!trimmed) return;
    setAgendaItems((prev) => [...prev, trimmed]);
    setNewAgendaItemInput('');
  };

  const handleAddResolutionPresentEntry = (entry: ResolutionPresentEntry) => {
    const cleanName = entry.name.trim();
    if (!cleanName) return;
    setResolutionPresentEntries((prev) => {
      const exists = prev.some(
        (item) => item.name.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (exists) return prev;
      return [
        ...prev,
        {
          roleLabel: entry.roleLabel.trim() || 'SK Kagawad',
          name: cleanName,
          designation: entry.designation.trim() || 'Member',
        },
      ];
    });
  };

  // Resolve logged-in user ID for isolated draft persistence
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
    () => `${GOVERNANCE_AUTOSAVE_PREFIX}_${currentUserId}`,
    [currentUserId]
  );

  const buildCurrentPayload = useCallback(
    (): GovernancePayload => ({
      activeTab,
      paperSize,
      orientation,
      docRefNo,
      letterDate,
      recipientName,
      recipientOffice,
      letterSubject,
      letterBody,
      signatoryName: letterSignatories[0]?.name || FIXED_SK_CHAIRPERSON,
      signatoryRole: letterSignatories[0]?.role || 'SK Chairperson',
      signatories: letterSignatories,
      sessionNo,
      sessionType,
      sessionDate,
      sessionTime,
      venue,
      presidingOfficer,
      skSecretary,
      presentMembers,
      absentMembers,
      agendaItems,
      proceedingsNotes: serializeTimedNoteEntries(timedNotes),
      timedNotes,
      recordingDurationSec,
      resolutionStage,
      resolutionNo,
      resolutionTitle,
      sessionExcerptText,
      resolutionPresentEntries,
      resolutionAbsentText,
      introducers,
      whereasClauses,
      nowThereforeClause,
      resolutionSignatoryName,
      resolutionSignatoryRole,
    }),
    [
      activeTab,
      paperSize,
      orientation,
      docRefNo,
      letterDate,
      recipientName,
      recipientOffice,
      letterSubject,
      letterBody,
      letterSignatories,
      sessionNo,
      sessionType,
      sessionDate,
      sessionTime,
      venue,
      presidingOfficer,
      skSecretary,
      presentMembers,
      absentMembers,
      agendaItems,
      timedNotes,
      recordingDurationSec,
      resolutionStage,
      resolutionNo,
      resolutionTitle,
      sessionExcerptText,
      resolutionPresentEntries,
      resolutionAbsentText,
      introducers,
      whereasClauses,
      nowThereforeClause,
      resolutionSignatoryName,
      resolutionSignatoryRole,
    ]
  );

  const applyPayloadToEditor = useCallback(
    (
      p: Partial<GovernancePayload>,
      overrideUuid?: string,
      overrideUpdatedAt?: string | null
    ) => {
      if (overrideUuid) setRecordUuid(overrideUuid);
      if (overrideUpdatedAt !== undefined) setLoadedUpdatedAt(overrideUpdatedAt);
      if (p.activeTab) setActiveTab(p.activeTab);
      if (p.paperSize) setPaperSize(p.paperSize);
      if (p.orientation) setOrientation(p.orientation);
      if (p.docRefNo) setDocRefNo(p.docRefNo);
      if (p.letterDate !== undefined) setLetterDate(p.letterDate);
      if (p.recipientName !== undefined) setRecipientName(p.recipientName);
      if (p.recipientOffice !== undefined) setRecipientOffice(p.recipientOffice);
      if (p.letterSubject !== undefined) setLetterSubject(p.letterSubject);
      if (p.letterBody !== undefined) setLetterBody(p.letterBody);
      if (Array.isArray(p.signatories) && p.signatories.length > 0) {
        setLetterSignatories(
          p.signatories.map((entry, index) => ({
            id: String(entry.id || `legacy-signatory-${index}`),
            name: String(entry.name || ''),
            role: String(entry.role || ''),
          }))
        );
      } else if (p.signatoryName !== undefined || p.signatoryRole !== undefined) {
        setLetterSignatories([{
          id: crypto.randomUUID(),
          name: String(p.signatoryName || FIXED_SK_CHAIRPERSON),
          role: String(p.signatoryRole || 'SK Chairperson'),
        }]);
      }
      setEditingTimedNoteId(null);
      if (p.sessionNo !== undefined) setSessionNo(p.sessionNo);
      if (p.sessionType) setSessionType(p.sessionType);
      if (p.sessionDate !== undefined) setSessionDate(p.sessionDate);
      if (p.sessionTime !== undefined) setSessionTime(p.sessionTime);
      if (p.venue !== undefined) setVenue(p.venue);
      if (p.presidingOfficer !== undefined)
        setPresidingOfficer(p.presidingOfficer);
      if (p.presentMembers !== undefined) setPresentMembers(p.presentMembers);
      if (p.absentMembers !== undefined) setAbsentMembers(p.absentMembers);
      if (Array.isArray(p.agendaItems)) setAgendaItems(p.agendaItems);
      setTimedNotes(
        normalizeTimedNoteEntries(p.timedNotes, p.proceedingsNotes)
      );
      if (typeof p.recordingDurationSec === 'number')
        setRecordingDurationSec(p.recordingDurationSec);
      if (p.resolutionStage) setResolutionStage(p.resolutionStage);
      if (p.resolutionNo !== undefined) setResolutionNo(p.resolutionNo);
      if (p.resolutionTitle !== undefined)
        setResolutionTitle(p.resolutionTitle);
      if (p.sessionExcerptText !== undefined)
        setSessionExcerptText(p.sessionExcerptText);
      if (Array.isArray(p.resolutionPresentEntries))
        setResolutionPresentEntries(p.resolutionPresentEntries);
      if (p.resolutionAbsentText !== undefined)
        setResolutionAbsentText(p.resolutionAbsentText);
      if (Array.isArray(p.introducers) && p.introducers.length > 0)
        setIntroducers(p.introducers);
      if (Array.isArray(p.whereasClauses) && p.whereasClauses.length > 0)
        setWhereasClauses(p.whereasClauses);
      if (p.nowThereforeClause !== undefined)
        setNowThereforeClause(p.nowThereforeClause);
      if (p.resolutionSignatoryName !== undefined)
        setResolutionSignatoryName(p.resolutionSignatoryName);
      if (p.resolutionSignatoryRole !== undefined)
        setResolutionSignatoryRole(p.resolutionSignatoryRole);
    },
    []
  );

  // Restore user-scoped draft on login / user switch
  useEffect(() => {
    if (!isUserResolved) return;
    if (restoredForUserRef.current === currentUserId) return;
    restoredForUserRef.current = currentUserId;

    try {
      const raw = window.localStorage.getItem(getUserAutosaveKey());
      if (!raw) {
        setRecordUuid(crypto.randomUUID());
        setLoadedUpdatedAt(null);
        setEditingTimedNoteId(null);
        setTimedNotes([]);
        setRecordingDurationSec(0);
        setSessionNo(generateUniqueSessionNumber(usedSessionNumbers));
        return;
      }
      const parsed = JSON.parse(raw) as {
        id?: string;
        loadedUpdatedAt?: string | null;
        payload?: Partial<GovernancePayload>;
      };
      if (parsed?.payload) {
        applyPayloadToEditor(
          parsed.payload,
          parsed.id,
          parsed.loadedUpdatedAt ?? null
        );
      }
    } catch {
      // Ignore storage read errors
    }
  }, [
    applyPayloadToEditor,
    currentUserId,
    getUserAutosaveKey,
    isUserResolved,
    usedSessionNumbers,
  ]);

  // Persist user-scoped draft
  useEffect(() => {
    if (dashboardPreviewRecordId || !isUserResolved || restoredForUserRef.current !== currentUserId) return;
    try {
      window.localStorage.setItem(
        getUserAutosaveKey(),
        JSON.stringify({
          id: recordUuid,
          loadedUpdatedAt,
          savedAt: new Date().toISOString(),
          payload: buildCurrentPayload(),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    buildCurrentPayload,
    currentUserId,
    getUserAutosaveKey,
    isUserResolved,
    loadedUpdatedAt,
    recordUuid,
    dashboardPreviewRecordId,
  ]);

  const currentTabMeta = TABS.find((t) => t.key === activeTab) ?? TABS[0];
  const activeSavedRecord = dbRecords.find((record) => record.id === recordUuid && record.tableName === currentTabMeta.tableName);

  const getCurrentRecordTitle = (): string => {
    if (activeTab === 'request-letter')
      return letterSubject.trim() || `Request Letter ${docRefNo}`;
    if (activeTab === 'minutes')
      return sessionNo.trim() || `Minutes ${docRefNo}`;
    const stageLabel = resolutionStage === 'proposal' ? '[Proposal]' : '[Final]';
    return `${stageLabel} ${
      resolutionTitle.trim() || resolutionNo.trim() || docRefNo
    }`;
  };

  const getCurrentRecordDate = (): string => {
    if (activeTab === 'request-letter') return letterDate;
    if (activeTab === 'minutes') return sessionDate;
    return '';
  };

  const hydrateNumbersFromDbRows = useCallback((rows: GovernanceDbRecord[]) => {
    const nos = rows
      .map((r) => r.finalId || r.payload?.docRefNo)
      .filter((v): v is string => Boolean(v));
    const sessNos = rows
      .filter((r) => r.docType === 'minutes')
      .map((r) => r.payload?.sessionNo)
      .filter((v): v is string => Boolean(v));

    setUsedDocNumbers((prev) => Array.from(new Set([...prev, ...nos])));
    setUsedSessionNumbers((prev) => Array.from(new Set([...prev, ...sessNos])));

    setDocRefNo((curr) =>
      nos.includes(curr) ? generateUniqueDocNumber(nos) : curr
    );
    setSessionNo((curr) =>
      sessNos.map((s) => s.toUpperCase()).includes(curr.toUpperCase())
        ? generateUniqueSessionNumber(sessNos)
        : curr
    );
  }, []);

  const loadGovernanceRecordsFromSupabase = useCallback(async () => {
    setIsConnectingSupabase(false);
    setIsSupabaseConnected(true);

    const collected: GovernanceDbRecord[] = [];

    const tabResults = (await Promise.all(
      TABS
        .filter((tab) => !dashboardPreviewTableName || tab.tableName === dashboardPreviewTableName)
        .map(async (tab) => {
          const recordQuery = supabase.from(tab.tableName as never).select('*').order('created_at', { ascending: false });
          const result = dashboardPreviewRecordId
            ? await recordQuery.eq('id', dashboardPreviewRecordId).limit(1)
            : await recordQuery.limit(200);

          if (result.error) {
            const errorCode = String((result.error as { code?: string }).code ?? '');
            const errorMessage = String(result.error.message ?? '');
            const relationMissing =
              errorCode === 'PGRST205' ||
              errorCode === '42P01' ||
              /could not find the table|relation .* does not exist/i.test(errorMessage);
            if (tab.key !== 'minutes' && relationMissing) return null;
            throw new Error(result.error.message);
          }
          return { tab, rows: (result.data ?? []) as Record<string, unknown>[] };
        })
    )).filter((result): result is { tab: (typeof TABS)[number]; rows: Record<string, unknown>[] } => Boolean(result));

    for (const { tab, rows } of tabResults) {
      for (const row of rows) {
        const id = String(row.id ?? crypto.randomUUID());
        const savedPayload =
          typeof row.payload === 'object' && row.payload !== null
            ? (row.payload as Partial<GovernancePayload>)
            : {};

        const minutesLogs = tab.key === 'minutes'
          ? parseMinutesDiscussionLogs(row.discussion_logs)
          : null;
        const finalId = String(
          (tab.key === 'minutes' ? row.minutes_number : row.doc_ref_no) ??
            savedPayload.docRefNo ?? generateUniqueDocNumber([])
        );

        const recTitle = String(
          (tab.key === 'minutes' ? row.minutes_number : row.title) ??
            savedPayload.letterSubject ??
            savedPayload.sessionNo ??
            savedPayload.resolutionTitle ??
            `Untitled ${tab.label}`
        );

        const recDate = tab.key === 'minutes'
          ? databaseDateToInput(row.session_date, '')
          : String(
              row.doc_date ?? savedPayload.letterDate ??
              savedPayload.sessionDate ?? ''
            );

        const parsedAgendaItems = tab.key === 'minutes'
          ? minutesLogs?.agendaItems ?? [...DEFAULT_AGENDA_ITEMS]
          : Array.isArray(row.agenda_items)
            ? (row.agenda_items as string[])
            : Array.isArray(savedPayload.agendaItems)
              ? savedPayload.agendaItems
              : typeof row.agenda === 'string' && row.agenda.trim()
                ? row.agenda.split('\n')
                    .map((line) => line.replace(/^\d+[\.)]\s*/, '').trim())
                    .filter(Boolean)
                : [...DEFAULT_AGENDA_ITEMS];

        const parsedPresentEntries = Array.isArray(
          row.resolution_present_entries
        )
          ? (row.resolution_present_entries as ResolutionPresentEntry[])
          : Array.isArray(savedPayload.resolutionPresentEntries)
            ? savedPayload.resolutionPresentEntries
            : [...DEFAULT_RESOLUTION_PRESENT];

        const parsedIntroducers = Array.isArray(row.introducers)
          ? (row.introducers as IntroducerEntry[])
          : Array.isArray(savedPayload.introducers) &&
              savedPayload.introducers.length > 0
            ? savedPayload.introducers
            : [
                {
                  name: String(row.introduced_by ?? ''),
                  role: 'SK Kagawad',
                },
              ];

        const payload: GovernancePayload = {
          activeTab: tab.key,
          paperSize:
            (tab.key === 'minutes' ? minutesLogs?.paperSize : row.paper_size as PaperSizeKey) ||
            savedPayload.paperSize || 'a4',
          orientation:
            (tab.key === 'minutes' ? minutesLogs?.orientation : row.orientation as PaperOrientation) ||
            savedPayload.orientation || 'portrait',
          docRefNo: finalId,
          letterDate: String(
            row.doc_date ?? savedPayload.letterDate ?? '2026-11-25'
          ),
          recipientName: String(
            row.recipient_name ??
              savedPayload.recipientName ??
              'HON. PUNONG BARANGAY'
          ),
          recipientOffice: String(
            row.recipient_office ?? savedPayload.recipientOffice ?? ''
          ),
          letterSubject: String(row.title ?? savedPayload.letterSubject ?? ''),
          letterBody: String(row.body ?? savedPayload.letterBody ?? ''),
          signatoryName: String(
            row.signatory_name ?? savedPayload.signatoryName ?? FIXED_SK_CHAIRPERSON
          ),
          signatoryRole: String(
            row.signatory_role ?? savedPayload.signatoryRole ?? 'SK Chairperson'
          ),
          signatories: Array.isArray(savedPayload.signatories) && savedPayload.signatories.length > 0
            ? savedPayload.signatories
            : [{
                id: `legacy-${String(row.id ?? 'signatory')}`,
                name: String(row.signatory_name ?? savedPayload.signatoryName ?? FIXED_SK_CHAIRPERSON),
                role: String(row.signatory_role ?? savedPayload.signatoryRole ?? 'SK Chairperson'),
              }],
          sessionNo: String(
            (tab.key === 'minutes' ? row.minutes_number : row.session_no) ??
              savedPayload.sessionNo ?? generateUniqueSessionNumber([])
          ),
          sessionType:
            row.session_type === 'Special Session' ||
            savedPayload.sessionType === 'Special Session'
              ? 'Special Session'
              : 'Regular Session',
          sessionDate: tab.key === 'minutes'
            ? databaseDateToInput(row.session_date, savedPayload.sessionDate || '2026-11-25')
            : String(row.doc_date ?? savedPayload.sessionDate ?? '2026-11-25'),
          sessionTime: tab.key === 'minutes'
            ? databaseTimeToInput(row.time_started, savedPayload.sessionTime || '2:00 PM')
            : String(row.session_time ?? savedPayload.sessionTime ?? '2:00 PM'),
          venue: String(row.venue ?? savedPayload.venue ?? ''),
          presidingOfficer: String(
            row.presiding_officer ??
              savedPayload.presidingOfficer ??
              FIXED_SK_CHAIRPERSON
          ),
          skSecretary: String(row.prepared_by_name ?? skSecretary),
          presentMembers: tab.key === 'minutes'
            ? jsonMembersToInput(row.present_members, '')
            : String(row.present_members ?? savedPayload.presentMembers ?? ''),
          absentMembers: tab.key === 'minutes'
            ? (jsonMembersToInput(row.absent_members, '') || 'None')
            : String(row.absent_members ?? savedPayload.absentMembers ?? 'None'),
          agendaItems: parsedAgendaItems,
          proceedingsNotes: tab.key === 'minutes'
            ? serializeTimedNoteEntries(minutesLogs?.timedNotes ?? [])
            : String(row.proceedings_notes ?? savedPayload.proceedingsNotes ?? ''),
          timedNotes: tab.key === 'minutes'
            ? (minutesLogs?.timedNotes ?? [])
            : normalizeTimedNoteEntries(
                row.timed_notes ?? savedPayload.timedNotes,
                row.proceedings_notes ?? savedPayload.proceedingsNotes ?? ''
              ),
          recordingDurationSec: tab.key === 'minutes'
            ? (minutesLogs?.recordingDurationSec ?? 0)
            : (typeof row.recording_duration_sec === 'number'
                ? row.recording_duration_sec
                : savedPayload.recordingDurationSec ?? 0),
          resolutionStage:
            row.resolution_stage === 'final' ||
            savedPayload.resolutionStage === 'final'
              ? 'final'
              : 'proposal',
          resolutionNo: String(
            row.resolution_no ??
              savedPayload.resolutionNo ??
              'RESOLUTION NO. 01, s. 2026'
          ),
          resolutionTitle: String(
            row.title ?? savedPayload.resolutionTitle ?? ''
          ),
          sessionExcerptText: String(
            row.session_excerpt_text ?? savedPayload.sessionExcerptText ?? ''
          ),
          resolutionPresentEntries: parsedPresentEntries,
          resolutionAbsentText: String(
            row.resolution_absent_text ??
              savedPayload.resolutionAbsentText ??
              'None'
          ),
          introducers: parsedIntroducers,
          whereasClauses: Array.isArray(row.whereas_clauses)
            ? (row.whereas_clauses as string[])
            : savedPayload.whereasClauses ?? [],
          nowThereforeClause: String(
            row.now_therefore_clause ?? savedPayload.nowThereforeClause ?? ''
          ),
          resolutionSignatoryName: String(
            row.resolution_signatory_name ??
              savedPayload.resolutionSignatoryName ??
              FIXED_SK_CHAIRPERSON
          ),
          resolutionSignatoryRole: String(
            row.resolution_signatory_role ??
              savedPayload.resolutionSignatoryRole ??
              'SK Chairperson'
          ),
        };

        collected.push({
          id,
          finalId,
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
    setHasLoadedDashboardRecords(true);
    hydrateNumbersFromDbRows(collected);
    return collected;
  }, [hydrateNumbersFromDbRows, skSecretary, dashboardPreviewRecordId, dashboardPreviewTableName]);

  // Initial connection + Realtime multi-user sync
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
      await loadGovernanceRecordsFromSupabase();
    };

    if (dashboardPreviewRecordId) {
      void loadGovernanceRecordsFromSupabase().catch((error) => {
        if (active) {
          setHasLoadedDashboardRecords(true);
          console.error('Could not load the requested Governance preview:', error);
        }
      });
      return () => {
        active = false;
      };
    }

    void initConnectionAndLoad();

    // Supabase returns an existing channel for duplicate topics. React Strict
    // Mode can rerun this effect before asynchronous cleanup removes the prior
    // channel, so give each effect instance a fresh topic before registering.
    const channel = supabase
      .channel(`governance-realtime-sync-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'minutes_of_meeting' },
        () => {
          if (active) void loadGovernanceRecordsFromSupabase();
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
  }, [loadGovernanceRecordsFromSupabase]);

  const requestSaveConfirmation = async () => {
    if (activeTab === 'minutes' && !skSecretary) {
      showStatus(
        'warning',
        'SK Secretary Not Configured',
        'Please assign an SK Secretary in Profiles before saving the Minutes of Meeting.'
      );
      return;
    }
    if (isRecordingNotes) {
      handleStopTimedRecording();
    }
    await ensureSupabaseConnected(setIsConnectingSupabase);
    setIsSupabaseConnected(true);
    if (!confirmSaveOpen && !isSaving) {
      setConfirmSaveOpen(true);
    }
  };

  // Enter saves ONLY when not actively recording timed notes
  useEnterToSave({
    enabled:
      !dashboardPreviewRecordId &&
      isSupabaseConnected &&
      !isConnectingSupabase &&
      !isRecordingNotes &&
      !confirmSaveOpen &&
      !isDatabaseDialogOpen &&
      !viewingRecord &&
      !editingRecord &&
      !deletingRecord &&
      !statusDialog.open,
    onTriggerSave: () => {
      void requestSaveConfirmation();
    },
  });

  const buildSupabaseRowForTab = (
    resolvedRefNo: string,
    resolvedSessionNo: string
  ): Record<string, unknown> => {
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(getCurrentRecordDate())
      ? getCurrentRecordDate()
      : null;
    const payloadSnapshot = buildCurrentPayload();

    if (activeTab === 'request-letter') {
      return {
        id: recordUuid,
        doc_ref_no: resolvedRefNo,
        title: letterSubject.trim() || 'Request Letter',
        doc_date: validDate,
        recipient_name: recipientName,
        recipient_office: recipientOffice,
        body: letterBody,
        signatory_name: letterSignatories[0]?.name || FIXED_SK_CHAIRPERSON,
        signatory_role: letterSignatories[0]?.role || 'SK Chairperson',
        paper_size: paperSize,
        orientation,
        payload: payloadSnapshot,
      };
    }

    if (activeTab === 'minutes') {
      const locationParts = headerCitation.subLabel.split(',').map((part) => part.trim());
      const barangay = locationParts[0] || 'Kauswagan';
      const cityCore = headerCitation.city.trim()
        .replace(/^City of\s+/i, '')
        .replace(/\s+City$/i, '');
      const city = `${cityCore} City`;
      return {
        id: recordUuid,
        minutes_number: resolvedSessionNo,
        barangay,
        city,
        province: headerCitation.province.trim() || 'Misamis Oriental',
        region: 'Region X',
        republic: headerCitation.republic.trim() || 'Republic of the Philippines',
        session_type: sessionType,
        session_date: toManilaTimestamp(validDate || ''),
        time_started: toManilaTimestamp(validDate || '', sessionTime),
        venue,
        presiding_officer: presidingOfficer,
        present_members: splitAttendeeList(presentMembers),
        absent_members: splitAttendeeList(absentMembers),
        guests_attendees: [],
        discussion_logs: buildMinutesDiscussionLogs({
          agendaItems,
          timedNotes,
          recordingDurationSec,
          skSecretary,
          paperSize,
          orientation,
        }),
        status: 'draft',
        prepared_by_name: skSecretary,
        certified_by_name: presidingOfficer,
        created_by: currentUserId === 'anonymous' ? null : currentUserId,
      };
    }

    return {
      id: recordUuid,
      doc_ref_no: resolvedRefNo,
      title: resolutionTitle.trim() || resolutionNo.trim() || 'SK Resolution',
      doc_date: validDate,
      resolution_stage: resolutionStage,
      resolution_no: resolutionNo,
      session_excerpt_text: sessionExcerptText,
      resolution_present_entries: resolutionPresentEntries,
      resolution_absent_text: resolutionAbsentText,
      introducers,
      whereas_clauses: whereasClauses,
      now_therefore_clause: nowThereforeClause,
      resolution_signatory_name: resolutionSignatoryName,
      resolution_signatory_role: resolutionSignatoryRole,
      paper_size: paperSize,
      orientation,
      payload: payloadSnapshot,
    };
  };

  const handleSaveToSupabase = async (): Promise<GovernanceDbRecord[]> => {
    await ensureSupabaseConnected(setIsConnectingSupabase);
    setIsSupabaseConnected(true);

    const isMinutesRecord = currentTabMeta.key === 'minutes';
    const { data: existingRows, error: fetchError } = await supabase
      .from(currentTabMeta.tableName as never)
      .select(isMinutesRecord
        ? 'id, minutes_number, updated_at'
        : 'id, doc_ref_no, session_no, updated_at');

    if (fetchError) {
      throw new Error(fetchError.message);
    }

    const existingList = (existingRows ?? []) as {
      id: string;
      doc_ref_no?: string;
      session_no?: string;
      minutes_number?: string;
      updated_at?: string;
    }[];

    const existingSameRecord = existingList.find((r) => r.id === recordUuid);

    if (
      existingSameRecord &&
      loadedUpdatedAt &&
      existingSameRecord.updated_at &&
      existingSameRecord.updated_at !== loadedUpdatedAt
    ) {
      throw new Error(
        'Concurrent edit conflict: Another user modified this record while you were editing it. Open Database and reload the latest version before saving.'
      );
    }

    const dbNos = existingList
      .filter((r) => r.id !== recordUuid)
      .map((r) => isMinutesRecord ? r.minutes_number : r.doc_ref_no)
      .filter((v): v is string => Boolean(v));

    let resolvedRefNo = isMinutesRecord
      ? (sessionNo.trim() || generateUniqueSessionNumber(dbNos))
      : (docRefNo.trim() || generateUniqueDocNumber(dbNos));
    if (!existingSameRecord && dbNos.includes(resolvedRefNo)) {
      resolvedRefNo = isMinutesRecord
        ? generateUniqueSessionNumber([...dbNos, ...usedSessionNumbers])
        : generateUniqueDocNumber([...dbNos, ...usedDocNumbers]);
    }
    setDocRefNo(resolvedRefNo);

    const dbSessionNos = existingList
      .filter((r) => r.id !== recordUuid)
      .map((r) => isMinutesRecord ? r.minutes_number : r.session_no)
      .filter((v): v is string => Boolean(v));

    let resolvedSessionNo = isMinutesRecord
      ? resolvedRefNo
      : (sessionNo.trim() || generateUniqueSessionNumber(dbSessionNos));
    if (
      !existingSameRecord &&
      dbSessionNos
        .map((s) => s.toUpperCase())
        .includes(resolvedSessionNo.toUpperCase())
    ) {
      resolvedSessionNo = generateUniqueSessionNumber([
        ...dbSessionNos,
        ...usedSessionNumbers,
      ]);
    }
    setSessionNo(resolvedSessionNo);

    const row = buildSupabaseRowForTab(resolvedRefNo, resolvedSessionNo);
    const { error } = await supabase
      .from(currentTabMeta.tableName as never)
      .upsert(row as never, { onConflict: 'id' });

    if (error) {
      throw new Error(error.message);
    }

    const latest = await loadGovernanceRecordsFromSupabase();
    showStatus(
      'success',
      'Saved to Supabase',
      `Saved "${getCurrentRecordTitle()}" (${resolvedRefNo}) to ${currentTabMeta.tableName}.`
    );
    return latest;
  };

  const handleConfirmSave = () => runSingleFlight(`save:${currentTabMeta.tableName}:${recordUuid}`, async () => {
    setIsSaving(true);
    try {
      const latest = await handleSaveToSupabase();
      const dbNos = latest.map((r) => r.finalId || r.payload?.docRefNo);
      const dbSessNos = latest
        .filter((r) => r.docType === 'minutes')
        .map((r) => r.payload?.sessionNo)
        .filter((v): v is string => Boolean(v));

      const nextNo = generateUniqueDocNumber([
        ...usedDocNumbers,
        ...dbNos,
        docRefNo,
      ]);
      const nextSessionNo = generateUniqueSessionNumber([
        ...usedSessionNumbers,
        ...dbSessNos,
        sessionNo,
      ]);

      setUsedDocNumbers((prev) =>
        Array.from(new Set([...prev, ...dbNos, docRefNo, nextNo]))
      );
      setUsedSessionNumbers((prev) =>
        Array.from(new Set([...prev, ...dbSessNos, sessionNo, nextSessionNo]))
      );
      setRecordUuid(crypto.randomUUID());
      setLoadedUpdatedAt(null);
      setDocRefNo(nextNo);
      setSessionNo(nextSessionNo);
      setConfirmSaveOpen(false);
    } catch (err) {
      setConfirmSaveOpen(false);
      showStatus(
        'error',
        'Save Failed',
        'Could not save the record to Supabase.',
        err instanceof Error ? `${err.message} Your recovery draft is kept on this device. Retrying uses the same record ID.` : 'Your recovery draft is kept on this device. Please try again when connected.'
      );
    } finally {
      setIsSaving(false);
    }
  });

  const handleNewDraft = () => {
    const dbNos = dbRecords.map((r) => r.finalId || r.payload?.docRefNo);
    const dbSessNos = dbRecords
      .filter((r) => r.docType === 'minutes')
      .map((r) => r.payload?.sessionNo)
      .filter((v): v is string => Boolean(v));

    const nextNo = generateUniqueDocNumber([...usedDocNumbers, ...dbNos, docRefNo]);
    const nextSessionNo = generateUniqueSessionNumber([
      ...usedSessionNumbers,
      ...dbSessNos,
      sessionNo,
    ]);

    setUsedDocNumbers((prev) => Array.from(new Set([...prev, docRefNo, nextNo])));
    setUsedSessionNumbers((prev) =>
      Array.from(new Set([...prev, sessionNo, nextSessionNo]))
    );
    setRecordUuid(crypto.randomUUID());
    setLoadedUpdatedAt(null);
    setDocRefNo(nextNo);
    setSessionNo(nextSessionNo);
    setAgendaItems([...DEFAULT_AGENDA_ITEMS]);
    setIsRecordingNotes(false);
    setRecordingDurationSec(0);
    setLiveNoteDraft('');
    setEditingTimedNoteId(null);
    setTimedNotes([]);
  };

  const openEditDialog = (rec: GovernanceDbRecord) => {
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
      const updateRow = Object.fromEntries(
        Object.entries(nextRaw).filter(([key]) => !protectedKeys.has(key.toLowerCase()) && key !== 'signatories')
      );
      if (rec.tableName === 'request_letters') {
        const signatories = Array.isArray(nextRaw.signatories)
          ? nextRaw.signatories
              .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry))
              .map((entry) => ({
                id: String(entry.id || crypto.randomUUID()),
                name: String(entry.name ?? '').trim(),
                role: String(entry.role ?? '').trim(),
              }))
              .filter((entry) => entry.name.length > 0)
          : rec.payload.signatories;
        const firstSignatory = signatories[0] ?? { name: FIXED_SK_CHAIRPERSON, role: 'SK Chairperson' };
        const existingPayload = nextRaw.payload && typeof nextRaw.payload === 'object'
          ? nextRaw.payload as Record<string, unknown>
          : {};
        updateRow.payload = {
          ...existingPayload,
          signatories,
          signatoryName: firstSignatory.name,
          signatoryRole: firstSignatory.role,
        };
        updateRow.signatory_name = firstSignatory.name;
        updateRow.signatory_role = firstSignatory.role;
      }
      updateRow.edited_by = editedBy;
      updateRow.edited_by_id = user.id;
      const { error } = await (supabase as any)
        .from(rec.tableName)
        .update({ ...updateRow, updated_at: new Date().toISOString() })
        .eq('id', rec.id);
      if (error) throw new Error(error.message);
      await loadGovernanceRecordsFromSupabase();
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
      await loadGovernanceRecordsFromSupabase();
      if (viewingRecord?.id === rec.id) setViewingRecord(null);
      setDeletingRecord(null);
      showStatus('success', 'Record Archived', `${rec.docType === 'minutes' ? rec.payload.sessionNo : rec.docType === 'resolutions' ? rec.payload.resolutionNo : ''} was archived and hidden from SK Desk. The original document remains in Supabase.`);
    } catch (err) {
      setDeletingRecord(null);
      showStatus('error', 'Archive Failed', 'Could not archive the record.', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsDeleting(false);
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

          captureHost.style.width = `${pageWidthMm}mm`;
          captureHost.style.maxWidth = `${pageWidthMm}mm`;
          captureHost.style.boxSizing = 'border-box';
          captureHost.style.display = 'block';

          const captureClone = source.cloneNode(true) as HTMLElement;
          captureClone.style.position = 'static';
          captureClone.style.left = 'auto';
          captureClone.style.top = 'auto';
          captureClone.style.right = 'auto';
          captureClone.style.bottom = 'auto';
          captureClone.style.zIndex = 'auto';
          captureClone.style.margin = '0';
          captureClone.style.boxShadow = 'none';
          captureClone.style.transform = 'none';
          captureClone.style.visibility = 'visible';

          // Preview-only placeholders keep empty form fields and table cells
          // visibly structured without changing the saved payload.
          captureClone.querySelectorAll<HTMLElement>(
            'td, [class*="border-b"]'
          ).forEach((element) => {
            if (element.textContent?.trim() || element.children.length > 0) return;
            const placeholder = document.createElement('span');
            placeholder.textContent = '—';
            placeholder.style.color = '#94a3b8';
            placeholder.style.fontStyle = 'italic';
            placeholder.style.fontWeight = 'normal';
            element.appendChild(placeholder);
          });

          // Keep the SK header artwork and logos within the full paper width.
          captureClone.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
            img.style.maxWidth = '100%';
            img.style.height = 'auto';
            img.style.objectFit = 'contain';
            img.style.objectPosition = 'top center';
          });
          captureClone.style.boxSizing = 'border-box';
          captureClone.style.width = `${pageWidthMm}mm`;
          captureClone.style.minWidth = `${pageWidthMm}mm`;
          captureClone.style.maxWidth = `${pageWidthMm}mm`;
          captureClone.style.minHeight = `${pageMinHeightMm}mm`;
          captureClone.style.height = 'auto';
          captureClone.style.overflow = 'visible';

          // Keep the rendered content inside the physical paper width. This is
          // particularly important for wide tables on landscape paper.
          captureClone.querySelectorAll<HTMLElement>('*').forEach((node) => {
            node.style.boxSizing = 'border-box';
          });
          captureClone.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
            table.style.width = '100%';
            table.style.maxWidth = '100%';
            table.style.tableLayout = 'fixed';
          });
          captureClone.querySelectorAll<HTMLElement>('th, td').forEach((cell) => {
            cell.style.overflowWrap = 'anywhere';
            cell.style.wordBreak = 'break-word';
          });
          captureClone.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
            img.style.maxWidth = '100%';
            img.style.height = 'auto';
          });

          captureClone.querySelectorAll<HTMLElement>('p, span, div, li, td, th').forEach((element) => {
            // The SK banner is intentionally wider than the padded content box
            // (full-bleed). Clamping it to max-width:100% shrinks it back to
            // the content width and leaves a white strip at the paper edge.
            if (element.closest('[data-sk-banner]')) return;
            element.style.maxWidth = '100%';
            element.style.overflowWrap = 'anywhere';
            element.style.wordBreak = 'break-word';
          });
          captureHost.appendChild(captureClone);
          document.body.appendChild(captureHost);

          let canvas: HTMLCanvasElement;
          let pageBreakHints: ReturnType<typeof collectDocumentPageBreakHints> | undefined;
          try {
            // Wait until layout, fonts and embedded images are ready before
            // measuring; first-load capture otherwise sometimes gets zero size.
            await (document.fonts?.ready ?? Promise.resolve());
            await Promise.all(Array.from(captureClone.querySelectorAll('img')).map((img) => {
              if (img.complete && img.naturalWidth > 0) {
                return typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve();
              }
              return new Promise<void>((resolve) => {
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
              });
            }));
            await new Promise<void>((resolve) => {
              window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
            });

            const captureRect = captureClone.getBoundingClientRect();
            const captureWidth = Math.ceil(captureRect.width || captureClone.offsetWidth);
            const captureHeight = Math.ceil(Math.max(captureClone.scrollHeight, captureRect.height));
            if (!captureWidth || !captureHeight) {
              throw new Error('The document page has no measurable size yet.');
            }

            canvas = await html2canvas(captureClone, {
              scale: Math.min(3, Math.max(2, window.devicePixelRatio || 2)),
              useCORS: true,
              backgroundColor: "#ffffff",
              logging: false,
              onclone: inlineStylesIntoClone,
            });
            pageBreakHints = collectDocumentPageBreakHints(captureClone, canvas, pageWidthMm, pageMinHeightMm, 12);
          } finally {
            captureHost.remove();
          }

          if (disposed || thisRender !== renderId || canvas.width === 0) return;
          setPreviewError(null);

          const pageCanvases = paginateCanvasWithMargins(
            canvas,
            pageWidthMm,
            pageMinHeightMm,
            12,
            pageBreakHints
          );
          const pages = pageCanvases.map((pageCanvas) =>
            pageCanvas.toDataURL('image/png')
          );

          if (!disposed && thisRender === renderId) {
            setPreviewPages(pages);
            setPreviewPageIndex(0);
          }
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
    renderPreview();
    window.addEventListener('skdesk:refresh-document-preview', renderPreview);

    return () => {
      disposed = true;
      window.removeEventListener('skdesk:refresh-document-preview', renderPreview);
      if (timer) window.clearTimeout(timer);
      observer.disconnect();
      source.removeEventListener('input', renderPreview, true);
      source.removeEventListener('change', renderPreview, true);
    };
  }, [
    pageWidthMm,
    pageMinHeightMm,
    activeTab,
    orientation,
    buildCurrentPayload,
    isConnectingSupabase,
    isSupabaseConnected,
  ]);

  const handleDownloadPdf = async () => {
    if (!activeSavedRecord || isDownloadingPdf) return;
    resetZoom();
    closeStatusDialog();

    if (!previewPages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the document preview pages to finish rendering, then try downloading again.');
      return;
    }

    const code = sanitizeFileSegment(getCurrentRecordTitle() || activeTab);
    const fileName = `${activeTab.toUpperCase()}_${code}.pdf`;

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
    resetZoom();
    closeStatusDialog();

    if (!previewPages.length) {
      showStatus('error', 'Preview Not Ready', 'Wait for the document preview to finish loading, then try printing again.');
      return;
    }

    void printPreviewPages({
      pages: previewPages,
      pageWidthMm,
      pageHeightMm: pageMinHeightMm,
      title: `${activeTab.toUpperCase()}_${getCurrentRecordTitle() || activeSavedRecord.finalId}`,
      afterPrint: () => {
        window.alert('Print dialog closed successfully. The print request was sent to the browser.');
        void incrementDocumentUsage(currentTabMeta.tableName, activeSavedRecord.id, 'print')
          .then(() => setDbRecords((current) => current.map((item) =>
            item.id === activeSavedRecord.id
              ? { ...item, printCount: Number(item.printCount ?? 0) + 1 }
              : item
          )))
          .catch((error) => showStatus(
            'error',
            'Print Count Failed',
            'The print dialog session ended, but its usage counter could not be saved.',
            error instanceof Error ? error.message : 'Apply the document tracking migration and try again.'
          ));
      },
    }).catch((error) => showStatus(
      'error',
      'Print Failed',
      error instanceof Error ? error.message : 'Unable to print this Governance document.'
    ));
  };

  const renderFormInputs = () => {
    if (activeTab === 'request-letter') {
      return (
        <div className="space-y-3">
          <GeneratedNumberField label="Document Reference No." value={docRefNo} />

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_180px]">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Recipient Name / Title
              </label>
              <input
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Letter Date (YYYY-MM-DD)
              </label>
              <input
                type="date"
                inputMode="numeric"
                placeholder="YYYY-MM-DD"
                value={letterDate}
                onChange={(e) => setLetterDate(formatAutoDashDate(e.target.value))}
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Recipient Office / Address
            </label>
            <input
              type="text"
              value={recipientOffice}
              onChange={(e) => setRecipientOffice(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Subject
            </label>
            <input
              type="text"
              value={letterSubject}
              onChange={(e) => setLetterSubject(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Letter Body
            </label>
            <textarea
              rows={6}
              value={letterBody}
              onChange={(e) => setLetterBody(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs leading-relaxed"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-800">Signatories</p>
                <p className="text-[10px] text-slate-500">Add one or more people who will sign this letter.</p>
              </div>
              <button
                type="button"
                onClick={() => setLetterSignatories((previous) => [...previous, { id: crypto.randomUUID(), name: '', role: '' }])}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
              >
                <Plus className="h-3 w-3" /> Add Signatory
              </button>
            </div>
            {letterSignatories.map((signatory, index) => (
              <details key={signatory.id} open={index === 0} className="group rounded-lg border border-slate-200 bg-white">
                <summary className="flex cursor-pointer list-none items-center gap-2 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 marker:hidden [&::-webkit-details-marker]:hidden"><ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform group-open:rotate-90" strokeWidth={1.5} /><span className="flex-1">Signatory {index + 1}</span><span className="truncate text-[10px] font-normal text-slate-500">{signatory.name || 'Add registered official'}</span></summary>
                <div className="grid grid-cols-1 gap-2 border-t border-slate-100 p-3 sm:grid-cols-[1fr_auto]">
                <label className="block text-[11px] font-medium text-slate-600 sm:col-span-2">
                  Signatory and Position
                  <SignatoryNameInput
                    value={signatory.name}
                    onChange={(event) => {
                      const selected = profileOptions.find((profile) => profile.full_name === event.target.value);
                      setLetterSignatories((previous) => previous.map((entry) => entry.id === signatory.id ? { ...entry, name: event.target.value, role: selected?.position || entry.role } : entry));
                    }}
                    placeholder="Type or select a registered official"
                    className="mt-1 w-full"
                  />
                  <span className="mt-1 block text-[10px] font-normal text-slate-500">{signatory.role || 'Position fills automatically when a registered official is selected.'}</span>
                </label>
                <button
                  type="button"
                  disabled={letterSignatories.length <= 1}
                  onClick={() => setLetterSignatories((previous) => previous.length > 1 ? previous.filter((entry) => entry.id !== signatory.id) : previous)}
                  className="self-end rounded border border-rose-200 px-2 py-1.5 text-[10px] font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Remove
                </button>
                </div>
              </details>
            ))}
          </div>
        </div>
      );
    }

    if (activeTab === 'minutes') {
      const presentList = splitAttendeeList(presentMembers);
      const absentList = splitAttendeeList(absentMembers);

      return (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <GeneratedNumberField label="Session No." value={sessionNo} />
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Session Type
              </label>
              <select
                value={sessionType}
                onChange={(e) =>
                  setSessionType(
                    e.target.value as 'Regular Session' | 'Special Session'
                  )
                }
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="Regular Session">Regular Session</option>
                <option value="Special Session">Special Session</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Date (YYYY-MM-DD)
              </label>
              <input
                type="date"
                inputMode="numeric"
                placeholder="YYYY-MM-DD"
                value={sessionDate}
                onChange={(e) =>
                  setSessionDate(formatAutoDashDate(e.target.value))
                }
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Time Started
              </label>
              <select
                value={sessionTime}
                onChange={(e) => setSessionTime(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {!SESSION_TIME_OPTIONS.includes(sessionTime) && sessionTime && (
                  <option value={sessionTime}>{sessionTime}</option>
                )}
                {SESSION_TIME_OPTIONS.map((time) => (
                  <option key={time} value={time}>{time}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Venue
            </label>
            <input
              type="text"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Presiding Officer
              </label>
              <select value={presidingOfficer} onChange={(e) => setPresidingOfficer(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs">
                <option value="">Select registered presiding officer</option>
                {profileOptions.map((profile) => <option key={`${profile.full_name}-${profile.position}`} value={profile.full_name}>{profile.full_name}{profile.position ? ` — ${profile.position}` : ''}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                SK Secretary
              </label>
              <input
                type="text"
                value={skSecretary}
                readOnly
                aria-readonly="true"
                placeholder="Assign an SK Secretary in Profiles"
                className="mt-1 w-full cursor-not-allowed rounded border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs text-slate-600"
              />
              {!skSecretary && (
                <p className="mt-1 text-[10px] text-amber-700">
                  No SK Secretary is assigned. Assign the official position in Profiles.
                </p>
              )}
            </div>
          </div>

          {/* Present officials are selected from registered profiles. */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              Present
            </label>
            <select value={customPresentInput} onChange={(event) => setCustomPresentInput(event.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs">
              <option value="">Select registered official to add to Present</option>
              {profileOptions.map((profile) => <option key={`${profile.full_name}-${profile.position}`} value={profile.full_name}>{profile.full_name}{profile.position ? ` — ${profile.position}` : ''}</option>)}
            </select>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const profile = profileOptions.find((item) => item.full_name === customPresentInput);
                  if (!profile) return;
                  setPresentMembers((prev) => appendAttendee(prev, `${profile.position || 'SK Official'} — ${profile.full_name} (Member)`));
                  setCustomPresentInput('');
                }}
                className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
              >
                <UserPlus className="h-3 w-3" /> Add
              </button>
            </div>

            {presentList.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {presentList.map((person) => (
                  <span
                    key={`p-tag-${person}`}
                    className="inline-flex items-center gap-1 rounded bg-white border border-slate-300 px-1.5 py-0.5 text-[11px] text-slate-800"
                  >
                    <span>{person}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = presentList.filter((x) => x !== person);
                        setPresentMembers(next.join(', '));
                      }}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label={`Remove ${person}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Absent officials are selected from registered profiles. */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              Absent
            </label>
            <select value={customAbsentInput} onChange={(event) => setCustomAbsentInput(event.target.value)} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs">
              <option value="">Select registered official to add to Absent</option>
              {profileOptions.map((profile) => <option key={`${profile.full_name}-${profile.position}`} value={profile.full_name}>{profile.full_name}{profile.position ? ` — ${profile.position}` : ''}</option>)}
            </select>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const profile = profileOptions.find((item) => item.full_name === customAbsentInput);
                  if (!profile) return;
                  setAbsentMembers((prev) => appendAttendee(prev, `${profile.position || 'SK Official'} — ${profile.full_name}`));
                  setCustomAbsentInput('');
                }}
                className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
              >
                <UserPlus className="h-3 w-3" /> Add
              </button>
            </div>

            {absentList.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {absentList.map((person) => (
                  <span
                    key={`a-tag-${person}`}
                    className="inline-flex items-center gap-1 rounded bg-white border border-slate-300 px-1.5 py-0.5 text-[11px] text-slate-800"
                  >
                    <span>{person}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = absentList.filter((x) => x !== person);
                        setAbsentMembers(
                          next.length > 0 ? next.join(', ') : 'None'
                        );
                      }}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label={`Remove ${person}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">Current: None</p>
            )}
          </div>

          {/* Meeting agenda */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-slate-700">
                Agenda
              </label>

            </div>

            <div className="space-y-1.5">
              {agendaItems.map((item, idx) => (
                <div key={`ag-${idx}`} className="flex items-center gap-1.5">
                  <span className="w-5 text-right font-mono text-xs font-semibold text-slate-700">
                    {idx + 1}.
                  </span>
                  <input
                    type="text"
                    value={item}
                    onChange={(e) =>
                      setAgendaItems((prev) =>
                        prev.map((val, i) => (i === idx ? e.target.value : val))
                      )
                    }
                    className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                  {agendaItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAgendaItems((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="rounded p-1 text-rose-500 hover:bg-rose-50 cursor-pointer"
                      aria-label={`Remove agenda item ${idx + 1}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex gap-1.5 pt-1">
              <input
                type="text"
                placeholder="Add new agenda item..."
                value={newAgendaItemInput}
                onChange={(e) => setNewAgendaItemInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newAgendaItemInput.trim()) {
                    e.preventDefault();
                    handleAddAgendaItem();
                  }
                }}
                className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={handleAddAgendaItem}
                className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Add
              </button>
            </div>
          </div>

          {/* Timed Note Recorder with Start / Stop & Enter-to-Stamp */}
          <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    isRecordingNotes
                      ? 'bg-rose-600 animate-pulse'
                      : 'bg-slate-400'
                  }`}
                />
                <span className="text-xs font-semibold text-slate-900">
                  Timed Notes
                </span>
              </div>
              <span className="rounded bg-white border border-slate-300 px-2 py-0.5 font-mono text-xs font-bold text-slate-900">
                {formatDuration(recordingDurationSec)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!isRecordingNotes ? (
                <button
                  type="button"
                  onClick={handleStartTimedRecording}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Start Recording</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopTimedRecording}
                  className="inline-flex items-center gap-1 rounded-md bg-rose-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-800 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop & Edit</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleResetTimer}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset Timer</span>
              </button>
            </div>

            {isRecordingNotes && (
              <div className="space-y-1.5 pt-1">
                <label className="block text-[11px] font-medium text-slate-700">
                  Note at {formatDuration(recordingDurationSec)}
                </label>
                <div className="flex gap-1.5">
                  <input
                    ref={liveNoteInputRef}
                    type="text"
                    placeholder="Enter a meeting note..."
                    value={liveNoteDraft}
                    onChange={(e) => setLiveNoteDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleAddTimedNoteEntry();
                      }
                    }}
                    className="flex-1 rounded border border-sky-300 bg-white px-2.5 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAddTimedNoteEntry}
                    className="rounded-md bg-sky-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-800 cursor-pointer"
                  >
                    Stamp
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Timestamped Proceedings Entries
                </label>
                <span className="text-[10px] text-slate-500">
                  {timedNotes.length} {timedNotes.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>

              {timedNotes.length > 0 ? (
                <div className="space-y-2">
                  {timedNotes.map((entry, index) => (
                    <div
                      key={entry.id}
                      className="rounded-md border border-slate-200 bg-white p-2.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="rounded bg-sky-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-800">
                            [{entry.elapsedLabel}]
                          </span>
                          <span className="truncate text-[10px] text-slate-500">
                            {entry.recordedAt ? `Recorded ${entry.recordedAt}` : `Entry ${index + 1}`}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteTimedNoteEntry(entry.id)}
                          aria-label={`Delete note at ${entry.elapsedLabel}`}
                          title="Delete entry"
                          className="shrink-0 rounded p-1 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {editingTimedNoteId === entry.id ? (
                        <div className="space-y-1.5">
                          <textarea
                            rows={3}
                            value={entry.text}
                            ref={(element) => {
                              if (!element) return;
                              element.style.height = 'auto';
                              element.style.height = `${element.scrollHeight}px`;
                            }}
                            onChange={(e) => {
                              const element = e.currentTarget;
                              handleUpdateTimedNoteEntry(entry.id, element.value);
                              element.style.height = 'auto';
                              element.style.height = `${element.scrollHeight}px`;
                            }}
                            aria-label={`Edit proceedings entry ${index + 1}`}
                            className="block min-h-20 w-full resize-none overflow-hidden rounded border border-sky-300 bg-white px-2.5 py-2 text-xs leading-relaxed text-slate-800 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-200"
                          />
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setEditingTimedNoteId(null)}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Done
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 line-clamp-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700">
                            {entry.text || <span className="italic text-slate-400">Empty entry</span>}
                          </p>
                          <button
                            type="button"
                            onClick={() => setEditingTimedNoteId(entry.id)}
                            className="shrink-0 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-600 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800"
                          >
                            <span className="inline-flex items-center gap-1"><Pencil className="h-3 w-3" /> Edit</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-[11px] text-slate-500">
                  No entries yet. Start recording, type a note, then press Enter or Stamp. Each note will appear here as a separate editable entry.
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    // Resolutions (Proposal & Final) modeled on uploaded template
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Copy Stage
            </label>
            <select
              value={resolutionStage}
              onChange={(e) =>
                setResolutionStage(e.target.value as ResolutionStage)
              }
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
            >
              <option value="proposal">Proposal Copy</option>
              <option value="final">Final Copy</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Resolution No.
          </label>
          <input
            type="text"
            value={resolutionNo}
            onChange={(e) => setResolutionNo(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Resolution Title
          </label>
          <textarea
            rows={3}
            value={resolutionTitle}
            onChange={(e) => setResolutionTitle(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Session Excerpt Line
          </label>
          <textarea
            rows={3}
            value={sessionExcerptText}
            onChange={(e) => setSessionExcerptText(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>

        {/* Present Roster from registered officials */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <label className="block text-xs font-medium text-slate-700">
              Present
            </label>
          </div>

          <select value="" onChange={(event) => {
            const profile = profileOptions.find((item) => item.full_name === event.target.value);
            if (profile) handleAddResolutionPresentEntry({ roleLabel: profile.position || 'SK Official', name: profile.full_name, designation: customResDesignation });
          }} className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs">
            <option value="">Select registered official to add to Present</option>
            {profileOptions.map((profile) => <option key={`${profile.full_name}-${profile.position}`} value={profile.full_name}>{profile.full_name}{profile.position ? ` — ${profile.position}` : ''}</option>)}
          </select>

          <div className="grid grid-cols-1 gap-1.5 pt-1">
            <div>
              <select
                value={customResDesignation}
                onChange={(e) => setCustomResDesignation(e.target.value as 'Member' | 'Presiding Officer')}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              ><option value="Member">Member</option><option value="Presiding Officer">Presiding Officer</option></select>
            </div>
          </div>

          {resolutionPresentEntries.length > 0 && (
            <div className="space-y-1 pt-1 max-h-40 overflow-y-auto">
              {resolutionPresentEntries.map((entry, idx) => (
                <div
                  key={`res-p-${idx}`}
                  className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                >
                  <span className="truncate text-slate-800">
                    <strong>{entry.roleLabel}</strong> — {entry.name} (
                    {entry.designation})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setResolutionPresentEntries((prev) =>
                        prev.filter((_, i) => i !== idx)
                      )
                    }
                    className="text-slate-400 hover:text-rose-600 shrink-0 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Absent
          </label>
          <select value="" onChange={(event) => {
            const profile = profileOptions.find((item) => item.full_name === event.target.value);
            if (!profile) return;
            const absentEntry = `${profile.position || 'SK Official'} — ${profile.full_name}`;
            setResolutionAbsentText((previous) => {
              const current = previous === 'None' ? '' : previous;
              return current.split(', ').includes(absentEntry) ? current : [current, absentEntry].filter(Boolean).join(', ');
            });
          }} className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs">
            <option value="">Select registered official to add to Absent</option>
            {profileOptions.map((profile) => <option key={`${profile.full_name}-${profile.position}`} value={profile.full_name}>{profile.full_name}{profile.position ? ` — ${profile.position}` : ''}</option>)}
          </select>
          {resolutionAbsentText !== 'None' && resolutionAbsentText && (
            <div className="mt-1 flex flex-wrap gap-1">
              {resolutionAbsentText.split(', ').map((person) => (
                <span key={person} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-700">
                  {person}
                  <button type="button" onClick={() => {
                    const remaining = resolutionAbsentText.split(', ').filter((item) => item !== person);
                    setResolutionAbsentText(remaining.length ? remaining.join(', ') : 'None');
                  }} className="cursor-pointer text-slate-400 hover:text-rose-600" aria-label={`Remove ${person}`}><X className="h-3 w-3" /></button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Introduced By (multiple persons) */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <label className="block text-xs font-medium text-slate-700">
              Introduced By
            </label>
            <button
                type="button"
                onClick={() =>
                  setIntroducers((prev) => [
                    ...prev,
                    { name: '', role: 'SK Kagawad' },
                  ])
                }
                className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Add Introducer
            </button>
          </div>

          {introducers.map((intro, idx) => (
            <details
              key={`intro-${idx}`}
              open={idx === 0}
              className="group rounded-lg border border-slate-200 bg-white"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 marker:hidden [&::-webkit-details-marker]:hidden"><ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform group-open:rotate-90" strokeWidth={1.5} /><span className="flex-1">Introducer {idx + 1} · {intro.name || 'New introducer'}</span>
                {introducers.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setIntroducers((prev) =>
                        prev.filter((_, i) => i !== idx)
                      )
                    }
                    className="text-rose-500 hover:text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </summary>
              <div className="space-y-2 border-t border-slate-100 p-3">
              <SignatoryNameInput
                placeholder="Name (type or choose)"
                value={intro.name}
                onChange={(e) =>
                  setIntroducers((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, name: e.target.value } : item
                    )
                  )
                }
                className="w-full"
              />
              <StandardPickerInput
                options={[...introducers.map((item) => item.role), 'SK Kagawad', 'SK Chairperson', 'SK Secretary']}
                groupLabel="Official roles"
                placeholder="Role / Committee (type or choose)"
                value={intro.role}
                onChange={(e) =>
                  setIntroducers((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, role: e.target.value } : item
                    )
                  )
                }
                className="w-full"
              />
              </div>
            </details>
          ))}
        </div>

        <div className="space-y-1.5 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">
              WHEREAS Clauses
            </span>
            <button
              type="button"
              onClick={() =>
                setWhereasClauses((prev) => [...prev, ''])
              }
              className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100 cursor-pointer"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
          </div>
          {whereasClauses.map((clause, idx) => (
            <div key={`wh-${idx}`} className="flex gap-1.5 items-start">
              <textarea
                rows={3}
                value={stripClausePrefix(clause)}
                onChange={(e) =>
                  setWhereasClauses((prev) =>
                    prev.map((c, i) => (i === idx ? e.target.value : c))
                  )
                }
                className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
              />
              {whereasClauses.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setWhereasClauses((prev) =>
                      prev.filter((_, i) => i !== idx)
                    )
                  }
                  className="rounded p-1 text-rose-500 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            NOW, THEREFORE Clause
          </label>
          <textarea
            rows={3}
            value={stripClausePrefix(nowThereforeClause)}
            onChange={(e) => setNowThereforeClause(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Signatory Name
            </label>
            <SignatoryNameInput value={resolutionSignatoryName} onChange={(e) => setResolutionSignatoryName(e.target.value)} onSelectProfile={(profile) => setResolutionSignatoryRole(profile.position || '')} className="mt-1 w-full" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Signatory Role
            </label>
            <p className="mt-1 min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">{resolutionSignatoryRole || 'Role fills automatically when a registered official is selected.'}</p>
          </div>
        </div>
      </div>
    );
  };

  const renderPaperSheetFromPayload = (p: GovernancePayload, headerBleedMm = 20) => {
    const docType = p.activeTab || 'request-letter';

    if (docType === 'request-letter') {
      return (
        <div style={TIMES_NEW_ROMAN_STYLE} className="text-xs text-slate-900">
          <SkBannerHeader bleedMm={headerBleedMm} />

          <div className="mt-6 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-6 text-xs">
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold uppercase text-slate-950 break-words [overflow-wrap:anywhere]">
                {p.recipientName || ''}
              </p>
              <p className="text-slate-800 break-words [overflow-wrap:anywhere]">
                {p.recipientOffice || ''}
              </p>
            </div>
            <p className="whitespace-nowrap text-right text-slate-900">
              {p.letterDate || ''}
            </p>
          </div>

          <div className="mt-5 text-xs">
            <span className="font-bold uppercase">SUBJECT: </span>
            <span className="font-semibold underline">
              {p.letterSubject || ''}
            </span>
          </div>

          <div className="mt-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word] text-xs leading-relaxed text-slate-900">
            {p.letterBody || ''}
          </div>

          <div className="mt-10 text-xs">
            <p>Respectfully yours,</p>
            <div className="mt-8 grid grid-cols-2 gap-x-10 gap-y-7">
              {(Array.isArray(p.signatories) && p.signatories.length > 0
                ? p.signatories
                : [{ id: 'legacy-signatory', name: p.signatoryName || FIXED_SK_CHAIRPERSON, role: p.signatoryRole || 'SK Chairperson' }]
              ).map((signatory, index) => (
                <div key={signatory.id || `letter-signatory-${index}`} className="min-w-0 break-inside-avoid">
                  <div className="h-5" aria-hidden="true" />
                  <p className="font-bold uppercase break-words [overflow-wrap:anywhere]">{signatory.name}</p>
                  <p className="pt-0.5 text-slate-800 break-words [overflow-wrap:anywhere]">{signatory.role}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (docType === 'minutes') {
      const notesList = Array.isArray(p.timedNotes) ? p.timedNotes : [];
      const durationSec = Number(p.recordingDurationSec || 0);
      const agendaList = Array.isArray(p.agendaItems) ? p.agendaItems : [];

      return (
        <div
          style={TIMES_NEW_ROMAN_STYLE}
          className="w-full min-w-0 text-xs text-slate-900 space-y-4 [overflow-wrap:anywhere] [word-break:break-word]"
        >
          <div className="w-full min-w-0 overflow-visible">
            <SkBannerHeader formTitle="MINUTES OF MEETING" bleedMm={headerBleedMm} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-black py-1.5 text-[11px]">
            <span>
              Session No.: <strong>{p.sessionNo || <span className="italic text-slate-400">Session number</span>}</strong> (
              {p.sessionType || 'Regular Session'})
            </span>
            <span>
              Date: <strong>{p.sessionDate || <span className="italic text-slate-400">Date</span>}</strong> • Time:{' '}
              <strong>{p.sessionTime || <span className="italic text-slate-400">Time</span>}</strong>
            </span>
          </div>

          <div className="space-y-1 text-[11px] break-words [overflow-wrap:anywhere]">
            <p>
              <strong>Venue:</strong> {p.venue || <span className="italic text-slate-400">Meeting venue</span>}
            </p>
            <p>
              <strong>Presiding Officer:</strong> {p.presidingOfficer || <span className="italic text-slate-400">Name of presiding officer</span>}
            </p>
            <p>
              <strong>Present:</strong> {p.presentMembers || <span className="italic text-slate-400">Members present</span>}
            </p>
            <p>
              <strong>Absent:</strong> {p.absentMembers || <span className="italic text-slate-400">None / absent members</span>}
            </p>
          </div>

          <div className="space-y-1">
            <p className="font-bold uppercase underline text-[11px]">Agenda</p>
            <ol className="list-decimal list-inside space-y-0.5 text-xs leading-relaxed break-words [overflow-wrap:anywhere]">
              {agendaList.length > 0 ? agendaList.map((item, idx) => (
                <li key={`ag-view-${idx}`}>
                  {item || <span className="italic text-slate-400">Agenda item {idx + 1}</span>}
                </li>
              )) : (
                <li className="italic text-slate-400">Agenda item</li>
              )}
            </ol>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="font-bold uppercase underline text-[11px]">
                Proceedings & Recorded Notes
              </p>
              {durationSec > 0 && (
                <span className="text-[10px] text-slate-700">
                  Recorded Duration: {formatDuration(durationSec)}
                </span>
              )}
            </div>

            {notesList.length > 0 ? (
              <div className="min-w-0 max-w-full space-y-2 text-xs break-words [overflow-wrap:anywhere] [word-break:normal]">
                {notesList.map((n, index) => (
                  <div key={n.id || `note-${index}`} data-sk-page-break="avoid" className="sk-document-box min-w-0 break-words border border-black p-2.5 [overflow-wrap:anywhere]">
                    <p className="mb-1 font-bold">[{n.elapsedLabel}]</p>
                    <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{n.text}</p>
                  </div>
                ))}
              </div>
            ) : p.proceedingsNotes ? (
              <div data-sk-page-break="avoid" className="sk-document-box min-w-0 max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:normal] text-xs leading-relaxed border border-black p-2.5">
                {p.proceedingsNotes}
              </div>
            ) : (
              <div data-sk-page-break="avoid" className="sk-document-box border border-black p-3 min-h-24 text-xs text-slate-500 italic">
                <span className="text-slate-400">Enter meeting proceedings or recorded notes here.</span>
              </div>
            )}
          </div>

          <div className="pt-8 grid grid-cols-2 gap-8 text-[11px]">
            <div>
              <p>Prepared and Attested by:</p>
              <p className="mt-6 border-b border-black pb-0.5 font-bold uppercase w-56 text-center">
                {p.skSecretary || skSecretary}
              </p>
              <p className="pt-0.5 text-center w-56">SK Secretary</p>
            </div>
            <div>
              <p>Certified Correct / Approved by:</p>
              <p className="mt-6 border-b border-black pb-0.5 font-bold uppercase w-56 text-center">
                {p.presidingOfficer || FIXED_SK_CHAIRPERSON}
              </p>
              <p className="pt-0.5 text-center w-56">
                SK Chairperson / Presiding Officer
              </p>
            </div>
          </div>
        </div>
      );
    }

    // Resolutions (Proposal & Final) modeled on uploaded SK resolution template
    const stage = p.resolutionStage || 'proposal';
    const stageBanner = stage === 'proposal' ? 'PROPOSAL COPY' : 'FINAL COPY';
    const rosterList = Array.isArray(p.resolutionPresentEntries)
      ? p.resolutionPresentEntries
      : [];
    const introList = Array.isArray(p.introducers)
      ? p.introducers
      : [];
    const whereasList =
      Array.isArray(p.whereasClauses) && p.whereasClauses.length > 0
        ? p.whereasClauses
        : [];

    return (
      <div
        style={TIMES_NEW_ROMAN_STYLE}
        className="text-[11px] text-slate-900 space-y-3 leading-snug"
      >
        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider">
          <span></span>
          <span className="border border-black px-2 py-0.5">{stageBanner}</span>
        </div>

        <div className="text-center space-y-0.5 border-b border-black pb-2">
          <p className="font-semibold">Republic of the Philippines</p>
          <p className="font-semibold">City of Cagayan de Oro</p>
          <p className="font-semibold">Province of Misamis Oriental</p>
          <p className="font-bold uppercase">Barangay Kauswagan</p>
          <p className="pt-1 font-bold uppercase underline">
            OFFICE OF THE SANGGUNIANG KABATAAN
          </p>
        </div>

        <p className="text-justify break-words [overflow-wrap:anywhere]">
          {p.sessionExcerptText || ''}
        </p>

        {/* PRESENT Roster styled after uploaded image */}
        <div className="space-y-1">
          <p className="font-bold uppercase">PRESENT:</p>
          {rosterList.length > 0 ? (
            <div className="grid grid-cols-12 gap-x-2 gap-y-0.5 pl-4 text-[11px] break-words [overflow-wrap:anywhere]">
              {rosterList.map((member, idx) => (
                <div
                  key={`roster-row-${idx}`}
                  className="col-span-12 grid grid-cols-12 items-baseline"
                >
                  <span className="col-span-3">{member.roleLabel}</span>
                  <span className="col-span-4">{member.name}</span>
                  <span className="col-span-3">{member.designation}</span>
                  <span className="col-span-2 text-right tracking-tight">
                    __________
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="pl-4 text-slate-500 italic">None listed</p>
          )}

          <p className="pt-2">
            <strong>ABSENT:</strong> {p.resolutionAbsentText || 'None'}
          </p>
        </div>

        <div className="border-t border-black pt-2 text-center space-y-1">
          <p className="text-xs font-bold uppercase">{p.resolutionNo || ''}</p>
          <p className="text-xs font-bold uppercase break-words [overflow-wrap:anywhere]">
            {p.resolutionTitle || ''}
          </p>
        </div>

        {/* INTRODUCED BY styled with up to 2 columns */}
        <div className="border-y border-black py-2">
          <p className="font-bold uppercase text-center">INTRODUCED BY:</p>
          {introList.length > 0 && (
            <div className="mt-2 grid grid-cols-2 gap-8 px-4 text-[11px]">
              {introList.map((intro, idx) => (
                <div key={`intro-col-${idx}`} className="space-y-0.5">
                  <p className="font-bold italic">{intro.name}</p>
                  <p className="text-slate-800">{intro.role}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* WHEREAS & NOW, THEREFORE clauses with bold lead-ins */}
        <div className="space-y-2.5 break-words [overflow-wrap:anywhere]">
          {whereasList.map((clause, idx) => (
            <p key={`res-wh-${idx}`} className="text-justify">
              {renderBoldLeadClause(clause, 'WHEREAS, ')}
            </p>
          ))}

          {p.nowThereforeClause && (
            <p className="text-justify pt-1">
              {renderBoldLeadClause(p.nowThereforeClause, 'NOW, THEREFORE, ')}
            </p>
          )}
        </div>

        <div className="pt-6 flex items-end justify-end gap-8 text-[11px]">
          <div className="w-64">
            <p className="border-b border-black pb-0.5 font-bold uppercase">
              {p.resolutionSignatoryName || ''}
            </p>
            <p className="pt-0.5 text-slate-800">
              {p.resolutionSignatoryRole || ''}
            </p>
          </div>
        </div>
      </div>
    );
  };

  const renderRecordDocumentPreview = (rec: GovernanceDbRecord) => {
    const p = rec.payload;
    const recTab = p?.activeTab || rec.docType;
    const recPaperSize: PaperSizeKey = p?.paperSize || 'a4';
    const recOrientation: PaperOrientation = p?.orientation || 'portrait';
    const spec = PAPER_DIMENSIONS[recPaperSize];
    const widthMm =
      recOrientation === 'portrait' ? spec.widthMm : spec.heightMm;
    const heightMm =
      recOrientation === 'portrait' ? spec.heightMm : spec.widthMm;

    return (
      <StandardDocumentPreview
        key={`${rec.id}-${recPaperSize}-${recOrientation}`}
        paperWidthMm={widthMm}
        paperHeightMm={heightMm}
        marginMm={12}
        className="w-full min-w-0"
      >
        <div
          className={`sk-document-paper mx-auto w-full min-w-0 bg-white text-slate-900 ${recOrientation === 'landscape' ? 'sk-landscape-paper' : ''}`}
          style={{ ...TIMES_NEW_ROMAN_STYLE, boxSizing: 'border-box' }}
        >
          {renderPaperSheetFromPayload(
            {
              ...p,
              activeTab: recTab,
            },
            12
          )}
        </div>
      </StandardDocumentPreview>
    );
  };

  if (dashboardPreviewRecordId) {
    if (!hasLoadedDashboardRecords) {
      return <div className="flex min-h-[320px] items-center justify-center text-xs text-slate-500">Loading the original Governance document preview…</div>;
    }
    const dashboardRecord = dbRecords.find((record) => record.id === dashboardPreviewRecordId && !record.isArchived);
    return dashboardRecord
      ? <div className="w-full min-w-0">{renderRecordDocumentPreview(dashboardRecord)}</div>
      : <div className="flex min-h-[220px] items-center justify-center text-xs text-amber-700">This Governance record is not available in the module database view.</div>;
  }

  const filteredDbRecords = dbRecords.filter(
    (rec) => !rec.isArchived &&
      (rec.docType === activeTab || rec.tableName === currentTabMeta.tableName) &&
      `${rec.finalId} ${rec.docType === 'request-letter' || rec.docType === 'resolutions' ? rec.title : ''} ${rec.dateText} ${rec.docType}`.toLowerCase().includes(databaseSearch.trim().toLowerCase())
  );

  const handleDatabaseRowPrint = (record: GovernanceDbRecord) => {
    const p = record.payload;
    const size = PAPER_DIMENSIONS[p?.paperSize || 'a4'];
    const landscape = (p?.orientation || 'portrait') === 'landscape';
    const width = landscape ? size.heightMm : size.widthMm;
    const height = landscape ? size.widthMm : size.heightMm;
    return outputSavedRecord({ content: renderRecordDocumentPreview(record), action: 'print', fileName: `${record.docType}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'print'); setDbRecords((current) => current.map((item) => item.id === record.id ? { ...item, printCount: Number(item.printCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Print Failed', error instanceof Error ? error.message : 'Unable to print this saved record.'); throw error; });
  };
  const handleDatabaseRowDownload = (record: GovernanceDbRecord) => {
    const p = record.payload;
    const size = PAPER_DIMENSIONS[p?.paperSize || 'a4'];
    const landscape = (p?.orientation || 'portrait') === 'landscape';
    const width = landscape ? size.heightMm : size.widthMm;
    const height = landscape ? size.widthMm : size.heightMm;
    return outputSavedRecord({ content: renderRecordDocumentPreview(record), action: 'download', fileName: `${record.docType}_${record.finalId}.pdf`, pageWidthMm: width, pageHeightMm: height, orientation: landscape ? 'landscape' : 'portrait', onComplete: async () => { await incrementDocumentUsage(record.tableName, record.id, 'download'); setDbRecords((current) => current.map((item) => item.id === record.id ? { ...item, downloadCount: Number(item.downloadCount ?? 0) + 1 } : item)); } }).catch((error) => { showStatus('error', 'Download Failed', error instanceof Error ? error.message : 'Unable to download this saved record.'); throw error; });
  };

  const handleAddSupplier = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supplierNameDraft.trim() || !supplierDealerDraft.trim()) return;
    addSupplier({
      supplierName: supplierNameDraft.trim(),
      dealer: supplierDealerDraft.trim(),
      address: supplierAddressDraft.trim(),
      tin: supplierTinDraft.trim(),
    });
    setSupplierNameDraft('');
    setSupplierDealerDraft('');
    setSupplierAddressDraft('');
    setSupplierTinDraft('');
  };

  if (showSuppliers) {
    return (
      <div className="w-full space-y-4">
        <PageTabs<GovernanceTabKey>
          tabs={TABS.map(({ key, label }) => ({ key, label }))}
          activeTab={null}
          onChange={(key) => { setActiveTab(key); setShowSuppliers(false); }}
          trailingAction={{ label: 'Suppliers', active: true, onClick: () => setShowSuppliers(true) }}
        />

        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <Truck className="h-4 w-4 text-sky-700" />
            <h2 className="text-sm font-semibold text-slate-900">Add Supplier</h2>
          </div>
          <form onSubmit={handleAddSupplier} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
            <input value={supplierNameDraft} onChange={(event) => setSupplierNameDraft(event.target.value)} placeholder="Business / Supplier Name" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" required />
            <input value={supplierDealerDraft} onChange={(event) => setSupplierDealerDraft(event.target.value)} placeholder="Dealer / Representative" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" required />
            <input value={supplierAddressDraft} onChange={(event) => setSupplierAddressDraft(event.target.value)} placeholder="Address" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <input value={supplierTinDraft} onChange={(event) => setSupplierTinDraft(event.target.value)} placeholder="TIN (Optional)" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <button type="submit" className="inline-flex items-center justify-center gap-1 rounded-lg bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800"><Plus className="h-3.5 w-3.5" />Add Supplier</button>
          </form>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="border-b border-slate-200 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">Registered Suppliers</h2><p className="mt-0.5 text-[11px] text-slate-500">These entries remain available to RFQ and PO supplier selectors.</p></div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-700"><tr>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Supplier Name</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Dealer</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Address</th>
                <th className="border-b border-slate-200 px-3 py-2 text-left">TIN</th>
                <th className="w-12 border-b border-slate-200 px-3 py-2" />
              </tr></thead>
              <tbody>
                {suppliers.length ? suppliers.map((supplier) => (
                  <tr key={supplier.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-2 font-medium text-slate-800">{supplier.supplierName}</td>
                    <td className="px-3 py-2 text-slate-700">{supplier.dealer}</td>
                    <td className="px-3 py-2 text-slate-700">{supplier.address || '—'}</td>
                    <td className="px-3 py-2 text-slate-500">{supplier.tin || '—'}</td>
                    <td className="px-3 py-2 text-center"><button type="button" onClick={() => removeSupplier(supplier.id)} aria-label={`Remove ${supplier.supplierName}`} className="rounded p-1 text-rose-600 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button></td>
                  </tr>
                )) : <tr><td colSpan={5} className="px-3 py-10 text-center text-slate-500">No suppliers registered yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <style>{`.sk-landscape-paper { display: flex; flex-direction: column; height: 100%; min-height: 100%; box-sizing: border-box; } .sk-landscape-paper > div:first-child { display: flex; flex: 1 1 auto; flex-direction: column; justify-content: space-between; min-height: 100%; } @media print { @page { size: ${paperSpec.cssSize} ${orientation}; margin: 0; } .governance-preview-page { break-after: page; page-break-after: always; } .governance-preview-page:last-child { break-after: auto; page-break-after: auto; } }`}</style>

      <SaveConfirmModal
        open={confirmSaveOpen}
        docLabel={currentTabMeta.label}
        recordTitle={getCurrentRecordTitle()}
        finalIdPreview={docRefNo}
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
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" /><input value={databaseSearch} onChange={(event) => setDatabaseSearch(event.target.value)} placeholder="Search reference, title, date, or form..." className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-sky-500 pl-9" /></div>
            <div className="overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Ref No.</th>
                    <th className="px-3 py-2 text-left font-semibold">Unique ID (UUID)</th>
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
                          {rec.docType === 'minutes' ? rec.payload.sessionNo : rec.docType === 'resolutions' ? rec.payload.resolutionNo : rec.payload.docRefNo || ''}
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px] text-slate-600 break-all">{rec.id}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {rec.docType === 'request-letter' || rec.docType === 'resolutions' ? rec.title : ''}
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
          <div className="flex max-h-[92vh] w-full max-w-[min(96vw,1200px)] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-sky-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  Document Preview — {viewingRecord.title}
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
          value={editingRecord.tableName === 'request_letters'
            ? { ...editingRecord.raw, signatories: editingRecord.payload.signatories }
            : editingRecord.raw}
          fieldGroups={GOVERNANCE_EDIT_FIELD_GROUPS[editingRecord.tableName]}
          selectOptions={{ session_type: ['Regular Session', 'Special Session'], resolution_stage: ['proposal', 'final'] }}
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
                {deletingRecord.title || deletingRecord.finalId}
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

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <PageTabs<GovernanceTabKey>
            tabs={TABS.map(({ key, label }) => ({ key, label }))}
            activeTab={activeTab}
            onChange={(key) => { setActiveTab(key); setShowSuppliers(false); }}
            trailingAction={{ label: 'Suppliers', onClick: () => setShowSuppliers(true) }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <StandardFormContainer className="no-print xl:col-span-5 min-h-0 min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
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
              {isRecordingNotes ? (
                <>
                  Press{' '}
                  <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-800">
                    Enter
                  </kbd>{' '}
                  to stamp
                </>
              ) : (
                <>
                  Press{' '}
                  <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-800">
                    Enter
                  </kbd>{' '}
                  to save
                </>
              )}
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

          {renderFormInputs()}
        </StandardFormContainer>

        <div className="xl:col-span-7 min-h-0 min-w-0 space-y-4 xl:sticky xl:top-3 self-start">
          <StandardDocumentToolbar
            paperSize={paperSize}
            onPaperSizeChange={(next) => setPaperSize(next)}
            orientation={orientation}
            onOrientationChange={(next) => setOrientation(next)}
            onDatabase={() => {
              void (async () => {
                await loadGovernanceRecordsFromSupabase();
                setIsDatabaseDialogOpen(true);
              })();
            }}
            zoom={previewZoom}
            onZoomChange={setPreviewZoom}
          />

          <div className="min-w-0 overflow-x-hidden rounded-none border-0 bg-transparent p-0 print:overflow-visible print:rounded-none print:border-none print:bg-transparent print:p-0">
            

            <div
              ref={previewPanViewportRef}
              {...(previewZoom > 100 ? panHandlers : {})}
              tabIndex={0}
              aria-label="Document preview. Use left and right arrow keys to change pages."
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  setPreviewPageIndex((page) => Math.max(0, page - 1));
                } else if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  setPreviewPageIndex((page) => Math.min(Math.max(0, previewPages.length - 1), page + 1));
                }
              }}
              className={`sk-unified-preview-viewport min-w-0 ${previewZoom > 100 ? 'overflow-auto' : 'overflow-auto'} print:overflow-visible ${previewZoom > 100 && isDraggingPreview ? 'cursor-grabbing select-none' : previewZoom > 100 ? 'cursor-grab' : ''}`}
              style={{ touchAction: previewZoom > 100 ? 'none' : 'auto' }}
            >
              <div className={`preview-pan-stage flex flex-col gap-6 print:items-center print:gap-0 ${previewZoom > 100 ? 'w-max min-w-full items-start px-[50%] print:w-full print:min-w-0 print:px-0' : 'w-full min-w-0 items-center'}`}>
                {previewPages.length > 0 && (
                  <div
                    className="sk-preview-pagination sticky top-0 left-1/2 z-30 mb-4 flex w-max -translate-x-1/2 items-center justify-center gap-2 print:hidden"
                    aria-label="Document preview page controls"
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowLeft') {
                        event.preventDefault();
                        setPreviewPageIndex((page) => Math.max(0, page - 1));
                      } else if (event.key === 'ArrowRight') {
                        event.preventDefault();
                        setPreviewPageIndex((page) => Math.min(Math.max(0, previewPages.length - 1), page + 1));
                      }
                    }}
                  >
                    <button type="button" onClick={() => window.dispatchEvent(new Event('skdesk:refresh-document-preview'))} className="sk-preview-pagination-button inline-flex items-center gap-1 text-xs font-medium" aria-label="Refresh document preview" title="Refresh document preview">↻ Refresh</button>
                    <button
                      type="button"
                      onClick={() => setPreviewPageIndex((prev) => Math.max(0, prev - 1))}
                      disabled={activePageIndex === 0}
                      className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      &lt; Previous
                    </button>
                    <span className="sk-preview-pagination-label min-w-[84px] text-center text-xs font-medium">
                      Page {activePageIndex + 1} of {previewPages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewPageIndex((prev) => Math.min(previewPages.length - 1, prev + 1))}
                      disabled={activePageIndex >= previewPages.length - 1}
                      className="sk-preview-pagination-button text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next &gt;
                    </button>
                  </div>
                )}
                {previewPages.length > 0 ? previewPages.map((page, index) => (
                  <div
                    key={`governance-preview-page-${index}`}
                    className={`governance-preview-page sk-print-page sk-document-paper relative shrink-0 overflow-hidden bg-white shadow-lg ring-1 ring-slate-900/10 print:w-full print:shadow-none print:ring-0 ${index === activePageIndex ? 'block' : 'hidden print:block'}`}
                    style={{
                      width: previewZoom === 100
                        ? `min(100%, ${pageWidthMm}mm)`
                        : `${pageWidthMm * previewZoom / 100}mm`,
                      aspectRatio: `${pageWidthMm} / ${pageMinHeightMm}`,
                      '--sk-print-width': `${pageWidthMm}mm`,
                      '--sk-print-height': `${pageMinHeightMm}mm`,
                    } as CSSProperties}
                  >
                    <img
                      src={page}
                      alt={`Governance document preview page ${index + 1}`}
                      className="sk-dark-document-preview block h-full w-full select-none object-fill"
                      draggable={false}
                    />
                  </div>
                )) : (
                  <div
                    className="flex w-full max-w-full flex-col items-center justify-center gap-2 bg-white px-8 text-center text-xs text-slate-500 shadow-lg ring-1 ring-slate-900/10"
                    style={{
                      width: `min(100%, ${pageWidthMm}mm)`,
                      aspectRatio: `${pageWidthMm} / ${pageMinHeightMm}`,
                    }}
                  >
                    {previewError ? (
                      <>
                        <span className="font-semibold text-rose-600">Preview failed</span>
                        <span className="max-w-full break-words">{previewError}</span>
                      </>
                    ) : (
                      <span>Preparing preview…</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div
              ref={sheetRef}
              aria-hidden="true"
              style={{
                ...TIMES_NEW_ROMAN_STYLE,
                position: 'fixed',
                left: '-10000px',
                top: '0',
                zIndex: -1,
                width: `${pageWidthMm}mm`,
                minHeight: `${pageMinHeightMm}mm`,
                height: orientation === 'landscape' ? `${pageMinHeightMm}mm` : undefined,
                padding: '12mm',
              }}
              className={`sk-document-paper mx-auto bg-white text-slate-900 shadow-lg ring-1 ring-slate-900/10 print:hidden ${orientation === 'landscape' ? 'sk-landscape-paper' : ''}`}
            >
              {renderPaperSheetFromPayload(buildCurrentPayload(), 12)}
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}