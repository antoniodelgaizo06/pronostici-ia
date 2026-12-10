create table if not exists public.daily_fixtures (
  date text primary key,
  data jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.match_analyses (
  fixture_id bigint primary key,
  analysis jsonb not null,
  created_at timestamptz not null default now()
);
-- RLS attiva senza policy: solo il server (service role) può leggere/scrivere.
alter table public.daily_fixtures enable row level security;
alter table public.match_analyses enable row level security;
