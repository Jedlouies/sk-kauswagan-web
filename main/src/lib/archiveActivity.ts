import { supabase } from './supabaseConnection';

type ArchiveActivityInput = {
  tableName: string;
  recordId: string;
  recordRef: string;
  title: string;
};

/**
 * Adds an explicit archive event to the same audit_log table consumed by
 * DashboardPage. The source document remains in its original table.
 */
export async function logArchiveActivity(input: ArchiveActivityInput): Promise<void> {
  try {
    const { data } = await supabase.auth.getUser();
    const user = data?.user;
    const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
    const actorName = String(
      metadata.full_name ?? metadata.name ?? metadata.display_name ?? user?.email ?? 'SK Desk User'
    );
    const actorPosition = String(metadata.position ?? metadata.role ?? '');

    const { error } = await (supabase as any).from('audit_log').insert({
      actor_id: user?.id ?? null,
      actor_name: actorName,
      actor_position: actorPosition,
      action: 'UPDATE',
      table_name: input.tableName,
      record_id: input.recordId,
      record_ref: input.recordRef,
      metadata: {
        event_type: 'ARCHIVED',
        action: 'ARCHIVED',
        is_archived: true,
        title: input.title,
        record_ref: input.recordRef,
      },
    });
    if (error) throw error;
  } catch (error) {
    // Archiving itself has already succeeded; report the audit failure without
    // falsely reversing or deleting the archived source document.
    console.error('Could not write archive activity to audit_log:', error);
  }
}
