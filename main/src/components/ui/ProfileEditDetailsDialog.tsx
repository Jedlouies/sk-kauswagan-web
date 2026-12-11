import { useEffect } from 'react';
import { X } from 'lucide-react';

/**
 * Minimal shape of a System Action Log entry needed to describe a profile edit.
 * Compatible with the Dashboard's ActionLogEntry / audit_log rows.
 */
export interface ProfileEditLogEntry {
  id?: string;
  action: string;
  table_name: string;
  record_id?: string;
  actor_id?: string | null;
  actor_name: string | null;
  actor_position: string | null;
  created_at: string;
  title?: string;
  metadata: Record<string, unknown> | null;
}

export interface ProfileFieldChange {
  key: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
}

// Fields an administrator can change on a profile, in display order.
const PROFILE_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'full_name', label: 'Full Name' },
  { key: 'position', label: 'Position' },
  { key: 'committee', label: 'Committee' },
  { key: 'contact_number', label: 'Contact Number' },
  { key: 'is_active', label: 'Account Status' },
  { key: 'avatar_url', label: 'Profile Photo' },
  { key: 'signature_url', label: 'Signature' },
];

// Written by the presence heartbeat; never a user-made profile edit.
const PRESENCE_ONLY_FIELDS = new Set(['last_seen_at', 'online_session_started_at', 'updated_at']);
const IMAGE_FIELDS = new Set(['avatar_url', 'signature_url']);
// Never shown, even if a future audit payload happens to contain them.
const SENSITIVE_KEY = /pass(word)?|token|secret|credential|api[_-]?key|auth|otp|hash|salt/i;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function changedFieldNames(metadata: Record<string, unknown> | null | undefined): string[] {
  const raw = metadata?.changed_fields;
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
}

function labelize(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** True for an UPDATE on public.profiles that is a real profile edit. */
export function isProfileEditEntry(
  entry: Pick<ProfileEditLogEntry, 'action' | 'table_name' | 'metadata'>
): boolean {
  if (entry.table_name !== 'profiles' || entry.action !== 'UPDATE') return false;
  const fields = changedFieldNames(entry.metadata);
  // Older rows without changed_fields are kept (shown with whatever they hold).
  return fields.length === 0 || fields.some((field) => !PRESENCE_ONLY_FIELDS.has(field));
}

/**
 * Heartbeat-only UPDATE rows written by the old audit trigger every ~30s.
 * They are not profile edits and would bury real ones in the log.
 */
export function isPresenceOnlyProfileUpdate(
  entry: Pick<ProfileEditLogEntry, 'action' | 'table_name' | 'metadata'>
): boolean {
  if (entry.table_name !== 'profiles' || entry.action !== 'UPDATE') return false;
  const fields = changedFieldNames(entry.metadata);
  return fields.length > 0 && fields.every((field) => PRESENCE_ONLY_FIELDS.has(field));
}

function displayValue(key: string, value: unknown): string {
  if (key === 'is_active') {
    if (value === true) return 'Active';
    if (value === false) return 'Inactive';
    return '—';
  }
  if (IMAGE_FIELDS.has(key)) {
    return typeof value === 'string' && value.trim() ? 'Image on file' : 'None';
  }
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  return String(value);
}

export function getProfileEditTargetName(entry: ProfileEditLogEntry): string {
  const changes = asRecord(entry.metadata?.changes);
  const newName = asRecord(changes?.new)?.full_name;
  if (typeof newName === 'string' && newName.trim()) return newName.trim();
  const metadataTitle = entry.metadata?.title;
  if (typeof metadataTitle === 'string' && metadataTitle.trim()) return metadataTitle.trim();
  return entry.title?.trim() || 'Unknown user';
}

/** Builds the before/after list. Unchanged fields are included and flagged. */
export function buildProfileFieldChanges(metadata: Record<string, unknown> | null | undefined): {
  fields: ProfileFieldChange[];
  hasValues: boolean;
} {
  const changes = asRecord(metadata?.changes);
  const oldValues = asRecord(changes?.old);
  const newValues = asRecord(changes?.new);
  const changedNames = new Set(changedFieldNames(metadata));
  const hasValues = Boolean(oldValues || newValues);

  const fields: ProfileFieldChange[] = [];

  for (const { key, label } of PROFILE_FIELDS) {
    if (SENSITIVE_KEY.test(key)) continue;
    const beforeRaw = oldValues?.[key];
    const afterRaw = newValues?.[key];
    const before = displayValue(key, beforeRaw);
    const after = displayValue(key, afterRaw);
    const changed = hasValues
      ? JSON.stringify(beforeRaw ?? null) !== JSON.stringify(afterRaw ?? null)
      : changedNames.has(key);
    // Values are only meaningful when the audit row carried them.
    if (!hasValues && !changed) continue;
    fields.push({
      key,
      label,
      before: hasValues ? before : 'Not recorded',
      after: hasValues ? after : 'Not recorded',
      changed,
    });
  }

  // Changed columns outside the known list (never sensitive or presence ones).
  for (const name of changedNames) {
    if (PROFILE_FIELDS.some((field) => field.key === name)) continue;
    if (PRESENCE_ONLY_FIELDS.has(name) || SENSITIVE_KEY.test(name)) continue;
    fields.push({ key: name, label: labelize(name), before: 'Not recorded', after: 'Not recorded', changed: true });
  }

  return { fields, hasValues };
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

interface Props {
  open: boolean;
  entry: ProfileEditLogEntry | null;
  onClose: () => void;
}

export function ProfileEditDetailsDialog({ open, entry, onClose }: Props) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !entry) return null;

  const { fields, hasValues } = buildProfileFieldChanges(entry.metadata);
  const changedCount = fields.filter((field) => field.changed).length;
  const targetName = getProfileEditTargetName(entry);
  const oldName = asRecord(asRecord(entry.metadata?.changes)?.old)?.full_name;
  const renamedFrom = typeof oldName === 'string' && oldName.trim() && oldName.trim() !== targetName ? oldName.trim() : '';
  const selfEdit = Boolean(entry.actor_id && entry.record_id && entry.actor_id === entry.record_id);

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-[2147483647] flex items-center justify-center bg-slate-950/65 p-3 sm:p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Profile edit details"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900">Profile Edit Details</h2>
            <p className="truncate text-xs text-slate-500">
              {changedCount} {changedCount === 1 ? 'field' : 'fields'} changed · {formatDateTime(entry.created_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile edit details"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 sm:p-5">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Edited by</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-slate-900">{entry.actor_name?.trim() || 'Unknown user'}</dd>
              {entry.actor_position && <dd className="break-words text-[11px] text-slate-500">{entry.actor_position}</dd>}
              {selfEdit && <dd className="mt-1 text-[10px] font-medium text-slate-500">Edited their own profile</dd>}
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Profile edited</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-slate-900">{targetName}</dd>
              {renamedFrom && <dd className="break-words text-[11px] text-slate-500">Previously {renamedFrom}</dd>}
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Date and time</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-900">{formatDateTime(entry.created_at)}</dd>
            </div>
          </dl>

          {fields.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">
              No field details were recorded for this entry.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[520px] border-collapse text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold">Field</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Previous value</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Updated value</th>
                    <th className="px-3 py-2.5 text-center font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {fields.map((field) => (
                    <tr key={field.key} className={field.changed ? 'bg-amber-50/60' : 'text-slate-500'}>
                      <td className="px-3 py-2.5 align-top font-semibold text-slate-800">{field.label}</td>
                      <td className={`break-words px-3 py-2.5 align-top ${field.changed ? 'text-rose-700 line-through decoration-rose-300' : ''}`}>
                        {field.before}
                      </td>
                      <td className={`break-words px-3 py-2.5 align-top ${field.changed ? 'font-semibold text-emerald-700' : ''}`}>
                        {field.after}
                      </td>
                      <td className="px-3 py-2.5 text-center align-top">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            field.changed ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {field.changed ? 'Modified' : 'Unchanged'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!hasValues && fields.length > 0 && (
            <p className="text-[11px] text-slate-500">
              This entry was recorded before value tracking was enabled, so only the names of the changed fields are available.
            </p>
          )}
        </div>

        <footer className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
        </footer>
      </section>
    </div>
  );
}
