import { z } from 'zod';

// Diagnóstico determinístico do nível no 3x3 (método CFOP). Não usa IA: é gratuito,
// reproduzível e serve de base para o plano pago.

export const METHODS = ['INICIANTE', 'CAMADAS', 'CFOP_PARCIAL', 'CFOP_COMPLETO'] as const;
export const F2L_LEVELS = ['SIM', 'PARCIAL', 'NAO'] as const;
export const GOALS = ['DIVERSAO', 'SUB30', 'SUB20', 'COMPETIR'] as const;
export type Level = 'INICIANTE' | 'INTERMEDIARIO' | 'AVANCADO';

export const diagnosisInputSchema = z.object({
  months: z.number().int().min(0).max(600),
  method: z.enum(METHODS),
  // Média de 5 em segundos. null quando o usuário ainda não mediu.
  ao5Seconds: z.number().min(1).max(3600).nullable(),
  ollKnown: z.number().int().min(0).max(57),
  pllKnown: z.number().int().min(0).max(21),
  f2l: z.enum(F2L_LEVELS),
  goal: z.enum(GOALS),
  hoursPerWeek: z.number().int().min(1).max(40),
}).strict();
export type DiagnosisInput = z.infer<typeof diagnosisInputSchema>;

export type Diagnosis = {
  level: Level;
  levelLabel: string;
  ao5Cs: number | null;
  gaps: string[];
  strengths: string[];
  nextStep: string;
};

const LEVEL_LABEL: Record<Level, string> = {
  INICIANTE: 'Iniciante',
  INTERMEDIARIO: 'Intermediário',
  AVANCADO: 'Avançado',
};

// Limiares de média de 5 (segundos) definidos por este projeto como heurística de orientação.
// Não são normas da WCA nem de nenhuma federação; revisar se a base de usuários mudar.
const TIERS: { maxAo5: number; level: Level }[] = [
  { maxAo5: 25, level: 'AVANCADO' },
  { maxAo5: 60, level: 'INTERMEDIARIO' },
];

export function diagnose(input: DiagnosisInput): Diagnosis {
  // 1. Faixa de velocidade. Sem média, o método declarado define um teto conservador.
  const rank: Record<Level, number> = { INICIANTE: 0, INTERMEDIARIO: 1, AVANCADO: 2 };
  const byName = (r: number): Level => (r >= 2 ? 'AVANCADO' : r === 1 ? 'INTERMEDIARIO' : 'INICIANTE');
  let level: Level;
  if (input.ao5Seconds !== null) {
    const hit = TIERS.find(t => input.ao5Seconds! <= t.maxAo5);
    level = hit ? hit.level : 'INICIANTE';
  } else {
    level = input.method === 'CFOP_COMPLETO' ? 'INTERMEDIARIO' : 'INICIANTE';
  }

  // Quem ainda usa camadas ou método iniciante não sai do nível iniciante.
  if (input.method === 'INICIANTE' || input.method === 'CAMADAS') level = 'INICIANTE';

  // Sem F2L intuitivo ou com pouco OLL/PLL, a velocidade não se sustenta: limita o nível.
  if (input.f2l === 'NAO' || input.ollKnown < 20 || input.pllKnown < 10) level = byName(Math.min(rank[level], 1));
  if (input.ollKnown < 20 && input.pllKnown < 10) level = 'INICIANTE';

  const gaps: string[] = [];
  const strengths: string[] = [];
  if (input.method === 'INICIANTE' || input.method === 'CAMADAS') gaps.push('Ainda sem o método CFOP completo');
  if (input.method === 'CFOP_PARCIAL') gaps.push('CFOP ainda parcial');
  if (input.f2l === 'NAO') gaps.push('F2L sem encaixe intuitivo');
  else if (input.f2l === 'PARCIAL') gaps.push('F2L intuitivo só em parte dos casos');
  else strengths.push('F2L intuitivo');
  if (input.ollKnown < 57) gaps.push(`OLL: ${input.ollKnown} de 57 casos conhecidos`);
  else strengths.push('OLL completo');
  if (input.pllKnown < 21) gaps.push(`PLL: ${input.pllKnown} de 21 casos conhecidos`);
  else strengths.push('PLL completo');
  if (input.ao5Seconds === null) gaps.push('Sem média de 5 medida: faça 5 resoluções seguidas para calibrar');
  else strengths.push(`Média de 5 de ${input.ao5Seconds.toFixed(2).replace('.', ',')} s`);

  const nextStep = level === 'INICIANTE'
    ? 'Consolide o CFOP com cruz e F2L intuitivo antes de ampliar a biblioteca de casos.'
    : level === 'INTERMEDIARIO'
      ? 'Complete OLL e PLL com foco em reconhecimento rápido antes de buscar velocidade.'
      : 'Foque em lookahead, tempo de inspeção e consistência das médias.';

  return {
    level,
    levelLabel: LEVEL_LABEL[level],
    ao5Cs: input.ao5Seconds === null ? null : Math.round(input.ao5Seconds * 100),
    gaps,
    strengths,
    nextStep,
  };
}
