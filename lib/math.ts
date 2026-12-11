export interface PoissonResult {
  lambdaH: number;
  lambdaA: number;
  prob1: number;
  probX: number;
  prob2: number;
  prob1X: number;
  probX2: number;
  prob12: number;
  over15: number;
  over25: number;
  under25: number;
  gol: number;
  nogol: number;
  combo1XOver15: number;
  comboX2Over15: number;
  comboGolOver25: number;
  risultatiEsatti: Array<{ risultato: string; probabilita: number }>;
}

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));
const pct = (val: number) => Math.round(val * 100);

function poissonPmf(k: number, lambda: number): number {
  let fact = 1;
  for (let i = 2; i <= k; i++) fact *= i;
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / fact;
}

export function calculatePoisson(
  homeAttack: number,
  homeDefense: number,
  awayAttack: number,
  awayDefense: number
): PoissonResult {
  const rawH = (((homeAttack || 1.35) + (awayDefense || 1.25)) / 2) * 1.08;
  const rawA = (((awayAttack || 1.15) + (homeDefense || 1.25)) / 2) * 0.94;

  const lambdaH = Math.round(clamp(rawH, 0.3, 4.2) * 100) / 100;
  const lambdaA = Math.round(clamp(rawA, 0.25, 4.0) * 100) / 100;

  const maxGoals = 8;
  let p1 = 0,
    pX = 0,
    p2 = 0,
    pOver15 = 0,
    pOver25 = 0,
    pGol = 0,
    p1XOver15 = 0,
    pX2Over15 = 0,
    pGolOver25 = 0,
    totalMass = 0;

  const scores: Array<{ risultato: string; prob: number }> = [];

  for (let i = 0; i <= maxGoals; i++) {
    const pi = poissonPmf(i, lambdaH);
    for (let j = 0; j <= maxGoals; j++) {
      const pj = poissonPmf(j, lambdaA);
      const p = pi * pj;
      totalMass += p;

      if (i > j) p1 += p;
      else if (i === j) pX += p;
      else p2 += p;

      if (i + j >= 2) pOver15 += p;
      if (i + j >= 3) pOver25 += p;
      if (i >= 1 && j >= 1) pGol += p;

      if (i >= j && i + j >= 2) p1XOver15 += p;
      if (j >= i && i + j >= 2) pX2Over15 += p;
      if (i >= 1 && j >= 1 && i + j >= 3) pGolOver25 += p;

      scores.push({ risultato: `${i}-${j}`, prob: p });
    }
  }

  const norm = totalMass || 1;
  const prob1 = pct(p1 / norm);
  const probX = pct(pX / norm);
  const prob2 = Math.max(1, 100 - prob1 - probX);
  const over25 = pct(pOver25 / norm);
  const gol = pct(pGol / norm);

  scores.sort((a, b) => b.prob - a.prob);

  return {
    lambdaH,
    lambdaA,
    prob1,
    probX,
    prob2,
    prob1X: Math.min(99, prob1 + probX),
    probX2: Math.min(99, probX + prob2),
    prob12: Math.min(99, prob1 + prob2),
    over15: pct(pOver15 / norm),
    over25,
    under25: 100 - over25,
    gol,
    nogol: 100 - gol,
    combo1XOver15: pct(p1XOver15 / norm),
    comboX2Over15: pct(pX2Over15 / norm),
    comboGolOver25: pct(pGolOver25 / norm),
    risultatiEsatti: scores.slice(0, 3).map((s) => ({
      risultato: s.risultato,
      probabilita: pct(s.prob / norm),
    })),
  };
}

export function poissonOverProb(expectedTotal: number, line: number): number {
  const lambda = clamp(expectedTotal, 0.5, 45);
  const threshold = Math.floor(line);
  let underProb = 0;
  for (let k = 0; k <= threshold; k++) {
    underProb += poissonPmf(k, lambda);
  }
  return clamp(pct(1 - underProb), 5, 95);
}

export function isValueBet(modelProbPercent: number, bookmakerOdd?: number | null): boolean {
  if (!bookmakerOdd || bookmakerOdd <= 1.05 || modelProbPercent <= 0) return false;
  const impliedProb = (1 / bookmakerOdd) * 100;
  return modelProbPercent - impliedProb >= 5;
}
