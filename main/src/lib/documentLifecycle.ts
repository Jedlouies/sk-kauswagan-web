import { supabase } from './supabase';

export type DocumentUsageAction = 'print' | 'download';

const DOCUMENT_TABLES = new Set([
  'minutes_of_meeting', 'request_letters', 'resolutions',
  'program_design', 'budget_registries', 'budget_summaries',
  'purchase_request', 'request_for_quotation', 'abstract_of_quotation',
  'purchase_order', 'inspection_and_acceptance', 'disbursement_voucher',
  'certification', 'liquidation_reports', 'reimbursement_expense_receipts',
  'cash_registers', 'check_logbook_entries', 'bank_reconciliation_statements',
  'stock_cards', 'property_equipment_cards', 'inventory_supplies_reports',
  'inventory_ppe_reports',
]);

export async function incrementDocumentUsage(tableName: string, recordId: string, action: DocumentUsageAction) {
  if (!DOCUMENT_TABLES.has(tableName)) return null;
  const db = supabase as any;
  try {
    const { data, error } = await db.rpc('skdesk_increment_document_usage', {
      p_table_name: tableName,
      p_record_id: recordId,
      p_action: action,
    });
    if (!error) return Array.isArray(data) ? data[0] as { print_count: number; download_count: number } : null;

    // Keep output usable when the RPC migration has not been applied yet.
    const { data: current, error: readError } = await db.from(tableName)
      .select('print_count, download_count').eq('id', recordId).maybeSingle();
    if (readError || !current) {
      if (readError && /column .*\.(print_count|download_count) does not exist/i.test(readError.message)) {
        console.error(
          'Document output succeeded, but the counter columns are missing. Apply supabase/migrations/20261208090000_ensure_saved_row_output_counters.sql in the Supabase database.',
          readError.message
        );
        return null;
      }
      console.warn('Document output succeeded, but its usage counter could not be read:', readError?.message || error.message);
      return null;
    }
    const column = action === 'print' ? 'print_count' : 'download_count';
    const { data: updated, error: updateError } = await db.from(tableName)
      .update({ [column]: Number(current[column] ?? 0) + 1 })
      .eq('id', recordId).select('print_count, download_count').maybeSingle();
    if (updateError) {
      console.warn('Document output succeeded, but its usage counter could not be updated:', updateError.message);
      return null;
    }
    return updated as { print_count: number; download_count: number } | null;
  } catch (error) {
    console.warn('Document output succeeded, but its usage counter could not be saved:', error);
    return null;
  }
}
