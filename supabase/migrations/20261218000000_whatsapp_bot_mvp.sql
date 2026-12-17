-- =============================================================================
-- Bot de WhatsApp — MVP: aviso diário no grupo dos sócios.
-- (ver docs/whatsapp-bot/03-mvp.md)
--
-- Só cria tabelas novas; nenhuma tabela existente é alterada.
-- O ID do grupo é preenchido pela tela /bot, nunca neste arquivo.
-- Produção: aplicar somente com aprovação explícita dos sócios.
-- =============================================================================

-- ------------------------------------------------------------ configurações ---
-- Linha única. O aviso começa DESLIGADO: só sai depois que um sócio liga na tela /bot.
create table if not exists public.bot_settings (
  id                    smallint primary key default 1 check (id = 1),
  digest_enabled        boolean not null default false,
  digest_group_jid      text,
  digest_group_name     text,
  digest_send_all_clear boolean not null default true,
  updated_by            uuid references auth.users (id) on delete set null,
  updated_at            timestamptz not null default now(),
  constraint bot_settings_group_jid_format check (digest_group_jid is null or digest_group_jid ~ '^[0-9]+(-[0-9]+)?@g\.us$'),
  constraint bot_settings_group_name_len check (digest_group_name is null or char_length(digest_group_name) <= 120),
  constraint bot_settings_enabled_needs_group check (not digest_enabled or digest_group_jid is not null)
);
insert into public.bot_settings (id) values (1) on conflict (id) do nothing;

drop trigger if exists bot_settings_set_updated_at on public.bot_settings;
create trigger bot_settings_set_updated_at before update on public.bot_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------- execuções ---
create table if not exists public.bot_runs (
  id          uuid primary key default gen_random_uuid(),
  trigger     text not null check (trigger in ('cron', 'manual')),
  run_date    date not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  outcome     text check (outcome in ('sent', 'dry_run', 'skipped', 'failed')),
  detail      text,
  created_by  uuid references auth.users (id) on delete set null,
  constraint bot_runs_detail_len check (detail is null or char_length(detail) <= 300)
);
create index if not exists bot_runs_started_idx on public.bot_runs (started_at desc);

-- ---------------------------------------------------------------- mensagens ---
-- Registro de cada mensagem enviada pelo bot. 'sending' funciona como trava:
-- o índice único abaixo impede dois avisos automáticos no mesmo dia, mesmo se
-- o cron rodar duas vezes ao mesmo tempo.
create table if not exists public.whatsapp_messages (
  id             uuid primary key default gen_random_uuid(),
  direction      text not null default 'out' check (direction in ('out', 'in')),
  kind           text not null check (kind in ('digest', 'test')),
  status         text not null check (status in ('sending', 'sent', 'dry_run', 'failed')),
  remote_jid     text not null,
  wa_message_id  text,
  reference_date date not null,
  body           text,
  error          text,
  run_id         uuid references public.bot_runs (id) on delete set null,
  sent_by        uuid references auth.users (id) on delete set null,  -- null = automático (cron)
  created_at     timestamptz not null default now(),
  sent_at        timestamptz,
  constraint whatsapp_messages_body_len check (body is null or char_length(body) <= 4096),
  constraint whatsapp_messages_error_len check (error is null or char_length(error) <= 300)
);
create unique index if not exists whatsapp_messages_daily_digest_key
  on public.whatsapp_messages (reference_date)
  where kind = 'digest' and sent_by is null and status in ('sending', 'sent');
create index if not exists whatsapp_messages_created_idx on public.whatsapp_messages (created_at desc);

-- -------------------------------------------- RLS: somente admins principais ---
-- A tela /bot (sócio logado) lê e ajusta. O cron usa a service role no servidor.
-- O revendedor não vê nada disso.
do $$
declare t text;
begin
  foreach t in array array['bot_settings', 'bot_runs', 'whatsapp_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "admin_all" on public.%I', t);
    execute format($p$create policy "admin_all" on public.%I for all to authenticated
      using (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))
      with check (exists (select 1 from public.admins a where a.user_id = auth.uid() and a.role = 'admin'))$p$, t);
  end loop;
end $$;
