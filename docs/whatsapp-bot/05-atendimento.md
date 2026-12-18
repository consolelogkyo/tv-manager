# Bot de WhatsApp — atendimento, lembretes e renovação mensal no painel

Continua o [04-comandos.md](04-comandos.md). Tudo aqui é configurado na tela
**Bot** do app e na ficha de cada cliente. O que manda mensagem para **cliente**
começa desligado.

| Recurso | Onde liga | Começa |
|---|---|---|
| Aviso extra "renovar no painel hoje" (15h) + `!renovei` | Bot → Renovar no painel | ligado |
| Aviso no grupo quando um cliente escreve + resposta pelo grupo | Bot → Mensagens de clientes | desligado |
| Lembretes de renovação para os clientes | Bot → Lembretes para clientes | desligado |
| Regras por cliente (sempre / nunca / exceções) | Ficha do cliente → Bot de WhatsApp | padrão |

## 1. Pagou vários meses, renova no painel mês a mês

Na renovação, "Como foi cadastrado no painel?" → **Só 1 mês** gasta 1 crédito
agora e deixa o cliente no painel até o mês seguinte, embora ele tenha pago o
período todo. Assim dá para trocar de painel no meio do caminho.

- O aviso das 9h e a tela **Hoje** já listam quem vence no painel em até 3 dias
  ("Renovar no painel · já pagaram").
- **Novo:** às 15h, aviso extra no grupo só com quem vence no painel **hoje**
  (ou já venceu) e ainda não foi renovado.
- **Novo:** depois de renovar no painel, digite no grupo:
  - `!renovei joao`: registra o consumo (créditos por mês conforme as telas)
    e soma 1 mês à validade no painel. Responde quantas renovações ainda faltam.
  - `!renovei joao > next`: renova em **outro painel** e move o cliente
    para ele; a validade passa a contar de hoje.
  - Se já estiver no painel até o fim do período pago, o bot avisa e não gasta nada.
- O botão "Renovei no painel" da tela Hoje continua funcionando igual.

## 2. Mensagens de clientes no grupo (sem poluir)

```mermaid
sequenceDiagram
  participant C as Cliente
  participant N as Número de atendimento
  participant A as App (webhook)
  participant G as Grupo dos sócios
  C->>N: "oi, quero renovar"
  N->>A: mensagem (webhook)
  A->>G: 💬 Fulano escreveu (1 aviso por conversa)
  C->>N: "manda o pix?"
  N->>A: mensagem
  Note over A: já avisado → só conta (+1)
  G->>A: resposta CITANDO o aviso
  A->>N: envia ao cliente
  A->>G: reage ✅
```

Regras contra poluição:

- **Um aviso por conversa:** a primeira mensagem de uma conversa sem resposta
  gera o aviso; as seguintes só aumentam o contador.
- **Conversa ativa:** se alguém respondeu **pelo celular** nos últimos 15 min, o
  bot não avisa. Se o cliente ficar 15 min sem resposta, o aviso sai depois.
- **Lembrete único:** sem resposta há 30 min, um único "⏰ Ainda esperando"
  (das 8h às 22h), juntando todos que esperam numa só mensagem.
- **Teto:** no máximo 10 avisos de cliente a cada 10 min.
- A conversa volta a "respondida" quando alguém responde pelo celular, pelo grupo
  (citando o aviso) ou com `!resolvido nome`.

Comandos: `!pendentes` (quem está esperando) e `!resolvido nome`.

**Responder pelo grupo:** toque e segure o aviso do cliente → Responder → escreva.
O bot entrega o texto ao cliente, mostrando "digitando…" antes, e reage com ✅.
Se falhar, avisa no grupo. Por enquanto, só **texto**: foto, áudio e arquivo vão
pelo celular do atendimento.

Contatos que não estão no cadastro aparecem como "contato novo", com o telefone.

## 3. Lembretes de renovação para os clientes

- Dois modelos, editáveis na tela Bot: **antes de vencer** (padrão: 3 dias) e
  **depois de vencer** (padrão: 1 dia). Cada um pode ser desligado.
- Campos automáticos: `{nome}` (**obrigatório**: o app e o banco recusam um
  texto sem ele), `{dias}`, `{vencimento}`, `{valor}` e `{plano}`.
- `{nome}` = primeiro nome do cadastro: "João Silva (tio do Pedro)" →
  "João". Na ficha dá para trocar por outro nome ("Como chamar"), mas não
  dá para tirar o nome da mensagem.
- **Quem recebe:** quem paga. Família/cortesia e clientes de revendedor não
  recebem, a menos que a ficha diga "Sempre".
- **Envio:** a partir da hora escolhida (padrão 10h), o app monta a lista do dia,
  manda a lista para o grupo e envia aos poucos: 1 a cada 1–2 min, nunca depois
  das 21h, até o máximo diário (padrão 40).
- **Antes de cada envio**, ele confere de novo: se o cliente renovou, foi
  cancelado ou foi desligado depois, o lembrete é cancelado.
- A coluna da direita da tela Bot mostra os lembretes dos próximos 7 dias e por
  que algum não sai.

### Regras por cliente (ficha → Bot de WhatsApp)

| Opção | Efeito |
|---|---|
| Padrão / Sempre / Nunca | "Nunca" para quem cobramos no particular |
| Como chamar | troca o `{nome}` (vazio = primeiro nome do cadastro) |
| Não mandar lembrete neste vencimento | pula só este vencimento (ex.: não vamos cobrar este mês) |
| Valor diferente | `{valor}` deste vencimento (ex.: desconto) |
| Mandar só no dia | substitui as datas normais deste vencimento por uma data escolhida |

As três últimas valem **só para o vencimento atual**. Quando o cliente renova,
o vencimento muda e elas deixam de valer sozinhas.

## 4. Agendador

A Vercel grátis só roda cron uma vez por dia (o aviso das 9h). Para o resto, a
VM chama `POST /api/bot/tick` a cada 2 minutos, com o cabeçalho
`x-tvm-tick-secret` (variável `BOT_TICK_SECRET`). Cada chamada lê as
configurações e só carrega os dados quando há algo a fazer. O card
**Agendador** da tela Bot mostra a última chamada. Instalação: passo 9.1 do
[guia da VM](../../infra/whatsapp/README.md).

## Privacidade

- O app **não guarda** o que o cliente escreve. A tabela `wa_conversations`
  guarda só quem, quando, quantas mensagens e se está esperando. O aviso no
  histórico fica salvo sem o texto do cliente.
- Ficam salvos os comandos e as respostas que os sócios mandam pelo grupo, e os
  lembretes enviados.
- Mensagens de outros grupos, status e canais continuam descartadas sem gravar nada.
- A Evolution na VM não salva mensagens (`DATABASE_SAVE_DATA_NEW_MESSAGE=false`).

## Riscos

- **Bloqueio do número.** Mensagens automáticas por API não oficial podem levar o
  WhatsApp a restringir o número. Proteções: espaçamento aleatório, "digitando…",
  teto diário, só para clientes que já conversam com o número, nada à noite.
  Recomendação: ligar os lembretes primeiro com poucos clientes ("Sempre" em
  alguns e "Nunca" nos demais), ou com teto baixo.
- **Agendador parado** (VM fora do ar): lembretes que não saíram no dia são
  cancelados (o texto "vence em N dias" deixaria de valer) e o card avisa.

## Configuração

| Variável (Vercel, Production) | Para quê |
|---|---|
| `BOT_TICK_SECRET` | segredo do agendador (32+ caracteres) |

Migration: `supabase/migrations/20261220000000_whatsapp_bot_atendimento.sql`.
Ela só acrescenta tabelas e colunas (`bot_templates`, `customer_bot_prefs`,
`wa_conversations`, colunas em `bot_settings` e `whatsapp_messages`) e a função
`tvm_bot_record_panel_renewal`, que só a service role pode chamar.

## Teste local

Com `npm run dev:local` (modo simulação, nada é enviado):

```bash
# agendador (no ambiente local dá para simular a hora com x-tvm-test-hour)
curl -X POST http://localhost:3000/api/bot/tick \
  -H "x-tvm-tick-secret: local-dev-tick-secret-000000000000000000" -H "x-tvm-test-hour: 16"
```

Mensagens de cliente e respostas são simuladas com POST em
`/api/whatsapp/webhook`, como no 04-comandos.md, usando `remoteJid`
`55DDDNUMERO@s.whatsapp.net` (cliente) ou o JID do grupo com
`contextInfo.stanzaId` (resposta citando o aviso).
