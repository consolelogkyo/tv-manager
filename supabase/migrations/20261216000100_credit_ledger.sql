-- =============================================================================
-- Livro de créditos + financeiro (caixa e competência)
--
-- Três registros separados, gravados juntos numa única transação:
--   sales          → VENDA: o que o cliente pagou e qual período cobre
--   credit_usages  → CRÉDITO: consumo no painel (pré-pago: sai do lote FIFO;
--                    pós-pago: entra na fatura do ciclo)
--   cash_entries   → DINHEIRO: entrou/saiu da conta ou do bolso de um sócio
--
-- O saldo de cada lote é CALCULADO (quantity_total − créditos consumidos);
-- não há mais trigger alterando estoque escondido.
-- =============================================================================

-- ----------------------------------------------------------------- painéis ---
alter table public.panels add column if not exists billing_model text not null default 'prepaid';
alter table public.panels add column if not exists screens_per_credit smallint not null default 1;
alter table public.panels add column if not exists cutoff_day smallint;
alter table public.panels add column if not exists payment_day smallint;
alter table public.panels add column if not exists due_day smallint;
alter table public.panels add column if not exists low_stock_alert integer not null default 3;

alter table public.panels drop constraint if exists panels_billing_model_check;
alter table public.panels add constraint panels_billing_model_check check (billing_model in ('prepaid', 'postpaid'));
alter table public.panels drop constraint if exists panels_screens_check;
alter table public.panels add constraint panels_screens_check check (screens_per_credit between 1 and 10);
alter table public.panels drop constraint if exists panels_days_check;
alter table public.panels add constraint panels_days_check check (
  (cutoff_day is null or cutoff_day between 1 and 28)
  and (payment_day is null or payment_day between 1 and 28)
  and (due_day is null or due_day between 1 and 28)
);
alter table public.panels drop constraint if exists panels_postpaid_days;
alter table public.panels add constraint panels_postpaid_days check (
  billing_model = 'prepaid' or (cutoff_day is not null and payment_day is not null)
);
alter table public.panels drop constraint if exists panels_low_stock_check;
alter table public.panels add constraint panels_low_stock_check check (low_stock_alert between 0 and 1000);

drop trigger if exists panels_set_updated_at on public.panels;
create trigger panels_set_updated_at before update on public.panels
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- clientes ---
alter table public.customers add column if not exists panel_expires_at date;
alter table public.customers add column if not exists screens smallint not null default 1;
alter table public.customers add column if not exists plan_months smallint not null default 1;
alter table public.customers drop constraint if exists customers_screens_check;
alter table public.customers add constraint customers_screens_check check (screens between 1 and 10);
alter table public.customers drop constraint if exists customers_plan_months_check;
alter table public.customers add constraint customers_plan_months_check check (plan_months between 1 and 24);

-- --------------------------------------------------------- contas (caixa) ---
create table if not exists public.finance_accounts (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  kind       text not null check (kind in ('bank', 'partner')),
  user_id    uuid references auth.users (id) on delete set null,
  is_active  boolean not null default true,
  sort_order smallint not null default 0,
  created_at timestamptz not null default now(),
  constraint finance_accounts_name_len check (char_length(name) between 1 and 60)
);
create unique index if not exists finance_accounts_name_key on public.finance_accounts (lower(name));

insert into public.finance_accounts (name, kind, sort_order)
select v.name, v.kind, v.sort_order
from (values ('Conta principal', 'bank', 0), ('Bolso · Sócio 1', 'partner', 1), ('Bolso · Sócio 2', 'partner', 2))
  as v(name, kind, sort_order)
where not exists (select 1 from public.finance_accounts);

-- ------------------------------------------------------ faturas pós-pago ---
create table if not exists public.panel_invoices (
  id              uuid primary key default gen_random_uuid(),
  panel_id        uuid not null references public.panels (id) on delete restrict,
  cycle_start     date not null,
  cycle_end       date not null,
  payment_date    date not null,
  due_date        date,
  unit_price      numeric(10, 2) not null check (unit_price >= 0),
  amount_override numeric(10, 2) check (amount_override >= 0),
  paid_amount     numeric(10, 2) check (paid_amount >= 0),
  paid_at         date,
  paid_account_id uuid references public.finance_accounts (id) on delete restrict,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint panel_invoices_cycle_check check (cycle_end >= cycle_start),
  constraint panel_invoices_paid_check check ((paid_at is null) = (paid_amount is null)),
  constraint panel_invoices_unique_cycle unique (panel_id, cycle_end)
);
create index if not exists panel_invoices_panel_idx on public.panel_invoices (panel_id, cycle_start);
drop trigger if exists panel_invoices_set_updated_at on public.panel_invoices;
create trigger panel_invoices_set_updated_at before update on public.panel_invoices
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------ vendas ---
create table if not exists public.sales (
  id                uuid primary key default gen_random_uuid(),
  customer_id       uuid references public.customers (id) on delete set null,
  customer_name     text not null,
  kind              text not null check (kind in ('new', 'renewal')),
  charge_type       text not null default 'paid' check (charge_type in ('paid', 'family', 'courtesy')),
  paid_at           date not null,
  service_start     date not null,
  service_end       date not null,
  months            smallint not null default 1 check (months between 1 and 24),
  screens           smallint not null default 1 check (screens between 1 and 10),
  gross_amount      numeric(10, 2) not null default 0 check (gross_amount >= 0),
  commission_amount numeric(10, 2) not null default 0 check (commission_amount >= 0),
  is_reseller       boolean not null default false,
  account_id        uuid references public.finance_accounts (id) on delete restrict,
  notes             text,
  legacy_event_id   uuid unique,
  created_by        uuid default auth.uid() references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  constraint sales_commission_le_gross check (commission_amount <= gross_amount),
  constraint sales_free_is_zero check (charge_type = 'paid' or gross_amount = 0),
  constraint sales_service_check check (service_end >= service_start)
);
create index if not exists sales_customer_idx on public.sales (customer_id);
create index if not exists sales_paid_at_idx on public.sales (paid_at);

-- ------------------------------------------------------- consumo de crédito ---
create table if not exists public.credit_usages (
  id               uuid primary key default gen_random_uuid(),
  panel_id         uuid not null references public.panels (id) on delete restrict,
  customer_id      uuid references public.customers (id) on delete set null,
  customer_name    text,
  kind             text not null check (kind in ('activation', 'renewal', 'panel_renewal', 'migration', 'test', 'adjustment', 'other')),
  credits          integer not null,
  screens          smallint not null default 1 check (screens between 1 and 10),
  panel_months     smallint not null default 1 check (panel_months between 1 and 24),
  used_at          date not null,
  panel_expires_at date,
  batch_id         uuid references public.panel_credit_batches (id) on delete restrict,
  invoice_id       uuid references public.panel_invoices (id) on delete restrict,
  unit_cost        numeric(10, 2) check (unit_cost >= 0),
  sale_id          uuid references public.sales (id) on delete set null,
  notes            text,
  legacy_ref       text,
  created_by       uuid default auth.uid() references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  constraint credit_usages_credits_check check (credits <> 0 and (credits > 0 or kind = 'adjustment'))
);
create index if not exists credit_usages_panel_idx on public.credit_usages (panel_id, used_at);
create index if not exists credit_usages_customer_idx on public.credit_usages (customer_id);
create index if not exists credit_usages_batch_idx on public.credit_usages (batch_id);
create index if not exists credit_usages_invoice_idx on public.credit_usages (invoice_id);
create index if not exists credit_usages_sale_idx on public.credit_usages (sale_id);

-- ------------------------------------------------------------- despesas ---
alter table public.expenses add column if not exists account_id uuid references public.finance_accounts (id) on delete restrict;

-- --------------------------------------------------------------- caixa ---
create table if not exists public.cash_entries (
  id                 uuid primary key default gen_random_uuid(),
  account_id         uuid not null references public.finance_accounts (id) on delete restrict,
  entry_date         date not null,
  amount             numeric(10, 2) not null check (amount <> 0),
  category           text not null check (category in (
    'sale', 'credit_purchase', 'panel_invoice', 'expense', 'interest',
    'partner_contribution', 'partner_reimbursement', 'partner_withdrawal', 'adjustment', 'other')),
  description        text not null,
  partner_account_id uuid references public.finance_accounts (id) on delete restrict,
  sale_id            uuid references public.sales (id) on delete cascade,
  batch_id           uuid references public.panel_credit_batches (id) on delete cascade,
  invoice_id         uuid references public.panel_invoices (id) on delete cascade,
  expense_id         uuid references public.expenses (id) on delete cascade,
  transfer_group     uuid,
  created_by         uuid default auth.uid() references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  constraint cash_entries_description_len check (char_length(description) between 1 and 200)
);
create index if not exists cash_entries_account_idx on public.cash_entries (account_id, entry_date);
create index if not exists cash_entries_date_idx on public.cash_entries (entry_date);

-- -------------------------------------------- RLS: somente admins principais ---
do $$
declare t text;
begin
  foreach t in array array['finance_accounts', 'panel_invoices', 'sales', 'credit_usages', 'cash_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "admin_all" on public.%I', t);
    execute format($p$create policy "admin_all" on public.%I for all to authenticated
      using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
      with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))$p$, t);
  end loop;
end $$;

-- O revendedor deixa de gravar direto no livro antigo (agora só via RPC).
drop policy if exists "Revendedor insere billing_events proprios" on public.billing_events;

-- Fim dos triggers que mexiam no estoque por baixo dos panos.
drop trigger if exists trg_sync_billing_event_panel_snapshot on public.billing_events;
drop trigger if exists trg_restore_batch_on_billing_event_delete on public.billing_events;
drop trigger if exists trg_sync_expense_credit_batch_insert on public.expenses;
drop trigger if exists trg_restore_batch_on_expense_delete on public.expenses;

-- =============================================================================
-- Funções auxiliares (SECURITY DEFINER com checagem explícita de cargo)
-- =============================================================================

create or replace function public.tvm_role()
returns text language sql stable security definer set search_path = ''
as $$ select a.role from public.admins a where a.user_id = auth.uid(); $$;

create or replace function public.tvm_require_admin()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(public.tvm_role(), '') <> 'admin' then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.tvm_bank_account()
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.finance_accounts where kind = 'bank' and is_active
  order by sort_order, created_at limit 1;
$$;

-- Dia D do mês de uma data (dia limitado a 28, então sempre existe).
create or replace function public.tvm_day_in_month(p_ref date, p_day smallint)
returns date language sql immutable set search_path = ''
as $$ select make_date(extract(year from p_ref)::int, extract(month from p_ref)::int, p_day::int); $$;

-- Créditos restantes de um lote (total − consumos registrados).
create or replace function public.tvm_batch_remaining(p_batch uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select b.quantity_total - coalesce((select sum(u.credits) from public.credit_usages u where u.batch_id = b.id), 0)::int
  from public.panel_credit_batches b where b.id = p_batch;
$$;

-- Fatura (ciclo) do painel pós-pago que contém a data; cria se não existir.
create or replace function public.tvm_invoice_for(p_panel uuid, p_date date)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_panel public.panels%rowtype;
  v_id uuid;
  v_end date;
  v_start date;
  v_prev_end date;
  v_pay date;
  v_due date;
begin
  select id into v_id from public.panel_invoices
   where panel_id = p_panel and p_date between cycle_start and cycle_end
   order by cycle_end limit 1;
  if v_id is not null then return v_id; end if;

  select * into v_panel from public.panels where id = p_panel;
  if v_panel.billing_model <> 'postpaid' then
    raise exception 'Painel % não é pós-pago', v_panel.name;
  end if;

  -- No dia do corte começa um ciclo novo: o ciclo vai do dia do corte até a
  -- véspera do corte seguinte (ex.: corte 10 → de 10/11 a 09/12; quem
  -- ativa/renova no dia 10 já entra na fatura seguinte).
  if extract(day from p_date) < v_panel.cutoff_day then
    v_end := public.tvm_day_in_month(p_date, v_panel.cutoff_day) - 1;
  else
    v_end := public.tvm_day_in_month((p_date + interval '1 month')::date, v_panel.cutoff_day) - 1;
  end if;
  v_start := ((v_end + 1) - interval '1 month')::date;

  -- Não sobrepõe a fatura anterior (ex.: primeiro ciclo mais longo).
  select max(cycle_end) into v_prev_end from public.panel_invoices
   where panel_id = p_panel and cycle_end < v_end;
  if v_prev_end is not null and v_prev_end >= v_start then
    v_start := v_prev_end + 1;
  end if;

  v_pay := public.tvm_day_in_month(v_end, v_panel.payment_day);
  if v_pay < v_end then v_pay := (v_pay + interval '1 month')::date; end if;
  if v_panel.due_day is not null then
    v_due := public.tvm_day_in_month(v_end, v_panel.due_day);
    if v_due < v_pay then v_due := (v_due + interval '1 month')::date; end if;
  end if;

  insert into public.panel_invoices (panel_id, cycle_start, cycle_end, payment_date, due_date, unit_price)
  values (p_panel, v_start, v_end, v_pay, v_due, v_panel.credit_cost)
  on conflict (panel_id, cycle_end) do update set updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

-- Consumo de créditos: o coração do sistema.
--  • pós-pago → 1 linha vinculada à fatura do ciclo (custo = preço da fatura);
--  • pré-pago → baixa FIFO dos lotes (pode dividir em várias linhas); o que
--    faltar de estoque fica registrado "sem lote" com o custo de referência
--    do painel e aparece como alerta para comprar créditos;
--  • custo avulso (p_unit_cost) → não baixa estoque (ex.: crédito bonificado).
create or replace function public.tvm_consume(
  p_panel uuid, p_customer uuid, p_customer_name text, p_kind text, p_credits integer,
  p_screens smallint, p_panel_months smallint, p_used_at date, p_panel_expires_at date,
  p_sale uuid, p_notes text, p_batch uuid default null, p_unit_cost numeric default null
)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_panel public.panels%rowtype;
  v_need integer := p_credits;
  v_take integer;
  v_rem integer;
  v_batch record;
  v_rows integer := 0;
begin
  select * into v_panel from public.panels where id = p_panel;
  if not found then raise exception 'Painel não encontrado'; end if;
  if p_credits is null or p_credits = 0 then return 0; end if;

  if v_panel.billing_model = 'postpaid' then
    insert into public.credit_usages (panel_id, customer_id, customer_name, kind, credits, screens, panel_months,
      used_at, panel_expires_at, invoice_id, unit_cost, sale_id, notes)
    values (p_panel, p_customer, p_customer_name, p_kind, p_credits, coalesce(p_screens, 1), coalesce(p_panel_months, 1),
      p_used_at, p_panel_expires_at, public.tvm_invoice_for(p_panel, p_used_at), p_unit_cost, p_sale, p_notes);
    return 1;
  end if;

  -- Pré-pago com custo avulso, ou ajuste negativo (devolução): sem FIFO.
  if (p_unit_cost is not null and p_batch is null) or p_credits < 0 then
    insert into public.credit_usages (panel_id, customer_id, customer_name, kind, credits, screens, panel_months,
      used_at, panel_expires_at, batch_id, unit_cost, sale_id, notes)
    values (p_panel, p_customer, p_customer_name, p_kind, p_credits, coalesce(p_screens, 1), coalesce(p_panel_months, 1),
      p_used_at, p_panel_expires_at, p_batch,
      coalesce(p_unit_cost, (select unit_cost from public.panel_credit_batches where id = p_batch), v_panel.credit_cost),
      p_sale, p_notes);
    return 1;
  end if;

  -- Serializa consumos concorrentes do mesmo painel.
  perform 1 from public.panel_credit_batches where panel_id = p_panel for update;

  for v_batch in
    select b.id, b.unit_cost from public.panel_credit_batches b
     where b.panel_id = p_panel and (b.id = p_batch or (b.is_active and p_batch is distinct from b.id))
     order by (b.id = p_batch) desc nulls last, b.purchased_at, b.created_at, b.id
  loop
    exit when v_need <= 0;
    v_rem := public.tvm_batch_remaining(v_batch.id);
    continue when v_rem <= 0;
    v_take := least(v_rem, v_need);
    insert into public.credit_usages (panel_id, customer_id, customer_name, kind, credits, screens, panel_months,
      used_at, panel_expires_at, batch_id, unit_cost, sale_id, notes)
    values (p_panel, p_customer, p_customer_name, p_kind, v_take, coalesce(p_screens, 1), coalesce(p_panel_months, 1),
      p_used_at, p_panel_expires_at, v_batch.id, v_batch.unit_cost, p_sale, p_notes);
    v_need := v_need - v_take;
    v_rows := v_rows + 1;
  end loop;

  if v_need > 0 then
    insert into public.credit_usages (panel_id, customer_id, customer_name, kind, credits, screens, panel_months,
      used_at, panel_expires_at, batch_id, unit_cost, sale_id, notes)
    values (p_panel, p_customer, p_customer_name, p_kind, v_need, coalesce(p_screens, 1), coalesce(p_panel_months, 1),
      p_used_at, p_panel_expires_at, null, v_panel.credit_cost, p_sale,
      concat_ws(' · ', p_notes, 'Sem estoque no momento do consumo'));
    v_rows := v_rows + 1;
  end if;
  return v_rows;
end;
$$;

-- Entrada de caixa de uma venda (valor líquido que de fato entra).
create or replace function public.tvm_sync_sale_cash(p_sale uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v public.sales%rowtype;
  v_net numeric(10, 2);
begin
  delete from public.cash_entries where sale_id = p_sale;
  select * into v from public.sales where id = p_sale;
  if not found then return; end if;
  v_net := v.gross_amount - v.commission_amount;
  if v_net > 0 then
    insert into public.cash_entries (account_id, entry_date, amount, category, description, sale_id)
    values (coalesce(v.account_id, public.tvm_bank_account()), v.paid_at, v_net, 'sale',
      left(case v.kind when 'new' then 'Nova assinatura · ' else 'Renovação · ' end || v.customer_name, 200), v.id);
  end if;
end;
$$;

-- =============================================================================
-- RPCs públicas (chamadas pelas Server Actions)
-- =============================================================================

-- Registra uma venda (nova/renovação), opcionalmente com consumo de crédito.
-- Usado na renovação, no cadastro e para lançar histórico retroativo.
-- p_replace_id: substitui uma venda existente (edição) na mesma transação.
create or replace function public.tvm_record_sale(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := public.tvm_role();
  v_customer public.customers%rowtype;
  v_sale uuid;
  v_months smallint := coalesce((p ->> 'months')::smallint, 1);
  v_paid_at date := (p ->> 'paid_at')::date;
  v_service_end date := (p ->> 'service_end')::date;
  v_service_start date := (p ->> 'service_start')::date;
  v_charge text := coalesce(p ->> 'charge_type', 'paid');
  v_gross numeric(10, 2) := coalesce((p ->> 'gross_amount')::numeric, 0);
  v_commission numeric(10, 2);
  v_reseller boolean;
  v_name text;
  v_replace uuid := (p ->> 'replace_id')::uuid;
  v_consume jsonb := p -> 'consume';
  v_panel uuid;
begin
  if v_role is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if v_paid_at is null then raise exception 'Data do pagamento obrigatória'; end if;

  if (p ->> 'customer_id') is not null then
    select * into v_customer from public.customers where id = (p ->> 'customer_id')::uuid;
    if not found then raise exception 'Cliente não encontrado'; end if;
    if v_role = 'reseller' and v_customer.owner_id is distinct from auth.uid() then
      raise exception 'Acesso negado' using errcode = '42501';
    end if;
  elsif v_role <> 'admin' then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;

  if v_role = 'reseller' and (v_replace is not null or v_charge <> 'paid') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;

  v_name := coalesce(nullif(v_customer.name, ''), nullif(p ->> 'customer_name', ''), 'Cliente');
  v_reseller := coalesce(v_customer.is_reseller, (p ->> 'is_reseller')::boolean, false);
  if v_charge <> 'paid' then v_gross := 0; end if;
  -- Comissão do revendedor: R$ 10 por mês de serviço (regra única).
  v_commission := case when v_reseller and v_gross > 0 then least(v_gross, 10 * v_months) else 0 end;
  if (p ->> 'commission_amount') is not null and v_role = 'admin' then
    v_commission := least(v_gross, (p ->> 'commission_amount')::numeric);
  end if;

  if v_service_end is null then v_service_end := (v_paid_at + make_interval(months => v_months))::date; end if;
  if v_service_start is null then v_service_start := (v_service_end - make_interval(months => v_months))::date; end if;
  if v_service_start > v_service_end then v_service_start := v_service_end; end if;

  insert into public.sales (customer_id, customer_name, kind, charge_type, paid_at, service_start, service_end,
    months, screens, gross_amount, commission_amount, is_reseller, account_id, notes)
  values (v_customer.id, v_name, coalesce(p ->> 'kind', 'renewal'), v_charge, v_paid_at, v_service_start, v_service_end,
    v_months, coalesce((p ->> 'screens')::smallint, 1), v_gross, v_commission, v_reseller,
    case when v_role = 'admin' then (p ->> 'account_id')::uuid end, nullif(p ->> 'notes', ''))
  returning id into v_sale;

  if v_replace is not null then
    update public.credit_usages set sale_id = v_sale where sale_id = v_replace;
    delete from public.sales where id = v_replace;
  end if;

  perform public.tvm_sync_sale_cash(v_sale);

  -- Consumo de crédito junto com a venda.
  if v_consume is not null and jsonb_typeof(v_consume) = 'object' then
    v_panel := coalesce((v_consume ->> 'panel_id')::uuid, v_customer.panel_id);
    if v_role = 'reseller' then v_panel := v_customer.panel_id; end if;
    if v_panel is not null and coalesce((v_consume ->> 'credits')::int, 0) <> 0 then
      perform public.tvm_consume(
        v_panel, v_customer.id, v_name,
        coalesce(v_consume ->> 'kind', case when p ->> 'kind' = 'new' then 'activation' else 'renewal' end),
        (v_consume ->> 'credits')::int,
        coalesce((v_consume ->> 'screens')::smallint, (p ->> 'screens')::smallint, 1::smallint),
        coalesce((v_consume ->> 'panel_months')::smallint, v_months),
        coalesce((v_consume ->> 'used_at')::date, v_paid_at),
        (v_consume ->> 'panel_expires_at')::date,
        v_sale, nullif(v_consume ->> 'notes', ''),
        case when v_role = 'admin' then (v_consume ->> 'batch_id')::uuid end,
        case when v_role = 'admin' then (v_consume ->> 'unit_cost')::numeric end
      );
      if v_customer.id is not null and (v_consume ->> 'panel_expires_at') is not null then
        update public.customers
           set panel_expires_at = greatest(coalesce(panel_expires_at, (v_consume ->> 'panel_expires_at')::date),
                                           (v_consume ->> 'panel_expires_at')::date)
         where id = v_customer.id;
      end if;
    end if;
  end if;

  return v_sale;
end;
$$;

-- Renovação: atualiza o vencimento (com controle de concorrência) e registra
-- venda + crédito + caixa de uma vez só.
create or replace function public.tvm_renew_customer(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := public.tvm_role();
  v_customer public.customers%rowtype;
  v_new_exp date := (p ->> 'new_expires_at')::date;
  v_payload jsonb;
begin
  if v_role is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into v_customer from public.customers where id = (p ->> 'customer_id')::uuid for update;
  if not found then raise exception 'Cliente não encontrado'; end if;
  if v_role = 'reseller' and v_customer.owner_id is distinct from auth.uid() then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if (p ->> 'expected_expires_at') is not null and v_customer.expires_at <> (p ->> 'expected_expires_at')::date then
    raise exception 'CONCURRENT_UPDATE' using errcode = 'P0001';
  end if;
  if v_new_exp is null then raise exception 'Novo vencimento obrigatório'; end if;

  update public.customers set
    expires_at = v_new_exp,
    canceled_at = null,
    plan_months = coalesce((p ->> 'plan_months')::smallint, plan_months),
    screens = coalesce((p ->> 'screens')::smallint, screens),
    plan_value = case when coalesce((p ->> 'update_plan_value')::boolean, false)
                       and coalesce(p ->> 'charge_type', 'paid') = 'paid'
                       and not is_internal
                      then coalesce((p ->> 'gross_amount')::numeric, plan_value) else plan_value end
  where id = v_customer.id;

  v_payload := p || jsonb_build_object('kind', 'renewal', 'service_end', v_new_exp);
  return public.tvm_record_sale(v_payload);
end;
$$;

-- Cadastro de cliente + venda inicial + ativação no painel (tudo ou nada).
create or replace function public.tvm_create_customer(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := public.tvm_role();
  v_c jsonb := p -> 'customer';
  v_id uuid;
  v_panel uuid;
begin
  if v_role is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  v_panel := case when v_role = 'admin' then (v_c ->> 'panel_id')::uuid end;

  insert into public.customers (name, phone, mac_address, app_name, plan_value, expires_at, notes, created_by,
    owner_id, is_reseller, payment_date, panel_id, is_internal, panel_expires_at, screens, plan_months)
  values (v_c ->> 'name', nullif(v_c ->> 'phone', ''), v_c ->> 'mac_address', nullif(v_c ->> 'app_name', ''),
    coalesce((v_c ->> 'plan_value')::numeric, 0), (v_c ->> 'expires_at')::date, nullif(v_c ->> 'notes', ''),
    (select email from auth.users where id = auth.uid()), auth.uid(), v_role = 'reseller',
    case when v_role = 'admin' then (v_c ->> 'payment_date')::date end, v_panel,
    case when v_role = 'admin' then coalesce((v_c ->> 'is_internal')::boolean, false) else false end,
    case when v_role = 'admin' then (v_c ->> 'panel_expires_at')::date end,
    coalesce((v_c ->> 'screens')::smallint, 1), coalesce((v_c ->> 'plan_months')::smallint, 1))
  returning id into v_id;

  if p ? 'sale' and jsonb_typeof(p -> 'sale') = 'object' then
    perform public.tvm_record_sale((p -> 'sale') || jsonb_build_object(
      'customer_id', v_id, 'kind', 'new', 'service_end', v_c ->> 'expires_at'));
  end if;
  return v_id;
end;
$$;

-- Consumo de crédito avulso (renovar no painel um plano longo, migração,
-- teste, ajuste de estoque, lançamento retroativo).
create or replace function public.tvm_record_credit_usage(p jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_customer public.customers%rowtype;
  v_rows integer;
  v_exp date := (p ->> 'panel_expires_at')::date;
begin
  perform public.tvm_require_admin();
  if (p ->> 'replace_id') is not null then
    delete from public.credit_usages where id = (p ->> 'replace_id')::uuid;
  end if;
  if (p ->> 'customer_id') is not null then
    select * into v_customer from public.customers where id = (p ->> 'customer_id')::uuid;
  end if;

  v_rows := public.tvm_consume(
    (p ->> 'panel_id')::uuid, v_customer.id, coalesce(v_customer.name, nullif(p ->> 'customer_name', '')),
    coalesce(p ->> 'kind', 'other'), (p ->> 'credits')::int,
    coalesce((p ->> 'screens')::smallint, v_customer.screens, 1::smallint),
    coalesce((p ->> 'panel_months')::smallint, 1::smallint),
    (p ->> 'used_at')::date, v_exp, (p ->> 'sale_id')::uuid, nullif(p ->> 'notes', ''),
    (p ->> 'batch_id')::uuid, (p ->> 'unit_cost')::numeric);

  if v_customer.id is not null and v_exp is not null then
    update public.customers set panel_expires_at = greatest(coalesce(panel_expires_at, v_exp), v_exp)
     where id = v_customer.id;
  end if;
  if v_customer.id is not null and coalesce((p ->> 'move_customer')::boolean, false) then
    update public.customers set panel_id = (p ->> 'panel_id')::uuid where id = v_customer.id;
  end if;
  return v_rows;
end;
$$;

-- Compra de lote pré-pago + saída de caixa (pode ser dividida entre contas,
-- ex.: parte do bolso de um sócio, parte da conta).
create or replace function public.tvm_save_batch(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_panel public.panels%rowtype;
  v_total numeric(10, 2);
  v_label text := p ->> 'label';
  v_used integer;
  f jsonb;
begin
  perform public.tvm_require_admin();
  select * into v_panel from public.panels where id = (p ->> 'panel_id')::uuid;
  if not found then raise exception 'Painel não encontrado'; end if;
  if v_panel.billing_model <> 'prepaid' then raise exception 'Lotes são apenas para painéis pré-pagos'; end if;

  if v_id is null then
    insert into public.panel_credit_batches (panel_id, label, unit_cost, quantity_total, quantity_remaining, purchased_at, is_active, notes)
    values (v_panel.id, v_label, (p ->> 'unit_cost')::numeric, (p ->> 'quantity_total')::int, (p ->> 'quantity_total')::int,
      (p ->> 'purchased_at')::date, coalesce((p ->> 'is_active')::boolean, true), nullif(p ->> 'notes', ''))
    returning id into v_id;
  else
    select coalesce(sum(credits), 0) into v_used from public.credit_usages where batch_id = v_id;
    if (p ->> 'quantity_total')::int < v_used then
      raise exception 'O lote já tem % créditos consumidos', v_used;
    end if;
    update public.panel_credit_batches set panel_id = v_panel.id, label = v_label, unit_cost = (p ->> 'unit_cost')::numeric,
      quantity_total = (p ->> 'quantity_total')::int, quantity_remaining = (p ->> 'quantity_total')::int - v_used,
      purchased_at = (p ->> 'purchased_at')::date, is_active = coalesce((p ->> 'is_active')::boolean, true),
      notes = nullif(p ->> 'notes', ''), updated_at = now()
    where id = v_id;
    -- Consumos já feitos mantêm o custo do lote atualizado.
    update public.credit_usages set unit_cost = (p ->> 'unit_cost')::numeric where batch_id = v_id;
  end if;

  delete from public.cash_entries where batch_id = v_id;
  v_total := round((p ->> 'unit_cost')::numeric * (p ->> 'quantity_total')::int, 2);
  if v_total > 0 then
    if jsonb_typeof(p -> 'funding') = 'array' and jsonb_array_length(p -> 'funding') > 0 then
      for f in select * from jsonb_array_elements(p -> 'funding') loop
        if coalesce((f ->> 'amount')::numeric, 0) > 0 then
          insert into public.cash_entries (account_id, entry_date, amount, category, description, batch_id)
          values ((f ->> 'account_id')::uuid, (p ->> 'purchased_at')::date, -(f ->> 'amount')::numeric, 'credit_purchase',
            left('Compra de créditos · ' || v_panel.name || ' · ' || v_label, 200), v_id);
        end if;
      end loop;
    else
      insert into public.cash_entries (account_id, entry_date, amount, category, description, batch_id)
      values (coalesce((p ->> 'account_id')::uuid, public.tvm_bank_account()), (p ->> 'purchased_at')::date, -v_total,
        'credit_purchase', left('Compra de créditos · ' || v_panel.name || ' · ' || v_label, 200), v_id);
    end if;
  end if;
  return v_id;
end;
$$;

-- Fatura pós-pago: preço, ajuste de valor e pagamento (gera saída de caixa).
create or replace function public.tvm_save_invoice(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_inv public.panel_invoices%rowtype;
  v_panel_name text;
begin
  perform public.tvm_require_admin();
  update public.panel_invoices set
    unit_price = coalesce((p ->> 'unit_price')::numeric, unit_price),
    amount_override = case when p ? 'amount_override' then (p ->> 'amount_override')::numeric else amount_override end,
    cycle_start = coalesce((p ->> 'cycle_start')::date, cycle_start),
    payment_date = coalesce((p ->> 'payment_date')::date, payment_date),
    due_date = case when p ? 'due_date' then (p ->> 'due_date')::date else due_date end,
    paid_amount = case when p ? 'paid_amount' then (p ->> 'paid_amount')::numeric else paid_amount end,
    paid_at = case when p ? 'paid_at' then (p ->> 'paid_at')::date else paid_at end,
    paid_account_id = case when p ? 'paid_account_id' then (p ->> 'paid_account_id')::uuid else paid_account_id end,
    notes = case when p ? 'notes' then nullif(p ->> 'notes', '') else notes end
  where id = v_id
  returning * into v_inv;
  if not found then raise exception 'Fatura não encontrada'; end if;

  delete from public.cash_entries where invoice_id = v_id;
  if v_inv.paid_at is not null and v_inv.paid_amount > 0 then
    select name into v_panel_name from public.panels where id = v_inv.panel_id;
    insert into public.cash_entries (account_id, entry_date, amount, category, description, invoice_id)
    values (coalesce(v_inv.paid_account_id, public.tvm_bank_account()), v_inv.paid_at, -v_inv.paid_amount, 'panel_invoice',
      left('Fatura ' || v_panel_name || ' · ciclo até ' || to_char(v_inv.cycle_end, 'DD/MM/YYYY'), 200), v_id);
  end if;
  return v_id;
end;
$$;

-- Abre (ou devolve) a fatura de um painel pós-pago para uma data.
create or replace function public.tvm_open_invoice(p_panel uuid, p_date date)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  perform public.tvm_require_admin();
  return public.tvm_invoice_for(p_panel, p_date);
end;
$$;

-- Despesa + saída de caixa.
create or replace function public.tvm_save_expense(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_x public.expenses%rowtype;
begin
  perform public.tvm_require_admin();
  if v_id is null then
    insert into public.expenses (title, category, amount, reference_month, expense_date, customer_id, panel_id, notes, account_id, credits_used)
    values (p ->> 'title', p ->> 'category', (p ->> 'amount')::numeric, p ->> 'reference_month', (p ->> 'expense_date')::date,
      (p ->> 'customer_id')::uuid, (p ->> 'panel_id')::uuid, nullif(p ->> 'notes', ''), (p ->> 'account_id')::uuid, 0)
    returning * into v_x;
  else
    update public.expenses set title = p ->> 'title', category = p ->> 'category', amount = (p ->> 'amount')::numeric,
      reference_month = p ->> 'reference_month', expense_date = (p ->> 'expense_date')::date,
      customer_id = (p ->> 'customer_id')::uuid, panel_id = (p ->> 'panel_id')::uuid, notes = nullif(p ->> 'notes', ''),
      account_id = (p ->> 'account_id')::uuid
    where id = v_id returning * into v_x;
    if not found then raise exception 'Despesa não encontrada'; end if;
  end if;

  delete from public.cash_entries where expense_id = v_x.id;
  insert into public.cash_entries (account_id, entry_date, amount, category, description, expense_id)
  values (coalesce(v_x.account_id, public.tvm_bank_account()), v_x.expense_date, -v_x.amount, 'expense', left(v_x.title, 200), v_x.id);
  return v_x.id;
end;
$$;

-- Movimentos entre caixa e sócios: devolução de aporte e retirada de lucro.
create or replace function public.tvm_partner_movement(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_group uuid := gen_random_uuid();
  v_kind text := p ->> 'kind';
  v_amount numeric(10, 2) := (p ->> 'amount')::numeric;
  v_partner public.finance_accounts%rowtype;
  v_from uuid := coalesce((p ->> 'from_account_id')::uuid, public.tvm_bank_account());
  v_date date := (p ->> 'entry_date')::date;
begin
  perform public.tvm_require_admin();
  if v_amount is null or v_amount <= 0 then raise exception 'Valor inválido'; end if;
  select * into v_partner from public.finance_accounts where id = (p ->> 'partner_account_id')::uuid and kind = 'partner';
  if not found then raise exception 'Sócio não encontrado'; end if;

  if v_kind = 'reimbursement' then
    insert into public.cash_entries (account_id, entry_date, amount, category, description, partner_account_id, transfer_group)
    values (v_from, v_date, -v_amount, 'partner_reimbursement', left('Devolução de aporte · ' || v_partner.name, 200), v_partner.id, v_group),
           (v_partner.id, v_date, v_amount, 'partner_reimbursement', left('Devolução recebida do caixa', 200), v_partner.id, v_group);
  elsif v_kind = 'contribution' then
    insert into public.cash_entries (account_id, entry_date, amount, category, description, partner_account_id, transfer_group)
    values (v_from, v_date, v_amount, 'partner_contribution', left('Aporte · ' || v_partner.name, 200), v_partner.id, v_group),
           (v_partner.id, v_date, -v_amount, 'partner_contribution', left('Aporte feito ao caixa', 200), v_partner.id, v_group);
  elsif v_kind = 'withdrawal' then
    insert into public.cash_entries (account_id, entry_date, amount, category, description, partner_account_id, transfer_group)
    values (v_from, v_date, -v_amount, 'partner_withdrawal', left('Retirada de lucro · ' || v_partner.name, 200), v_partner.id, v_group);
  else
    raise exception 'Tipo de movimento inválido';
  end if;
  return v_group;
end;
$$;

-- Permissões das funções: nada para anon; RPCs públicas para authenticated
-- (cada uma checa o cargo por dentro). Auxiliares internas ficam fechadas.
do $$
declare f text;
begin
  foreach f in array array[
    'tvm_role()', 'tvm_require_admin()', 'tvm_bank_account()', 'tvm_day_in_month(date, smallint)',
    'tvm_batch_remaining(uuid)', 'tvm_invoice_for(uuid, date)', 'tvm_sync_sale_cash(uuid)',
    'tvm_consume(uuid, uuid, text, text, integer, smallint, smallint, date, date, uuid, text, uuid, numeric)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'tvm_record_sale(jsonb)', 'tvm_renew_customer(jsonb)', 'tvm_create_customer(jsonb)',
    'tvm_record_credit_usage(jsonb)', 'tvm_save_batch(jsonb)', 'tvm_save_invoice(jsonb)',
    'tvm_open_invoice(uuid, date)', 'tvm_save_expense(jsonb)', 'tvm_partner_movement(jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant execute on function public.tvm_role() to authenticated;

-- =============================================================================
-- Migração dos dados existentes (genérica; a correção fina do histórico é
-- feita depois, conferindo com a planilha).
-- =============================================================================
create or replace function public.tvm_backfill_legacy()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  e record;
  v_sale uuid;
  v_months smallint;
  v_unit numeric(10, 2);
  v_bank uuid := public.tvm_bank_account();
  x record;
begin
  if exists (select 1 from public.sales) or exists (select 1 from public.credit_usages) then
    return; -- já migrado
  end if;

  for e in select * from public.billing_events order by event_date, created_at loop
    v_months := coalesce(
      case
        when e.notes ~* '60 dias' then 2
        when e.notes ~* '(\d+)\s*m[eê]s' then substring(e.notes from '(\d+)\s*m[eê]s')::smallint
        when e.notes ~* '(\d+)\s*meses' then substring(e.notes from '(\d+)\s*meses')::smallint
      end, 1);
    insert into public.sales (customer_id, customer_name, kind, charge_type, paid_at, service_start, service_end,
      months, gross_amount, commission_amount, is_reseller, account_id, notes, legacy_event_id, created_by, created_at)
    values (e.customer_id, e.customer_name_snapshot,
      case e.event_type when 'new_subscription' then 'new' else 'renewal' end,
      case when e.is_internal then 'family' when e.gross_amount = 0 then 'courtesy' else 'paid' end,
      e.event_date, e.event_date, (e.event_date + make_interval(months => v_months))::date, v_months,
      case when e.is_internal then 0 else e.gross_amount end, least(e.commission_amount, e.gross_amount),
      e.is_reseller, v_bank, e.notes, e.id, e.created_by, e.created_at)
    returning id into v_sale;
    perform public.tvm_sync_sale_cash(v_sale);

    if e.panel_id is not null and e.credits_used > 0 then
      v_unit := round(e.credit_cost / e.credits_used, 2);
      insert into public.credit_usages (panel_id, customer_id, customer_name, kind, credits, panel_months, used_at,
        panel_expires_at, batch_id, unit_cost, sale_id, notes, legacy_ref, created_by, created_at)
      values (e.panel_id, e.customer_id, e.customer_name_snapshot,
        case e.event_type when 'new_subscription' then 'activation' else 'renewal' end,
        e.credits_used, e.credits_used, e.event_date, (e.event_date + make_interval(months => e.credits_used))::date,
        e.credit_batch_id, v_unit, v_sale, null, 'billing_event:' || e.id, e.created_by, e.created_at);
    end if;
  end loop;

  -- Despesas que eram consumo de crédito viram consumo de crédito.
  for x in select * from public.expenses where credits_used > 0 and panel_id is not null loop
    insert into public.credit_usages (panel_id, customer_id, kind, credits, used_at, batch_id, unit_cost, notes, legacy_ref, created_by, created_at)
    values (x.panel_id, x.customer_id, 'migration', x.credits_used, x.expense_date, x.credit_batch_id,
      round(x.amount / x.credits_used, 2), x.title, 'expense:' || x.id, x.created_by, x.created_at);
    delete from public.expenses where id = x.id;
  end loop;
  update public.credit_usages u set customer_name = c.name from public.customers c
   where u.customer_name is null and u.customer_id = c.id;

  -- Demais despesas e compras de lote viram saídas de caixa.
  update public.expenses set account_id = v_bank where account_id is null;
  insert into public.cash_entries (account_id, entry_date, amount, category, description, expense_id)
  select v_bank, ex.expense_date, -ex.amount, 'expense', left(ex.title, 200), ex.id from public.expenses ex;

  insert into public.cash_entries (account_id, entry_date, amount, category, description, batch_id)
  select v_bank, b.purchased_at, -round(b.unit_cost * b.quantity_total, 2), 'credit_purchase',
         left('Compra de créditos · ' || p.name || ' · ' || b.label, 200), b.id
  from public.panel_credit_batches b join public.panels p on p.id = b.panel_id
  where b.unit_cost * b.quantity_total > 0;

  -- Validade no painel = vencimento atual (ajustável cliente a cliente).
  update public.customers set panel_expires_at = expires_at where panel_expires_at is null;
  -- Plano em meses deduzido do valor (trimestral comum = 3 meses).
  update public.customers set plan_months = 3 where plan_value >= 80 and plan_value not in (100, 120) and plan_months = 1;
end;
$$;

revoke all on function public.tvm_backfill_legacy() from public, anon, authenticated;
select public.tvm_backfill_legacy();
