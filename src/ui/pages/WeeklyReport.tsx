import { useMemo, useState } from 'react';
import { useFS } from '../store';
import { Card, Money, Stat, cx } from '../components';
import { weeklyReport } from '../../engine/report';
import { cycleIdOf, cycleTransactions } from '../../engine/weekly';
import { addDays, formatEUR } from '../../engine/util';

export function WeeklyReportPage() {
  const { state, now } = useFS();
  const current = cycleIdOf(now.date, now.time);
  const weeks = useMemo(() => {
    const out = [current];
    for (let k = 1; k <= 12; k++) {
      const w = addDays(current, -7 * k);
      if (cycleTransactions(state, w).length || state.weeklyCycles.some((c) => c.weekId === w)) out.push(w);
    }
    return out;
  }, [state, current]);
  const [week, setWeek] = useState(weeks[1] ?? current);
  const r = useMemo(() => weeklyReport(state, week, now), [state, week, now]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {weeks.map((w) => (
          <button key={w} onClick={() => setWeek(w)} className={cx('rounded-lg border px-2.5 py-1 text-xs', w === week ? 'border-emerald-400 text-emerald-300' : 'border-ink-700 text-ink-400')}>
            {w === current ? 'Semaine en cours' : `Sem. du ${w.slice(8)}/${w.slice(5, 7)}`}
          </button>
        ))}
      </div>
      <p className="text-xs text-ink-400">
        {r.closed ? `Rapport clos le ${r.reportAt} (Europe/Paris).` : `Aperçu provisoire : le rapport sera clos le ${r.reportAt}. Le nouveau cycle s’ouvre le lundi à 07:00.`}
        {r.envelope === null && ' Semaine antérieure aux cycles de l’app : enveloppe inconnue, pas d’évaluation.'}
      </p>

      <Card>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Budget initial" value={r.envelope === null ? '—' : <Money c={r.envelope} />} />
          <Stat label="Dépenses réelles" value={<Money c={r.spent} />} />
          <Stat label="Écart" value={r.gap === null ? '—' : <Money c={r.gap} sign />} tone={r.gap === null ? undefined : r.gap >= 0 ? 'good' : 'bad'} hint={r.gap === null ? 'non évalué' : r.gap >= 0 ? 'économie' : 'dépassement'} />
          <Stat label="Score de discipline" value={r.envelope === null ? '—' : `${r.disciplineScore}/100`} tone={r.envelope === null ? undefined : r.disciplineScore >= 80 ? 'good' : r.disciplineScore >= 50 ? 'warn' : 'bad'} />
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Répartition">
          <dl className="space-y-1.5 text-sm">
            <Row k="Dépenses essentielles" v={formatEUR(r.essential)} />
            <Row k="Dépenses non essentielles" v={formatEUR(r.nonEssential)} />
            <Row k="Économies réalisées" v={formatEUR(r.saved)} good />
            <Row k="Dépenses évitables" v={formatEUR(r.avoidable)} bad={r.avoidable > 0} />
            <Row k="Patrimoine net (début → maintenant)" v={`${r.netWorthStart === null ? '—' : formatEUR(r.netWorthStart, { decimals: false })} → ${formatEUR(r.netWorthNow, { decimals: false })}`} />
          </dl>
          {r.avoidableItems.length > 0 && (
            <ul className="mt-3 space-y-0.5 text-xs text-ink-400">
              {r.avoidableItems.slice(0, 10).map((x, i) => (
                <li key={i}>
                  {x.label} · {formatEUR(x.amount)} · {x.reason}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Affectation des économies">
          <p className="text-sm text-ink-200">{r.allocation}</p>
          <p className="mt-2 text-[11px] text-ink-400">Ordre du scénario : découvert → fonds de sécurité ({formatEUR(state.profile.safetyFund, { decimals: false })}) → épargne mensuelle → PER sous conditions. Freedom OS n’exécute aucun virement : c’est à vous de le faire.</p>
          <div className="mt-4 border-t border-ink-800 pt-3">
            <div className="text-xs text-ink-400">Proposition d’enveloppe pour la semaine suivante</div>
            <div className="text-2xl font-semibold tabular-nums">{formatEUR(r.nextEnvelope)}</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-ink-400">
              {r.nextBasis.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Erreurs commises">
          {r.errors.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-rose-200">
              {r.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-emerald-300">Aucune.</p>
          )}
        </Card>
        <Card title="Actions correctives">
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-200">
            {r.actions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title={`Transactions du cycle (${r.transactions.length})`}>
        <ul className="max-h-72 divide-y divide-ink-800 overflow-y-auto text-sm">
          {r.transactions.map((t) => (
            <li key={t.id} className="flex justify-between gap-2 py-1">
              <span className="truncate">
                <span className="text-xs text-ink-400">
                  {t.date}
                  {t.time ? ` ${t.time}` : ''}
                </span>{' '}
                {t.label} <span className="text-[10px] text-ink-400">{t.category}</span>
              </span>
              <Money c={t.amount} sign />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Row({ k, v, good, bad }: { k: string; v: string; good?: boolean; bad?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-400">{k}</dt>
      <dd className={cx('tabular-nums', good && 'text-emerald-300', bad && 'text-rose-300')}>{v}</dd>
    </div>
  );
}
