// Architecture multi-agents : 6 agents spécialisés + un arbitre CFO partagent un référentiel commun (SharedContext).
// Les décisions critiques reposent sur des règles déterministes ; aucun agent n'invente de solde ni de transaction.
// Les recommandations sont calculées par règles ; une couche LLM (phase 2) pourra les reformuler,
// jamais modifier les montants ni les décisions.

import type { Cents, FinancialState, ISODate } from './types';
import { budgetSnapshot, monthlyIncome, monthlyObligations, type BudgetSnapshot } from './cashflow';
import { avalancheOrder, earlyRepayment, isCostlyDebt, monthlyInterestCost } from './debt';
import { behaviorInsights, computeAlerts, type Alert, type BehaviorInsight } from './alerts';
import { freedomScore, type ScoreResult } from './score';
import { milestoneEtas, monthlySavingsCapacity, netWorth, type NetWorth } from './wealth';
import { addDays, daysBetween, formatEUR } from './util';
import { weekStatus, staleAccounts, delayedIncomes } from './weekly';
import { transactionAlerts } from './txintel';

export type AgentId = 'cfo' | 'cashflow' | 'budget' | 'transactions' | 'debt' | 'wealth' | 'auditor';

export const AGENTS: Record<AgentId, { name: string; role: string }> = {
  cfo: { name: 'CFO (arbitre)', role: 'Arbitre les recommandations : sécurité > dette > budget > patrimoine.' },
  cashflow: { name: 'Cash Flow Agent', role: 'Surveille et anticipe la trésorerie (7, 30, 90, 365 jours).' },
  budget: { name: 'Budget Guardian Agent', role: 'Calcule et protège l’enveloppe hebdomadaire.' },
  transactions: { name: 'Transaction Intelligence Agent', role: 'Collecte, catégorise, rapproche et détecte les anomalies.' },
  debt: { name: 'Debt Management Agent', role: 'Surveille l’endettement et les échéances.' },
  wealth: { name: 'Wealth Builder Agent', role: 'Suit l’épargne, l’allocation du surplus et la trajectoire patrimoniale.' },
  auditor: { name: 'Financial Auditor Agent', role: 'Contrôle la cohérence des données et audite les décisions.' },
};

export interface Recommendation {
  agent: AgentId;
  priority: number; // 0 = la plus haute
  title: string;
  detail: string;
  action: string;
}

export interface SharedContext {
  today: ISODate;
  budget: BudgetSnapshot;
  alerts: Alert[];
  behavior: BehaviorInsight[];
  score: ScoreResult;
  netWorth: NetWorth;
  capacity: Cents;
  emergencyFund: Cents;
  essentialMonthly: Cents;
}

export function buildContext(s: FinancialState, today: ISODate): SharedContext {
  const essentialMonthly = monthlyObligations(s, today) + s.envelopes.filter((e) => e.essential).reduce((t, e) => t + e.monthlyLimit, 0);
  return {
    today,
    budget: budgetSnapshot(s, today),
    alerts: computeAlerts(s, today),
    behavior: behaviorInsights(s, today),
    score: freedomScore(s, today),
    netWorth: netWorth(s),
    capacity: monthlySavingsCapacity(s, today),
    emergencyFund: s.accounts.filter((a) => a.type === 'savings').reduce((t, a) => t + a.balance, 0),
    essentialMonthly,
  };
}

function riskAgent(s: FinancialState, c: SharedContext): Recommendation[] {
  const r: Recommendation[] = [];
  for (const a of c.alerts.filter((x) => x.severity === 'critical')) r.push({ agent: 'cashflow', priority: 0, title: a.title, detail: a.detail, action: 'Rapatrier immédiatement les liquidités disponibles sur le compte courant ou contacter la banque.' });
  if (c.budget.balance < 0) r.push({ agent: 'cashflow', priority: 1, title: 'Sortir du découvert', detail: `Solde ${formatEUR(c.budget.balance)}.`, action: 'Suspendre toute dépense discrétionnaire jusqu’au retour en positif.' });
  const months = c.essentialMonthly > 0 ? c.emergencyFund / c.essentialMonthly : 0;
  if (months < 1) r.push({ agent: 'cashflow', priority: 2, title: 'Aucun coussin de sécurité', detail: `Fonds : ${formatEUR(c.emergencyFund)} (${months.toFixed(1)} mois). Une perte de revenu ou une panne mettrait le compte en difficulté immédiate.`, action: `Objectif intermédiaire : ${formatEUR(c.essentialMonthly)} (1 mois de dépenses essentielles).` });
  const income = monthlyIncome(s);
  if (income > 0 && s.incomes.length === 1) r.push({ agent: 'cashflow', priority: 6, title: 'Revenu unique', detail: '100 % des revenus dépendent d’une seule source.', action: 'À moyen terme : développer une source de revenu complémentaire (compétences IA, missions).' });
  return r;
}

function budgetAgent(_s: FinancialState, c: SharedContext): Recommendation[] {
  const r: Recommendation[] = [];
  for (const a of c.alerts.filter((x) => x.id.startsWith('env_') && x.severity === 'warning')) r.push({ agent: 'budget', priority: 3, title: a.title, detail: a.detail, action: 'Geler cette enveloppe jusqu’à la fin du mois.' });
  if (c.budget.unallocated < 0) r.push({ agent: 'budget', priority: 2, title: 'Budget déséquilibré', detail: `Déficit planifié de ${formatEUR(-c.budget.unallocated)} / mois.`, action: 'Réduire les enveloppes non essentielles ou l’objectif d’épargne temporairement.' });
  r.push({ agent: 'budget', priority: 8, title: `Budget du jour : ${formatEUR(c.budget.dailyBudget)}`, detail: `Semaine : ${formatEUR(c.budget.weeklyBudget)}. Prochain revenu : ${c.budget.nextIncome ?? 'inconnu'}.`, action: 'Consulter le Firewall avant tout achat non prévu.' });
  return r;
}

function guardianAgent(s: FinancialState, c: SharedContext): Recommendation[] {
  const w = weekStatus(s, { date: c.today, time: '12:00' });
  const r: Recommendation[] = [{ agent: 'budget', priority: w.envelope === 0 || w.level === 'over' ? 1 : 3, title: `Enveloppe de la semaine : ${formatEUR(w.envelope)} (reste ${formatEUR(w.remaining)})`, detail: w.message, action: w.envelope === 0 ? 'Dépenses essentielles uniquement jusqu’à lundi 07:00.' : `Ne pas dépasser ${formatEUR(w.todayMax)} aujourd’hui.` }];
  return r;
}

function transactionAgent(s: FinancialState, c: SharedContext): Recommendation[] {
  return transactionAlerts(s, c.today).slice(0, 6).map((a) => ({ agent: 'transactions' as const, priority: a.severity === 'critical' ? 2 : a.severity === 'warning' ? 4 : 6, title: a.title, detail: a.detail, action: a.kind === 'duplicate' ? 'Vérifier et supprimer le doublon dans Transactions.' : a.kind === 'subscription' ? 'Résilier ou déclarer cet abonnement.' : a.kind === 'debt' ? 'Ne plus recourir au crédit ; inscrire la nouvelle échéance dans les charges.' : a.kind === 'untracked' ? 'Importer les relevés des comptes secondaires.' : 'Identifier le déclencheur et fixer une règle.' }));
}

function auditorAgent(s: FinancialState, c: SharedContext): Recommendation[] {
  const r: Recommendation[] = [];
  for (const a of staleAccounts(s, c.today)) r.push({ agent: 'auditor', priority: 3, title: `Solde non actualisé : ${a.name}`, detail: `Dernière mise à jour le ${a.asOf} (${daysBetween(a.asOf, c.today)} jours).`, action: 'Saisir le solde réel : les décisions du Firewall en dépendent.' });
  for (const d of delayedIncomes(s, c.today)) r.push({ agent: 'auditor', priority: 1, title: `Incohérence : salaire attendu le ${d.expected} non constaté`, detail: d.label, action: 'Vérifier le versement ou corriger la date de paie.' });
  const assumptions = [...s.incomes, ...s.obligations, ...s.debts, ...s.accounts].filter((x) => x.status === 'assumption').length;
  if (assumptions) r.push({ agent: 'auditor', priority: 7, title: `${assumptions} donnée(s) sont des hypothèses`, detail: 'Les projections qui en dépendent sont indicatives.', action: 'Remplacer chaque hypothèse par une donnée vérifiée dès que possible.' });
  const derog = s.derogations.filter((d) => d.status === 'confirmed' && d.createdAt.slice(0, 10) > addDays(c.today, -30));
  if (derog.length) r.push({ agent: 'auditor', priority: 5, title: `${derog.length} dérogation(s) au Firewall en 30 jours`, detail: derog.map((d) => `${d.merchant} ${formatEUR(d.amount)}`).join(', '), action: 'Chaque dérogation doit rester exceptionnelle.' });
  if (s.profile.countTransfersAsSpending) r.push({ agent: 'auditor', priority: 8, title: 'Virements internes comptés comme dépenses', detail: 'Règle anti-contournement active tant que les comptes secondaires ne sont pas importés.', action: 'Désactiver la règle seulement quand les dépenses Revolut / Sumeria sont importées.' });
  return r;
}

function debtAgent(s: FinancialState): Recommendation[] {
  const r: Recommendation[] = [];
  const order = avalancheOrder(s.debts);
  const costly = order.filter(isCostlyDebt);
  if (costly.length) {
    const d = costly[0];
    const sim = earlyRepayment(d, Math.min(d.principal, 50000));
    r.push({
      agent: 'debt',
      priority: 3,
      title: `Priorité : ${d.label} (${d.annualRate} %)`,
      detail: `Coût ≈ ${formatEUR(monthlyInterestCost(d))} d’intérêts / mois. Rembourser ${formatEUR(sim.amount)} par anticipation économise ≈ ${formatEUR(sim.interestSaved)} et ${sim.monthsSaved} mois.`,
      action: 'Affecter tout surplus à cette dette avant d’investir (rendement garanti = son taux). Vérifier les éventuelles indemnités de remboursement anticipé.',
    });
  }
  r.push({ agent: 'debt', priority: 4, title: 'Règle : aucun nouveau crédit à la consommation', detail: 'Crédits instantanés, paiements fractionnés et découvert financent la consommation au prix de 15-25 % par an.', action: 'Le Firewall bloque automatiquement les paiements à crédit non essentiels (R-02).' });
  return r;
}

function wealthAgent(_s: FinancialState, c: SharedContext): Recommendation[] {
  const eta = milestoneEtas(c.netWorth.net, Math.max(0, c.capacity));
  const first = eta.find((e) => e.months.central !== 0);
  const r: Recommendation[] = [];
  if (first) {
    const m = first.months.central;
    r.push({ agent: 'wealth', priority: 7, title: `Prochain palier : ${formatEUR(first.target, { decimals: false })}`, detail: m === null ? 'Non atteignable avec la capacité d’épargne actuelle.' : `≈ ${Math.ceil(m / 12)} an(s) en scénario central (${formatEUR(c.capacity, { decimals: false })} / mois, 3,5 % réel).`, action: 'Chaque 100 € d’épargne mensuelle supplémentaire raccourcit la trajectoire.' });
  }
  return r;
}

function behaviorAgent(_s: FinancialState, c: SharedContext): Recommendation[] {
  return c.behavior.map((b) => ({ agent: 'transactions' as const, priority: b.id === 'micro' ? 4 : 6, title: b.title, detail: b.detail, action: b.id === 'micro' ? 'Un virement hebdomadaire unique vers le compte de dépenses.' : b.id.startsWith('sub_') ? 'Résilier si non utilisé dans les 30 derniers jours.' : 'Identifier le déclencheur et fixer une règle.' }));
}

function allocationAgent(s: FinancialState, c: SharedContext): Recommendation[] {
  const surplus = Math.max(0, c.capacity);
  const costly = avalancheOrder(s.debts).filter(isCostlyDebt);
  const oneMonth = c.essentialMonthly;
  const fullFund = c.essentialMonthly * s.profile.emergencyFundMonths;
  let step: string;
  if (c.budget.balance < 0) step = `1) Combler le découvert (${formatEUR(-c.budget.balance)}).`;
  else if (c.emergencyFund < oneMonth) step = `1) Fonds de sécurité jusqu’à 1 mois (${formatEUR(oneMonth)}).`;
  else if (costly.length) step = `1) Rembourser « ${costly[0].label} » (${costly[0].annualRate} %).`;
  else if (c.emergencyFund < fullFund) step = `1) Compléter le fonds de sécurité à ${s.profile.emergencyFundMonths} mois (${formatEUR(fullFund)}).`;
  else step = '1) Investir à long terme (diversifié, frais bas) et dans vos compétences.';
  return [{ agent: 'wealth', priority: 5, title: `Allocation du surplus (${formatEUR(surplus)} / mois)`, detail: `Ordre : découvert → 1 mois de sécurité → dettes > 8 % → fonds complet → investissement & capital humain. Étape actuelle : ${step}`, action: 'Formation : financer uniquement via une enveloppe dédiée, avec retour attendu explicite (augmentation, mission).' }];
}

export interface AgentReport {
  recommendations: Recommendation[];
  bestDecision: Recommendation | null;
  context: SharedContext;
}

/** CFO : agrège, déduplique et arbitre selon la hiérarchie sécurité > dette > budget > allocation > patrimoine. */
export function runAgents(s: FinancialState, today: ISODate): AgentReport {
  const c = buildContext(s, today);
  const all = [...riskAgent(s, c), ...guardianAgent(s, c), ...budgetAgent(s, c), ...transactionAgent(s, c), ...debtAgent(s), ...behaviorAgent(s, c), ...allocationAgent(s, c), ...wealthAgent(s, c), ...auditorAgent(s, c)];
  const seen = new Set<string>();
  const recs = all.filter((r) => (seen.has(r.title) ? false : (seen.add(r.title), true))).sort((a, b) => a.priority - b.priority);
  const best = recs.find((r) => r.priority < 8) ?? null;
  const cfo: Recommendation | null = best ? { agent: 'cfo', priority: -1, title: `Décision du jour : ${best.action}`, detail: `Arbitrage CFO à partir de ${AGENTS[best.agent].name} — ${best.title}.`, action: best.action } : null;
  return { recommendations: cfo ? [cfo, ...recs] : recs, bestDecision: cfo, context: c };
}

export function morningBriefing(s: FinancialState, today: ISODate): string[] {
  const { context: c, bestDecision } = runAgents(s, today);
  const lines = [
    `Budget disponible aujourd’hui : ${formatEUR(c.budget.dailyBudget)} (semaine : ${formatEUR(c.budget.weeklyBudget)}).`,
    `Solde courant : ${formatEUR(c.budget.balance)} — obligations avant le prochain revenu : ${formatEUR(c.budget.obligationsBeforePayday)}.`,
    `Prochain revenu : ${c.budget.nextIncome ?? 'non renseigné'}. Score Freedom : ${c.score.total}/100.`,
  ];
  for (const a of c.alerts.filter((x) => x.severity !== 'info').slice(0, 3)) lines.push(`⚠ ${a.title} — ${a.detail}`);
  if (bestDecision) lines.push(`▶ ${bestDecision.title}`);
  return lines;
}

export function weeklyReview(s: FinancialState, today: ISODate): { summary: string[]; plan: string[] } {
  const { context: c, recommendations } = runAgents(s, today);
  const weekAgo = new Date(Date.parse(today) - 7 * 86400000).toISOString().slice(0, 10);
  const spent = s.transactions.filter((t) => t.amount < 0 && t.date > weekAgo && t.date <= today && t.category !== 'epargne').reduce((x, t) => x - t.amount, 0);
  const overrides = s.decisions.filter((d) => d.overridden && d.at.slice(0, 10) > weekAgo).length;
  return {
    summary: [`Dépensé sur 7 jours : ${formatEUR(spent)}.`, `Dérogations au Firewall : ${overrides}.`, `Score : ${c.score.total}/100.`, `Alertes actives : ${c.alerts.length}.`],
    plan: recommendations.filter((r) => r.agent !== 'cfo').slice(0, 4).map((r) => r.action),
  };
}
