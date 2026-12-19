// ⚠ DONNÉES FICTIVES — profil de démonstration et de test. Aucune donnée personnelle réelle.

import type { FinancialState, ISODate, Transaction } from '../engine/types';
import { addDays, eur } from '../engine/util';

export function emptyState(): FinancialState {
  return {
    version: 1,
    profile: {
      displayName: 'Moi',
      birthYear: null,
      targetNetWorth: eur(1_000_000),
      targetAge: 40,
      mode: 'strict',
      coolingOffThreshold: eur(150),
      coolingOffHours: 48,
      minCashBuffer: eur(100),
      monthlySavingsGoal: eur(0),
      emergencyFundMonths: 3,
      isDemo: false,
      safetyFund: eur(5000),
      deliveryDate: null,
      countTransfersAsSpending: true,
    },
    accounts: [],
    incomes: [],
    obligations: [],
    debts: [],
    envelopes: [],
    transactions: [],
    assets: [],
    snapshots: [],
    decisions: [],
    audit: [],
    reminders: [],
    reminderSettings: { dueAlerts: true, dueThreshold: eur(50), savingsAfterPayday: true, weeklyReview: true, overdraftRisk: true, morningBriefing: false, hideAmountsInCalendar: false, defaultTime: '09:00' },
    dismissedReminders: [],
    weeklyCycles: [],
    derogations: [],
  };
}

export function demoState(today: ISODate): FinancialState {
  const s = emptyState();
  s.profile = { ...s.profile, displayName: 'Alex DÉMO (fictif)', birthYear: 1994, mode: 'strict', monthlySavingsGoal: eur(400), isDemo: true };
  s.accounts = [
    { id: 'chk', name: 'Compte courant (démo)', type: 'checking', balance: eur(-320), asOf: today, overdraftLimit: eur(800), status: 'actual' },
    { id: 'sav', name: 'Livret A (démo)', type: 'savings', balance: eur(150), asOf: today, overdraftLimit: 0, status: 'actual' },
  ];
  s.incomes = [{ id: 'sal', label: 'Salaire (démo)', amount: eur(2800), dayOfMonth: 28, status: 'actual' }];
  s.obligations = [
    { id: 'o1', label: 'Loyer (démo)', amount: eur(780), dayOfMonth: 5, category: 'logement', kind: 'fixed', status: 'actual' },
    { id: 'o2', label: 'Prêt auto (démo)', amount: eur(240), dayOfMonth: 2, category: 'credit', kind: 'debt', status: 'actual' },
    { id: 'o3', label: 'Paiement 4x (démo)', amount: eur(150), dayOfMonth: 12, category: 'credit', kind: 'debt', endDate: addDays(today, 75), status: 'actual' },
    { id: 'o4', label: 'Box + mobile (démo)', amount: eur(45), dayOfMonth: 8, category: 'telecom', kind: 'subscription', status: 'actual' },
    { id: 'o5', label: 'Électricité (démo)', amount: eur(60), dayOfMonth: 15, category: 'energie', kind: 'fixed', status: 'actual' },
    { id: 'o6', label: 'Banque (démo)', amount: eur(14), dayOfMonth: 25, category: 'banque', kind: 'fixed', status: 'actual' },
  ];
  s.debts = [
    { id: 'd1', label: 'Prêt auto (démo)', kind: 'personal_loan', principal: eur(6200), annualRate: 5.9, monthlyPayment: eur(240), status: 'actual' },
    { id: 'd2', label: 'Paiement 4x (démo)', kind: 'bnpl', principal: eur(450), annualRate: 18, monthlyPayment: eur(150), status: 'actual' },
  ];
  s.envelopes = [
    { category: 'alimentation', monthlyLimit: eur(320), essential: true },
    { category: 'transport', monthlyLimit: eur(80), essential: true },
    { category: 'sante', monthlyLimit: eur(30), essential: true },
    { category: 'loisirs', monthlyLimit: eur(90), essential: false },
    { category: 'shopping', monthlyLimit: eur(60), essential: false },
    { category: 'abonnements', monthlyLimit: eur(30), essential: false },
    { category: 'formation', monthlyLimit: eur(40), essential: false },
    { category: 'famille', monthlyLimit: eur(80), essential: false },
  ];
  s.assets = [{ id: 'a1', label: 'Apport projet immobilier (démo)', value: eur(3000), liquid: false, kind: 'real_estate', status: 'assumption' }];

  const tx: Transaction[] = [];
  const add = (daysAgo: number, amount: number, label: string, category: Transaction['category']) =>
    tx.push({ id: `demo_${tx.length}`, date: addDays(today, -daysAgo), amount: eur(amount), label, category, accountId: 'chk', source: 'manual' });
  add(1, -12.5, 'Boulangerie (démo)', 'alimentation');
  add(2, -64.2, 'Supermarché (démo)', 'alimentation');
  add(3, -9.99, 'Streaming (démo)', 'abonnements');
  add(4, -38, 'Restaurant (démo)', 'loisirs');
  add(5, -15, 'Virement ami (démo)', 'famille');
  add(6, -22, 'Cinéma (démo)', 'loisirs');
  add(7, -49.9, 'Vêtements (démo)', 'shopping');
  add(8, -8, 'Café (démo)', 'loisirs');
  add(9, -71.3, 'Supermarché (démo)', 'alimentation');
  add(10, -5, 'Snack (démo)', 'loisirs');
  add(11, -6, 'Snack (démo)', 'loisirs');
  add(12, -19.9, 'Livre IA (démo)', 'formation');
  add(14, 2800, 'Salaire (démo)', 'revenu');
  add(14, -60, 'Sortie (démo)', 'loisirs');
  add(15, -45, 'Achat en ligne (démo)', 'shopping');
  add(33, -9.99, 'Streaming (démo)', 'abonnements');
  add(40, -55, 'Supermarché (démo)', 'alimentation');
  add(44, 2800, 'Salaire (démo)', 'revenu');
  add(63, -9.99, 'Streaming (démo)', 'abonnements');
  s.transactions = tx;
  s.snapshots = [{ date: addDays(today, -30), netWorth: eur(-4100) }];
  return s;
}
