import { useState, useEffect, useCallback, FormEvent } from 'react';
import {
  UserPlus,
  Pencil,
  Trash2,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseConnection';

export interface ProfileRow {
  id: string;
  email: string | null;
  full_name: string;
  position: string;
  committee: string | null;
  is_active: boolean;
  must_change_password?: boolean;
  created_at: string;
}

const POSITION_OPTIONS = [
  'SK Chairperson',
  'SK Requesting Officer',
  'SK Kagawad',
  'SK Secretary',
  'SK Treasurer',
  'SK BAC Chairperson',
  'SK BAC Vice-Chairperson',
  'SK BAC Member',
  'SK Inspection Officer',
  'Budget Monitoring Officer',
  // Legacy labels remain available so existing profile records stay editable.
  'Bids and Awards Committee Chair (BAC)',
  'Bids and Awards Committee Vice Chair (BAC)',
  'Inspection and Appraisal Committee Chair',
  'Inventory Committee Chair',
] as const;

const COMMITTEE_OPTIONS = [
  'Committee on Good Governance',
  'Committee on Agriculture',
  'Committee on Environment',
  'Committee on Economic Empowerment',
  'Committee on Global Mobility',
  'Committee on Health',
  'Committee on Social Inclusion and Equity',
  'Committee on Peacebuilding and Security',
] as const;

/**
 * The existing public.profiles.committee column is text. Store multiple
 * assignments in that same column as a semicolon-separated list so this
 * change remains compatible with the existing admin RPCs and schema.
 * Older single-committee values are still read correctly.
 */
function parseCommitteeAssignments(value: string | null | undefined): string[] {
  const raw = String(value ?? '').trim();
  if (!raw) return [];

  return Array.from(
    new Set(
      raw
        .split(/[;,|]/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function serializeCommitteeAssignments(values: string[]): string | null {
  const normalized = Array.from(
    new Set(values.map((item) => item.trim()).filter(Boolean))
  );
  return normalized.length ? normalized.join('; ') : null;
}

export function CreateProfilePage() {
  const [editingId, setEditingId] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('user');
  const [fullName, setFullName] = useState('');
  const [position, setPosition] = useState<string>('SK Kagawad');
  const [committees, setCommittees] = useState<string[]>([COMMITTEE_OPTIONS[0]]);
  const [isActive, setIsActive] = useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [profilesList, setProfilesList] = useState<ProfileRow[]>([]);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const fetchProfiles = useCallback(async () => {
    const { data, error } = await (supabase as any).rpc('admin_list_official_profiles');

    // The admin RPC may return an empty result when its function definition is
    // stale. Fall back to the existing profiles table so registered officials
    // remain visible in this management list.
    let rows = (data ?? []) as ProfileRow[];
    if (error || rows.length === 0) {
      const { data: profileRows, error: profileError } = await (supabase as any)
        .from('profiles')
        .select('id, full_name, position, committee, is_active, created_at')
        .order('created_at', { ascending: false });

      if (profileError && error) {
        setFeedback({ type: 'error', text: `Load failed: ${error.message}` });
        return;
      }
      if (profileRows) rows = profileRows.map((row: Record<string, unknown>) => ({ ...row, email: null })) as ProfileRow[];
      else if (profileError) {
        setFeedback({ type: 'error', text: `Load failed: ${profileError.message}` });
        return;
      }
    }

    setProfilesList(rows.filter((profile) =>
      String(profile.email ?? '').trim().toLowerCase() !== 'camara.jedlouies15@gmail.com'
    ));
  }, []);

  useEffect(() => {
    void fetchProfiles();
  }, [fetchProfiles]);

  const resetForm = () => {
    setEditingId(null);
    setEmail('');
    setPassword('user');
    setFullName('');
    setPosition('SK Kagawad');
    setCommittees([COMMITTEE_OPTIONS[0]]);
    setIsActive(true);
  };

  const handleStartEdit = (profile: ProfileRow) => {
    setFeedback(null);
    setEditingId(profile.id);
    setEmail(profile.email || '');
    setPassword('');
    setFullName(profile.full_name || '');
    setPosition(
      profile.position === 'SK BAC Secretariat'
        ? 'SK Secretary'
        : POSITION_OPTIONS.includes(
            profile.position as (typeof POSITION_OPTIONS)[number]
          )
          ? profile.position
          : 'SK Kagawad'
    );
    setCommittees(parseCommitteeAssignments(profile.committee));
    setIsActive(Boolean(profile.is_active));
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!fullName.trim() || !position.trim()) {
      setFeedback({
        type: 'error',
        text: 'Full name and position are required.',
      });
      return;
    }

    setIsSubmitting(true);

    try {
      if (editingId) {
        const { data: updatedRows, error } = await supabase
          .from('profiles')
          .update({
            full_name: fullName.trim(),
            position: position.trim(),
            committee: serializeCommitteeAssignments(committees),
            is_active: isActive,
            updated_at: new Date().toISOString(),
          } as never)
          .eq('id' as never, editingId as never)
          .select('id');

        if (error) {
          throw new Error(`Profile update failed: ${error.message}`);
        }

        if (!updatedRows || updatedRows.length === 0) {
          throw new Error(
            'Profile was not updated (check Supabase RLS policy on public.profiles).'
          );
        }

        // If admin typed a new password while editing, update auth.users too
        if (password.trim()) {
          const { error: pwError } = await (supabase as any).rpc(
            'admin_reset_user_password',
            {
              target_user_id: editingId,
              new_password: password.trim(),
            }
          );
          if (pwError) {
            throw new Error(`Password update failed: ${pwError.message}`);
          }
        }

        setFeedback({
          type: 'success',
          text: `Updated account & profile for ${fullName.trim()}.`,
        });
      } else {
        if (!email.trim()) {
          throw new Error('Email is required to create a login account.');
        }

        const effectivePassword = password.trim() || 'user';

        const { error } = await (supabase as any).rpc(
          'admin_create_official_account',
          {
            p_email: email.trim().toLowerCase(),
            p_password: effectivePassword,
            p_full_name: fullName.trim(),
            p_position: position.trim(),
            p_committee: serializeCommitteeAssignments(committees),
            p_contact_number: null,
            p_signature_url: null,
            p_is_active: isActive,
          }
        );

        if (error) {
          throw new Error(error.message);
        }

        setFeedback({
          type: 'success',
          text:
            effectivePassword === 'user'
              ? `Created account for ${fullName.trim()} (${email.trim()}) with default password "user". They will be prompted to change it on login.`
              : `Created account for ${fullName.trim()} (${email.trim()}).`,
        });
      }

      resetForm();
      await fetchProfiles();
      // Notify the SK System provider so Settings and all document defaults
      // immediately re-resolve from the updated active profile directory.
      window.dispatchEvent(new Event('skdesk:profiles-updated'));
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save account.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetToDefaultPassword = async (profile: ProfileRow) => {
    setFeedback(null);
    const { error } = await (supabase as any).rpc('admin_reset_user_password', {
      target_user_id: profile.id,
      new_password: 'user',
    });

    if (error) {
      setFeedback({
        type: 'error',
        text: `Password reset failed: ${error.message}`,
      });
      return;
    }

    setFeedback({
      type: 'success',
      text: `Password for ${profile.full_name} reset to default ("user"). They will be prompted to change it upon signing in.`,
    });
    await fetchProfiles();
  };

  const handleDeleteProfile = async (id: string) => {
    setFeedback(null);

    const { error } = await (supabase as any).rpc('admin_delete_user_account', {
      target_user_id: id,
    });

    if (error) {
      setFeedback({
        type: 'error',
        text: `Failed deleting account: ${error.message}`,
      });
      return;
    }

    if (editingId === id) {
      resetForm();
    }

    setFeedback({
      type: 'success',
      text: 'Official profile and Supabase Auth login removed.',
    });
    await fetchProfiles();
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-rose-300 bg-rose-50 text-rose-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => void handleSaveProfile(e)}
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3.5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              {editingId ? (
                <Pencil className="h-4 w-4 text-sky-700" />
              ) : (
                <UserPlus className="h-4 w-4 text-sky-700" />
              )}
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Edit Official Account' : 'Add Official Account'}
              </h2>
            </div>

            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                <X className="h-3 w-3" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Full Name *
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. HON. JUAN DELA CRUZ"
              className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Login Email *
              </label>
              <input
                type="email"
                required={!editingId}
                disabled={Boolean(editingId)}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="official@example.com"
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                {editingId ? 'New Password (optional)' : 'Initial Password'}
              </label>
              <div className="mt-1 flex gap-1">
                <input
                  type="text"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={editingId ? 'Leave blank to keep' : 'user'}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setPassword('user')}
                  title="Set default password ('user')"
                  className="shrink-0 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Default
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Position *
            </label>
            <select
              required
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {POSITION_OPTIONS.map((pos) => (
                <option key={pos} value={pos}>
                  {pos}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-slate-700">
                Committees
              </label>
              <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                {committees.length} selected
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Select every committee this official belongs to. You can choose more than one.
            </p>
            <div className="mt-2 grid grid-cols-1 gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2 sm:grid-cols-2">
              {COMMITTEE_OPTIONS.map((comm) => {
                const selected = committees.includes(comm);
                return (
                  <label
                    key={comm}
                    className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-[11px] transition ${
                      selected
                        ? 'border-sky-300 bg-sky-50 text-sky-900'
                        : 'border-transparent bg-white text-slate-700 hover:border-slate-200'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={(event) => {
                        setCommittees((current) =>
                          event.target.checked
                            ? [...current, comm]
                            : current.filter((item) => item !== comm)
                        );
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-sky-700 focus:ring-sky-500"
                    />
                    <span>{comm}</span>
                  </label>
                );
              })}
            </div>
            {committees.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1">
                {committees.map((comm) => (
                  <span
                    key={comm}
                    className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-800"
                  >
                    {comm}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-[10px] text-slate-400">No committee assigned.</p>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Active Profile</span>
          </label>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 transition cursor-pointer"
          >
            {editingId ? (
              <Pencil className="h-3.5 w-3.5" />
            ) : (
              <UserPlus className="h-3.5 w-3.5" />
            )}
            <span>
              {isSubmitting
                ? editingId
                  ? 'Updating...'
                  : 'Creating Account...'
                : editingId
                  ? 'Update Account'
                  : 'Create Official Account'}
            </span>
          </button>
        </form>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Official Accounts ({profilesList.length})
            </h2>
            <button
              type="button"
              onClick={() => void fetchProfiles()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">
                    Official & Email
                  </th>
                  <th className="px-3 py-2 text-left font-semibold">
                    Position & Committee
                  </th>
                  <th className="px-3 py-2 text-left font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {profilesList.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3 py-5 text-center text-slate-500"
                    >
                      No official profiles found.
                    </td>
                  </tr>
                ) : (
                  profilesList.map((p) => (
                    <tr
                      key={p.id}
                      className={`hover:bg-slate-50 ${
                        editingId === p.id ? 'bg-sky-50/70' : ''
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900">
                          {p.full_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {p.email || '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-slate-800">{p.position}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {parseCommitteeAssignments(p.committee).length ? (
                            parseCommitteeAssignments(p.committee).map((comm) => (
                              <span
                                key={`${p.id}-${comm}`}
                                className="rounded-full border border-sky-100 bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-800"
                              >
                                {comm}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-400">No committee assigned</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 space-y-1">
                        <div>
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              p.is_active
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {p.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        {p.must_change_password && (
                          <div>
                            <span className="inline-flex rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                              Default Password
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(p)}
                            className="inline-flex items-center gap-1 rounded border border-sky-300 bg-sky-50 px-2 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-100 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleResetToDefaultPassword(p)
                            }
                            title="Reset password to 'user'"
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                          >
                            <KeyRound className="h-3 w-3" /> Reset
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProfile(p.id)}
                            className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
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
    </div>
  );
}