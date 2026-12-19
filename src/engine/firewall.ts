// Financial Firewall : moteur de décision déterministe et auditable.
// Chaque règle a un identifiant stable (R-xx) journalisé avec la décision.

import type { Cents, FinancialState, Frequency, ISODate, PurchaseRequest, Verdict } from './types';
import { ESSENTIAL_CATEGORIES } from './types';
import { budgetSnapshot, envelopeStatuses, lowPoint, projectBalance, type BudgetSnapshot } from './cashflow';
import { isCostlyDebt } from './debt';
import { addDays, formatEUR, parseISO } from './util';

export const RULES: Record<string, string> = {
  'R-01': "Dépense essentielle, médicale ou urgente : dérogation immédiate toujours disponible.",
  'R-02': 'Aucune dette de consommation (crédit, paiement fractionné) pour une dépense non essentielle.',
  'R-03': 'La dépense ferait dépasser le découvert autorisé avant le prochain revenu.',
  'R-04': 'La dépense ferait passer le compte à découvert avant le prochain revenu.',
  'R-05': 'Mode Protection du capital : dépenses non essentielles suspendues.',
  'R-06': "La dépense dépasse l'enveloppe restante de sa catégorie.",
  'R-07': 'Achat important non urgent : délai de réflexion obligatoire.',
  'R-08': 'La dépense consomme plusieurs jours de budget quotidien.',
  'R-09': 'Dette coûteuse en cours : chaque euro discrétionnaire a un coût d’opportunité élevé.',
  'R-10': 'Dépense récurrente : évaluée sur son coût annuel.',
};

/** Hypothèse explicite : rendement réel annuel moyen d'un placement diversifié long terme (non garanti). */
export const OPPORTUNITY_REAL_RETURN = 0.04;

const FREQ_PER_YEAR: Record<Frequency, number> = { once: 1, weekly: 52, monthly: 12, yearly: 1 };

export interface FirewallResult {
  verdict: Verdict;
  ruleIds: string[];
  reasons: string[];
  maxAcceptable: Cents;
  consequences: string[];
  alternatives: string[];
  annualCost: Cents;
  opportunityCost: Cents;
  opportunityYears: number;
  delayUntil?: ISODate;
  budgetBefore: BudgetSnapshot;
  lowPointAfter: Cents;
  daysOfBudget: number;
}

const rank: Record<Verdict, number> = { APPROVED: 0, CONDITIONAL: 1, DELAY: 2, BLOCKED: 3 };
const worst = (a: Verdict, b: Verdict): Verdict => (rank[b] > rank[a] ? b : a);

export function opportunityCost(annualCost: Cents, years: number, recurring: boolean, rate = OPPORTUNITY_REAL_RETURN): Cents {
  if (years <= 0) return annualCost;
  if (!recurring) return Math.round(annualCost * Math.pow(1 + rate, years));
  // Annuité : valeur future d'un versement annuel pendant `years` années.
  return Math.round(annualCost * ((Math.pow(1 + rate, years) - 1) / rate));
}

export function evaluatePurchase(s: FinancialState, req: PurchaseRequest, today: ISODate): FirewallResult {
  const b = budgetSnapshot(s, today);
  const mode = s.profile.mode;
  const ruleIds: string[] = [];
  const reasons: string[] = [];
  const alternatives: string[] = [];
  let verdict: Verdict = 'APPROVED';
  const hit = (id: string, v: Verdict, reason: string) => {
    ruleIds.push(id);
    reasons.push(reason);
    verdict = worst(verdict, v);
  };

  const recurring = req.frequency !== 'once';
  const annualCost = req.amount * FREQ_PER_YEAR[req.frequency];
  const age = s.profile.birthYear ? parseISO(today).getUTCFullYear() - s.profile.birthYear : null;
  const opportunityYears = age !== null ? Math.max(1, s.profile.targetAge - age) : 10;
  const oc = opportunityCost(annualCost, opportunityYears, recurring);

  // Impact sur la trésorerie jusqu'au prochain revenu (ou 30 jours).
  const horizon = Math.max(1, b.daysToPayday - 1);
  const lowAfter = lowPoint(projectBalance(s, today, horizon, req.amount)).balance;
  const env = envelopeStatuses(s, today).find((e) => e.category === req.category);
  const envRemaining = env ? Math.max(0, env.remaining) : null;
  const daysOfBudget = b.dailyBudget > 0 ? Math.round((req.amount / b.dailyBudget) * 10) / 10 : Infinity;

  const isEssential = req.urgency === 'essential' || req.urgency === 'urgent' || req.category === 'sante';
  const essentialCategory = ESSENTIAL_CATEGORIES.includes(req.category);

  // Montant maximal acceptable : borné par l'enveloppe et par la marge de trésorerie.
  const cashMargin = Math.max(0, b.safeToSpend);
  let maxAcceptable = envRemaining === null ? cashMargin : Math.min(envRemaining, cashMargin);
  if (mode === 'protection' && !isEssential) maxAcceptable = 0;

  if (isEssential) {
    ruleIds.push('R-01');
    reasons.push(RULES['R-01']);
    if (lowAfter < -b.overdraftLimit) {
      verdict = 'CONDITIONAL';
      reasons.push(`Attention : le solde descendrait à ${formatEUR(lowAfter)}, au-delà du découvert autorisé. Contactez votre banque avant de payer.`);
      alternatives.push('Demander un report ou un échéancier au créancier', 'Mobiliser le fonds de sécurité', 'Demander une hausse temporaire du découvert autorisé');
    } else if (lowAfter < 0) {
      verdict = 'CONDITIONAL';
      reasons.push(`La dépense est autorisée mais créera un découvert (point bas ${formatEUR(lowAfter)}). Compensez en réduisant les enveloppes non essentielles.`);
    }
    return finalize();
  }

  if (req.payment === 'credit' || req.payment === 'bnpl') {
    hit('R-02', 'BLOCKED', RULES['R-02']);
    alternatives.push('Épargner le montant sur une enveloppe dédiée avant d’acheter');
  }

  if (mode === 'protection') hit('R-05', 'BLOCKED', RULES['R-05']);

  if (lowAfter < -b.overdraftLimit) {
    hit('R-03', 'BLOCKED', `${RULES['R-03']} Point bas projeté : ${formatEUR(lowAfter)}.`);
  } else if (lowAfter < 0) {
    if (mode === 'normal') hit('R-04', 'DELAY', `${RULES['R-04']} Point bas projeté : ${formatEUR(lowAfter)}.`);
    else hit('R-04', 'BLOCKED', `${RULES['R-04']} Point bas projeté : ${formatEUR(lowAfter)}.`);
    if (b.nextIncome) alternatives.push(`Reporter après le prochain revenu (${b.nextIncome})`);
  }

  if (envRemaining !== null && req.amount > envRemaining) {
    hit('R-06', mode === 'normal' ? 'CONDITIONAL' : 'DELAY', `${RULES['R-06']} Reste ${formatEUR(envRemaining)} sur l’enveloppe « ${req.category} ».`);
    alternatives.push(`Ramener l’achat à ${formatEUR(envRemaining)} maximum`, 'Prélever la différence sur une autre enveloppe non essentielle (réaffectation journalisée)');
  } else if (envRemaining === null && !essentialCategory && s.envelopes.length > 0) {
    hit('R-06', 'CONDITIONAL', `Aucune enveloppe n’est prévue pour « ${req.category} » : la dépense n’est pas budgétée.`);
  }

  const threshold = s.profile.coolingOffThreshold;
  if (annualCost >= threshold && !req.waitedCoolingOff) {
    hit('R-07', 'DELAY', `${RULES['R-07']} (${s.profile.coolingOffHours} h, seuil ${formatEUR(threshold)}).`);
    alternatives.push('Comparer au moins 2 alternatives moins chères ou d’occasion', `Revenir dans ${s.profile.coolingOffHours} h et confirmer « délai respecté »`);
  }

  if (b.dailyBudget > 0 && daysOfBudget >= 3 && verdict === 'APPROVED') {
    hit('R-08', 'CONDITIONAL', `${RULES['R-08']} (${daysOfBudget} jours).`);
  } else if (b.dailyBudget === 0 && verdict === 'APPROVED') {
    hit('R-08', 'CONDITIONAL', 'Votre budget quotidien discrétionnaire est épuisé.');
  }

  if (s.debts.some(isCostlyDebt) && (req.urgency === 'desire' || req.category === 'loisirs' || req.category === 'shopping')) {
    hit('R-09', mode === 'strict' ? 'DELAY' : 'CONDITIONAL', RULES['R-09']);
    alternatives.push('Affecter ce montant au remboursement anticipé de la dette la plus chère');
  }

  if (recurring) {
    ruleIds.push('R-10');
    reasons.push(`${RULES['R-10']} Coût annuel : ${formatEUR(annualCost)}.`);
  }

  return finalize();

  function finalize(): FirewallResult {
    const consequences: string[] = [];
    consequences.push(`Solde point bas avant le prochain revenu : ${formatEUR(lowAfter)}.`);
    if (Number.isFinite(daysOfBudget)) consequences.push(`Équivaut à ${daysOfBudget} jour(s) de budget discrétionnaire.`);
    consequences.push(`Coût d’opportunité : ${formatEUR(oc, { decimals: false })} dans ${opportunityYears} ans si ce montant était investi (hypothèse ${OPPORTUNITY_REAL_RETURN * 100} % réel/an, non garanti).`);
    if (recurring) consequences.push(`Coût annuel : ${formatEUR(annualCost)}.`);
    let delayUntil: ISODate | undefined;
    if (verdict === 'DELAY') {
      const cooling = ruleIds.includes('R-07') ? addDays(today, Math.ceil(s.profile.coolingOffHours / 24)) : today;
      const payday = ruleIds.includes('R-04') || ruleIds.includes('R-06') ? (b.nextIncome ?? today) : today;
      delayUntil = cooling > payday ? cooling : payday;
      if (delayUntil === today) delayUntil = addDays(today, 1);
    }
    if (verdict === 'APPROVED' && reasons.length === 0) reasons.push('Compatible avec la trésorerie, l’enveloppe et vos objectifs.');
    return {
      verdict,
      ruleIds,
      reasons,
      maxAcceptable: Math.max(0, Math.floor(maxAcceptable)),
      consequences,
      alternatives: [...new Set(alternatives)],
      annualCost,
      opportunityCost: oc,
      opportunityYears,
      delayUntil,
      budgetBefore: b,
      lowPointAfter: lowAfter,
      daysOfBudget,
    };
  }
}
