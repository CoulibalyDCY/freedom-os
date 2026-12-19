import { useState } from 'react';
import { useStore } from '../store';
import { Button, inputCls } from '../components';

export function LockScreen() {
  const { unlock, replace } = useStore();
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const r = await unlock(secret);
    setBusy(false);
    setSecret('');
    if (!r.ok) setErr(r.waitMs > 0 ? `Trop d’essais. Réessayez dans ${Math.ceil(r.waitMs / 1000)} s.` : 'Code incorrect.');
  };
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form className="w-full max-w-xs space-y-4 text-center" onSubmit={(e) => (e.preventDefault(), void submit())}>
        <div className="text-3xl">🔒</div>
        <div>
          <div className="text-lg font-semibold">Freedom OS</div>
          <div className="text-xs text-ink-400">Données chiffrées sur cet appareil</div>
        </div>
        <input type="password" autoComplete="current-password" inputMode="text" className={inputCls} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Code ou phrase de passe" autoFocus />
        <Button type="submit" className="w-full" disabled={!secret || busy}>
          {busy ? 'Déchiffrement…' : 'Déverrouiller'}
        </Button>
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button type="button" className="text-[11px] text-ink-400 underline" onClick={() => confirm('Code oublié : les données chiffrées sont irrécupérables. Tout effacer et repartir de zéro (restauration possible depuis une sauvegarde JSON) ?') && replace(null, 'delete')}>
          Code oublié ?
        </button>
      </form>
    </div>
  );
}
