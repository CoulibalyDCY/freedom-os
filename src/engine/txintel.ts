// Transaction Intelligence : identifiants anti-doublon, saisie rapide / Raccourci iOS, détection d'anomalies.

import type { Account, Cents, FinancialState, ISODate, Transaction } from './types';
import { ESSENTIAL_CATEGORIES } from './types';
import { categorize, parseDate, parseFrenchNumber, txKey } from './csv';
import { addDays, daysBetween, formatEUR, uid } from './util';
import { matchesObligation } from './weekly';

/** Libellé normalisé d'un commerçant : sans dates, chiffres, préfixes bancaires ni ponctuation. */
export function normalizeMerchant(label: string): string {
  return label
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(prlv sepa|prlv|cb|carte|vir inst|vir|virement|paiement|achat|ech|echeance)\b/g, ' ')
    .replace(/[0-9]+/g, ' ')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
}

/** Empreinte FNV-1a 32 bits (hexadécimal) : identifiant technique stable, sans donnée sensible. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const makeExtId = (t: Pick<Transaction, 'accountId' | 'date' | 'time' | 'amount' | 'label'>) => fnv1a(`${t.accountId}|${t.date}|${t.time ?? ''}|${t.amount}|${normalizeMerchant(t.label)}`);

/** Fusionne des transactions entrantes en écartant les doublons (identifiant technique ou date+montant+libellé). */
export function mergeTransactions(existing: Transaction[], incoming: Transaction[]): { merged: Transaction[]; added: Transaction[]; duplicates: number } {
  const ids = new Set(existing.map((t) => t.extId ?? makeExtId(t)));
  const keys = new Set(existing.map(txKey));
  const added: Transaction[] = [];
  let duplicates = 0;
  for (const t0 of incoming) {
    const t = { ...t0, extId: t0.extId ?? makeExtId(t0) };
    if (ids.has(t.extId) || keys.has(txKey(t))) {
      duplicates++;
      continue;
    }
    ids.add(t.extId);
    keys.add(txKey(t));
    added.push(t);
  }
  const merged = [...added, ...existing].sort((a, b) => (a.date === b.date ? ((a.time ?? '') < (b.time ?? '') ? 1 : -1) : a.date < b.date ? 1 : -1));
  return { merged, added, duplicates };
}

export function accountFor(accounts: Account[], hint: string | undefined): string {
  const h = (hint ?? '').toLowerCase().trim();
  if (h) {
    const m = accounts.find((a) => a.name.toLowerCase().includes(h) || h.includes(a.name.toLowerCase().split(' ')[0]) || a.id === h);
    if (m) return m.id;
  }
  return accounts.find((a) => a.type === 'checking')?.id ?? accounts[0]?.id ?? 'manual';
}

export interface QuickParseResult {
  transactions: Transaction[];
  errors: string[];
}

/**
 * Lignes au format « date[ heure];montant;commerçant[;carte ou compte] » (séparateur ; ou |), produites par exemple
 * par l'automatisation iOS « Transaction » (Raccourcis). Un montant positif est une dépense, sauf s'il est préfixé par « + ».
 * Exemple : 2026-12-19 14:32;12,50 €;Carrefour City;Revolut
 */
export function parseQuickLines(text: string, accounts: Account[], fallbackDate: ISODate): QuickParseResult {
  const out: Transaction[] = [];
  const errors: string[] = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line, n) => {
      const parts = line.replace(/^FOS[;|]/i, '').split(/[;|]/).map((p) => p.trim());
      if (parts.length < 2) return void errors.push(`Ligne ${n + 1} : format non reconnu.`);
      let [d, amt, merchant, card] = parts;
      let date: ISODate | null = null;
      let time: string | undefined;
      const dm = d.match(/^(\S+)(?:[ T](\d{1,2})[:h](\d{2}))?/);
      if (dm) {
        date = parseDate(dm[1]);
        if (dm[2]) time = `${dm[2].padStart(2, '0')}:${dm[3]}`;
      }
      if (!date) {
        // Format court « montant;commerçant » : date du jour.
        [amt, merchant, card] = [d, amt, merchant];
        date = fallbackDate;
      }
      const income = /^\s*\+/.test(amt);
      const v = parseFrenchNumber(amt.replace(/^\s*[+-]/, ''));
      if (v === null || v === 0 || !merchant) return void errors.push(`Ligne ${n + 1} : montant ou commerçant manquant.`);
      const amount = Math.round(Math.abs(v) * 100) * (income ? 1 : -1);
      const t: Transaction = { id: uid('tx'), date, time, amount, label: merchant, category: categorize(merchant, amount), accountId: accountFor(accounts, card), source: 'shortcut' };
      out.push({ ...t, extId: makeExtId(t) });
    });
  return { transactions: out, errors };
}

export type TxAlertKind = 'duplicate' | 'unusual' | 'subscription' | 'impulse' | 'debt' | 'fees' | 'untracked';

export interface TxAlert {
  id: string;
  kind: TxAlertKind;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  txIds: string[];
}

const NON_ESSENTIAL = (t: Transaction) => t.amount < 0 && !ESSENTIAL_CATEGORIES.includes(t.category) && !['epargne', 'transfert_interne', 'revenu'].includes(t.category);
const CREDIT_IN = /deblocage|credit instant|floa|cofidis|sofinco|cetelem|oney|younited|franfinance|pret perso|paypal.*(4x|plusieurs)|klarna|alma|scalapay/i;

/** Alertes sur les transactions des `days` derniers jours. */
export function transactionAlerts(s: FinancialState, today: ISODate, days = 30): TxAlert[] {
  const from = addDays(today, -days);
  const recent = s.transactions.filter((t) => t.date > from && t.date <= today);
  const out: TxAlert[] = [];

  // Doublons potentiels : même montant, même commerçant, à 1 jour d'écart au plus ; ou PayPal vu à la fois côté PayPal et côté banque.
  const seen = new Set<string>();
  for (let i = 0; i < recent.length; i++)
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i];
      const b = recent[j];
      if (a.amount !== b.amount || a.amount >= 0 || Math.abs(daysBetween(a.date, b.date)) > 1) continue;
      const sameMerchant = normalizeMerchant(a.label) === normalizeMerchant(b.label);
      const crossPaypal = a.accountId !== b.accountId && /paypal/i.test(a.label + b.label);
      if (!sameMerchant && !crossPaypal) continue;
      if (['transfert_interne', 'epargne'].includes(a.category) && sameMerchant) continue; // virements et arrondis d'épargne identiques : fréquents et légitimes
      const key = [a.id, b.id].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: `dup_${key}`, kind: 'duplicate', severity: 'warning', title: `Doublon potentiel : ${a.label}`, detail: `${formatEUR(-a.amount)} le ${a.date} et le ${b.date}${crossPaypal ? ' (PayPal et banque : la même dépense peut apparaître deux fois)' : ''}. Vérifiez et supprimez la ligne en trop.`, txIds: [a.id, b.id] });
    }

  // Montant inhabituel : plus de 3 fois la médiane de la catégorie sur 90 jours, et au moins 50 €.
  const history = s.transactions.filter((t) => t.date > addDays(today, -90) && t.amount < 0);
  for (const t of recent.filter(NON_ESSENTIAL)) {
    const same = history.filter((x) => x.category === t.category && x.id !== t.id).map((x) => -x.amount).sort((a, b) => a - b);
    if (same.length < 3) continue;
    const median = same[Math.floor(same.length / 2)];
    if (-t.amount >= 5000 && -t.amount > median * 3) out.push({ id: `unusual_${t.id}`, kind: 'unusual', severity: 'warning', title: `Dépense inhabituelle : ${t.label}`, detail: `${formatEUR(-t.amount)}, soit plus de 3 fois votre dépense habituelle en « ${t.category} » (${formatEUR(median)}).`, txIds: [t.id] });
  }

  // Abonnement non déclaré : même commerçant, montant stable (±10 %), à environ un mois d'intervalle, absent des charges.
  const byMerchant = new Map<string, Transaction[]>();
  for (const t of s.transactions.filter((x) => x.amount < 0 && x.date > addDays(today, -100) && !['transfert_interne', 'credit', 'logement', 'impots', 'epargne'].includes(x.category))) {
    const k = normalizeMerchant(t.label);
    if (k) byMerchant.set(k, [...(byMerchant.get(k) ?? []), t]);
  }
  for (const [k, xs] of byMerchant) {
    if (xs.length < 2 || xs.length > 4) continue;
    const sorted = [...xs].sort((a, b) => (a.date < b.date ? -1 : 1));
    const monthly = sorted.every((t, i) => i === 0 || (daysBetween(sorted[i - 1].date, t.date) >= 25 && daysBetween(sorted[i - 1].date, t.date) <= 35));
    const avg = xs.reduce((a, t) => a - t.amount, 0) / xs.length;
    const stable = xs.every((t) => Math.abs(-t.amount - avg) <= avg * 0.1);
    const declared = xs.some((t) => matchesObligation(s, t)) || s.obligations.some((o) => normalizeMerchant(o.label).includes(k) || k.includes(normalizeMerchant(o.label).split(' ')[0] || '§'));
    if (monthly && stable && !declared && sorted[sorted.length - 1].date > from) out.push({ id: `sub_${k}`, kind: 'subscription', severity: 'info', title: `Abonnement non déclaré : ${sorted[0].label}`, detail: `≈ ${formatEUR(Math.round(avg))} / mois (${formatEUR(Math.round(avg * 12))} / an). Toujours utile ? Sinon, résiliez ; sinon, déclarez-le dans les charges.`, txIds: xs.map((t) => t.id) });
  }

  // Achats impulsifs : dépense non essentielle entre 22:00 et 05:00, ou 3 dépenses non essentielles ou plus le même jour.
  const byDay = new Map<string, Transaction[]>();
  for (const t of recent.filter(NON_ESSENTIAL)) byDay.set(t.date, [...(byDay.get(t.date) ?? []), t]);
  for (const t of recent.filter(NON_ESSENTIAL)) if (t.time && (t.time >= '22:00' || t.time < '05:00')) out.push({ id: `night_${t.id}`, kind: 'impulse', severity: 'info', title: `Achat nocturne : ${t.label}`, detail: `${formatEUR(-t.amount)} à ${t.time}. Les achats tardifs sont plus souvent impulsifs.`, txIds: [t.id] });
  for (const [d, xs] of byDay)
    if (xs.length >= 3) out.push({ id: `burst_${d}`, kind: 'impulse', severity: 'warning', title: `${xs.length} achats non essentiels le ${d}`, detail: `Total ${formatEUR(xs.reduce((a, t) => a - t.amount, 0))}. Série d’achats : signe d’achat impulsif.`, txIds: xs.map((t) => t.id) });

  // Hausse de l'endettement : déblocage de crédit, paiement fractionné.
  for (const t of recent.filter((x) => CREDIT_IN.test(x.label) && (x.amount > 0 || /4x|plusieurs|klarna|alma|scalapay/i.test(x.label))))
    out.push({ id: `debt_${t.id}`, kind: 'debt', severity: 'critical', title: `Nouvel endettement : ${t.label}`, detail: `${formatEUR(Math.abs(t.amount))} le ${t.date}. Un crédit n’est pas un revenu : il réduit votre patrimoine net futur.`, txIds: [t.id] });

  // Frais bancaires évitables.
  const fees = recent.filter((t) => t.amount < 0 && /commission|interets debiteurs|incident|frais credit|agios|rejet/i.test(t.label.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
  if (fees.length) out.push({ id: 'fees', kind: 'fees', severity: 'warning', title: 'Frais bancaires évitables', detail: `${fees.length} frais pour ${formatEUR(fees.reduce((a, t) => a - t.amount, 0))} sur ${days} jours (découvert, incidents).`, txIds: fees.map((t) => t.id) });

  // Flux non tracés : virements vers vos propres comptes sans dépenses importées de ces comptes.
  const internal = recent.filter((t) => t.category === 'transfert_interne' && t.amount < 0);
  const otherAccounts = new Set(recent.filter((t) => t.category !== 'transfert_interne').map((t) => t.accountId));
  if (internal.length >= 5 && otherAccounts.size <= 1)
    out.push({ id: 'untracked', kind: 'untracked', severity: 'warning', title: 'Argent sorti sans suivi', detail: `${internal.length} virements vers vos autres comptes (${formatEUR(internal.reduce((a, t) => a - t.amount, 0))}) sans dépenses importées de ces comptes. Importez les relevés Revolut / Sumeria ou saisissez vos achats.`, txIds: internal.map((t) => t.id) });

  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export const sumOut = (xs: Transaction[]): Cents => xs.reduce((a, t) => a + Math.max(0, -t.amount), 0);
