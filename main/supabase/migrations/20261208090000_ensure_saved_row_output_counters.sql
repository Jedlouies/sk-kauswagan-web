-- Ensure every saved-document table has persistent print/download counters.
-- This is safe to apply more than once and repairs projects that missed the
-- original saved-row counter migration.
DO $$
DECLARE
  table_name text;
  document_tables text[] := ARRAY[
    'minutes_of_meeting', 'request_letters', 'resolutions',
    'program_design', 'budget_registries', 'budget_summaries',
    'purchase_request', 'request_for_quotation', 'abstract_of_quotation',
    'purchase_order', 'inspection_and_acceptance',
    'disbursement_voucher', 'certification', 'liquidation_reports',
    'reimbursement_expense_receipts',
    'cash_registers', 'check_logbook_entries', 'bank_reconciliation_statements',
    'stock_cards', 'property_equipment_cards',
    'inventory_supplies_reports', 'inventory_ppe_reports'
  ];
BEGIN
  FOREACH table_name IN ARRAY document_tables LOOP
    EXECUTE format(
      'ALTER TABLE public.%I
         ADD COLUMN IF NOT EXISTS print_count integer NOT NULL DEFAULT 0 CHECK (print_count >= 0),
         ADD COLUMN IF NOT EXISTS download_count integer NOT NULL DEFAULT 0 CHECK (download_count >= 0)',
      table_name
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
