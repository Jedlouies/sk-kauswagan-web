import { supabase } from './supabase';

/**
 * Returns the profile UUID belonging to the dedicated Super Admin account.
 * The lookup is performed server-side so ordinary clients do not need access
 * to auth.users and no administrator password or secret is exposed.
 */
let cachedSuperAdminId: string | null | undefined;
let pendingSuperAdminId: Promise<string | null> | null = null;

export async function getSuperAdminProfileId(): Promise<string | null> {
  if (cachedSuperAdminId !== undefined) return cachedSuperAdminId;
  if (!pendingSuperAdminId) {
    pendingSuperAdminId = (async () => {
      const { data, error } = await (supabase as any).rpc('skdesk_get_super_admin_profile_id');
      if (error) {
        console.warn('Could not resolve the Super Admin profile exclusion.', error);
        return null;
      }
      return typeof data === 'string' && data ? data : null;
    })().then((id) => {
      cachedSuperAdminId = id;
      return id;
    }).finally(() => {
      pendingSuperAdminId = null;
    });
  }
  return pendingSuperAdminId;
}

export async function excludeSuperAdminProfile<T extends { id?: unknown }>(rows: T[]): Promise<T[]> {
  const adminId = await getSuperAdminProfileId();
  if (!adminId) return rows;
  return rows.filter((row) => String(row?.id ?? '') !== adminId);
}
