// Rappels : personnalisés (stockés) + automatiques (calculés à partir du modèle), et export calendrier (.ics).
// Une app web installée sur iPhone ne peut pas programmer seule une notification quand elle est fermée :
// l'export .ics confie les alertes au Calendrier iOS, qui notifie à l'heure prévue.

import type { FinancialState, ISODate, Reminder, Repeat } from './types';
import { lowPoint, projectBalance, scheduledEvents } from './cashflow';
import { addDays, formatEUR, parseISO, toISO } from './util';

export interface ReminderItem {
  id: string;
  date: ISODate;
  time: string;
  title: string;
  note?: string;
  source: 'custom' | 'auto';
  kind: 'custom' | 'due' | 'savings' | 'weekly' | 'risk' | 'debt_end';
  overdue: boolean;
}

/** Occurrence suivante strictement après `d`. */
export function nextOccurrence(d: ISODate, repeat: Repeat): ISODate | null {
  const x = parseISO(d);
  switch (repeat) {
    case 'none':
      return null;
    case 'daily':
      return addDays(d, 1);
    case 'weekly':
      return addDays(d, 7);
    case 'monthly': {
      const day = x.getUTCDate();
      const y = x.getUTCFullYear() + (x.getUTCMonth() === 11 ? 1 : 0);
      const m = (x.getUTCMonth() + 1) % 12;
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      return toISO(new Date(Date.UTC(y, m, Math.min(day, last))));
    }
    case 'yearly': {
      const y = x.getUTCFullYear() + 1;
      const last = new Date(Date.UTC(y, x.getUTCMonth() + 1, 0)).getUTCDate();
      return toISO(new Date(Date.UTC(y, x.getUTCMonth(), Math.min(x.getUTCDate(), last))));
    }
  }
}

/** Marque un rappel personnalisé comme fait : il passe à sa prochaine occurrence future, ou se désactive. */
export function completeReminder(r: Reminder, today: ISODate): Reminder {
  let next = nextOccurrence(r.date, r.repeat);
  while (next && next <= today) next = nextOccurrence(next, r.repeat);
  return next ? { ...r, date: next } : { ...r, active: false };
}

const nextSunday = (today: ISODate) => addDays(today, (7 - parseISO(today).getUTCDay()) % 7);

/** Rappels automatiques dérivés du modèle sur [today, today + days]. */
export function autoReminders(s: FinancialState, today: ISODate, days = 14): ReminderItem[] {
  const cfg = s.reminderSettings;
  const t = cfg.defaultTime;
  const out: ReminderItem[] = [];
  const horizon = addDays(today, days);
  const ev = scheduledEvents(s, addDays(today, -1), addDays(horizon, 1));

  if (cfg.dueAlerts) {
    for (const e of ev.filter((x) => x.kind === 'obligation' && -x.amount >= cfg.dueThreshold)) {
      const d = addDays(e.date, -1);
      if (d < today || d > horizon) continue;
      out.push({ id: `due:${e.label}:${e.date}`, date: d, time: t, title: `Demain : ${e.label}`, note: `${formatEUR(-e.amount)} prélevés le ${e.date}. Vérifiez que le compte est approvisionné.`, source: 'auto', kind: 'due', overdue: false });
    }
  }

  if (cfg.savingsAfterPayday && s.profile.monthlySavingsGoal > 0) {
    for (const e of ev.filter((x) => x.kind === 'income' && x.amount >= 50000)) {
      const d = addDays(e.date, 1);
      if (d < today || d > horizon) continue;
      out.push({ id: `save:${e.date}`, date: d, time: t, title: 'Virer l’épargne du mois', note: `Salaire reçu : virez ${formatEUR(s.profile.monthlySavingsGoal)} vers votre livret avant toute dépense.`, source: 'auto', kind: 'savings', overdue: false });
    }
  }

  if (cfg.weeklyReview) {
    const d = nextSunday(today);
    if (d <= horizon) out.push({ id: `weekly:${d}`, date: d, time: '23:55', title: 'Rapport hebdomadaire', note: 'Clôture du cycle : ouvrez « Bilan » pour le rapport de la semaine, puis Réglages → Exporter (JSON) pour sauvegarder.', source: 'auto', kind: 'weekly', overdue: false });
    const m = addDays(d, 1);
    if (m <= horizon) out.push({ id: `cycle:${m}`, date: m, time: '07:00', title: 'Nouveau cycle budgétaire', note: 'Ouvrez Freedom OS : votre enveloppe de la semaine est calculée.', source: 'auto', kind: 'weekly', overdue: false });
  }

  if (cfg.overdraftRisk) {
    const lo = lowPoint(projectBalance(s, today, 10));
    if (lo.balance < 0) out.push({ id: `risk:${today}`, date: today, time: t, title: 'Risque de découvert', note: `Point bas projeté ${formatEUR(lo.balance)} le ${lo.date}. Passez chaque achat par le Firewall.`, source: 'auto', kind: 'risk', overdue: false });
  }

  for (const o of s.obligations) {
    // Seulement pour une charge récurrente qui s'arrête (pas pour une dépense ponctuelle).
    if (!o.endDate || o.startDate === o.endDate || o.endDate < today || o.endDate > addDays(today, 31)) continue;
    const id = `end:${o.id}:${o.endDate}`;
    out.push({ id, date: o.endDate > horizon ? horizon : o.endDate, time: t, title: `Dernière échéance : ${o.label}`, note: `Dernière échéance prévue le ${o.endDate}. Réaffectez ${formatEUR(o.amount)} par mois à votre priorité (épargne de sécurité).`, source: 'auto', kind: 'debt_end', overdue: false });
  }

  const dismissed = new Set(s.dismissedReminders);
  return out.filter((r) => !dismissed.has(r.id));
}

/** Rappels à afficher : en retard, du jour et à venir sur `days` jours, triés. */
export function upcomingReminders(s: FinancialState, today: ISODate, days = 14): ReminderItem[] {
  const horizon = addDays(today, days);
  const custom: ReminderItem[] = s.reminders
    .filter((r) => r.active && r.date <= horizon)
    .map((r) => ({ id: r.id, date: r.date, time: r.time, title: r.title, note: r.note, source: 'custom', kind: 'custom', overdue: r.date < today }));
  return [...custom, ...autoReminders(s, today, days)].sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
}

/** Nombre affiché sur la pastille de l'icône : rappels en retard ou du jour. */
export const badgeCount = (s: FinancialState, today: ISODate) => upcomingReminders(s, today, 0).length;

// ---------------- Export calendrier (RFC 5545) ----------------

const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Plie les lignes à 75 octets (UTF-8), comme l'exige la norme. */
export function fold(line: string): string {
  const enc = new TextEncoder();
  const parts: string[] = [];
  let cur = '';
  for (const ch of line) {
    const limit = parts.length === 0 ? 75 : 74;
    if (enc.encode(cur + ch).length > limit) {
      parts.push(cur);
      cur = ch;
    } else cur += ch;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const dt = (d: ISODate, time: string) => `${d.replace(/-/g, '')}T${time.replace(':', '')}00`;
const RRULE: Record<Exclude<Repeat, 'none'>, string> = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };

interface IcsEvent {
  uid: string;
  start: ISODate;
  time: string;
  title: string;
  note?: string;
  rrule?: string;
  alarmBefore?: string; // ex. 'PT0M', 'P1D'
}

export interface IcsOptions {
  appUrl?: string;
  stamp?: string; // horodatage DTSTAMP (tests)
}

/** Événements calendrier : rappels personnalisés + échéances récurrentes + épargne + bilan + briefing (selon réglages). */
export function calendarEvents(s: FinancialState, today: ISODate): IcsEvent[] {
  const cfg = s.reminderSettings;
  const hide = cfg.hideAmountsInCalendar;
  const money = (c: number) => (hide ? '' : ` — ${formatEUR(c)}`);
  const ev: IcsEvent[] = [];

  for (const r of s.reminders.filter((x) => x.active)) {
    ev.push({ uid: r.id, start: r.date, time: r.time, title: r.title, note: r.note, rrule: r.repeat === 'none' ? undefined : `FREQ=${RRULE[r.repeat]}`, alarmBefore: 'PT0M' });
  }

  if (cfg.dueAlerts) {
    for (const o of s.obligations.filter((x) => x.amount >= cfg.dueThreshold && x.category !== 'epargne')) {
      // Première échéance à venir (en tenant compte de la date de début).
      const from = o.startDate && o.startDate > today ? addDays(o.startDate, -1) : today;
      const first = scheduledEvents({ ...s, incomes: [], obligations: [o] }, from, addDays(from, 62))[0];
      if (!first) continue;
      const day = Math.min(o.dayOfMonth, 28); // jours 29–31 ramenés au 28 pour exister chaque mois
      const until = o.endDate ? `;UNTIL=${o.endDate.replace(/-/g, '')}T235959` : '';
      ev.push({ uid: `due-${o.id}`, start: first.date, time: cfg.defaultTime, title: `Échéance : ${o.label}${money(o.amount)}`, note: 'Vérifiez que le compte est approvisionné.', rrule: `FREQ=MONTHLY;BYMONTHDAY=${day}${until}`, alarmBefore: 'P1D' });
    }
  }

  if (cfg.savingsAfterPayday && s.profile.monthlySavingsGoal > 0) {
    for (const i of s.incomes.filter((x) => x.amount >= 50000)) {
      const first = scheduledEvents({ ...s, obligations: [], incomes: [i] }, today, addDays(today, 62))[0];
      if (!first) continue;
      const d = addDays(first.date, 1);
      ev.push({ uid: `save-${i.id}`, start: d, time: cfg.defaultTime, title: `Virer l’épargne${money(s.profile.monthlySavingsGoal)}`, note: 'Salaire reçu : épargne d’abord, dépenses ensuite.', rrule: `FREQ=MONTHLY;BYMONTHDAY=${Math.min(parseISO(d).getUTCDate(), 28)}`, alarmBefore: 'PT0M' });
    }
  }

  if (cfg.weeklyReview) {
    ev.push({ uid: 'weekly-review', start: nextSunday(today), time: '23:55', title: 'Freedom OS : rapport hebdomadaire', note: 'Bilan → rapport de la semaine ; Réglages → Exporter (JSON).', rrule: 'FREQ=WEEKLY;BYDAY=SU', alarmBefore: 'PT0M' });
    ev.push({ uid: 'weekly-cycle', start: addDays(nextSunday(today), 1), time: '07:00', title: 'Freedom OS : nouveau cycle budgétaire', note: 'Ouvrez l’app pour découvrir votre enveloppe de la semaine.', rrule: 'FREQ=WEEKLY;BYDAY=MO', alarmBefore: 'PT0M' });
  }
  if (cfg.morningBriefing) ev.push({ uid: 'morning-briefing', start: addDays(today, 1), time: '08:00', title: 'Freedom OS : briefing du matin', note: 'Ouvrez l’app : budget du jour, échéances, risques.', rrule: 'FREQ=DAILY', alarmBefore: 'PT0M' });
  return ev;
}

export function buildICS(s: FinancialState, today: ISODate, opts: IcsOptions = {}): string {
  const stamp = opts.stamp ?? new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Freedom OS//Rappels//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Freedom OS'];
  for (const e of calendarEvents(s, today)) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@freedom-os`, `DTSTAMP:${stamp}`, `DTSTART:${dt(e.start, e.time)}`, `DTEND:${dt(e.start, e.time)}`, `SUMMARY:${esc(e.title)}`);
    const desc = [e.note, opts.appUrl].filter(Boolean).join('\n');
    if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
    if (opts.appUrl) lines.push(`URL:${opts.appUrl}`);
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    if (e.alarmBefore) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:-${e.alarmBefore}`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
