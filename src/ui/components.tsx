import { useState, type ReactNode } from 'react';
import type { Cents, Category, DataStatus, Verdict } from '../engine/types';
import { formatEUR } from '../engine/util';

export const CATEGORIES: Category[] = ['logement', 'alimentation', 'transport', 'sante', 'energie', 'telecom', 'abonnements', 'loisirs', 'shopping', 'voyage', 'formation', 'famille', 'impots', 'banque', 'credit', 'epargne', 'transfert_interne', 'revenu', 'autre'];

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Money({ c, sign, className, decimals }: { c: Cents; sign?: boolean; className?: string; decimals?: boolean }) {
  return <span className={cx('tabular-nums', c < 0 ? 'text-rose-400' : '', className)}>{formatEUR(c, { sign, decimals })}</span>;
}

export function Card({ title, subtitle, children, className, right }: { title?: string; subtitle?: string; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={cx('rounded-2xl border border-ink-700/70 bg-ink-900/80 p-4 sm:p-5', className)}>
      {(title || right) && (
        <header className="mb-3 flex items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-[13px] font-semibold uppercase tracking-wider text-ink-400">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-400/80">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'bad' | 'warn' }) {
  return (
    <div>
      <div className="text-xs text-ink-400">{label}</div>
      <div className={cx('mt-1 text-2xl font-semibold tabular-nums tracking-tight', tone === 'good' && 'text-emerald-400', tone === 'bad' && 'text-rose-400', tone === 'warn' && 'text-amber-300')}>{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-400">{hint}</div>}
    </div>
  );
}

export const VERDICT_STYLE: Record<Verdict, { label: string; cls: string; dot: string }> = {
  APPROVED: { label: 'APPROVED', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300', dot: '🟢' },
  CONDITIONAL: { label: 'CONDITIONAL', cls: 'border-yellow-400/40 bg-yellow-400/10 text-yellow-200', dot: '🟡' },
  DELAY: { label: 'DELAY', cls: 'border-orange-400/40 bg-orange-400/10 text-orange-200', dot: '🟠' },
  BLOCKED: { label: 'BLOCKED', cls: 'border-rose-500/40 bg-rose-500/10 text-rose-300', dot: '🔴' },
};

export function StatusBadge({ s }: { s: DataStatus }) {
  const m = { actual: ['actualisée', 'text-emerald-300 border-emerald-500/30'], historical: ['historique', 'text-amber-300 border-amber-500/30'], assumption: ['hypothèse', 'text-sky-300 border-sky-500/30'] }[s];
  return <span className={cx('rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide', m[1])}>{m[0]}</span>;
}

export function Button({ children, onClick, variant = 'primary', type = 'button', disabled, className }: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost' | 'danger'; type?: 'button' | 'submit'; disabled?: boolean; className?: string }) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'rounded-lg px-3 py-2 text-sm font-medium transition disabled:opacity-40',
        variant === 'primary' && 'bg-emerald-400 text-ink-950 hover:bg-emerald-300',
        variant === 'ghost' && 'border border-ink-700 text-ink-200 hover:bg-ink-800',
        variant === 'danger' && 'border border-rose-500/50 text-rose-300 hover:bg-rose-500/10',
        className,
      )}
    >
      {children}
    </button>
  );
}

export const inputCls = 'w-full rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-sm text-ink-200 outline-none focus:border-emerald-400/70';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-ink-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-ink-400/80">{hint}</span>}
    </label>
  );
}

/** Saisie en euros, stockage en centimes. */
export function MoneyInput({ value, onChange, allowNegative }: { value: Cents; onChange: (c: Cents) => void; allowNegative?: boolean }) {
  const [raw, setRaw] = useState<string>(value ? String(value / 100).replace('.', ',') : '');
  return (
    <input
      inputMode="decimal"
      className={inputCls}
      value={raw}
      placeholder="0,00"
      onChange={(e) => {
        setRaw(e.target.value);
        const n = Number(e.target.value.replace(/\s/g, '').replace(',', '.'));
        if (Number.isFinite(n)) onChange(Math.round((allowNegative ? n : Math.abs(n)) * 100));
      }}
    />
  );
}

export interface Column<T> {
  key: keyof T & string;
  label: string;
  type: 'text' | 'money' | 'signedMoney' | 'number' | 'select' | 'bool' | 'date' | 'status';
  options?: string[];
  width?: string;
}

/** Éditeur de liste générique (comptes, revenus, obligations, dettes, enveloppes, actifs). */
export function ListEditor<T extends Record<string, any>>({ rows, columns, onChange, makeNew, rowKey }: { rows: T[]; columns: Column<T>[]; onChange: (rows: T[]) => void; makeNew: () => T; rowKey: (r: T, i: number) => string }) {
  const set = (i: number, k: keyof T, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-ink-400">
              {columns.map((c) => (
                <th key={c.key} className="px-1 pb-2 font-medium" style={{ width: c.width }}>
                  {c.label}
                </th>
              ))}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={rowKey(r, i)} className="align-top">
                {columns.map((c) => (
                  <td key={c.key} className="px-1 py-1">
                    {c.type === 'text' && <input className={inputCls} value={r[c.key] ?? ''} onChange={(e) => set(i, c.key, e.target.value)} />}
                    {c.type === 'date' && <input type="date" className={inputCls} value={r[c.key] ?? ''} onChange={(e) => set(i, c.key, e.target.value || undefined)} />}
                    {c.type === 'number' && <input inputMode="decimal" className={inputCls} value={r[c.key] ?? ''} onChange={(e) => set(i, c.key, Number(e.target.value.replace(',', '.')) || 0)} />}
                    {(c.type === 'money' || c.type === 'signedMoney') && <MoneyInput value={r[c.key]} allowNegative={c.type === 'signedMoney'} onChange={(v) => set(i, c.key, v)} />}
                    {c.type === 'select' && (
                      <select className={inputCls} value={r[c.key]} onChange={(e) => set(i, c.key, e.target.value)}>
                        {c.options!.map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    )}
                    {c.type === 'status' && (
                      <select className={inputCls} value={r[c.key]} onChange={(e) => set(i, c.key, e.target.value)}>
                        <option value="actual">actualisée</option>
                        <option value="historical">historique</option>
                        <option value="assumption">hypothèse</option>
                      </select>
                    )}
                    {c.type === 'bool' && <input type="checkbox" className="mt-3 h-4 w-4 accent-emerald-400" checked={!!r[c.key]} onChange={(e) => set(i, c.key, e.target.checked)} />}
                  </td>
                ))}
                <td className="py-1">
                  <button aria-label="Supprimer" className="mt-1 rounded p-2 text-ink-400 hover:text-rose-400" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="ghost" onClick={() => onChange([...rows, makeNew()])}>
        + Ajouter
      </Button>
    </div>
  );
}

/** Graphique linéaire SVG minimal (séries multiples, ligne zéro). */
export function LineChart({ series, height = 180, zero = true, labels }: { series: { name: string; color: string; values: number[] }[]; height?: number; zero?: boolean; labels?: string[] }) {
  const all = series.flatMap((s) => s.values);
  if (!all.length) return null;
  const min = Math.min(...all, zero ? 0 : Infinity);
  const max = Math.max(...all, zero ? 0 : -Infinity);
  const w = 600;
  const pad = 6;
  const n = Math.max(...series.map((s) => s.values.length));
  const x = (i: number) => pad + (i / Math.max(1, n - 1)) * (w - 2 * pad);
  const y = (v: number) => pad + (1 - (v - min) / (max - min || 1)) * (height - 2 * pad);
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${height}`} className="h-auto w-full" role="img" aria-label="Graphique">
        {zero && min < 0 && max > 0 && <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke="#33405a" strokeDasharray="4 4" />}
        {series.map((s) => (
          <polyline key={s.name} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-400">
        <div className="flex flex-wrap gap-3">
          {series.length > 1 &&
            series.map((s) => (
              <span key={s.name} className="flex items-center gap-1.5">
                <span className="h-0.5 w-3 rounded" style={{ background: s.color }} />
                {s.name}
              </span>
            ))}
        </div>
        {labels && (
          <span>
            {labels[0]} → {labels[labels.length - 1]}
          </span>
        )}
      </div>
    </div>
  );
}

export function Bar({ ratio, tone }: { ratio: number; tone?: 'good' | 'warn' | 'bad' }) {
  const t = tone ?? (ratio >= 1 ? 'bad' : ratio >= 0.8 ? 'warn' : 'good');
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-800">
      <div className={cx('h-full rounded-full', t === 'good' && 'bg-emerald-400', t === 'warn' && 'bg-amber-300', t === 'bad' && 'bg-rose-400')} style={{ width: `${Math.min(100, Math.max(0, ratio * 100))}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-ink-700 p-4 text-sm text-ink-400">{children}</p>;
}
