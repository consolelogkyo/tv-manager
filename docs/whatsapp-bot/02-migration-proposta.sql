-- =============================================================================
-- PROPOSTA — NÃO APLICADA. Bot de WhatsApp (lembretes, aviso diário, repasse).
--
-- Este arquivo fica em docs/ de propósito: fora de supabase/migrations/ ele
-- não é aplicado por `supabase db push` nem pelo ambiente local. Depois que os
-- sócios aprovarem (ver 01-plano.md, seção 9), ele é movido para
-- supabase/migrations/<timestamp>_whatsapp_bot.sql, testado no Supabase local
-- (npm run dev:local) e só então aplicado em produção, com aprovação explícita.
--
-- Nada aqui altera tabelas existentes: só cria tabelas e funções novas.
-- Telefones, nomes, chave Pix e IDs de grupo NUNCA ficam neste arquivo: são
-- preenchidos pela tela do bot, direto no banco.
-- =============================================================================

-- ------------------------------------------------------------ configurações ---
-- Linha única. Tudo começa DESLIGADO: o bot só fala com alguém depois que um
-- sócio liga cada recurso na tela do bot (kill switch por recurso).
create table if not exists public.bot_settings (
  id                        smallint primary key default 1 check (id = 1),
  reminders_enabled         boolean not null default false,  -- lembretes para clientes
  digest_enabled            boolean not null default false,  -- aviso diário para os sócios
  relay_enabled             boolean not null default false,  -- repasse de mensagens recebidas
  confirmations_enabled     boolean not null default false,  -- "renovado até dd/mm" após renovar no app
  reminder_offsets          smallint[] not null default '{3,1,0}',  -- dias antes do vencimento (D-3, D-1, D0)
  overdue_offsets           smallint[] not null default '{}',       -- dias depois (ex.: {2}); vazio = não cobra vencido
  send_window_start         time not null default '09:00',
  send_window_end           time not null default '20:00',
  send_on_sunday            boolean not null default true,
  partners_group_jid        text,               -- grupo dos sócios (…@g.us)
  partner_jids              text[] not null default '{}',  -- quem pode responder clientes pelo grupo
  remind_reseller_customers boolean not null default false,  -- clientes do revendedor recebem lembrete?
  reseller_jid              text,               -- avisar o revendedor sobre os clientes dele (opcional)
  pix_key                   text,               -- usada no atalho "1 = Pix"
  templates                 jsonb not null default '{}'::jsonb,  -- textos editáveis (ver 01-plano.md §5.3)
  paused_until              timestamptz,        -- "!pausar" no grupo: nada sai até essa hora
  updated_at                timestamptz not null default now(),
  constraint bot_settings_offsets_check check (
    reminder_offsets <@ '{0,1,2,3,4,5,6,7}'::smallint[] and overdue_offsets <@ '{1,2,3,4,5,6,7}'::smallint[]
  ),
  constraint bot_settings_window_check check (send_window_end > send_window_start),
  constraint bot_settings_pix_len check (pix_key is null or char_length(pix_key) <= 120)
);
insert into public.bot_settings (id) values (1) on conflict (id) do nothing;

drop trigger if exists bot_settings_set_updated_at on public.bot_settings;
create trigger bot_settings_set_updated_at before update on public.bot_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------- contatos ---
-- Liga um JID do WhatsApp (o "endereço" do contato) a um cliente. Um cliente
-- pode ter mais de um JID (número com/sem o 9º dígito, identificador @lid).
create table if not exists public.whatsapp_contacts (
  id               uuid primary key default gen_random_uuid(),
  jid              text not null,
  phone            text,
  customer_id      uuid references public.customers (id) on delete set null,
  push_name        text,                 -- nome que a pessoa usa no WhatsApp
  opted_out_at     timestamptz,          -- respondeu "PARAR" ou um sócio desligou
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint whatsapp_contacts_jid_len check (char_length(jid) between 5 and 80),
  constraint whatsapp_contacts_phone_digits check (phone is null or phone ~ '^[0-9]{10,15}$'),
  constraint whatsapp_contacts_push_name_len check (push_name is null or char_length(push_name) <= 120)
);
create unique index if not exists whatsapp_contacts_jid_key on public.whatsapp_contacts (jid);
create index if not exists whatsapp_contacts_customer_idx on public.whatsapp_contacts (customer_id);

drop trigger if exists whatsapp_contacts_set_updated_at on public.whatsapp_contacts;
create trigger whatsapp_contacts_set_updated_at before update on public.whatsapp_contacts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------- execuções do cron ---
create table if not exists public.bot_runs (
  id          uuid primary key default gen_random_uuid(),
  job         text not null check (job in ('daily', 'retry', 'manual')),
  run_date    date not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  ok          boolean,
  stats       jsonb not null default '{}'::jsonb,  -- {queued, sent, failed, skipped, digest}
  error       text
);
create index if not exists bot_runs_date_idx on public.bot_runs (run_date desc);

-- ---------------------------------------------------------------- mensagens ---
-- Livro de tudo que entra e sai pelo número do bot. Serve de fila (status
-- 'queued'), de registro e de "memória" do repasse (related_id).
create table if not exists public.whatsapp_messages (
  id                   uuid primary key default gen_random_uuid(),
  direction            text not null check (direction in ('in', 'out')),
  kind                 text not null check (kind in (
    'reminder',      -- lembrete de vencimento (D-3, D-1, D0, vencido)
    'digest',        -- aviso diário para os sócios
    'relay',         -- cópia da mensagem do cliente enviada ao grupo
    'reply',         -- resposta de um sócio repassada ao cliente
    'confirmation',  -- "renovado até dd/mm" depois da renovação no app
    'manual',        -- digitada direto no celular do bot (fromMe que não saiu daqui)
    'inbound',       -- mensagem recebida de cliente ou desconhecido
    'group',         -- mensagem recebida no grupo dos sócios (comando, resposta)
    'system')),      -- avisos do próprio bot (falha, desconexão)
  status               text not null check (status in (
    'queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'canceled', 'received', 'ignored')),
  contact_id           uuid references public.whatsapp_contacts (id) on delete set null,
  customer_id          uuid references public.customers (id) on delete set null,
  remote_jid           text not null,
  wa_message_id        text,              -- ID da mensagem no WhatsApp (idempotência do webhook)
  quoted_wa_message_id text,              -- mensagem citada (resposta pelo grupo)
  related_id           uuid references public.whatsapp_messages (id) on delete set null,
  reminder_offset      smallint,          -- dias até o vencimento quando o lembrete foi gerado (negativo = vencido)
  reference_date       date,              -- vencimento (expires_at) que o lembrete cobre / dia do aviso diário
  body                 text,
  media_type           text,              -- image, document, audio, video, sticker…
  attempts             smallint not null default 0,
  error                text,
  send_after           timestamptz not null default now(),
  claimed_at           timestamptz,       -- quando o envio começou (detecta envio interrompido)
  sent_at              timestamptz,
  sent_by              uuid references auth.users (id) on delete set null,  -- sócio que respondeu; null = automático
  run_id               uuid references public.bot_runs (id) on delete set null,
  created_at           timestamptz not null default now(),
  constraint whatsapp_messages_body_len check (body is null or char_length(body) <= 4096),
  constraint whatsapp_messages_attempts_check check (attempts between 0 and 10),
  constraint whatsapp_messages_reminder_check check (kind <> 'reminder' or (customer_id is not null and reference_date is not null and reminder_offset is not null))
);
-- Webhook chega repetido (retentativas): a mesma mensagem nunca entra duas vezes.
create unique index if not exists whatsapp_messages_wa_id_key
  on public.whatsapp_messages (remote_jid, wa_message_id) where wa_message_id is not null;
-- Um lembrete por cliente, por vencimento, por dia-alvo (D-3/D-1/D0). Rodar o cron duas vezes não duplica.
create unique index if not exists whatsapp_messages_reminder_key
  on public.whatsapp_messages (customer_id, reference_date, reminder_offset) where kind = 'reminder';
-- Um aviso diário automático por dia e destino.
create unique index if not exists whatsapp_messages_digest_key
  on public.whatsapp_messages (reference_date, remote_jid) where kind = 'digest' and sent_by is null;
create index if not exists whatsapp_messages_queue_idx
  on public.whatsapp_messages (send_after) where status = 'queued';
create index if not exists whatsapp_messages_customer_idx on public.whatsapp_messages (customer_id, created_at desc);
create index if not exists whatsapp_messages_created_idx on public.whatsapp_messages (created_at desc);

-- -------------------------------------------- RLS: somente admins principais ---
-- O app (sócios logados) lê e ajusta pela tela do bot. O cron e o webhook usam
-- a service role no servidor (ignora RLS), sempre através das funções abaixo.
-- O revendedor não vê nada disso.
do $$
declare t text;
begin
  foreach t in array array['bot_settings', 'whatsapp_contacts', 'bot_runs', 'whatsapp_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "admin_all" on public.%I', t);
    execute format($p$create policy "admin_all" on public.%I for all to authenticated
      using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
      with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))$p$, t);
  end loop;
end $$;

-- =============================================================================
-- Funções do bot (somente service_role; nunca expostas a anon/authenticated)
-- =============================================================================

-- Enfileira os lembretes do dia de forma atômica e idempotente.
-- Regras (fonte única; espelham as da tela "Hoje"):
--   • cliente ativo (sem canceled_at), com telefone, pagante (plan_value > 0) e não interno (família);
--   • clientes do revendedor só se bot_settings.remind_reseller_customers;
--   • dias até expires_at ∈ reminder_offsets, ou dias depois ∈ overdue_offsets;
--   • contato sem opt-out;
--   • um único lembrete por (cliente, vencimento, dia-alvo) — garantido pelo índice único.
-- Devolve só as linhas criadas agora; o texto é montado no servidor (Next.js).
create or replace function public.tvm_bot_enqueue_reminders(p_today date, p_run uuid)
returns setof public.whatsapp_messages
language plpgsql security definer set search_path = ''
as $$
declare
  s public.bot_settings%rowtype;
begin
  select * into s from public.bot_settings where id = 1;
  if not found or not s.reminders_enabled then return; end if;
  if s.paused_until is not null and s.paused_until > now() then return; end if;

  return query
  with ins as (
  insert into public.whatsapp_messages (direction, kind, status, contact_id, customer_id, remote_jid,
    reminder_offset, reference_date, run_id)
  select 'out', 'reminder', 'queued', wc.id, c.id,
         -- JID provisório; antes do envio o servidor confirma o número na Evolution
         -- (9º dígito / @lid) e corrige o contato.
         coalesce(wc.jid, case when char_length(c.phone) >= 12 and c.phone like '55%' then c.phone
                               else '55' || c.phone end || '@s.whatsapp.net'),
         (c.expires_at - p_today)::smallint, c.expires_at, p_run
    from public.customers c
    left join lateral (
      select w.id, w.jid, w.opted_out_at from public.whatsapp_contacts w
       where w.customer_id = c.id
       order by (w.opted_out_at is not null) desc, w.last_inbound_at desc nulls last
       limit 1
    ) wc on true
   where c.canceled_at is null
     and c.phone is not null
     and not c.is_internal
     and c.plan_value > 0
     and (not c.is_reseller or s.remind_reseller_customers)
     and wc.opted_out_at is null
     and ((c.expires_at - p_today) = any (s.reminder_offsets)
          or (p_today - c.expires_at) = any (s.overdue_offsets))
  on conflict do nothing
  returning *)
  select * from ins;
end;
$$;

-- Pega até N mensagens da fila para envio, marcando-as como 'sending'
-- (SKIP LOCKED: duas execuções ao mesmo tempo nunca pegam a mesma mensagem).
create or replace function public.tvm_bot_claim_queue(p_limit integer default 20)
returns setof public.whatsapp_messages
language sql security definer set search_path = ''
as $$
  update public.whatsapp_messages m
     set status = 'sending', attempts = m.attempts + 1, claimed_at = now()
   where m.id in (
     select q.id from public.whatsapp_messages q
      where q.status = 'queued' and q.send_after <= now() and q.attempts < 3
      order by q.send_after, q.created_at
      limit greatest(1, least(p_limit, 50))
      for update skip locked)
  returning m.*;
$$;

-- Devolve à fila as mensagens que ficaram presas em 'sending' (ex.: a função
-- da Vercel estourou o tempo no meio do envio) e desiste das que já tentaram 3x.
create or replace function public.tvm_bot_requeue_stale(p_older_than interval default '15 minutes')
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  update public.whatsapp_messages
     set status = case when attempts >= 3 then 'failed' else 'queued' end,
         error = coalesce(error, 'Envio interrompido'),
         send_after = now()
   where status = 'sending' and claimed_at < now() - p_older_than;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Retenção: apaga o texto das mensagens antigas (mantém data, tipo e status).
create or replace function public.tvm_bot_purge_bodies(p_keep_days integer default 180)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  update public.whatsapp_messages set body = null
   where body is not null and created_at < now() - make_interval(days => greatest(30, p_keep_days));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'tvm_bot_enqueue_reminders(date, uuid)', 'tvm_bot_claim_queue(integer)',
    'tvm_bot_requeue_stale(interval)', 'tvm_bot_purge_bodies(integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
