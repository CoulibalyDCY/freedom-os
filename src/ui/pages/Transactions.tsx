import { useRef, useState } from 'react';
import { useFS } from '../store';
import { Button, CATEGORIES, Card, Field, Money, MoneyInput, StatusBadge, cx, inputCls } from '../components';
import { categorize, parseTransactionsCsv } from '../../engine/csv';
import { makeExtId, mergeTransactions, parseQuickLines, transactionAlerts } from '../../engine/txintel';
import { countsInEnvelope } from '../../engine/weekly';
import { formatEUR, uid } from '../../engine/util';
import type { Category, Transaction } from '../../engine/types';

/** Statut réel de chaque source : aucune intégration n'est présentée comme opérationnelle si elle ne l'est pas. */
const INTEGRATIONS: { source: string; status: 'ok' | 'semi' | 'no'; how: string }[] = [
  { source: 'LCL', status: 'semi', how: 'Import CSV (export de l’espace client). Connexion Open Banking : non disponible, elle exige un agrégateur agréé DSP2 et un serveur.' },
  { source: 'Revolut', status: 'semi', how: 'Import CSV du relevé (Revolut → Relevé → Excel/CSV), formats FR et EN reconnus, opérations annulées ignorées.' },
  { source: 'PayPal', status: 'semi', how: 'Import CSV des activités (colonnes Date, Heure, Nom, Net, État). Attention aux doublons avec les prélèvements PayPal côté banque : ils sont signalés.' },
  { source: 'Sumeria / Lydia', status: 'semi', how: 'Pas d’API publique ni d’export CSV connus : saisie rapide ou collage de lignes.' },
  { source: 'Apple Pay', status: 'semi', how: 'Pas d’accès direct (Apple ne le permet pas). Automatisation iOS « Transaction » (Raccourcis) qui prépare une ligne à coller ici — voir ci-dessous.' },
  { source: 'Cartes physiques et virtuelles', status: 'semi', how: 'Via le relevé CSV de la banque émettrice, ou l’automatisation Apple Pay si la carte est dans Wallet.' },
  { source: 'Virements et prélèvements', status: 'semi', how: 'Présents dans les relevés CSV ; les prélèvements prévus sont déclarés dans Cash Flow.' },
  { source: 'Blocage réel d’un paiement', status: 'no', how: 'Impossible sans intégration bancaire autorisée : les refus de Freedom OS sont consultatifs.' },
];

export function TransactionsPage() {
  const { state, update } = useFS();
  const [msg, setMsg] = useState('');
  const say = (m: string) => setMsg(m);
  const add = (incoming: Transaction[], action: string, detail: string) => {
    const r = mergeTransactions(state.transactions, incoming);
    update(action, (s) => ({ ...s, transactions: mergeTransactions(s.transactions, incoming).merged }), `${detail} : ${r.added.length} ajoutée(s), ${r.duplicates} doublon(s)`);
    return r;
  };

  return (
    <div className="space-y-4">
      <QuickAdd onAdd={(t) => {
        const r = add([t], 'tx.quick', t.label);
        say(r.duplicates ? 'Doublon détecté : transaction déjà enregistrée.' : `${t.label} ${formatEUR(-t.amount)} enregistré.`);
      }} />
      {msg && <p className="rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-sm text-ink-200">{msg}</p>}
      <BalanceUpdate />
      <div className="grid gap-4 lg:grid-cols-2">
        <PasteImport onImport={(xs, errors) => {
          const r = add(xs, 'tx.paste', 'Collage');
          say(`${r.added.length} transaction(s) ajoutée(s), ${r.duplicates} doublon(s) ignoré(s). ${errors.join(' ')}`);
        }} />
        <CsvImport onImport={(xs, skipped, errors, name) => {
          const r = add(xs, 'import.csv', name);
          say(`${r.added.length} transaction(s) importée(s), ${r.duplicates} doublon(s), ${skipped} ligne(s) ignorée(s). ${errors.join(' ')}`);
        }} />
      </div>
      <Card title="Anti-contournement">
        <label className="flex items-start gap-2 text-sm text-ink-200">
          <input type="checkbox" className="mt-1" checked={state.profile.countTransfersAsSpending} onChange={(e) => update('profile.countTransfersAsSpending', (s) => ({ ...s, profile: { ...s.profile, countTransfersAsSpending: e.target.checked } }), String(e.target.checked))} />
          <span>
            Compter les virements vers mes propres comptes comme des dépenses.
            <span className="block text-xs text-ink-400">Laissez activé tant que les dépenses Revolut / Sumeria ne sont pas saisies ou importées : sinon, déplacer l’argent vers un autre compte permettrait de contourner l’enveloppe. Désactivez-le uniquement quand toutes les dépenses de ces comptes sont enregistrées.</span>
          </span>
        </label>
      </Card>
      <Integrations />
      <TransactionList />
    </div>
  );
}

function QuickAdd({ onAdd }: { onAdd: (t: Transaction) => void }) {
  const { state, now } = useFS();
  const [merchant, setMerchant] = useState('');
  const [amt, setAmt] = useState(0);
  const [dir, setDir] = useState<'out' | 'in'>('out');
  const [acc, setAcc] = useState(state.accounts.find((a) => a.type === 'checking')?.id ?? state.accounts[0]?.id ?? 'manual');
  const [date, setDate] = useState(now.date);
  const [time, setTime] = useState(now.time);
  const [cat, setCat] = useState<Category | ''>('');
  const [k, setK] = useState(0);
  const submit = () => {
    const amount = dir === 'out' ? -amt : amt;
    const t: Transaction = { id: uid('tx'), date, time, amount, label: merchant.trim() || 'Dépense', category: cat || categorize(merchant, amount), accountId: acc, source: 'manual' };
    onAdd({ ...t, extId: makeExtId(t) });
    setAmt(0);
    setMerchant('');
    setCat('');
    setK((x) => x + 1);
  };
  return (
    <Card title="Saisie rapide" subtitle="Montant, commerçant, compte, date et heure. La catégorie est déduite du commerçant.">
      <div className="grid gap-2 sm:grid-cols-4">
        <select className={inputCls} value={dir} onChange={(e) => setDir(e.target.value as 'out' | 'in')}>
          <option value="out">Dépense</option>
          <option value="in">Entrée</option>
        </select>
        <MoneyInput key={k} value={amt} onChange={setAmt} />
        <input className={inputCls} value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="Commerçant" />
        <select className={inputCls} value={acc} onChange={(e) => setAcc(e.target.value)}>
          {state.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} />
        <select className={inputCls} value={cat} onChange={(e) => setCat(e.target.value as Category | '')}>
          <option value="">Catégorie automatique</option>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <Button onClick={submit} disabled={amt <= 0}>
          Enregistrer
        </Button>
      </div>
    </Card>
  );
}

function BalanceUpdate() {
  const { state, now, update } = useFS();
  const [vals, setVals] = useState<Record<string, number>>({});
  return (
    <Card title="Soldes réels" subtitle="À mettre à jour au moins une fois par semaine : au-delà de 7 jours, aucune dépense discrétionnaire n’est approuvée automatiquement.">
      <div className="grid gap-3 sm:grid-cols-2">
        {state.accounts.map((a) => (
          <div key={a.id} className="flex items-end gap-2">
            <Field label={`${a.name} · au ${a.asOf}`}>
              <MoneyInput allowNegative value={vals[a.id] ?? a.balance} onChange={(v) => setVals((x) => ({ ...x, [a.id]: v }))} />
            </Field>
            <StatusBadge s={a.status} />
            <Button variant="ghost" disabled={vals[a.id] === undefined} onClick={() => {
              const v = vals[a.id];
              update('account.balance', (s) => ({ ...s, accounts: s.accounts.map((x) => (x.id === a.id ? { ...x, balance: v, asOf: now.date, status: 'actual' } : x)) }), `${a.name} : ${formatEUR(v)}`);
              setVals((x) => {
                const { [a.id]: _, ...rest } = x;
                return rest;
              });
            }}>
              Valider
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function PasteImport({ onImport }: { onImport: (t: Transaction[], errors: string[]) => void }) {
  const { state, now } = useFS();
  const [text, setText] = useState('');
  const paste = async () => {
    try {
      setText(await navigator.clipboard.readText());
    } catch {
      /* collage manuel possible */
    }
  };
  return (
    <Card title="Coller des lignes (Raccourci Apple Pay)" subtitle="Une ligne par dépense : date heure;montant;commerçant;carte">
      <textarea className={cx(inputCls, 'font-mono text-xs')} rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={'2026-12-19 14:32;12,50;Carrefour City;Revolut\n2026-12-19 19:05;8,90;Uber Eats;LCL'} />
      <div className="mt-2 flex gap-2">
        <Button variant="ghost" onClick={paste}>Coller</Button>
        <Button disabled={!text.trim()} onClick={() => {
          const r = parseQuickLines(text, state.accounts, now.date);
          onImport(r.transactions, r.errors);
          setText('');
        }}>
          Importer
        </Button>
      </div>
    </Card>
  );
}

function CsvImport({ onImport }: { onImport: (t: Transaction[], skipped: number, errors: string[], name: string) => void }) {
  const { state } = useFS();
  const file = useRef<HTMLInputElement>(null);
  const [ownNames, setOwnNames] = useState('');
  const [acc, setAcc] = useState(state.accounts[0]?.id ?? '');
  const importCsv = async (f: File) => {
    const names = ownNames.split(',').map((x) => x.trim()).filter(Boolean);
    const r = parseTransactionsCsv(await f.text(), acc || 'import', names);
    onImport(r.transactions.map((t) => ({ ...t, extId: makeExtId(t) })), r.skipped, r.errors, f.name);
  };
  return (
    <Card title="Importer un relevé (CSV)" subtitle="LCL, Revolut, PayPal… Lu dans le navigateur, rien n’est envoyé. Doublons écartés automatiquement.">
      <div className="grid gap-2">
        <select className={inputCls} value={acc} onChange={(e) => setAcc(e.target.value)}>
          {state.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <input className={inputCls} value={ownNames} onChange={(e) => setOwnNames(e.target.value)} placeholder="Vos noms (virements internes), séparés par des virgules" />
        <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && importCsv(e.target.files[0])} />
        <Button onClick={() => file.current?.click()}>Choisir un fichier CSV</Button>
      </div>
    </Card>
  );
}

function Integrations() {
  return (
    <Card title="Sources de transactions" subtitle="Statut réel de chaque intégration">
      <ul className="divide-y divide-ink-800 text-sm">
        {INTEGRATIONS.map((i) => (
          <li key={i.source} className="flex gap-3 py-2">
            <span className={cx('mt-0.5 w-24 shrink-0 text-[11px] font-semibold uppercase', i.status === 'ok' ? 'text-emerald-300' : i.status === 'semi' ? 'text-amber-200' : 'text-rose-300')}>{i.status === 'ok' ? 'Automatique' : i.status === 'semi' ? 'Import / saisie' : 'Indisponible'}</span>
            <span>
              <span className="text-ink-200">{i.source}</span> <span className="text-ink-400">— {i.how}</span>
            </span>
          </li>
        ))}
      </ul>
      <details className="mt-3 text-xs text-ink-400">
        <summary className="cursor-pointer text-ink-200">Configurer l’automatisation Apple Pay (iOS 17 ou plus)</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Raccourcis → Automatisation → Nouvelle automatisation → <b>Transaction</b>. Choisissez vos cartes Wallet, puis « Exécuter immédiatement ».</li>
          <li>Action <b>Formater la date</b> : date actuelle, format personnalisé <code>yyyy-MM-dd HH:mm</code>.</li>
          <li>Action <b>Texte</b> : <code>[Date formatée];[Montant];[Commerçant];[Carte]</code> (variables proposées par l’automatisation).</li>
          <li>Action <b>Ajouter à la note</b> « Freedom OS – dépenses » (ou Copier dans le presse-papiers).</li>
          <li>Dans Freedom OS : copiez les lignes de la note, puis « Coller » → « Importer ». Les doublons sont écartés.</li>
        </ol>
        <p className="mt-2">Limites : configuration à vérifier sur votre iPhone (non testée sur appareil) ; seuls les paiements Apple Pay passent par cette automatisation ; aucune donnée n’est transmise à un serveur.</p>
      </details>
    </Card>
  );
}

function TransactionList() {
  const { state, today, update } = useFS();
  const alerts = transactionAlerts(state, today, 90);
  const flagged = new Map<string, string>();
  for (const a of alerts) for (const id of a.txIds) if (!flagged.has(id)) flagged.set(id, a.kind);
  return (
    <Card title="Transactions" subtitle={`${state.transactions.length} enregistrées · ● = imputée sur l’enveloppe hebdomadaire`}>
      <div className="max-h-[28rem] overflow-y-auto">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-ink-800">
            {state.transactions.slice(0, 300).map((t) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap py-1.5 pr-2 text-xs text-ink-400">
                  {t.date}
                  {t.time ? ` ${t.time}` : ''}
                </td>
                <td className="max-w-[200px] truncate pr-2">
                  {countsInEnvelope(state, t) && <span className="mr-1 text-emerald-400">●</span>}
                  {t.label}
                  {flagged.get(t.id) && <span className="ml-1 rounded bg-amber-300/15 px-1 text-[10px] text-amber-200">{flagged.get(t.id) === 'duplicate' ? 'doublon ?' : flagged.get(t.id)}</span>}
                </td>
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
