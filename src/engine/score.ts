// Financial Freedom Score : indicateur interne de pilotage sur 100 (pas une notation bancaire).

import type { FinancialState, ISODate } from './types';
import { budgetSnapshot, envelopeStatuses, monthlyDebtService, monthlyIncome, monthlyObligations } from './cashflow';
import { isCostlyDebt } from './debt';
import { monthlySavingsCapacity, monthsToAge, netWorth, requiredMonthlyContribution } from './wealth';
import { clamp, formatEUR, monthStart } from './util';

export interface ScoreComponent {
  key: 'discipline' | 'epargne' | 'endettement' | 'liquidite' | 'croissance' | 'objectifs';
  label: string;
  points: number;
  max: number;
  explanation: string;
  action: string;
}

export interface ScoreResult {
  total: number;
  components: ScoreComponent[];
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function freedomScore(s: FinancialState, today: ISODate): ScoreResult {
  const b = budgetSnapshot(s, today);
  const income = monthlyIncome(s);
  const comps: ScoreComponent[] = [];

  // 1. Discipline budgétaire (20)
  const envs = envelopeStatuses(s, today);
  const totalLimit = envs.reduce((t, e) => t + e.limit, 0);
  const overspend = envs.reduce((t, e) => t + Math.max(0, e.spent - e.limit), 0);
  const overrides = s.decisions.filter((d) => d.overridden && d.at.slice(0, 10) >= monthStart(today)).length;
  let disc = totalLimit > 0 ? 20 * (1 - clamp(overspend / totalLimit, 0, 1)) : 10;
  disc -= Math.min(6, overrides * 2);
  if (b.balance < 0) disc -= 4;
  comps.push({
    key: 'discipline',
    label: 'Discipline budgétaire',
    points: r1(clamp(disc, 0, 20)),
    max: 20,
    explanation: `Dépassements d’enveloppes : ${formatEUR(overspend)}. Dérogations ce mois : ${overrides}. ${b.balance < 0 ? 'Compte à découvert (−4).' : ''}`.trim(),
    action: overspend > 0 ? 'Geler l’enveloppe la plus dépassée jusqu’à la fin du mois.' : 'Maintenir : un seul virement hebdomadaire vers le compte de dépenses.',
  });

  // 2. Taux d'épargne (20) — structurel : capacité / revenu. 20 % ou plus = score plein.
  const cap = monthlySavingsCapacity(s, today);
  const rate = income > 0 ? cap / income : 0;
  comps.push({
    key: 'epargne',
    label: 'Taux d’épargne',
    points: r1(20 * clamp(rate / 0.2, 0, 1)),
    max: 20,
    explanation: `Capacité d’épargne planifiée : ${formatEUR(cap)} / mois, soit ${(rate * 100).toFixed(1)} % du revenu (cible 20 %).`,
    action: rate < 0.2 ? `Réduire les enveloppes discrétionnaires de ${formatEUR(Math.max(0, Math.round(0.2 * income - cap)))} pour atteindre 20 %.` : 'Automatiser le virement d’épargne le jour du salaire.',
  });

  // 3. Maîtrise de l'endettement (20) — taux d'effort (mensualités / revenu) ≤ 15 % = plein, ≥ 40 % = 0.
  const service = monthlyDebtService(s);
  const dsr = income > 0 ? service / income : 1;
  let debtPts = 20 * clamp((0.4 - dsr) / 0.25, 0, 1);
  const costly = s.debts.filter(isCostlyDebt);
  debtPts -= Math.min(6, costly.length * 3);
  comps.push({
    key: 'endettement',
    label: 'Maîtrise de l’endettement',
    points: r1(clamp(debtPts, 0, 20)),
    max: 20,
    explanation: `Taux d’effort : ${(dsr * 100).toFixed(1)} % (${formatEUR(service)} / mois). Dettes coûteuses : ${costly.length} (−3 chacune).`,
    action: costly.length ? `Rembourser en priorité « ${[...costly].sort((a, b) => b.annualRate - a.annualRate)[0].label} » (méthode avalanche).` : 'Aucun nouveau crédit à la consommation.',
  });

  // 4. Liquidité & sécurité (15) — fonds de sécurité en mois de dépenses essentielles.
  const essentialMonthly = monthlyObligations(s, today) + s.envelopes.filter((e) => e.essential).reduce((t, e) => t + e.monthlyLimit, 0);
  const safety = s.accounts.filter((a) => a.type === 'savings').reduce((t, a) => t + a.balance, 0) + s.assets.filter((a) => a.liquid && a.kind === 'savings').reduce((t, a) => t + a.value, 0);
  const monthsCovered = essentialMonthly > 0 ? safety / essentialMonthly : 0;
  const target = s.profile.emergencyFundMonths;
  comps.push({
    key: 'liquidite',
    label: 'Liquidité et sécurité',
    points: r1(clamp(15 * clamp(monthsCovered / target, 0, 1) - (b.balance < 0 ? 3 : 0), 0, 15)),
    max: 15,
    explanation: `Fonds de sécurité : ${formatEUR(safety)}, soit ${monthsCovered.toFixed(1)} mois de dépenses essentielles (cible ${target} mois).`,
    action: monthsCovered < target ? `Constituer ${formatEUR(Math.max(0, Math.round(target * essentialMonthly - safety)))} sur un livret disponible.` : 'Fonds complet : orienter l’épargne vers l’investissement long terme.',
  });

  // 5. Croissance du patrimoine (15) — capacité réelle vs contribution requise pour l'objectif.
  const nw = netWorth(s);
  const months = monthsToAge(s.profile.birthYear, s.profile.targetAge, today);
  let growthPts = 7.5;
  let growthExpl = 'Année de naissance inconnue : objectif d’âge non évaluable (score neutre).';
  if (months !== null && months > 0) {
    const req = requiredMonthlyContribution(nw.net, s.profile.targetNetWorth, months);
    growthPts = req > 0 ? 15 * clamp(cap / req, 0, 1) : 15;
    growthExpl = `Pour ${formatEUR(s.profile.targetNetWorth, { decimals: false })} à ${s.profile.targetAge} ans : ${formatEUR(req, { decimals: false })} / mois requis (hypothèse 3,5 % réel), capacité actuelle ${formatEUR(cap, { decimals: false })}.`;
  }
  comps.push({
    key: 'croissance',
    label: 'Croissance du patrimoine',
    points: r1(growthPts),
    max: 15,
    explanation: growthExpl,
    action: 'Augmenter les revenus (négociation, compétences) reste le levier principal au-delà de la réduction des dépenses.',
  });

  // 6. Objectifs stratégiques (10) — épargne du mois effectuée + absence de dérogation.
  const goal = s.profile.monthlySavingsGoal;
  const goalPts = goal > 0 ? 6 * clamp(b.savedThisMonth / goal, 0, 1) : 3;
  const objPts = goalPts + Math.max(0, 4 - overrides * 2);
  comps.push({
    key: 'objectifs',
    label: 'Respect des objectifs',
    points: r1(clamp(objPts, 0, 10)),
    max: 10,
    explanation: `Épargne versée ce mois : ${formatEUR(b.savedThisMonth)} / objectif ${formatEUR(goal)}.`,
    action: b.savedThisMonth < goal ? 'Programmer le virement d’épargne restant dès réception du salaire.' : 'Objectif du mois atteint.',
  });

  return { total: Math.round(comps.reduce((t, c) => t + c.points, 0)), components: comps };
}
