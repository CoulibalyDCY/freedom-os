// Rapport hebdomadaire (dimanche 23:55) et intelligence prédictive.

import type { Cents, FinancialState, ISODate, Transaction } from './types';
import { budgetSnapshot, checkingBalance, lowPoint, monthlyDebtService, monthlyIncome, projectBalance } from './cashflow';
import { netWorth } from './wealth';
import { VITAL_CATEGORIES } from './guard';
import { transactionAlerts } from './txintel';
import { computeWeeklyEnvelope, countsInEnvelope, cycleIdOf, cycleClosed, cycleSpent, cycleTransactions, delayedIncomes, effectiveEnvelope, reportDate, staleAccounts, weekStatus } from './weekly';
import { addDays, daysBetween, formatEUR } from './util';

const AVOIDABLE = ['loisirs', 'shopping', 'abonnements', 'voyage'];

export interface WeeklyReport {
  weekId: ISODate;
  reportAt: string;
  closed: boolean;
  /** null : cycle antérieur à l'utilisation de l'app, enveloppe inconnue (pas de jugement sur cette semaine). */
  envelope: Cents | null;
  spent: Cents;
  gap: Cents | null; // positif = économie, négatif = dépassement
  essential: Cents;
  nonEssential: Cents;
  saved: Cents;
  avoidable: Cents;
  avoidableItems: { label: string; amount: Cents; reason: string }[];
  netWorthStart: Cents | null;
  netWorthNow: Cents;
  disciplineScore: number;
  errors: string[];
  actions: string[];
  nextEnvelope: Cents;
  nextBasis: string[];
  allocation: string;
  transactions: Transaction[];
}

export function weeklyReport(s: FinancialState, weekId: ISODate, now: { date: ISODate; time: string }): WeeklyReport {
  const eff = effectiveEnvelope(s, weekId, now.date);
  const frozen = eff.frozen;
  const isCurrent = cycleIdOf(now.date, now.time) === weekId;
  const envelope = frozen || isCurrent ? eff.amount : null;
  const txs = cycleTransactions(s, weekId);
  const counted = txs.filter((t) => countsInEnvelope(s, t));
  const spent = cycleSpent(s, weekId);
  const out = (xs: Transaction[]) => xs.reduce((a, t) => a - t.amount, 0);
  const essential = Math.max(0, out(counted.filter((t) => VITAL_CATEGORIES.includes(t.category))));
  const nonEssential = Math.max(0, spent - essential);
  const gap = envelope === null ? null : envelope - spent;
  const alerts = transactionAlerts(s, reportDate(weekId), 7).filter((a) => a.txIds.some((id) => txs.some((t) => t.id === id)));

  const avoidableItems: WeeklyReport['avoidableItems'] = [];
  for (const t of counted.filter((x) => x.amount < 0)) {
    if (AVOIDABLE.includes(t.category)) avoidableItems.push({ label: t.label, amount: -t.amount, reason: `non essentiel (${t.category})` });
    else if (t.category === 'banque') avoidableItems.push({ label: t.label, amount: -t.amount, reason: 'frais bancaire' });
    else if (alerts.some((a) => a.kind === 'impulse' && a.txIds.includes(t.id))) avoidableItems.push({ label: t.label, amount: -t.amount, reason: 'achat impulsif probable' });
  }
  const avoidable = avoidableItems.reduce((a, x) => a + x.amount, 0);

  const errors: string[] = [];
  const actions: string[] = [];
  let score = 100;
  if (envelope === null) actions.push('Semaine antérieure à l’ouverture des cycles dans l’app : enveloppe inconnue, dépenses affichées pour information.');
  if (gap !== null && envelope !== null && gap < 0) {
    errors.push(envelope === 0 ? `${formatEUR(spent)} dépensés alors que l’enveloppe était à 0 €.` : `Enveloppe dépassée de ${formatEUR(-gap)}.`);
    score -= envelope > 0 ? Math.min(50, Math.round((-gap / envelope) * 50)) : Math.min(50, Math.ceil(spent / 1000) * 5);
    actions.push(`Le dépassement de ${formatEUR(-gap)} est déduit de l’enveloppe de la semaine suivante.`);
  }
  const debt = alerts.filter((a) => a.kind === 'debt');
  if (debt.length) {
    errors.push(`${debt.length} nouvel(s) endettement(s) : ${debt.map((a) => a.title.replace('Nouvel endettement : ', '')).join(', ')}.`);
    score -= 20 * debt.length;
    actions.push('Aucun nouveau crédit : rembourser d’abord, financer ensuite par l’épargne.');
  }
  const impulses = alerts.filter((a) => a.kind === 'impulse');
  if (impulses.length) {
    errors.push(`${impulses.length} signal(aux) d’achat impulsif.`);
    score -= Math.min(15, 5 * impulses.length);
    actions.push('Passer chaque achat non prévu par « Puis-je me permettre cet achat ? » avant de payer.');
  }
  const fees = counted.filter((t) => t.category === 'banque' && t.amount < 0);
  if (fees.length) {
    errors.push(`Frais bancaires : ${formatEUR(out(fees))}.`);
    score -= 5;
    actions.push('Rester au-dessus de 0 € pour supprimer agios et commissions.');
  }
  const derog = s.derogations.filter((d) => d.status === 'confirmed' && d.createdAt.slice(0, 10) >= weekId && d.createdAt.slice(0, 10) < addDays(weekId, 7));
  if (derog.length) {
    errors.push(`${derog.length} dérogation(s) au Firewall.`);
    score -= 5 * derog.length;
  }
  if (s.profile.countTransfersAsSpending && txs.some((t) => t.category === 'transfert_interne' && t.amount < 0)) actions.push('Importer les relevés des comptes secondaires (Revolut, Sumeria) pour remplacer les virements internes par les vraies dépenses.');
  if (!errors.length && envelope !== null) actions.push('Semaine maîtrisée : reconduire les mêmes règles.');

  const saved = Math.max(0, gap ?? 0);
  const balance = checkingBalance(s);
  const livret = s.accounts.filter((a) => a.type === 'savings').reduce((t, a) => t + a.balance, 0);
  const allocation =
    saved === 0
      ? 'Aucune économie à affecter cette semaine.'
      : balance < 0
        ? `Affecter ${formatEUR(saved)} au comblement du découvert (priorité 1 du scénario).`
        : livret < s.profile.safetyFund
          ? `Virer ${formatEUR(saved)} vers le livret : fonds de sécurité ${formatEUR(livret)} / ${formatEUR(s.profile.safetyFund)} (priorité 2).`
          : `Virer ${formatEUR(saved)} vers l’épargne du mois (objectif ${formatEUR(s.profile.monthlySavingsGoal)}).`;

  const next = computeWeeklyEnvelope(s, addDays(weekId, 7), now.date > addDays(weekId, 7) ? addDays(weekId, 7) : now.date);
  const nextCarry = Math.max(0, -(gap ?? 0));
  const nextEnvelope = next.zeroReason ? 0 : Math.max(0, Math.floor((Math.min(next.planShare, next.cashShare) - nextCarry - next.horizonReduction) / 100) * 100);

  return {
    weekId,
    reportAt: `${reportDate(weekId)} 23:55`,
    closed: cycleClosed(weekId, now),
    envelope,
    spent,
    gap,
    essential,
    nonEssential,
    saved,
    avoidable,
    avoidableItems,
    netWorthStart: frozen?.netWorthStart ?? null,
    netWorthNow: netWorth(s).net,
    disciplineScore: Math.max(0, score),
    errors,
    actions,
    nextEnvelope,
    nextBasis: next.basis,
    allocation,
    transactions: txs,
  };
}

export type Confidence = 'élevée' | 'moyenne' | 'faible';

export interface Prediction {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  hypotheses: string;
  confidence: Confidence;
  action: string;
}

function confidence(s: FinancialState, today: ISODate): Confidence {
  const freshest = Math.min(...s.accounts.filter((a) => a.type === 'checking').map((a) => daysBetween(a.asOf, today)), 999);
  const lastTx = s.transactions.reduce((m, t) => (t.date > m ? t.date : m), '0000-00-00');
  const txAge = lastTx === '0000-00-00' ? 999 : daysBetween(lastTx, today);
  if (freshest <= 3 && txAge <= 7) return 'élevée';
  if (freshest <= 10) return 'moyenne';
  return 'faible';
}

export function predictions(s: FinancialState, now: { date: ISODate; time: string }): Prediction[] {
  const today = now.date;
  const conf = confidence(s, today);
  const out: Prediction[] = [];
  const week = weekStatus(s, now);
  const b = budgetSnapshot(s, today);
  const base = 'Charges et revenus déclarés, dépenses variables au niveau des enveloppes';

  if (week.drift) out.push({ id: 'drift', severity: 'warning', title: `Dérive : ${formatEUR(week.projectedSpend)} projetés pour une enveloppe de ${formatEUR(week.envelope)}`, hypotheses: 'Rythme moyen des jours écoulés prolongé jusqu’à dimanche.', confidence: s.transactions.length > 10 ? conf : 'faible', action: `Limiter à ${formatEUR(week.todayMax)} par jour jusqu’à dimanche.` });

  const toPay = lowPoint(projectBalance(s, today, Math.max(1, b.daysToPayday - 1)));
  if (toPay.balance < 0) out.push({ id: 'overdraft', severity: 'critical', title: `Découvert avant le prochain salaire : ${formatEUR(toPay.balance)} le ${toPay.date}`, hypotheses: `${base}. Solde de départ ${formatEUR(b.balance)}.`, confidence: conf, action: 'Zéro dépense non essentielle, reporter ce qui peut l’être après le salaire, rapatrier les soldes des comptes secondaires.' });

  for (const d of delayedIncomes(s, today)) out.push({ id: `late_${d.expected}`, severity: 'critical', title: `Salaire non constaté (attendu le ${d.expected})`, hypotheses: 'Opérations importées postérieures à la date prévue, sans entrée correspondante.', confidence: 'moyenne', action: 'Vérifier auprès de l’employeur ; enveloppe suspendue jusqu’à réception.' });

  if (s.profile.deliveryDate && s.profile.deliveryDate > today) {
    const days = daysBetween(today, s.profile.deliveryDate);
    const proj = projectBalance(s, today, days);
    const atDate = proj[proj.length - 1].balance;
    const livret = s.accounts.filter((a) => a.type === 'savings').reduce((t, a) => t + a.balance, 0);
    const total = atDate + livret;
    const ok = total >= s.profile.safetyFund;
    out.push({ id: 'delivery', severity: ok ? 'info' : 'warning', title: `${ok ? 'Trésorerie suffisante' : 'Trésorerie insuffisante'} à la date clé (${s.profile.deliveryDate}) : ≈ ${formatEUR(total, { decimals: false })}`, hypotheses: `${base} ; aucun frais d’installation, de copropriété ni de taxe foncière inclus. Réserve minimale ${formatEUR(s.profile.safetyFund, { decimals: false })}.`, confidence: 'moyenne', action: ok ? `Budget d’installation maximal ≈ ${formatEUR(Math.max(0, total - s.profile.safetyFund), { decimals: false })} sans entamer la réserve.` : 'Réduire les enveloppes ou décaler les dépenses d’installation.' });
  }

  const income = monthlyIncome(s);
  const subs = s.obligations.filter((o) => o.kind === 'subscription').reduce((t, o) => t + o.amount, 0);
  const undeclared = transactionAlerts(s, today, 100).filter((a) => a.kind === 'subscription');
  if (income > 0 && (subs > income * 0.05 || undeclared.length)) out.push({ id: 'subs', severity: 'info', title: `Abonnements : ${formatEUR(subs)} / mois déclarés${undeclared.length ? ` + ${undeclared.length} non déclaré(s)` : ''}`, hypotheses: 'Charges de type abonnement et prélèvements mensuels récurrents détectés.', confidence: 'élevée', action: 'Passer en revue chaque abonnement : usage sur les 30 derniers jours, sinon résiliation.' });

  const cycles = [1, 2, 3, 4].map((k) => addDays(week.weekId, -7 * k));
  const spends = cycles.map((w) => cycleSpent(s, w));
  const covered = cycles.filter((w) => cycleTransactions(s, w).length > 0).length;
  if (covered >= 2) {
    const avg = spends.reduce((a, x) => a + x, 0) / covered;
    const plan = computeWeeklyEnvelope(s, week.weekId, today).planShare;
    if (avg > plan * 1.1) out.push({ id: 'savings', severity: 'warning', title: `Capacité d’épargne en baisse : ≈ ${formatEUR(Math.round(((avg - plan) * 52) / 12), { decimals: false })} / mois manquants`, hypotheses: `Moyenne de ${formatEUR(Math.round(avg))} dépensés par semaine sur ${covered} semaines, pour un plan à ${formatEUR(plan)}.`, confidence: covered >= 4 ? conf : 'faible', action: 'Un seul virement fixe par semaine vers le compte de dépenses, au montant de l’enveloppe.' });
  }

  const ratio = income > 0 ? monthlyDebtService(s) / income : 0;
  const debts = transactionAlerts(s, today, 90).filter((a) => a.kind === 'debt');
  if (debts.length || ratio > 0.35) out.push({ id: 'debt', severity: debts.length ? 'warning' : 'info', title: debts.length ? `${debts.length} nouveau(x) crédit(s) en 90 jours` : `Taux d’effort crédits : ${Math.round(ratio * 100)} %`, hypotheses: `Mensualités déclarées ${formatEUR(monthlyDebtService(s))} pour ${formatEUR(income)} de revenus.`, confidence: 'élevée', action: 'Aucun nouveau crédit à la consommation ; tout surplus va d’abord à la sécurité, puis à la dette la plus chère.' });

  const recent = s.transactions.filter((t) => t.date > addDays(today, -30) && t.amount < 0);
  const transfers = recent.filter((t) => t.category === 'transfert_interne');
  if (transfers.length >= 10) out.push({ id: 'repeat_transfers', severity: 'warning', title: `${transfers.length} virements vers vos propres comptes en 30 jours`, hypotheses: 'Chaque virement correspond à des dépenses non visibles ici.', confidence: 'élevée', action: 'Remplacer par un virement hebdomadaire unique, du montant de l’enveloppe.' });
  const byMerchant = new Map<string, number>();
  for (const t of recent.filter((x) => ['loisirs', 'shopping', 'alimentation'].includes(x.category))) byMerchant.set(t.label, (byMerchant.get(t.label) ?? 0) + 1);
  for (const [m, n] of byMerchant) if (n >= 6) out.push({ id: `repeat_${m}`, severity: 'info', title: `${n} achats chez ${m} en 30 jours`, hypotheses: 'Fréquence d’achat élevée chez un même commerçant.', confidence: 'élevée', action: 'Fixer une limite (nombre ou montant) par semaine pour ce commerçant.' });

  if (staleAccounts(s, today).length) out.push({ id: 'stale', severity: 'warning', title: 'Prédictions dégradées : solde non actualisé', hypotheses: 'Le dernier solde saisi date de plus de 7 jours.', confidence: 'faible', action: 'Mettre à jour le solde du compte courant (Réglages ou Transactions).' });

  const r = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b2) => r[a.severity] - r[b2.severity]);
}

export type RiskLevel = 'CRITIQUE' | 'ÉLEVÉ' | 'MODÉRÉ' | 'FAIBLE';

export function riskLevel(s: FinancialState, today: ISODate): RiskLevel {
  const bal = checkingBalance(s);
  const lo = lowPoint(projectBalance(s, today, 30)).balance;
  const limit = budgetSnapshot(s, today).overdraftLimit;
  if (bal < 0 || lo < -limit || delayedIncomes(s, today).length) return 'CRITIQUE';
  if (lo < 0) return 'ÉLEVÉ';
  const livret = s.accounts.filter((a) => a.type === 'savings').reduce((t, a) => t + a.balance, 0);
  return livret < s.profile.safetyFund ? 'MODÉRÉ' : 'FAIBLE';
}
