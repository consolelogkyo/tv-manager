# Bot de WhatsApp — MVP (depois das respostas dos sócios)

> Atualiza o `01-plano.md` com as respostas às 16 perguntas e a escolha de hospedagem
> (dez/2026). Onde os dois documentos divergirem, **vale este**. O `01-plano.md`
> continua valendo como visão das fases futuras.
>
> Passo a passo da VM: **`infra/whatsapp/README.md`**.

---

## 1. O que os sócios decidiram

| # | Decisão |
|---|---|
| 1–2 | O bot usa o **número de atendimento que já existe** (chip no celular do sócio 2). Não haverá chip novo. Os clientes continuam falando com esse número. |
| 3 | Aviso às **9h, todos os dias, inclusive domingo**. |
| 4 | Textos: começar pelos exemplos do §3.2 do plano e ajustar depois. |
| 5–7 | **MVP sem mensagens para clientes nem para o revendedor.** Primeiro valida o aviso no grupo dos sócios. Lembretes para clientes (incluindo cortesia) ficam para depois. |
| 8 | Um **grupo novo** com os 2 sócios (e o número de atendimento), que recebe o aviso diário. Nos dias sem pendência, manda **"✅ Tudo em dia"**. |
| 9 | Respostas citando no grupo e atalhos (instalação, pagamento) ficam para **depois do MVP**. |
| 10 | Comprovantes: no futuro, **só avisar** que chegou, sem encaminhar a imagem. |
| 11 | Hospedagem: **Google Cloud e2-micro pagando o IP** (~US$ 3,65/mês). Escolhido entre as 4 opções do §3. |
| 12 | O sócio 1 cria as contas necessárias, com apoio. |
| 13 | Aprovado guardar a service role key na Vercel. |
| 14 | Migration: teste local primeiro, depois produção com vocês acompanhando. |
| 15 | **Sem IA.** Só respostas prontas. |
| 16 | Conformidade do plano da Vercel: será revista no mês que vem. |

**Requisito acima de todos:** **nenhum custo escondido**. O custo esperado e o que
poderia gerar cobrança estão no §5.

---

## 2. Escopo do MVP

**Entra no MVP:**
- **Aviso diário no grupo dos sócios**, entre 9h e 10h, todos os dias. Conteúdo:
  vencem em até 3 dias, renovar no painel, faturas do pós-pago a pagar, estoque baixo
  e contagem de vencidos. Nos dias sem pendência, sai "✅ Tudo em dia".
  - **Os dados vêm da mesma função da tela "Hoje"** (`todayAlerts()`). O WhatsApp
    mostra exatamente o que o app mostra.
- **Tela `/bot`** (só sócios):
  - conexão;
  - escolha do grupo;
  - liga/desliga;
  - "Tudo em dia" sim ou não;
  - prévia do aviso de hoje;
  - "Mensagem de teste" e "Enviar aviso agora";
  - histórico de execuções e mensagens;
  - como desligar.
- **Registro de cada envio** (`whatsapp_messages`) e de cada execução (`bot_runs`).
- **Modo simulação:** no Preview da Vercel e no ambiente local, nada é enviado de
  verdade.

**Fica de fora por enquanto:**
- lembretes para clientes e para o revendedor;
- repasse de mensagens recebidas;
- respostas prontas;
- aviso de comprovante.

A VM escolhida já permite tudo isso depois, porque fica conectada o tempo todo.

---

## 3. Hospedagem: as opções avaliadas

| | A. Vercel Cron + Baileys no app | A2. GitHub Actions + Baileys | B. Oracle Cloud Always Free + Evolution | **C. Google Cloud e2-micro + Evolution** ✅ |
|---|---|---|---|---|
| **Como funciona** | Rota do app conecta 1×/dia, envia e desconecta | Job agendado no GitHub faz o mesmo | VM ligada 24 h com a Evolution | VM ligada 24 h com a Evolution |
| **Conta nova / cartão** | Não | Não | Sim / sim | Sim / sim |
| **Custo** | R$ 0 | R$ 0 | R$ 0, se tudo ficar dentro do grátis | **~US$ 3,65/mês** (IP) |
| **Fica ligado o tempo todo** | Não | Não | Sim | Sim |
| **Serve para o futuro** (repasse em tempo real, aviso de comprovante) | Não | Não | Sim | **Sim** |
| **Riscos próprios** | Rodar biblioteca de socket em função curta; plano Hobby | Agendamento desliga após 60 dias sem commits (o repositório é público) | Cadastro recusado; falta capacidade; grátis cortado pela metade em 2026; VMs "ociosas" recuperadas | Cobrança extra se a configuração fugir do nível gratuito (mitigado no §5) |

O "Supabase" também foi considerado e não serve: as Edge Functions são curtas e não
seguram a conexão do WhatsApp.

**Escolha dos sócios: C.** O custo é previsível, a VM é a mais conhecida e documentada,
e ela já serve às próximas fases sem migração. A VM fica ligada, mas o que roda nela
é leve:
- uma conexão do WhatsApp parada esperando;
- um banco pequeno;
- nenhum processamento das mensagens dos clientes. Isso vem desligado na
  configuração (§6).

---

## 4. O número principal de atendimento: riscos e como desligar

Os sócios escolheram usar o número que já atende os clientes. É razoável **para o
MVP**:
- o bot manda **1 mensagem por dia**, para um grupo dos próprios donos;
- o número é antigo e "aquecido";
- não há disparo para ninguém de fora.

Mesmo assim, fica claro:

- **O risco existe.** A Evolution usa o Baileys, que não é cliente oficial do
  WhatsApp. Banimento com esse volume é improvável, mas **não é zero**. Se
  acontecer, o número de atendimento fica fora do ar. O risco cresce na fase de
  lembretes para clientes, que será decidida à parte.
- **O que muda no celular do sócio 2:**
  - aparece um aparelho em **Dispositivos conectados** chamado
    **"TV Manager (bot)"**, sempre conectado (como um WhatsApp Web aberto);
  - o aviso diário aparece no grupo como enviado pelo número de atendimento.
  - Nada mais muda. A instância é criada para:
    - **não ficar "online"** (as notificações continuam chegando no celular);
    - **não marcar nada como lido** e não ver status;
    - **não recusar ligações**;
    - **não baixar o histórico**;
    - **ignorar mensagens de grupos**.

    E a VM **não guarda mensagens, contatos nem conversas** dos clientes.
- **O celular precisa abrir o WhatsApp pelo menos a cada 14 dias**, senão os aparelhos
  vinculados caem. Pela resposta 1, isso não é problema.
- **Como desligar em 10 segundos (pelo celular):** WhatsApp → **Dispositivos
  conectados → "TV Manager (bot)" → Desconectar**. O bot para de conseguir enviar na
  hora.
- **Pelo app:** tela **Bot** → desmarcar "Ligar o aviso diário" → Salvar.
- **Parar a VM** (zera o custo): ver `infra/whatsapp/README.md`, passo 10.

---

## 5. Custo, item por item

| Item | Limite gratuito | Uso do MVP | Custo |
|---|---|---|---|
| VM `e2-micro` em `us-east1` | 1 VM/mês, sem prazo | 1 VM ligada o mês todo | **US$ 0** |
| Disco `pd-standard` 30 GB | 30 GB/mês | 30 GB | **US$ 0** |
| **IPv4 externo** | Não está no nível gratuito | 1 IP enquanto a VM está ligada | **~US$ 0,005/h ≈ US$ 3,65/mês**, em reais, com câmbio e impostos |
| Tráfego de saída | 1 GB/mês | Texto e confirmações: bem abaixo de 1 GB | **US$ 0** |
| DuckDNS (endereço) + Let's Encrypt (HTTPS) | Grátis | — | **R$ 0** |
| Vercel (cron + função) | Plano Hobby | 1 execução/dia de poucos segundos | **R$ 0** |
| Supabase | Plano Free (500 MB) | 1 linha por execução e por mensagem | **R$ 0** |
| WhatsApp / chip | — | Número que já existe | **R$ 0** a mais |
| **Total esperado** | | | **~US$ 3,65/mês (~R$ 20–25)** |

**O que poderia gerar cobrança além disso, e a trava para cada caso:**

| Risco | Trava |
|---|---|
| Disco "Balanced" (padrão do console) em vez de "Standard" | O comando do README já cria `pd-standard` |
| Região fora de `us-east1` / `us-central1` / `us-west1` | O comando do README fixa `us-east1-b` |
| Máquina maior que `e2-micro` | Fixada no comando |
| Criar uma segunda VM, ou deixar uma de teste ligada | Só uma VM, `tvm-bot` |
| IP estático reservado e sem uso | Não usamos IP reservado. O IP é efêmero e o DuckDNS acompanha a troca. |
| Tráfego acima de 1 GB | Mídias não são baixadas nem encaminhadas no MVP |

**Avisos:**
- **Orçamento com alerta de R$ 25/mês**, por e-mail aos dois (passo 1 do README). Ele
  avisa, mas não bloqueia.
- **Crédito de teste:** contas novas costumam ganhar crédito de teste por 90 dias,
  que paga o IP nesse período. No fim, o Google pede para ativar a conta completa, e
  o IP passa para o cartão.
- **Primeira semana:** conferir a fatura por SKU (README, passo 11). A única linha com
  valor deve ser o IP.

---

## 6. Como funciona por dentro

```mermaid
sequenceDiagram
  participant V as Vercel Cron (9h–10h)
  participant R as /api/cron/bot (app)
  participant S as Supabase
  participant E as Evolution API (VM)
  participant G as Grupo dos sócios
  V->>R: GET (Authorization: Bearer CRON_SECRET)
  R->>S: bot ligado? qual grupo? (service role)
  R->>S: dados do livro → todayAlerts() → monta o texto
  R->>S: registra a mensagem como "enviando" (trava do dia)
  R->>E: POST /message/sendText/tv-manager (token da instância)
  E->>G: aviso diário
  R->>S: marca "enviada" (ou "falhou", com o motivo) e fecha a execução
```

**A VM** roda 4 contêineres (`infra/whatsapp/docker-compose.yml`):

| Contêiner | Papel |
|---|---|
| **Evolution API** | Versão fixa v2.3.8, com limite de memória |
| **Postgres** | Só a sessão do aparelho vinculado |
| **Redis** | Cache, 32 MB no máximo |
| **Caddy** | HTTPS automático. O painel `/manager` da Evolution fica **fechado** para a internet e é acessado só por túnel SSH. |

- O SSH só entra pelo túnel do Google (IAP). A porta 22 fica fechada para o mundo.
- A Evolution vem com telemetria, webhook, filas e integrações **desligados**.

**O app:**
- **Rota do cron** (`app/api/cron/bot/route.ts`): confere o `CRON_SECRET` em tempo
  constante. Fica fora do redirecionamento de login (`MACHINE_ROUTES` em
  `utils/supabase/middleware.ts`).
- **Montagem do aviso** (`lib/bot/digest.ts`): função pura. Recebe os mesmos alertas
  da tela Hoje.
- **Execução e registro** (`lib/bot/run.ts`):
  - um índice único impede **dois avisos automáticos no mesmo dia**, mesmo que o cron
    rode duas vezes;
  - o envio manual é registrado com o nome de quem clicou;
  - o envio manual tem um intervalo mínimo de 1 minuto entre cliques.
- **Leitura do livro** (`lib/ledger-data.ts`): a mesma função serve à tela, com a
  sessão do sócio, e ao cron, com a service role.

**Segredos:**

| Variável | Onde | Para quê |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel (Production) | O cron lê o livro e grava o log sem um sócio logado. Usada só em `lib/bot/admin-client.ts` (`server-only`). |
| `EVOLUTION_API_URL`, `EVOLUTION_INSTANCE` | Vercel (Production) | Endereço da VM e nome da instância |
| `EVOLUTION_API_KEY` | Vercel (Production) | **Token da instância**: só consegue usar o nosso número. A chave global da Evolution fica só na VM. |
| `CRON_SECRET` | Vercel (Production) | Impede que outra pessoa dispare a rota |
| `BOT_DRY_RUN` | — | Fora da produção da Vercel, o padrão já é simulação |
| `AUTHENTICATION_API_KEY`, `POSTGRES_PASSWORD`, token do DuckDNS | **Só na VM** (`.env` com `chmod 600`) | Gerenciar a Evolution |

---

## 7. Banco: o que entra no MVP

A migration é `supabase/migrations/20261218000000_whatsapp_bot_mvp.sql`. É um
subconjunto da proposta `02-migration-proposta.sql`:

| Tabela | Para quê |
|---|---|
| `bot_settings` | Linha única: aviso ligado/desligado (**começa desligado**), grupo (ID e nome), "Tudo em dia" |
| `bot_runs` | Cada execução: automática ou manual, resultado, motivo |
| `whatsapp_messages` | Cada mensagem enviada: texto, status, erro, quem disparou |

- RLS "só sócios" nas três tabelas. O revendedor não vê nada.
- **Nenhuma tabela existente é alterada.**
- Vai para a produção **só com aprovação explícita**.

---

## 8. Próximos passos

| Etapa | Quem | Tempo |
|---|---|---|
| Revisar a branch `feat/whatsapp-bot-mvp` (tela Bot em modo simulação) | Sócios | 30 min |
| Aplicar a migration em produção | Sócio 1 + Claude, com aprovação | 10 min |
| Criar a conta no Google Cloud, o orçamento com alerta e a VM (README, passos 1 a 5) | Sócio 1, com apoio | 45–60 min |
| Criar a instância e parear o número (passos 6 e 7) | Sócio 1 + sócio 2 | 10 min |
| Variáveis na Vercel + redeploy (passo 8) | Sócio 1 | 10 min |
| Grupo, teste e ligar o aviso (passo 9) | Sócios | 10 min |
| Acompanhar 1 a 2 semanas e conferir a primeira fatura | Sócios | — |

**Depois do MVP validado:** lembretes para clientes, respostas prontas (pagamento,
instalação) e aviso de comprovante. A VM já está pronta para isso.
