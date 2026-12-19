import { useEffect, useMemo, useState } from 'react';
import { useStore } from './store';
import { cx } from './components';
import { CommandCenter } from './pages/CommandCenter';
import { Firewall } from './pages/Firewall';
import { CashFlow, DailyBudget } from './pages/Budget';
import { DebtPage } from './pages/Debt';
import { DigitalTwin, Roadmap, WealthTracker } from './pages/Wealth';
import { Advisor, Behavioral, Reports } from './pages/Insights';
import { Onboarding, Settings } from './pages/Settings';
import { Reminders } from './pages/Reminders';
import { badgeCount } from '../engine/reminders';
import { Control } from './pages/Control';
import { TransactionsPage } from './pages/Transactions';
import { WeeklyReportPage } from './pages/WeeklyReport';
import { LockScreen } from './pages/Lock';
import { computeWeeklyEnvelope, cycleIdOf, weekStatus } from '../engine/weekly';
import { netWorth } from '../engine/wealth';

export type Page = 'control' | 'transactions' | 'weekreport' | 'command' | 'firewall' | 'budget' | 'cashflow' | 'debt' | 'wealth' | 'twin' | 'advisor' | 'roadmap' | 'behavior' | 'reports' | 'reminders' | 'settings';

const NAV: { id: Page; label: string; icon: string; mobile?: boolean }[] = [
  { id: 'control', label: 'Contrôle hebdo', icon: '⛊', mobile: true },
  { id: 'transactions', label: 'Transactions', icon: '≡', mobile: true },
  { id: 'weekreport', label: 'Bilan hebdo', icon: '▦', mobile: true },
  { id: 'command', label: 'Command Center', icon: '◎' },
  { id: 'firewall', label: 'Expense Firewall (détaillé)', icon: '⛨' },
  { id: 'budget', label: 'Daily Budget', icon: '◔' },
  { id: 'cashflow', label: 'Cash Flow', icon: '⇄' },
  { id: 'debt', label: 'Dettes', icon: '▼' },
  { id: 'wealth', label: 'Patrimoine', icon: '▲' },
  { id: 'twin', label: 'Digital Twin', icon: '◇' },
  { id: 'advisor', label: 'AI Advisor', icon: '✦', mobile: true },
  { id: 'roadmap', label: 'Freedom Roadmap', icon: '➚' },
  { id: 'behavior', label: 'Comportement', icon: '◐' },
  { id: 'reports', label: 'Rapports', icon: '▤' },
  { id: 'reminders', label: 'Rappels', icon: '◷' },
  { id: 'settings', label: 'Réglages & données', icon: '⚙', mobile: true },
];

export function App() {
  const { state, today, now, locked, vaultEnabled, lock, update } = useStore();
  const [page, setPage] = useState<Page>('control');
  const [menu, setMenu] = useState(false);
  const count = useMemo(() => {
    if (!state) return 0;
    const w = weekStatus(state, now);
    const readyDerog = state.derogations.filter((d) => d.status === 'pending' && Date.parse(d.readyAt) <= Date.now()).length;
    return badgeCount(state, today) + (w.level === 90 || w.level === 100 || w.level === 'over' ? 1 : 0) + readyDerog;
  }, [state, today, now]);
  // Ouverture du cycle hebdomadaire : l'enveloppe est figée à la première ouverture de la semaine (lundi 07:00 Paris).
  const weekId = cycleIdOf(now.date, now.time);
  useEffect(() => {
    if (!state || state.weeklyCycles.some((c) => c.weekId === weekId)) return;
    const comp = computeWeeklyEnvelope(state, weekId, now.date);
    update('cycle.open', (s) => (s.weeklyCycles.some((c) => c.weekId === weekId) ? s : { ...s, weeklyCycles: [{ weekId, envelope: comp.amount, computedAt: new Date().toISOString(), netWorthStart: netWorth(s).net, basis: comp.basis }, ...s.weeklyCycles].slice(0, 104) }), `Semaine du ${weekId} : enveloppe ${comp.amount / 100} €`);
  }, [state, weekId, now.date, update]);
  useEffect(() => {
    // Pastille sur l'icône de l'app installée (iOS 16.4+, si l'autorisation de notifications est accordée).
    const n = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    (count > 0 ? n.setAppBadge?.(count) : n.clearAppBadge?.())?.catch(() => {});
  }, [count]);
  if (locked) return <LockScreen />;
  if (!state) return <Onboarding />;
  const go = (p: Page) => {
    setPage(p);
    setMenu(false);
    window.scrollTo({ top: 0 });
  };
  const current = NAV.find((n) => n.id === page)!;

  return (
    <div className="min-h-screen lg:flex">
      <aside className={cx('fixed inset-y-0 left-0 z-30 w-64 border-r border-ink-800 bg-ink-950/95 p-4 backdrop-blur transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0', menu ? 'translate-x-0' : '-translate-x-full')}>
        <div className="mb-6 px-2">
          <div className="text-sm font-semibold tracking-tight">Freedom OS</div>
          <div className="text-[11px] text-ink-400">Every euro has a mission.</div>
        </div>
        <nav className="space-y-0.5">
          {NAV.map((n) => (
            <button key={n.id} onClick={() => go(n.id)} className={cx('flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm', page === n.id ? 'bg-ink-800 text-white' : 'text-ink-400 hover:bg-ink-900 hover:text-ink-200')}>
              <span className="w-4 text-center text-xs">{n.icon}</span>
              {n.label}
            </button>
          ))}
        </nav>
        <div className="absolute bottom-4 left-4 right-4 rounded-lg border border-ink-800 p-3 text-[11px] text-ink-400">
          Mode <b className="text-ink-200">{state.profile.mode}</b>
          {state.profile.isDemo && <div className="mt-1 text-amber-300">Profil DÉMO — données fictives</div>}
        </div>
      </aside>
      {menu && <div className="fixed inset-0 z-20 bg-black/50 lg:hidden" onClick={() => setMenu(false)} />}

      <main className="min-w-0 flex-1 pb-24 lg:pb-8">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-ink-800 bg-ink-950/85 px-4 py-3 backdrop-blur sm:px-6" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
          <div className="flex items-center gap-3">
            <button className="rounded-md border border-ink-700 px-2 py-1 text-sm lg:hidden" onClick={() => setMenu(true)} aria-label="Menu">
              ☰
            </button>
            <h1 className="text-base font-semibold tracking-tight">{current.label}</h1>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-ink-400 sm:inline">{state.profile.displayName}</span>
            {vaultEnabled && (
              <button onClick={lock} aria-label="Verrouiller" className="rounded-md border border-ink-700 px-2 py-1 text-sm">
                🔒
              </button>
            )}
            <button onClick={() => go('reminders')} aria-label={`Rappels : ${count}`} className="relative rounded-md border border-ink-700 px-2 py-1 text-sm">
              ◷
              {count > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">{count}</span>}
            </button>
          </div>
        </header>
        {state.profile.isDemo && <div className="border-b border-amber-500/30 bg-amber-500/10 px-6 py-1.5 text-center text-xs text-amber-200">Profil de démonstration : toutes les données sont fictives.</div>}
        <div className="mx-auto max-w-7xl p-4 sm:p-6">
          {page === 'control' && <Control go={go} />}
          {page === 'transactions' && <TransactionsPage />}
          {page === 'weekreport' && <WeeklyReportPage />}
          {page === 'command' && <CommandCenter go={go} />}
          {page === 'firewall' && <Firewall />}
          {page === 'budget' && <DailyBudget />}
          {page === 'cashflow' && <CashFlow />}
          {page === 'debt' && <DebtPage />}
          {page === 'wealth' && <WealthTracker />}
          {page === 'twin' && <DigitalTwin />}
          {page === 'advisor' && <Advisor />}
          {page === 'roadmap' && <Roadmap />}
          {page === 'behavior' && <Behavioral />}
          {page === 'reports' && <Reports />}
          {page === 'reminders' && <Reminders />}
          {page === 'settings' && <Settings />}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 flex border-t border-ink-800 bg-ink-950/95 backdrop-blur lg:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {NAV.filter((n) => n.mobile).map((n) => (
          <button key={n.id} onClick={() => go(n.id)} className={cx('flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px]', page === n.id ? 'text-emerald-300' : 'text-ink-400')}>
            <span className="text-base">{n.icon}</span>
            {n.label.split(' ')[0]}
          </button>
        ))}
      </nav>
    </div>
  );
}
