-- ============================================================================
-- SANTER WORKSPACE — CONSOLIDATED PRODUCTION SCHEMA (IDEMPOTENT)
-- Clean, zero-seed, DB-driven 4-Tier RBAC + Period-Lock + Audit + Storage RLS
-- Units: synestra | imajiro | clove | graviora   Household: santer
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. CORE MASTER & ACCESS TABLES
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.studios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit_type TEXT NOT NULL DEFAULT 'Studio' CHECK (unit_type IN ('Studio', 'Project')),
  rumah_usaha TEXT DEFAULT 'santer',
  niche TEXT NOT NULL DEFAULT '',
  markets TEXT[] NOT NULL DEFAULT ARRAY['VGen']::TEXT[],
  coordinator_name TEXT NOT NULL DEFAULT '-',
  logo_url TEXT,
  custom_focus_tags TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  status TEXT NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Arsip')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT 'Admin',
  division TEXT NOT NULL DEFAULT '',
  tier SMALLINT NOT NULL DEFAULT 4 CHECK (tier BETWEEN 1 AND 4),
  studio_ids TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  finance_studio_ids TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  assigned_account_ids TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  household_access TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  avatar_url TEXT,
  hr_meta JSONB NOT NULL DEFAULT '{}'::JSONB,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  session_revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.accounts (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'VGen',
  status TEXT NOT NULL DEFAULT 'Active',
  monthly_target_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.monthly_periods (
  period_key TEXT PRIMARY KEY CHECK (period_key ~ '^\d{4}-\d{2}$'),
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED')),
  fx_rate NUMERIC(14, 2) NOT NULL DEFAULT 17000,
  locked_at TIMESTAMPTZ,
  locked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.monthly_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT REFERENCES public.studios(id) ON DELETE CASCADE,
  snapshot_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Upsert snapshot per studio (Tutup Buku) memakai onConflict 'period_key,studio_id'.
-- Tanpa unique index ini, PostgREST menolak upsert dengan error 42P10
-- (maintenance_unique_monthly_snapshots_period_studio, 29 Des 2026).
-- Snapshot global (studio_id IS NULL) ditangani terpisah lewat select -> update/insert.
CREATE UNIQUE INDEX IF NOT EXISTS uq_monthly_snapshots_period_studio
  ON public.monthly_snapshots (period_key, studio_id);

-- ----------------------------------------------------------------------------
-- 2. OPERATIONAL & FINANCIAL TABLES
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.weekly_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES public.accounts(id) ON DELETE SET NULL,
  week_1_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  week_2_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  week_3_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  week_4_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safely deduplicate legacy weekly_reports before enforcing composite uniqueness
WITH ranked_weekly AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY period_key, studio_id, account_id
      ORDER BY updated_at DESC, id DESC
    ) AS rn
  FROM public.weekly_reports
  WHERE account_id IS NOT NULL
)
DELETE FROM public.weekly_reports wr
USING ranked_weekly rw
WHERE wr.id = rw.id
  AND rw.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_weekly_reports_period_studio_account
  ON public.weekly_reports (period_key, studio_id, account_id)
  WHERE account_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.inbox_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES public.accounts(id) ON DELETE SET NULL,
  week_number SMALLINT CHECK (week_number BETWEEN 1 AND 4),
  entry_date TEXT,
  client_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'VGen',
  inquiry_status TEXT NOT NULL DEFAULT 'Chat Masuk',
  agreed_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.order_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES public.accounts(id) ON DELETE SET NULL,
  week_number SMALLINT NOT NULL DEFAULT 1 CHECK (week_number BETWEEN 1 AND 4),
  client_name TEXT NOT NULL DEFAULT '',
  item_title TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'VGen',
  payment_method TEXT NOT NULL DEFAULT 'VGen Payments',
  status TEXT NOT NULL DEFAULT 'WIP',
  agreed_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  net_real_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  boost_tip_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  order_date TEXT,
  done_date TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.outsource_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  order_id UUID REFERENCES public.order_entries(id) ON DELETE SET NULL,
  project_title TEXT NOT NULL DEFAULT '',
  real_value_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  max_budget_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  freelancers JSONB NOT NULL DEFAULT '[]'::JSONB,
  total_deal_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  guardrail_status TEXT NOT NULL DEFAULT 'AMAN' CHECK (guardrail_status IN ('AMAN', 'OVER_BUDGET')),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ff_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL DEFAULT 'expense' CHECK (item_type IN ('expense', 'revenue')),
  category TEXT NOT NULL,
  person_name TEXT,
  label TEXT NOT NULL DEFAULT '',
  usd_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  idr_amount BIGINT NOT NULL DEFAULT 0,
  is_paid BOOLEAN NOT NULL DEFAULT FALSE,
  subgroup_order INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.equity_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  record_type TEXT NOT NULL DEFAULT 'bank' CHECK (record_type IN ('bank', 'held_fund', 'asset', 'receivable')),
  platform_or_bank TEXT NOT NULL DEFAULT '',
  account_number TEXT,
  amount_idr BIGINT NOT NULL DEFAULT 0,
  amount_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  proof_url TEXT,
  proof_urls JSONB NOT NULL DEFAULT '[]'::JSONB,
  sort_order INTEGER NOT NULL DEFAULT 0,
  category_code TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.household_ff_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  rumah_usaha_id TEXT NOT NULL DEFAULT 'santer',
  section_type TEXT NOT NULL DEFAULT 'state',
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (period_key, rumah_usaha_id, section_type)
);

CREATE TABLE IF NOT EXISTS public.household_journals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  rumah_usaha_id TEXT NOT NULL DEFAULT 'santer',
  entry_date TEXT NOT NULL,
  pos_category TEXT NOT NULL DEFAULT 'Biaya Lain-lain',
  description TEXT NOT NULL DEFAULT '',
  debet_idr BIGINT NOT NULL DEFAULT 0,
  kredit_idr BIGINT NOT NULL DEFAULT 0,
  proof_url TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.manifests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  submitted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (period_key, studio_id)
);

CREATE TABLE IF NOT EXISTS public.renstra_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  target_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  action_plan TEXT,
  monthly_notes TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.sop_docs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id TEXT REFERENCES public.studios(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'aturan_studio',
  content TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payslips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_key TEXT NOT NULL REFERENCES public.monthly_periods(period_key) ON DELETE CASCADE,
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  recipient_name TEXT NOT NULL DEFAULT '',
  recipient_role TEXT NOT NULL DEFAULT '',
  slip_code TEXT NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::JSONB,
  total_idr BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.management_hub_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Pengumuman',
  target_scope TEXT NOT NULL DEFAULT 'global',
  target_studio TEXT DEFAULT 'global',
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL DEFAULT '',
  drive_links JSONB NOT NULL DEFAULT '[]'::JSONB,
  attachments JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT 'Manajemen Santer Workspace',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.studio_talents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT 'Artist / Talent',
  division TEXT NOT NULL DEFAULT 'Produksi',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  avatar_url TEXT,
  hr_meta JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Existing databases created before created_by was added
ALTER TABLE public.studio_talents
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.studio_freelancers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  studio_id TEXT NOT NULL REFERENCES public.studios(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES public.accounts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Umum',
  whatsapp_url TEXT NOT NULL DEFAULT '',
  products JSONB NOT NULL DEFAULT '[]'::JSONB,
  focus_tags TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  rating SMALLINT NOT NULL DEFAULT 5,
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Existing databases created before created_by was added
ALTER TABLE public.studio_freelancers
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.studio_payroll_databases (
  studio_id TEXT PRIMARY KEY REFERENCES public.studios(id) ON DELETE CASCADE,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  user_email TEXT,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  table_name TEXT NOT NULL,
  record_id TEXT,
  period_key TEXT,
  studio_id TEXT,
  old_data JSONB,
  new_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at_wib TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS "WIB"')
);

-- ----------------------------------------------------------------------------
-- 3. INDEXES
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON public.users (auth_user_id);
CREATE INDEX IF NOT EXISTS idx_users_tier_active ON public.users (tier, is_active);
CREATE INDEX IF NOT EXISTS idx_accounts_studio_id ON public.accounts (studio_id);
CREATE INDEX IF NOT EXISTS idx_weekly_reports_period_studio ON public.weekly_reports (period_key, studio_id);
CREATE INDEX IF NOT EXISTS idx_inbox_entries_period_studio ON public.inbox_entries (period_key, studio_id);
CREATE INDEX IF NOT EXISTS idx_order_entries_period_studio ON public.order_entries (period_key, studio_id);
CREATE INDEX IF NOT EXISTS idx_outsource_projects_period_studio ON public.outsource_projects (period_key, studio_id);
CREATE INDEX IF NOT EXISTS idx_ff_items_period_studio ON public.ff_items (period_key, studio_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_equity_records_period_studio ON public.equity_records (period_key, studio_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_household_journals_period_unit ON public.household_journals (period_key, rumah_usaha_id);
CREATE INDEX IF NOT EXISTS idx_renstra_items_period_studio ON public.renstra_items (period_key, studio_id);
CREATE INDEX IF NOT EXISTS idx_payslips_period_studio ON public.payslips (period_key, studio_id);
CREATE INDEX IF NOT EXISTS idx_studio_talents_studio ON public.studio_talents (studio_id, is_active);
CREATE INDEX IF NOT EXISTS idx_studio_freelancers_studio_acc ON public.studio_freelancers (studio_id, account_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_period_table ON public.audit_logs (period_key, table_name);
-- Index foreign key (maintenance_add_fk_indexes, 21 Des 2026)
CREATE INDEX IF NOT EXISTS idx_monthly_periods_locked_by ON public.monthly_periods (locked_by);
CREATE INDEX IF NOT EXISTS idx_monthly_snapshots_period_key ON public.monthly_snapshots (period_key);
CREATE INDEX IF NOT EXISTS idx_monthly_snapshots_studio_id ON public.monthly_snapshots (studio_id);
CREATE INDEX IF NOT EXISTS idx_weekly_reports_studio_id ON public.weekly_reports (studio_id);
CREATE INDEX IF NOT EXISTS idx_weekly_reports_account_id ON public.weekly_reports (account_id);
CREATE INDEX IF NOT EXISTS idx_inbox_entries_studio_id ON public.inbox_entries (studio_id);
CREATE INDEX IF NOT EXISTS idx_inbox_entries_account_id ON public.inbox_entries (account_id);
CREATE INDEX IF NOT EXISTS idx_order_entries_studio_id ON public.order_entries (studio_id);
CREATE INDEX IF NOT EXISTS idx_order_entries_account_id ON public.order_entries (account_id);
CREATE INDEX IF NOT EXISTS idx_outsource_projects_studio_id ON public.outsource_projects (studio_id);
CREATE INDEX IF NOT EXISTS idx_outsource_projects_order_id ON public.outsource_projects (order_id);
CREATE INDEX IF NOT EXISTS idx_outsource_projects_created_by ON public.outsource_projects (created_by);
CREATE INDEX IF NOT EXISTS idx_ff_items_studio_id ON public.ff_items (studio_id);
CREATE INDEX IF NOT EXISTS idx_equity_records_studio_id ON public.equity_records (studio_id);
CREATE INDEX IF NOT EXISTS idx_household_journals_created_by ON public.household_journals (created_by);
CREATE INDEX IF NOT EXISTS idx_manifests_studio_id ON public.manifests (studio_id);
CREATE INDEX IF NOT EXISTS idx_manifests_submitted_by ON public.manifests (submitted_by);
CREATE INDEX IF NOT EXISTS idx_renstra_items_studio_id ON public.renstra_items (studio_id);
CREATE INDEX IF NOT EXISTS idx_sop_docs_studio_id ON public.sop_docs (studio_id);
CREATE INDEX IF NOT EXISTS idx_payslips_studio_id ON public.payslips (studio_id);
CREATE INDEX IF NOT EXISTS idx_management_hub_items_created_by ON public.management_hub_items (created_by);
CREATE INDEX IF NOT EXISTS idx_studio_freelancers_account_id ON public.studio_freelancers (account_id);
CREATE INDEX IF NOT EXISTS idx_studio_freelancers_created_by ON public.studio_freelancers (created_by);
CREATE INDEX IF NOT EXISTS idx_studio_payroll_databases_updated_by ON public.studio_payroll_databases (updated_by);
CREATE INDEX IF NOT EXISTS idx_app_settings_updated_by ON public.app_settings (updated_by);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON public.audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_studio_talents_created_by ON public.studio_talents (created_by);

-- ----------------------------------------------------------------------------
-- 4. SECURITY DEFINER RBAC & ALIAS HELPERS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_my_account_active()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_active BOOLEAN := FALSE;
  v_revoked_at TIMESTAMPTZ;
  v_jwt_iat NUMERIC;
BEGIN
  SELECT u.is_active, u.session_revoked_at
    INTO v_active, v_revoked_at
  FROM public.users u
  WHERE u.auth_user_id = auth.uid()
     OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
  ORDER BY (u.auth_user_id = auth.uid()) DESC
  LIMIT 1;

  IF COALESCE(v_active, FALSE) IS NOT TRUE THEN
    RETURN FALSE;
  END IF;

  IF v_revoked_at IS NOT NULL THEN
    v_jwt_iat := NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC;
    IF v_jwt_iat IS NULL OR TO_TIMESTAMP(v_jwt_iat) <= v_revoked_at THEN
      RETURN FALSE;
    END IF;
  END IF;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.my_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.id
  FROM public.users u
  WHERE public.is_my_account_active()
    AND (
      u.auth_user_id = auth.uid()
      OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
    )
  ORDER BY (u.auth_user_id = auth.uid()) DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.my_tier()
RETURNS SMALLINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT u.tier
      FROM public.users u
      WHERE public.is_my_account_active()
        AND (
          u.auth_user_id = auth.uid()
          OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
        )
      ORDER BY (u.auth_user_id = auth.uid()) DESC
      LIMIT 1
    ),
    4
  )::SMALLINT;
$$;

CREATE OR REPLACE FUNCTION public.my_studio_ids()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT u.studio_ids
      FROM public.users u
      WHERE public.is_my_account_active()
        AND (
          u.auth_user_id = auth.uid()
          OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
        )
      ORDER BY (u.auth_user_id = auth.uid()) DESC
      LIMIT 1
    ),
    '{}'::TEXT[]
  );
$$;

CREATE OR REPLACE FUNCTION public.my_finance_studio_ids()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT u.finance_studio_ids
      FROM public.users u
      WHERE public.is_my_account_active()
        AND (
          u.auth_user_id = auth.uid()
          OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
        )
      ORDER BY (u.auth_user_id = auth.uid()) DESC
      LIMIT 1
    ),
    '{}'::TEXT[]
  );
$$;

CREATE OR REPLACE FUNCTION public.my_assigned_account_ids()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT u.assigned_account_ids
      FROM public.users u
      WHERE public.is_my_account_active()
        AND (
          u.auth_user_id = auth.uid()
          OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
        )
      ORDER BY (u.auth_user_id = auth.uid()) DESC
      LIMIT 1
    ),
    '{}'::TEXT[]
  );
$$;

CREATE OR REPLACE FUNCTION public.my_household_access()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(
    (
      SELECT u.household_access
      FROM public.users u
      WHERE public.is_my_account_active()
        AND (
          u.auth_user_id = auth.uid()
          OR (auth.email() IS NOT NULL AND LOWER(u.email) = LOWER(auth.email()))
        )
      ORDER BY (u.auth_user_id = auth.uid()) DESC
      LIMIT 1
    ),
    '{}'::TEXT[]
  );
$$;

CREATE OR REPLACE FUNCTION public.expand_studio_aliases(p_studio_id TEXT)
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE LOWER(REGEXP_REPLACE(TRIM(COALESCE(p_studio_id, '')), '\s+', ' ', 'g'))
    WHEN 'synestra' THEN ARRAY['synestra', 'synestra studio', 'synestra-studio']
    WHEN 'synestra studio' THEN ARRAY['synestra', 'synestra studio', 'synestra-studio']
    WHEN 'synestra-studio' THEN ARRAY['synestra', 'synestra studio', 'synestra-studio']
    WHEN 'imajiro' THEN ARRAY['imajiro', 'imajiro studio', 'imajiro-studio']
    WHEN 'imajiro studio' THEN ARRAY['imajiro', 'imajiro studio', 'imajiro-studio']
    WHEN 'imajiro-studio' THEN ARRAY['imajiro', 'imajiro studio', 'imajiro-studio']
    WHEN 'clove' THEN ARRAY['clove', 'clove studio', 'clove-studio']
    WHEN 'clove studio' THEN ARRAY['clove', 'clove studio', 'clove-studio']
    WHEN 'clove-studio' THEN ARRAY['clove', 'clove studio', 'clove-studio']
    WHEN 'graviora' THEN ARRAY['graviora', 'project graviora', 'project-graviora', 'graviora project', 'graviora-project']
    WHEN 'project graviora' THEN ARRAY['graviora', 'project graviora', 'project-graviora', 'graviora project', 'graviora-project']
    WHEN 'project-graviora' THEN ARRAY['graviora', 'project graviora', 'project-graviora', 'graviora project', 'graviora-project']
    WHEN 'graviora project' THEN ARRAY['graviora', 'project graviora', 'project-graviora', 'graviora project', 'graviora-project']
    WHEN 'graviora-project' THEN ARRAY['graviora', 'project graviora', 'project-graviora', 'graviora project', 'graviora-project']
    ELSE ARRAY[LOWER(TRIM(COALESCE(p_studio_id, '')))]
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_studio_archived(p_studio_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.studios s
    WHERE LOWER(s.id) = ANY(public.expand_studio_aliases(p_studio_id))
      AND s.status = 'Arsip'
  );
$$;

CREATE OR REPLACE FUNCTION public.can_read_studio(p_studio_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.is_my_account_active()
    AND (
      public.my_tier() = 1
      OR (
        NOT public.is_studio_archived(p_studio_id)
        AND (
          public.expand_studio_aliases(p_studio_id) && (
            SELECT ARRAY(
              SELECT LOWER(x)
              FROM UNNEST(public.my_studio_ids() || public.my_finance_studio_ids()) AS x
            )
          )
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_finance_studio(p_studio_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.is_my_account_active()
    AND (
      public.my_tier() = 1
      OR (
        NOT public.is_studio_archived(p_studio_id)
        AND (
          (public.my_tier() IN (2, 3) AND public.can_read_studio(p_studio_id))
          OR (
            public.my_tier() = 4
            AND public.expand_studio_aliases(p_studio_id) && (
              SELECT ARRAY(
                SELECT LOWER(x)
                FROM UNNEST(public.my_finance_studio_ids()) AS x
              )
            )
          )
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_household_unit(p_unit TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.is_my_account_active()
    AND (
      public.my_tier() = 1
      OR LOWER(TRIM(COALESCE(p_unit, ''))) = ANY(
        SELECT LOWER(x) FROM UNNEST(public.my_household_access()) AS x
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.tier4_can_access_outsource_project(
  p_studio_id TEXT,
  p_order_id TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.is_my_account_active()
    AND public.can_read_studio(p_studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR EXISTS (
        SELECT 1
        FROM public.order_entries o
        WHERE o.id::TEXT = p_order_id
          AND LOWER(o.studio_id) = ANY(public.expand_studio_aliases(p_studio_id))
          AND (
            LOWER(COALESCE(o.account_id, '')) = ANY(
              SELECT LOWER(a) FROM UNNEST(public.my_assigned_account_ids()) AS a
            )
          )
      )
    );
$$;

-- ----------------------------------------------------------------------------
-- 5. TRIGGER FUNCTIONS (UPDATED_AT, PERIOD LOCK, AUDIT LOG)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_enforce_period_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_period_key TEXT;
  v_status TEXT;
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_period_key := CASE
    WHEN TG_OP = 'DELETE' THEN OLD.period_key
    ELSE NEW.period_key
  END;

  IF v_period_key IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT mp.status INTO v_status
  FROM public.monthly_periods mp
  WHERE mp.period_key = v_period_key;

  IF v_status = 'LOCKED' AND public.my_tier() <> 1 THEN
    RAISE EXCEPTION 'Periode % berstatus LOCKED (Tutup Buku). Hanya Tier 1 Super Admin yang dapat mengubah data.', v_period_key
      USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_log_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_record_id TEXT;
  v_period_key TEXT;
  v_studio_id TEXT;
  v_row JSONB;
BEGIN
  v_row := CASE WHEN TG_OP = 'DELETE' THEN TO_JSONB(OLD) ELSE TO_JSONB(NEW) END;
  v_record_id := v_row ->> 'id';
  v_period_key := v_row ->> 'period_key';
  v_studio_id := COALESCE(v_row ->> 'studio_id', v_row ->> 'rumah_usaha_id');

  INSERT INTO public.audit_logs (
    user_id,
    user_email,
    action,
    table_name,
    record_id,
    period_key,
    studio_id,
    old_data,
    new_data,
    created_at_wib
  ) VALUES (
    public.my_user_id(),
    auth.email(),
    TG_OP,
    TG_TABLE_NAME,
    v_record_id,
    v_period_key,
    v_studio_id,
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN TO_JSONB(OLD) ELSE NULL END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN TO_JSONB(NEW) ELSE NULL END,
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS "WIB"')
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- Attach touch triggers idempotently
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'studios', 'users', 'accounts', 'monthly_periods', 'monthly_snapshots',
    'weekly_reports', 'inbox_entries', 'order_entries', 'outsource_projects',
    'ff_items', 'equity_records', 'household_ff_items', 'household_journals',
    'manifests', 'renstra_items', 'sop_docs', 'payslips',
    'management_hub_items', 'studio_talents', 'studio_freelancers',
    'studio_payroll_databases', 'app_settings'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_%I ON public.%I;', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_touch_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_touch_updated_at();',
      t, t
    );
  END LOOP;
END;
$$;

-- Attach period-lock + audit triggers on period-bound operational & financial tables
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'weekly_reports', 'inbox_entries', 'order_entries', 'outsource_projects',
    'ff_items', 'equity_records', 'household_ff_items', 'household_journals',
    'manifests', 'renstra_items', 'payslips'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_lock_%I ON public.%I;', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_lock_%I BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_period_lock();',
      t, t
    );

    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I;', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_log_audit();',
      t, t
    );
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (IDEMPOTENT 1:1 DROP & CREATE POLICIES)
-- ----------------------------------------------------------------------------

ALTER TABLE public.studios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outsource_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ff_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equity_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_ff_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manifests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.renstra_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sop_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.management_hub_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_talents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_freelancers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_payroll_databases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- studios
DROP POLICY IF EXISTS "studios_select_active" ON public.studios;
CREATE POLICY "studios_select_active"
  ON public.studios FOR SELECT TO authenticated
  USING (public.is_my_account_active());

DROP POLICY IF EXISTS "studios_write_tier1" ON public.studios;
CREATE POLICY "studios_write_tier1"
  ON public.studios FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() = 1)
  WITH CHECK (public.is_my_account_active() AND public.my_tier() = 1);

-- users
DROP POLICY IF EXISTS "users_select_scoped" ON public.users;
CREATE POLICY "users_select_scoped"
  ON public.users FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND (
      public.my_tier() = 1
      OR auth_user_id = auth.uid()
      OR LOWER(email) = LOWER(COALESCE(auth.email(), ''))
      OR (
        public.my_tier() IN (2, 3)
        AND (
          studio_ids && public.my_studio_ids()
          OR finance_studio_ids && public.my_studio_ids()
        )
      )
    )
  );

DROP POLICY IF EXISTS "users_write_tier1" ON public.users;
CREATE POLICY "users_write_tier1"
  ON public.users FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() = 1)
  WITH CHECK (public.is_my_account_active() AND public.my_tier() = 1);

-- accounts
DROP POLICY IF EXISTS "accounts_select_scoped" ON public.accounts;
CREATE POLICY "accounts_select_scoped"
  ON public.accounts FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_read_studio(studio_id));

DROP POLICY IF EXISTS "accounts_write_tier1_3" ON public.accounts;
CREATE POLICY "accounts_write_tier1_3"
  ON public.accounts FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3) AND public.can_read_studio(studio_id))
  WITH CHECK (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3) AND public.can_read_studio(studio_id));

-- monthly_periods
DROP POLICY IF EXISTS "monthly_periods_select_active" ON public.monthly_periods;
CREATE POLICY "monthly_periods_select_active"
  ON public.monthly_periods FOR SELECT TO authenticated
  USING (public.is_my_account_active());

DROP POLICY IF EXISTS "monthly_periods_write_tier1" ON public.monthly_periods;
CREATE POLICY "monthly_periods_write_tier1"
  ON public.monthly_periods FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() = 1)
  WITH CHECK (public.is_my_account_active() AND public.my_tier() = 1);

-- monthly_snapshots
DROP POLICY IF EXISTS "monthly_snapshots_select_scoped" ON public.monthly_snapshots;
CREATE POLICY "monthly_snapshots_select_scoped"
  ON public.monthly_snapshots FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND (public.my_tier() = 1 OR (studio_id IS NOT NULL AND public.can_read_studio(studio_id)))
  );

DROP POLICY IF EXISTS "monthly_snapshots_write_tier1" ON public.monthly_snapshots;
CREATE POLICY "monthly_snapshots_write_tier1"
  ON public.monthly_snapshots FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() = 1)
  WITH CHECK (public.is_my_account_active() AND public.my_tier() = 1);

-- weekly_reports
DROP POLICY IF EXISTS "weekly_reports_select_scoped" ON public.weekly_reports;
CREATE POLICY "weekly_reports_select_scoped"
  ON public.weekly_reports FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_read_studio(studio_id));

DROP POLICY IF EXISTS "weekly_reports_write_scoped" ON public.weekly_reports;
CREATE POLICY "weekly_reports_write_scoped"
  ON public.weekly_reports FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  )
  WITH CHECK (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  );

-- inbox_entries
DROP POLICY IF EXISTS "inbox_entries_select_scoped" ON public.inbox_entries;
CREATE POLICY "inbox_entries_select_scoped"
  ON public.inbox_entries FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  );

DROP POLICY IF EXISTS "inbox_entries_write_scoped" ON public.inbox_entries;
CREATE POLICY "inbox_entries_write_scoped"
  ON public.inbox_entries FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  )
  WITH CHECK (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  );

-- order_entries
DROP POLICY IF EXISTS "order_entries_select_scoped" ON public.order_entries;
CREATE POLICY "order_entries_select_scoped"
  ON public.order_entries FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  );

DROP POLICY IF EXISTS "order_entries_write_scoped" ON public.order_entries;
CREATE POLICY "order_entries_write_scoped"
  ON public.order_entries FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  )
  WITH CHECK (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  );

-- outsource_projects (supports Tier 4 account-based SELECT on coordinator-created briefs)
DROP POLICY IF EXISTS "outsource_projects_select_rbac" ON public.outsource_projects;
CREATE POLICY "outsource_projects_select_rbac"
  ON public.outsource_projects FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR created_by = public.my_user_id()
      OR public.tier4_can_access_outsource_project(studio_id, order_id::TEXT)
    )
  );

DROP POLICY IF EXISTS "outsource_projects_write_rbac" ON public.outsource_projects;
CREATE POLICY "outsource_projects_write_rbac"
  ON public.outsource_projects FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR created_by = public.my_user_id()
      OR public.tier4_can_access_outsource_project(studio_id, order_id::TEXT)
    )
  )
  WITH CHECK (
    public.is_my_account_active()
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR created_by = public.my_user_id()
      OR public.tier4_can_access_outsource_project(studio_id, order_id::TEXT)
    )
  );

-- ff_items & equity_records & payslips (Tier 1-3 + Tier 4 PIC Keuangan)
DROP POLICY IF EXISTS "ff_items_select_finance" ON public.ff_items;
CREATE POLICY "ff_items_select_finance"
  ON public.ff_items FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_access_finance_studio(studio_id));

DROP POLICY IF EXISTS "ff_items_write_finance" ON public.ff_items;
CREATE POLICY "ff_items_write_finance"
  ON public.ff_items FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.can_access_finance_studio(studio_id))
  WITH CHECK (public.is_my_account_active() AND public.can_access_finance_studio(studio_id));

DROP POLICY IF EXISTS "equity_records_select_finance" ON public.equity_records;
CREATE POLICY "equity_records_select_finance"
  ON public.equity_records FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_access_finance_studio(studio_id));

DROP POLICY IF EXISTS "equity_records_write_finance" ON public.equity_records;
CREATE POLICY "equity_records_write_finance"
  ON public.equity_records FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.can_access_finance_studio(studio_id))
  WITH CHECK (public.is_my_account_active() AND public.can_access_finance_studio(studio_id));

DROP POLICY IF EXISTS "payslips_select_finance" ON public.payslips;
CREATE POLICY "payslips_select_finance"
  ON public.payslips FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_access_finance_studio(studio_id));

DROP POLICY IF EXISTS "payslips_write_finance" ON public.payslips;
CREATE POLICY "payslips_write_finance"
  ON public.payslips FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.can_access_finance_studio(studio_id))
  WITH CHECK (public.is_my_account_active() AND public.can_access_finance_studio(studio_id));

-- household tables
DROP POLICY IF EXISTS "household_ff_items_select_scoped" ON public.household_ff_items;
CREATE POLICY "household_ff_items_select_scoped"
  ON public.household_ff_items FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_access_household_unit(rumah_usaha_id));

DROP POLICY IF EXISTS "household_ff_items_write_scoped" ON public.household_ff_items;
CREATE POLICY "household_ff_items_write_scoped"
  ON public.household_ff_items FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.can_access_household_unit(rumah_usaha_id))
  WITH CHECK (public.is_my_account_active() AND public.can_access_household_unit(rumah_usaha_id));

DROP POLICY IF EXISTS "household_journals_select_scoped" ON public.household_journals;
CREATE POLICY "household_journals_select_scoped"
  ON public.household_journals FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_access_household_unit(rumah_usaha_id));

DROP POLICY IF EXISTS "household_journals_write_scoped" ON public.household_journals;
CREATE POLICY "household_journals_write_scoped"
  ON public.household_journals FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.can_access_household_unit(rumah_usaha_id))
  WITH CHECK (public.is_my_account_active() AND public.can_access_household_unit(rumah_usaha_id));

-- manifests & renstra_items
DROP POLICY IF EXISTS "manifests_select_scoped" ON public.manifests;
CREATE POLICY "manifests_select_scoped"
  ON public.manifests FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.can_read_studio(studio_id));

DROP POLICY IF EXISTS "manifests_write_scoped" ON public.manifests;
CREATE POLICY "manifests_write_scoped"
  ON public.manifests FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.can_read_studio(studio_id))
  WITH CHECK (public.is_my_account_active() AND public.can_read_studio(studio_id));

DROP POLICY IF EXISTS "renstra_items_select_scoped" ON public.renstra_items;
CREATE POLICY "renstra_items_select_scoped"
  ON public.renstra_items FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3) AND public.can_read_studio(studio_id));

DROP POLICY IF EXISTS "renstra_items_write_scoped" ON public.renstra_items;
CREATE POLICY "renstra_items_write_scoped"
  ON public.renstra_items FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3) AND public.can_read_studio(studio_id))
  WITH CHECK (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3) AND public.can_read_studio(studio_id));

-- sop_docs & management_hub_items
DROP POLICY IF EXISTS "sop_docs_select_active" ON public.sop_docs;
CREATE POLICY "sop_docs_select_active"
  ON public.sop_docs FOR SELECT TO authenticated
  USING (public.is_my_account_active());

DROP POLICY IF EXISTS "sop_docs_write_tier1_2" ON public.sop_docs;
CREATE POLICY "sop_docs_write_tier1_2"
  ON public.sop_docs FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() IN (1, 2))
  WITH CHECK (public.is_my_account_active() AND public.my_tier() IN (1, 2));

DROP POLICY IF EXISTS "management_hub_items_select_tier1_3" ON public.management_hub_items;
CREATE POLICY "management_hub_items_select_tier1_3"
  ON public.management_hub_items FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3));

DROP POLICY IF EXISTS "management_hub_items_write_tier1_3" ON public.management_hub_items;
CREATE POLICY "management_hub_items_write_tier1_3"
  ON public.management_hub_items FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3))
  WITH CHECK (public.is_my_account_active() AND public.my_tier() IN (1, 2, 3));

-- studio_talents (explicit session_revoked_at + active-account hardened policies)
DROP POLICY IF EXISTS "studio_talents_select_scoped" ON public.studio_talents;
CREATE POLICY "studio_talents_select_scoped"
  ON public.studio_talents FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_read_studio(studio_id)
  );

DROP POLICY IF EXISTS "studio_talents_write_tier1_3" ON public.studio_talents;
CREATE POLICY "studio_talents_write_tier1_3"
  ON public.studio_talents FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.my_tier() IN (1, 2, 3)
    AND public.can_read_studio(studio_id)
  )
  WITH CHECK (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.my_tier() IN (1, 2, 3)
    AND public.can_read_studio(studio_id)
  );

-- studio_freelancers
DROP POLICY IF EXISTS "studio_freelancers_select_scoped" ON public.studio_freelancers;
CREATE POLICY "studio_freelancers_select_scoped"
  ON public.studio_freelancers FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_read_studio(studio_id)
  );

DROP POLICY IF EXISTS "studio_freelancers_write_scoped" ON public.studio_freelancers;
CREATE POLICY "studio_freelancers_write_scoped"
  ON public.studio_freelancers FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  )
  WITH CHECK (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_read_studio(studio_id)
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (account_id IS NOT NULL AND account_id = ANY(public.my_assigned_account_ids()))
    )
  );

-- studio_payroll_databases
DROP POLICY IF EXISTS studio_payroll_databases_select_policy ON public.studio_payroll_databases;
CREATE POLICY studio_payroll_databases_select_policy
  ON public.studio_payroll_databases FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_access_finance_studio(studio_id)
  );

DROP POLICY IF EXISTS studio_payroll_databases_write_policy ON public.studio_payroll_databases;
CREATE POLICY studio_payroll_databases_write_policy
  ON public.studio_payroll_databases FOR ALL TO authenticated
  USING (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_access_finance_studio(studio_id)
  )
  WITH CHECK (
    public.is_my_account_active()
    AND EXISTS (
      SELECT 1 FROM public.users u
      WHERE (u.auth_user_id = auth.uid() OR LOWER(u.email) = LOWER(COALESCE(auth.email(), '')))
        AND u.is_active = TRUE
        AND (
          u.session_revoked_at IS NULL
          OR TO_TIMESTAMP(NULLIF(auth.jwt() ->> 'iat', '')::NUMERIC) > u.session_revoked_at
        )
    )
    AND public.can_access_finance_studio(studio_id)
  );

-- app_settings
DROP POLICY IF EXISTS "app_settings_select_active" ON public.app_settings;
CREATE POLICY "app_settings_select_active"
  ON public.app_settings FOR SELECT TO authenticated
  USING (public.is_my_account_active());

DROP POLICY IF EXISTS "app_settings_write_tier1" ON public.app_settings;
CREATE POLICY "app_settings_write_tier1"
  ON public.app_settings FOR ALL TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() = 1)
  WITH CHECK (public.is_my_account_active() AND public.my_tier() = 1);

-- audit_logs
DROP POLICY IF EXISTS "audit_logs_select_tier1" ON public.audit_logs;
CREATE POLICY "audit_logs_select_tier1"
  ON public.audit_logs FOR SELECT TO authenticated
  USING (public.is_my_account_active() AND public.my_tier() = 1);

-- ----------------------------------------------------------------------------
-- 7. STORAGE BUCKETS & STORAGE OBJECT POLICIES
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('logos', 'logos', TRUE),
  ('avatars', 'avatars', TRUE),
  ('hub_files', 'hub_files', TRUE),
  ('proofs', 'proofs', FALSE),
  ('hr-vault', 'hr-vault', FALSE)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

-- Public read for logos, avatars, hub_files
DROP POLICY IF EXISTS "storage_public_read_assets" ON storage.objects;
CREATE POLICY "storage_public_read_assets"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id IN ('logos', 'avatars', 'hub_files'));

-- Authenticated uploads for logos, avatars, hub_files, proofs, hr-vault (active account only)
DROP POLICY IF EXISTS "storage_auth_upload_assets" ON storage.objects;
CREATE POLICY "storage_auth_upload_assets"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_account_active()
    AND bucket_id IN ('logos', 'avatars', 'hub_files', 'proofs', 'hr-vault')
  );

DROP POLICY IF EXISTS "storage_auth_update_assets" ON storage.objects;
CREATE POLICY "storage_auth_update_assets"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    public.is_my_account_active()
    AND bucket_id IN ('logos', 'avatars', 'hub_files', 'proofs', 'hr-vault')
  );

DROP POLICY IF EXISTS "storage_auth_delete_assets" ON storage.objects;
CREATE POLICY "storage_auth_delete_assets"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    public.is_my_account_active()
    AND public.my_tier() IN (1, 2, 3)
    AND bucket_id IN ('logos', 'avatars', 'hub_files', 'proofs', 'hr-vault')
  );

-- Private bucket read (proofs & hr-vault): Tier 1-3 or Finance PIC / owner via signed API / RLS
DROP POLICY IF EXISTS "storage_private_read_proofs_vault" ON storage.objects;
CREATE POLICY "storage_private_read_proofs_vault"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    public.is_my_account_active()
    AND bucket_id IN ('proofs', 'hr-vault')
    AND (
      public.my_tier() IN (1, 2, 3)
      OR (bucket_id = 'proofs' AND public.can_access_finance_studio(SPLIT_PART(name, '/', 1)))
    )
  );
