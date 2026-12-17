# TV Manager — Diagnóstico e proposta de refatoração

> Documento de trabalho (dez/2026). Nomes de painéis aparecem de forma genérica:
> **Pré-pago A**, **Pré-pago B** e **Pós-pago (Next)**. Nomes de clientes não aparecem.

---

## 1. Como a operação funciona de verdade (lido da planilha)

A planilha que vocês estão usando já tem um modelo contábil que **funciona**. O sistema
precisa reproduzir esse modelo, não inventar outro. Abaixo, a "engenharia reversa" dela:

| Mês | O que acontece na planilha | Conta |
|---|---|---|
| Out | 14 clientes, quase todos no Pré-pago A. Receita R$ 330. Créditos comprados **do bolso** (R$ 60 + R$ 55 = R$ 115), fora da conta. Custo de conta R$ 5. | Saldo = 330 − 5 = **R$ 325** |
| Nov | Receita R$ 650. Compras de crédito pré-pago **saindo da conta**: 6 + 15 + 60 = R$ 81. | 325 + 650 − 81 = **R$ 894** ✅ (bate com "saldo em conta") |
| Nov | "Gasto futuro": 15 clientes no Next × R$ 8 = **R$ 120** a pagar em 14/dez. | Contas a pagar |
| Dez | Receitas até o "corte do Next" (R$ 155) + rendimento R$ 4,09 − fatura Next paga em 12/dez (R$ 140). | 894 + 155 + 4,09 − 140 = **R$ 913,09** ✅ |
| Dez | Depois do corte: mais R$ 100 de receita. Fechamento R$ 255. "NEXT R$ 32" = 4 clientes × R$ 8 já acumulados para a **próxima** fatura. | Próximo ciclo |

**Detalhe importante:** a fatura do Next de 12/dez deu **R$ 140**, e não os R$ 160 que
20 clientes × R$ 8 dariam. R$ 140 = **20 clientes × R$ 7** (e a planilha tem uma coluna
com "7" ao lado de cada "R$ 8,00"). Ou o preço é R$ 7, ou ele varia (volume, promoção).
→ Pergunta 1.

O que a planilha mostra que o sistema precisa ter e **não tem hoje**:

1. **Saldo real da conta** (fluxo de caixa acumulado mês a mês).
2. **Dinheiro do bolso dos sócios** (aportes) separado do dinheiro da conta.
3. **Contas a pagar do pós-pago** com corte, vencimento e valor estimado × valor pago.
4. **Compras de crédito pré-pago** como saída de caixa no dia da compra.
5. **Rendimento da conta** e despesas avulsas.
6. Clientes do revendedor (R$ 35, ele fica com a comissão).

---

## 2. Diagnóstico do código atual

### 2.1 Problemas estruturais (a causa raiz)

**(A) O banco real não está versionado.**
`supabase/schema.sql` só tem `admins`, `customers` e `tv_apps`. As tabelas `panels`,
`panel_credit_batches`, `billing_events`, `expenses`, as colunas novas de `customers`
(`owner_id`, `is_reseller`, `panel_id`, `payment_date`, `canceled_at`, `is_internal`),
a coluna `admins.role`, **os triggers de baixa de estoque/FIFO/estorno** e as policies
do revendedor foram criados à mão no painel do Supabase. Resultado: ninguém sabe ao
certo o que os triggers fazem, e não dá para recriar o banco nem testar com segurança.
Esse é provavelmente o motivo de "a renovação não consome crédito": o código **manda**
o crédito, mas a baixa depende de um trigger que pode não existir ou estar errado
(ver 2.2).

**(B) Um único registro (`billing_events`) faz quatro papéis.**
Ele é venda (receita), consumo de crédito (custo), baixa de estoque (via trigger) e
comissão, tudo junto. Consequências:
- Editar/excluir um lançamento mexe no estoque de forma implícita.
- Lançamento manual e "importação retroativa" gravam custo **sem** `credit_batch_id` →
  o DRE mostra custo, mas o estoque não baixa → DRE e estoque divergem.
- Não tem onde encaixar o pós-pago, onde o custo **não sai de um estoque**: ele vira
  uma fatura que se paga depois.
- `creditsOfEvent()` em `lib/finance.ts` chega a **ler o texto das observações com regex**
  para descobrir quantos créditos foram usados. Isso indica que o modelo de dados não
  guarda a informação certa.

**(C) Não existe conceito de dinheiro (caixa).**
O sistema só tem "faturamento do mês" (competência simplificada). Não há saldo em conta,
aportes, compras de lote como saída de caixa, pagamento de fatura, rendimento nem retirada
dos sócios. É exatamente o que vocês fazem na planilha.

**(D) Painel tem um único preço fixo (`panels.credit_cost`) e nenhum modelo de cobrança.**
Não diferencia pré × pós-pago, não tem dia de corte/vencimento, não tem histórico de preço.

**(E) Operações sem transação.**
`renewCustomer()` faz 1) UPDATE do cliente e 2) INSERT do lançamento em chamadas separadas.
Se a 2ª falhar, o cliente fica renovado **sem** registro financeiro (só aparece um toast de
aviso). O mesmo acontece no cadastro e na troca de painel (despesa de migração).

### 2.2 Por que a renovação "não consome crédito"

Caminho no código (`components/customers/renew-button.tsx` → `app/actions/customers.ts`):

1. O modal escolhe a origem do crédito com `getDefaultCreditSourceForPanel()`:
   - se o painel tem **lote ativo com saldo**, usa o lote FIFO (`mode: "batch"`);
   - se **não tem lote cadastrado** (ou acabou o saldo), cai para `panel_default` →
     **não baixa estoque nenhum**, só registra o custo padrão.
2. O servidor grava `billing_events` com `credit_batch_id`; a baixa em
   `quantity_remaining` depende **100% do trigger** no banco (não versionado).
3. Para o revendedor, o código manda `credit_cost: null` e confia que o trigger aplica FIFO.
4. Se o INSERT falhar, a renovação acontece do mesmo jeito.

Ou seja: sem lote cadastrado, ou com trigger ausente/errado, a renovação não consome
nada. Para confirmar, preciso do dump do banco (seção 6).

### 2.3 Problemas de cálculo e de tela

| Onde | Problema |
|---|---|
| KPI "Receita / saldo líquido" (`dashboard.tsx`) | Soma o `plan_value` dos clientes ativos. Um trimestral de R$ 150 conta como R$ 150 **por mês**. Não é receita nem caixa: é uma projeção distorcida. |
| KPI "Custo de créditos" | Clientes ativos × custo do lote FIFO. É só uma projeção e ignora o pós-pago e os planos longos. |
| DRE (`summarizeMonth`) | Um trimestral cai inteiro no mês do pagamento (receita **e** os 3 créditos). No pós-pago, o custo real vem mês a mês na fatura. |
| Renovação | `credits_used = months` por padrão. Para o pós-pago, depende de como o Next cobra (pergunta 2). |
| Uso interno legado | `plan_value < 0` ainda é tratado em vários lugares (`isLegacyInternalCost`), mas o `schema.sql` tem `check (plan_value >= 0)`. Não sabemos qual dos dois vale no banco. |
| Comissão do revendedor | Na renovação vale 10 × meses; no dashboard vale 10 × clientes ativos. São duas regras diferentes para a mesma coisa. |

### 2.4 O que está bom e vale manter

- Stack (Next.js + Supabase + Vercel) e o deploy automático.
- Segurança: RLS, allow-list de admins, CSP, validação dupla com zod, isolamento do revendedor.
- Tabela `customers` com os dados e vencimentos já cadastrados.
- UI de clientes: busca, WhatsApp em 1 clique, cópia do MAC, modal de renovação com períodos e telas.
- Catálogo de Apps & TVs.
- O código é limpo e tipado. O problema é o **modelo de dados financeiro**, não a qualidade do código.

---

## 3. Proposta de arquitetura (rascunho, depende das respostas)

### Ideia central: separar 3 coisas que hoje estão misturadas

```
VENDA (receita)            CRÉDITO (custo operacional)          DINHEIRO (caixa)
───────────────            ───────────────────────────          ────────────────
cliente pagou X            painel consumiu N créditos           entrou/saiu da conta
por um período             (pré: sai do lote · pós: vai p/      ou do bolso de um sócio
                            a fatura do ciclo)
```

Cada renovação gera, **numa única transação no banco**:
1. uma **venda** (`subscriptions`: cliente, meses, telas, valor, data do pagamento, quem recebeu);
2. o **consumo de crédito** (`credit_movements`), que depende do painel:
   - **pré-pago** → baixa FIFO dos lotes, com custo exato do lote;
   - **pós-pago** → vincula à **fatura aberta** do ciclo (`panel_invoices`), com o preço vigente;
3. a **entrada de caixa** (`cash_transactions`), se o dinheiro já entrou.

### Tabelas (novas ou ajustadas)

| Tabela | Para quê |
|---|---|
| `panels` (+ colunas) | `billing_model` ('prepaid' \| 'postpaid'), `cutoff_day`, `due_day`, `credits_per_month`, telas por crédito |
| `panel_prices` (nova) | Histórico de preço por painel (vigência, faixa de volume, promoção). Responde "o preço muda de mês a mês". |
| `credit_batches` (já existe) | Lotes pré-pagos. A compra gera saída de caixa (ou aporte, se foi do bolso). |
| `credit_movements` (nova) | **Coração do sistema.** Toda entrada/saída de crédito: compra, ativação, renovação, migração, ajuste, estorno. Saldo de estoque = soma dos movimentos (sem trigger "mágico"). |
| `subscriptions` (nova, substitui `billing_events`) | Cada venda/renovação com início e fim do período. A receita por **competência** é derivada (R$ 150 trimestral = R$ 50/mês). |
| `panel_invoices` (nova) | Contas a pagar do pós-pago: ciclo, corte, vencimento, valor **estimado** (soma dos consumos) × valor **pago**. |
| `cash_transactions` (nova) | Livro-caixa: recebimento de cliente, compra de lote, pagamento de fatura, despesa, rendimento, aporte, retirada. Cada um com a "conta" (conta conjunta, bolso do sócio 1, bolso do sócio 2). |
| `expenses` (já existe) | Continua, mas passa a gerar o caixa correspondente. |

### Regras no banco, não no navegador

- Funções Postgres (`renew_customer`, `create_customer`, `buy_credit_batch`, `close_invoice`,
  `pay_invoice`) chamadas via RPC: **tudo ou nada**. Sem toast de "o lançamento não foi registrado".
- Tudo em `supabase/migrations/*.sql` versionado no git. O banco passa a ser reproduzível.
- `pg_cron` (já incluso no Supabase) para tarefas diárias: abrir/fechar fatura no dia de corte,
  marcar vencidos e, depois, disparar os lembretes de WhatsApp.

### Telas (proposta)

1. **Hoje** (nova home): vence hoje / em 3 dias / vencidos, fatura do pós-pago que vence em breve,
   estoque baixo no pré-pago. É a tela que vocês abrem 1× por dia.
2. **Clientes**: a de hoje, com a renovação simplificada (o painel decide sozinho como cobra o crédito).
3. **Financeiro** com 4 abas:
   - **Caixa**: saldo da conta, entradas e saídas (a planilha, só que automática);
   - **Resultado (competência)**: DRE do mês com planos longos diluídos;
   - **Contas a pagar**: fatura aberta do pós-pago (estimada em tempo real) + recompra de lotes;
   - **Fechamento & sócios**: lucro do mês, quanto cada um pode retirar, aportes a devolver.
4. **Painéis & créditos**: estoque por lote, histórico de preços, extrato de movimentos.

### Migração dos dados (sem perder nada)

1. Dump do banco atual → vira a migration `0000_baseline.sql` (estado real versionado).
2. Criar as tabelas novas **ao lado** das antigas.
3. Script de backfill: `billing_events` → `subscriptions` + `credit_movements`; saldo inicial do
   caixa = saldo real da conta numa data de corte (ex.: R$ 913,09 em 12/dez).
4. Trocar as telas para as novas tabelas. As antigas ficam só para leitura até validar.
5. Conferir 1 mês inteiro com a planilha em paralelo antes de aposentá-la.

---

## 4. Fases

| Fase | Entrega |
|---|---|
| **0. Fundação** | Dump do banco real, migrations versionadas, ambiente local/staging do Supabase |
| **1. Créditos e painéis** | `billing_model`, preços com vigência, `credit_movements`, renovação atômica consumindo crédito corretamente |
| **2. Pós-pago** | Faturas com corte/vencimento, valor estimado em tempo real, registro do pagamento |
| **3. Caixa e fechamento** | Livro-caixa, aportes, saldo conciliado com o banco, divisão entre sócios |
| **4. Competência** | DRE com planos longos diluídos e alerta mensal para planos longos que precisam de crédito todo mês |
| **5. WhatsApp** | Evolution API numa VM gratuita, lembretes automáticos aos clientes, resumo diário para vocês, repasse de mensagens recebidas para um grupo com resposta assistida |

Observação sobre a fase 5: a Evolution API usa o WhatsApp não-oficial (Baileys), então existe risco
de banimento do número se o volume ou o padrão de envio parecer spam. Dá para mitigar com um chip
dedicado, mensagens só para quem já é cliente, intervalos aleatórios e volume baixo. A VM gratuita
do GCP (e2-micro, 1 GB de RAM) é apertada para Evolution + Postgres + Redis; dá para rodar sem Redis
ou com swap, mas isso precisa ser validado na hora.

---

## 5. Perguntas em aberto

Ver a mensagem no chat (as respostas vão ser registradas aqui depois).

---

## 6. Dump do banco real (rodar no SQL Editor do Supabase)

Só leitura, não altera nada. Rodar cada bloco e exportar o resultado (botão "Export → CSV"):

```sql
-- 1) Colunas de todas as tabelas
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
order by table_name, ordinal_position;

-- 2) Triggers
select event_object_table as tabela, trigger_name, action_timing, event_manipulation, action_statement
from information_schema.triggers
where trigger_schema = 'public'
order by 1, 2;

-- 3) Código das funções (inclui as funções dos triggers)
select p.proname as funcao, pg_get_functiondef(p.oid) as definicao
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public';

-- 4) Policies de RLS
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
order by 1, 2;

-- 5) Constraints
select conrelid::regclass as tabela, conname, pg_get_constraintdef(oid) as definicao
from pg_constraint
where connamespace = 'public'::regnamespace
order by 1, 2;

-- 6) Volume de dados
select 'customers' t, count(*) from customers union all
select 'panels', count(*) from panels union all
select 'panel_credit_batches', count(*) from panel_credit_batches union all
select 'billing_events', count(*) from billing_events union all
select 'expenses', count(*) from expenses;
```
