import type { Cents, Debt } from './types';

/** Nombre de mensualités restantes d'un prêt amortissable (taux annuel en %). Infinity si la mensualité ne couvre pas les intérêts. */
export function remainingMonths(d: Pick<Debt, 'principal' | 'annualRate' | 'monthlyPayment'>): number {
  if (d.principal <= 0) return 0;
  if (d.monthlyPayment <= 0) return Infinity;
  const r = d.annualRate / 100 / 12;
  if (r === 0) return Math.ceil(d.principal / d.monthlyPayment);
  const x = 1 - (r * d.principal) / d.monthlyPayment;
  if (x <= 0) return Infinity;
  return Math.ceil(-Math.log(x) / Math.log(1 + r));
}

/** Intérêts restants à payer (centimes) par simulation mois par mois. */
export function remainingInterest(d: Pick<Debt, 'principal' | 'annualRate' | 'monthlyPayment'>): Cents {
  const r = d.annualRate / 100 / 12;
  let p = d.principal;
  let interest = 0;
  for (let i = 0; i < 600 && p > 0; i++) {
    const int = p * r;
    interest += int;
    const pay = Math.min(d.monthlyPayment, p + int);
    if (pay <= int) return Infinity;
    p = p + int - pay;
  }
  return Math.round(interest);
}

export const monthlyInterestCost = (d: Debt): Cents => Math.round((d.principal * d.annualRate) / 100 / 12);

/** Méthode avalanche : rembourser d'abord la dette au taux le plus élevé (mathématiquement optimale). */
export function avalancheOrder(debts: Debt[]): Debt[] {
  return [...debts].filter((d) => d.principal > 0).sort((a, b) => b.annualRate - a.annualRate || a.principal - b.principal);
}

export interface EarlyRepaymentResult {
  debtId: string;
  amount: Cents;
  interestSaved: Cents;
  monthsSaved: number;
  freedMonthlyPayment: Cents; // si soldée intégralement
}

/** Effet d'un remboursement anticipé partiel ou total (mensualité conservée, durée réduite). Hors indemnités éventuelles. */
export function earlyRepayment(d: Debt, amount: Cents): EarlyRepaymentResult {
  const pay = Math.min(amount, d.principal);
  const before = { i: remainingInterest(d), m: remainingMonths(d) };
  const after = { ...d, principal: d.principal - pay };
  const ai = remainingInterest(after);
  const am = remainingMonths(after);
  return {
    debtId: d.id,
    amount: pay,
    interestSaved: Number.isFinite(before.i) && Number.isFinite(ai) ? before.i - ai : 0,
    monthsSaved: Number.isFinite(before.m) && Number.isFinite(am) ? before.m - am : 0,
    freedMonthlyPayment: after.principal <= 0 ? d.monthlyPayment : 0,
  };
}

/** Une dette est « toxique » si son taux dépasse ce qu'un placement prudent peut rapporter de façon fiable. */
export const isCostlyDebt = (d: Debt) => d.principal > 0 && (d.annualRate >= 8 || d.kind === 'overdraft' || d.kind === 'bnpl' || d.kind === 'consumer_credit');
