-- ============================================================================
-- Livro Caixa · Sincronização opcional (Supabase)
-- Execute este arquivo no SQL Editor do seu projeto Supabase.
-- ============================================================================

-- Estado sincronizado por usuário. O app envia um snapshot JSON das chaves
-- locais (lançamentos, orçamento, cartões, recorrências, categorias, tema).
create table if not exists public.ledger_state (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  state      jsonb not null default '{}'::jsonb,
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);

comment on table public.ledger_state is
  'Snapshot local-first do Livro Caixa. Cada usuário acessa somente a própria linha.';

-- Row Level Security: cada usuário só enxerga e altera o próprio estado.
alter table public.ledger_state enable row level security;

drop policy if exists "ledger_state_select_own" on public.ledger_state;
create policy "ledger_state_select_own"
  on public.ledger_state for select
  using (auth.uid() = user_id);

drop policy if exists "ledger_state_insert_own" on public.ledger_state;
create policy "ledger_state_insert_own"
  on public.ledger_state for insert
  with check (auth.uid() = user_id);

drop policy if exists "ledger_state_update_own" on public.ledger_state;
create policy "ledger_state_update_own"
  on public.ledger_state for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "ledger_state_delete_own" on public.ledger_state;
create policy "ledger_state_delete_own"
  on public.ledger_state for delete
  using (auth.uid() = user_id);

-- A chave anônima pode ficar no frontend, mas não deve conseguir ler nada
-- sem uma sessão autenticada.
revoke all on public.ledger_state from anon;
grant select, insert, update, delete on public.ledger_state to authenticated;

-- Mantém updated_at coerente mesmo se alguma chamada esquecer o campo.
create or replace function public.touch_ledger_state_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists ledger_state_touch_updated_at on public.ledger_state;
create trigger ledger_state_touch_updated_at
  before update on public.ledger_state
  for each row execute function public.touch_ledger_state_updated_at();

-- ============================================================================
-- Depois de criar sua conta no app:
-- 1. Em Authentication > Providers > Email, desative "Allow new users to sign up"
--    para impedir cadastros de terceiros no seu projeto pessoal.
-- 2. Em Authentication > URL Configuration, informe a URL do GitHub Pages.
-- ============================================================================
