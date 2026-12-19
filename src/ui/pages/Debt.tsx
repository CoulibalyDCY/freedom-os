import { useMemo, useState } from 'react';
import { useFS } from '../store';
import { Card, Field, ListEditor, Money, MoneyInput, Stat, StatusBadge, inputCls } from '../components';
import { avalancheOrder, earlyRepayment, isCostlyDebt, monthlyInterestCost, remainingInterest, remainingMonths } from '../../engine/debt';
import { monthlyDebtService, monthlyIncome } from '../../engine/cashflow';
import type { Debt } from '../../engine/types';
import { formatEUR, uid } from '../../engine/util';

export function DebtPage() {
  const { state, update } = useFS();
  const order = useMemo(() => avalancheOrder(state.debts), [state.debts]);
  const [sel, setSel] = useState<string>('');
  const [amt, setAmt] = useState(0);
  const debt = state.debts.find((d) => d.id === (sel || order[0]?.id));
  const sim = debt && amt > 0 ? earlyRepayment(debt, amt) : null;
  const income = monthlyIncome(state);
  const service = monthlyDebtService(state);
  const total = state.debts.reduce((t, d) => t + d.principal, 0);
  const interestMonth = state.debts.reduce((t, d) => t + monthlyInterestCost(d), 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-4">
        <Card>
          <Stat label="Capital restant dû" value={<Money c={total} decimals={false} />} />
        </Card>
        <Card>
          <Stat label="Mensualités" value={<Money c={service} />} />
        </Card>
        <Card>
          <Stat label="Taux d’effort" value={income ? `${((service / income) * 100).toFixed(1)} %` : '—'} tone={income && service / income > 0.35 ? 'bad' : 'good'} hint="cible ≤ 15 % hors immobilier" />
        </Card>
        <Card>
          <Stat label="Intérêts / mois" value={<Money c={interestMonth} />} tone="warn" />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Plan de remboursement — avalanche" subtitle="Taux le plus élevé d’abord : la stratégie qui minimise les intérêts" className="lg:col-span-2">
          {order.length === 0 ? (
            <p className="text-sm text-ink-400">Aucune dette renseignée.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-ink-400">
                  <th className="pb-2">#</th>
                  <th>Dette</th>
                  <th>Taux</th>
                  <th className="text-right">Restant</th>
                  <th className="text-right">Durée</th>
                  <th className="text-right">Intérêts restants</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-800">
                {order.map((d, i) => {
                  const m = remainingMonths(d);
                  const ri = remainingInterest(d);
                  return (
                    <tr key={d.id}>
                      <td className="py-2 text-ink-400">{i + 1}</td>
                      <td>
                        {d.label} {isCostlyDebt(d) && <span className="ml-1 rounded bg-rose-500/15 px-1.5 text-[10px] text-rose-300">coûteuse</span>} <StatusBadge s={d.status} />
                      </td>
                      <td className="tabular-nums">{d.annualRate} %</td>
                      <td className="text-right">
                        <Money c={d.principal} decimals={false} />
                      </td>
                      <td className="text-right tabular-nums">{Number.isFinite(m) ? `${m} mois` : '∞'}</td>
                      <td className="text-right">{Number.isFinite(ri) ? <Money c={ri} decimals={false} /> : <span className="text-rose-400">mensualité insuffisante</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Simuler un remboursement anticipé">
          <div className="space-y-3">
            <Field label="Dette">
              <select className={inputCls} value={debt?.id ?? ''} onChange={(e) => setSel(e.target.value)}>
                {state.debts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Montant (€)">
              <MoneyInput value={amt} onChange={setAmt} />
            </Field>
            {sim && (
              <ul className="space-y-1 text-sm">
                <li>
                  Intérêts économisés : <Money c={sim.interestSaved} className="text-emerald-400" />
                </li>
                <li>Durée réduite de {sim.monthsSaved} mois</li>
                {sim.freedMonthlyPayment > 0 && <li>Mensualité libérée : {formatEUR(sim.freedMonthlyPayment)} / mois</li>}
                <li className="text-[11px] text-ink-400">Hors indemnités de remboursement anticipé éventuelles : vérifiez votre contrat. Ne jamais vider son fonds de sécurité pour rembourser.</li>
              </ul>
            )}
          </div>
        </Card>
      </div>

      <Card title="Mes dettes" subtitle="Ajoutez aussi chaque mensualité dans « Charges fixes » (Cash Flow) pour la trésorerie">
        <ListEditor<Debt>
          rows={state.debts}
          rowKey={(r) => r.id}
          columns={[
            { key: 'label', label: 'Libellé', type: 'text' },
            { key: 'kind', label: 'Type', type: 'select', options: ['personal_loan', 'mortgage', 'consumer_credit', 'bnpl', 'overdraft', 'other'], width: '140px' },
            { key: 'principal', label: 'Capital restant', type: 'money', width: '120px' },
            { key: 'annualRate', label: 'TAEG %', type: 'number', width: '80px' },
            { key: 'monthlyPayment', label: 'Mensualité', type: 'money', width: '110px' },
            { key: 'status', label: 'Donnée', type: 'status', width: '120px' },
          ]}
          makeNew={() => ({ id: uid('debt'), label: '', kind: 'personal_loan', principal: 0, annualRate: 0, monthlyPayment: 0, status: 'actual' })}
          onChange={(rows) => update('debts.update', (s) => ({ ...s, debts: rows }))}
        />
      </Card>
    </div>
  );
}
