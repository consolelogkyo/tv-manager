-- =============================================================================
-- Bot de WhatsApp — atendimento e lembretes (ver docs/whatsapp-bot/05-atendimento.md)
--
--  1. Aviso extra "renovar no painel hoje" no grupo + comando !renovei.
--  2. Aviso no grupo quando um cliente escreve (1 por conversa) e resposta
--     citando o aviso.
--  3. Lembretes automáticos de renovação para os clientes, com textos e regras
--     por cliente editáveis na tela /bot e na ficha do cliente.
--
-- Só acrescenta tabelas, colunas e valores permitidos. Tudo que manda mensagem
-- para CLIENTE começa DESLIGADO. Nenhum dado existente muda.
-- Produção: aplicar somente com aprovação explícita dos sócios.
-- =============================================================================

-- ------------------------------------------------------------ configurações ---
alter table public.bot_settings
  add column if not exists panel_alert_enabled  boolean  not null default true,
  add column if not exists inbox_enabled        boolean  not null default false,
  add column if not exists reminders_enabled    boolean  not null default false,
  add column if not exists reminders_hour       smallint not null default 10,
  add column if not exists reminders_daily_cap  smallint not null default 40,
  -- Marcadores do agendador (a VM chama /api/bot/tick a cada 2 min):
  add column if not exists reminders_planned_on date,
  add column if not exists panel_alert_on       date,
  add column if not exists last_tick_at         timestamptz;

alter table public.bot_settings drop constraint if exists bot_settings_inbox_needs_commands;
alter table public.bot_settings
  add constraint bot_settings_inbox_needs_commands check (not inbox_enabled or commands_enabled);

alter table public.bot_settings drop constraint if exists bot_settings_reminders_hour_range;
alter table public.bot_settings
  add constraint bot_settings_reminders_hour_range check (reminders_hour between 8 and 20);
alter table public.bot_settings drop constraint if exists bot_settings_reminders_cap_range;
alter table public.bot_settings
  add constraint bot_settings_reminders_cap_range check (reminders_daily_cap between 1 and 200);

-- ------------------------------------------------------------- modelos ---
-- Textos das mensagens automáticas para clientes. {nome} é obrigatório (primeiro
-- nome do cadastro, preenchido pelo sistema); {dias}, {vencimento}, {valor} e
-- {plano} são opcionais.
create table if not exists public.bot_templates (
  key          text primary key check (key in ('reminder_before', 'reminder_after')),
  enabled      boolean  not null default true,
  offset_days  smallint not null check (offset_days between 1 and 15),
  body         text     not null,
  updated_by   uuid references auth.users (id) on delete set null,
  updated_at   timestamptz not null default now(),
  constraint bot_templates_body_has_name check (position('{nome}' in body) > 0),
  constraint bot_templates_body_len check (char_length(body) between 10 and 1000)
);

insert into public.bot_templates (key, offset_days, body) values
  ('reminder_before', 3, E'Olá {nome}! 👋 Seu plano de TV vence em {dias} dias, no dia {vencimento}.\n\nPara renovar, o valor é {valor}. Assim que fizer o pagamento, é só mandar o comprovante aqui. 😉'),
  ('reminder_after', 1, E'Olá {nome}! Seu plano venceu ontem ({vencimento}). Para não ficar sem o sinal, renove pelo valor de {valor} e mande o comprovante aqui.\n\nQualquer dúvida, estamos à disposição!')
on conflict (key) do nothing;

drop trigger if exists bot_templates_set_updated_at on public.bot_templates;
create trigger bot_templates_set_updated_at before update on public.bot_templates
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------- regras por cliente ---
-- reminders: 'default' = segue a regra geral (pagantes sim; família/cortesia e
-- clientes de revendedor não); 'on' / 'off' = forçado.
-- override_*: exceções que valem SÓ para o vencimento override_due_date. Quando o
-- cliente renova, o vencimento muda e elas deixam de valer sozinhas.
create table if not exists public.customer_bot_prefs (
  customer_id        uuid primary key references public.customers (id) on delete cascade,
  reminders          text not null default 'default' check (reminders in ('default', 'on', 'off')),
  display_name       text,
  override_due_date  date,
  override_amount    numeric(10, 2) check (override_amount is null or override_amount >= 0),
  override_skip      boolean not null default false,
  override_remind_on date,
  updated_by         uuid references auth.users (id) on delete set null,
  updated_at         timestamptz not null default now(),
  constraint customer_bot_prefs_name_len check (display_name is null or char_length(display_name) between 1 and 40)
);

drop trigger if exists customer_bot_prefs_set_updated_at on public.customer_bot_prefs;
create trigger customer_bot_prefs_set_updated_at before update on public.customer_bot_prefs
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------- conversas ---
-- Estado das conversas com clientes, para avisar o grupo uma vez por conversa.
-- NÃO guarda o conteúdo das mensagens: só quem, quando e se está aguardando.
create table if not exists public.wa_conversations (
  remote_jid    text primary key check (char_length(remote_jid) <= 80),
  customer_id   uuid references public.customers (id) on delete set null,
  contact_name  text check (contact_name is null or char_length(contact_name) <= 80),
  status        text not null default 'answered' check (status in ('waiting', 'answered')),
  unread        integer not null default 0,
  waiting_since timestamptz,
  last_in_at    timestamptz,
  last_out_at   timestamptz,
  notified_at   timestamptz,
  reminded_at   timestamptz,
  updated_at    timestamptz not null default now()
);
create index if not exists wa_conversations_waiting_idx on public.wa_conversations (waiting_since) where status = 'waiting';

-- --------------------------------------------------------------- mensagens ---
alter table public.whatsapp_messages
  add column if not exists related_jid   text,
  add column if not exists customer_id   uuid references public.customers (id) on delete set null,
  add column if not exists template_key  text,
  add column if not exists scheduled_for timestamptz;

--   kind 'panel_alert'   → aviso extra "renovar no painel hoje" no grupo
--   kind 'client_notice' → aviso no grupo de que um cliente escreveu (related_jid = cliente)
--   kind 'group_reply'   → (entrada) resposta de um sócio no grupo, citando o aviso
--   kind 'client_reply'  → resposta enviada ao cliente a partir do grupo
--   kind 'reminder'      → lembrete automático de renovação para o cliente
--   kind 'group_note'    → recado do bot no grupo (resumo dos lembretes, "ainda esperando")
--   status 'queued'      → na fila (scheduled_for); 'skipped' → cancelado antes de sair
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_kind_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_kind_check check (kind in (
    'digest', 'test', 'command', 'command_reply', 'panel_alert', 'client_notice', 'group_reply', 'client_reply', 'reminder', 'group_note'));

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_status_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_status_check check (status in (
    'sending', 'sent', 'dry_run', 'failed', 'received', 'queued', 'skipped'));

-- Um lembrete por cliente, modelo e vencimento (falha pode ser refeita).
create unique index if not exists whatsapp_messages_reminder_key
  on public.whatsapp_messages (customer_id, template_key, reference_date)
  where kind = 'reminder' and status <> 'failed';
-- Um aviso extra de painel por dia.
create unique index if not exists whatsapp_messages_panel_alert_key
  on public.whatsapp_messages (reference_date)
  where kind = 'panel_alert' and status in ('sending', 'sent');
-- Fila de envio.
create index if not exists whatsapp_messages_queue_idx
  on public.whatsapp_messages (scheduled_for) where status = 'queued';
-- Resposta citando um aviso: acha o cliente pelo ID da mensagem do aviso.
create index if not exists whatsapp_messages_notice_idx
  on public.whatsapp_messages (wa_message_id) where kind = 'client_notice';

-- ------------------------------------------- !renovei (renovação no painel) ---
-- Igual a tvm_record_credit_usage (consumo de crédito + validade no painel), mas
-- para o bot, que roda sem sócio logado: só a service role pode chamar.
-- p.panel_id opcional: renova em OUTRO painel e move o cliente para ele.
create or replace function public.tvm_bot_record_panel_renewal(p jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_customer public.customers%rowtype;
  v_rows integer;
  v_exp date := (p ->> 'panel_expires_at')::date;
  v_panel uuid;
begin
  select * into v_customer from public.customers where id = (p ->> 'customer_id')::uuid;
  if not found then raise exception 'Cliente não encontrado'; end if;
  v_panel := coalesce((p ->> 'panel_id')::uuid, v_customer.panel_id);
  if v_panel is null then raise exception 'Cliente sem painel'; end if;
  if not exists (select 1 from public.panels where id = v_panel and is_active) then raise exception 'Painel inativo ou inexistente'; end if;
  if v_exp is null then raise exception 'Informe a nova validade no painel'; end if;

  v_rows := public.tvm_consume(
    v_panel, v_customer.id, v_customer.name, 'panel_renewal', (p ->> 'credits')::int,
    v_customer.screens, 1::smallint, (p ->> 'used_at')::date, v_exp, null,
    nullif(p ->> 'notes', ''), null, null);

  if v_panel <> coalesce(v_customer.panel_id, v_panel) then
    -- Mudou de painel: a validade passa a ser a do painel novo.
    update public.customers set panel_id = v_panel, panel_expires_at = v_exp where id = v_customer.id;
  else
    update public.customers set panel_id = v_panel, panel_expires_at = greatest(coalesce(panel_expires_at, v_exp), v_exp)
     where id = v_customer.id;
  end if;
  return v_rows;
end;
$$;
revoke all on function public.tvm_bot_record_panel_renewal(jsonb) from public, anon, authenticated;
grant execute on function public.tvm_bot_record_panel_renewal(jsonb) to service_role;

-- -------------------------------------------- RLS: somente admins principais ---
do $$
declare t text;
begin
  foreach t in array array['bot_templates', 'customer_bot_prefs', 'wa_conversations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "admin_all" on public.%I', t);
    execute format($p$create policy "admin_all" on public.%I for all to authenticated
      using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
      with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))$p$, t);
  end loop;
end $$;
