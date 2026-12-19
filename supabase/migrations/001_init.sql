-- Freedom OS — schéma Supabase (phase 2 : synchronisation multi-appareils).
-- Montants en centimes (bigint). Toutes les tables sont protégées par RLS : un utilisateur ne voit que ses lignes.

create type data_status as enum ('actual', 'historical', 'assumption');
create type discipline_mode as enum ('normal', 'strict', 'protection');
create type verdict as enum ('APPROVED', 'CONDITIONAL', 'DELAY', 'BLOCKED');

create table profiles (
  user_id uuid primary key references auth.users on delete cascade,
  display_name text not null default 'Moi',
  birth_year int check (birth_year between 1900 and 2100),
  target_net_worth bigint not null default 100000000,
  target_age int not null default 40,
  mode discipline_mode not null default 'strict',
  cooling_off_threshold bigint not null default 15000,
  cooling_off_hours int not null default 48,
  min_cash_buffer bigint not null default 10000,
  monthly_savings_goal bigint not null default 0,
  emergency_fund_months int not null default 3,
  updated_at timestamptz not null default now()
);

create table accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  type text not null check (type in ('checking', 'savings', 'investment', 'other')),
  balance bigint not null,
  as_of date not null,
  overdraft_limit bigint not null default 0,
  status data_status not null default 'actual'
);

create table incomes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label text not null,
  amount bigint not null check (amount >= 0),
  day_of_month int not null check (day_of_month between 1 and 31),
  status data_status not null default 'actual'
);

create table obligations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label text not null,
  amount bigint not null check (amount >= 0),
  day_of_month int not null check (day_of_month between 1 and 31),
  category text not null,
  kind text not null check (kind in ('fixed', 'debt', 'tax', 'subscription')),
  end_date date,
  status data_status not null default 'actual'
);

create table debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label text not null,
  kind text not null check (kind in ('personal_loan', 'mortgage', 'consumer_credit', 'bnpl', 'overdraft', 'other')),
  principal bigint not null check (principal >= 0),
  annual_rate numeric(6, 3) not null default 0,
  monthly_payment bigint not null default 0,
  status data_status not null default 'actual'
);

create table envelopes (
  user_id uuid not null references auth.users on delete cascade,
  category text not null,
  monthly_limit bigint not null check (monthly_limit >= 0),
  essential boolean not null default false,
  primary key (user_id, category)
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  account_id uuid references accounts on delete set null,
  date date not null,
  amount bigint not null,
  label text not null,
  category text not null,
  source text not null check (source in ('manual', 'csv', 'firewall', 'open_banking')),
  created_at timestamptz not null default now(),
  unique (user_id, date, amount, label)
);
create index on transactions (user_id, date desc);

create table assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label text not null,
  value bigint not null,
  liquid boolean not null default true,
  kind text not null,
  status data_status not null default 'actual'
);

create table net_worth_snapshots (
  user_id uuid not null references auth.users on delete cascade,
  date date not null,
  net_worth bigint not null,
  primary key (user_id, date)
);

create table decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  at timestamptz not null default now(),
  request jsonb not null,
  verdict verdict not null,
  rule_ids text[] not null default '{}',
  overridden boolean not null default false,
  justification text,
  check (not overridden or length(coalesce(justification, '')) >= 15)
);

create table audit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  at timestamptz not null default now(),
  action text not null,
  detail text not null default ''
);

-- Row Level Security
do $$
declare t text;
begin
  foreach t in array array['profiles','accounts','incomes','obligations','debts','envelopes','transactions','assets','net_worth_snapshots'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "own rows" on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- Journal d'audit : lecture et ajout uniquement (immuable côté client).
alter table audit_log enable row level security;
create policy "read own audit" on audit_log for select using (user_id = auth.uid());
create policy "append own audit" on audit_log for insert with check (user_id = auth.uid());

-- Décisions : pas de suppression côté client (historique des dérogations conservé ; effacement via suppression du compte).
alter table decisions enable row level security;
create policy "read own decisions" on decisions for select using (user_id = auth.uid());
create policy "insert own decisions" on decisions for insert with check (user_id = auth.uid());
create policy "override own decisions" on decisions for update using (user_id = auth.uid()) with check (user_id = auth.uid());
