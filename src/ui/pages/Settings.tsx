import { useRef, useState } from 'react';
import { migrate, useFS, useStore } from '../store';
import { Button, Card, Field, MoneyInput, cx, inputCls } from '../components';
import type { FinancialState, Mode } from '../../engine/types';
import { MIN_SECRET_LENGTH } from '../../security/vault';
import { demoState, emptyState } from '../../data/demo';
import { describeMerge, mergeStates } from '../../engine/merge';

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
  const json = useRef<HTMLInputElement>(null);
  const mergeInput = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');

  const importJson = async (f: File) => {
    try {
      const s = JSON.parse(await f.text()) as FinancialState;
      if (s.version !== 1 || !s.profile) throw new Error();
      replace(migrate(s), 'import.json');
      setMsg('Données restaurées.');
    } catch {
      setMsg('Fichier JSON invalide.');
    }
  };

  const mergeJson = async (f: File) => {
    try {
      const s = JSON.parse(await f.text()) as FinancialState;
      if (s.version !== 1 || !s.profile) throw new Error();
      const { state: merged, report } = mergeStates(state, migrate(s));
      const summary = describeMerge(report);
      if (!confirm(`Fusionner « ${f.name} » avec vos données actuelles ?\n\n${summary}\n\nRien ne sera supprimé ni écrasé (seuls les soldes plus récents sont mis à jour).`)) {
        setMsg('Fusion annulée.');
        return;
      }
      replace(merged, 'import.merge');
      setMsg('Fusion effectuée :\n' + summary);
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
            <Field label="Fonds de sécurité à protéger (€)">
              <MoneyInput value={p.safetyFund} onChange={(v) => setP('safetyFund', v)} />
            </Field>
            <Field label="Date clé (ex. livraison)">
              <input type="date" className={inputCls} value={p.deliveryDate ?? ''} onChange={(e) => setP('deliveryDate', e.target.value || null)} />
            </Field>
            <Field label="Délai de réflexion (heures)">
              <input className={inputCls} inputMode="numeric" value={p.coolingOffHours} onChange={(e) => setP('coolingOffHours', Number(e.target.value) || 24)} />
            </Field>
          </div>
        </Card>
      </div>

      <Security />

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
            <input ref={mergeInput} type="file" accept=".json" className="hidden" onChange={(e) => { if (e.target.files?.[0]) mergeJson(e.target.files[0]); e.target.value = ''; }} />
            <Button variant="ghost" onClick={() => mergeInput.current?.click()}>
              Importer et fusionner (JSON)
            </Button>
            <Button variant="danger" onClick={() => confirm('Supprimer définitivement toutes les données de cet appareil ?') && replace(null, 'delete')}>
              Tout supprimer
            </Button>
          </div>
          {msg && <p className="mt-3 whitespace-pre-line text-sm text-ink-200">{msg}</p>}
          <p className="mt-2 text-[11px] text-ink-400">« Restaurer » remplace toutes les données. « Importer et fusionner » ajoute seulement ce qui manque (transactions sans doublons, nouveaux comptes, dettes, rappels…) et garde vos réglages.</p>
          <p className="mt-3 text-[11px] text-ink-400">L’export JSON n’est pas chiffré : conservez-le dans un endroit sûr (iCloud Drive avec protection avancée, coffre de mots de passe). Stockage : uniquement ce navigateur. Aucun identifiant bancaire n’est demandé ni stocké. Aucune transaction n’est jamais exécutée.</p>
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

function Security() {
  const { vaultEnabled, enableVault, disableVault, lock } = useStore();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState('');
  const strong = a.length >= 12;
  const enable = async () => {
    if (a !== b) return setMsg('Les deux saisies diffèrent.');
    try {
      await enableVault(a);
      setA('');
      setB('');
      setMsg('Chiffrement activé. Conservez votre code : sans lui, les données sont irrécupérables (gardez une sauvegarde JSON).');
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <Card title="Sécurité" subtitle="Chiffrement des données sur cet appareil (AES-GCM 256 bits, clé dérivée du code par PBKDF2-SHA256, 310 000 itérations)">
      {vaultEnabled ? (
        <div className="space-y-2 text-sm">
          <p className="text-emerald-300">Données chiffrées. Verrouillage automatique après 5 minutes en arrière-plan.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={lock}>Verrouiller maintenant</Button>
            <Button variant="danger" onClick={() => confirm('Désactiver le chiffrement ? Les données seront de nouveau stockées en clair sur cet appareil.') && disableVault()}>Désactiver le chiffrement</Button>
          </div>
          <p className="text-[11px] text-ink-400">Pour changer de code : désactivez puis réactivez avec le nouveau code.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Code ou phrase de passe" hint={`${MIN_SECRET_LENGTH} caractères minimum ; 12 ou plus recommandés.`}>
            <input type="password" autoComplete="new-password" className={inputCls} value={a} onChange={(e) => setA(e.target.value)} />
          </Field>
          <Field label="Confirmation">
            <input type="password" autoComplete="new-password" className={inputCls} value={b} onChange={(e) => setB(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button disabled={a.length < MIN_SECRET_LENGTH} onClick={enable}>Activer le chiffrement</Button>
          </div>
          {a && !strong && <p className="text-[11px] text-amber-200 sm:col-span-3">Un code court protège contre un accès rapide au téléphone, mais pas contre une attaque sur une copie des données : préférez une phrase de passe d’au moins 12 caractères.</p>}
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-ink-200">{msg}</p>}
      <p className="mt-3 text-[11px] text-ink-400">Aucun identifiant bancaire, code PIN, cryptogramme ou numéro de carte n’est demandé ni stocké. Freedom OS ne réalise aucune opération bancaire.</p>
    </Card>
  );
}
