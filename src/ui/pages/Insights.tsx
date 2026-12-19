import { useMemo } from 'react';
import { useFS } from '../store';
import { Card, Money, Stat, cx } from '../components';
import { AGENTS, runAgents, weeklyReview } from '../../engine/agents';
import { behaviorInsights } from '../../engine/alerts';
import type { Category } from '../../engine/types';
import { formatEUR } from '../../engine/util';

export function Advisor() {
  const { state, today } = useFS();
  const r = useMemo(() => runAgents(state, today), [state, today]);
  const wk = useMemo(() => weeklyReview(state, today), [state, today]);
  return (
    <div className="space-y-4">
      {r.bestDecision && (
        <Card className="border-emerald-500/30">
          <div className="text-xs uppercase tracking-wider text-emerald-300">CFO Agent · arbitrage</div>
          <p className="mt-1 text-lg leading-snug">{r.bestDecision.action}</p>
          <p className="mt-1 text-sm text-ink-400">{r.bestDecision.detail}</p>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {(Object.keys(AGENTS) as (keyof typeof AGENTS)[])
          .filter((a) => a !== 'cfo')
          .map((a) => {
            const recs = r.recommendations.filter((x) => x.agent === a);
            return (
              <Card key={a} title={AGENTS[a].name} subtitle={AGENTS[a].role}>
                {recs.length === 0 ? (
                  <p className="text-sm text-ink-400">Rien à signaler.</p>
                ) : (
                  <ul className="space-y-3">
                    {recs.map((x, i) => (
                      <li key={i} className="text-sm">
                        <div className="font-medium text-ink-200">{x.title}</div>
                        <div className="text-ink-400">{x.detail}</div>
                        <div className="mt-0.5 text-emerald-300">→ {x.action}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Score — explications">
          <ul className="space-y-3 text-sm">
            {r.context.score.components.map((c) => (
              <li key={c.key}>
                <div className="flex justify-between">
                  <span className="font-medium">{c.label}</span>
                  <span className="tabular-nums">
                    {c.points}/{c.max}
                  </span>
                </div>
                <div className="text-ink-400">{c.explanation}</div>
                <div className="text-emerald-300">→ {c.action}</div>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Bilan hebdomadaire">
          <ul className="space-y-1 text-sm text-ink-200">
            {wk.summary.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
          <div className="mt-4 text-xs uppercase tracking-wider text-ink-400">Plan d’action de la semaine</div>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {wk.plan.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        </Card>
      </div>
      <p className="text-[11px] text-ink-400">Les agents sont des moteurs de règles déterministes et testés. Ils ne déplacent jamais d’argent et ne remplacent pas un conseiller agréé.</p>
    </div>
  );
}

export function Behavioral() {
  const { state, today } = useFS();
  const ins = useMemo(() => behaviorInsights(state, today), [state, today]);
  const byDow = useMemo(() => {
    const d = [0, 0, 0, 0, 0, 0, 0];
    for (const t of state.transactions) if (t.amount < 0 && !['logement', 'credit', 'impots', 'epargne'].includes(t.category)) d[new Date(t.date).getUTCDay()] -= t.amount;
    return d;
  }, [state.transactions]);
  const max = Math.max(1, ...byDow);
  const days = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  const overrides = state.decisions.filter((d) => d.overridden);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Habitudes détectées" className="lg:col-span-2">
          {ins.length === 0 ? (
            <p className="text-sm text-ink-400">Pas assez de transactions pour détecter des habitudes. Importez un CSV (Réglages).</p>
          ) : (
            <ul className="space-y-3">
              {ins.map((i) => (
                <li key={i.id} className="text-sm">
                  <div className="font-medium">{i.title}</div>
                  <div className="text-ink-400">{i.detail}</div>
                  {i.monthlyImpact > 0 && <div className="text-xs text-amber-300">Impact ≈ {formatEUR(i.monthlyImpact)} / mois · {formatEUR(i.monthlyImpact * 12)} / an</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Dérogations">
          <Stat label="Total" value={overrides.length} tone={overrides.length ? 'warn' : 'good'} />
          <ul className="mt-3 space-y-2 text-xs text-ink-400">
            {overrides.slice(0, 5).map((o) => (
              <li key={o.id}>
                {o.at.slice(0, 10)} · {formatEUR(o.request.amount)} — « {o.justification} »
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="Dépenses variables par jour de la semaine">
        <div className="flex h-40 items-end gap-3">
          {byDow.map((v, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1">
              <div className="w-full rounded-t bg-emerald-400/70" style={{ height: `${(v / max) * 100}%` }} title={formatEUR(v)} />
              <span className="text-[11px] text-ink-400">{days[i]}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export function Reports() {
  const { state } = useFS();
  const months = useMemo(() => {
    const m = new Map<string, { in: number; out: number; cats: Map<Category, number> }>();
    for (const t of state.transactions) {
      if (t.category === 'transfert_interne') continue;
      const k = t.date.slice(0, 7);
      const e = m.get(k) ?? { in: 0, out: 0, cats: new Map() };
      if (t.amount > 0) e.in += t.amount;
      else {
        e.out -= t.amount;
        e.cats.set(t.category, (e.cats.get(t.category) ?? 0) - t.amount);
      }
      m.set(k, e);
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [state.transactions]);
  const internal = state.transactions.filter((t) => t.category === 'transfert_interne' && t.amount < 0).reduce((x, t) => x - t.amount, 0);
  return (
    <div className="space-y-4">
      {internal > 0 && (
        <Card>
          <p className="text-sm">
            Transferts vers vos autres comptes (exclus des rapports) : <Money c={internal} />. Importez aussi ces comptes pour voir où l’argent est réellement dépensé.
          </p>
        </Card>
      )}
      {months.length === 0 && <Card><p className="text-sm text-ink-400">Aucune transaction.</p></Card>}
      {months.map(([k, e]) => (
        <Card key={k} title={k} right={<span className={cx('text-sm tabular-nums', e.in - e.out < 0 ? 'text-rose-400' : 'text-emerald-400')}>{formatEUR(e.in - e.out, { sign: true })}</span>}>
          <div className="mb-3 flex gap-6 text-sm">
            <span>
              Entrées <Money c={e.in} />
            </span>
            <span>
              Sorties <Money c={-e.out} />
            </span>
            <span className="text-ink-400">Taux d’épargne {e.in ? `${Math.round(((e.in - e.out) / e.in) * 100)} %` : '—'}</span>
          </div>
          <div className="space-y-1.5">
            {[...e.cats.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([c, v]) => (
                <div key={c} className="flex items-center gap-3 text-sm">
                  <span className="w-32 shrink-0 text-ink-400">{c}</span>
                  <div className="h-1.5 flex-1 rounded-full bg-ink-800">
                    <div className="h-full rounded-full bg-sky-400/70" style={{ width: `${(v / e.out) * 100}%` }} />
                  </div>
                  <Money c={v} className="w-24 text-right" />
                </div>
              ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
