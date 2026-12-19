import type { Cents, ISODate } from './types';

export const eur = (euros: number): Cents => Math.round(euros * 100);

export function formatEUR(c: Cents, opts: { sign?: boolean; decimals?: boolean } = {}): string {
  const v = c / 100;
  const s = new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: opts.decimals === false ? 0 : 2,
    maximumFractionDigits: opts.decimals === false ? 0 : 2,
  }).format(v);
  return opts.sign && c > 0 ? `+${s}` : s;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function parseISO(d: ISODate): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function toISO(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = parseISO(d);
  x.setUTCDate(x.getUTCDate() + n);
  return toISO(x);
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((parseISO(b).getTime() - parseISO(a).getTime()) / 86400000);
}

export function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/** Date effective d'une échéance mensuelle (jour borné à la fin du mois). */
export function dueDate(year: number, month0: number, dayOfMonth: number): ISODate {
  const d = Math.min(dayOfMonth, daysInMonth(year, month0));
  return toISO(new Date(Date.UTC(year, month0, d)));
}

export function monthStart(d: ISODate): ISODate {
  return d.slice(0, 8) + '01';
}

export function monthEnd(d: ISODate): ISODate {
  const x = parseISO(d);
  return dueDate(x.getUTCFullYear(), x.getUTCMonth(), 31);
}

/** Toutes les occurrences d'un jour mensuel dans l'intervalle ]from, to]. */
export function occurrences(dayOfMonth: number, from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  const start = parseISO(from);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  for (let i = 0; i < 600; i++) {
    const d = dueDate(y, m, dayOfMonth);
    if (d > to) break;
    if (d > from) out.push(d);
    m++;
    if (m > 11) {
      m = 0;
      y++;
    }
  }
  return out;
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function todayISO(): ISODate {
  const d = new Date();
  return toISO(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())));
}

/** Date et heure actuelles dans le fuseau Europe/Paris (indépendant du fuseau de l'appareil). */
export function parisNow(d: Date = new Date()): { date: ISODate; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '00';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
}

/** 0 = lundi … 6 = dimanche. */
export const weekday = (d: ISODate) => (parseISO(d).getUTCDay() + 6) % 7;
