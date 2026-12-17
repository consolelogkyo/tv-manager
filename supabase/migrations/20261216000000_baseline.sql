-- =============================================================================
-- Baseline: estado REAL do banco de produção em 16/12/2026.
-- Reproduz as tabelas, constraints, funções, triggers e policies que haviam
-- sido criados manualmente no painel do Supabase (fora do repositório).
--
-- Idempotente: em produção, onde tudo isso já existe, rodar este arquivo não
-- muda nada. No ambiente local, ele recria o banco do zero.
-- =============================================================================

-- ------------------------------------------------------------ admins -------
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  role       text not null default 'admin'
);
alter table public.admins drop constraint if exists admins_role_check;
alter table public.admins add constraint admins_role_check check (role = any (array['admin', 'reseller']));
alter table public.admins enable row level security;

drop policy if exists "admins_select_self" on public.admins;
create policy "admins_select_self" on public.admins for select to authenticated using (user_id = auth.uid());
drop policy if exists "Usuarios leem seu proprio registro de admin" on public.admins;

revoke all on public.admins from anon;
revoke insert, update, delete on public.admins from authenticated;
grant select on public.admins to authenticated;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.admins a where a.user_id = auth.uid()); $$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end; $$;

-- ------------------------------------------------------------ panels -------
create table if not exists public.panels (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  credit_cost numeric(10, 2) not null default 5.00 check (credit_cost >= 0),
  is_active   boolean not null default true,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists panels_name_key on public.panels (lower(name));
alter table public.panels enable row level security;

-- --------------------------------------------------------- customers -------
create table if not exists public.customers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  phone       text,
  mac_address text not null,
  app_name    text,
  plan_value  numeric(10, 2) not null default 0.00,
  expires_at  date not null,
  notes       text,
  created_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  owner_id    uuid default auth.uid() references auth.users (id),
  is_reseller boolean not null default false,
  payment_date date,
  panel_id    uuid references public.panels (id) on delete set null,
  canceled_at date,
  is_internal boolean not null default false,
  constraint customers_name_len     check (char_length(name) between 1 and 120),
  constraint customers_phone_digits check (phone is null or phone ~ '^[0-9]{10,13}$'),
  constraint customers_mac_format   check (mac_address ~ '^([0-9A-F]{2}:){5}[0-9A-F]{2}$'),
  constraint customers_app_len      check (app_name is null or char_length(app_name) <= 60),
  constraint customers_notes_len    check (notes is null or char_length(notes) <= 1000),
  constraint customers_plan_value_range_check check (plan_value >= -10000.00 and plan_value <= 100000.00)
);
create index if not exists customers_expires_at_idx on public.customers (expires_at);
create index if not exists customers_mac_address_idx on public.customers (mac_address);

drop trigger if exists customers_set_updated_at on public.customers;
create trigger customers_set_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

alter table public.customers enable row level security;
revoke all on public.customers from anon;
grant select, insert, update, delete on public.customers to authenticated;

drop policy if exists "Acesso a customers baseado em cargo (admin vs reseller)" on public.customers;
create policy "Acesso a customers baseado em cargo (admin vs reseller)" on public.customers
  for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid()
                 and (a.role = 'admin' or (a.role = 'reseller' and customers.owner_id = auth.uid()))))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid()
                 and (a.role = 'admin' or (a.role = 'reseller' and customers.owner_id = auth.uid()))));

-- ------------------------------------------------- panel_credit_batches -------
create table if not exists public.panel_credit_batches (
  id                 uuid primary key default gen_random_uuid(),
  panel_id           uuid not null references public.panels (id) on delete cascade,
  label              text not null,
  unit_cost          numeric(10, 2) not null check (unit_cost >= 0),
  quantity_total     integer not null check (quantity_total > 0),
  quantity_remaining integer not null check (quantity_remaining >= 0),
  purchased_at       date not null default current_date,
  is_active          boolean not null default true,
  notes              text,
  created_by         uuid default auth.uid() references auth.users (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint panel_credit_batches_qty_check check (quantity_remaining <= quantity_total)
);
alter table public.panel_credit_batches enable row level security;

-- ------------------------------------------------------- billing_events -------
create table if not exists public.billing_events (
  id                     uuid primary key default gen_random_uuid(),
  customer_id            uuid references public.customers (id) on delete set null,
  customer_name_snapshot text not null,
  panel_id               uuid references public.panels (id) on delete set null,
  panel_name_snapshot    text,
  event_type             text not null check (event_type = any (array['new_subscription', 'renewal'])),
  reference_month        text not null check (reference_month ~ '^\d{4}-\d{2}$'),
  event_date             date not null default current_date,
  gross_amount           numeric(10, 2) not null default 0.00,
  commission_amount      numeric(10, 2) not null default 0.00,
  credit_cost            numeric(10, 2) not null default 0.00,
  is_reseller            boolean not null default false,
  is_internal            boolean not null default false,
  notes                  text,
  created_by             uuid default auth.uid() references auth.users (id),
  created_at             timestamptz not null default now(),
  credits_used           integer not null default 1 check (credits_used >= 0),
  credit_batch_id        uuid references public.panel_credit_batches (id) on delete set null
);
alter table public.billing_events enable row level security;

-- ------------------------------------------------------------- expenses -------
create table if not exists public.expenses (
  id              uuid primary key default gen_random_uuid(),
  title           text not null,
  category        text not null check (category = any (array['panel_migration', 'whatsapp_chip', 'app_license', 'marketing', 'infrastructure', 'internal_use', 'other'])),
  amount          numeric(10, 2) not null check (amount > 0),
  reference_month text not null check (reference_month ~ '^\d{4}-\d{2}$'),
  expense_date    date not null default current_date,
  customer_id     uuid references public.customers (id) on delete set null,
  panel_id        uuid references public.panels (id) on delete set null,
  notes           text,
  created_by      uuid default auth.uid() references auth.users (id),
  created_at      timestamptz not null default now(),
  credits_used    integer not null default 0 check (credits_used >= 0),
  credit_batch_id uuid references public.panel_credit_batches (id) on delete set null
);
alter table public.expenses enable row level security;

-- --------------------------------------------------------- app_settings -------
create table if not exists public.app_settings (
  id               integer primary key default 1 check (id = 1),
  credit_unit_cost numeric not null default 5.00,
  updated_at       timestamptz not null default now()
);
alter table public.app_settings enable row level security;

-- -------------------------------------------------------------- tv_apps -------
create table if not exists public.tv_apps (
  id             uuid primary key default gen_random_uuid(),
  tv_brand       text not null,
  app_name       text not null,
  priority       integer not null default 1,
  is_favorite    boolean not null default false,
  license_info   text default 'Pago (Anual)',
  activation_url text,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.tv_apps enable row level security;

-- ------------------------------------------------------- policies (admin) -------
do $$
declare t text;
begin
  foreach t in array array['panels', 'panel_credit_batches', 'billing_events', 'expenses', 'app_settings'] loop
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

drop policy if exists "Apenas admins gerenciam panels" on public.panels;
create policy "Apenas admins gerenciam panels" on public.panels for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'));

drop policy if exists "Apenas admins gerenciam panel_credit_batches" on public.panel_credit_batches;
create policy "Apenas admins gerenciam panel_credit_batches" on public.panel_credit_batches for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'));

drop policy if exists "Admins gerenciam billing_events" on public.billing_events;
create policy "Admins gerenciam billing_events" on public.billing_events for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'));

drop policy if exists "Revendedor insere billing_events proprios" on public.billing_events;
create policy "Revendedor insere billing_events proprios" on public.billing_events for insert to authenticated
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'reseller')
              and is_reseller = true and created_by = auth.uid());

drop policy if exists "Apenas admins gerenciam expenses" on public.expenses;
create policy "Apenas admins gerenciam expenses" on public.expenses for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'));

drop policy if exists "Apenas admins principais gerenciam app_settings" on public.app_settings;
create policy "Apenas admins principais gerenciam app_settings" on public.app_settings for all to authenticated
  using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
  with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'));

revoke all on public.tv_apps from anon;
grant select, insert, update, delete on public.tv_apps to authenticated;
drop policy if exists "Apenas admins gerenciam tv_apps" on public.tv_apps;
create policy "Apenas admins gerenciam tv_apps" on public.tv_apps for all to authenticated
  using (exists (select 1 from public.admins where admins.user_id = auth.uid()))
  with check (exists (select 1 from public.admins where admins.user_id = auth.uid()));

-- ---------------------------------------------- triggers legados de crédito -------
-- (Substituídos pelo novo livro de créditos na migration seguinte.)
create or replace function public.sync_billing_event_panel_snapshot()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  v_panel_id uuid; v_panel_name text; v_panel_cost numeric(10,2);
  v_batch_id uuid; v_batch_cost numeric(10,2); v_credits integer;
begin
  v_panel_id := new.panel_id;
  v_credits := coalesce(new.credits_used, 1);
  new.credits_used := v_credits;
  if v_panel_id is null and new.customer_id is not null then
    select panel_id into v_panel_id from public.customers where id = new.customer_id;
    new.panel_id := v_panel_id;
  end if;
  if v_panel_id is not null then
    select name, credit_cost into v_panel_name, v_panel_cost from public.panels where id = v_panel_id;
    if new.panel_name_snapshot is null or new.panel_name_snapshot = '' then
      new.panel_name_snapshot := v_panel_name;
    end if;
  end if;
  if new.credit_batch_id is not null then
    select unit_cost into v_batch_cost from public.panel_credit_batches where id = new.credit_batch_id;
    if new.credit_cost is null then
      new.credit_cost := round(coalesce(v_batch_cost, v_panel_cost, 0) * v_credits, 2);
    end if;
    if v_credits > 0 then
      update public.panel_credit_batches
         set quantity_remaining = greatest(0, quantity_remaining - v_credits), updated_at = now()
       where id = new.credit_batch_id;
    end if;
  elsif new.credit_cost is null then
    if v_panel_id is not null and v_credits > 0 then
      select id, unit_cost into v_batch_id, v_batch_cost from public.panel_credit_batches
       where panel_id = v_panel_id and is_active = true and quantity_remaining > 0
       order by purchased_at asc, created_at asc limit 1;
    end if;
    if v_batch_id is not null then
      new.credit_batch_id := v_batch_id;
      new.credit_cost := round(v_batch_cost * v_credits, 2);
      update public.panel_credit_batches
         set quantity_remaining = greatest(0, quantity_remaining - v_credits), updated_at = now()
       where id = v_batch_id;
    else
      new.credit_cost := round(coalesce(v_panel_cost, 0) * v_credits, 2);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.restore_batch_on_billing_event_delete()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if old.credit_batch_id is not null and coalesce(old.credits_used, 0) > 0 then
    update public.panel_credit_batches
       set quantity_remaining = least(quantity_total, quantity_remaining + old.credits_used), updated_at = now()
     where id = old.credit_batch_id;
  end if;
  return old;
end;
$$;

create or replace function public.sync_expense_credit_batch_insert()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if new.credit_batch_id is not null and coalesce(new.credits_used, 0) > 0 then
    update public.panel_credit_batches
       set quantity_remaining = greatest(0, quantity_remaining - new.credits_used), updated_at = now()
     where id = new.credit_batch_id;
  end if;
  return new;
end;
$$;

create or replace function public.restore_batch_on_expense_delete()
returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if old.credit_batch_id is not null and coalesce(old.credits_used, 0) > 0 then
    update public.panel_credit_batches
       set quantity_remaining = least(quantity_total, quantity_remaining + old.credits_used), updated_at = now()
     where id = old.credit_batch_id;
  end if;
  return old;
end;
$$;

drop trigger if exists trg_sync_billing_event_panel_snapshot on public.billing_events;
create trigger trg_sync_billing_event_panel_snapshot before insert on public.billing_events
  for each row execute function public.sync_billing_event_panel_snapshot();
drop trigger if exists trg_restore_batch_on_billing_event_delete on public.billing_events;
create trigger trg_restore_batch_on_billing_event_delete after delete on public.billing_events
  for each row execute function public.restore_batch_on_billing_event_delete();
drop trigger if exists trg_sync_expense_credit_batch_insert on public.expenses;
create trigger trg_sync_expense_credit_batch_insert after insert on public.expenses
  for each row execute function public.sync_expense_credit_batch_insert();
drop trigger if exists trg_restore_batch_on_expense_delete on public.expenses;
create trigger trg_restore_batch_on_expense_delete after delete on public.expenses
  for each row execute function public.restore_batch_on_expense_delete();
