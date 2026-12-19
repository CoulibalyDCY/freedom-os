// Import CSV de transactions bancaires (formats français et génériques) + catégorisation par règles.

import type { Category, Transaction } from './types';
import { uid } from './util';

const RULES: [RegExp, Category][] = [
  [/salary|salaire|paie/i, 'revenu'],
  [/immobiliere|loyer|foncia|habitat/i, 'logement'],
  [/dgfip|finances publique|impot/i, 'impots'],
  [/pret|credit instant|echeance|cofidis|sofinco|oney|cetelem/i, 'credit'],
  [/idfm|navigo|sncf|ratp|uber|bolt|total|esso/i, 'transport'],
  [/edf|engie|totalenergies|ekwateur/i, 'energie'],
  [/free|orange|sfr|bouygues|sosh/i, 'telecom'],
  [/pharmacie|doctolib|medecin|mutuelle|ameli/i, 'sante'],
  [/carrefour|leclerc|auchan|lidl|aldi|monoprix|franprix|intermarche/i, 'alimentation'],
  [/netflix|spotify|deezer|disney|prime|apple\.com|google|openai|anthropic|chatgpt|claude/i, 'abonnements'],
  [/udemy|coursera|formation|openclassrooms/i, 'formation'],
  [/airbnb|booking|air france|ryanair|easyjet|hotel/i, 'voyage'],
  [/cotisation|tenue de compte|assurance moyen|assurance decouvert|frais|commission|interets debiteurs|incidents/i, 'banque'],
  [/amazon|fnac|zara|decathlon|paypal/i, 'shopping'],
  [/livret|epargne|virement vers ldd|pea/i, 'epargne'],
  [/lydia|mon compte|vir inst .*(moi|perso)/i, 'transfert_interne'],
];

export function categorize(label: string, amount: number, ownNames: string[] = []): Category {
  const l = label.toLowerCase();
  if (ownNames.some((n) => n && l.includes(n.toLowerCase()))) return 'transfert_interne';
  for (const [re, c] of RULES) if (re.test(label)) return c === 'revenu' && amount < 0 ? 'autre' : c;
  if (/vir inst|virement/i.test(label)) return amount < 0 ? 'famille' : 'autre';
  return 'autre';
}

export function parseFrenchNumber(raw: string): number | null {
  const s = raw.replace(/\u00a0|\s/g, '').replace(/€/g, '');
  if (!s) return null;
  // "1.234,56" ou "1234,56" ou "1234.56"
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (ch === sep && !q) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export interface CsvImportResult {
  transactions: Transaction[];
  skipped: number;
  errors: string[];
}

/**
 * Colonnes reconnues (insensible à la casse) : date, libellé/label/description, montant/amount,
 * ou débit + crédit séparés. Séparateur détecté automatiquement (; , ou tabulation).
 */
/** Formats reconnus : LCL et banques françaises, Revolut (FR/EN), PayPal (Date, Heure, Nom, Net, État). */
export function parseTransactionsCsv(text: string, accountId: string, ownNames: string[] = []): CsvImportResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const errors: string[] = [];
  if (lines.length < 2) return { transactions: [], skipped: 0, errors: ['Fichier vide ou sans en-tête.'] };
  const sep = [';', '\t', ','].map((c) => [c, lines[0].split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const header = splitLine(lines[0], sep).map((h) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const find = (...keys: string[]) => header.findIndex((h) => keys.some((k) => h.includes(k)));
  const exact = (...keys: string[]) => header.findIndex((h) => keys.includes(h));
  const iDate = find('date');
  const iTime = exact('heure', 'time');
  const iLabel = (() => {
    const i = find('libelle', 'label', 'description', 'intitule', 'operation');
    return i >= 0 ? i : exact('nom', 'name');
  })();
  const iAmount = (() => {
    const i = find('montant', 'amount');
    return i >= 0 ? i : exact('net', 'brut', 'gross');
  })();
  const iFee = exact('frais', 'fee', 'fees');
  const iState = exact('etat', 'state', 'statut', 'status');
  const iDebit = find('debit');
  const iCredit = find('credit');
  if (iDate < 0 || iLabel < 0 || (iAmount < 0 && iDebit < 0 && iCredit < 0)) {
    return { transactions: [], skipped: lines.length - 1, errors: ['Colonnes requises introuvables : date, libellé, montant (ou débit/crédit).'] };
  }
  const tx: Transaction[] = [];
  let skipped = 0;
  for (let n = 1; n < lines.length; n++) {
    const cols = splitLine(lines[n], sep);
    const rawDate = cols[iDate] ?? '';
    const date = parseDate(rawDate.split(/[ T]/)[0]);
    const tm = (iTime >= 0 ? cols[iTime] : rawDate.split(/[ T]/)[1] ?? '')?.match(/^(\d{1,2}):(\d{2})/);
    const time = tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : undefined;
    const label = (cols[iLabel] ?? '').trim();
    const state = iState >= 0 ? (cols[iState] ?? '').toLowerCase() : '';
    if (/revert|declin|fail|annul|refus|rejet|cancel/.test(state)) {
      skipped++;
      continue;
    }
    let amount: number | null = null;
    if (iAmount >= 0) amount = parseFrenchNumber(cols[iAmount] ?? '');
    else {
      const d = iDebit >= 0 ? parseFrenchNumber(cols[iDebit] ?? '') : null;
      const c = iCredit >= 0 ? parseFrenchNumber(cols[iCredit] ?? '') : null;
      if (d !== null && d !== 0) amount = -Math.abs(d);
      else if (c !== null) amount = Math.abs(c);
    }
    const fee = iFee >= 0 && iAmount >= 0 && header[iAmount] !== 'net' ? parseFrenchNumber(cols[iFee] ?? '') : null;
    if (amount !== null && fee) amount -= Math.abs(fee);
    if (!date || amount === null || !label) {
      skipped++;
      if (errors.length < 5) errors.push(`Ligne ${n + 1} ignorée.`);
      continue;
    }
    const cents = Math.round(amount * 100);
    const t: Transaction = { id: uid('tx'), date, time, amount: cents, label, category: categorize(label, cents, ownNames), accountId, source: 'csv' };
    tx.push(t);
  }
  return { transactions: tx, skipped, errors };
}

/** Clé de déduplication pour éviter les doublons lors d'imports successifs. */
export const txKey = (t: Pick<Transaction, 'date' | 'amount' | 'label'>) => `${t.date}|${t.amount}|${t.label.toLowerCase()}`;
