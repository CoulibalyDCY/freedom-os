// Fusion d'un fichier JSON importé avec les données déjà présentes sur l'appareil.
// Principe : la fusion n'écrase jamais une donnée locale existante (sauf un solde de compte plus récent)
// et ne supprime rien. Les doublons de transactions sont écartés.
import type { FinancialState } from './types';
import { mergeTransactions } from './txintel';

export interface MergeReport {
  transactionsAdded: number;
  transactionsDuplicates: number;
  accountsAdded: number;
  accountsUpdated: number;
  itemsAdded: number;
  itemsKept: number;
}

function unionBy<T>(local: T[], incoming: T[], key: (t: T) => string, r: MergeReport): T[] {
  const seen = new Set(local.map(key));
  const out = [...local];
  for (const t of incoming) {
    if (seen.has(key(t))) {
      r.itemsKept++;
      continue;
    }
    seen.add(key(t));
    out.push(t);
    r.itemsAdded++;
  }
  return out;
}

export function mergeStates(local: FinancialState, incoming: FinancialState): { state: FinancialState; report: MergeReport } {
  const r: MergeReport = { transactionsAdded: 0, transactionsDuplicates: 0, accountsAdded: 0, accountsUpdated: 0, itemsAdded: 0, itemsKept: 0 };

  const tx = mergeTransactions(local.transactions, incoming.transactions ?? []);
  r.transactionsAdded = tx.added.length;
  r.transactionsDuplicates = tx.duplicates;

  // Comptes : on ajoute les nouveaux ; un compte existant n'est mis à jour que si le solde importé est plus récent.
  const accounts = local.accounts.map((a) => {
    const inc = (incoming.accounts ?? []).find((b) => b.id === a.id);
    if (inc && inc.asOf > a.asOf) {
      r.accountsUpdated++;
      return inc;
    }
    return a;
  });
  for (const b of incoming.accounts ?? []) {
    if (!accounts.some((a) => a.id === b.id)) {
      accounts.push(b);
      r.accountsAdded++;
    }
  }

  const id = <T extends { id: string }>(t: T) => t.id;
  const state: FinancialState = {
    ...local,
    accounts,
    transactions: tx.merged,
    incomes: unionBy(local.incomes, incoming.incomes ?? [], id, r),
    obligations: unionBy(local.obligations, incoming.obligations ?? [], id, r),
    debts: unionBy(local.debts, incoming.debts ?? [], id, r),
    assets: unionBy(local.assets, incoming.assets ?? [], id, r),
    reminders: unionBy(local.reminders, incoming.reminders ?? [], id, r),
    derogations: unionBy(local.derogations, incoming.derogations ?? [], id, r),
    decisions: unionBy(local.decisions, incoming.decisions ?? [], id, r),
    envelopes: unionBy(local.envelopes, incoming.envelopes ?? [], (e) => e.category, r),
    snapshots: unionBy(local.snapshots, incoming.snapshots ?? [], (s) => s.date, r).sort((a, b) => (a.date < b.date ? -1 : 1)),
    weeklyCycles: unionBy(local.weeklyCycles, incoming.weeklyCycles ?? [], (w) => w.weekId, r),
    dismissedReminders: [...new Set([...local.dismissedReminders, ...(incoming.dismissedReminders ?? [])])],
    audit: [...local.audit, ...(incoming.audit ?? []).filter((a) => !local.audit.some((b) => b.id === a.id))]
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, 1000),
  };
  return { state, report: r };
}

export function describeMerge(r: MergeReport): string {
  return [
    `${r.transactionsAdded} transaction(s) ajoutée(s), ${r.transactionsDuplicates} doublon(s) ignoré(s)`,
    `${r.accountsAdded} compte(s) ajouté(s), ${r.accountsUpdated} solde(s) mis à jour (plus récents)`,
    `${r.itemsAdded} autre(s) élément(s) ajouté(s), ${r.itemsKept} déjà présent(s) conservé(s) tel(s) quel(s)`,
  ].join('\n');
}
