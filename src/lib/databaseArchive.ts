import { supabase } from './supabaseConnection';

/** Soft-archive or restore a document row. Permanent deletion is intentionally not exposed in the client. */
export async function setDatabaseRecordArchived(
  tableName: string,
  recordId: string,
  archived: boolean
): Promise<void> {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!authData.user?.id) throw new Error('You must be signed in to archive or restore a record.');

  const now = new Date().toISOString();
  const db = supabase as any;
  const { data, error } = await db
    .from(tableName)
    .update({
      is_archived: archived,
      archived_at: archived ? now : null,
      archived_by: archived ? authData.user.id : null,
      updated_at: now,
    })
    .eq('id', recordId)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data?.id) throw new Error('The record could not be updated. Check the table UPDATE permission and row-level security policy.');
}
