-- Freedom OS — Firewall V2 (schéma CIBLE pour la phase 2 ; non utilisé par l'app locale actuelle).

-- Transactions : heure locale, identifiant technique anti-doublon, statut, source Raccourci.
alter table transactions add column if not exists time text check (time ~ '^[0-2][0-9]:[0-5][0-9]$');
alter table transactions add column if not exists ext_id text;
alter table transactions add column if not exists status text not null default 'completed' check (status in ('pending', 'completed'));
alter table transactions drop constraint if exists transactions_source_check;
alter table transactions add constraint transactions_source_check check (source in ('manual', 'csv', 'firewall', 'shortcut', 'open_banking'));
create unique index if not exists transactions_user_ext on transactions (user_id, ext_id) where ext_id is not null;

alter table profiles add column if not exists safety_fund bigint not null default 500000;
alter table profiles add column if not exists delivery_date date;
alter table profiles add column if not exists count_transfers_as_spending boolean not null default true;

alter table decisions add column if not exists status2 text check (status2 in ('APPROVED', 'WARNING', 'BLOCKED', 'CRITICAL'));
alter table decisions add column if not exists merchant text;

-- Cycles hebdomadaires : l'enveloppe est figée à l'ouverture ; elle ne peut que baisser.
create table if not exists weekly_cycles (
  user_id uuid not null references auth.users on delete cascade,
  week_id date not null check (extract(isodow from week_id) = 1),
  envelope bigint not null check (envelope >= 0),
  computed_at timestamptz not null default now(),
  net_worth_start bigint not null,
  basis jsonb not null default '[]',
  primary key (user_id, week_id)
);
alter table weekly_cycles enable row level security;
create policy "read own cycles" on weekly_cycles for select using (user_id = auth.uid());
create policy "open own cycle" on weekly_cycles for insert with check (user_id = auth.uid());
create or replace function forbid_envelope_increase() returns trigger language plpgsql as $$
begin
  if new.envelope > old.envelope then raise exception 'Une enveloppe hebdomadaire ne peut pas augmenter'; end if;
  return new;
end $$;
create policy "lower own cycle" on weekly_cycles for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create trigger weekly_cycles_no_increase before update on weekly_cycles for each row execute function forbid_envelope_increase();

-- Dérogations : justification obligatoire et délai de réflexion ; pas de suppression côté client.
create table if not exists derogations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  ready_at timestamptz not null,
  amount bigint not null check (amount > 0),
  merchant text not null,
  category text not null,
  justification text not null check (length(justification) >= 20),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  check (ready_at > created_at)
);
alter table derogations enable row level security;
create policy "read own derogations" on derogations for select using (user_id = auth.uid());
create policy "request own derogation" on derogations for insert with check (user_id = auth.uid());
create policy "decide own derogation" on derogations for update using (user_id = auth.uid() and status = 'pending') with check (user_id = auth.uid());
create or replace function enforce_cooling_off() returns trigger language plpgsql as $$
begin
  if new.status = 'confirmed' and now() < old.ready_at then raise exception 'Délai de réflexion non écoulé'; end if;
  return new;
end $$;
create trigger derogations_cooling_off before update on derogations for each row execute function enforce_cooling_off();

-- Consentements Open Banking (lecture seule). Les jetons ne sont JAMAIS lisibles par le client :
-- ils sont stockés chiffrés et manipulés uniquement par les Edge Functions (service role).
create table if not exists bank_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  provider text not null,
  institution text not null,
  scope text not null default 'accounts:read transactions:read' check (scope not like '%payment%'),
  granted_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  token_ciphertext bytea not null
);
alter table bank_consents enable row level security;
-- Le client voit l'existence et l'échéance du consentement, et peut le révoquer ; jamais le jeton.
create policy "read own consent metadata" on bank_consents for select using (user_id = auth.uid());
create policy "revoke own consent" on bank_consents for update using (user_id = auth.uid()) with check (user_id = auth.uid() and revoked_at is not null);
revoke select (token_ciphertext) on bank_consents from authenticated, anon;
