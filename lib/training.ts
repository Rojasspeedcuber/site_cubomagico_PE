import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { pool, query, transaction, audit, camel } from './db.ts';
import { HttpError, type User } from './policy.ts';
import { body, parse } from './validation.ts';
import { diagnose, diagnosisInputSchema, type DiagnosisInput } from './training-diagnosis.ts';

const MP_API = 'https://api.mercadopago.com';
// OpenRouter usa o mesmo formato de chat/completions da OpenAI.
const LLM_API = 'https://openrouter.ai/api/v1/chat/completions';

// Configuração ausente desliga a venda; nada é cobrado nem gerado sem as credenciais.
export function trainingConfig() {
  const priceCents = Number(process.env.TRAINING_PRICE_BRL_CENTS || '');
  return {
    priceCents: Number.isSafeInteger(priceCents) && priceCents > 0 ? priceCents : null,
    mpAccessToken: process.env.MP_ACCESS_TOKEN || '',
    mpWebhookSecret: process.env.MP_WEBHOOK_SECRET || '',
    llmKey: process.env.OPENROUTER_API_KEY || '',
    llmModel: process.env.OPENROUTER_MODEL || '',
    appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),
  };
}
export function trainingStatus(config = trainingConfig()) {
  const c = config;
  return {
    sellEnabled: !!(c.priceCents && c.mpAccessToken && c.mpWebhookSecret && c.appUrl.startsWith('https://')),
    generationEnabled: !!(c.llmKey && c.llmModel),
    priceCents: c.priceCents,
  };
}

async function mpFetch(path: string, init: RequestInit = {}) {
  const token = trainingConfig().mpAccessToken;
  const response = await fetch(`${MP_API}${path}`, {
    ...init,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Mercado Pago respondeu ${response.status}`);
  return response.json() as Promise<any>;
}

export async function createOrder(actor: User) {
  const config = trainingConfig();
  if (!trainingStatus().sellEnabled) throw new HttpError(503, 'A venda de planos está indisponível no momento.');
  const amountCents = config.priceCents!;
  const orderId = (await query(
    "INSERT INTO training_orders(user_id,status,amount_cents) VALUES($1,'PENDING',$2) RETURNING id",
    [actor.id, amountCents],
  ))[0].id;
  let preference: any;
  try {
    preference = await mpFetch('/checkout/preferences', {
      method: 'POST',
      headers: { 'X-Idempotency-Key': orderId },
      body: JSON.stringify({
        items: [{ id: 'plano-treino-3x3', title: 'Plano de treino 3x3 com IA', quantity: 1, currency_id: 'BRL', unit_price: amountCents / 100 }],
        external_reference: orderId,
        notification_url: `${config.appUrl}/api/training/webhook`,
        back_urls: {
          success: `${config.appUrl}/treino?pedido=${orderId}`,
          pending: `${config.appUrl}/treino?pedido=${orderId}`,
          failure: `${config.appUrl}/treino?pedido=falha`,
        },
        auto_return: 'approved',
        statement_descriptor: 'CUBO PE',
      }),
    });
  } catch {
    await query("UPDATE training_orders SET status='REJECTED' WHERE id=$1", [orderId]);
    throw new HttpError(503, 'Não foi possível iniciar o pagamento. Tente novamente em instantes.');
  }
  await query('UPDATE training_orders SET mp_preference_id=$1 WHERE id=$2', [String(preference.id), orderId]);
  await audit(pool, actor.id, 'TRAINING_ORDER_CREATED', orderId, { amountCents });
  return { orderId, initPoint: preference.init_point as string };
}

export function verifyWebhookSignature(request: Request, dataId: string | null, secret: string) {
  const signature = request.headers.get('x-signature') || '';
  const requestId = request.headers.get('x-request-id') || '';
  const parts = Object.fromEntries(signature.split(',').map(p => p.trim().split('=') as [string, string]));
  const ts = parts.ts; const v1 = parts.v1;
  if (!ts || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) return false;
  // Conforme a documentação do Mercado Pago: campos ausentes saem do manifesto.
  let manifest = '';
  if (dataId) manifest += `id:${dataId.toLowerCase()};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest();
  const received = Buffer.from(v1, 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// Único ponto que concede crédito: confirma o pagamento direto na API, não confia no corpo do webhook.
export async function handlePaymentWebhook(request: Request) {
  const config = trainingConfig();
  if (!config.mpWebhookSecret) throw new HttpError(503, 'Webhook não configurado.');
  const url = new URL(request.url);
  const payload: any = await body(request);
  const dataId = url.searchParams.get('data.id') || payload?.data?.id || null;
  if (!verifyWebhookSignature(request, dataId ? String(dataId) : null, config.mpWebhookSecret)) {
    throw new HttpError(401, 'Assinatura inválida.');
  }
  if (payload?.type !== 'payment' && url.searchParams.get('topic') !== 'payment') return { ignored: true };
  if (!dataId || !/^[0-9]{1,20}$/.test(String(dataId))) return { ignored: true };

  const payment = await mpFetch(`/v1/payments/${encodeURIComponent(String(dataId))}`);
  // Pagamentos não aprovados não concedem nada; o status volta sem exigir vínculo com um pedido.
  if (payment.status !== 'approved') return { status: payment.status };
  const orderId = payment.external_reference;
  if (!orderId || !/^[0-9a-f-]{36}$/i.test(orderId)) return { ignored: true };

  return transaction(async db => {
    const [order] = await query('SELECT * FROM training_orders WHERE id=$1 FOR UPDATE', [orderId], db);
    if (!order) return { ignored: true };
    if (order.status === 'PAID') return { alreadyPaid: true };
    const paidCents = Math.round(Number(payment.transaction_amount) * 100);
    if (payment.currency_id !== 'BRL' || paidCents !== Number(order.amount_cents)) {
      await audit(db, null, 'TRAINING_PAYMENT_MISMATCH', orderId, { paymentId: String(dataId) });
      return { mismatch: true };
    }
    await query("UPDATE training_orders SET status='PAID',mp_payment_id=$1,paid_at=clock_timestamp() WHERE id=$2", [String(dataId), orderId], db);
    await query("INSERT INTO training_credits(user_id,order_id) VALUES($1,$2)", [order.user_id, orderId], db);
    await audit(db, null, 'TRAINING_ORDER_PAID', orderId, { paymentId: String(dataId) });
    return { credited: true };
  });
}

export async function creditsFor(userId: string) {
  const [row] = await query("SELECT count(*)::integer AS available FROM training_credits WHERE user_id=$1 AND status='AVAILABLE'", [userId]);
  const orders = await query('SELECT id,status,amount_cents,created_at,paid_at FROM training_orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20', [userId]);
  return { available: row.available, orders: orders.map(camel) };
}

export async function myPlans(userId: string) {
  const rows = await query('SELECT id,input,diagnosis,plan,model,created_at FROM training_plans WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [userId]);
  return rows.map(camel);
}

const planSchema = z.object({
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(1200),
  priorities: z.array(z.string().min(1).max(300)).min(1).max(6),
  weeks: z.array(z.object({
    week: z.number().int().min(1).max(12),
    focus: z.string().min(1).max(200),
    sessions: z.array(z.object({
      name: z.string().min(1).max(120),
      minutes: z.number().int().min(5).max(180),
      tasks: z.array(z.string().min(1).max(300)).min(1).max(6),
    })).min(1).max(7),
  })).min(2).max(8),
  caseFocus: z.array(z.object({
    set: z.enum(['F2L', 'OLL', 'PLL']),
    cases: z.array(z.string().min(1).max(80)).max(12),
    why: z.string().min(1).max(300),
  })).max(3),
  checkpoints: z.array(z.string().min(1).max(300)).min(1).max(5),
});
export type TrainingPlan = z.infer<typeof planSchema>;

const planJsonSchema = {
  name: 'plano_treino',
  strict: true,
  schema: {
    type: 'object', additionalProperties: false,
    required: ['title', 'summary', 'priorities', 'weeks', 'caseFocus', 'checkpoints'],
    properties: {
      title: { type: 'string' }, summary: { type: 'string' },
      priorities: { type: 'array', items: { type: 'string' } },
      weeks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['week', 'focus', 'sessions'], properties: {
        week: { type: 'integer' }, focus: { type: 'string' },
        sessions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'minutes', 'tasks'], properties: {
          name: { type: 'string' }, minutes: { type: 'integer' }, tasks: { type: 'array', items: { type: 'string' } },
        } } },
      } } },
      caseFocus: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['set', 'cases', 'why'], properties: {
        set: { type: 'string', enum: ['F2L', 'OLL', 'PLL'] }, cases: { type: 'array', items: { type: 'string' } }, why: { type: 'string' },
      } } },
      checkpoints: { type: 'array', items: { type: 'string' } },
    },
  },
};

const SYSTEM_PROMPT = `Você é um treinador de cubo mágico 3x3 pelo método CFOP, falando com praticantes de Pernambuco e do Brasil.
Monte um plano de treino de 4 a 8 semanas adequado ao diagnóstico recebido. Regras:
- Escreva em português brasileiro natural, direto, sem jargão desnecessário e sem clichês de texto gerado por IA.
- Respeite o tempo semanal informado: a soma das sessões de cada semana não deve passar de horasPorSemana × 60 minutos.
- Cite casos de OLL e PLL apenas pelo nome ou número oficial (ex.: "OLL 21", "PLL Aa", "F2L caso 3"). Não escreva sequências de movimentos nem notação de algoritmos: o aluno consulta a fonte de sua preferência.
- Não prometa tempos, resultados ou classificações em competições oficiais. Não cite a WCA como endosso.
- Proponha metas mensuráveis nos checkpoints (ex.: média de 5 resoluções, percentual de casos reconhecidos sem pausa).
- Trabalhe apenas o cubo 3x3.`;

// Administradores geram planos sem limite e sem consumir crédito.
export const isUnlimited = (user: Pick<User, 'role'>) => user.role === 'ADMIN';

export async function generatePlan(actor: User, payload: unknown) {
  const input: DiagnosisInput = parse(diagnosisInputSchema, payload);
  const config = trainingConfig();
  if (!trainingStatus().generationEnabled) throw new HttpError(503, 'A geração de planos está indisponível no momento.');

  // Usuário comum: reserva um crédito antes da chamada à IA; a SKIP LOCKED impede dois planos com o mesmo crédito.
  const unlimited = isUnlimited(actor);
  const credit = unlimited ? null : (await query(
    "UPDATE training_credits SET status='RESERVED',updated_at=clock_timestamp() WHERE id=(SELECT id FROM training_credits WHERE user_id=$1 AND status='AVAILABLE' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *",
    [actor.id],
  ))[0];
  if (!unlimited && !credit) throw new HttpError(402, 'Você não tem plano disponível. Adquira um plano para gerar.');

  const diagnosis = diagnose(input);
  try {
    const response = await fetch(LLM_API, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.llmKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': config.appUrl,
        'X-Title': 'Cubo Mágico PE',
      },
      body: JSON.stringify({
        model: config.llmModel,
        // Falha explícita se o endpoint não suportar json_schema, em vez de ignorar o schema.
        provider: { require_parameters: true },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify({ perfil: input, diagnostico: diagnosis, horasPorSemana: input.hoursPerWeek }) },
        ],
        response_format: { type: 'json_schema', json_schema: planJsonSchema },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`OpenRouter respondeu ${response.status}`);
    const completion: any = await response.json();
    const raw = completion.choices?.[0]?.message?.content;
    const plan = parse(planSchema, JSON.parse(raw || 'null'));
    const saved = await transaction(async db => {
      if (credit) await query("UPDATE training_credits SET status='USED',updated_at=clock_timestamp() WHERE id=$1", [credit.id], db);
      const [row] = await query('INSERT INTO training_plans(user_id,credit_id,input,diagnosis,plan,model) VALUES($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6) RETURNING id,created_at', [actor.id, credit?.id ?? null, JSON.stringify(input), JSON.stringify(diagnosis), JSON.stringify(plan), config.llmModel], db);
      await audit(db, actor.id, 'TRAINING_PLAN_GENERATED', row.id);
      return row;
    });
    return { id: saved.id, createdAt: saved.created_at, diagnosis, plan };
  } catch (error) {
    if (credit) await query("UPDATE training_credits SET status='AVAILABLE',updated_at=clock_timestamp() WHERE id=$1 AND status='RESERVED'", [credit.id]);
    if (error instanceof HttpError) throw error;
    console.error('Falha na geração de plano:', error instanceof Error ? error.name : 'erro');
    throw new HttpError(503, 'Não foi possível gerar o plano agora. Seu crédito foi preservado; tente novamente.');
  }
}

export async function handleTraining(request: Request, user: User | null, path: string[]): Promise<Response | null> {
  if (path[0] !== 'training') return null;
  const method = request.method;
  const json = (data: unknown, status = 200) => Response.json({ data }, { status, headers: { 'Cache-Control': 'no-store' } });
  const requireUser = () => { if (!user) throw new HttpError(401, 'Entre na sua conta.'); return user; };
  const key = path.join('/');
  if (method === 'GET' && key === 'training/status') return json({ ...trainingStatus(), user: user ? { ...(await creditsFor(user.id)), unlimited: isUnlimited(user) } : null });
  if (method === 'POST' && key === 'training/diagnosis') return json(diagnose(parse(diagnosisInputSchema, await body(request))));
  if (method === 'POST' && key === 'training/orders') return json(await createOrder(requireUser()), 201);
  if (method === 'POST' && key === 'training/plans') return json(await generatePlan(requireUser(), await body(request)), 201);
  if (method === 'GET' && key === 'training/plans') return json(await myPlans(requireUser().id));
  return null;
}
