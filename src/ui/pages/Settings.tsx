import { useRef, useState } from 'react';
import { useFS, useStore } from '../store';
import { Button, CATEGORIES, Card, Field, MoneyInput, Money, cx, inputCls } from '../components';
import { parseTransactionsCsv, txKey } from '../../engine/csv';
import type { Category, FinancialState, Mode } from '../../engine/types';
import { demoState, emptyState } from '../../data/demo';
import { formatEUR, uid } from '../../engine/util';

const MODES: [Mode, string, string][] = [
  ['normal', 'Normal', 'Suivi et recommandations.'],
  ['strict', 'Strict', 'Validation préalable des dépenses discrétionnaires, alertes renforcées.'],
  ['protection', 'Protection du capital', 'Dépenses non essentielles bloquées. Essentiel/médical toujours possible.'],
];

function download(name: string, content: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function Settings() {
  const { state, update, replace } = useFS();
  const p = state.profile;
  const setP = <K extends keyof typeof p>(k: K, v: (typeof p)[K]) => update(`profile.${String(k)}`, (s) => ({ ...s, profile: { ...s.profile, [k]: v } }), String(v));
  const file = useRef<HTMLInputElement>(null);
  const json = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const [ownNames, setOwnNames] = useState('');
  const [acc, setAcc] = useState(state.accounts[0]?.id ?? '');

  const importCsv = async (f: File) => {
    const text = await f.text();
    const names = ownNames.split(',').map((x) => x.trim()).filter(Boolean);
    const r = parseTransactionsCsv(text, acc || 'import', names);
    const existing = new Set(state.transactions.map(txKey));
    const fresh = r.transactions.filter((t) => !existing.has(txKey(t)));
    update('import.csv', (s) => ({ ...s, transactions: [...fresh, ...s.transactions].sort((a, b) => (a.date < b.date ? 1 : -1)) }), `${f.name}: ${fresh.length} ajoutées`);
    setMsg(`${fresh.length} transaction(s) importée(s), ${r.transactions.length - fresh.length} doublon(s), ${r.skipped} ligne(s) ignorée(s). ${r.errors.join(' ')}`);
  };

  const importJson = async (f: File) => {
    try {
      const s = JSON.parse(await f.text()) as FinancialState;
      if (s.version !== 1 || !s.profile) throw new Error();
      replace({ ...emptyState(), ...s }, 'import.json');
      setMsg('Données restaurées.');
    } catch {
      setMsg('Fichier JSON invalide.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Mode de discipline">
          <div className="space-y-2">
            {MODES.map(([k, l, d]) => (
              <button key={k} onClick={() => setP('mode', k)} className={cx('w-full rounded-xl border p-3 text-left', p.mode === k ? 'border-emerald-400 bg-emerald-400/10' : 'border-ink-700')}>
                <div className="text-sm font-medium">{l}</div>
                <div className="text-xs text-ink-400">{d}</div>
              </button>
            ))}
          </div>
        </Card>
        <Card title="Profil et objectifs">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nom affiché">
              <input className={inputCls} value={p.displayName} onChange={(e) => setP('displayName', e.target.value)} />
            </Field>
            <Field label="Année de naissance">
              <input className={inputCls} inputMode="numeric" value={p.birthYear ?? ''} onChange={(e) => setP('birthYear', Number(e.target.value) || null)} />
            </Field>
            <Field label="Objectif patrimoine (€)">
              <MoneyInput value={p.targetNetWorth} onChange={(v) => setP('targetNetWorth', v)} />
            </Field>
            <Field label="À l’âge de">
              <input className={inputCls} inputMode="numeric" value={p.targetAge} onChange={(e) => setP('targetAge', Number(e.target.value) || 40)} />
            </Field>
            <Field label="Objectif d’épargne mensuel (€)">
              <MoneyInput value={p.monthlySavingsGoal} onChange={(v) => setP('monthlySavingsGoal', v)} />
            </Field>
            <Field label="Fonds de sécurité (mois)">
              <input className={inputCls} inputMode="numeric" value={p.emergencyFundMonths} onChange={(e) => setP('emergencyFundMonths', Number(e.target.value) || 3)} />
            </Field>
            <Field label="Matelas minimal compte courant (€)">
              <MoneyInput value={p.minCashBuffer} onChange={(v) => setP('minCashBuffer', v)} />
            </Field>
            <Field label="Seuil délai de réflexion (€)" hint="Coût annuel à partir duquel un achat non urgent est différé">
              <MoneyInput value={p.coolingOffThreshold} onChange={(v) => setP('coolingOffThreshold', v)} />
            </Field>
            <Field label="Délai de réflexion (heures)">
              <input className={inputCls} inputMode="numeric" value={p.coolingOffHours} onChange={(e) => setP('coolingOffHours', Number(e.target.value) || 24)} />
            </Field>
          </div>
        </Card>
      </div>

      <Card title="Importer des transactions (CSV)" subtitle="Colonnes : date, libellé, montant — ou débit/crédit. Le fichier est lu dans votre navigateur, rien n’est envoyé.">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Compte">
            <select className={inputCls} value={acc} onChange={(e) => setAcc(e.target.value)}>
              {state.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Vos noms (virements internes)" hint="Séparés par des virgules, pour reconnaître les virements vers vos propres comptes">
            <input className={inputCls} value={ownNames} onChange={(e) => setOwnNames(e.target.value)} placeholder="Prénom Nom, mon compte" />
          </Field>
          <div className="flex items-end">
            <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && importCsv(e.target.files[0])} />
            <Button onClick={() => file.current?.click()}>Choisir un fichier CSV</Button>
          </div>
        </div>
        {msg && <p className="mt-3 text-sm text-ink-200">{msg}</p>}
      </Card>

      <Transactions />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Mes données (RGPD)">
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => download(`freedom-os-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state, null, 2), 'application/json')}>
              Exporter (JSON)
            </Button>
            <Button variant="ghost" onClick={() => download('transactions.csv', 'date;libelle;montant;categorie\n' + state.transactions.map((t) => `${t.date};"${t.label.replace(/"/g, '""')}";${(t.amount / 100).toFixed(2).replace('.', ',')};${t.category}`).join('\n'), 'text/csv')}>
              Exporter transactions (CSV)
            </Button>
            <input ref={json} type="file" accept=".json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
            <Button variant="ghost" onClick={() => json.current?.click()}>
              Restaurer (JSON)
            </Button>
            <Button variant="danger" onClick={() => confirm('Supprimer définitivement toutes les données de cet appareil ?') && replace(null, 'delete')}>
              Tout supprimer
            </Button>
          </div>
          <p className="mt-3 text-[11px] text-ink-400">Stockage : uniquement ce navigateur. Aucun identifiant bancaire n’est demandé ni stocké. Aucune transaction n’est jamais exécutée.</p>
        </Card>
        <Card title="Journal d’audit">
          <ul className="max-h-64 space-y-1 overflow-y-auto font-mono text-[11px] text-ink-400">
            {state.audit.slice(0, 100).map((a) => (
              <li key={a.id}>
                {a.at.slice(0, 19).replace('T', ' ')} · <span className="text-ink-200">{a.action}</span> {a.detail}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Transactions() {
  const { state, today, update } = useFS();
  const [amt, setAmt] = useState(0);
  const [label, setLabel] = useState('');
  const [cat, setCat] = useState<Category>('alimentation');
  const [dir, setDir] = useState<'out' | 'in'>('out');
  const [k, setK] = useState(0);
  const add = () => {
    update('tx.add', (s) => ({ ...s, transactions: [{ id: uid('tx'), date: today, amount: dir === 'out' ? -amt : amt, label: label || cat, category: cat, accountId: s.accounts.find((a) => a.type === 'checking')?.id ?? 'manual', source: 'manual' }, ...s.transactions] }), `${formatEUR(amt)} ${cat}`);
    setAmt(0);
    setLabel('');
    setK((x) => x + 1);
  };
  return (
    <Card title="Transactions" subtitle={`${state.transactions.length} enregistrées`}>
      <div className="mb-4 grid gap-2 sm:grid-cols-5">
        <select className={inputCls} value={dir} onChange={(e) => setDir(e.target.value as 'out' | 'in')}>
          <option value="out">Dépense</option>
          <option value="in">Entrée</option>
        </select>
        <MoneyInput key={k} value={amt} onChange={setAmt} />
        <input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Libellé" />
        <select className={inputCls} value={cat} onChange={(e) => setCat(e.target.value as Category)}>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <Button onClick={add} disabled={amt <= 0}>
          Ajouter
        </Button>
      </div>
      <div className="max-h-80 overflow-y-auto">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-ink-800">
            {state.transactions.slice(0, 200).map((t) => (
              <tr key={t.id}>
                <td className="py-1.5 pr-2 text-ink-400">{t.date}</td>
                <td className="max-w-[220px] truncate pr-2">{t.label}</td>
                <td className="pr-2">
                  <select className="rounded bg-transparent text-xs text-ink-400" value={t.category} onChange={(e) => update('tx.recategorize', (s) => ({ ...s, transactions: s.transactions.map((x) => (x.id === t.id ? { ...x, category: e.target.value as Category } : x)) }), `${t.label} → ${e.target.value}`)}>
                    {CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </td>
                <td className="text-right">
                  <Money c={t.amount} sign />
                </td>
                <td className="w-8 text-right">
                  <button aria-label="Supprimer" className="text-ink-400 hover:text-rose-400" onClick={() => update('tx.delete', (s) => ({ ...s, transactions: s.transactions.filter((x) => x.id !== t.id) }), t.label)}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function Onboarding() {
  const { replace, today } = useStore();
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-6">
      <div>
        <div className="text-xs uppercase tracking-[0.2em] text-emerald-300">Freedom OS</div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Décidez où va votre argent, avant de le dépenser.</h1>
        <p className="mt-3 text-sm text-ink-400">Vos données restent dans ce navigateur. Aucun identifiant bancaire n’est demandé. Aucune transaction n’est exécutée.</p>
      </div>
      <div className="grid gap-3">
        <button onClick={() => replace(emptyState(), 'init.empty')} className="rounded-2xl border border-emerald-400/50 bg-emerald-400/10 p-4 text-left hover:bg-emerald-400/15">
          <div className="font-medium">Commencer avec mes données</div>
          <div className="text-sm text-ink-400">Saisissez comptes, revenus, charges, dettes, puis importez un CSV ou restaurez un fichier JSON.</div>
        </button>
        <button onClick={() => replace(demoState(today), 'init.demo')} className="rounded-2xl border border-ink-700 p-4 text-left hover:bg-ink-900">
          <div className="font-medium">Explorer avec un profil de démonstration</div>
          <div className="text-sm text-ink-400">Données 100 % fictives, clairement identifiées « DÉMO ».</div>
        </button>
      </div>
      <p className="text-[11px] text-ink-400">Freedom OS est un outil de pilotage personnel. Il ne constitue pas un conseil en investissement réglementé.</p>
    </div>
  );
}
