// Stockage local-first : l'état est conservé dans le navigateur (localStorage), jamais envoyé à un serveur.
// Toute modification passe par `update`, qui écrit une entrée dans le journal d'audit.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FinancialState } from '../engine/types';
import { emptyState } from '../data/demo';
import { todayISO, uid } from '../engine/util';

const KEY = 'freedom-os/state/v1';

/** Complète un état ancien (sans rappels, etc.) avec les valeurs par défaut. */
export function migrate(s: FinancialState): FinancialState {
  const e = emptyState();
  return { ...e, ...s, profile: { ...e.profile, ...s.profile }, reminderSettings: { ...e.reminderSettings, ...(s.reminderSettings ?? {}) }, reminders: s.reminders ?? [], dismissedReminders: s.dismissedReminders ?? [] };
}

function load(): FinancialState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as FinancialState;
    return s.version === 1 ? migrate(s) : null;
  } catch {
    return null;
  }
}

interface Store {
  state: FinancialState | null;
  today: string;
  update: (action: string, fn: (s: FinancialState) => FinancialState, detail?: string) => void;
  replace: (s: FinancialState | null, action: string) => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FinancialState | null>(() => load());
  const today = todayISO();

  useEffect(() => {
    if (state) localStorage.setItem(KEY, JSON.stringify(state));
    else localStorage.removeItem(KEY);
  }, [state]);

  const withAudit = (s: FinancialState, action: string, detail = ''): FinancialState => ({
    ...s,
    audit: [{ id: uid('au'), at: new Date().toISOString(), action, detail }, ...s.audit].slice(0, 1000),
  });

  const update = useCallback<Store['update']>((action, fn, detail) => setState((s) => (s ? withAudit(fn(s), action, detail) : s)), []);
  const replace = useCallback<Store['replace']>((s, action) => setState(s ? withAudit(s, action) : null), []);

  const value = useMemo(() => ({ state, today, update, replace }), [state, today, update, replace]);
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
