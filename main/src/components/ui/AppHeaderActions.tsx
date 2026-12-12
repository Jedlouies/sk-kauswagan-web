import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Bell,
  BellRing,
  Archive,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileSignature,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseConnection';
import '../../styles/skdesk-theme-enhancements.css';
import { SaveConfirmModal } from './SaveConfirmModal';
import type { DocumentPreviewTarget } from './DocumentRecordPreviewDialog';

interface AuthUserLike {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}

interface ProfileLike {
  full_name?: string | null;
  position?: string | null;
  avatar_url?: string | null;
}

interface HeaderActivity {
  id: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  table_name: string;
  record_id: string;
  record_ref: string | null;
  metadata: Record<string, unknown> | null;
  actor_name?: string | null;
  actor_position?: string | null;
  creator_name?: string | null;
  creator_position?: string | null;
  created_at: string;
}

interface PendingFormNotification {
  id: string;
  title: string;
  message: string;
  table_name: string;
  record_id: string;
  record_ref: string | null;
  status: 'pending' | 'signed' | 'cancelled';
  read_at: string | null;
  creator_name?: string | null;
  creator_position?: string | null;
  created_at: string;
}

interface AppHeaderActionsProps {
  user: AuthUserLike | null;
  profile?: ProfileLike | null;
  onSignOut: () => Promise<void> | void;
  onOpenDocumentPreview: (target: DocumentPreviewTarget) => void;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  mobileProfileRequest?: number;
}

function humanize(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

function isArchivedActivity(
  item: Pick<HeaderActivity, 'action' | 'metadata'>
): boolean {
  const metadata = item.metadata ?? {};
  const eventType = String(metadata.event_type ?? metadata.action ?? '').toUpperCase();
  if (eventType === 'ARCHIVED' || eventType === 'ARCHIVE' || metadata.is_archived === true || metadata.archived === true) {
    return true;
  }

  const changes = metadata.changes && typeof metadata.changes === 'object'
    ? metadata.changes as Record<string, unknown>
    : {};
  const oldValues = (changes.old ?? metadata.old_values ?? metadata.old ?? metadata.old_record) as Record<string, unknown> | undefined;
  const newValues = (changes.new ?? metadata.new_values ?? metadata.new ?? metadata.new_record) as Record<string, unknown> | undefined;
  const changedFields = Array.isArray(metadata.changed_fields)
    ? metadata.changed_fields.map((field) => String(field).toLowerCase())
    : [];

  // Audit triggers may record only changed_fields, while explicit archive
  // events may include the old/new row values. The source-row check below
  // provides a final fallback when the trigger stores neither.
  if (newValues?.is_archived === true && oldValues?.is_archived !== true) return true;
  if (changedFields.includes('is_archived') && (metadata.is_archived === true || newValues?.is_archived === true)) return true;
  return false;
}

function actionText(item: HeaderActivity): string {
  if (isArchivedActivity(item)) return 'Archived';
  return item.action === 'INSERT' ? 'Created' : item.action === 'UPDATE' ? 'Updated' : 'Deleted';
}

const DOCUMENT_MODULE_LABELS: Record<string, string> = {
  profiles: 'Profiles',
  suppliers: 'Suppliers',
  minutes_of_meeting: 'Minutes of Meeting',
  resolution: 'Resolutions',
  resolutions: 'Resolutions',
  request_letters: 'Request Letters',
  program_design: 'Program Design',
  budget_registries: 'Budget Registries',
  budget_summaries: 'Budget Summaries',
  purchase_request: 'Purchase Request',
  request_for_quotation: 'Request for Quotation',
  abstract_of_quotation: 'Abstract of Quotation',
  purchase_order: 'Purchase Order',
  inspection_and_acceptance: 'Inspection & Acceptance',
  disbursement_voucher: 'Disbursement Voucher',
  certification: 'Certification',
  liquidation_reports: 'Liquidation Report',
  reimbursement_expense_receipts: 'Reimbursement Expense Receipt',
  cash_registers: 'Cash & Bank Registers',
  check_logbook_entries: 'Check Logbook',
  stock_cards: 'Stock Cards',
  property_equipment_cards: 'Property Equipment Cards',
  bank_reconciliation_statements: 'Bank Reconciliation',
  inventory_supplies_reports: 'Inventory of Supplies',
  inventory_ppe_reports: 'Inventory of Property & Equipment',
};

function getDocumentReference(recordRef: string | null, fallbackTitle = ''): string {
  const reference = String(recordRef || '').trim();
  if (reference && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(reference)) return reference;

  const match = fallbackTitle.match(/(?:signature\s+required|document|form)\s*[:#-]\s*(.+)$/i);
  const extracted = match?.[1]?.trim();
  if (extracted && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(extracted)) return extracted;
  return 'No document number';
}

function formatDocumentTitle(tableName: string, recordRef: string | null, fallbackTitle = ''): string {
  const moduleLabel = DOCUMENT_MODULE_LABELS[tableName] || humanize(tableName);
  return `${moduleLabel} : ${getDocumentReference(recordRef, fallbackTitle)}`;
}

function activityReadStorageKey(userId: string): string {
  return `skdesk_activity_read_ids_${userId}`;
}

interface CircularProfileCropDialogProps {
  source: string;
  onCancel: () => void;
  onApply: (file: File) => void;
}

function CircularProfileCropDialog({ source, onCancel, onApply }: CircularProfileCropDialogProps) {
  const viewportSize = 280;
  const outputSize = 640;
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [cropError, setCropError] = useState('');
  const [isCreatingCrop, setIsCreatingCrop] = useState(false);

  const fitScale = imageSize
    ? Math.max(viewportSize / imageSize.width, viewportSize / imageSize.height)
    : 1;
  const renderedWidth = imageSize ? imageSize.width * fitScale * zoom : viewportSize;
  const renderedHeight = imageSize ? imageSize.height * fitScale * zoom : viewportSize;

  const clampOffset = (x: number, y: number, nextZoom = zoom) => {
    if (!imageSize) return { x: 0, y: 0 };
    const width = imageSize.width * fitScale * nextZoom;
    const height = imageSize.height * fitScale * nextZoom;
    const maxX = Math.max(0, (width - viewportSize) / 2);
    const maxY = Math.max(0, (height - viewportSize) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!imageSize) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = clampOffset(
      drag.offsetX + event.clientX - drag.startX,
      drag.offsetY + event.clientY - drag.startY
    );
    setOffset(next);
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const handleZoomChange = (nextZoom: number) => {
    setZoom(nextZoom);
    setOffset((current) => clampOffset(current.x, current.y, nextZoom));
  };

  const createCroppedFile = async () => {
    const image = imageRef.current;
    if (!image || !imageSize || !image.complete || !image.naturalWidth) {
      setCropError('The selected photo has not finished loading. Please try again.');
      return;
    }

    setIsCreatingCrop(true);
    setCropError('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = outputSize;
      canvas.height = outputSize;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Your browser could not prepare the profile photo crop.');

      const outputScale = outputSize / viewportSize;
      const drawWidth = renderedWidth * outputScale;
      const drawHeight = renderedHeight * outputScale;
      const drawX = ((viewportSize - renderedWidth) / 2 + offset.x) * outputScale;
      const drawY = ((viewportSize - renderedHeight) / 2 + offset.y) * outputScale;

      // Save a circular PNG crop with transparent corners. The same 1:1 image
      // can then be reused by the circular avatar throughout SK Desk.
      context.clearRect(0, 0, outputSize, outputSize);
      context.save();
      context.beginPath();
      context.arc(outputSize / 2, outputSize / 2, outputSize / 2, 0, Math.PI * 2);
      context.closePath();
      context.clip();
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
      context.restore();

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error('The profile photo crop could not be created.')), 'image/png');
      });
      onApply(new File([blob], `profile-picture-${Date.now()}.png`, { type: 'image/png' }));
    } catch (error) {
      setCropError(error instanceof Error ? error.message : 'Unable to crop this profile photo.');
    } finally {
      setIsCreatingCrop(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[190] flex items-center justify-center bg-slate-950/65 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Crop profile picture"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Crop profile picture</h3>
            <p className="mt-0.5 text-xs text-slate-500">Move and zoom your photo to fit the circle.</p>
          </div>
          <button type="button" onClick={onCancel} aria-label="Cancel crop" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4 px-5 py-6">
          <div
            className="relative h-[280px] w-[280px] touch-none select-none overflow-hidden rounded-full border-4 border-white bg-slate-100 shadow-[0_0_0_1px_#cbd5e1,0_12px_30px_rgba(15,23,42,0.16)] cursor-grab active:cursor-grabbing"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
          >
            <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              {!imageSize ? 'Loading photo…' : ''}
            </div>
            <img
              ref={imageRef}
              src={source}
              alt="Selected profile crop"
              draggable={false}
              onLoad={(event) => {
                const image = event.currentTarget;
                setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
              onError={() => setCropError('This image could not be opened. Please choose another photo.')}
              className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              style={{
                width: imageSize ? `${renderedWidth}px` : 'auto',
                height: imageSize ? `${renderedHeight}px` : 'auto',
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
                visibility: imageSize ? 'visible' : 'hidden',
              }}
            />
            <div className="pointer-events-none absolute inset-0 rounded-full border border-white/80 shadow-[inset_0_0_0_1px_rgba(15,23,42,0.12)]" />
          </div>

          <div className="w-full max-w-sm">
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-600">
              <span>Zoom</span>
              <span>{Math.round(zoom * 100)}%</span>
            </div>
            <input
              type="range"
              min="1"
              max="3"
              step="0.01"
              value={zoom}
              onChange={(event) => handleZoomChange(Number(event.target.value))}
              disabled={!imageSize}
              className="w-full accent-sky-700"
              aria-label="Zoom profile photo"
            />
            <p className="mt-2 text-center text-[11px] text-slate-500">Drag the photo inside the circle to adjust its position.</p>
          </div>
          {cropError && <p className="w-full rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{cropError}</p>}
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-5 py-3">
          <button type="button" onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }} disabled={!imageSize || isCreatingCrop} className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 disabled:opacity-40">Reset crop</button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onCancel} disabled={isCreatingCrop} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
            <button type="button" onClick={() => void createCroppedFile()} disabled={!imageSize || isCreatingCrop} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50">
              {isCreatingCrop ? <Upload className="h-3.5 w-3.5 animate-pulse" /> : <Camera className="h-3.5 w-3.5" />}
              {isCreatingCrop ? 'Preparing photo…' : 'Use this photo'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AppHeaderActions({ user, profile, onSignOut, onOpenDocumentPreview, darkMode, onToggleDarkMode, mobileProfileRequest }: AppHeaderActionsProps) {
  // The online-users strip is rendered by the application shell. Use delegated
  // pointer handling so it remains draggable without changing each avatar's
  // click action or requiring changes to the shell component.
  useEffect(() => {
    type PresenceDrag = {
      element: HTMLElement;
      pointerId: number;
      startX: number;
      startScrollLeft: number;
      moved: boolean;
    };

    let drag: PresenceDrag | null = null;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const list = target.closest<HTMLElement>('.sk-sidebar-presence-list');
      if (!list) return;
      if (target.closest('input, textarea, select, a, [data-no-drag]')) return;

      drag = {
        element: list,
        pointerId: event.pointerId,
        startX: event.clientX,
        startScrollLeft: list.scrollLeft,
        moved: false,
      };
      list.classList.add('sk-presence-grab-active');
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const deltaX = event.clientX - drag.startX;
      if (Math.abs(deltaX) > 4) drag.moved = true;
      if (!drag.moved) return;
      drag.element.scrollLeft = drag.startScrollLeft - deltaX;
      event.preventDefault();
    };

    const finishDrag = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const element = drag.element;
      const wasMoved = drag.moved;
      element.classList.remove('sk-presence-grab-active');
      drag = null;

      if (wasMoved) {
        element.dataset.skPresenceDragged = 'true';
        window.setTimeout(() => {
          delete element.dataset.skPresenceDragged;
        }, 0);
      }
    };

    const preventAccidentalClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const list = target.closest<HTMLElement>('.sk-sidebar-presence-list');
      if (list?.dataset.skPresenceDragged === 'true') {
        event.preventDefault();
        event.stopPropagation();
        delete list.dataset.skPresenceDragged;
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    document.addEventListener('click', preventAccidentalClick, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      document.removeEventListener('click', preventAccidentalClick, true);
    };
  }, []);

  const userId = user?.id || '';
  const [localIsDarkMode, setLocalIsDarkMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = window.localStorage.getItem('skdesk-theme');
      return saved ? saved === 'dark' : document.documentElement.classList.contains('sk-dark-mode');
    } catch {
      return document.documentElement.classList.contains('sk-dark-mode');
    }
  });
  const isDarkMode = darkMode ?? localIsDarkMode;
  const toggleDarkMode = onToggleDarkMode ?? (() => setLocalIsDarkMode((current) => !current));

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('sk-dark-mode', isDarkMode);
    root.dataset.theme = isDarkMode ? 'dark' : 'light';
    try {
      window.localStorage.setItem('skdesk-theme', isDarkMode ? 'dark' : 'light');
    } catch {
      // Keep the selected theme for this session if browser storage is unavailable.
    }
  }, [isDarkMode]);
  const [openMenu, setOpenMenu] = useState<'notifications' | 'account' | null>(null);
  const [notificationTab, setNotificationTab] = useState<'pending' | 'signed' | 'activity'>('activity');
  const [activities, setActivities] = useState<HeaderActivity[]>([]);
  const [pendingForms, setPendingForms] = useState<PendingFormNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [viewedActivityIds, setViewedActivityIds] = useState<Set<string>>(new Set());
  const [pendingSignConfirmation, setPendingSignConfirmation] = useState<PendingFormNotification | null>(null);
  const [isMarkingSigned, setIsMarkingSigned] = useState(false);

  const [profileOpen, setProfileOpen] = useState(false);
  const [profileCropSource, setProfileCropSource] = useState('');
  const [hasProfileRow, setHasProfileRow] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileNotice, setProfileNotice] = useState('');
  const [profileName, setProfileName] = useState(
    String(profile?.full_name || user?.user_metadata?.full_name || user?.email || 'SK Official')
  );
  const [profilePosition, setProfilePosition] = useState(
    String(profile?.position || user?.user_metadata?.position || '')
  );
  const [avatarUrl, setAvatarUrl] = useState(
    String(profile?.avatar_url || user?.user_metadata?.avatar_url || '')
  );

  const initials = useMemo(
    () => profileName.split(/[\s@._-]+/).filter(Boolean).slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '').join('') || 'SK',
    [profileName]
  );

  const loadHeaderData = useCallback(async () => {
    if (!userId) return;
    setNotificationsLoading(true);
    setNotificationError('');
    const db = supabase as any;
    try {
      const [activityResult, pendingResult] = await Promise.all([
        db.from('audit_log')
          .select('id, action, table_name, record_id, record_ref, metadata, actor_id, actor_name, actor_position, created_at')
          .order('created_at', { ascending: false })
          .limit(60),
        db.from('skdesk_notifications')
          .select('id, title, message, table_name, record_id, record_ref, status, read_at, created_at')
          .eq('recipient_id', userId)
          .eq('notification_type', 'signature_required')
          .in('status', ['pending', 'signed'])
          .order('created_at', { ascending: false })
          .limit(60),
      ]);
      if (activityResult.error) throw activityResult.error;
      if (pendingResult.error) throw pendingResult.error;

      const rawActivityRows = (activityResult.data || []) as HeaderActivity[];
      const rawPendingRows = (pendingResult.data || []) as PendingFormNotification[];
      const latestByRecord = new Map<string, HeaderActivity>();
      for (const row of rawActivityRows) {
        if (['profiles', 'header_info'].includes(row.table_name)) continue;

        const changedFields = Array.isArray(row.metadata?.changed_fields)
          ? row.metadata?.changed_fields.map((field) => String(field))
          : [];
        const isUsageCounterOnlyUpdate =
          row.action === 'UPDATE' &&
          changedFields.length > 0 &&
          changedFields.every((field) => field === 'print_count' || field === 'download_count');
        if (isUsageCounterOnlyUpdate) continue;

        const key = `${row.table_name}:${row.record_id}`;
        if (!latestByRecord.has(key)) latestByRecord.set(key, row);
      }

      // Some database audit triggers write a generic UPDATE event without
      // archive metadata. Check the source row's is_archived flag so an
      // archived document is never presented as merely Updated.
      const archivedRecordKeys = new Set<string>();
      const rowsByTableForArchiveCheck = new Map<string, HeaderActivity[]>();
      for (const row of latestByRecord.values()) {
        if (['profiles', 'header_info'].includes(row.table_name) || isArchivedActivity(row)) continue;
        const group = rowsByTableForArchiveCheck.get(row.table_name) ?? [];
        group.push(row);
        rowsByTableForArchiveCheck.set(row.table_name, group);
      }
      await Promise.all(Array.from(rowsByTableForArchiveCheck.entries()).map(async ([tableName, tableRows]) => {
        try {
          const ids = tableRows.map((row) => row.record_id).filter(Boolean);
          if (!ids.length) return;
          const { data: archivedRows, error: archiveCheckError } = await db.from(tableName)
            .select('id, is_archived')
            .in('id', ids)
            .eq('is_archived', true);
          if (archiveCheckError) return;
          for (const record of archivedRows ?? []) {
            archivedRecordKeys.add(`${tableName}:${String(record.id)}`);
          }
        } catch {
          // Older/non-archivable tables may not have an is_archived column.
        }
      }));

      const normalizedLatestRows = Array.from(latestByRecord.values()).map((row) => {
        if (!archivedRecordKeys.has(`${row.table_name}:${row.record_id}`)) return row;
        return {
          ...row,
          metadata: {
            ...(row.metadata ?? {}),
            event_type: 'ARCHIVED',
            action: 'ARCHIVED',
            is_archived: true,
          },
        };
      });

      // Notifications do not contain creator fields. Resolve the original
      // INSERT actor by matching each record to its audit_log entry.
      const visibleActivityRows = normalizedLatestRows.slice(0, 12);
      const recordKeys = new Set<string>();
      const recordIds = new Set<string>();
      for (const row of [...visibleActivityRows, ...rawPendingRows]) {
        if (!row.record_id || !row.table_name) continue;
        recordKeys.add(`${row.table_name}:${row.record_id}`);
        recordIds.add(row.record_id);
      }

      const creatorByRecord = new Map<string, { name: string; position: string }>();
      if (recordIds.size) {
        try {
          const creatorResult = await db.from('audit_log')
            .select('table_name, record_id, action, actor_name, actor_position, created_at')
            .in('record_id', Array.from(recordIds))
            .eq('action', 'INSERT')
            .order('created_at', { ascending: true });
          if (!creatorResult.error) {
            for (const creator of (creatorResult.data || []) as Array<{
              table_name: string; record_id: string; actor_name: string | null; actor_position: string | null;
            }>) {
              const key = `${creator.table_name}:${creator.record_id}`;
              if (!recordKeys.has(key) || creatorByRecord.has(key)) continue;
              if (creator.actor_name?.trim()) {
                creatorByRecord.set(key, {
                  name: creator.actor_name.trim(),
                  position: String(creator.actor_position || '').trim(),
                });
              }
            }
          } else {
            console.warn('Could not resolve original notification creators:', creatorResult.error);
          }
        } catch (creatorError) {
          console.warn('Could not resolve original notification creators:', creatorError);
        }
      }

      // For older records without an INSERT audit row, fall back to the
      // actor on the available event instead of showing a blank byline.
      for (const row of [...visibleActivityRows, ...rawActivityRows]) {
        if (row.action !== 'INSERT') continue;
        const key = `${row.table_name}:${row.record_id}`;
        if (!creatorByRecord.has(key) && row.actor_name?.trim()) {
          creatorByRecord.set(key, {
            name: row.actor_name.trim(),
            position: String(row.actor_position || '').trim(),
          });
        }
      }

      setActivities(visibleActivityRows.map((row) => {
        const creator = creatorByRecord.get(`${row.table_name}:${row.record_id}`);
        return { ...row, creator_name: creator?.name || null, creator_position: creator?.position || null };
      }));
      setPendingForms(rawPendingRows.map((row) => {
        const creator = creatorByRecord.get(`${row.table_name}:${row.record_id}`);
        return { ...row, creator_name: creator?.name || null, creator_position: creator?.position || null };
      }));
    } catch (error) {
      console.error('Unable to load header notifications:', error);
      setNotificationError(error instanceof Error ? error.message : 'Notifications could not be loaded.');
    } finally {
      setNotificationsLoading(false);
    }
  }, [userId]);

  const loadProfile = useCallback(async () => {
    if (!userId) return;
    setProfileError('');
    const db = supabase as any;
    try {
      let profileRow: Record<string, unknown> | null = null;
      const profileResult = await db.from('profiles')
        .select('id, full_name, position, avatar_url')
        .eq('id', userId)
        .maybeSingle();

      if (profileResult.error) {
        // Keep profile-photo editing available if the avatar column migration has not run yet.
        const fallback = await db.from('profiles')
          .select('id, full_name, position')
          .eq('id', userId)
          .maybeSingle();
        if (fallback.error) throw fallback.error;
        profileRow = fallback.data as Record<string, unknown> | null;
      } else {
        profileRow = profileResult.data as Record<string, unknown> | null;
      }

      setHasProfileRow(Boolean(profileRow));
      setProfileName(String(profileRow?.full_name || user?.user_metadata?.full_name || user?.email || 'SK Official'));
      setProfilePosition(String(profileRow?.position || user?.user_metadata?.position || ''));
      setAvatarUrl(String(profileRow?.avatar_url || user?.user_metadata?.avatar_url || ''));
    } catch (error) {
      console.error('Unable to load profile media:', error);
      setProfileError(error instanceof Error ? error.message : 'Unable to load your profile.');
    }
  }, [userId, user?.email, user?.user_metadata?.full_name, user?.user_metadata?.position, user?.user_metadata?.avatar_url]);

  useEffect(() => {
    if (!userId) return;
    try {
      const saved = window.localStorage.getItem(activityReadStorageKey(userId));
      const parsed = saved ? JSON.parse(saved) : [];
      setViewedActivityIds(new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []));
    } catch {
      setViewedActivityIds(new Set());
    }
    void loadHeaderData();
    void loadProfile();

    const channel = supabase
      .channel(`skdesk-header-${userId}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'skdesk_notifications',
        filter: `recipient_id=eq.${userId}`,
      }, () => void loadHeaderData())
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'audit_log',
      }, () => void loadHeaderData())
      .subscribe();

    return () => { void supabase.removeChannel(channel); };
  }, [userId, loadHeaderData, loadProfile]);

  const unreadActivityCount = activities.filter((entry) => !viewedActivityIds.has(entry.id)).length;
  const pendingCount = pendingForms.filter((item) => item.status === 'pending').length;
  const signedCount = pendingForms.filter((item) => item.status === 'signed').length;
  const unreadSignatureCount = pendingForms.filter((item) => !item.read_at && ['pending', 'signed'].includes(item.status)).length;
  const unreadCount = unreadSignatureCount + unreadActivityCount;

  const openNotifications = () => {
    const nextOpen = openMenu !== 'notifications';
    setOpenMenu(nextOpen ? 'notifications' : null);
  };

  const markNotificationViewed = async (notification: PendingFormNotification) => {
    if (notification.read_at || !userId) return;
    const now = new Date().toISOString();
    setPendingForms((current) => current.map((item) => item.id === notification.id ? { ...item, read_at: now } : item));
    try {
      const db = supabase as any;
      const { error } = await db.from('skdesk_notifications')
        .update({ read_at: now })
        .eq('id', notification.id)
        .eq('recipient_id', userId)
        .is('read_at', null);
      if (error) throw error;
    } catch (error) {
      console.error('Unable to mark the signature notification as viewed:', error);
      setNotificationError(error instanceof Error ? error.message : 'Could not update notification read status.');
    }
  };

  const markActivityViewed = (activity: HeaderActivity) => {
    setViewedActivityIds((previous) => {
      if (previous.has(activity.id)) return previous;
      const next = new Set(previous);
      next.add(activity.id);
      try {
        window.localStorage.setItem(activityReadStorageKey(userId), JSON.stringify(Array.from(next)));
      } catch {
        // Read highlighting remains available for this session if storage is unavailable.
      }
      return next;
    });
  };

  const markAllNotificationsRead = async () => {
    if (!userId || unreadCount === 0) return;

    const now = new Date().toISOString();
    setNotificationError('');

    // Activity reads are per-user and remain local, matching the existing
    // individual activity-view behavior.
    const allActivityIds = activities.map((entry) => entry.id);
    setViewedActivityIds((previous) => {
      const next = new Set(previous);
      allActivityIds.forEach((id) => next.add(id));
      try {
        window.localStorage.setItem(activityReadStorageKey(userId), JSON.stringify(Array.from(next)));
      } catch {
        // Continue with the in-memory state if browser storage is unavailable.
      }
      return next;
    });

    try {
      const db = supabase as any;
      const { error } = await db.from('skdesk_notifications')
        .update({ read_at: now })
        .eq('recipient_id', userId)
        .in('status', ['pending', 'signed'])
        .is('read_at', null);
      if (error) throw error;

      setPendingForms((current) =>
        current.map((item) =>
          ['pending', 'signed'].includes(item.status) && !item.read_at
            ? { ...item, read_at: now }
            : item
        )
      );
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : 'Could not mark all signature notifications as read.');
    }
  };

  const visibleSignatureForms = pendingForms.filter((item) =>
    notificationTab === 'pending' ? item.status === 'pending' : item.status === 'signed'
  );

  const markAsSigned = async (notification: PendingFormNotification) => {
    setIsMarkingSigned(true);
    setNotificationError('');
    try {
      const db = supabase as any;
      const { error } = await db.from('skdesk_notifications')
        .update({ status: 'signed', read_at: notification.read_at || new Date().toISOString(), completed_at: new Date().toISOString() })
        .eq('id', notification.id)
        .eq('recipient_id', userId)
        .eq('status', 'pending');
      if (error) throw error;
      setPendingSignConfirmation(null);
      await loadHeaderData();
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : 'Could not mark this form as signed.');
    } finally {
      setIsMarkingSigned(false);
    }
  };

  const uploadProfilePicture = async (file: File) => {
    if (!userId) throw new Error('You must be signed in to update your profile picture.');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPG, or WEBP image.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Profile picture must be 5 MB or smaller.');
    setProfileSaving(true);
    setProfileError('');
    setProfileNotice('');
    try {
      const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
      const objectPath = `${userId}/avatar-${Date.now()}.${extension}`;
      const db = supabase as any;
      const { error: uploadError } = await db.storage.from('skdesk-profile-photos')
        .upload(objectPath, file, { contentType: file.type, cacheControl: '3600', upsert: false });
      if (uploadError) throw uploadError;
      const publicUrl = db.storage.from('skdesk-profile-photos').getPublicUrl(objectPath).data.publicUrl;
      const { error: authError } = await supabase.auth.updateUser({ data: { avatar_url: publicUrl } });
      if (authError) throw authError;
      if (hasProfileRow) {
        const { error } = await db.from('profiles').update({ avatar_url: publicUrl, updated_at: new Date().toISOString() }).eq('id', userId);
        if (error) throw error;
      }
      setAvatarUrl(publicUrl);
      setProfileNotice('Profile picture updated.');
      window.dispatchEvent(new CustomEvent('skdesk:profiles-updated'));
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'Profile picture upload failed.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setProfileError('Choose a PNG, JPG, or WEBP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setProfileError('Profile picture must be 5 MB or smaller.');
      return;
    }

    setProfileError('');
    setProfileNotice('');
    setProfileCropSource(URL.createObjectURL(file));
  };

  const cancelProfileCrop = () => {
    if (profileCropSource) URL.revokeObjectURL(profileCropSource);
    setProfileCropSource('');
  };

  const applyProfileCrop = (croppedFile: File) => {
    cancelProfileCrop();
    void uploadProfilePicture(croppedFile);
  };

  const removeProfilePicture = async () => {
    if (!userId || !avatarUrl || profileSaving) return;
    setProfileSaving(true);
    setProfileError('');
    setProfileNotice('');
    try {
      const db = supabase as any;
      const { error: profileErrorResult } = await db.from('profiles')
        .update({ avatar_url: null, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (profileErrorResult) throw profileErrorResult;

      const { error: authError } = await supabase.auth.updateUser({ data: { avatar_url: null } });
      if (authError) throw authError;

      // Remove the old public object when its URL points to the profile-photo bucket.
      const marker = '/storage/v1/object/public/skdesk-profile-photos/';
      const markerIndex = avatarUrl.indexOf(marker);
      if (markerIndex >= 0) {
        const objectPath = decodeURIComponent(avatarUrl.slice(markerIndex + marker.length).split('?')[0]);
        if (objectPath) {
          const { error: storageError } = await db.storage.from('skdesk-profile-photos').remove([objectPath]);
          if (storageError) console.warn('Profile photo reference was cleared, but the old storage object could not be removed:', storageError);
        }
      }

      setAvatarUrl('');
      setProfileNotice('Profile picture removed.');
      window.dispatchEvent(new CustomEvent('skdesk:profiles-updated'));
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'Unable to remove your profile picture.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleOpenProfile = () => {
    setOpenMenu(null);
    setProfileNotice('');
    setProfileError('');
    setProfileOpen(true);
    void loadProfile();
  };

  const lastMobileProfileRequest = useRef(mobileProfileRequest ?? 0);
  useEffect(() => {
    const request = mobileProfileRequest ?? 0;
    if (request !== lastMobileProfileRequest.current) {
      lastMobileProfileRequest.current = request;
      handleOpenProfile();
    }
  }, [mobileProfileRequest]);

  return (
    <div className="no-print flex shrink-0 items-center gap-2">
      <button
        type="button"
        onClick={toggleDarkMode}
        aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        aria-pressed={isDarkMode}
        title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        className="sk-theme-toggle inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
      >
        {isDarkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>
      <div className="relative">
        <button
          type="button"
          onClick={() => void openNotifications()}
          aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
          aria-expanded={openMenu === 'notifications'}
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50"
        >
          {unreadCount > 0 ? <BellRing className="h-4 w-4 text-sky-700" /> : <Bell className="h-4 w-4" />}
          {unreadCount > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unreadCount > 99 ? '99+' : unreadCount}</span>}
        </button>

        {openMenu === 'notifications' && (
          <div className="sk-notification-panel absolute right-0 top-11 z-[130] w-[min(94vw,420px)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">Notifications</h3>
                <p className="text-[10px] text-slate-500">Signature requests and recent system activity</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadHeaderData()}
                  disabled={notificationsLoading}
                  aria-label="Refresh notifications"
                  title="Refresh notifications"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${notificationsLoading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => void markAllNotificationsRead()}
                  disabled={unreadCount === 0}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Check className="h-3 w-3" />
                  Mark all as read
                </button>
                <button type="button" onClick={() => setOpenMenu(null)} aria-label="Close notifications" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="flex border-b border-slate-100 px-3 pt-2">
              <button type="button" onClick={() => setNotificationTab('activity')} className={`rounded-t-lg px-3 py-2 text-xs font-semibold ${notificationTab === 'activity' ? 'border-b-2 border-sky-600 text-sky-800' : 'text-slate-500 hover:text-slate-800'}`}>Activity</button>
              <button type="button" onClick={() => setNotificationTab('pending')} className={`rounded-t-lg px-3 py-2 text-xs font-semibold ${notificationTab === 'pending' ? 'border-b-2 border-sky-600 text-sky-800' : 'text-slate-500 hover:text-slate-800'}`}>
                Pending Forms {pendingCount > 0 && <span className="ml-1 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] text-rose-700">{pendingCount}</span>}
              </button>
              <button type="button" onClick={() => setNotificationTab('signed')} className={`rounded-t-lg px-3 py-2 text-xs font-semibold ${notificationTab === 'signed' ? 'border-b-2 border-sky-600 text-sky-800' : 'text-slate-500 hover:text-slate-800'}`}>
                Signed {signedCount > 0 && <span className="ml-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-800">{signedCount}</span>}
              </button>
            </div>
            {notificationError && <p className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-[10px] text-amber-800">{notificationError}</p>}
            <div className="max-h-[430px] overflow-y-auto">
              {notificationsLoading ? (
                <div className="flex items-center justify-center gap-2 px-4 py-10 text-xs text-slate-500"><Clock3 className="h-4 w-4 animate-pulse" />Loading notifications...</div>
              ) : notificationTab === 'pending' || notificationTab === 'signed' ? (
                visibleSignatureForms.length ? visibleSignatureForms.map((item) => {
                  const isUnread = !item.read_at;
                  const displayTitle = formatDocumentTitle(item.table_name, item.record_ref, item.title);
                  return (
                    <div
                      key={item.id}
                      data-unread={isUnread ? 'true' : 'false'}
                      className={`sk-notification-card border-b border-slate-100 px-4 py-3 ${isUnread ? 'border-l-4 border-l-sky-500 bg-sky-50/80' : 'bg-white'}`}
                    >
                      <div className="flex items-start gap-2.5">
                        <span className={`mt-0.5 rounded-lg p-2 ${item.status === 'signed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}><FileSignature className="h-4 w-4" /></span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-semibold text-slate-900">{displayTitle}</p>
                            {isUnread && <span className="rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-bold text-white">NEW</span>}
                            <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${item.status === 'signed' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{item.status === 'signed' ? 'Signed' : 'Pending signature'}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">{item.message}</p>
                          <p className="mt-1 text-[10px] font-medium text-slate-500">Created by: {item.creator_name || 'Creator name unavailable'}{item.creator_position ? ` · ${item.creator_position}` : ''}</p>
                          <p className="mt-0.5 text-[10px] text-slate-400">{formatTime(item.created_at)}</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" onClick={() => { void markNotificationViewed(item); setOpenMenu(null); onOpenDocumentPreview({ tableName: item.table_name, recordId: item.record_id, recordRef: item.record_ref, title: displayTitle }); }} className="rounded-md bg-sky-700 px-2.5 py-1.5 text-[10px] font-semibold text-white hover:bg-sky-800">View document</button>
                            {item.status === 'pending' && <button type="button" onClick={() => { setOpenMenu(null); setPendingSignConfirmation(item); }} className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"><Check className="h-3 w-3" /> Mark signed</button>}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                }) : <div className="px-4 py-10 text-center text-xs text-slate-500">{notificationTab === 'signed' ? 'No signed forms yet.' : 'You have no pending forms to sign.'}</div>
              ) : (
                activities.length ? activities.map((item) => {
                  const isUnread = !viewedActivityIds.has(item.id);
                  const displayTitle = formatDocumentTitle(item.table_name, item.record_ref, String(item.metadata?.title || ''));
                  return (
                    <button key={item.id} type="button" onClick={() => { markActivityViewed(item); setOpenMenu(null); onOpenDocumentPreview({
                      tableName: item.table_name,
                      recordId: item.record_id,
                      recordRef: item.record_ref,
                      title: displayTitle,
                      action: item.action,
                      metadata: item.metadata,
                      actorName: item.actor_name,
                      actorPosition: item.actor_position,
                      activityAt: item.created_at,
                    }); }} data-unread={isUnread ? 'true' : 'false'}
                    className={`sk-notification-card flex w-full items-start gap-3 border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50 ${isUnread ? 'border-l-4 border-l-sky-500 bg-sky-50/80' : 'bg-white'}`}>
                      <span className={`mt-0.5 rounded-lg p-2 ${isArchivedActivity(item) ? 'bg-amber-50 text-amber-700' : item.action === 'INSERT' ? 'bg-emerald-50 text-emerald-700' : item.action === 'UPDATE' ? 'bg-sky-50 text-sky-700' : 'bg-rose-50 text-rose-700'}`}>{isArchivedActivity(item) ? <Archive className="h-4 w-4" /> : <FileSignature className="h-4 w-4" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-800">
                          {displayTitle}
                          {isUnread && <span className="rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-bold text-white">NEW</span>}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-slate-600">{actionText(item)} · {String(item.metadata?.title || 'Document record')}</span>
                        <span className="mt-1 block text-[10px] font-medium text-slate-500">{isArchivedActivity(item) ? `Archived by: ${item.actor_name || 'User unavailable'}${item.actor_position ? ` · ${item.actor_position}` : ''}` : `Created by: ${item.creator_name || 'Creator name unavailable'}${item.creator_position ? ` · ${item.creator_position}` : ''}`}</span>
                        {item.action === 'UPDATE' && !isArchivedActivity(item) && item.actor_name?.trim() && (
                          <span className="mt-0.5 block truncate text-[10px] font-medium text-slate-500" title={`Edited by: ${item.actor_name.trim()}${item.actor_position ? ` · ${item.actor_position}` : ''} · ${formatTime(item.created_at)}`}>{`Edited by: ${item.actor_name.trim()}${item.actor_position ? ` · ${item.actor_position}` : ''} · ${formatTime(item.created_at)}`}</span>
                        )}
                        <span className="mt-0.5 block text-[10px] text-slate-400">{formatTime(item.created_at)}</span>
                      </span>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-300" />
                    </button>
                  );
                }) : <div className="px-4 py-10 text-center text-xs text-slate-500">No recent activity.</div>
              )}
            </div>
            <div className="flex items-center justify-between bg-slate-50 px-4 py-2.5">
              <span className="text-[10px] text-slate-500">{pendingCount} pending · {signedCount} signed · {unreadCount} unread</span>
            </div>
          </div>
        )}
      </div>

      <div className="sk-header-account relative">
        <button type="button" onClick={() => setOpenMenu(openMenu === 'account' ? null : 'account')} aria-expanded={openMenu === 'account'} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white py-1 pl-1 pr-2.5 shadow-sm hover:bg-slate-50">
          {avatarUrl ? <img src={avatarUrl} alt="Profile" className="h-7 w-7 rounded-full border border-slate-200 object-cover" /> : <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-100 text-sky-800"><UserRound className="h-4 w-4" /></span>}
          <span className="hidden max-w-[140px] truncate text-xs font-semibold text-slate-700 sm:inline">{profileName}</span>
          <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
        </button>
        {openMenu === 'account' && (
          <div className="absolute right-0 top-11 z-[130] w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
            <div className="border-b border-slate-100 px-3 py-2.5"><p className="truncate text-xs font-semibold text-slate-900">{profileName}</p><p className="truncate text-[10px] text-slate-500">{profilePosition || user?.email || 'SK Official'}</p></div>
            <button type="button" onClick={handleOpenProfile} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs text-slate-700 hover:bg-slate-50"><UserRound className="h-4 w-4 text-slate-400" />My Profile</button>
            <button type="button" onClick={() => { setOpenMenu(null); void onSignOut(); }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-semibold text-rose-700 hover:bg-rose-50"><LogOut className="h-4 w-4" />Sign out</button>
          </div>
        )}
      </div>

      {profileOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/50 p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="Profile settings" onMouseDown={(event) => { if (event.target === event.currentTarget) setProfileOpen(false); }}>
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">My Profile</h3>
                <p className="mt-0.5 text-[11px] text-slate-500">Manage your profile picture.</p>
              </div>
              <button type="button" onClick={() => setProfileOpen(false)} aria-label="Close profile settings" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-4 p-5">
              {profileError && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{profileError}</div>}
              {profileNotice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{profileNotice}</div>}
              <div className="flex flex-col items-center text-center">
                {avatarUrl
                  ? <img src={avatarUrl} alt="Your profile" className="h-32 w-32 rounded-full border border-slate-200 bg-slate-50 object-cover shadow-sm" />
                  : <div className="flex h-32 w-32 items-center justify-center rounded-full border border-slate-200 bg-sky-50 text-3xl font-semibold text-sky-800 shadow-sm">{initials}</div>}
                <p className="mt-4 max-w-full text-base font-bold text-slate-900">{profileName}</p>
                <p className="mt-1 text-sm text-slate-500">{profilePosition || 'SK Official'}</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                    <Camera className="h-4 w-4" />Change profile picture
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={profileSaving} onChange={handleFileChange} />
                  </label>
                  <button type="button" onClick={() => void removeProfilePicture()} disabled={!avatarUrl || profileSaving} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40">
                    <X className="h-4 w-4" />Remove
                  </button>
                </div>
                <p className="mt-3 text-[10px] text-slate-400">PNG, JPG, or WEBP · maximum 5 MB</p>
                {profileSaving && <div className="mt-3 flex items-center gap-2 text-xs font-medium text-sky-700"><Upload className="h-4 w-4 animate-pulse" />Saving changes...</div>}
              </div>
            </div>
            <div className="flex justify-end border-t border-slate-100 bg-slate-50 px-5 py-3"><button type="button" onClick={() => setProfileOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Done</button></div>
          </div>
        </div>
      )}


      {profileCropSource && (
        <CircularProfileCropDialog
          source={profileCropSource}
          onCancel={cancelProfileCrop}
          onApply={applyProfileCrop}
        />
      )}

      <SaveConfirmModal
        open={Boolean(pendingSignConfirmation)}
        docLabel="Signature"
        recordTitle={pendingSignConfirmation?.title || 'Pending document'}
        finalIdPreview={pendingSignConfirmation?.record_ref || undefined}
        isSaving={isMarkingSigned}
        heading="Confirm Mark as Signed"
        question={<>Confirm that you have signed <strong className="text-slate-900">{pendingSignConfirmation?.title || 'this document'}</strong>{pendingSignConfirmation?.record_ref ? ` (${pendingSignConfirmation.record_ref})` : ''}? This will remove it from Pending Forms.</>}
        confirmLabel="Yes, mark signed"
        onCancel={() => { if (!isMarkingSigned) setPendingSignConfirmation(null); }}
        onConfirm={() => { if (pendingSignConfirmation) void markAsSigned(pendingSignConfirmation); }}
      />

    </div>
  );
}