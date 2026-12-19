import type { Category, Cents, FinancialState, ISODate, Obligation } from './types';
import { addDays, daysBetween, monthEnd, monthStart, occurrences, parseISO } from './util';

export interface CashEvent {
  date: ISODate;
  amount: Cents; // signé
  label: string;
  kind: 'income' | 'obligation' | 'variable';
}

export const checkingBalance = (s: FinancialState): Cents =>
  s.accounts.filter((a) => a.type === 'checking').reduce((t, a) => t + a.balance, 0);

export const overdraftLimit = (s: FinancialState): Cents =>
  s.accounts.filter((a) => a.type === 'checking').reduce((t, a) => t + a.overdraftLimit, 0);

export const obligationActive = (o: Obligation, date: ISODate) => (!o.startDate || date >= o.startDate) && (!o.endDate || date <= o.endDate);

/** Échéances programmées (revenus et obligations) dans ]from, to]. Le solde du jour `from` est réputé à jour. */
export function scheduledEvents(s: FinancialState, from: ISODate, to: ISODate): CashEvent[] {
  const ev: CashEvent[] = [];
  for (const i of s.incomes) for (const d of occurrences(i.dayOfMonth, from, to)) ev.push({ date: d, amount: i.amount, label: i.label, kind: 'income' });
  for (const o of s.obligations)
    for (const d of occurrences(o.dayOfMonth, from, to)) if (obligationActive(o, d)) ev.push({ date: d, amount: -o.amount, label: o.label, kind: 'obligation' });
  // À date égale : les revenus d'abord (hypothèse prudente documentée : un salaire et un prélèvement le même jour se compensent).
  return ev.sort((a, b) => (a.date === b.date ? b.amount - a.amount : a.date < b.date ? -1 : 1));
}

export function nextIncomeDate(s: FinancialState, today: ISODate): ISODate | null {
  const ev = scheduledEvents(s, today, addDays(today, 62)).filter((e) => e.kind === 'income');
  return ev.length ? ev[0].date : null;
}

export const monthlyIncome = (s: FinancialState): Cents => s.incomes.reduce((t, i) => t + i.amount, 0);

export function monthlyObligations(s: FinancialState, refDate: ISODate): Cents {
  const end = monthEnd(refDate);
  return s.obligations.filter((o) => obligationActive(o, end) || obligationActive(o, monthStart(refDate))).reduce((t, o) => t + o.amount, 0);
}

export function monthlyDebtService(s: FinancialState): Cents {
  return s.debts.reduce((t, d) => t + d.monthlyPayment, 0);
}

/** Dépenses (valeur positive) du mois courant par catégorie, hors transferts internes et épargne. */
export function monthSpendingByCategory(s: FinancialState, today: ISODate): Map<Category, Cents> {
  const start = monthStart(today);
  const m = new Map<Category, Cents>();
  for (const t of s.transactions) {
    if (t.date < start || t.date > today || t.amount >= 0) continue;
    if (t.category === 'transfert_interne' || t.category === 'epargne') continue;
    m.set(t.category, (m.get(t.category) ?? 0) - t.amount);
  }
  return m;
}

export interface EnvelopeStatus {
  category: Category;
  limit: Cents;
  spent: Cents;
  remaining: Cents;
  ratio: number;
  essential: boolean;
}

export function envelopeStatuses(s: FinancialState, today: ISODate): EnvelopeStatus[] {
  const spent = monthSpendingByCategory(s, today);
  return s.envelopes.map((e) => {
    const sp = spent.get(e.category) ?? 0;
    return { category: e.category, limit: e.monthlyLimit, spent: sp, remaining: e.monthlyLimit - sp, ratio: e.monthlyLimit > 0 ? sp / e.monthlyLimit : sp > 0 ? Infinity : 0, essential: e.essential };
  });
}

export interface BudgetSnapshot {
  today: ISODate;
  balance: Cents;
  overdraftLimit: Cents;
  nextIncome: ISODate | null;
  daysToPayday: number;
  daysLeftInMonth: number;
  obligationsBeforePayday: Cents;
  essentialReserve: Cents;
  /** Montant dépensable sans passer sous le matelas minimal avant le prochain revenu. */
  safeToSpend: Cents;
  dailyBudget: Cents;
  weeklyBudget: Cents;
  discretionaryRemaining: Cents;
  monthlyIncome: Cents;
  monthlyObligations: Cents;
  envelopesTotal: Cents;
  savingsGoal: Cents;
  /** Revenus - obligations - enveloppes - objectif d'épargne. Négatif = plan non finançable. */
  unallocated: Cents;
  /** Épargne réellement possible ce mois-ci selon le rythme actuel, après comblement d'un éventuel découvert. */
  projectedMonthSavings: Cents;
  savedThisMonth: Cents;
}

export function budgetSnapshot(s: FinancialState, today: ISODate): BudgetSnapshot {
  const balance = checkingBalance(s);
  const next = nextIncomeDate(s, today);
  const horizon = next ?? addDays(today, 30);
  const daysToPayday = Math.max(1, daysBetween(today, horizon));
  const end = monthEnd(today);
  const daysLeftInMonth = daysBetween(today, end) + 1;

  // Obligations strictement avant le jour de paie (celles du jour de paie sont couvertes par le revenu).
  const obligationsBeforePayday = scheduledEvents(s, today, addDays(horizon, -1))
    .filter((e) => e.kind === 'obligation')
    .reduce((t, e) => t - e.amount, 0);

  const envs = envelopeStatuses(s, today);
  const prorata = Math.min(1, daysToPayday / daysLeftInMonth);
  const essentialReserve = Math.round(envs.filter((e) => e.essential).reduce((t, e) => t + Math.max(0, e.remaining), 0) * prorata);
  const safeToSpend = balance - obligationsBeforePayday - essentialReserve - s.profile.minCashBuffer;

  const discretionaryRemaining = envs.filter((e) => !e.essential).reduce((t, e) => t + Math.max(0, e.remaining), 0);
  const fromEnvelopes = discretionaryRemaining / daysLeftInMonth;
  const fromCash = Math.max(0, safeToSpend) / daysToPayday;
  const dailyBudget = Math.max(0, Math.floor(Math.min(fromEnvelopes, fromCash)));
  const weeklyBudget = Math.min(dailyBudget * 7, Math.max(0, safeToSpend), discretionaryRemaining);

  const income = monthlyIncome(s);
  const obligations = monthlyObligations(s, today);
  const envelopesTotal = s.envelopes.reduce((t, e) => t + e.monthlyLimit, 0);
  const unallocated = income - obligations - envelopesTotal - s.profile.monthlySavingsGoal;
  const forecastVariable = envs.reduce((t, e) => t + Math.max(e.spent, e.limit), 0);
  // Un découvert doit être comblé avant de pouvoir parler d'épargne réelle.
  const projectedMonthSavings = income - obligations - forecastVariable + Math.min(0, balance);

  const start = monthStart(today);
  const savedThisMonth = s.transactions.filter((t) => t.category === 'epargne' && t.amount < 0 && t.date >= start && t.date <= today).reduce((t, x) => t - x.amount, 0);

  return {
    today,
    balance,
    overdraftLimit: overdraftLimit(s),
    nextIncome: next,
    daysToPayday,
    daysLeftInMonth,
    obligationsBeforePayday,
    essentialReserve,
    safeToSpend,
    dailyBudget,
    weeklyBudget,
    discretionaryRemaining,
    monthlyIncome: income,
    monthlyObligations: obligations,
    envelopesTotal,
    savingsGoal: s.profile.monthlySavingsGoal,
    unallocated,
    projectedMonthSavings,
    savedThisMonth,
  };
}

export interface ProjectionPoint {
  date: ISODate;
  balance: Cents;
}

/**
 * Projection quotidienne du solde courant sur `days` jours.
 * Hypothèse : les dépenses variables sont étalées uniformément (somme des enveloppes / 30 par jour).
 */
export function projectBalance(s: FinancialState, today: ISODate, days: number, extraSpendToday: Cents = 0): ProjectionPoint[] {
  const events = scheduledEvents(s, today, addDays(today, days));
  const variablePerDay = s.envelopes.reduce((t, e) => t + e.monthlyLimit, 0) / 30;
  let bal = checkingBalance(s) - extraSpendToday;
  const out: ProjectionPoint[] = [{ date: today, balance: Math.round(bal) }];
  let idx = 0;
  for (let i = 1; i <= days; i++) {
    const d = addDays(today, i);
    while (idx < events.length && events[idx].date === d) bal += events[idx++].amount;
    bal -= variablePerDay;
    out.push({ date: d, balance: Math.round(bal) });
  }
  return out;
}

export function lowPoint(p: ProjectionPoint[]): ProjectionPoint {
  return p.reduce((lo, x) => (x.balance < lo.balance ? x : lo), p[0]);
}

export const monthKey = (d: ISODate) => d.slice(0, 7);
export const yearOf = (d: ISODate) => parseISO(d).getUTCFullYear();

export interface MonthPlanRow {
  month: string; // YYYY-MM
  income: Cents;
  charges: Cents; // obligations hors épargne programmée
  programmedSavings: Cents; // versements vers l'épargne (PER, livret…) : épargne, mais sortent de la trésorerie
  variable: Cents; // enveloppes (au prorata pour le mois en cours)
  net: Cents;
  cashEnd: Cents;
  cumulativeSavings: Cents;
}

/**
 * Plan de trésorerie mois par mois à partir du solde courant.
 * Hypothèse : chaque enveloppe est intégralement consommée (budget plafond), au prorata des jours restants le premier mois.
 */
export function monthlyPlan(s: FinancialState, today: ISODate, months: number): MonthPlanRow[] {
  const rows: MonthPlanRow[] = [];
  let cash = checkingBalance(s);
  let saved = 0;
  const envTotal = s.envelopes.reduce((t, e) => t + e.monthlyLimit, 0);
  const savingsIds = new Set(s.obligations.filter((o) => o.category === 'epargne').map((o) => o.label));
  let cursor = today;
  for (let k = 0; k < months; k++) {
    const end = monthEnd(k === 0 ? cursor : addDays(cursor, 1));
    const ev = scheduledEvents(s, cursor, end);
    const income = ev.filter((e) => e.kind === 'income').reduce((t, e) => t + e.amount, 0);
    const programmedSavings = ev.filter((e) => e.kind === 'obligation' && savingsIds.has(e.label)).reduce((t, e) => t - e.amount, 0);
    const charges = ev.filter((e) => e.kind === 'obligation' && !savingsIds.has(e.label)).reduce((t, e) => t - e.amount, 0);
    const dim = daysBetween(monthStart(end), end) + 1;
    const variable = Math.round(k === 0 ? (envTotal * daysBetween(cursor, end)) / dim : envTotal);
    const net = income - charges - programmedSavings - variable;
    cash += net;
    saved += programmedSavings;
    rows.push({ month: end.slice(0, 7), income, charges, programmedSavings, variable, net, cashEnd: Math.round(cash), cumulativeSavings: saved });
    cursor = end;
  }
  return rows;
}
