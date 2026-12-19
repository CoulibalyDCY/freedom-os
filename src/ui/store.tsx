// Stockage local-first : l'état est conservé dans le navigateur (localStorage), jamais envoyé à un serveur.
// Option : chiffrement au repos par code (AES-GCM) — voir src/security/vault.ts.
// Toute modification passe par `update`, qui écrit une entrée dans le journal d'audit.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FinancialState } from '../engine/types';
import { emptyState } from '../data/demo';
import { parisNow, uid } from '../engine/util';
import { VAULT_KEY, createSession, isVaultBlob, lockoutMs, open, seal, type VaultBlob, type VaultSession } from '../security/vault';

const KEY = 'freedom-os/state/v1';
const FAIL_KEY = 'freedom-os/vault/failures';
export const AUTO_LOCK_MS = 5 * 60_000;

/** Complète un état ancien (sans rappels, cycles, etc.) avec les valeurs par défaut. */
export function migrate(s: FinancialState): FinancialState {
  const e = emptyState();
  return {
    ...e,
    ...s,
    profile: { ...e.profile, ...s.profile },
    reminderSettings: { ...e.reminderSettings, ...(s.reminderSettings ?? {}) },
    reminders: s.reminders ?? [],
    dismissedReminders: s.dismissedReminders ?? [],
    weeklyCycles: s.weeklyCycles ?? [],
    derogations: s.derogations ?? [],
  };
}

function loadPlain(): FinancialState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as FinancialState;
    return s.version === 1 ? migrate(s) : null;
  } catch {
    return null;
  }
}

function loadVault(): VaultBlob | null {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return isVaultBlob(v) ? v : null;
  } catch {
    return null;
  }
}

interface Store {
  state: FinancialState | null;
  today: string;
  /** Date et heure Europe/Paris, rafraîchies chaque minute. */
  now: { date: string; time: string };
  locked: boolean;
  vaultEnabled: boolean;
  update: (action: string, fn: (s: FinancialState) => FinancialState, detail?: string) => void;
  replace: (s: FinancialState | null, action: string) => void;
  unlock: (secret: string) => Promise<{ ok: boolean; waitMs: number }>;
  lock: () => void;
  enableVault: (secret: string) => Promise<void>;
  disableVault: () => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [vaultEnabled, setVaultEnabled] = useState(() => loadVault() !== null);
  const [state, setState] = useState<FinancialState | null>(() => (loadVault() ? null : loadPlain()));
  const [locked, setLocked] = useState(() => loadVault() !== null);
  const session = useRef<VaultSession | null>(null);
  const writeSeq = useRef(0);
  const [now, setNow] = useState(() => parisNow());
  const today = now.date;

  useEffect(() => {
    const t = setInterval(() => setNow(parisNow()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Écriture : chiffrée si le coffre est actif, sinon en clair. Un état nul (verrouillé) n'efface jamais rien.
  useEffect(() => {
    if (!state) return;
    const seq = ++writeSeq.current;
    if (session.current) {
      const s = session.current;
      void seal(s, state).then((blob) => {
        if (seq !== writeSeq.current) return;
        localStorage.setItem(VAULT_KEY, JSON.stringify(blob));
        localStorage.removeItem(KEY);
      });
    } else if (!vaultEnabled) localStorage.setItem(KEY, JSON.stringify(state));
  }, [state, vaultEnabled]);

  const lock = useCallback(() => {
    if (!session.current) return;
    session.current = null;
    setState(null);
    setLocked(true);
  }, []);

  // Verrouillage automatique après 5 minutes en arrière-plan.
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else {
        if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) lock();
        setNow(parisNow());
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [lock]);

  const withAudit = (s: FinancialState, action: string, detail = ''): FinancialState => ({
    ...s,
    audit: [{ id: uid('au'), at: new Date().toISOString(), action, detail }, ...s.audit].slice(0, 1000),
  });

  const update = useCallback<Store['update']>((action, fn, detail) => setState((s) => (s ? withAudit(fn(s), action, detail) : s)), []);
  const replace = useCallback<Store['replace']>((s, action) => {
    if (!s) {
      localStorage.removeItem(KEY);
      localStorage.removeItem(VAULT_KEY);
      localStorage.removeItem(FAIL_KEY);
      session.current = null;
      setVaultEnabled(false);
      setLocked(false);
    }
    setState(s ? withAudit(s, action) : null);
  }, []);

  const unlock = useCallback<Store['unlock']>(async (secret) => {
    const fails = Number(localStorage.getItem(FAIL_KEY) ?? 0);
    const last = Number(localStorage.getItem(`${FAIL_KEY}/at`) ?? 0);
    const wait = last + lockoutMs(fails) - Date.now();
    if (wait > 0) return { ok: false, waitMs: wait };
    const blob = loadVault();
    if (!blob) return { ok: false, waitMs: 0 };
    const r = await open<FinancialState>(blob, secret);
    if (!r) {
      localStorage.setItem(FAIL_KEY, String(fails + 1));
      localStorage.setItem(`${FAIL_KEY}/at`, String(Date.now()));
      return { ok: false, waitMs: lockoutMs(fails + 1) };
    }
    localStorage.removeItem(FAIL_KEY);
    session.current = r.session;
    setLocked(false);
    setState(withAudit(migrate(r.data), 'security.unlock'));
    return { ok: true, waitMs: 0 };
  }, []);

  const enableVault = useCallback<Store['enableVault']>(async (secret) => {
    session.current = await createSession(secret);
    setVaultEnabled(true);
    setState((s) => (s ? withAudit(s, 'security.vault.enable', 'Chiffrement local activé') : s));
  }, []);

  const disableVault = useCallback(() => {
    session.current = null;
    localStorage.removeItem(VAULT_KEY);
    setVaultEnabled(false);
    setState((s) => (s ? withAudit(s, 'security.vault.disable', 'Chiffrement local désactivé') : s));
  }, []);

  const value = useMemo(() => ({ state, today, now, locked, vaultEnabled, update, replace, unlock, lock, enableVault, disableVault }), [state, today, now, locked, vaultEnabled, update, replace, unlock, lock, enableVault, disableVault]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const c = useContext(Ctx);
  if (!c) throw new Error('StoreProvider manquant');
  return c;
}

/** À n'utiliser que sous un état initialisé. */
export function useFS(): Store & { state: FinancialState } {
  const s = useStore();
  if (!s.state) throw new Error('État non initialisé');
  return s as Store & { state: FinancialState };
}
