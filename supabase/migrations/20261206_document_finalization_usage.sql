-- Per-record print and download counters for saved documents.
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

CREATE OR REPLACE FUNCTION public.skdesk_increment_document_usage(
  p_table_name text,
  p_record_id uuid,
  p_action text
)
RETURNS TABLE(print_count integer, download_count integer)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  counter_column text;
BEGIN
  IF p_table_name NOT IN (
    'minutes_of_meeting', 'request_letters', 'resolutions',
    'program_design', 'budget_registries', 'budget_summaries',
    'purchase_request', 'request_for_quotation', 'abstract_of_quotation',
    'purchase_order', 'inspection_and_acceptance',
    'disbursement_voucher', 'certification', 'liquidation_reports',
    'reimbursement_expense_receipts',
    'cash_registers', 'check_logbook_entries', 'bank_reconciliation_statements',
    'stock_cards', 'property_equipment_cards',
    'inventory_supplies_reports', 'inventory_ppe_reports'
  ) THEN
    RAISE EXCEPTION 'Unsupported document table';
  END IF;

  counter_column := CASE p_action
    WHEN 'print' THEN 'print_count'
    WHEN 'download' THEN 'download_count'
    ELSE NULL
  END;
  IF counter_column IS NULL THEN
    RAISE EXCEPTION 'Action must be print or download';
  END IF;

  EXECUTE format(
    'UPDATE public.%I
       SET %I = COALESCE(%I, 0) + 1
     WHERE id = $1
     RETURNING print_count, download_count',
    p_table_name, counter_column, counter_column
  ) INTO print_count, download_count USING p_record_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Saved record was not found or is not accessible';
  END IF;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.skdesk_increment_document_usage(text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.skdesk_increment_document_usage(text, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.skdesk_increment_document_usage(text, uuid, text) TO authenticated;
