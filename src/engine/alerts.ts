// Alertes prédictives et analyse comportementale (déterministes).

import type { Cents, FinancialState, ISODate } from './types';
import { budgetSnapshot, envelopeStatuses, lowPoint, projectBalance, scheduledEvents } from './cashflow';
import { addDays, formatEUR } from './util';

export type Severity = 'critical' | 'warning' | 'info';

export interface Alert {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
}

export interface BehaviorInsight {
  id: string;
  title: string;
  detail: string;
  monthlyImpact: Cents;
}

const outflows = (s: FinancialState, from: ISODate, to: ISODate) => s.transactions.filter((t) => t.amount < 0 && t.date > from && t.date <= to);

export function behaviorInsights(s: FinancialState, today: ISODate): BehaviorInsight[] {
  const out: BehaviorInsight[] = [];
  const last30 = outflows(s, addDays(today, -30), today);

  // Micro-transferts / micro-achats répétés (< 50 €) : signe de dépense fragmentée et peu contrôlée.
  const micro = last30.filter((t) => -t.amount < 5000 && t.category !== 'epargne');
  if (micro.length >= 10) {
    const total = micro.reduce((x, t) => x - t.amount, 0);
    out.push({ id: 'micro', title: `${micro.length} petites dépenses en 30 jours`, detail: `Total ${formatEUR(total)}. Les dépenses fragmentées échappent au contrôle : regroupez-les en un virement hebdomadaire fixe.`, monthlyImpact: total });
  }

  // Effet « jour de paie » : part des dépenses discrétionnaires dans les 3 jours suivant un revenu.
  const paydays = s.transactions.filter((t) => t.category === 'revenu' && t.amount > 0 && t.date > addDays(today, -60)).map((t) => t.date);
  if (paydays.length) {
    const disc = outflows(s, addDays(today, -60), today).filter((t) => ['loisirs', 'shopping', 'transfert_interne', 'famille', 'abonnements'].includes(t.category));
    const near = disc.filter((t) => paydays.some((p) => t.date >= p && t.date <= addDays(p, 3)));
    const share = disc.length ? near.reduce((x, t) => x - t.amount, 0) / disc.reduce((x, t) => x - t.amount, 0) : 0;
    if (share > 0.35) out.push({ id: 'payday', title: 'Dépenses concentrées après la paie', detail: `${Math.round(share * 100)} % des dépenses discrétionnaires dans les 3 jours suivant le salaire. Virez l’épargne AVANT de dépenser.`, monthlyImpact: 0 });
  }

  // Abonnements : même libellé, montant proche, au moins 2 mois distincts.
  const groups = new Map<string, { months: Set<string>; amounts: number[] }>();
  for (const t of outflows(s, addDays(today, -95), today)) {
    const key = t.label.toLowerCase().replace(/[0-9]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 28);
    const g = groups.get(key) ?? { months: new Set(), amounts: [] };
    g.months.add(t.date.slice(0, 7));
    g.amounts.push(-t.amount);
    groups.set(key, g);
  }
  for (const [label, g] of groups) {
    if (g.months.size >= 2 && g.amounts.length <= g.months.size * 2) {
      const avg = g.amounts.reduce((a, b) => a + b, 0) / g.amounts.length;
      if (avg < 6000 && Math.max(...g.amounts) - Math.min(...g.amounts) <= avg * 0.15) out.push({ id: `sub_${label}`, title: `Abonnement probable : ${label}`, detail: `≈ ${formatEUR(Math.round(avg))} / mois sur ${g.months.size} mois. Toujours utile ?`, monthlyImpact: Math.round(avg) });
    }
  }

  // Inflation du train de vie : dépenses variables 30 derniers jours vs 30 précédents.
  const prev30 = outflows(s, addDays(today, -60), addDays(today, -30));
  const variable = (xs: typeof last30) => xs.filter((t) => !['logement', 'credit', 'impots', 'epargne'].includes(t.category)).reduce((x, t) => x - t.amount, 0);
  const v1 = variable(last30);
  const v0 = variable(prev30);
  if (v0 > 0 && v1 > v0 * 1.15) out.push({ id: 'inflation', title: 'Hausse des dépenses variables', detail: `+${Math.round((v1 / v0 - 1) * 100)} % sur 30 jours (${formatEUR(v0)} → ${formatEUR(v1)}).`, monthlyImpact: v1 - v0 });

  return out;
}

export function computeAlerts(s: FinancialState, today: ISODate): Alert[] {
  const a: Alert[] = [];
  const b = budgetSnapshot(s, today);
  const proj = projectBalance(s, today, 30);
  const lo = lowPoint(proj);

  if (b.balance < -b.overdraftLimit) a.push({ id: 'over_limit', severity: 'critical', title: 'Découvert autorisé dépassé', detail: `Solde ${formatEUR(b.balance)} pour une autorisation de ${formatEUR(b.overdraftLimit)}. Risque de rejets et de commissions.` });
  else if (b.balance < 0) a.push({ id: 'overdraft', severity: 'warning', title: 'Compte à découvert', detail: `Solde ${formatEUR(b.balance)}. Chaque jour coûte des agios (≈ 20-23 % annuel) et peut générer des commissions d’intervention.` });

  if (lo.balance < -b.overdraftLimit) a.push({ id: 'proj_limit', severity: 'critical', title: 'Dépassement du découvert prévu', detail: `Point bas projeté ${formatEUR(lo.balance)} le ${lo.date}. Agissez avant cette date.` });
  else if (lo.balance < 0 && b.balance >= 0) a.push({ id: 'proj_overdraft', severity: 'warning', title: 'Risque de découvert', detail: `Point bas projeté ${formatEUR(lo.balance)} le ${lo.date}.` });

  for (const e of envelopeStatuses(s, today)) {
    if (e.ratio >= 1) a.push({ id: `env_${e.category}`, severity: 'warning', title: `Enveloppe « ${e.category} » dépassée`, detail: `${formatEUR(e.spent)} dépensés pour ${formatEUR(e.limit)}.` });
    else if (e.ratio >= 0.8) a.push({ id: `env_${e.category}`, severity: 'info', title: `Enveloppe « ${e.category} » à ${Math.round(e.ratio * 100)} %`, detail: `Reste ${formatEUR(e.remaining)}.` });
  }

  const big = scheduledEvents(s, today, addDays(today, 7)).filter((e) => e.kind === 'obligation' && -e.amount >= 10000);
  for (const e of big) a.push({ id: `due_${e.label}_${e.date}`, severity: 'info', title: `Échéance le ${e.date}`, detail: `${e.label} : ${formatEUR(-e.amount)}.` });

  if (b.unallocated < 0) a.push({ id: 'plan', severity: 'warning', title: 'Plan mensuel non finançable', detail: `Il manque ${formatEUR(-b.unallocated)} : revenus < obligations + enveloppes + objectif d’épargne.` });

  const rank = { critical: 0, warning: 1, info: 2 };
  return a.sort((x, y) => rank[x.severity] - rank[y.severity]);
}
