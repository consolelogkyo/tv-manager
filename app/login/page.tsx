import type { Metadata } from "next";
import { BellRing, Coins, PieChart } from "lucide-react";
import { LoginForm } from "@/components/auth/login-form";
import { LoginShowcase } from "@/components/auth/login-showcase";
import { Logo } from "@/components/brand/logo";

export const metadata: Metadata = {
  title: "Entrar",
  description: "Acesso restrito ao painel de gestão de assinaturas de TV.",
};

const FEATURES = [
  { icon: BellRing, text: "Quem vence hoje, sem precisar procurar" },
  { icon: Coins, text: "Créditos de cada painel, do estoque à fatura" },
  { icon: PieChart, text: "Caixa, lucro do mês e quanto cada sócio pode tirar" },
];

export default function LoginPage() {
  return (
    <main className="relative grid min-h-dvh bg-[#080b12] lg:grid-cols-[1.15fr_1fr]">
      {/* Vitrine (computador) */}
      <section className="relative hidden overflow-hidden border-r border-white/[0.06] lg:block">
        <LoginShowcase />
        <div className="relative flex h-full flex-col justify-between p-10 xl:p-14">
          <Logo tagline />
          <div className="max-w-md animate-enter">
            <h2 className="text-[32px] leading-[1.15] font-semibold tracking-tight text-white">
              Clientes, créditos e caixa.
              <span className="block text-white/55">Tudo em ordem, num lugar só.</span>
            </h2>
            <ul className="mt-7 space-y-3">
              {FEATURES.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-3 text-sm text-white/70">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04]">
                    <Icon className="size-4 text-[#8db4ff]" strokeWidth={1.75} />
                  </span>
                  {text}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Formulário */}
      <section className="relative flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="absolute top-[-10%] right-[-20%] size-[520px] rounded-full bg-[#2f5fd0]/20 blur-[120px]" />
          <div className="absolute bottom-[-15%] left-[-10%] size-[380px] rounded-full bg-[#ffc44f]/[0.06] blur-[110px]" />
        </div>

        <div className="relative w-full max-w-[380px] animate-enter">
          <Logo tagline className="mb-10 lg:hidden" />
          <p className="text-xs font-medium tracking-[0.14em] text-[#8db4ff] uppercase">Área dos sócios</p>
          <h1 className="mt-2 text-[28px] leading-tight font-semibold tracking-tight">Bem-vindo de volta</h1>
          <p className="mt-2 text-sm text-muted-foreground">Entre para ver o que vence hoje e como está o caixa.</p>

          <div className="mt-8 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-6 shadow-2xl shadow-black/40 backdrop-blur-xl sm:p-7">
            <LoginForm />
          </div>
        </div>
      </section>
    </main>
  );
}
