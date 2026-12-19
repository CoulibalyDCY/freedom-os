import { useMemo, useState } from 'react';
import { useFS } from '../store';
import { Button, Card, Field, LineChart, ListEditor, Money, MoneyInput, Stat, inputCls } from '../components';
import { DEFAULT_SCENARIOS, MILESTONES, milestoneEtas, monthlySavingsCapacity, monthsToAge, netWorth, simulateTwin, type TwinEvent } from '../../engine/wealth';
import type { Account, Asset } from '../../engine/types';
import { addDays, formatEUR, uid } from '../../engine/util';

const fmtMonths = (m: number | null) => (m === null ? '> 50 ans' : m === 0 ? 'atteint' : m < 12 ? `${m} mois` : `${(m / 12).toFixed(1)} ans`);

export function WealthTracker() {
  const { state, today, update } = useFS();
  const nw = netWorth(state);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <Stat label="Patrimoine net" value={<Money c={nw.net} decimals={false} />} tone={nw.net >= 0 ? 'good' : 'bad'} />
        </Card>
        <Card>
          <Stat label="Patrimoine brut" value={<Money c={nw.gross} decimals={false} />} />
        </Card>
        <Card>
          <Stat label="Dettes" value={<Money c={-nw.debts} decimals={false} />} />
        </Card>
        <Card>
          <Stat label="Actifs liquides" value={<Money c={nw.liquid} decimals={false} />} />
        </Card>
        <Card>
          <Stat label="Actifs immobilisés" value={<Money c={nw.illiquid} decimals={false} />} />
        </Card>
      </div>
      <Card title="Comptes" subtitle="Soldes à mettre à jour (date et fiabilité de la donnée)">
        <ListEditor<Account>
          rows={state.accounts}
          rowKey={(r) => r.id}
          columns={[
            { key: 'name', label: 'Nom', type: 'text' },
            { key: 'type', label: 'Type', type: 'select', options: ['checking', 'savings', 'investment', 'other'], width: '120px' },
            { key: 'balance', label: 'Solde', type: 'signedMoney', width: '120px' },
            { key: 'overdraftLimit', label: 'Découvert autorisé', type: 'money', width: '120px' },
            { key: 'asOf', label: 'Au', type: 'date', width: '140px' },
            { key: 'status', label: 'Donnée', type: 'status', width: '120px' },
          ]}
          makeNew={() => ({ id: uid('acc'), name: '', type: 'checking', balance: 0, asOf: today, overdraftLimit: 0, status: 'actual' })}
          onChange={(rows) => update('accounts.update', (s) => ({ ...s, accounts: rows }))}
        />
      </Card>
      <Card title="Autres actifs" subtitle="Immobilier (ex. projet livré en 2027), placements, épargne salariale…">
        <ListEditor<Asset>
          rows={state.assets}
          rowKey={(r) => r.id}
          columns={[
            { key: 'label', label: 'Libellé', type: 'text' },
            { key: 'kind', label: 'Type', type: 'select', options: ['cash', 'savings', 'investment', 'real_estate', 'other'], width: '130px' },
            { key: 'value', label: 'Valeur', type: 'money', width: '120px' },
            { key: 'liquid', label: 'Liquide', type: 'bool', width: '70px' },
            { key: 'status', label: 'Donnée', type: 'status', width: '120px' },
          ]}
          makeNew={() => ({ id: uid('ast'), label: '', kind: 'investment', value: 0, liquid: true, status: 'actual' })}
          onChange={(rows) => update('assets.update', (s) => ({ ...s, assets: rows }))}
        />
        <div className="mt-3">
          <Button variant="ghost" onClick={() => update('networth.snapshot', (s) => ({ ...s, snapshots: [...s.snapshots.filter((x) => x.date !== today), { date: today, netWorth: netWorth(s).net }] }))}>
            Enregistrer un instantané du patrimoine
          </Button>
        </div>
      </Card>
      {state.snapshots.length > 1 && (
        <Card title="Historique du patrimoine net">
          <LineChart series={[{ name: 'Net', color: '#34d399', values: state.snapshots.map((s) => s.netWorth / 100) }]} labels={[state.snapshots[0].date, state.snapshots[state.snapshots.length - 1].date]} />
        </Card>
      )}
    </div>
  );
}

export function Roadmap() {
  const { state, today } = useFS();
  const nw = netWorth(state);
  const cap = monthlySavingsCapacity(state, today);
  const etas = useMemo(() => milestoneEtas(nw.net, Math.max(0, cap)), [nw.net, cap]);
  const essential = state.obligations.reduce((t, o) => t + o.amount, 0) + state.envelopes.filter((e) => e.essential).reduce((t, e) => t + e.monthlyLimit, 0);
  const fund = state.accounts.filter((a) => a.type === 'savings').reduce((t, a) => t + a.balance, 0);
  const costly = state.debts.filter((d) => d.annualRate >= 8 || ['bnpl', 'consumer_credit', 'overdraft'].includes(d.kind)).reduce((t, d) => t + d.principal, 0);
  const toAge = monthsToAge(state.profile.birthYear, state.profile.targetAge, today);

  const steps = [
    { label: 'Sortir du découvert', done: state.accounts.filter((a) => a.type === 'checking').every((a) => a.balance >= 0), detail: 'Compte courant positif en permanence.' },
    { label: `Fonds de sécurité (${state.profile.emergencyFundMonths} mois)`, done: fund >= essential * state.profile.emergencyFundMonths, detail: `${formatEUR(fund, { decimals: false })} / ${formatEUR(essential * state.profile.emergencyFundMonths, { decimals: false })}` },
    { label: 'Dettes coûteuses remboursées', done: costly === 0, detail: costly ? `${formatEUR(costly, { decimals: false })} restants` : 'Aucune' },
  ];

  return (
    <div className="space-y-4">
      <Card title="Étapes fondamentales">
        <ol className="space-y-2">
          {steps.map((s, i) => (
            <li key={i} className="flex items-center gap-3 text-sm">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${s.done ? 'bg-emerald-400 text-ink-950' : 'border border-ink-600 text-ink-400'}`}>{s.done ? '✓' : i + 1}</span>
              <span className="flex-1">{s.label}</span>
              <span className="text-ink-400">{s.detail}</span>
            </li>
          ))}
        </ol>
      </Card>
      <Card title="Paliers de patrimoine net" subtitle={`Départ ${formatEUR(nw.net, { decimals: false })} · capacité ${formatEUR(cap, { decimals: false })}/mois${toAge !== null ? ` · ${(toAge / 12).toFixed(1)} ans avant vos ${state.profile.targetAge} ans` : ''}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-ink-400">
                <th className="pb-2">Palier</th>
                {DEFAULT_SCENARIOS.map((s) => (
                  <th key={s.name} className="text-right">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {etas.map((e, i) => (
                <tr key={i}>
                  <td className="py-2 font-medium">{formatEUR(MILESTONES[i], { decimals: false })}</td>
                  {DEFAULT_SCENARIOS.map((s) => {
                    const m = e.months[s.name];
                    const late = toAge !== null && MILESTONES[i] === state.profile.targetNetWorth && (m === null || m > toAge);
                    return (
                      <td key={s.name} className={`text-right tabular-nums ${late ? 'text-rose-400' : ''}`}>
                        {fmtMonths(m)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] text-ink-400">
          Hypothèses (réelles, nettes d’inflation, non garanties) :{' '}
          {DEFAULT_SCENARIOS.map((s) => `${s.name} ${(s.annualReturn * 100).toFixed(1)} %/an, épargne ×${s.contributionFactor}, revenus +${(s.incomeGrowth * 100).toFixed(1)} %/an`).join(' · ')}. Aucune probabilité n’est affichée : les données ne permettent pas un modèle statistique fiable.
        </p>
      </Card>
    </div>
  );
}

const PRESETS: { label: string; make: (p: { amount: number; months: number; debtId: string }) => TwinEvent[]; needs: ('amount' | 'months' | 'debt')[] }[] = [
  { label: 'Achat ponctuel (ex. ordinateur)', make: ({ amount }) => [{ type: 'one_off', label: 'Achat', amount, month: 1 }], needs: ['amount'] },
  { label: 'Voyage', make: ({ amount }) => [{ type: 'one_off', label: 'Voyage', amount, month: 2 }], needs: ['amount'] },
  { label: 'Augmentation de salaire (net / mois)', make: ({ amount }) => [{ type: 'income_change', label: 'Augmentation', delta: amount, fromMonth: 1 }], needs: ['amount'] },
  { label: 'Perte d’emploi (ARE ≈ 57 %)', make: ({ months }) => [{ type: 'income_loss', label: 'Chômage', months, fromMonth: 1, replacementRate: 0.57 }], needs: ['months'] },
  { label: 'Remboursement anticipé', make: ({ amount, debtId }) => [{ type: 'early_repayment', label: 'RA', debtId, amount, month: 1 }], needs: ['amount', 'debt'] },
  { label: 'Nouvelle charge mensuelle (logement…)', make: ({ amount }) => [{ type: 'recurring_charge', label: 'Charge', amount, fromMonth: 1 }], needs: ['amount'] },
  { label: 'Formation / projet (coût total)', make: ({ amount }) => [{ type: 'one_off', label: 'Formation', amount, month: 1 }], needs: ['amount'] },
];

export function DigitalTwin() {
  const { state, today } = useFS();
  const [preset, setPreset] = useState(0);
  const [amount, setAmount] = useState(200000);
  const [months, setMonths] = useState(6);
  const [debtId, setDebtId] = useState(state.debts[0]?.id ?? '');
  const toAge = monthsToAge(state.profile.birthYear, state.profile.targetAge, today);
  const horizon = Math.max(36, toAge ?? 36);
  const events = PRESETS[preset].make({ amount, months, debtId });
  const base = useMemo(() => simulateTwin(state, today, [], horizon), [state, today, horizon]);
  const sim = useMemo(() => simulateTwin(state, today, events, horizon), [state, today, horizon, JSON.stringify(events)]);
  const points: [string, number][] = [
    ['30 j', 1],
    ['90 j', 3],
    ['1 an', 12],
    ['3 ans', 36],
    ...(toAge && toAge > 36 ? ([[`${state.profile.targetAge} ans`, toAge]] as [string, number][]) : []),
  ];
  const central = sim[1];
  return (
    <div className="space-y-4">
      <Card title="Financial Digital Twin" subtitle="Simulez une décision avant de l’exécuter">
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Scénario">
            <select className={inputCls} value={preset} onChange={(e) => setPreset(Number(e.target.value))}>
              {PRESETS.map((p, i) => (
                <option key={i} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          {PRESETS[preset].needs.includes('amount') && (
            <Field label="Montant (€)">
              <MoneyInput key={preset} value={amount} onChange={setAmount} />
            </Field>
          )}
          {PRESETS[preset].needs.includes('months') && (
            <Field label="Durée (mois)">
              <input className={inputCls} inputMode="numeric" value={months} onChange={(e) => setMonths(Number(e.target.value) || 0)} />
            </Field>
          )}
          {PRESETS[preset].needs.includes('debt') && (
            <Field label="Dette">
              <select className={inputCls} value={debtId} onChange={(e) => setDebtId(e.target.value)}>
                {state.debts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      </Card>
      <Card title="Impact (scénario central vs sans décision)">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-ink-400">
                <th className="pb-2">Horizon</th>
                <th className="text-right">Trésorerie</th>
                <th className="text-right">Écart trésorerie</th>
                <th className="text-right">Patrimoine net</th>
                <th className="text-right">Écart patrimoine</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {points.map(([l, m]) => {
                const a = central.series[m];
                const b0 = base[1].series[m];
                return (
                  <tr key={l}>
                    <td className="py-2">{l}</td>
                    <td className="text-right"><Money c={a.cash} decimals={false} /></td>
                    <td className="text-right"><Money c={a.cash - b0.cash} sign decimals={false} /></td>
                    <td className="text-right"><Money c={a.netWorth} decimals={false} /></td>
                    <td className="text-right"><Money c={a.netWorth - b0.netWorth} sign decimals={false} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {central.minCash < 0 && <p className="mt-3 text-sm text-rose-400">⚠ Trésorerie négative au mois {central.minCashMonth} ({formatEUR(central.minCash, { decimals: false })}) : la décision n’est pas finançable sans dette.</p>}
      </Card>
      <Card title="Trajectoires du patrimoine net" subtitle="Pessimiste / central / optimiste — hypothèses dans la Roadmap">
        <LineChart series={sim.map((s, i) => ({ name: s.scenario, color: ['#fb7185', '#34d399', '#60a5fa'][i], values: s.series.map((p) => p.netWorth / 100) }))} labels={[today, addDays(today, horizon * 30)]} />
      </Card>
    </div>
  );
}
