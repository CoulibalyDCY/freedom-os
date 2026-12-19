// Patrimoine, feuille de route et jumeau numérique (simulations déterministes à hypothèses explicites).

import type { Cents, FinancialState, ISODate } from './types';
import { monthlyIncome, monthlyObligations, obligationActive } from './cashflow';
import { parseISO } from './util';

export interface NetWorth {
  gross: Cents;
  debts: Cents;
  net: Cents;
  liquid: Cents;
  illiquid: Cents;
}

export function netWorth(s: FinancialState): NetWorth {
  const accounts = s.accounts.reduce((t, a) => t + a.balance, 0);
  const liquidAssets = s.assets.filter((a) => a.liquid).reduce((t, a) => t + a.value, 0);
  const illiquid = s.assets.filter((a) => !a.liquid).reduce((t, a) => t + a.value, 0);
  const debts = s.debts.reduce((t, d) => t + d.principal, 0);
  const positiveAccounts = s.accounts.reduce((t, a) => t + Math.max(0, a.balance), 0);
  const negativeAccounts = s.accounts.reduce((t, a) => t + Math.min(0, a.balance), 0);
  const gross = positiveAccounts + liquidAssets + illiquid;
  return { gross, debts: debts - negativeAccounts, net: accounts + liquidAssets + illiquid - debts, liquid: accounts + liquidAssets, illiquid };
}

export interface Scenario {
  name: 'pessimiste' | 'central' | 'optimiste';
  annualReturn: number; // réel, net d'inflation
  contributionFactor: number; // multiplicateur de la capacité d'épargne
  incomeGrowth: number; // croissance réelle annuelle du revenu
}

/** Hypothèses par défaut — affichées telles quelles dans l'interface. Aucune n'est une promesse de rendement. */
export const DEFAULT_SCENARIOS: Scenario[] = [
  { name: 'pessimiste', annualReturn: 0.01, contributionFactor: 0.7, incomeGrowth: 0 },
  { name: 'central', annualReturn: 0.035, contributionFactor: 1, incomeGrowth: 0.015 },
  { name: 'optimiste', annualReturn: 0.06, contributionFactor: 1.2, incomeGrowth: 0.03 },
];

/** Capacité d'épargne mensuelle structurelle = revenus - obligations - enveloppes. */
/** Les versements programmés vers l'épargne (catégorie « epargne ») sont de l'épargne, pas une charge. */
export function monthlySavingsCapacity(s: FinancialState, ref: ISODate): Cents {
  const programmedSavings = s.obligations.filter((o) => o.category === 'epargne' && obligationActive(o, ref)).reduce((t, o) => t + o.amount, 0);
  return monthlyIncome(s) - monthlyObligations(s, ref) + programmedSavings - s.envelopes.reduce((t, e) => t + e.monthlyLimit, 0);
}

export const MILESTONES: Cents[] = [3_000_000, 5_000_000, 10_000_000, 25_000_000, 50_000_000, 100_000_000];

export interface MilestoneEta {
  target: Cents;
  months: Record<Scenario['name'], number | null>;
}

/** Mois nécessaires pour atteindre chaque palier de patrimoine net (null si non atteint en 50 ans). */
export function milestoneEtas(start: Cents, monthlyContribution: Cents, scenarios = DEFAULT_SCENARIOS, milestones = MILESTONES): MilestoneEta[] {
  return milestones.map((target) => {
    const months = {} as Record<Scenario['name'], number | null>;
    for (const sc of scenarios) {
      let w = start;
      let c = monthlyContribution * sc.contributionFactor;
      const r = Math.pow(1 + sc.annualReturn, 1 / 12) - 1;
      let found: number | null = null;
      for (let m = 1; m <= 600; m++) {
        w = w * (1 + (w > 0 ? r : 0)) + c;
        if (m % 12 === 0) c *= 1 + sc.incomeGrowth;
        if (w >= target) {
          found = m;
          break;
        }
      }
      months[sc.name] = start >= target ? 0 : found;
    }
    return { target, months };
  });
}

/** Contribution mensuelle requise (scénario central) pour atteindre `target` en `months` mois. */
export function requiredMonthlyContribution(start: Cents, target: Cents, months: number, annualReturn = 0.035): Cents {
  if (months <= 0) return Math.max(0, target - start);
  const r = Math.pow(1 + annualReturn, 1 / 12) - 1;
  const fvStart = start * Math.pow(1 + r, months);
  const factor = r === 0 ? months : (Math.pow(1 + r, months) - 1) / r;
  return Math.max(0, Math.round((target - fvStart) / factor));
}

// ---------------- Jumeau numérique ----------------

export type TwinEvent =
  | { type: 'one_off'; label: string; amount: Cents; month: number } // dépense (>0) ou rentrée (<0) ponctuelle
  | { type: 'income_change'; label: string; delta: Cents; fromMonth: number }
  | { type: 'income_loss'; label: string; months: number; fromMonth: number; replacementRate: number }
  | { type: 'recurring_charge'; label: string; amount: Cents; fromMonth: number; months?: number }
  | { type: 'early_repayment'; label: string; debtId: string; amount: Cents; month: number };

export interface TwinPoint {
  month: number;
  cash: Cents;
  netWorth: Cents;
}

export interface TwinResult {
  scenario: Scenario['name'];
  series: TwinPoint[];
  minCash: Cents;
  minCashMonth: number;
}

/**
 * Simulation mensuelle : la capacité d'épargne s'accumule en trésorerie (rémunérée au rendement du scénario),
 * les dettes s'amortissent, les événements modifient revenus/charges.
 */
export function simulateTwin(s: FinancialState, ref: ISODate, events: TwinEvent[], months: number, scenarios = DEFAULT_SCENARIOS): TwinResult[] {
  const nw0 = netWorth(s);
  const baseIncome = monthlyIncome(s);
  const baseCapacity = monthlySavingsCapacity(s, ref);
  return scenarios.map((sc) => {
    const r = Math.pow(1 + sc.annualReturn, 1 / 12) - 1;
    let cash = nw0.liquid;
    let illiquid = nw0.illiquid;
    const debts = s.debts.map((d) => ({ ...d }));
    const series: TwinPoint[] = [{ month: 0, cash, netWorth: nw0.net }];
    let minCash = cash;
    let minCashMonth = 0;
    let growth = 1;
    for (let m = 1; m <= months; m++) {
      if (m > 1 && (m - 1) % 12 === 0) growth *= 1 + sc.incomeGrowth;
      const income = baseIncome * growth;
      // Le facteur de contribution module l'épargne (dérive ou maîtrise du train de vie).
      let flow = baseCapacity + (growth - 1) * baseIncome - (1 - sc.contributionFactor) * Math.max(0, baseCapacity);
      for (const e of events) {
        if (e.type === 'one_off' && e.month === m) flow -= e.amount;
        if (e.type === 'income_change' && m >= e.fromMonth) flow += e.delta;
        if (e.type === 'income_loss' && m >= e.fromMonth && m < e.fromMonth + e.months) flow -= income * (1 - e.replacementRate);
        if (e.type === 'recurring_charge' && m >= e.fromMonth && (e.months === undefined || m < e.fromMonth + e.months)) flow -= e.amount;
        if (e.type === 'early_repayment' && e.month === m) {
          const d = debts.find((x) => x.id === e.debtId);
          if (d) {
            const pay = Math.min(e.amount, d.principal);
            d.principal -= pay;
            cash -= pay;
          }
        }
      }
      // Amortissement des dettes. Hypothèse : chaque mensualité de dette figure aussi dans les obligations,
      // donc une dette soldée libère sa mensualité dans le flux.
      for (const d of debts) {
        if (d.principal <= 0) {
          if (d.monthlyPayment > 0) flow += d.monthlyPayment;
          continue;
        }
        const interest = d.principal * (d.annualRate / 100 / 12);
        d.principal = Math.max(0, d.principal + interest - d.monthlyPayment);
      }
      cash = cash * (1 + (cash > 0 ? r : 0)) + flow;
      illiquid = illiquid * (1 + sc.annualReturn / 12 / 2); // hypothèse : actifs immobilisés à la moitié du rendement
      const debt = debts.reduce((t, d) => t + d.principal, 0);
      const net = cash + illiquid - debt;
      series.push({ month: m, cash: Math.round(cash), netWorth: Math.round(net) });
      if (cash < minCash) {
        minCash = cash;
        minCashMonth = m;
      }
    }
    return { scenario: sc.name, series, minCash: Math.round(minCash), minCashMonth };
  });
}

export function monthsToAge(birthYear: number | null, targetAge: number, ref: ISODate): number | null {
  if (!birthYear) return null;
  const d = parseISO(ref);
  return Math.max(0, (birthYear + targetAge - d.getUTCFullYear()) * 12 - d.getUTCMonth());
}
