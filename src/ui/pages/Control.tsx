import { useMemo, useState } from 'react';
import { useFS } from '../store';
import { Bar, Button, CATEGORIES, Card, Field, Money, MoneyInput, Stat, cx, inputCls } from '../components';
import { checkPurchase, type GuardResult } from '../../engine/guard';
import { recoveryProtocol, weekStatus } from '../../engine/weekly';
import { predictions, riskLevel } from '../../engine/report';
import { transactionAlerts, makeExtId } from '../../engine/txintel';
import { lowPoint, projectBalance, scheduledEvents, budgetSnapshot } from '../../engine/cashflow';
import { freedomScore } from '../../engine/score';
import { netWorth } from '../../engine/wealth';
import { addDays, formatEUR, uid } from '../../engine/util';
import type { Category, DecisionLogEntry, GuardStatus, PaymentMethod, Transaction } from '../../engine/types';
import type { Page } from '../App';

export const GUARD_STYLE: Record<GuardStatus, { label: string; cls: string; text: string }> = {
  APPROVED: { label: 'APPROVED', cls: 'border-emerald-400/50 bg-emerald-400/10', text: 'text-emerald-300' },
  WARNING: { label: 'WARNING', cls: 'border-amber-300/50 bg-amber-300/10', text: 'text-amber-200' },
  BLOCKED: { label: 'BLOCKED', cls: 'border-rose-400/50 bg-rose-400/10', text: 'text-rose-300' },
  CRITICAL: { label: 'CRITICAL', cls: 'border-rose-500 bg-rose-600/20', text: 'text-rose-200' },
};

const LEVEL_TONE = (l: ReturnType<typeof weekStatus>['level']) => (l === 'over' || l === 100 ? 'bad' : l === 90 || l === 75 ? 'warn' : 'good');

export function Control({ go }: { go: (p: Page) => void }) {
  const { state, now } = useFS();
  const today = now.date;
  const w = useMemo(() => weekStatus(state, now), [state, now]);
  const b = useMemo(() => budgetSnapshot(state, today), [state, today]);
  const lo = useMemo(() => lowPoint(projectBalance(state, today, Math.max(1, b.daysToPayday - 1))), [state, today, b.daysToPayday]);
  const score = useMemo(() => freedomScore(state, today), [state, today]);
  const risk = useMemo(() => riskLevel(state, today), [state, today]);
  const nw = useMemo(() => netWorth(state), [state]);
  const preds = useMemo(() => predictions(state, now), [state, now]);
  const txAlerts = useMemo(() => transactionAlerts(state, today), [state, today]);
  const nextBig = useMemo(() => scheduledEvents(state, today, addDays(today, 45)).find((e) => e.kind === 'obligation' && -e.amount >= state.reminderSettings.dueThreshold), [state, today]);
  const checking = state.accounts.filter((a) => a.type === 'checking');
  const [open, setOpen] = useState(false);
  const goal2027 = 3_000_000;
  const recovery = recoveryProtocol(w);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[11px] uppercase tracking-widest text-ink-400">Weekly Spending Control</div>
          <div className="text-xs text-ink-400">
            Cycle du lundi {w.weekId} 07:00 au lundi {addDays(w.weekId, 7)} 07:00 · Europe/Paris
          </div>
        </div>
        <span className={cx('rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wider', state.profile.mode === 'normal' ? 'border-ink-700 text-ink-400' : 'border-rose-400/60 text-rose-300')}>{state.profile.mode.toUpperCase()}</span>
      </div>

      <Card>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Enveloppe maximale" value={<Money c={w.envelope} />} hint="figée lundi, jamais augmentée" />
          <Stat label="Budget restant" value={<Money c={w.remaining} />} tone={LEVEL_TONE(w.level)} hint={`${Number.isFinite(w.ratio) ? Math.round(w.ratio * 100) : 100} % consommés`} />
          <Stat label="Max aujourd’hui" value={<Money c={w.todayMax} />} tone={w.todayMax > 0 ? 'good' : 'bad'} hint={`${w.daysLeft} jour(s) restant(s)`} />
          <Stat label="Consommé" value={<Money c={w.spent} />} hint={w.drift ? `rythme : ${formatEUR(w.projectedSpend)} / sem.` : 'cette semaine'} />
        </div>
        <div className="mt-4">
          <Bar ratio={Math.min(1, Number.isFinite(w.ratio) ? w.ratio : 1)} tone={LEVEL_TONE(w.level)} />
        </div>
        <p className={cx('mt-3 text-sm', w.level === 'over' || w.level === 100 || w.envelope === 0 ? 'text-rose-300' : w.level === 90 || w.level === 75 ? 'text-amber-200' : 'text-ink-200')}>{w.message}</p>
        {recovery.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-rose-200">
            {recovery.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <button onClick={() => setOpen((o) => !o)} className="mt-4 w-full rounded-2xl bg-emerald-400 py-4 text-base font-semibold text-ink-950 shadow-lg shadow-emerald-500/20 active:scale-[0.99]">
          Puis-je me permettre cet achat ?
        </button>
      </Card>

      {open && <GuardPanel onClose={() => setOpen(false)} />}

      <PendingDerogations />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <Stat label="Solde bancaire réel" value={<Money c={b.balance} />} tone={b.balance < 0 ? 'bad' : undefined} hint={checking.map((a) => `${a.name} au ${a.asOf}`).join(' · ') || 'aucun compte courant'} />
        </Card>
        <Card>
          <Stat label="Solde prévisionnel" value={<Money c={lo.balance} />} tone={lo.balance < 0 ? 'bad' : 'good'} hint={`point bas avant le revenu du ${b.nextIncome ?? '—'} (${lo.date})`} />
        </Card>
        <Card>
          <Stat label="Prochain prélèvement important" value={nextBig ? <Money c={-nextBig.amount} /> : '—'} hint={nextBig ? `${nextBig.date} · ${nextBig.label}` : 'aucun dans les 45 jours'} />
        </Card>
        <Card>
          <Stat label="Niveau de risque" value={risk} tone={risk === 'CRITIQUE' || risk === 'ÉLEVÉ' ? 'bad' : risk === 'MODÉRÉ' ? 'warn' : 'good'} hint={`Score de santé financière : ${score.total}/100`} />
        </Card>
      </div>

      <Card title="Progression vers la liberté financière" subtitle="Patrimoine net = actifs − dettes (immobilier non livré exclu)">
        <div className="space-y-3 text-sm">
          <div>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-ink-400">Objectif 2027 : {formatEUR(goal2027, { decimals: false })}</span>
              <span className="tabular-nums">{formatEUR(nw.net, { decimals: false })}</span>
            </div>
            <Bar ratio={Math.max(0, nw.net) / goal2027} tone={nw.net >= goal2027 ? 'good' : 'warn'} />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-ink-400">Objectif {state.profile.targetAge} ans : {formatEUR(state.profile.targetNetWorth, { decimals: false })}</span>
              <span className="tabular-nums">{((Math.max(0, nw.net) / state.profile.targetNetWorth) * 100).toFixed(1)} %</span>
            </div>
            <Bar ratio={Math.max(0, nw.net) / state.profile.targetNetWorth} />
          </div>
          <p className="text-[11px] text-ink-400">
            Liquide {formatEUR(nw.liquid, { decimals: false })} · immobilisé {formatEUR(nw.illiquid, { decimals: false })} · dettes {formatEUR(nw.debts, { decimals: false })}
          </p>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Dernières transactions" right={<button onClick={() => go('transactions')} className="text-xs text-emerald-300 hover:underline">Saisir / importer</button>}>
          {state.transactions.length === 0 ? (
            <p className="text-sm text-ink-400">Aucune transaction. Saisissez vos achats ou importez vos relevés.</p>
          ) : (
            <ul className="divide-y divide-ink-800 text-sm">
              {state.transactions.slice(0, 6).map((t) => (
                <li key={t.id} className="flex justify-between gap-2 py-1.5">
                  <span className="truncate">
                    <span className="text-ink-400">{t.date.slice(5)}{t.time ? ` ${t.time}` : ''}</span> {t.label}
                  </span>
                  <Money c={t.amount} sign />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Prédictions" subtitle="Chaque prédiction indique ses hypothèses et sa fiabilité">
          {preds.length === 0 ? (
            <p className="text-sm text-ink-400">Aucun risque détecté.</p>
          ) : (
            <ul className="space-y-3">
              {preds.slice(0, 6).map((p) => (
                <li key={p.id} className="text-sm">
                  <div className="flex gap-2">
                    <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', p.severity === 'critical' ? 'bg-rose-400' : p.severity === 'warning' ? 'bg-amber-300' : 'bg-sky-400')} />
                    <span className="text-ink-200">{p.title}</span>
                  </div>
                  <div className="ml-4 text-[11px] text-ink-400">
                    Hypothèses : {p.hypotheses} · Fiabilité : {p.confidence}
                  </div>
                  <div className="ml-4 text-xs text-emerald-300">→ {p.action}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {txAlerts.length > 0 && (
        <Card title="Alertes transactions">
          <ul className="space-y-2 text-sm">
            {txAlerts.slice(0, 8).map((a) => (
              <li key={a.id} className="flex gap-2">
                <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', a.severity === 'critical' ? 'bg-rose-400' : a.severity === 'warning' ? 'bg-amber-300' : 'bg-sky-400')} />
                <span>
                  <span className="text-ink-200">{a.title}</span> <span className="text-ink-400">— {a.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <details className="rounded-2xl border border-ink-800 bg-ink-900/60 p-4 text-xs text-ink-400">
        <summary className="cursor-pointer text-ink-200">Comment l’enveloppe est calculée</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {w.computation.basis.map((x) => (
            <li key={x}>{x}</li>
          ))}
          {w.computation.horizons.map((h) => (
            <li key={h.days}>
              Horizon {h.days} j : point bas {formatEUR(h.lowPoint)} le {h.date}.
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function GuardPanel({ onClose }: { onClose: () => void }) {
  const { state, now, update } = useFS();
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState(0);
  const [payment, setPayment] = useState<PaymentMethod>('card');
  const [vital, setVital] = useState(false);
  const [cat, setCat] = useState<Category | ''>('');
  const [res, setRes] = useState<GuardResult | null>(null);
  const [just, setJust] = useState('');
  const [done, setDone] = useState('');

  const run = () => {
    const r = checkPurchase(state, { amount, merchant: merchant.trim() || 'Achat', payment, vital, category: cat || undefined }, now);
    setRes(r);
    setDone('');
    const entry: DecisionLogEntry = { id: uid('dec'), at: new Date().toISOString(), request: { amount, category: r.category, reason: merchant, urgency: vital ? 'essential' : 'desire', payment, frequency: 'once' }, verdict: r.status === 'APPROVED' ? 'APPROVED' : r.status === 'WARNING' ? 'CONDITIONAL' : 'BLOCKED', ruleIds: r.ruleIds, overridden: false, status2: r.status, merchant };
    update('firewall.v2.check', (s) => ({ ...s, decisions: [entry, ...s.decisions].slice(0, 500) }), `${merchant} ${formatEUR(amount)} → ${r.status}`);
  };

  const record = (overridden: boolean) => {
    if (!res) return;
    const t: Transaction = { id: uid('tx'), date: now.date, time: now.time, amount: -res.amount, label: res.merchant, category: res.category, accountId: state.accounts.find((a) => a.type === 'checking')?.id ?? 'manual', source: 'firewall' };
    update(overridden ? 'firewall.v2.paid_despite' : 'firewall.v2.paid', (s) => ({ ...s, transactions: [{ ...t, extId: makeExtId(t) }, ...s.transactions] }), `${res.merchant} ${formatEUR(res.amount)} (${res.status})`);
    setDone('Dépense enregistrée.');
  };

  const derogate = () => {
    if (!res) return;
    const created = new Date();
    const ready = new Date(created.getTime() + state.profile.coolingOffHours * 3600_000);
    update('firewall.v2.derogation.request', (s) => ({ ...s, derogations: [{ id: uid('der'), createdAt: created.toISOString(), readyAt: ready.toISOString(), amount: res.amount, merchant: res.merchant, category: res.category, justification: just.trim(), status: 'pending' }, ...s.derogations] }), `${res.merchant} ${formatEUR(res.amount)} : ${just.trim()}`);
    setDone(`Dérogation enregistrée : décision possible après ${state.profile.coolingOffHours} h de réflexion.`);
    setJust('');
  };

  const st = res ? GUARD_STYLE[res.status] : null;
  return (
    <Card title="Puis-je me permettre cet achat ?" right={<button onClick={onClose} className="text-xs text-ink-400">Fermer</button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Commerçant">
          <input className={inputCls} value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="ex. Fnac, Uber Eats" autoFocus />
        </Field>
        <Field label="Montant (€)">
          <MoneyInput value={amount} onChange={setAmount} />
        </Field>
        <Field label="Paiement">
          <select className={inputCls} value={payment} onChange={(e) => setPayment(e.target.value as PaymentMethod)}>
            <option value="card">Carte / Apple Pay</option>
            <option value="debit">Prélèvement / virement</option>
            <option value="bnpl">Paiement fractionné (4x…)</option>
            <option value="credit">Crédit</option>
          </select>
        </Field>
        <Field label="Catégorie (auto si vide)">
          <select className={inputCls} value={cat} onChange={(e) => setCat(e.target.value as Category | '')}>
            <option value="">Automatique</option>
            {CATEGORIES.filter((c) => !['revenu', 'transfert_interne', 'epargne'].includes(c)).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-ink-200">
        <input type="checkbox" checked={vital} onChange={(e) => setVital(e.target.checked)} /> Dépense vitale, médicale ou obligation légale
      </label>
      <Button className="mt-3 w-full" onClick={run} disabled={amount <= 0}>
        Vérifier
      </Button>

      {res && st && (
        <div className={cx('mt-4 rounded-2xl border p-4', st.cls)}>
          <div className={cx('text-2xl font-bold tracking-wider', st.text)}>{st.label}</div>
          <p className="mt-1 text-sm text-ink-200">{res.reasons[0]}</p>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <Item k="Montant" v={formatEUR(res.amount)} />
            <Item k="Budget restant après achat" v={formatEUR(res.remainingAfter)} bad={res.remainingAfter < 0} />
            <Item k="Solde prévisionnel après achat" v={`${formatEUR(res.projectedLowAfter)} (${res.projectedLowDate})`} bad={res.projectedLowAfter < 0} />
            <Item k="Risque de découvert" v={res.overdraftRisk} bad={res.overdraftRisk === 'élevé' || res.overdraftRisk === 'certain'} />
            <Item k="Impact sur l’épargne du mois" v={res.savingsImpact > 0 ? `−${formatEUR(res.savingsImpact)}` : 'aucun'} bad={res.savingsImpact > 0} />
            <Item k="Trajectoire patrimoniale" v={`${formatEUR(res.wealthImpact.futureValue, { decimals: false })} dans ${res.wealthImpact.years} ans`} />
          </dl>
          {res.reasons.length > 1 && (
            <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-ink-200">
              {res.reasons.slice(1).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[11px] text-ink-400">
            Catégorie : {res.category}
            {res.essential ? ' (essentielle)' : ''} · Règles : {res.ruleIds.join(', ') || '—'} · Valeur future = montant placé à 4 % réel/an (hypothèse non garantie).
          </p>
          <p className="mt-1 text-[11px] font-medium text-ink-200">{res.disclaimer}</p>

          <div className="mt-3 flex flex-wrap gap-2">
            {res.status === 'APPROVED' || res.status === 'WARNING' ? (
              <Button variant="ghost" onClick={() => record(false)}>J’ai payé : enregistrer</Button>
            ) : (
              <Button variant="danger" onClick={() => confirm('Enregistrer une dépense refusée par Freedom OS ? Elle sera comptée dans votre enveloppe et dans le rapport.') && record(true)}>
                J’ai quand même payé
              </Button>
            )}
          </div>
          {res.canDerogate && (
            <div className="mt-3 space-y-2">
              <Field label="Demander une dérogation" hint={`Justification explicite (20 caractères minimum), puis délai de réflexion de ${state.profile.coolingOffHours} h.`}>
                <textarea className={inputCls} rows={2} value={just} onChange={(e) => setJust(e.target.value)} placeholder="Pourquoi cette dépense ne peut-elle pas attendre ?" />
              </Field>
              <Button variant="ghost" disabled={just.trim().length < 20} onClick={derogate}>
                Enregistrer la demande
              </Button>
            </div>
          )}
          {done && <p className="mt-2 text-xs text-emerald-300">{done}</p>}
        </div>
      )}
    </Card>
  );
}

function Item({ k, v, bad }: { k: string; v: string; bad?: boolean }) {
  return (
    <div>
      <dt className="text-ink-400">{k}</dt>
      <dd className={cx('tabular-nums', bad ? 'text-rose-300' : 'text-ink-200')}>{v}</dd>
    </div>
  );
}

function PendingDerogations() {
  const { state, update } = useFS();
  const pending = state.derogations.filter((d) => d.status === 'pending');
  if (!pending.length) return null;
  const nowMs = Date.now();
  const set = (id: string, status: 'confirmed' | 'cancelled') => update(`firewall.v2.derogation.${status}`, (s) => ({ ...s, derogations: s.derogations.map((d) => (d.id === id ? { ...d, status } : d)) }), id);
  return (
    <Card title="Dérogations en réflexion">
      <ul className="space-y-3 text-sm">
        {pending.map((d) => {
          const ready = Date.parse(d.readyAt) <= nowMs;
          return (
            <li key={d.id}>
              <div className="flex justify-between">
                <span className="text-ink-200">
                  {d.merchant} · {formatEUR(d.amount)}
                </span>
                <span className="text-xs text-ink-400">{ready ? 'délai écoulé' : `disponible le ${new Date(d.readyAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })}`}</span>
              </div>
              <p className="text-xs text-ink-400">« {d.justification} »</p>
              <div className="mt-1 flex gap-3 text-xs">
                <button disabled={!ready} onClick={() => set(d.id, 'confirmed')} className={cx(ready ? 'text-amber-200 hover:underline' : 'text-ink-700')}>
                  Je confirme la dérogation
                </button>
                <button onClick={() => set(d.id, 'cancelled')} className="text-emerald-300 hover:underline">
                  J’y renonce
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
