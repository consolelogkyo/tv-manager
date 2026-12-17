import { CHURN_GRACE_DAYS, PARTNERS_COUNT, RESELLER_COMMISSION } from "@/lib/business";
import { EXPIRING_WINDOW_DAYS } from "@/lib/date";

/** Explicações dos ícones (i). Fonte única: o mesmo termo é explicado igual em todas as telas. */
export type GlossaryEntry = {
  title: string;
  body: readonly string[];
  formula?: string;
};

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const GLOSSARY = {
  /* ---------------------------------------------------------- Clientes --- */
  activeCustomers: {
    title: "Clientes ativos",
    body: ["Clientes não cancelados com vencimento hoje ou no futuro.", "Família e cortesias entram na contagem, mas não na receita."],
  },
  expiring: {
    title: `Vencendo em ${EXPIRING_WINDOW_DAYS} dias`,
    body: [`Vencimento (o que o cliente pagou) entre hoje e os próximos ${EXPIRING_WINDOW_DAYS} dias. Hora de mandar o lembrete.`],
  },
  expired: {
    title: "Vencidos",
    body: [`Vencimento já passou e ninguém renovou. Depois de ${CHURN_GRACE_DAYS} dias sem renovar, o cliente conta como perdido.`],
  },
  mrr: {
    title: "Receita mensal recorrente",
    body: [
      "Quanto a carteira ativa rende por mês, já sem a comissão do revendedor.",
      "Planos longos entram pela média mensal: um trimestral de R$ 150 conta R$ 50/mês.",
    ],
    formula: "Σ (valor do plano ÷ meses do plano − comissão mensal)",
  },
  resellerCommission: {
    title: "Sua comissão",
    body: [`Você recebe ${brl(RESELLER_COMMISSION)} por mês de serviço de cada cliente seu.`],
  },
  panelExpiry: {
    title: "Validade no painel",
    body: [
      "Até quando o acesso do cliente está ativo dentro do painel de IPTV.",
      "Pode ser menor que o vencimento: ex.: cliente pagou trimestral, mas vocês cadastraram mensal no painel. Nesse caso o sistema avisa quando precisa renovar no painel (gastando 1 crédito, sem cobrar o cliente).",
    ],
  },
  internalUse: {
    title: "Família / uso próprio",
    body: ["Não gera receita, mas consome crédito no painel. O custo aparece separado no resultado."],
  },
  chargeType: {
    title: "Tipo de cobrança",
    body: [
      "Pago: entrou dinheiro. Família: acesso de casa, sem cobrança. Cortesia: mês grátis para segurar o cliente.",
      "Família e cortesia valem R$ 0,00 de receita, mas o crédito gasto entra como custo.",
    ],
  },

  /* ---------------------------------------------------------- Créditos --- */
  credits: {
    title: "Créditos",
    body: [
      "Toda ativação ou renovação no painel gasta créditos. É a base do custo da operação.",
      "Pré-pago: o crédito sai de um lote já comprado (o mais antigo primeiro). Pós-pago: o crédito entra na fatura do ciclo e é pago depois.",
    ],
  },
  prepaid: {
    title: "Painel pré-pago",
    body: [
      "Vocês compram lotes de créditos antes. Cada ativação/renovação baixa o estoque do lote mais antigo com saldo (FIFO).",
      "A compra do lote é saída de caixa no dia da compra; o custo no resultado aparece conforme os créditos são usados.",
    ],
  },
  postpaid: {
    title: "Painel pós-pago",
    body: [
      "Os créditos usados no ciclo (entre um dia de corte e o próximo) viram uma fatura, paga por Pix no dia combinado.",
      "O preço por crédito pode mudar a cada ciclo: ajuste na fatura antes de pagar. Ao registrar o pagamento, o valor sai do caixa.",
    ],
  },
  screensPerCredit: {
    title: "Telas por crédito",
    body: ["Quantas telas do mesmo cliente cabem em 1 crédito por mês nesse painel. Ex.: 3 telas no Next, 2 no pré-pago."],
  },
  stock: {
    title: "Estoque",
    body: [
      "Créditos comprados e ainda não usados nos painéis pré-pagos.",
      "Estoque negativo significa que foram usados mais créditos do que os lotes cadastrados: cadastre o lote que falta ou ajuste o estoque.",
    ],
  },

  /* -------------------------------------------------------- Financeiro --- */
  cash: {
    title: "Caixa",
    body: [
      "O dinheiro de verdade: o que entrou e saiu da conta principal, na data em que aconteceu.",
      "Deve bater com o extrato do banco. Se não bater, lance um ajuste.",
    ],
  },
  result: {
    title: "Resultado do mês (competência)",
    body: [
      "Quanto o mês realmente deu de lucro, distribuindo planos longos pelos meses a que pertencem.",
      "Receita de um trimestral é dividida em 3 meses; créditos gastos de uma vez para 3 meses também.",
    ],
    formula: "Receita − comissões − créditos − despesas",
  },
  deferred: {
    title: "Receita antecipada",
    body: ["Dinheiro que já entrou, mas pertence a meses futuros (planos longos). Está no caixa, mas ainda não é lucro."],
  },
  available: {
    title: "Livre para dividir",
    body: [
      "Quanto do saldo da conta pode ser retirado hoje sem faltar dinheiro para os compromissos.",
      `Dividido por ${PARTNERS_COUNT} sócios.`,
    ],
    formula: "Saldo da conta − faturas a pagar − aportes a devolver − reserva",
  },
  reserve: {
    title: "Reserva para créditos futuros",
    body: [
      "Clientes que já pagaram por mais tempo do que está ativo no painel pós-pago vão gerar faturas nos próximos meses sem novo pagamento.",
      "Esse valor fica guardado para não ser dividido antes da hora.",
    ],
  },
  partnerOwed: {
    title: "Aportes a devolver",
    body: [
      "Dinheiro que saiu do bolso de um sócio para o negócio (ex.: compra de créditos no início).",
      "Já conta como custo, e o caixa deve esse valor ao sócio até a devolução ser registrada.",
    ],
  },
  invoicesDue: {
    title: "Faturas a pagar",
    body: ["Faturas dos painéis pós-pago ainda não pagas, incluindo o ciclo atual, que ainda está acumulando."],
  },
  cancelChurn: {
    title: "Cancelar (churn)",
    body: ["O cliente sai da carteira ativa, mas o cadastro e todo o histórico financeiro continuam. Para reativar, use Renovar."],
  },
  appPriority: {
    title: "Prioridade do app",
    body: [
      "1ª opção: o app recomendado para essa TV. Reserva: use se o primeiro não funcionar. Fim da fila: última alternativa.",
      "Favoritos aparecem primeiro como sugestão no cadastro de clientes.",
    ],
  },
} as const satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;
