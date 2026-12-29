// Tests de fusion — données FICTIVES uniquement.
import { describe, expect, it } from 'vitest';
import { emptyState } from '../data/demo';
import { eur } from './util';
import { mergeStates } from './merge';
import type { FinancialState, Transaction } from './types';

const tx = (id: string, date: string, amount: number, label: string): Transaction =>
  ({ id, date, amount, label, category: 'shopping', accountId: 'c', source: 'csv' }) as unknown as Transaction;

function base(): FinancialState {
  const s = emptyState();
  s.accounts = [{ id: 'c', name: 'Courant test', type: 'checking', balance: eur(100), asOf: '2027-01-10', overdraftLimit: 0, status: 'actual' }];
  s.transactions = [tx('t1', '2027-01-05', -1250, 'Magasin test')];
  s.debts = [{ id: 'd1' } as never];
  return s;
}

describe('mergeStates', () => {
  it('ajoute sans écraser et ignore les doublons', () => {
    const local = base();
    const inc = base();
    inc.transactions = [tx('x', '2027-01-05', -1250, 'Magasin test'), tx('t2', '2027-01-12', -999, 'Autre test')];
    inc.accounts = [
      { ...local.accounts[0], balance: eur(50), asOf: '2027-01-09' },
      { id: 'r', name: 'Revolut test', type: 'other', balance: eur(20), asOf: '2027-01-12', overdraftLimit: 0, status: 'actual' },
    ];
    inc.debts = [{ id: 'd1', label: 'modifiée' } as never, { id: 'd2' } as never];
    const { state, report } = mergeStates(local, inc);
    expect(report.transactionsAdded).toBe(1);
    expect(report.transactionsDuplicates).toBe(1);
    expect(state.transactions).toHaveLength(2);
    expect(state.accounts.find((a) => a.id === 'c')!.balance).toBe(eur(100)); // solde local plus récent conservé
    expect(report.accountsAdded).toBe(1);
    expect(state.debts).toHaveLength(2);
    expect((state.debts[0] as unknown as { label?: string }).label).toBeUndefined(); // local non écrasé
    expect(state.profile).toBe(local.profile);
  });

  it('met à jour un solde plus récent', () => {
    const local = base();
    const inc = base();
    inc.accounts = [{ ...local.accounts[0], balance: eur(75), asOf: '2027-01-15' }];
    const { state, report } = mergeStates(local, inc);
    expect(report.accountsUpdated).toBe(1);
    expect(state.accounts[0].balance).toBe(eur(75));
  });
});
