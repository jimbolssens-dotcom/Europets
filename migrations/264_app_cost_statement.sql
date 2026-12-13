-- 264_app_cost_statement.sql
-- Monthly app-cost statement for the accountant (Jim, 13 Dec): what the
-- clinic's software cost last month, as a PDF emailed on the 1st.
--   * Claude (AI) cost: already logged per call in ai_usage (migration 239).
--   * Voice transcription: hours from transcription_usage x a rate here.
--   * WhatsApp: Meta's own billing info on each message-status webhook,
--     logged in whatsapp_billable_messages (one row per message) x a rate
--     per category here.
--   * Fixed plans (Supabase, Vercel, Claude subscription, ...) and one-off
--     charges: app_cost_items, editable on /accounting/app-costs.
-- Safe to re-run.

create table if not exists whatsapp_billable_messages (
  wa_message_id text primary key,
  category text,
  pricing_model text,
  billable boolean not null default false,
  recipient text,
  recorded_at timestamptz not null default now()
);
create index if not exists whatsapp_billable_messages_recorded_idx
  on whatsapp_billable_messages (recorded_at);

create table if not exists app_cost_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vendor text,
  amount numeric(12,2) not null default 0,
  currency text not null default 'USD' check (currency in ('USD', 'AED')),
  -- null = every month while active; a date = a one-off charge for that
  -- month only (the 1st of the month), e.g. an actual Meta invoice.
  month date,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists cost_statements (
  month date primary key,
  totals jsonb not null default '{}'::jsonb,
  emailed_to text,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table clinic_settings add column if not exists cost_statement_email text;
alter table clinic_settings add column if not exists cost_usd_aed numeric(8,4) not null default 3.6725;
alter table clinic_settings add column if not exists cost_transcription_usd_per_hour numeric(8,4) not null default 0.27;
alter table clinic_settings add column if not exists cost_whatsapp_aed jsonb not null
  default '{"marketing": 0.14, "utility": 0.06, "authentication": 0.07, "service": 0}'::jsonb;

alter table whatsapp_billable_messages enable row level security;
alter table app_cost_items enable row level security;
alter table cost_statements enable row level security;
-- No policies: only the server (service role) reads or writes these.

-- The plans running today (13 Dec), editable on the page.
insert into app_cost_items (name, vendor, amount, currency, notes)
select * from (values
  ('Claude Pro subscription (yearly AED 864 / 12)', 'Anthropic via Google Play', 72.00, 'AED', null),
  ('Vercel Pro hosting (average incl. usage)', 'Vercel', 66.00, 'USD', null),
  ('Supabase Pro database', 'Supabase', 25.00, 'USD', null),
  ('Supabase Small compute add-on', 'Supabase', 15.00, 'USD', null),
  ('Supabase second Pro plan (check if still needed)', 'Supabase', 25.00, 'USD', null)
) v(name, vendor, amount, currency, notes)
where not exists (select 1 from app_cost_items);
