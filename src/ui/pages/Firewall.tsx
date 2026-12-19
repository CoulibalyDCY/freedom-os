import { useState } from 'react';
import { useFS } from '../store';
import { Button, CATEGORIES, Card, Field, Money, MoneyInput, VERDICT_STYLE, cx, inputCls } from '../components';
import { evaluatePurchase, RULES, type FirewallResult } from '../../engine/firewall';
import type { Category, Frequency, PaymentMethod, PurchaseRequest, Urgency } from '../../engine/types';
import { formatEUR, uid } from '../../engine/util';

const URGENCY: [Urgency, string][] = [
  ['desire', 'Envie'],
  ['useful', 'Utile, non urgent'],
  ['urgent', 'Urgent'],
  ['essential', 'Essentiel / médical'],
];
const PAYMENT: [PaymentMethod, string][] = [
  ['card', 'Carte'],
  ['debit', 'Prélèvement'],
  ['transfer', 'Virement'],
  ['credit', 'Crédit'],
  ['bnpl', 'Paiement fractionné (3x/4x)'],
];
const FREQ: [Frequency, string][] = [
  ['once', 'Ponctuelle'],
  ['weekly', 'Hebdomadaire'],
  ['monthly', 'Mensuelle'],
  ['yearly', 'Annuelle'],
];

export function Firewall() {
  const { state, today, update } = useFS();
  const [req, setReq] = useState<PurchaseRequest>({ amount: 0, category: 'loisirs', reason: '', urgency: 'desire', payment: 'card', frequency: 'once' });
  const [res, setRes] = useState<FirewallResult | null>(null);
  const [logged, setLogged] = useState<string | null>(null);
  const [justif, setJustif] = useState('');
  const [formKey, setFormKey] = useState(0);
  const set = <K extends keyof PurchaseRequest>(k: K, v: PurchaseRequest[K]) => {
    setReq((r) => ({ ...r, [k]: v }));
    setRes(null);
  };

  const analyse = () => {
    const r = evaluatePurchase(state, req, today);
    setRes(r);
    const id = uid('dec');
    setLogged(id);
    setJustif('');
    update('firewall.decision', (s) => ({ ...s, decisions: [{ id, at: new Date().toISOString(), request: req, verdict: r.verdict, ruleIds: r.ruleIds, overridden: false }, ...s.decisions].slice(0, 500) }), `${formatEUR(req.amount)} ${req.category} → ${r.verdict}`);
  };

  const record = (override: boolean) => {
    if (!res) return;
    update(
      override ? 'firewall.override' : 'firewall.purchase',
      (s) => ({
        ...s,
        decisions: s.decisions.map((d) => (d.id === logged && override ? { ...d, overridden: true, justification: justif } : d)),
        transactions: [{ id: uid('tx'), date: today, amount: -req.amount, label: req.reason || `Achat ${req.category}`, category: req.category, accountId: s.accounts.find((a) => a.type === 'checking')?.id ?? 'manual', source: 'firewall' }, ...s.transactions],
      }),
      override ? `Dérogation : ${justif}` : `${formatEUR(req.amount)} ${req.category}`,
    );
    setRes(null);
    setReq((r) => ({ ...r, amount: 0, reason: '', waitedCoolingOff: false }));
    setFormKey((k) => k + 1);
  };

  const v = res ? VERDICT_STYLE[res.verdict] : null;
  const canBuy = res && (res.verdict === 'APPROVED' || res.verdict === 'CONDITIONAL');

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <Card title="Expense Firewall" subtitle="À consulter avant chaque achat" className="lg:col-span-2">
        <div className="space-y-3">
          <Field label="Montant (€)">
            <MoneyInput key={formKey} value={req.amount} onChange={(c) => set('amount', c)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Catégorie">
              <select className={inputCls} value={req.category} onChange={(e) => set('category', e.target.value as Category)}>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Fréquence">
              <select className={inputCls} value={req.frequency} onChange={(e) => set('frequency', e.target.value as Frequency)}>
                {FREQ.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Motif">
            <input className={inputCls} value={req.reason} onChange={(e) => set('reason', e.target.value)} placeholder="Ex. casque audio" />
          </Field>
          <Field label="Caractère">
            <div className="grid grid-cols-2 gap-2">
              {URGENCY.map(([k, l]) => (
                <button key={k} onClick={() => set('urgency', k)} className={cx('rounded-lg border px-2 py-2 text-xs', req.urgency === k ? 'border-emerald-400 bg-emerald-400/10 text-emerald-200' : 'border-ink-700 text-ink-400')}>
                  {l}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Mode de paiement">
            <select className={inputCls} value={req.payment} onChange={(e) => set('payment', e.target.value as PaymentMethod)}>
              {PAYMENT.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-xs text-ink-400">
            <input type="checkbox" className="accent-emerald-400" checked={!!req.waitedCoolingOff} onChange={(e) => set('waitedCoolingOff', e.target.checked)} />
            J’ai respecté le délai de réflexion ({state.profile.coolingOffHours} h)
          </label>
          <Button onClick={analyse} disabled={req.amount <= 0} className="w-full">
            Analyser
          </Button>
          <p className="text-[11px] text-ink-400">Mode actuel : <b className="text-ink-200">{state.profile.mode}</b>. Le blocage est applicatif : il ne bloque pas votre carte bancaire.</p>
        </div>
      </Card>

      <div className="space-y-4 lg:col-span-3">
        {res && v ? (
          <Card>
            <div className={cx('rounded-xl border px-4 py-3', v.cls)}>
              <div className="text-xs opacity-80">Décision</div>
              <div className="text-2xl font-semibold tracking-wide">
                {v.dot} {v.label}
              </div>
              {res.delayUntil && <div className="mt-1 text-sm">À reconsidérer à partir du {res.delayUntil}</div>}
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div>
                <div className="text-xs text-ink-400">Montant maximal acceptable</div>
                <Money c={res.maxAcceptable} className="text-xl font-semibold" />
              </div>
              <div>
                <div className="text-xs text-ink-400">Coût annuel</div>
                <Money c={res.annualCost} className="text-xl font-semibold" />
              </div>
              <div>
                <div className="text-xs text-ink-400">Coût d’opportunité ({res.opportunityYears} ans)</div>
                <Money c={res.opportunityCost} decimals={false} className="text-xl font-semibold" />
              </div>
            </div>
            <Section title="Pourquoi">
              {res.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </Section>
            <Section title="Conséquences">
              {res.consequences.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </Section>
            {res.alternatives.length > 0 && (
              <Section title="Alternatives">
                {res.alternatives.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </Section>
            )}
            <p className="mt-3 text-[11px] text-ink-400">Règles appliquées : {res.ruleIds.join(', ') || 'aucune'}.</p>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-700 pt-4">
              {canBuy && <Button onClick={() => record(false)}>J’achète (enregistrer)</Button>}
              <Button variant="ghost" onClick={() => setRes(null)}>
                Je renonce
              </Button>
            </div>
            {!canBuy && (
              <div className="mt-4 space-y-2 rounded-xl border border-ink-700 p-3">
                <div className="text-xs text-ink-400">Dérogation motivée (journalisée, impacte le score)</div>
                <textarea className={inputCls} rows={2} value={justif} onChange={(e) => setJustif(e.target.value)} placeholder="Pourquoi cette dépense est-elle nécessaire malgré la règle ?" />
                <Button variant="danger" disabled={justif.trim().length < 15} onClick={() => record(true)}>
                  Déroger et enregistrer
                </Button>
              </div>
            )}
          </Card>
        ) : (
          <Card title="Règles du Firewall">
            <ul className="space-y-1.5 text-sm">
              {Object.entries(RULES).map(([k, r]) => (
                <li key={k}>
                  <span className="font-mono text-xs text-emerald-300">{k}</span> <span className="text-ink-200">{r}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card title="Historique des décisions">
          {state.decisions.length === 0 ? (
            <p className="text-sm text-ink-400">Aucune décision.</p>
          ) : (
            <ul className="divide-y divide-ink-800 text-sm">
              {state.decisions.slice(0, 15).map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="text-ink-400">{d.at.slice(0, 10)}</span>
                  <span className="flex-1 truncate">
                    {d.request.reason || d.request.category} · <Money c={d.request.amount} />
                  </span>
                  <span className="text-xs">
                    {VERDICT_STYLE[d.verdict].dot} {d.verdict}
                    {d.overridden && <span className="ml-1 text-rose-300">· dérogé</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="mb-1 text-xs uppercase tracking-wider text-ink-400">{title}</div>
      <ul className="list-disc space-y-1 pl-5 text-sm text-ink-200">{children}</ul>
    </div>
  );
}
