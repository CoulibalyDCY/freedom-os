import { useMemo, useState } from 'react';
import { useFS } from '../store';
import { Bar, Button, CATEGORIES, Card, Field, LineChart, ListEditor, Money, MoneyInput, Stat, StatusBadge, inputCls } from '../components';
import { budgetSnapshot, envelopeStatuses, lowPoint, monthlyPlan, projectBalance, scheduledEvents } from '../../engine/cashflow';
import type { Category, Envelope, Income, Obligation } from '../../engine/types';
import { addDays, formatEUR, uid } from '../../engine/util';

export function DailyBudget() {
  const { state, today, update } = useFS();
  const b = useMemo(() => budgetSnapshot(state, today), [state, today]);
  const envs = useMemo(() => envelopeStatuses(state, today), [state, today]);
  const [from, setFrom] = useState<Category | ''>('');
  const [to, setTo] = useState<Category | ''>('');
  const [amt, setAmt] = useState(0);
  const [k, setK] = useState(0);

  const reallocate = () => {
    if (!from || !to || from === to || amt <= 0) return;
    update('budget.reallocate', (s) => ({ ...s, envelopes: s.envelopes.map((e) => (e.category === from ? { ...e, monthlyLimit: Math.max(0, e.monthlyLimit - amt) } : e.category === to ? { ...e, monthlyLimit: e.monthlyLimit + amt } : e)) }), `${formatEUR(amt)} : ${from} → ${to}`);
    setAmt(0);
    setK((x) => x + 1);
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <Stat label="Budget du jour" value={<Money c={b.dailyBudget} />} tone={b.dailyBudget > 0 ? 'good' : 'bad'} />
        </Card>
        <Card>
          <Stat label="Budget de la semaine" value={<Money c={b.weeklyBudget} />} />
        </Card>
        <Card>
          <Stat label="Reste à dépenser avant la paie" value={<Money c={b.safeToSpend} />} hint={`après obligations, réserve essentielle et matelas de ${formatEUR(state.profile.minCashBuffer)}`} />
        </Card>
        <Card>
          <Stat label="Non alloué / mois" value={<Money c={b.unallocated} />} tone={b.unallocated < 0 ? 'bad' : 'good'} hint="revenus − charges − enveloppes − épargne" />
        </Card>
      </div>

      <Card title="Enveloppes du mois">
        {envs.length === 0 ? (
          <p className="text-sm text-ink-400">Aucune enveloppe. Ajoutez-en ci-dessous.</p>
        ) : (
          <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {envs.map((e) => (
              <div key={e.category}>
                <div className="mb-1 flex justify-between text-sm">
                  <span>
                    {e.category} {e.essential && <span className="text-[10px] text-ink-400">essentiel</span>}
                  </span>
                  <span className="tabular-nums text-ink-400">
                    <Money c={e.spent} /> / {formatEUR(e.limit)}
                  </span>
                </div>
                <Bar ratio={e.ratio} />
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Définir les enveloppes" className="lg:col-span-2">
          <ListEditor<Envelope>
            rows={state.envelopes}
            rowKey={(r, i) => `${r.category}_${i}`}
            columns={[
              { key: 'category', label: 'Catégorie', type: 'select', options: CATEGORIES },
              { key: 'monthlyLimit', label: 'Plafond mensuel', type: 'money' },
              { key: 'essential', label: 'Essentiel', type: 'bool', width: '80px' },
            ]}
            makeNew={() => ({ category: 'autre', monthlyLimit: 0, essential: false })}
            onChange={(rows) => update('budget.envelopes', (s) => ({ ...s, envelopes: rows }))}
          />
        </Card>
        <Card title="Réaffecter une économie" subtitle="Journalisé dans l’audit">
          <div className="space-y-3">
            <Field label="Depuis">
              <select className={inputCls} value={from} onChange={(e) => setFrom(e.target.value as Category)}>
                <option value="">—</option>
                {state.envelopes.map((e) => (
                  <option key={e.category}>{e.category}</option>
                ))}
              </select>
            </Field>
            <Field label="Vers">
              <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value as Category)}>
                <option value="">—</option>
                {state.envelopes.map((e) => (
                  <option key={e.category}>{e.category}</option>
                ))}
              </select>
            </Field>
            <Field label="Montant (€)">
              <MoneyInput key={k} value={amt} onChange={setAmt} />
            </Field>
            <Button onClick={reallocate} disabled={!from || !to || from === to || amt <= 0}>
              Réaffecter
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

export function CashFlow() {
  const { state, today, update } = useFS();
  const proj = useMemo(() => projectBalance(state, today, 90), [state, today]);
  const lo = lowPoint(proj);
  const events = useMemo(() => scheduledEvents(state, today, addDays(today, 45)), [state, today]);
  const plan = useMemo(() => monthlyPlan(state, today, 13), [state, today]);

  return (
    <div className="space-y-4">
      <Card title="Cash Flow Intelligence — 90 jours" subtitle="Revenus et échéances programmés + dépenses variables lissées (hypothèse)" right={<span className="text-xs text-ink-400">Point bas {formatEUR(lo.balance)} le {lo.date}</span>}>
        <LineChart series={[{ name: 'Solde', color: '#34d399', values: proj.map((p) => p.balance / 100) }, { name: 'Découvert autorisé', color: '#fb7185', values: proj.map(() => -budgetSnapshot(state, today).overdraftLimit / 100) }]} labels={[proj[0].date, proj[proj.length - 1].date]} />
      </Card>
      <Card title="Plan de trésorerie mois par mois" subtitle="Enveloppes supposées entièrement consommées · épargne programmée (PER…) déduite de la trésorerie mais cumulée à part">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-right text-[11px] uppercase tracking-wider text-ink-400">
                <th className="pb-2 text-left">Mois</th>
                <th>Revenus</th>
                <th>Charges</th>
                <th>Enveloppes</th>
                <th>Épargne prog.</th>
                <th>Net</th>
                <th>Trésorerie fin</th>
                <th>Épargne cumulée</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800 text-right">
              {plan.map((r) => (
                <tr key={r.month}>
                  <td className="py-1.5 text-left text-ink-400">{r.month}</td>
                  <td><Money c={r.income} decimals={false} /></td>
                  <td><Money c={-r.charges} decimals={false} /></td>
                  <td><Money c={-r.variable} decimals={false} /></td>
                  <td><Money c={-r.programmedSavings} decimals={false} /></td>
                  <td><Money c={r.net} sign decimals={false} /></td>
                  <td className="font-medium"><Money c={r.cashEnd} decimals={false} /></td>
                  <td className="text-emerald-300"><Money c={r.cumulativeSavings} decimals={false} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Échéancier — 45 jours">
          <ul className="divide-y divide-ink-800 text-sm">
            {events.map((e, i) => (
              <li key={i} className="flex justify-between gap-2 py-1.5">
                <span className="text-ink-400">{e.date.slice(5)}</span>
                <span className="flex-1 truncate">{e.label}</span>
                <Money c={e.amount} sign />
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-4 lg:col-span-2">
          <Card title="Revenus">
            <ListEditor<Income>
              rows={state.incomes}
              rowKey={(r) => r.id}
              columns={[
                { key: 'label', label: 'Libellé', type: 'text' },
                { key: 'amount', label: 'Montant net', type: 'money' },
                { key: 'dayOfMonth', label: 'Jour', type: 'number', width: '70px' },
                { key: 'status', label: 'Donnée', type: 'status', width: '130px' },
              ]}
              makeNew={() => ({ id: uid('inc'), label: '', amount: 0, dayOfMonth: 28, status: 'actual' })}
              onChange={(rows) => update('incomes.update', (s) => ({ ...s, incomes: rows }))}
            />
          </Card>
          <Card title="Charges fixes et échéances">
            <ListEditor<Obligation>
              rows={state.obligations}
              rowKey={(r) => r.id}
              columns={[
                { key: 'label', label: 'Libellé', type: 'text' },
                { key: 'amount', label: 'Montant', type: 'money', width: '110px' },
                { key: 'dayOfMonth', label: 'Jour', type: 'number', width: '64px' },
                { key: 'category', label: 'Catégorie', type: 'select', options: CATEGORIES, width: '120px' },
                { key: 'kind', label: 'Type', type: 'select', options: ['fixed', 'debt', 'tax', 'subscription'], width: '110px' },
                { key: 'startDate', label: 'Début', type: 'date', width: '140px' },
                { key: 'endDate', label: 'Fin', type: 'date', width: '140px' },
                { key: 'status', label: 'Donnée', type: 'status', width: '120px' },
              ]}
              makeNew={() => ({ id: uid('obl'), label: '', amount: 0, dayOfMonth: 1, category: 'autre', kind: 'fixed', status: 'actual' })}
              onChange={(rows) => update('obligations.update', (s) => ({ ...s, obligations: rows }))}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {state.obligations.filter((o) => o.status !== 'actual').map((o) => (
                <span key={o.id} className="flex items-center gap-1 text-xs text-ink-400">
                  {o.label} <StatusBadge s={o.status} />
                </span>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
