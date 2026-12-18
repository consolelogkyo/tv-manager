-- =============================================================================
-- Bot de WhatsApp — comandos no grupo dos sócios (!ajuda, !vencendo, !cliente…).
-- (ver docs/whatsapp-bot/04-comandos.md)
--
-- Só acrescenta: uma coluna nova em bot_settings (começa DESLIGADA) e novos
-- valores permitidos em whatsapp_messages. Nenhum dado existente muda.
-- Produção: aplicar somente com aprovação explícita dos sócios.
-- =============================================================================

-- Interruptor dos comandos. Começa desligado; liga pela tela /bot.
alter table public.bot_settings
  add column if not exists commands_enabled boolean not null default false;

alter table public.bot_settings drop constraint if exists bot_settings_commands_need_group;
alter table public.bot_settings
  add constraint bot_settings_commands_need_group check (not commands_enabled or digest_group_jid is not null);

-- Novos tipos de registro:
--   kind 'command'        → comando recebido no grupo (só o texto do comando)
--   kind 'command_reply'  → resposta do bot
--   status 'received'     → mensagem recebida (direction = 'in')
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_kind_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_kind_check check (kind in ('digest', 'test', 'command', 'command_reply'));

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_status_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_status_check check (status in ('sending', 'sent', 'dry_run', 'failed', 'received'));

-- A Evolution reenvia o webhook se não receber resposta: o mesmo comando nunca
-- é processado (nem respondido) duas vezes.
create unique index if not exists whatsapp_messages_inbound_key
  on public.whatsapp_messages (wa_message_id)
  where direction = 'in';

-- Limite de comandos por minuto (consulta rápida).
create index if not exists whatsapp_messages_inbound_recent_idx
  on public.whatsapp_messages (created_at desc)
  where direction = 'in';
