# TV Manager — Bot de WhatsApp: plano para aprovação

> **Atualização (17/12/2026):** os sócios responderam às perguntas do §9. O MVP (só o
> aviso diário no grupo dos sócios) e a hospedagem escolhida estão em
> **`03-mvp.md`**. Onde os
> dois divergirem, vale o `03-mvp.md`.

> Documento de trabalho (dez/2026). **Nada aqui está implementado ainda.** Painéis
> aparecem de forma genérica (**Pré-pago A**, **Pós-pago (Next)**). Nomes e
> telefones de clientes não aparecem: os exemplos usam "Cliente A", "Cliente B".
>
> Arquivos desta pasta:
> - `01-plano.md`: este plano.
> - `02-migration-proposta.sql`: as tabelas e funções novas, **não aplicadas**. O
>   arquivo fica fora de `supabase/migrations/` de propósito, para nenhum comando
>   aplicá-lo por engano. Ele já foi testado no Supabase local, numa transação
>   desfeita no fim.

---

## 0. Resumo em 1 minuto

**O problema.** Vocês têm outros empregos e não dá para ficar olhando o sistema para
ver quem vence. Hoje o lembrete é o botão de WhatsApp (`wa.me`) do app: alguém
precisa abrir o app, lembrar de clicar e mandar cliente por cliente.

**A proposta.** Um número de WhatsApp só do negócio, ligado ao TV Manager, que:

1. **Avisa os clientes** perto do vencimento (D-3, D-1 e no dia), com o valor do plano.
2. **Avisa vocês** todo dia de manhã, no grupo dos sócios: quem vence, quem já pagou
   mas precisa ser renovado no painel, faturas do pós-pago a pagar e estoque baixo.
3. **Repassa para o grupo** tudo que os clientes mandarem ("📩 Cliente A enviou: …").
   Vocês respondem **citando** a mensagem no grupo, e o bot entrega a resposta ao
   cliente. Há atalhos: `1` manda o Pix, `2` confirma a renovação, `3` diz "já vejo".

**Como.** [Evolution API](https://github.com/EvolutionAPI/evolution-api) (código aberto)
numa VM gratuita do Google Cloud fala com o WhatsApp. O app na Vercel decide **o que**
mandar e **para quem**, a partir dos dados que já estão no Supabase.

**Custo estimado.** De R$ 0 a cerca de R$ 20 por mês de infraestrutura (ver §2.3),
mais a recarga do chip.

**Maior risco.** O número pode ser **banido pelo WhatsApp**, porque a Evolution usa o
protocolo do WhatsApp Web, que não é oficial. O plano reduz esse risco e garante que,
se acontecer, o app continua funcionando como hoje (§2.4).

**Esforço.** Cerca de 30 a 40 horas de desenvolvimento, em 5 fases. Cada fase entrega
algo usável e pode parar ali (§8).

---

## 1. Arquitetura

```mermaid
flowchart LR
  subgraph GCP["VM gratuita (Google Cloud e2-micro)"]
    EVO["Evolution API<br/>(Docker)"]
    PG[("Postgres da Evolution<br/>(sessão do WhatsApp)")]
    CADDY["Caddy<br/>(HTTPS automático)"]
    CADDY --> EVO --> PG
  end

  subgraph VERCEL["Vercel (app Next.js)"]
    CRON["/api/cron/bot<br/>(Vercel Cron 1×/dia + repescagem)"]
    HOOK["/api/whatsapp/webhook/[segredo]"]
    UI["Tela /bot<br/>(sócios logados)"]
    LIB["lib/bot/*<br/>regras + textos"]
  end

  DB[("Supabase<br/>customers, panel_invoices…<br/>+ tabelas do bot")]
  WA(("WhatsApp"))

  CRON -- "lê vencimentos,<br/>enfileira e envia" --> LIB
  LIB -- "service role<br/>(só no servidor)" --> DB
  LIB -- "POST /message/sendText<br/>(apikey da instância)" --> CADDY
  EVO <--> WA
  EVO -- "webhook: mensagem recebida,<br/>status entregue/lido" --> HOOK
  HOOK --> LIB
  UI -- "Server Actions<br/>(sessão do sócio, RLS)" --> DB
```

**Princípios:**

- **A VM só fala com o WhatsApp.** Nenhuma regra de negócio fica na VM. Quem decide
  quem vence, o valor e o texto é o app, com os mesmos dados e regras da tela
  "Hoje" (`todayAlerts()` em `lib/ledger.ts`). Se a VM cair, nada se perde: as
  mensagens ficam na fila do Supabase.
- **Tudo passa por um livro de mensagens** (`whatsapp_messages`). Ele é a fila de
  envio, o histórico e a memória do repasse. Dá para ver no app o que foi mandado,
  quando, se chegou e se foi lido.
- **Tudo começa desligado.** Cada recurso tem um interruptor próprio na tela do bot,
  e o comando `!pausar` no grupo para tudo na hora.
- **O bot nunca bloqueia o app.** Renovar, cadastrar e lançar continuam iguais. Se o
  bot falhar, o botão `wa.me` que já existe continua lá.

---

## 2. Infraestrutura

### 2.1 A VM

| Item | Escolha | Observação |
|---|---|---|
| Máquina | **e2-micro** (2 vCPU compartilhadas, 1 GB de RAM) | Nível gratuito: 1 VM por mês, sem prazo de validade |
| Região | **us-east1** (Carolina do Sul) | Só `us-west1`, `us-central1` e `us-east1` são gratuitas. A us-east1 é a mais próxima do Brasil. |
| Disco | **30 GB "standard persistent disk"** | Atenção: o padrão do console é "Balanced", que é **cobrado**. Precisa trocar para "Standard". |
| Sistema | Debian 12 + Docker | Com 2 GB de **swap** (arquivo em disco), porque 1 GB de RAM é apertado |
| Tráfego de saída | 1 GB/mês grátis (América do Norte → qualquer lugar, exceto China e Austrália) | Texto gasta pouco. Encaminhar fotos de comprovante gasta mais (§6.4). |
| Acesso SSH | `gcloud compute ssh` (IAP), porta 22 **fechada** para a internet | Firewall abre só 80 e 443 |
| Alerta de custo | Orçamento de R$ 10/mês com alerta por e-mail | O nível gratuito exige cartão cadastrado |

**Contêineres** (o `docker-compose.yml` e o `.env.example` vão para `infra/whatsapp/`
no repositório; o `.env` real fica **só na VM**):

- `evolution-api`: imagem oficial, com uma versão fixa (não `latest`), para uma
  atualização não quebrar o bot sem aviso.
- `postgres`: banco **da Evolution**, separado do Supabase do app. Guarda a sessão do
  WhatsApp e o cache de contatos. Configurado para pouca memória
  (`shared_buffers=64MB`). Desligamos o que a Evolution salva e não usamos:
  histórico completo, chats e labels (`DATABASE_SAVE_DATA_HISTORIC=false` etc.).
- **Redis:** a documentação da v2 pede Redis. O `.env.example` dela tem a opção
  `CACHE_LOCAL_ENABLED`, que pode dispensá-lo. **Testar na Fase 1.** Se não der, sobe
  um Redis com `maxmemory 32mb`.
- `caddy`: proxy com HTTPS automático (Let's Encrypt) num subdomínio gratuito do
  DuckDNS (ex.: `tvm-bot.duckdns.org`). Assim a Vercel fala com a VM por HTTPS.

**Por que não colocar o Postgres da Evolution no Supabase do app?** Ele mistura
dezenas de tabelas da Evolution com as do negócio, e a sessão do WhatsApp é um
segredo que não precisa sair da VM. Plano B, se faltar memória: um **segundo projeto
gratuito** no Supabase, só para a Evolution.

### 2.2 Licença da Evolution API

A licença é Apache 2.0 **com condições extras**. Uma delas pede que o sistema que usa
a Evolution mostre, de forma visível para os administradores (por exemplo, nas
configurações), que ela está sendo usada. Se isso não for cumprido, o produtor pode
exigir licença comercial. Por isso, a tela `/bot` terá a linha *"Integração de
WhatsApp feita com Evolution API (evolution-api.com)"*. Não vamos usar o painel web
dela no dia a dia, então a regra de não tirar o logo do painel não nos afeta.

### 2.3 Custos

| Item | Custo mensal | Comentário |
|---|---|---|
| VM e2-micro + disco standard de 30 GB | **R$ 0** | Dentro do nível gratuito, se a região e o tipo de disco estiverem certos |
| IP externo (IPv4) da VM | **US$ 0 a ~US$ 3,65** (até ~R$ 20) | Desde fev/2024 o Google cobra IPv4 em uso. A página oficial do nível gratuito **não lista** o IP entre os itens grátis, e há relatos de cobrança. **Confirmar na primeira fatura.** Sem IP externo, a VM precisaria de Cloud NAT, que é pago, ou de outra solução. |
| Tráfego acima de 1 GB/mês | centavos por GB | Improvável só com texto |
| DuckDNS + Let's Encrypt | R$ 0 | |
| Vercel (Cron + funções) | R$ 0 | Já usam o plano Hobby (ver risco em §2.5) |
| Supabase | R$ 0 | As tabelas novas são pequenas. A retenção apaga o texto das mensagens antigas. |
| **Chip pré-pago dedicado** | recarga da operadora | Já existe a categoria de despesa "Chip / WhatsApp" |
| **Total** | **R$ 0 a ~R$ 20 + chip** | |

**Planos B de hospedagem**, se o Google cobrar ou a VM não aguentar:

- **Oracle Cloud Always Free:** máquinas ARM bem maiores, com IP público incluso.
  Porém, o cadastro às vezes é recusado e falta capacidade em algumas regiões.
- **Um PC ou Raspberry Pi em casa**, ligado o tempo todo, com Cloudflare Tunnel. Custa
  zero, mas depende da energia e da internet de casa.

### 2.4 Risco de bloqueio do número (o mais importante)

A Evolution, no modo padrão (Baileys), conecta o número como se fosse um "WhatsApp
Web". **Isso não é a API oficial**, e os termos do WhatsApp proíbem automação não
autorizada. O WhatsApp bane números que parecem spam. Não existe número oficial de
"quantas mensagens pode". O que pesa é o comportamento.

**O que aumenta o risco:**
- número novo mandando muitas mensagens logo de cara;
- mandar para quem não tem o número salvo e nunca conversou;
- muitas mensagens iguais em sequência;
- links;
- muitas denúncias ou bloqueios de quem recebe.

**Como o plano reduz o risco:**

| Medida | Como |
|---|---|
| **Chip dedicado** | Se for banido, perde-se só o número do bot, não o WhatsApp pessoal de ninguém |
| **Aquecimento** | Nas 2 primeiras semanas, o número só conversa (grupo dos sócios, alguns clientes que vocês avisarem). Os lembretes começam com 3 a 5 clientes piloto. |
| **Volume baixo por natureza** | Cerca de 35 clientes ativos e 3 lembretes por ciclo: em média menos de 10 mensagens automáticas por dia |
| **Só para clientes** | Nunca há disparo para listas ou contatos que não são clientes |
| **Apresentação do número novo** | Antes dos lembretes, cada cliente recebe **uma** mensagem de apresentação, espalhada ao longo de vários dias e, se possível, também avisada pelo número antigo ("salva esse número") |
| **Mensagens variadas e pessoais** | Primeiro nome, data e valor. Há 2 ou 3 variações de texto por tipo. Sem links. |
| **Ritmo humano** | Intervalo aleatório de 20 a 60 s entre envios, "digitando…" antes de enviar, só das 9h às 20h |
| **Saída fácil** | "Responda PARAR para não receber lembretes." Quem responde é marcado e nunca mais recebe. |
| **Contingência** | Se o número cair, os lembretes voltam a ser pelo botão `wa.me`, como hoje. Conectar outro chip leva minutos (ler o QR code). |

**Alternativa oficial (plano C): WhatsApp Cloud API, da Meta.** É o caminho sem risco
de banimento por automação, e a própria Evolution suporta. Mas exige:
- conta Business verificada na Meta;
- modelos de mensagem aprovados previamente;
- pagamento por mensagem de "utilidade" fora da janela de 24 h (centavos por mensagem).

O principal problema é que a Meta pode recusar ou derrubar a conta por causa da
natureza do serviço. Fica como opção se o número for banido mais de uma vez.

### 2.5 Outros riscos

- **A VM reinicia ou a Evolution cai.** A sessão fica salva no Postgres da VM e volta
  sozinha. Se o WhatsApp desconectar o aparelho, o bot avisa no grupo e na tela
  `/bot` ("⚠️ Bot desconectado, leia o QR code de novo").
- **O aparelho do chip precisa abrir o WhatsApp de vez em quando.** Aparelhos
  vinculados (o bot) são desconectados se o celular principal ficar cerca de 14 dias
  sem se conectar. → Pergunta 1.
- **Identificador `@lid`.** O WhatsApp está trocando, aos poucos, o número visível
  por um identificador anônimo em algumas conversas. O webhook pode receber
  `…@lid` em vez do telefone. Por isso existe a tabela `whatsapp_contacts` e o botão
  **"vincular a um cliente"** na tela do bot: quem não for reconhecido aparece como
  "Número desconhecido" e um sócio vincula uma vez.
- **9º dígito.** Celulares antigos podem estar registrados no WhatsApp sem o 9.
  Antes do primeiro envio, o app confirma o número na Evolution
  (`/chat/whatsappNumbers`) e guarda o endereço certo (JID).
- **Plano Hobby da Vercel.** Pelos termos, o Hobby é para uso pessoal e não
  comercial. Isso já vale hoje para o app inteiro, não só para o bot. Fica o
  registro para vocês avaliarem.

---

## 3. Lembretes automáticos para clientes (D-3, D-1, no dia)

### 3.1 Quem recebe

Usa colunas que **já existem** em `customers`. A regra está na função
`tvm_bot_enqueue_reminders`, da migration proposta.

| Regra | Coluna |
|---|---|
| Ativo (não cancelado) | `canceled_at is null` |
| Tem WhatsApp | `phone is not null` |
| Paga (família e uso próprio nunca recebem) | `plan_value > 0` e `not is_internal` |
| Clientes do revendedor só se vocês quiserem | `is_reseller` + interruptor `remind_reseller_customers` (Pergunta 6) |
| Faltam exatamente 3, 1 ou 0 dias | `expires_at - hoje ∈ {3, 1, 0}` (configurável) |
| Não pediu para parar | `whatsapp_contacts.opted_out_at is null` |

- **Planos trimestrais e longos:** o lembrete segue o `expires_at`, ou seja, o fim do
  período pago. O valor mostrado é o `plan_value`, que é o valor do período, igual
  ao link `wa.me` de hoje.
- **Renovou antes?** O `expires_at` muda e o lembrete do vencimento antigo não sai.
  Antes de cada envio, o app confere se o vencimento continua o mesmo. Se não for,
  a mensagem é cancelada.
- **Vencidos:** por padrão, **nenhuma** cobrança depois do vencimento. Dá para ligar,
  por exemplo, "D+2: venceu anteontem, quer reativar?" (Pergunta 5).

### 3.2 Textos (editáveis na tela do bot)

Os textos ficam em `bot_settings.templates`, no banco, não no código. As variáveis
são `{nome}`, `{data}`, `{valor}`, `{dias}` e `{pix}`. Os modelos partem dos textos
que o app já usa no botão `wa.me` (`buildWhatsAppLink` em `lib/format.ts`):

- **D-3:** "Olá, {nome}! Tudo bem? Passando para lembrar que sua assinatura de TV
  vence em {data} (faltam 3 dias). O valor da renovação é {valor}. Quer que eu já
  renove pra você? 📺"
- **D-1:** "Oi, {nome}! Sua assinatura vence amanhã ({data}). Para não ficar sem
  sinal, é só fazer o Pix de {valor} e me mandar o comprovante por aqui. 😉"
- **D0:** "{nome}, sua assinatura vence hoje. Me avisa por aqui para eu renovar, tá?"
- Rodapé, uma vez por cliente (no primeiro lembrete): "Se não quiser receber
  lembretes, responda PARAR."

Cada tipo pode ter 2 ou 3 variações, sorteadas a cada envio (§2.4). O valor **nunca**
aparece para quem tem `plan_value <= 0`, a mesma regra do app hoje.

### 3.3 Como e quando sai

1. **Vercel Cron, 1 vez por dia às 12:00 UTC (9h em Brasília).** No plano Hobby, a
   Vercel garante só a hora: o disparo acontece entre 9h00 e 9h59.
2. A rota `/api/cron/bot` confere o segredo (`CRON_SECRET`) e abre um registro em
   `bot_runs`.
3. Chama `tvm_bot_enqueue_reminders(hoje)`. A função cria, numa única operação, as
   mensagens do dia com status `queued`. O índice único
   `(cliente, vencimento, dia-alvo)` garante que **rodar duas vezes não duplica**.
4. Para cada mensagem, chama `tvm_bot_claim_queue`, que a trava para esta execução.
   Em seguida:
   - confere o número na Evolution;
   - monta o texto;
   - envia com intervalo aleatório;
   - marca `sent` (ou `failed`, com o erro).
5. **Orçamento de tempo:** cerca de 50 s por execução. O que não couber fica na fila.
6. **Repescagem às 18:00 UTC (15h):** um segundo cron reenvia o que ficou na fila e
   as falhas (até 3 tentativas). Também devolve para a fila os envios interrompidos
   no meio (`tvm_bot_requeue_stale`).
   > Se o horário "entre 9h e 9h59" incomodar, há duas saídas: o pg_cron do
   > Supabase (pontual ao minuto, chamando a rota com o segredo) ou os "Schedules"
   > da Vercel, ainda em beta, que no Hobby rodam a cada 15 min.
7. O webhook recebe as confirmações do WhatsApp e atualiza para `delivered` (✓✓) e
   `read` (✓✓ azul).

**No app:**
- O cliente ganha a linha "Lembretes: D-3 enviado 17/12 ✓✓ lido".
- A tela "Hoje" mostra, ao lado de "Vencendo", se o lembrete já saiu.
- O botão `wa.me` continua existindo, para mandar na mão.

---

## 4. Aviso diário para os sócios

**Para onde:** o **grupo dos sócios** (os 2 sócios + o número do bot). É uma mensagem
só, logo depois dos lembretes. Também pode ir no privado de cada um (Pergunta 8).

**De onde vêm os dados:** da mesma função que monta a tela "Hoje":
`todayAlerts(buildLedger(dados, hoje))`. O que aparece no WhatsApp é **exatamente** o
que aparece no app, sem uma segunda regra para manter. Para isso, a leitura de
`getLedgerData()` (`app/actions/finance.ts`) vira uma função `loadLedgerData(supabase)`
que serve aos dois: a página, com a sessão do sócio, e o cron, com a service role.

**Exemplo** (dados fictícios):

```
☀️ TV Manager · qua, 17/12

⏰ Vencem em até 3 dias (3)
• Cliente A · hoje · R$ 30 · lembrete ✓✓ lido
• Cliente B · amanhã · R$ 80 (tri) · lembrete ✓ enviado
• Cliente C · sex 19/12 · R$ 30 · sem WhatsApp ⚠️

🔁 Renovar no painel (pago até depois) (1)
• Cliente D · painel vence amanhã · pago até 15/02 · Pós-pago (Next)

🧾 Faturas a pagar
• Next · ciclo até 09/01 · R$ 152,00 estimado · pagar em 12/01 (faltam 26 dias)

📦 Estoque baixo
• Pré-pago A · 2 créditos (alerta em 3)

🔴 Vencidos (últimos 30 dias): 2 → ver no app
👉 https://<app>/  (abrir a tela Hoje)
```

**Blocos e origem:**

| Bloco | Origem |
|---|---|
| Vencem em até 3 dias | `TodayAlerts.expiring`, mais o status do lembrete em `whatsapp_messages` |
| Renovar no painel | `TodayAlerts.panelRenewals`: `customers.panel_expires_at < expires_at` e faltam ≤ 3 dias para o painel |
| Faturas a pagar | `TodayAlerts.invoices`: `panel_invoices` não pagas, com status `to_pay`/`overdue`, ou o ciclo aberto quando faltam ≤ 10 dias para o pagamento |
| Estoque baixo | `TodayAlerts.lowStock` |
| Vencidos | `TodayAlerts.overdue` (só a contagem, para a mensagem não ficar enorme) |

**Outras regras:**
- **Dias sem nada pendente:** manda só "✅ Tudo em dia" ou não manda nada
  (Pergunta 8).
- **Comando `!hoje` no grupo:** reenvia o aviso atualizado na hora, por exemplo
  depois de renovar alguém.
- **Dia 12 (fatura do Next):** o bloco de faturas sobe para o topo, com 🔴.

---

## 5. Repasse de mensagens recebidas e resposta assistida

### 5.1 Fluxo

```mermaid
sequenceDiagram
  participant C as Cliente
  participant E as Evolution (VM)
  participant A as App (webhook)
  participant G as Grupo dos sócios
  C->>E: "oi, já fiz o pix"
  E->>A: webhook messages.upsert
  A->>A: grava em whatsapp_messages (inbound)<br/>identifica o cliente pelo JID
  A->>E: envia para o grupo
  E->>G: 📩 Cliente A (vence 20/12 · R$ 30)<br/>"oi, já fiz o pix"
  G->>E: sócio CITA a mensagem e escreve "2"
  E->>A: webhook (mensagem do grupo, com citação)
  A->>A: acha o repasse pela mensagem citada<br/>monta o texto do atalho 2
  A->>E: envia ao cliente
  E->>C: "Renovado até 20/01 ✅ Obrigado!"
  A->>E: reage ✅ na mensagem do sócio
```

### 5.2 Regras do webhook (`/api/whatsapp/webhook/[segredo]`)

- **Autenticação:** a Evolution não manda cabeçalhos personalizados no webhook. Por
  isso, o segredo vai **no caminho da URL**, com 32 caracteres aleatórios e
  comparação em tempo constante. O app também confere se o campo `instance` é o
  nosso. A rota fica fora do redirecionamento de login do `middleware.ts`: entra
  numa lista de rotas de servidor, ao lado de `/login`, sem sessão.
- **Idempotência:** a Evolution reenvia o webhook até 10 vezes se não receber
  resposta 200. O índice único `(remote_jid, wa_message_id)` faz a mesma mensagem
  nunca ser tratada duas vezes. A rota responde rápido.
- **O que é tratado:**
  - **mensagem de cliente ou de desconhecido** → registra e repassa ao grupo;
  - **mensagem no grupo dos sócios, vinda de um sócio** (`partner_jids`) → comando
    ou resposta;
  - **mensagem enviada pelo próprio celular do bot** (`fromMe` que não está no
    livro) → registra como `manual`, para o histórico ficar completo;
  - **confirmações de entrega e leitura** → atualiza o status;
  - **desconexão** → avisa no grupo e na tela.
- **O que é ignorado:** outros grupos, status/stories, mensagens de quem não é sócio
  dentro do grupo e mensagens do próprio bot. Isso também evita loops.
- **Palavras-chave do cliente:** `PARAR`/`SAIR` marcam `opted_out_at` e respondem
  uma vez: "Pronto, não envio mais lembretes."

### 5.3 Formato do repasse e atalhos

```
📩 *Cliente A* · vence 20/12 · R$ 30 · Pós-pago (Next)
"oi, já fiz o pix, segue o comprovante"
📎 imagem
↩️ Cite esta mensagem para responder · 1 Pix · 2 Renovado · 3 Já vejo
```

**Quem não é cliente** aparece como "📩 *Número desconhecido* (final 4321) ·
\"Fulano\" no WhatsApp", com o link para vincular na tela do bot.

**Rajadas:** se o cliente mandar várias mensagens seguidas, só a primeira (em 10
minutos) leva o cabeçalho completo. As outras vão compactas.

**Resposta assistida.** O sócio **cita** a mensagem do repasse no grupo e escreve:

| O que o sócio escreve | O que o cliente recebe |
|---|---|
| `1` | Modelo do Pix: "Pode fazer o Pix de {valor} para a chave {pix} e me mandar o comprovante 🙂" |
| `2` | "Renovado até {data} ✅ Obrigado!" **Só sai se a renovação já foi lançada no app.** O bot lê o `expires_at` atual. Se não houve renovação recente, o bot avisa no grupo: "⚠️ Cliente A ainda não foi renovado no app." |
| `3` | "Recebi! Já vou verificar e te retorno." |
| qualquer outro texto | O texto, exatamente como foi escrito |

O bot reage ✅ quando entrega, ou ⚠️ com o motivo se falhar. Cada resposta fica
registrada com o sócio que respondeu (`sent_by`).

**Comandos no grupo:**

| Comando | Efeito |
|---|---|
| `!hoje` | Reenvia o aviso diário |
| `!pausar 2h` | Grava `paused_until` |
| `!retomar` | Libera os envios de novo |
| `!status` | Conexão, fila e último envio |

### 5.4 Comprovantes e mídia

- **Fase 4 (início):** o repasse mostra "📎 imagem / documento / áudio". O comprovante
  é visto no celular do bot ou no WhatsApp Web dele.
- **Fase 4b:** a imagem ou PDF é encaminhada de verdade ao grupo
  (`getBase64FromMediaMessage` → `sendMedia`). Um comprovante tem cerca de 100 a
  300 KB. Uns 100 por mês ficam bem abaixo de 1 GB de tráfego (Pergunta 10).

### 5.5 Opcional (Fase 5): sugestão de resposta por IA

Um modelo de linguagem pequeno (por exemplo, Claude Haiku) leria a mensagem do
cliente e o contexto (vencimento, valor, última renovação). Ele sugeriria **uma**
resposta no repasse: "💡 Sugestão: … (responda `ok` para enviar)".

- Nada sai sem um sócio aprovar.
- Custo de frações de centavo por mensagem. O valor exato será confirmado quando
  chegarmos nessa fase.
- Só vale a pena se o volume de mensagens justificar (Pergunta 15).

---

## 6. Integração com o app Next.js

### 6.1 Peças novas no código

```
app/api/cron/bot/route.ts                  ← Vercel Cron (GET, Authorization: Bearer CRON_SECRET)
app/api/whatsapp/webhook/[secret]/route.ts ← eventos da Evolution
app/(app)/bot/page.tsx                     ← tela do bot (só admin)
app/actions/bot.ts                         ← Server Actions: configurações, textos, vincular contato,
                                              reenviar, "enviar lembrete agora", pausar
lib/bot/evolution.ts                       ← cliente HTTP da Evolution (sendText, sendReaction,
                                              whatsappNumbers, connectionState), com timeout e modo simulação
lib/bot/admin-client.ts                    ← cliente Supabase com service role ("server-only")
lib/bot/reminders.ts                       ← enfileirar + enviar a fila (usa as funções tvm_bot_*)
lib/bot/digest.ts                          ← monta o aviso diário a partir de todayAlerts()
lib/bot/relay.ts                           ← repasse, resposta citada, atalhos, comandos
lib/bot/templates.ts                       ← textos padrão + substituição de variáveis + variações
lib/bot/jid.ts                             ← telefone ↔ JID (DDI 55, 9º dígito, @lid)
vercel.json                                ← crons: "0 12 * * *" e "0 18 * * *"
infra/whatsapp/docker-compose.yml          ← Evolution + Postgres (+ Redis?) + Caddy
infra/whatsapp/.env.example                ← só nomes de variáveis, sem valores
```

**Mudanças pequenas no que já existe:**
- `middleware.ts` / `utils/supabase/middleware.ts`: `/api/cron/*` e
  `/api/whatsapp/*` não passam pelo redirecionamento de login. Elas se autenticam
  pelo segredo.
- `app/actions/finance.ts`: a leitura de `getLedgerData()` vira
  `loadLedgerData(supabase)`, reaproveitada pelo cron.
- Tela "Hoje" e detalhes do cliente: mostram o status do lembrete.
- `renewCustomer` (`app/actions/customers.ts`): depois de renovar, se
  `confirmations_enabled` estiver ligado, enfileira "Renovado até {data} ✅".
  **Não envia dentro da transação da renovação.** Se o bot falhar, a renovação não
  é afetada.

### 6.2 Por que service role, e como limitar

O cron e o webhook rodam **sem um sócio logado**, e as tabelas têm RLS "só admin".
Por isso, usam a **service role key** do Supabase, que ignora RLS. Para conter esse
poder:

- a chave fica só em variável de ambiente de servidor, **nunca** com prefixo
  `NEXT_PUBLIC_`;
- é usada só em `lib/bot/admin-client.ts`, que importa `server-only`;
- o bot **só lê** as tabelas do negócio. Ele escreve apenas nas tabelas do bot, e
  por meio das funções `tvm_bot_*`, que só a `service_role` pode executar;
- o bot **nunca** registra venda, crédito ou caixa. Isso continua sendo feito pelos
  sócios no app, com as RPCs `tvm_*` atuais. O atalho "2 Renovado" só **confirma**
  uma renovação já lançada.

> Alternativa sem service role: um usuário "bot" no Supabase Auth, com um cargo
> próprio em `admins` e senha no ambiente. Dá mais trabalho e não ganha muita
> segurança, porque essa senha seria tão sensível quanto a chave.

### 6.3 Onde ficam os segredos

| Segredo | Onde | Para quê |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel (Production) | Cron e webhook leem e escrevem sem sessão |
| `EVOLUTION_API_URL` | Vercel | `https://tvm-bot.duckdns.org` |
| `EVOLUTION_API_KEY` | Vercel | **Token da instância**, não a chave global: só consegue usar o nosso número |
| `EVOLUTION_INSTANCE` | Vercel | Nome da instância |
| `WHATSAPP_WEBHOOK_SECRET` | Vercel + configuração do webhook na Evolution | Segredo no caminho da URL do webhook |
| `CRON_SECRET` | Vercel | A Vercel o envia sozinha no `Authorization` do cron |
| `BOT_DRY_RUN` | Vercel (Preview) e `.env.local` | `true` = registra no livro mas **não envia**. Deploys de preview e dev local nunca mandam mensagem de verdade. |
| `AUTHENTICATION_API_KEY` (global da Evolution) | **Só no `.env` da VM** (`chmod 600`) | Criar e gerenciar instâncias |
| Senha do Postgres da Evolution | Só no `.env` da VM | |
| Chave Pix, JIDs do grupo e dos sócios, telefone do revendedor | **No banco** (`bot_settings`), editados na tela `/bot` | Não são segredos de infraestrutura, mas também não vão para o repositório |

O `.gitignore` já ignora `.env*`. O `infra/whatsapp/.env.example` terá só os nomes
das variáveis.

### 6.4 Registro dos envios (auditoria)

- **`whatsapp_messages`:** cada mensagem que entra ou sai, com tipo, status, erro,
  tentativas, quem respondeu e a qual mensagem se refere. A tela `/bot` mostra as
  últimas 100, com filtros. A ficha do cliente mostra as dele.
- **`bot_runs`:** cada execução do cron, com contagens (`queued`, `sent`, `failed`,
  `skipped`) e o erro, se houver. Se o cron das 9h não rodou, aparece na tela `/bot`
  ("último envio: ontem ⚠️").
- **Logs da Vercel:** sem o texto das mensagens e sem telefone completo, só IDs e o
  final do número.
- **Retenção:** `tvm_bot_purge_bodies(180)` apaga o **texto** das mensagens com mais
  de 180 dias e mantém data, tipo e status. Roda junto com o cron diário.

### 6.5 Tela `/bot` (só sócios)

- **Status:** conectado ou desconectado (`connectionState`), QR code para reconectar,
  último cron e fila.
- **Interruptores:** lembretes, aviso diário, repasse, confirmação de renovação.
  Também: dias dos lembretes, horário e clientes do revendedor.
- **Textos editáveis**, com pré-visualização usando um cliente fictício.
- **Contatos não vinculados:** "vincular a um cliente" e opt-out manual.
- **Histórico de mensagens.**
- **"Enviar lembrete agora"** na ficha do cliente, como alternativa ao `wa.me`.
- **Rodapé:** aviso de uso da Evolution API (§2.2).

---

## 7. Tabelas novas (resumo de `02-migration-proposta.sql`)

| Tabela / função | Para quê |
|---|---|
| `bot_settings` (linha única) | Interruptores (tudo começa **desligado**), dias de lembrete, janela de horário, grupo, sócios, chave Pix, textos, pausa |
| `whatsapp_contacts` | JID ↔ cliente (mais de um por cliente: 9º dígito, `@lid`), nome no WhatsApp, opt-out, último contato |
| `whatsapp_messages` | Fila + histórico + memória do repasse. Índices únicos impedem lembrete duplicado, aviso diário duplicado e webhook processado duas vezes. |
| `bot_runs` | Execuções do cron |
| `tvm_bot_enqueue_reminders(hoje, run)` | Enfileira os lembretes do dia (regras do §3.1), de forma atômica e idempotente |
| `tvm_bot_claim_queue(n)` | Trava as próximas mensagens para envio (`FOR UPDATE SKIP LOCKED`) |
| `tvm_bot_requeue_stale()` | Devolve à fila os envios interrompidos e desiste após 3 tentativas |
| `tvm_bot_purge_bodies(dias)` | Retenção do texto das mensagens |

**Segurança:**
- RLS "só admin" nas 4 tabelas (o revendedor não vê nada).
- As funções `tvm_bot_*` só podem ser executadas pela `service_role`.
- **Nenhuma tabela existente é alterada.**

**Teste já feito no Supabase local** (transação desfeita no fim):
- o cliente de família não entra;
- rodar duas vezes enfileira zero na segunda;
- os telefones com e sem 55 viram o mesmo formato de JID;
- a fila trava, devolve e limpa corretamente.

---

## 8. Fases e esforço

As estimativas são horas de desenvolvimento com o Claude, mais revisão. Cada fase
termina em algo que funciona sozinho. Dá para parar em qualquer uma.

| Fase | Entrega | Esforço | Precisa de vocês |
|---|---|---|---|
| **0. Decisões** | Respostas às perguntas do §9, chip comprado e ativado num celular | — | Sim: comprar o chip, criar a conta no Google Cloud (cartão) |
| **1. Infraestrutura** | VM criada (us-east1, disco standard, swap, firewall, alerta de custo) e Evolution + Postgres + Caddy no ar com HTTPS. Teste do Redis desligado. Número conectado pelo QR code. Mensagem de teste enviada pela API. `infra/whatsapp/` no repositório. | 4–6 h | Ler o QR code com o celular do chip; ver a primeira fatura do GCP (IP) |
| **2. Base no app** | Migration aplicada (local → **produção, com aprovação**). `lib/bot/*` (cliente Evolution, JID, textos, modo simulação). Webhook registrando mensagens recebidas. Tela `/bot` com status, interruptores e histórico. Segredos na Vercel. | 6–8 h | Aprovar a migration em produção; criar o grupo dos sócios com o bot |
| **3. Aviso diário** | Cron das 9h + `!hoje`. Primeiro recurso ligado, porque só vocês recebem: zero risco com clientes e valida a infraestrutura por uma semana. | 3–4 h | Dizer se o formato está bom |
| **4. Lembretes** | Enfileirar + enviar + repescagem, status ✓✓ no app, opt-out. Mensagem de apresentação do número. **Piloto com 3 a 5 clientes** por 1 ou 2 semanas, depois todos. | 5–7 h | Escolher os clientes piloto; revisar os textos |
| **4b. Repasse + resposta assistida** | Repasse ao grupo, resposta citando, atalhos 1/2/3, comandos, vincular desconhecidos. Depois: mídia de verdade e confirmação automática de renovação. | 8–12 h | Testar respondendo pelo grupo |
| **5. Opcional** | Sugestão de resposta por IA; cobrança de vencidos (D+2); aviso ao revendedor | 4–8 h | Decidir se querem |
| **Total do essencial (1 a 4b)** | | **~26–37 h** | |

**Ordem e prazos.** A ordem segue o risco: primeiro o que só vocês recebem, depois
os clientes. Os lembretes para todos só são ligados depois de 1 ou 2 semanas de
aquecimento do número. Com algumas horas por semana, o total fica em **3 a 5
semanas** do início até tudo ligado.

**Como cada fase vai para produção:**
- branch própria, preview da Vercel com `BOT_DRY_RUN=true` e merge na `main` só
  depois da revisão de vocês;
- a migration é aplicada em produção **só com aprovação explícita**, como foi com o
  livro de créditos.

---

## 9. Perguntas em aberto para os sócios

**Número e aparelho**
1. **Número do bot:** chip novo dedicado (recomendado) ou o número de um de vocês?
   Em qual celular o chip fica? Ele precisa abrir o WhatsApp pelo menos a cada ~14
   dias.
2. Hoje os clientes falam com o número pessoal de quem? Topam que lembretes e
   atendimento passem para o número novo? Vamos avisar os clientes pelo número
   antigo ("salva o novo")?

**Lembretes**

3. **Horário:** 9h está bom? Manda aos domingos?
4. **Textos:** o tom dos exemplos do §3.2 está bom? O lembrete já leva a chave Pix
   ou só o valor?
5. **Vencidos:** cobrar depois do vencimento (por exemplo, D+2)? Quantas vezes, no
   máximo?
6. **Clientes do revendedor:** o bot fala com eles, ou só avisa o revendedor (no
   número dele) de quem vai vencer, ou nenhum dos dois?
7. Clientes **cortesia** (mês grátis) recebem lembrete no fim do mês grátis, como
   qualquer pagante?

**Aviso diário e atendimento**

8. **Aviso diário:** no grupo, no privado de cada um ou nos dois? Nos dias sem
   pendência, manda "✅ Tudo em dia" ou fica quieto?
9. **Responder citando a mensagem no grupo** funciona para vocês? Que outros atalhos
   ajudariam (por exemplo, instruções de instalação do app na TV)?
10. **Comprovantes:** encaminhar a imagem para o grupo (fase 4b) ou só avisar que
    chegou?

**Custos, contas e aprovações**

11. **Custo:** pagar até ~US$ 3,65/mês pelo IP, se o Google cobrar? Ou já ir para o
    plano B (Oracle ou PC em casa)?
12. **Conta Google Cloud:** quem cria e cadastra o cartão? Quem recebe o alerta de
    orçamento?
13. Aprovam guardar a **service role key** do Supabase nas variáveis da Vercel (§6.2)?
14. Quando aplicar a migration em produção? Proposta: no início da Fase 2, depois do
    teste local, com vocês acompanhando.

**Opcionais e observações**

15. Querem a **sugestão de resposta por IA** (fase 5)? Ou os atalhos bastam?
16. Fica registrado: o plano Hobby da Vercel é para uso não comercial (§2.5). Querem
    avaliar isso agora ou depois?
