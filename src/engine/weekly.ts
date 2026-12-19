// Enveloppe budgétaire hebdomadaire dynamique (Firewall V2).
// Cycle : lundi 07:00 → lundi suivant 07:00, fuseau Europe/Paris. Le rapport est produit le dimanche à 23:55.
// Une transaction passée entre dimanche 23:55 et lundi 07:00 reste rattachée au cycle qui se termine :
// il n'existe aucune plage hors cycle qui permettrait de contourner le budget.

import type { Category, Cents, FinancialState, ISODate, Transaction, WeeklyCycle } from './types';
import { budgetSnapshot, checkingBalance, lowPoint, monthlyIncome, monthlyObligations, obligationActive, projectBalance, scheduledEvents } from './cashflow';
import { addDays, daysBetween, formatEUR, occurrences, weekday } from './util';

export const CYCLE_START = '07:00';
export const REPORT_TIME = '23:55';
/** Au-delà de ce nombre de jours sans mise à jour du solde, aucune dépense discrétionnaire n'est approuvée automatiquement. */
export const STALE_DAYS = 7;

/** Lundi d'ouverture du cycle auquel appartient un instant (date + heure locales Paris). */
export function cycleIdOf(date: ISODate, time = '12:00'): ISODate {
  const wd = weekday(date);
  const monday = addDays(date, -wd);
  return wd === 0 && time < CYCLE_START ? addDays(monday, -7) : monday;
}

export const cycleEnd = (weekId: ISODate) => addDays(weekId, 7); // lundi suivant 07:00
export const reportDate = (weekId: ISODate) => addDays(weekId, 6); // dimanche 23:55

export function cycleClosed(weekId: ISODate, now: { date: ISODate; time: string }): boolean {
  const r = reportDate(weekId);
  return now.date > r || (now.date === r && now.time >= REPORT_TIME);
}

/** Catégories qui ne relèvent pas de l'enveloppe : elles sont couvertes par les charges planifiées ou ne sont pas des dépenses. */
const OUT_OF_ENVELOPE: Category[] = ['epargne', 'revenu', 'credit', 'logement', 'impots'];

/** Une transaction correspond-elle à une charge déjà planifiée (même catégorie, montant à 1 € près) ? */
export function matchesObligation(s: FinancialState, t: Transaction): boolean {
  return s.obligations.some((o) => o.category === t.category && Math.abs(o.amount + t.amount) <= 100 && obligationActive(o, t.date));
}

/** La transaction est-elle imputée sur l'enveloppe hebdomadaire ? (entrées comprises : remboursements, retours de fonds) */
export function countsInEnvelope(s: FinancialState, t: Transaction): boolean {
  if (t.category === 'transfert_interne') return s.profile.countTransfersAsSpending;
  if (OUT_OF_ENVELOPE.includes(t.category)) return false;
  if (t.amount < 0 && matchesObligation(s, t)) return false;
  return true;
}

export const cycleTransactions = (s: FinancialState, weekId: ISODate) => s.transactions.filter((t) => cycleIdOf(t.date, t.time) === weekId);

/** Dépenses nettes imputées sur l'enveloppe du cycle (jamais négatives). */
export function cycleSpent(s: FinancialState, weekId: ISODate): Cents {
  const net = cycleTransactions(s, weekId)
    .filter((t) => countsInEnvelope(s, t))
    .reduce((x, t) => x - t.amount, 0);
  return Math.max(0, net);
}

/**
 * Salaire en retard : la date prévue est passée depuis au moins 2 jours, un relevé importé couvre la période
 * (opérations CSV postérieures) et aucune entrée d'au moins 80 % du montant attendu n'apparaît.
 * Les saisies manuelles seules ne suffisent pas à conclure : elles ne couvrent pas le compte qui reçoit le salaire.
 */
export function delayedIncomes(s: FinancialState, today: ISODate): { label: string; expected: ISODate }[] {
  const out: { label: string; expected: ISODate }[] = [];
  const total = monthlyIncome(s);
  for (const i of s.incomes) {
    if (i.status === 'assumption' || i.amount < total * 0.5) continue;
    const expected = occurrences(i.dayOfMonth, addDays(today, -35), today).pop();
    if (!expected || daysBetween(expected, today) < 2) continue;
    const covered = s.transactions.some((t) => t.source === 'csv' && t.date > expected);
    if (!covered) continue;
    const received = s.transactions.some((t) => t.amount >= i.amount * 0.8 && t.date >= addDays(expected, -5) && t.date <= today);
    if (!received) out.push({ label: i.label, expected });
  }
  return out;
}

export function staleAccounts(s: FinancialState, today: ISODate) {
  return s.accounts.filter((a) => a.type === 'checking' && daysBetween(a.asOf, today) > STALE_DAYS);
}

export interface HorizonCheck {
  days: number;
  lowPoint: Cents;
  date: ISODate;
}

export interface EnvelopeComputation {
  weekId: ISODate;
  amount: Cents;
  /** Part hebdomadaire du plan mensuel (enveloppes compatibles avec l'objectif d'épargne). */
  planShare: Cents;
  /** Part hebdomadaire de la trésorerie réellement disponible (hors découvert autorisé). */
  cashShare: Cents;
  carryOver: Cents;
  horizonReduction: Cents;
  horizons: HorizonCheck[];
  zeroReason: string | null;
  delayedIncome: boolean;
  staleData: boolean;
  basis: string[];
}

const euros = (c: Cents) => Math.floor(Math.max(0, c) / 100) * 100;

/**
 * Enveloppe maximale de dépenses de la semaine. Calcul déterministe et auditable :
 *   min(part du plan mensuel, part de la trésorerie réelle) − dépassement de la semaine précédente − réduction d'horizon,
 * ramenée à 0 € si un découvert est constaté ou anticipé à 30 jours, si un salaire attendu n'est pas arrivé
 * ou en mode Protection. Le découvert autorisé n'est jamais compté comme disponible.
 */
export function computeWeeklyEnvelope(s: FinancialState, weekId: ISODate, asOf: ISODate = weekId): EnvelopeComputation {
  const basis: string[] = [];
  const b = budgetSnapshot(s, asOf);
  const envTotal = s.envelopes.reduce((t, e) => t + e.monthlyLimit, 0);
  const income = monthlyIncome(s);
  const obligations = monthlyObligations(s, asOf);
  const planMonthly = Math.max(0, Math.min(envTotal, income - obligations - s.profile.monthlySavingsGoal));
  const planShare = Math.round((planMonthly * 12) / 52);
  basis.push(`Plan : revenus ${formatEUR(income)} − charges ${formatEUR(obligations)} − épargne ${formatEUR(s.profile.monthlySavingsGoal)}, plafonné aux enveloppes ${formatEUR(envTotal)} → ${formatEUR(planShare)} / semaine.`);

  const delayed = delayedIncomes(s, asOf);
  const balance = checkingBalance(s);
  let cashAvail: Cents;
  let cashShare: Cents;
  if (delayed.length) {
    const due30 = scheduledEvents({ ...s, incomes: [] }, asOf, addDays(asOf, 30)).reduce((t, e) => t - e.amount, 0);
    cashAvail = balance - due30 - s.profile.minCashBuffer;
    cashShare = Math.max(0, Math.round((cashAvail * 7) / 30));
    basis.push(`Salaire non constaté (${delayed.map((d) => d.expected).join(', ')}) : aucun revenu compté.`);
  } else {
    cashAvail = balance - b.obligationsBeforePayday - s.profile.minCashBuffer;
    cashShare = Math.max(0, Math.round(cashAvail * Math.min(1, 7 / Math.max(1, b.daysToPayday))));
  }
  basis.push(`Trésorerie : solde ${formatEUR(balance)} − échéances avant revenu ${formatEUR(delayed.length ? 0 : b.obligationsBeforePayday)} − matelas ${formatEUR(s.profile.minCashBuffer)} → ${formatEUR(cashShare)} / semaine (découvert autorisé exclu).`);

  // 7 et 30 jours : point bas sur toute la période ; 90 et 365 jours : au-delà du 30e jour (sans recompter le court terme).
  const horizons: HorizonCheck[] = [7, 30, 90, 365].map((days) => {
    const proj = projectBalance(s, asOf, days);
    const lo = lowPoint(days > 30 ? proj.slice(31) : proj);
    return { days, lowPoint: lo.balance, date: lo.date };
  });

  const prev = s.weeklyCycles.find((c) => c.weekId === addDays(weekId, -7));
  const carryOver = prev ? Math.max(0, cycleSpent(s, prev.weekId) - prev.envelope) : 0;
  if (carryOver > 0) basis.push(`Dépassement de la semaine précédente déduit : ${formatEUR(carryOver)}.`);

  let horizonReduction = 0;
  for (const h of horizons.filter((x) => x.days > 30 && x.lowPoint < 0)) {
    const weeks = Math.max(1, Math.ceil(daysBetween(asOf, h.date) / 7));
    horizonReduction = Math.max(horizonReduction, Math.ceil(-h.lowPoint / weeks));
  }
  if (horizonReduction > 0) basis.push(`Déficit projeté à long terme : −${formatEUR(horizonReduction)} / semaine pour le résorber.`);

  let zeroReason: string | null = null;
  const h30 = horizons[1];
  if (s.profile.mode === 'protection') zeroReason = 'Mode Protection du capital : dépenses non essentielles suspendues.';
  else if (balance < 0) zeroReason = `Compte à découvert (${formatEUR(balance)}) : aucune dépense discrétionnaire tant que le solde n’est pas positif.`;
  else if (delayed.length) zeroReason = 'Salaire attendu non constaté : enveloppe suspendue jusqu’à son arrivée.';
  else if (h30.lowPoint < 0) zeroReason = `Découvert anticipé : point bas ${formatEUR(h30.lowPoint)} le ${h30.date}.`;

  const raw = Math.min(planShare, cashShare) - carryOver - horizonReduction;
  const amount = zeroReason ? 0 : euros(raw);
  if (zeroReason) basis.push(zeroReason);
  const stale = staleAccounts(s, asOf).length > 0;
  if (stale) basis.push(`Solde du compte courant non mis à jour depuis plus de ${STALE_DAYS} jours : décisions moins fiables.`);
  return { weekId, amount, planShare, cashShare, carryOver, horizonReduction, horizons, zeroReason, delayedIncome: delayed.length > 0, staleData: stale, basis };
}

/**
 * Enveloppe effective : celle figée à l'ouverture du cycle. Elle peut baisser (nouveau risque), jamais augmenter.
 * Si un découvert devient anticipé en cours de semaine, le reste de l'enveloppe est annulé.
 */
export function effectiveEnvelope(s: FinancialState, weekId: ISODate, asOf: ISODate): { amount: Cents; computation: EnvelopeComputation; frozen: WeeklyCycle | null } {
  const computation = computeWeeklyEnvelope(s, weekId, asOf);
  const frozen = s.weeklyCycles.find((c) => c.weekId === weekId) ?? null;
  if (!frozen) return { amount: computation.amount, computation, frozen };
  const amount = computation.zeroReason ? Math.min(frozen.envelope, cycleSpent(s, weekId)) : frozen.envelope;
  return { amount, computation, frozen };
}

export type BudgetLevel = 0 | 50 | 75 | 90 | 100 | 'over';

export interface WeekStatus {
  weekId: ISODate;
  envelope: Cents;
  spent: Cents;
  remaining: Cents;
  ratio: number;
  daysLeft: number;
  todayMax: Cents;
  level: BudgetLevel;
  message: string;
  projectedSpend: Cents;
  daysToExhaustion: number | null;
  drift: boolean;
  computation: EnvelopeComputation;
}

export function levelOf(spent: Cents, envelope: Cents): BudgetLevel {
  if (envelope <= 0) return spent > 0 ? 'over' : 100;
  const r = spent / envelope;
  return r > 1 ? 'over' : r >= 1 ? 100 : r >= 0.9 ? 90 : r >= 0.75 ? 75 : r >= 0.5 ? 50 : 0;
}

export function weekStatus(s: FinancialState, now: { date: ISODate; time: string }): WeekStatus {
  const weekId = cycleIdOf(now.date, now.time);
  const { amount: envelope, computation } = effectiveEnvelope(s, weekId, now.date);
  const spent = cycleSpent(s, weekId);
  const remaining = Math.max(0, envelope - spent);
  const daysLeft = Math.max(1, daysBetween(now.date, cycleEnd(weekId)));
  const elapsed = Math.max(1, 7 - daysLeft + 1);
  const rate = spent / elapsed;
  const projectedSpend = Math.round(rate * 7);
  const daysToExhaustion = remaining > 0 && rate > 0 ? Math.floor(remaining / rate) : null;
  const level = levelOf(spent, envelope);
  const drift = envelope > 0 && projectedSpend > envelope && level !== 'over';
  return {
    weekId,
    envelope,
    spent,
    remaining,
    ratio: envelope > 0 ? spent / envelope : spent > 0 ? Infinity : 1,
    daysLeft,
    todayMax: Math.floor(remaining / daysLeft),
    level,
    message: levelMessage(level, { envelope, spent, remaining, daysLeft, daysToExhaustion, drift, zeroReason: computation.zeroReason }),
    projectedSpend,
    daysToExhaustion,
    drift,
    computation,
  };
}

function levelMessage(level: BudgetLevel, x: { envelope: Cents; spent: Cents; remaining: Cents; daysLeft: number; daysToExhaustion: number | null; drift: boolean; zeroReason: string | null }): string {
  const rest = `Il te reste ${formatEUR(x.remaining)} jusqu’à dimanche (${x.daysLeft} j).`;
  const pace = x.drift && x.daysToExhaustion !== null ? ` Au rythme actuel, tu risques de dépasser ton budget dans ${x.daysToExhaustion} jour${x.daysToExhaustion > 1 ? 's' : ''}.` : '';
  if (x.envelope === 0) return x.spent > 0 ? `Enveloppe à 0 € et ${formatEUR(x.spent)} déjà dépensés : protocole de redressement actif. ${x.zeroReason ?? ''}`.trim() : `Enveloppe à 0 € cette semaine : dépenses essentielles uniquement. ${x.zeroReason ?? ''}`.trim();
  switch (level) {
    case 'over':
      return `Enveloppe dépassée de ${formatEUR(x.spent - x.envelope)} : protocole de redressement actif. Le dépassement sera déduit de la semaine prochaine.`;
    case 100:
      return 'Enveloppe épuisée : dépenses non essentielles suspendues jusqu’à lundi 07:00.';
    case 90:
      return `Alerte critique : 90 % consommés. ${rest}${pace}`;
    case 75:
      return `Vigilance renforcée : 75 % consommés. ${rest}${pace}`;
    case 50:
      return `Information : la moitié de l’enveloppe est consommée. ${rest}${pace}`;
    default:
      return `${rest}${pace}`;
  }
}

/** Protocole de redressement après un dépassement constaté. */
export function recoveryProtocol(st: WeekStatus): string[] {
  if (st.level !== 'over') return [];
  return [
    'Suspendre toute dépense non essentielle jusqu’à lundi 07:00.',
    `Le dépassement (${formatEUR(st.spent - st.envelope)}) est déduit de l’enveloppe de la semaine prochaine.`,
    'Identifier l’achat déclencheur dans le Bilan et définir une règle pour l’éviter.',
    'Aucune hausse d’enveloppe, aucun recours au crédit ou au découvert pour compenser.',
  ];
}
