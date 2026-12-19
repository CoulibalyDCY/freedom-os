// Firewall V2 : « Puis-je me permettre cet achat ? » — contrôle avant dépense, déterministe et auditable.
// Décision CONSULTATIVE de Freedom OS : aucun paiement n'est réellement bloqué (aucune intégration bancaire n'y est autorisée).

import type { Category, Cents, FinancialState, GuardStatus, ISODate, PaymentMethod } from './types';
import { budgetSnapshot, checkingBalance, lowPoint, projectBalance } from './cashflow';
import { categorize } from './csv';
import { opportunityCost } from './firewall';
import { delayedIncomes, staleAccounts, weekStatus, type WeekStatus } from './weekly';
import { formatEUR, parseISO } from './util';

export const GUARD_RULES: Record<string, string> = {
  'G-01': 'Dépense vitale, médicale ou obligation légale : traitement prioritaire, arbitrage manuel si les fonds manquent.',
  'G-02': 'Interdiction de financer une dépense non essentielle à crédit (crédit, paiement fractionné, découvert).',
  'G-03': 'Situation critique (découvert constaté ou anticipé, salaire non arrivé, mode Protection) : dépenses non essentielles suspendues.',
  'G-04': 'La dépense dépasse l’enveloppe hebdomadaire restante.',
  'G-05': 'La dépense créerait un découvert avant le prochain revenu.',
  'G-06': 'La dépense réduit fortement la marge de sécurité de la semaine (moins de 25 % de l’enveloppe restante).',
  'G-07': 'Achat important : délai de réflexion obligatoire.',
  'G-08': 'Données non actualisées : aucune dépense discrétionnaire n’est approuvée automatiquement.',
};

/** Catégories traitées comme essentielles par défaut (vital, santé, obligations). */
export const VITAL_CATEGORIES: Category[] = ['alimentation', 'sante', 'impots', 'logement', 'energie', 'transport'];

export interface GuardRequest {
  amount: Cents;
  merchant: string;
  category?: Category;
  payment?: PaymentMethod;
  /** L'utilisateur déclare une dépense vitale, médicale ou une obligation légale. */
  vital?: boolean;
}

export type OverdraftRisk = 'aucun' | 'faible' | 'élevé' | 'certain';

export interface GuardResult {
  status: GuardStatus;
  amount: Cents;
  merchant: string;
  category: Category;
  essential: boolean;
  envelope: Cents;
  remainingBefore: Cents;
  remainingAfter: Cents;
  projectedLowAfter: Cents;
  projectedLowDate: ISODate;
  overdraftRisk: OverdraftRisk;
  /** Part de la dépense qui ampute l'objectif d'épargne du mois (au-delà de l'enveloppe). */
  savingsImpact: Cents;
  wealthImpact: { years: number; futureValue: Cents };
  reasons: string[];
  ruleIds: string[];
  canDerogate: boolean;
  disclaimer: string;
  week: WeekStatus;
}

const rank: Record<GuardStatus, number> = { APPROVED: 0, WARNING: 1, BLOCKED: 2, CRITICAL: 3 };

export const DISCLAIMER = 'Décision consultative de Freedom OS : votre banque n’est pas informée et aucun paiement n’est réellement bloqué.';

export function checkPurchase(s: FinancialState, req: GuardRequest, now: { date: ISODate; time: string }): GuardResult {
  const today = now.date;
  const week = weekStatus(s, now);
  const b = budgetSnapshot(s, today);
  const category = req.category ?? categorize(req.merchant, -req.amount);
  const essential = !!req.vital || VITAL_CATEGORIES.includes(category);
  const horizon = Math.max(1, b.daysToPayday - 1);
  const before = lowPoint(projectBalance(s, today, 30));
  const after = lowPoint(projectBalance(s, today, horizon, req.amount));
  const balance = checkingBalance(s);

  const ruleIds: string[] = [];
  const reasons: string[] = [];
  let status = 'APPROVED' as GuardStatus;
  const hit = (id: string, st: GuardStatus, reason: string) => {
    ruleIds.push(id);
    reasons.push(reason);
    if (rank[st] > rank[status]) status = st;
  };

  const remainingAfter = week.remaining - req.amount;
  const overdraftRisk: OverdraftRisk = after.balance < -b.overdraftLimit ? 'certain' : after.balance < 0 ? 'élevé' : after.balance < s.profile.minCashBuffer * 2 ? 'faible' : 'aucun';

  if (essential) {
    ruleIds.push('G-01');
    reasons.push(GUARD_RULES['G-01']);
    if (after.balance < 0) hit('G-05', 'WARNING', `Fonds insuffisants : le solde descendrait à ${formatEUR(after.balance)} le ${after.date}. Arbitrage manuel : payer l’indispensable, reporter le reste, contacter le créancier si besoin.`);
    if (req.payment === 'credit' || req.payment === 'bnpl') hit('G-02', 'WARNING', 'Même pour l’essentiel, évitez le crédit à la consommation : demandez plutôt un échéancier sans frais au créancier.');
    if (remainingAfter < 0) hit('G-04', 'WARNING', `Hors enveloppe de ${formatEUR(-remainingAfter)} : la différence sera prise sur l’épargne du mois.`);
  } else {
    const critical: string[] = [];
    if (s.profile.mode === 'protection') critical.push('mode Protection du capital');
    if (balance < 0) critical.push(`compte à découvert (${formatEUR(balance)})`);
    else if (before.balance < 0) critical.push(`découvert anticipé (${formatEUR(before.balance)} le ${before.date})`);
    if (delayedIncomes(s, today).length) critical.push('salaire attendu non constaté');
    if (critical.length) hit('G-03', 'CRITICAL', `Situation critique : ${critical.join(', ')}. Toutes les dépenses non essentielles sont suspendues.`);
    if (req.payment === 'credit' || req.payment === 'bnpl') hit('G-02', 'BLOCKED', GUARD_RULES['G-02']);
    if (remainingAfter < 0) hit('G-04', 'BLOCKED', week.remaining > 0 ? `Cet achat dépasse ton enveloppe de ${formatEUR(-remainingAfter)}.` : `Enveloppe de la semaine ${week.envelope > 0 ? 'épuisée' : 'à 0 €'} : aucun achat non essentiel avant lundi 07:00.`);
    if (after.balance < 0 && before.balance >= 0) hit('G-05', 'BLOCKED', `${GUARD_RULES['G-05']} Point bas : ${formatEUR(after.balance)} le ${after.date}.`);
    if (remainingAfter >= 0 && week.envelope > 0 && remainingAfter < week.envelope * 0.25) hit('G-06', 'WARNING', `Il ne resterait que ${formatEUR(remainingAfter)} pour ${week.daysLeft} jour(s).`);
    if (req.amount >= s.profile.coolingOffThreshold) hit('G-07', 'WARNING', `${GUARD_RULES['G-07']} (${s.profile.coolingOffHours} h, seuil ${formatEUR(s.profile.coolingOffThreshold)}).`);
    if (staleAccounts(s, today).length) hit('G-08', 'WARNING', GUARD_RULES['G-08'] + ' Mettez à jour le solde du compte courant.');
  }

  const age = s.profile.birthYear ? parseISO(today).getUTCFullYear() - s.profile.birthYear : null;
  const years = age !== null ? Math.max(1, s.profile.targetAge - age) : 10;
  if (status === 'APPROVED' && !reasons.length) reasons.push('Compatible avec ton enveloppe, ta trésorerie et tes objectifs.');
  if (status === 'APPROVED' && essential) reasons.push('Dépense essentielle couverte.');

  return {
    status,
    amount: req.amount,
    merchant: req.merchant,
    category,
    essential,
    envelope: week.envelope,
    remainingBefore: week.remaining,
    remainingAfter,
    projectedLowAfter: after.balance,
    projectedLowDate: after.date,
    overdraftRisk,
    savingsImpact: Math.max(0, req.amount - week.remaining),
    wealthImpact: { years, futureValue: opportunityCost(req.amount, years, false) },
    reasons,
    ruleIds,
    // Pas de dérogation en situation critique ni pour un achat à crédit non essentiel.
    canDerogate: !essential && (status === 'WARNING' || status === 'BLOCKED') && !ruleIds.includes('G-02'),
    disclaimer: DISCLAIMER,
    week,
  };
}
