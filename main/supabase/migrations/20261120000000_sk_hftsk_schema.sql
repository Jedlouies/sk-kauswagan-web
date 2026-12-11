-- ============================================================================
-- Kauswagan SK Desk - Custom HFTSK Schema Migration (Exact Table Layout)
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Shared Trigger Functions (updated_at & Audit Logging)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  actor_name text,
  actor_position text,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  table_name text NOT NULL,
  record_id uuid NOT NULL,
  record_ref text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_table_record ON public.audit_log (table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON public.audit_log (created_at DESC);

CREATE OR REPLACE FUNCTION public.log_audit_trail()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_name text;
  v_actor_position text;
  v_record_id uuid;
  v_payload jsonb;
BEGIN
  v_actor_id := auth.uid();

  IF v_actor_id IS NOT NULL THEN
    SELECT full_name, position
      INTO v_actor_name, v_actor_position
      FROM public.profiles
     WHERE id = v_actor_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_record_id := OLD.id;
    v_payload := jsonb_build_object('changes', to_jsonb(OLD));
    INSERT INTO public.audit_log (
      actor_id, actor_name, actor_position, action, table_name, record_id, metadata
    ) VALUES (
      v_actor_id, v_actor_name, v_actor_position, TG_OP, TG_TABLE_NAME, v_record_id, v_payload
    );
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    v_record_id := NEW.id;
    v_payload := jsonb_build_object('changes', jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW)));
    INSERT INTO public.audit_log (
      actor_id, actor_name, actor_position, action, table_name, record_id, metadata
    ) VALUES (
      v_actor_id, v_actor_name, v_actor_position, TG_OP, TG_TABLE_NAME, v_record_id, v_payload
    );
    RETURN NEW;
  ELSIF TG_OP = 'INSERT' THEN
    v_record_id := NEW.id;
    v_payload := jsonb_build_object('changes', to_jsonb(NEW));
    INSERT INTO public.audit_log (
      actor_id, actor_name, actor_position, action, table_name, record_id, metadata
    ) VALUES (
      v_actor_id, v_actor_name, v_actor_position, TG_OP, TG_TABLE_NAME, v_record_id, v_payload
    );
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Users, Profiles, Header Info & Suppliers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password text,
  last_sign_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  email_confirmed_at date,
  raw_user_meta_data jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  position text NOT NULL,
  committee text,
  contact_number text,
  signature_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.header_info (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region text,
  republic text NOT NULL DEFAULT 'Republic of the Philippines',
  country text NOT NULL DEFAULT 'Philippines',
  barangay text NOT NULL DEFAULT 'Kauswagan',
  city text NOT NULL DEFAULT 'Cagayan de Oro City',
  province text NOT NULL DEFAULT 'Misamis Oriental',
  sk_name text NOT NULL DEFAULT 'Sangguniang Kabataan',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  address text,
  tin text,
  contact_person text,
  contact_number text,
  email text,
  business_category text,
  is_active boolean NOT NULL DEFAULT true,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 3. Governance: Minutes of Meeting & Resolutions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.minutes_of_meeting (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  minutes_number text NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  region text,
  republic text,
  session_type text,
  session_date timestamptz,
  time_started timestamptz,
  time_adjourned timestamptz,
  venue text,
  presiding_officer text,
  present_members jsonb NOT NULL DEFAULT '[]'::jsonb,
  absent_members jsonb NOT NULL DEFAULT '[]'::jsonb,
  guests_attendees jsonb NOT NULL DEFAULT '[]'::jsonb,
  has_quorum boolean NOT NULL DEFAULT false,
  discussion_logs jsonb NOT NULL DEFAULT '[]'::jsonb,
  other_matters text,
  adjournment_notes text,
  status text NOT NULL DEFAULT 'draft',
  prepared_by_name text,
  certified_by_name text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.resolution (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage text,
  resolution_number text NOT NULL,
  series_year int NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  region text,
  republic text,
  session_type text,
  session_venue text,
  session_datetime date,
  present_members jsonb NOT NULL DEFAULT '[]'::jsonb,
  absent_members jsonb NOT NULL DEFAULT '[]'::jsonb,
  title text NOT NULL,
  now_therefore_clause text,
  moved_by text,
  seconded_by text,
  introduced_by jsonb,
  whereas_clauses jsonb NOT NULL DEFAULT '[]'::jsonb,
  approval_status text NOT NULL DEFAULT 'draft',
  approving_councilors jsonb NOT NULL DEFAULT '[]'::jsonb,
  certified_by_name text,
  attested_by_name jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 4. Programs, Budget Registries & Budget Summaries
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.program_design (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  start_date date,
  end_date date,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  prepared_by jsonb,
  approved_by jsonb,
  prepared_date date,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.budget_registries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registry_type text NOT NULL,
  allotment_class text NOT NULL,
  sheet_number text NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  budget_monitoring_officer text,
  program_project_activity text NOT NULL,
  expense_columns jsonb NOT NULL DEFAULT '[]'::jsonb,
  totals_brought_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  budget_entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  commitment_entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  payment_entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_budget numeric(14, 2) NOT NULL DEFAULT 0.00,
  total_commitments numeric(14, 2) NOT NULL DEFAULT 0.00,
  total_payments numeric(14, 2) NOT NULL DEFAULT 0.00,
  balance_available_budget numeric(14, 2) NOT NULL DEFAULT 0.00,
  balance_unpaid_commitment numeric(14, 2) NOT NULL DEFAULT 0.00,
  prepared_by_name text,
  prepared_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.budget_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  summary_type text NOT NULL,
  as_of_date date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  grand_total_budget numeric(14, 2) NOT NULL DEFAULT 0.00,
  grand_total_commitments numeric(14, 2) NOT NULL DEFAULT 0.00,
  grand_total_payments numeric(14, 2) NOT NULL DEFAULT 0.00,
  grand_total_available_budget numeric(14, 2) NOT NULL DEFAULT 0.00,
  grand_total_unpaid_commitments numeric(14, 2) NOT NULL DEFAULT 0.00,
  prepared_by_name text,
  prepared_date date,
  approved_by_name text,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Procurement: PR, RFQ, Abstract of Quotation, PO & IAR
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_number text NOT NULL UNIQUE,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  purpose text NOT NULL,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  amount_in_words text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  requested_by jsonb,
  approved_by jsonb,
  requested_date date,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.request_for_quotation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_number text REFERENCES public.purchase_request(pr_number) ON UPDATE CASCADE ON DELETE RESTRICT,
  date date,
  dealer_name text,
  dealer_address text,
  proposal_quotation_title text,
  bac_chairman_name text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery_period text,
  fob_location text,
  fob_destination text,
  price_validity date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.abstract_of_quotation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pr_number text REFERENCES public.purchase_request(pr_number) ON UPDATE CASCADE ON DELETE RESTRICT,
  title text NOT NULL,
  date date,
  opened_at date,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  bidders jsonb NOT NULL DEFAULT '[]'::jsonb,
  winning_bidder_name jsonb,
  approved_forwarded_by text,
  action_committee_taken_by text,
  bac_chairperson text,
  bac_vice_chairperson text,
  bac_secretariat text,
  bac_members jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.purchase_order (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number text NOT NULL UNIQUE,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  supplier_name text NOT NULL,
  supplier_address text,
  supplier_tin text,
  mode_of_procurement text,
  place_of_delivery text,
  date_of_delivery date,
  delivery_term text,
  payment_term text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  sk_chairperson_name text,
  conforme_supplier_name text,
  budget_officer_name text,
  budget_officer_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inspection_and_acceptance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  po_number text REFERENCES public.purchase_order(po_number) ON UPDATE CASCADE ON DELETE RESTRICT,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  supplier_name text NOT NULL,
  supplier_address text,
  invoice_number text,
  invoice_date date,
  air_number text,
  air_date date,
  cntrl_ris_number text,
  cntrl_ris_date date,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  date_inspected date,
  is_verified_ok boolean NOT NULL DEFAULT false,
  date_received date,
  acceptance_status text NOT NULL DEFAULT 'pending',
  inspector_name text,
  inspection_officer_name text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 6. Disbursements, Certifications, Liquidations & RER
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.disbursement_voucher (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dv_number text NOT NULL UNIQUE,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  dv_date date NOT NULL,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  payee_name text NOT NULL,
  payee_address text,
  payee_tin text,
  particulars text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  budget_officer_name text,
  budget_officer_date date,
  sk_treasurer_name text,
  sk_treasurer_date date,
  sk_chairperson_name text,
  sk_chairperson_date date,
  received_by_name text,
  received_date date,
  check_number text,
  check_date date,
  bank_name text,
  bank_branch text,
  or_number text,
  or_date date,
  purchase_order_id uuid REFERENCES public.purchase_order(id) ON DELETE SET NULL,
  iar_id uuid REFERENCES public.inspection_and_acceptance(id) ON DELETE SET NULL,
  receipt_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.certification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  skc_number text NOT NULL UNIQUE,
  skc_date date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  region text,
  bank_recipient_title text,
  bank_name text NOT NULL,
  bank_address text,
  check_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  sk_chairperson_name text,
  signed_by_name text,
  signed_by_date date,
  received_by_name text,
  received_date date,
  status text NOT NULL DEFAULT 'draft',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.liquidation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lr_number text NOT NULL UNIQUE,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  lr_date date NOT NULL,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  disbursement_voucher_id uuid REFERENCES public.disbursement_voucher(id) ON DELETE SET NULL,
  cash_advance_dv_number text,
  cash_advance_dv_date date,
  amount_of_cash_advance numeric(14, 2) NOT NULL DEFAULT 0.00,
  refund_or_number text,
  refund_or_date date,
  amount_refunded numeric(14, 2) NOT NULL DEFAULT 0.00,
  amount_to_be_reimbursed numeric(14, 2) NOT NULL DEFAULT 0.00,
  accountable_official_name text,
  accountable_official_date date,
  sk_chairperson_name text,
  sk_chairperson_date date,
  sk_treasurer_name text,
  sk_treasurer_date date,
  receipt_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reimbursement_expense_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rer_number text NOT NULL UNIQUE,
  rer_date date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  received_from_name text,
  received_from_designation text,
  amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  amount_in_words text,
  payment_for text,
  payee_name text,
  payee_address text,
  witness_name text,
  witness_address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 7. Registers, Check Logbook, Cards, Reconciliations & Inventory Reports
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cash_registers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_type text NOT NULL,
  sheet_number text NOT NULL,
  fund text,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  sk_treasurer_name text,
  breakdown_columns jsonb NOT NULL DEFAULT '[]'::jsonb,
  totals_brought_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  totals_for_quarter jsonb NOT NULL DEFAULT '{}'::jsonb,
  totals_carried_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  prepared_by_name text,
  prepared_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.check_logbook_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  entry_date date NOT NULL,
  check_number text NOT NULL,
  particulars text NOT NULL,
  status text NOT NULL DEFAULT 'issued',
  amount numeric(14, 2) NOT NULL DEFAULT 0.00,
  payee_name text NOT NULL,
  payee_signature_ref text,
  payee_date_received date,
  authorized_rep_name text,
  authorized_rep_signature_ref text,
  authorized_rep_date_received date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_number text NOT NULL,
  barangay text NOT NULL,
  sk_treasurer_name text,
  city text NOT NULL,
  province text NOT NULL,
  article text NOT NULL,
  item_description text NOT NULL,
  unit_of_measurement text NOT NULL,
  stock_number text NOT NULL,
  totals_brought_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  totals_carried_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  current_balance_quantity numeric(12, 2) NOT NULL DEFAULT 0.00,
  current_balance_cost numeric(14, 2) NOT NULL DEFAULT 0.00,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.property_equipment_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_number text NOT NULL,
  barangay text NOT NULL,
  sk_treasurer_name text,
  city text NOT NULL,
  province text NOT NULL,
  article text NOT NULL,
  item_description text NOT NULL,
  unit_of_measurement text NOT NULL,
  totals_brought_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  totals_carried_forward jsonb NOT NULL DEFAULT '{}'::jsonb,
  current_balance_quantity numeric(12, 2) NOT NULL DEFAULT 0.00,
  current_balance_cost numeric(14, 2) NOT NULL DEFAULT 0.00,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bank_reconciliation_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_month date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  bank_name text NOT NULL,
  branch text,
  current_account_number text,
  unadjusted_rcb_balance numeric(14, 2) NOT NULL DEFAULT 0.00,
  unadjusted_bank_balance numeric(14, 2) NOT NULL DEFAULT 0.00,
  unadjusted_comment text,
  reconciling_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  adjusted_rcb_balance numeric(14, 2) NOT NULL DEFAULT 0.00,
  adjusted_bank_balance numeric(14, 2) NOT NULL DEFAULT 0.00,
  prepared_by_name text,
  prepared_date date,
  approved_by_name text,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inventory_supplies_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  as_of_date date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  accountable_official_name text NOT NULL,
  accountable_official_designation text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_stock_card_qty numeric(12, 2) NOT NULL DEFAULT 0.00,
  total_on_hand_qty numeric(12, 2) NOT NULL DEFAULT 0.00,
  total_shortage_overage_value numeric(14, 2) NOT NULL DEFAULT 0.00,
  inventory_member_1_name text,
  inventory_member_1_date date,
  inventory_member_2_name text,
  inventory_member_2_date date,
  inventory_head_name text,
  inventory_head_date date,
  approved_by_name text,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inventory_ppe_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  as_of_date date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  accountable_official_name text NOT NULL,
  accountable_official_designation text,
  assumption_date date,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_pec_qty numeric(12, 2) NOT NULL DEFAULT 0.00,
  total_on_hand_qty numeric(12, 2) NOT NULL DEFAULT 0.00,
  total_shortage_overage_value numeric(14, 2) NOT NULL DEFAULT 0.00,
  inventory_member_1_name text,
  inventory_member_1_date date,
  inventory_member_2_name text,
  inventory_member_2_date date,
  inventory_head_name text,
  inventory_head_date date,
  approved_by_name text,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.budget_actual_comparisons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year int NOT NULL,
  period_ended date NOT NULL,
  barangay text NOT NULL,
  city text NOT NULL,
  province text NOT NULL,
  inflow_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_receipts jsonb NOT NULL DEFAULT '{}'::jsonb,
  outflow_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_payments jsonb NOT NULL DEFAULT '{}'::jsonb,
  net_cash_flows jsonb NOT NULL DEFAULT '{}'::jsonb,
  prepared_by_name text,
  prepared_date date,
  approved_by_name text,
  approved_date date,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 8. Attach updated_at & Audit Triggers + Enable RLS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  updated_at_tables text[] := ARRAY[
    'profiles',
    'header_info',
    'suppliers',
    'minutes_of_meeting',
    'resolution',
    'program_design',
    'budget_registries',
    'budget_summaries',
    'purchase_request',
    'request_for_quotation',
    'abstract_of_quotation',
    'purchase_order',
    'inspection_and_acceptance',
    'disbursement_voucher',
    'certification',
    'liquidation_reports',
    'reimbursement_expense_receipts',
    'cash_registers',
    'check_logbook_entries',
    'stock_cards',
    'property_equipment_cards',
    'bank_reconciliation_statements',
    'inventory_supplies_reports',
    'inventory_ppe_reports',
    'budget_actual_comparisons'
  ];
  audited_tables text[] := ARRAY[
    'header_info',
    'suppliers',
    'minutes_of_meeting',
    'resolution',
    'program_design',
    'budget_registries',
    'budget_summaries',
    'purchase_request',
    'request_for_quotation',
    'abstract_of_quotation',
    'purchase_order',
    'inspection_and_acceptance',
    'disbursement_voucher',
    'certification',
    'liquidation_reports',
    'reimbursement_expense_receipts',
    'cash_registers',
    'check_logbook_entries',
    'stock_cards',
    'property_equipment_cards',
    'bank_reconciliation_statements',
    'inventory_supplies_reports',
    'inventory_ppe_reports',
    'budget_actual_comparisons'
  ];
  all_rls_tables text[] := ARRAY[
    'users',
    'profiles',
    'header_info',
    'suppliers',
    'audit_log',
    'minutes_of_meeting',
    'resolution',
    'program_design',
    'budget_registries',
    'budget_summaries',
    'purchase_request',
    'request_for_quotation',
    'abstract_of_quotation',
    'purchase_order',
    'inspection_and_acceptance',
    'disbursement_voucher',
    'certification',
    'liquidation_reports',
    'reimbursement_expense_receipts',
    'cash_registers',
    'check_logbook_entries',
    'stock_cards',
    'property_equipment_cards',
    'bank_reconciliation_statements',
    'inventory_supplies_reports',
    'inventory_ppe_reports',
    'budget_actual_comparisons'
  ];
BEGIN
  FOREACH t IN ARRAY updated_at_tables LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;
       CREATE TRIGGER trg_%I_updated_at
       BEFORE UPDATE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      t, t, t, t
    );
  END LOOP;

  FOREACH t IN ARRAY audited_tables LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%I_audit ON public.%I;
       CREATE TRIGGER trg_%I_audit
       AFTER INSERT OR UPDATE OR DELETE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.log_audit_trail();',
      t, t, t, t
    );
  END LOOP;

  FOREACH t IN ARRAY all_rls_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);

    EXECUTE format(
      'DROP POLICY IF EXISTS "Authenticated users can read %I" ON public.%I;
       CREATE POLICY "Authenticated users can read %I"
       ON public.%I FOR SELECT
       TO authenticated
       USING (true);',
      t, t, t, t
    );

    IF t <> 'audit_log' THEN
      EXECUTE format(
        'DROP POLICY IF EXISTS "Authenticated users can insert %I" ON public.%I;
         CREATE POLICY "Authenticated users can insert %I"
         ON public.%I FOR INSERT
         TO authenticated
         WITH CHECK (true);

         DROP POLICY IF EXISTS "Authenticated users can update %I" ON public.%I;
         CREATE POLICY "Authenticated users can update %I"
         ON public.%I FOR UPDATE
         TO authenticated
         USING (true)
         WITH CHECK (true);',
        t, t, t, t, t, t, t, t
      );
    END IF;
  END LOOP;
END;
$$;

COMMIT;