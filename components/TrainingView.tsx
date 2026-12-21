"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, CreditCard, Sparkles, Target } from "lucide-react";
import { api, useApi } from "./api";
import { ErrorBox, Loading, Notice, PageHeading } from "./ui";
import { useSite } from "./AppShell";
import { formatTime } from "./frontend-utils";

type Status = {
  sellEnabled: boolean;
  generationEnabled: boolean;
  priceCents: number | null;
  user: { available: number; unlimited?: boolean; orders: { id: string; status: string; amountCents: number; createdAt: string; paidAt: string | null }[] } | null;
};
type Diagnosis = {
  level: string;
  levelLabel: string;
  ao5Cs: number | null;
  gaps: string[];
  strengths: string[];
  nextStep: string;
};
type Plan = {
  title: string;
  summary: string;
  priorities: string[];
  weeks: { week: number; focus: string; sessions: { name: string; minutes: number; tasks: string[] }[] }[];
  caseFocus: { set: string; cases: string[]; why: string }[];
  checkpoints: string[];
};
type Form = {
  months: string;
  method: string;
  ao5: string;
  ollKnown: string;
  pllKnown: string;
  f2l: string;
  goal: string;
  hoursPerWeek: string;
};

const initial: Form = {
  months: "6",
  method: "CFOP_COMPLETO",
  ao5: "",
  ollKnown: "0",
  pllKnown: "0",
  f2l: "PARCIAL",
  goal: "SUB30",
  hoursPerWeek: "4",
};

function toInput(form: Form) {
  const ao5 = form.ao5.trim() === "" ? null : Number(form.ao5.replace(",", "."));
  return {
    months: Number(form.months),
    method: form.method,
    ao5Seconds: ao5,
    ollKnown: Number(form.ollKnown),
    pllKnown: Number(form.pllKnown),
    f2l: form.f2l,
    goal: form.goal,
    hoursPerWeek: Number(form.hoursPerWeek),
  };
}

function validate(form: Form): string {
  const ao5 = form.ao5.trim();
  if (ao5 !== "" && !(Number(ao5.replace(",", ".")) > 0 && Number(ao5.replace(",", ".")) <= 3600))
    return "Informe a média de 5 em segundos, por exemplo 32,5. Deixe em branco se ainda não mediu.";
  const oll = Number(form.ollKnown), pll = Number(form.pllKnown);
  if (!Number.isInteger(oll) || oll < 0 || oll > 57) return "OLL conhecidos: informe um número de 0 a 57.";
  if (!Number.isInteger(pll) || pll < 0 || pll > 21) return "PLL conhecidos: informe um número de 0 a 21.";
  const hours = Number(form.hoursPerWeek);
  if (!Number.isInteger(hours) || hours < 1 || hours > 40) return "Horas por semana: informe de 1 a 40.";
  const months = Number(form.months);
  if (!Number.isInteger(months) || months < 0 || months > 600) return "Tempo de prática: informe de 0 a 600 meses.";
  return "";
}


function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {hint && <span className="field-hint">{hint}</span>}
      {children}
    </label>
  );
}

export default function TrainingView() {
  const search = useSearchParams();
  const { user, sessionLoading } = useSite();
  const status = useApi<Status>("/training/status");
  const [form, setForm] = useState<Form>(initial);
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planMeta, setPlanMeta] = useState<{ createdAt: string } | null>(null);
  const [paidNotice, setPaidNotice] = useState("");
  const orderParam = search.get("pedido");

  useEffect(() => {
    if (orderParam && orderParam !== "falha") {
      setPaidNotice(
        "Pagamento recebido pelo Mercado Pago. A liberação do plano chega em instantes após a confirmação; atualize a página se ainda não aparecer.",
      );
      status.reload();
    } else if (orderParam === "falha") {
      setPaidNotice("O pagamento não foi concluído. Você pode tentar novamente.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderParam]);

  function update<K extends keyof Form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function diagnose(event: FormEvent) {
    event.preventDefault();
    const problem = validate(form);
    if (problem) return setError(problem);
    setError("");
    setBusy(true);
    try {
      setDiagnosis(await api<Diagnosis>("/training/diagnosis", "POST", toInput(form)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível calcular o diagnóstico.");
    } finally {
      setBusy(false);
    }
  }

  async function buy() {
    setError("");
    setBusy(true);
    try {
      const order = await api<{ initPoint: string }>("/training/orders", "POST");
      window.location.href = order.initPoint;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível iniciar o pagamento.");
      setBusy(false);
    }
  }

  async function generate() {
    setError("");
    setBusy(true);
    setPlan(null);
    try {
      const result = await api<{ createdAt: string; plan: Plan }>("/training/plans", "POST", toInput(form));
      setPlan(result.plan);
      setPlanMeta({ createdAt: result.createdAt });
      status.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível gerar o plano.");
    } finally {
      setBusy(false);
    }
  }

  const available = status.data?.user?.available ?? 0;
  const price = status.data?.priceCents
    ? (status.data.priceCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : null;

  return (
    <div className="container page-section">
      <PageHeading
        eyebrow="Plano de treino 3×3"
        title="Seu plano de treino"
        description="Responda algumas perguntas sobre sua prática. O diagnóstico do seu nível é gratuito. O plano personalizado, com semanas, sessões e casos a estudar, é vendido por unidade."
      />
      {paidNotice && <Notice>{paidNotice}</Notice>}
      {error && <ErrorBox message={error} />}

      <form className="panel training-form" onSubmit={diagnose} aria-describedby="form-ajuda">
        <p id="form-ajuda" className="caption">
          São 8 perguntas, cerca de 2 minutos. Se não souber uma resposta, escolha a opção mais próxima; o diagnóstico considera o que você informar.
        </p>

        <fieldset className="training-step">
          <legend><span className="step-number">1</span> Como você resolve hoje?</legend>
          <Field label="Método" hint="O método é a sequência de etapas que você usa para resolver o cubo.">
            <select value={form.method} onChange={(e) => update("method", e.target.value)}>
              <option value="INICIANTE">Ainda não tenho um método fixo</option>
              <option value="CAMADAS">Método por camadas (iniciante)</option>
              <option value="CFOP_PARCIAL">CFOP, mas ainda não domino todas as etapas</option>
              <option value="CFOP_COMPLETO">CFOP completo (cruz, F2L, OLL e PLL)</option>
            </select>
          </Field>
          <Field label="Há quantos meses você pratica?" hint="Um número aproximado, de 0 a 600.">
            <input inputMode="numeric" value={form.months} onChange={(e) => update("months", e.target.value)} />
          </Field>
        </fieldset>

        <fieldset className="training-step">
          <legend><span className="step-number">2</span> Seu desempenho</legend>
          <Field label="Média de 5 resoluções (em segundos)" hint="Some 5 tempos seguidos, descarte o melhor e o pior, e tire a média dos três restantes. Ex.: 32,5. Deixe em branco se ainda não mediu.">
            <input inputMode="decimal" placeholder="ex.: 32,5" value={form.ao5} onChange={(e) => update("ao5", e.target.value)} />
          </Field>
          <Field label="Você encaixa os pares do F2L de forma intuitiva?" hint="F2L é o segundo passo do CFOP: montar os dois primeiros níveis, um canto e uma aresta por vez.">
            <select value={form.f2l} onChange={(e) => update("f2l", e.target.value)}>
              <option value="SIM">Sim, na maioria dos casos</option>
              <option value="PARCIAL">Em parte dos casos</option>
              <option value="NAO">Ainda não</option>
            </select>
          </Field>
        </fieldset>

        <fieldset className="training-step">
          <legend><span className="step-number">3</span> Casos que você sabe de cor</legend>
          <Field label="Quantos casos de OLL você sabe?" hint="OLL é a etapa que orienta as peças da última camada. Há 57 casos no total.">
            <input inputMode="numeric" value={form.ollKnown} onChange={(e) => update("ollKnown", e.target.value)} />
          </Field>
          <Field label="Quantos casos de PLL você sabe?" hint="PLL é a etapa que troca as posições das peças da última camada. Há 21 casos no total.">
            <input inputMode="numeric" value={form.pllKnown} onChange={(e) => update("pllKnown", e.target.value)} />
          </Field>
        </fieldset>

        <fieldset className="training-step">
          <legend><span className="step-number">4</span> Seu objetivo e sua rotina</legend>
          <Field label="Qual é o seu objetivo?">
            <select value={form.goal} onChange={(e) => update("goal", e.target.value)}>
              <option value="DIVERSAO">Praticar por diversão</option>
              <option value="SUB30">Chegar a média de 5 abaixo de 30 s</option>
              <option value="SUB20">Chegar a média de 5 abaixo de 20 s</option>
              <option value="COMPETIR">Competir em campeonatos</option>
            </select>
          </Field>
          <Field label="Quantas horas por semana você pode treinar?" hint="Considere o tempo efetivo de treino, de 1 a 40 horas.">
            <input inputMode="numeric" value={form.hoursPerWeek} onChange={(e) => update("hoursPerWeek", e.target.value)} />
          </Field>
        </fieldset>

        <div className="button-row">
          <button className="button primary" disabled={busy}>
            {busy ? "Calculando…" : "Ver meu nível"} <ArrowRight size={16} />
          </button>
        </div>
      </form>

      {diagnosis && (
        <section className="panel" aria-live="polite" style={{ marginBottom: "1.5rem" }}>
          <p className="eyebrow"><span />Diagnóstico</p>
          <h2>Nível {diagnosis.levelLabel.toLowerCase()}</h2>
          {diagnosis.ao5Cs !== null && <p className="muted">Média informada: {formatTime(diagnosis.ao5Cs)}</p>}
          <div className="info-grid">
            <div>
              <h3>Pontos fortes</h3>
              <ul>{diagnosis.strengths.map((s) => <li key={s}>{s}</li>)}</ul>
            </div>
            <div>
              <h3>Lacunas</h3>
              <ul>{diagnosis.gaps.map((s) => <li key={s}>{s}</li>)}</ul>
            </div>
          </div>
          <p><strong>Próximo passo:</strong> {diagnosis.nextStep}</p>
        </section>
      )}

      {diagnosis && (
        <section className="panel" aria-labelledby="plano-titulo">
          <h2 id="plano-titulo" className="subsection-title"><Sparkles size={18} /> Plano personalizado</h2>
          {sessionLoading || status.loading ? (
            <Loading label="Verificando sua conta…" />
          ) : status.error ? (
            <ErrorBox message={status.error} retry={status.reload} />
          ) : !status.data?.sellEnabled ? (
            <Notice kind="info">A venda de planos ainda não está ativa. O diagnóstico acima continua disponível.</Notice>
          ) : !user ? (
            <div>
              <p>Entre na sua conta para comprar e gerar o plano.</p>
              <Link className="button primary" href="/conta?next=/treino">Entrar ou criar conta <ArrowRight size={16} /></Link>
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.75rem" }}>
              <p>
                {status.data.user?.unlimited ? (
                  <>Conta de administrador: <strong>planos ilimitados</strong>, sem consumir crédito.</>
                ) : (
                  <>Planos disponíveis: <strong>{available}</strong>{price && <> · cada plano custa {price}</>}</>
                )}
              </p>
              <div className="button-row">
                <button className="button secondary" onClick={buy} disabled={busy}>
                  <CreditCard size={16} /> Comprar um plano
                </button>
                <button className="button primary" onClick={generate} disabled={busy || (!status.data.user?.unlimited && available < 1) || !status.data.generationEnabled}>
                  <Sparkles size={16} /> {busy ? "Gerando…" : "Gerar meu plano"}
                </button>
              </div>
              {!status.data.generationEnabled && (
                <p className="caption">A geração ainda não está disponível neste ambiente.</p>
              )}
            </div>
          )}
        </section>
      )}

      {plan && (
        <section className="panel" style={{ marginTop: "1.5rem" }} aria-live="polite">
          <p className="eyebrow"><span />{planMeta ? new Date(planMeta.createdAt).toLocaleDateString("pt-BR") : ""}</p>
          <h2>{plan.title}</h2>
          <p className="prose">{plan.summary}</p>
          <h3>Prioridades</h3>
          <ul>{plan.priorities.map((p) => <li key={p}>{p}</li>)}</ul>
          {plan.weeks.map((w) => (
            <div key={w.week} className="panel" style={{ marginTop: "1rem" }}>
              <h3>Semana {w.week}: {w.focus}</h3>
              {w.sessions.map((s) => (
                <div key={s.name}>
                  <strong>{s.name}</strong> <span className="muted">({s.minutes} min)</span>
                  <ul>{s.tasks.map((t) => <li key={t}>{t}</li>)}</ul>
                </div>
              ))}
            </div>
          ))}
          {plan.caseFocus.length > 0 && (
            <>
              <h3>Casos para estudar</h3>
              <ul>{plan.caseFocus.map((c) => <li key={c.set + c.why}><strong>{c.set}:</strong> {c.cases.join(", ")} — {c.why}</li>)}</ul>
            </>
          )}
          <h3>Checkpoints</h3>
          <ul>{plan.checkpoints.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
