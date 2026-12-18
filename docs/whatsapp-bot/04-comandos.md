# Bot de WhatsApp — comandos no grupo dos sócios

Os sócios digitam um comando começando com `!` no grupo escolhido na tela `/bot`
e o bot responde ali mesmo. Funciona com ou sem acento e com maiúsculas.

| Comando | Resposta |
|---|---|
| `!ajuda` / `!comandos` | Lista dos comandos |
| `!hoje` | O aviso diário, montado na hora (sempre, mesmo com "Tudo em dia") |
| `!vencendo` / `!vencendo 15` | Clientes que vencem nos próximos 7 dias (ou N, até 90) |
| `!vencidos` / `!vencidos 60` | Vencidos nos últimos 30 dias (ou N, até 365), sem os cancelados |
| `!renovacoes` | Vencem em até 7 dias + vencidos dos últimos 30 + renovar no painel |
| `!cliente nome` | Ficha do cliente: situação, plano, painel, app, WhatsApp, MAC, último pagamento, observação. Aceita parte do nome, parte do telefone ou do MAC. Com vários resultados, lista até 10. |
| `!clientes` | Resumo da carteira: ativos, pagantes, família, MRR, por painel |
| `!clientes todos` / `!clientes <painel>` | Lista dos ativos (todos ou de um painel) |
| `!caixa` | Caixa do mês na conta principal + resultado do mês (competência) |
| `!status` | Aviso diário ligado/pausado, último aviso enviado |
| `!pausar` / `!retomar` | Desliga / liga o aviso das 9h (o mesmo interruptor da tela `/bot`) |

Comando desconhecido recebe "Não conheço o comando… digite !ajuda". Mensagens que
não começam com `!` são ignoradas.

## Como funciona

```mermaid
sequenceDiagram
  participant S as Sócio (grupo)
  participant E as Evolution (VM)
  participant A as App (Vercel)
  participant D as Supabase
  S->>E: "!vencendo"
  E->>A: POST /api/whatsapp/webhook (cabeçalho x-tvm-webhook-secret)
  A->>A: confere segredo, instância, grupo, "!", idade < 10 min
  A->>D: registra o comando (trava contra repetição) e lê o livro
  A->>E: sendText no grupo
  E->>S: resposta
```

- **Liga/desliga:** botão "Ligar comandos" na tela `/bot`. Ligar cadastra o webhook
  na Evolution (só o evento `MESSAGES_UPSERT`) e desliga o "ignorar grupos" da
  instância. Desligar faz o contrário: a Evolution para de mandar mensagens ao app.
- **Quem pode usar:** qualquer pessoa do grupo escolhido. O grupo é a permissão:
  só coloquem nele os sócios e o número de atendimento.
- **Limites:** 8 comandos por minuto no grupo; mensagens com mais de 10 minutos
  (lote entregue numa reconexão) não são respondidas.
- **Repetição:** a Evolution reenvia o webhook se não receber resposta; o índice
  único em `whatsapp_messages.wa_message_id` (entrada) impede responder duas vezes.
- **Simulação:** fora da produção da Vercel nada é enviado; a resposta fica
  registrada como "Simulação" no histórico da tela `/bot`.

## Privacidade

Com os comandos ligados, o número de atendimento repassa ao app **todas** as
mensagens que recebe (conversas de clientes e de outros grupos também), porque a
Evolution não filtra por conversa. O app descarta na hora tudo que não for um
comando `!` no grupo dos sócios: não grava, não registra o conteúdo em log e não
responde. Do grupo dos sócios, só o texto do comando fica no histórico.

A Evolution, na VM, continua sem guardar mensagens (`DATABASE_SAVE_DATA_NEW_MESSAGE=false`).

## Configuração

| Variável | Onde | Para quê |
|---|---|---|
| `WHATSAPP_WEBHOOK_SECRET` | Vercel (Production), 32+ caracteres aleatórios | A Evolution manda no cabeçalho do webhook; sem ele, 401 |
| `BOT_APP_URL` | Vercel (já existia) | Base da URL do webhook: `<BOT_APP_URL>/api/whatsapp/webhook` |

O segredo vai da Vercel para a Evolution pelo próprio botão "Ligar comandos"
(o app lê a variável e cadastra no webhook); ninguém precisa copiá-lo.

Migration: `supabase/migrations/20261219000000_whatsapp_bot_commands.sql`
(coluna `bot_settings.commands_enabled`, novos tipos em `whatsapp_messages`).

## Teste local

`npm run dev:local` já define um segredo e uma instância de mentira. Com o grupo
salvo e os comandos ligados no banco local, mande um POST para
`http://localhost:3000/api/whatsapp/webhook` com o cabeçalho
`x-tvm-webhook-secret: local-dev-webhook-secret-00000000000000` e um corpo como:

```json
{ "event": "messages.upsert", "instance": "tv-manager",
  "data": { "key": { "remoteJid": "<id do grupo>@g.us", "fromMe": false, "id": "TESTE1" },
            "message": { "conversation": "!vencendo" }, "messageTimestamp": 0 } }
```

A resposta aparece em "Mensagens" na tela `/bot` como "Simulação".
