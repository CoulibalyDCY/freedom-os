import { useMemo } from 'react';
import { useFS } from '../store';
import { Bar, Card, LineChart, Money, Stat, cx } from '../components';
import { runAgents, morningBriefing } from '../../engine/agents';
import { projectBalance, lowPoint } from '../../engine/cashflow';
import { monthsToAge, requiredMonthlyContribution } from '../../engine/wealth';
import { formatEUR } from '../../engine/util';
import { upcomingReminders } from '../../engine/reminders';
import type { Page } from '../App';

export function CommandCenter({ go }: { go: (p: Page) => void }) {
  const { state, today } = useFS();
  const report = useMemo(() => runAgents(state, today), [state, today]);
  const brief = useMemo(() => morningBriefing(state, today), [state, today]);
  const c = report.context;
  const b = c.budget;
  const proj = useMemo(() => projectBalance(state, today, 45), [state, today]);
  const lo = lowPoint(proj);

  const months = monthsToAge(state.profile.birthYear, state.profile.targetAge, today);
  const required = months ? requiredMonthlyContribution(c.netWorth.net, state.profile.targetNetWorth, months) : null;
  const pace = required ? c.capacity / required : null;
  const risks = c.alerts.filter((a) => a.severity !== 'info');
  const rem = useMemo(() => upcomingReminders(state, today, 2), [state, today]);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Card title="1 · Aujourd’hui" className="xl:col-span-1">
          <Stat label="Je peux dépenser" value={<Money c={b.dailyBudget} />} tone={b.dailyBudget > 0 ? 'good' : 'bad'} hint={`Semaine : ${formatEUR(b.weeklyBudget)}`} />
          <button onClick={() => go('firewall')} className="mt-3 text-xs text-emerald-300 hover:underline">
            Vérifier un achat →
          </button>
        </Card>
        <Card title="2 · Épargne du mois" className="xl:col-span-1">
          <Stat label="Réellement possible" value={<Money c={Math.max(0, b.projectedMonthSavings)} />} tone={b.projectedMonthSavings >= b.savingsGoal ? 'good' : 'warn'} hint={<>Objectif <Money c={b.savingsGoal} /> · versé <Money c={b.savedThisMonth} /></>} />
        </Card>
        <Card title="3 · Trajectoire" className="xl:col-span-1">
          {pace === null ? (
            <Stat label="Objectif 1 M€ à 40 ans" value="—" hint="Renseignez votre année de naissance (Réglages)." />
          ) : (
            <Stat label={pace >= 1 ? 'En avance' : 'En retard'} value={`${Math.round(pace * 100)} %`} tone={pace >= 1 ? 'good' : pace >= 0.5 ? 'warn' : 'bad'} hint={<>du rythme requis ({formatEUR(required!, { decimals: false })}/mois)</>} />
          )}
        </Card>
        <Card title="4 · Risques" className="xl:col-span-1">
          <Stat label="À anticiper" value={risks.length} tone={risks.length ? 'bad' : 'good'} hint={risks[0]?.title ?? 'Aucun risque majeur détecté'} />
        </Card>
        <Card title="5 · Meilleure décision" className="md:col-span-2 xl:col-span-1">
          <p className="text-sm leading-snug text-ink-200">{report.bestDecision?.action ?? 'Rien d’urgent : suivez le plan.'}</p>
          <p className="mt-2 text-[11px] text-ink-400">{report.bestDecision?.detail}</p>
        </Card>
      </div>

      {rem.length > 0 && (
        <Card title="Rappels — aujourd’hui et demain" right={<button onClick={() => go('reminders')} className="text-xs text-emerald-300 hover:underline">Tout voir</button>}>
          <ul className="space-y-1.5 text-sm">
            {rem.slice(0, 5).map((r) => (
              <li key={r.id} className="flex gap-2">
                <span className={cx('w-20 shrink-0 text-xs', r.date <= today ? 'text-emerald-300' : 'text-ink-400')}>{r.date < today ? 'En retard' : r.date === today ? 'Aujourd’hui' : 'Demain'}</span>
                <span className="text-ink-200">{r.title}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Trésorerie projetée — 45 jours" subtitle="Hypothèse : dépenses variables lissées sur les enveloppes" className="lg:col-span-2" right={<span className={cx('text-xs', lo.balance < 0 ? 'text-rose-400' : 'text-ink-400')}>Point bas {formatEUR(lo.balance)} le {lo.date}</span>}>
          <LineChart series={[{ name: 'Solde', color: '#34d399', values: proj.map((p) => p.balance / 100) }]} labels={[proj[0].date, proj[proj.length - 1].date]} />
        </Card>
        <Card title="Financial Freedom Score" right={<button onClick={() => go('advisor')} className="text-xs text-emerald-300 hover:underline">Détail</button>}>
          <div className="flex items-baseline gap-2">
            <span className="text-5xl font-semibold tabular-nums tracking-tight">{c.score.total}</span>
            <span className="text-ink-400">/100</span>
          </div>
          <div className="mt-4 space-y-2.5">
            {c.score.components.map((s) => (
              <div key={s.key}>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-ink-400">{s.label}</span>
                  <span className="tabular-nums">
                    {s.points}/{s.max}
                  </span>
                </div>
                <Bar ratio={s.points / s.max} tone={s.points / s.max >= 0.7 ? 'good' : s.points / s.max >= 0.4 ? 'warn' : 'bad'} />
              </div>
            ))}
          </div>
          <p className="mt-3 text-[10px] text-ink-400">Indicateur interne de pilotage, pas une notation bancaire.</p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Briefing du matin">
          <ul className="space-y-2 text-sm">
            {brief.map((l, i) => (
              <li key={i} className="leading-snug text-ink-200">
                {l}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Alertes">
          {c.alerts.length === 0 ? (
            <p className="text-sm text-ink-400">Aucune alerte.</p>
          ) : (
            <ul className="space-y-2">
              {c.alerts.slice(0, 7).map((a) => (
                <li key={a.id} className="flex gap-2 text-sm">
                  <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', a.severity === 'critical' ? 'bg-rose-400' : a.severity === 'warning' ? 'bg-amber-300' : 'bg-sky-400')} />
                  <span>
                    <span className="text-ink-200">{a.title}</span> <span className="text-ink-400">— {a.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Card>
          <Stat label="Solde courant" value={<Money c={b.balance} />} hint={`Découvert autorisé ${formatEUR(b.overdraftLimit)}`} />
        </Card>
        <Card>
          <Stat label="Patrimoine net" value={<Money c={c.netWorth.net} decimals={false} />} hint={`Liquide ${formatEUR(c.netWorth.liquid, { decimals: false })}`} />
        </Card>
        <Card>
          <Stat label="Capacité d’épargne / mois" value={<Money c={c.capacity} decimals={false} />} hint="revenus − charges − enveloppes" />
        </Card>
        <Card>
          <Stat label="Prochain revenu" value={b.nextIncome ?? '—'} hint={`dans ${b.daysToPayday} j · obligations avant : ${formatEUR(b.obligationsBeforePayday)}`} />
        </Card>
      </div>
    </div>
  );
}
