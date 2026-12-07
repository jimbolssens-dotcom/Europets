-- 263: wind forecast warning for Dr Jim's appointments (Jim, 7 Dec).
-- Each morning the app fetches the hourly wind forecast for Jebel Ali
-- (Open-Meteo, average wind at 10 m, in knots) for the next 14 days and
-- stores one row per day. A day is "windy" when the average wind is at
-- least 14 knots for 3 hours in a row between 12:00 and 18:00 UAE time
-- (lib/windForecast.js). The appointments page then marks those days and
-- warns before booking the watched vet (clinic_settings.wind_watch_vet_id).
-- Adds a table and a column only. Safe to re-run.
create table if not exists public.wind_forecast_days (
  day date primary key,
  windy boolean not null default false,
  max_afternoon_kn numeric,
  windy_hours integer not null default 0,
  hourly jsonb,
  fetched_at timestamptz not null default now()
);
alter table public.wind_forecast_days enable row level security;
drop policy if exists wind_forecast_days_read on public.wind_forecast_days;
create policy wind_forecast_days_read on public.wind_forecast_days for select to anon, authenticated using (true);

alter table public.clinic_settings add column if not exists wind_watch_vet_id uuid references public.staff(id) on delete set null;
update public.clinic_settings
   set wind_watch_vet_id = (select id from public.staff where full_name ilike '%Jim Bolssens%' limit 1)
 where id = true and wind_watch_vet_id is null;
