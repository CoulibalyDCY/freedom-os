// Tests Firewall V2 — données FICTIVES uniquement.
import { describe, expect, it } from 'vitest';
import type { FinancialState, Transaction } from './types';
import { emptyState } from '../data/demo';
import { eur, parisNow } from './util';
import { computeWeeklyEnvelope, cycleClosed, cycleIdOf, cycleSpent, delayedIncomes, effectiveEnvelope, levelOf, weekStatus } from './weekly';
import { checkPurchase } from './guard';
import { makeExtId, mergeTransactions, parseQuickLines, transactionAlerts } from './txintel';
import { parseTransactionsCsv } from './csv';
import { predictions, weeklyReport } from './report';
import { AGENTS, runAgents } from './agents';
import { autoReminders } from './reminders';

const MON = '2027-01-11'; // lundi
const NOW = { date: MON, time: '10:00' };

function fixture(balance = 150000): FinancialState {
  const s = emptyState();
  s.profile = { ...s.profile, displayName: 'Test (fictif)', birthYear: 1994, monthlySavingsGoal: eur(500) };
  s.accounts = [
    { id: 'c', name: 'Courant test', type: 'checking', balance, asOf: MON, overdraftLimit: eur(1000), status: 'actual' },
    { id: 'r', name: 'Revolut test', type: 'other', balance: 0, asOf: MON, overdraftLimit: 0, status: 'actual' },
  ];
  s.incomes = [{ id: 'sal', label: 'Salaire test', amount: eur(3000), dayOfMonth: 27, status: 'actual' }];
  s.obligations = [{ id: 'loyer', label: 'Loyer test', amount: eur(800), dayOfMonth: 5, category: 'logement', kind: 'fixed', status: 'actual' }];
  s.envelopes = [
    { category: 'alimentation', monthlyLimit: eur(300), essential: true },
    { category: 'loisirs', monthlyLimit: eur(200), essential: false },
    { category: 'shopping', monthlyLimit: eur(100), essential: false },
  ];
  return s;
}

const tx = (p: Partial<Transaction> & { amount: number; label: string }): Transaction => ({ id: Math.random().toString(36).slice(2), date: MON, category: 'loisirs', accountId: 'c', source: 'manual', ...p });

describe('cycle hebdomadaire (Europe/Paris)', () => {
  it('lundi 07:00 ouvre le cycle ; avant 07:00, on reste dans le cycle précédent', () => {
    expect(cycleIdOf(MON, '07:00')).toBe(MON);
    expect(cycleIdOf(MON, '06:59')).toBe('2027-01-04');
    expect(cycleIdOf('2027-01-17', '23:58')).toBe(MON); // dimanche après 23:55 : toujours comptabilisé
    expect(cycleIdOf('2027-01-18', '06:30')).toBe(MON);
  });
  it('le rapport est clos le dimanche à 23:55', () => {
    expect(cycleClosed(MON, { date: '2027-01-17', time: '23:54' })).toBe(false);
    expect(cycleClosed(MON, { date: '2027-01-17', time: '23:55' })).toBe(true);
  });
  it('conversion vers l’heure de Paris (hiver et été)', () => {
    expect(parisNow(new Date('2027-01-10T23:30:00Z'))).toEqual({ date: '2027-01-11', time: '00:30' });
    expect(parisNow(new Date('2027-07-04T22:30:00Z'))).toEqual({ date: '2027-07-05', time: '00:30' });
  });
});

describe('enveloppe hebdomadaire', () => {
  it('nominal : min(plan mensuel, trésorerie réelle), arrondi à l’euro', () => {
    const c = computeWeeklyEnvelope(fixture(), MON);
    expect(c.planShare).toBe(13846); // 600 € × 12 / 52
    expect(c.amount).toBe(13800);
    expect(c.zeroReason).toBeNull();
  });
  it('n’est jamais calculée sur le seul solde : un gros solde ne l’augmente pas', () => {
    expect(computeWeeklyEnvelope(fixture(eur(100_000)), MON).amount).toBe(13800);
  });
  it('protège l’objectif d’épargne : plan non finançable → enveloppe réduite', () => {
    const s = fixture();
    s.profile.monthlySavingsGoal = eur(2100); // 3000 − 800 − 2100 = 100 €/mois disponibles
    expect(computeWeeklyEnvelope(s, MON).amount).toBe(2300);
  });
  it('découvert constaté → 0 €', () => {
    const c = computeWeeklyEnvelope(fixture(-30000), MON);
    expect(c.amount).toBe(0);
    expect(c.zeroReason).toMatch(/découvert/);
  });
  it('le découvert autorisé n’est jamais compté comme disponible', () => {
    expect(computeWeeklyEnvelope(fixture(0), MON).amount).toBe(0);
  });
  it('découvert anticipé à 30 jours → 0 €', () => {
    const s = fixture(eur(300));
    s.obligations.push({ id: 'big', label: 'Échéance test', amount: eur(500), dayOfMonth: 20, category: 'credit', kind: 'debt', status: 'actual' });
    const c = computeWeeklyEnvelope(s, MON);
    expect(c.amount).toBe(0);
    expect(c.zeroReason).toMatch(/anticipé/);
  });
  it('mode Protection → 0 €', () => {
    const s = fixture();
    s.profile.mode = 'protection';
    expect(computeWeeklyEnvelope(s, MON).amount).toBe(0);
  });
  it('figée à l’ouverture : peut baisser, jamais augmenter', () => {
    const s = fixture();
    s.weeklyCycles = [{ weekId: MON, envelope: 5000, computedAt: '', netWorthStart: 0, basis: [] }];
    expect(effectiveEnvelope(s, MON, MON).amount).toBe(5000);
    s.accounts[0].balance = -1000;
    s.transactions = [tx({ amount: -2000, label: 'Cinéma test' })];
    expect(effectiveEnvelope(s, MON, MON).amount).toBe(2000); // reste annulé
  });
  it('dépassement constaté : déduit de la semaine suivante, sans compensation', () => {
    const s = fixture();
    s.weeklyCycles = [{ weekId: '2027-01-04', envelope: 10000, computedAt: '', netWorthStart: 0, basis: [] }];
    s.transactions = [tx({ date: '2027-01-06', amount: -15000, label: 'Shopping test', category: 'shopping' })];
    const c = computeWeeklyEnvelope(s, MON);
    expect(c.carryOver).toBe(5000);
    expect(c.amount).toBe(8800);
  });
});

describe('imputation des transactions', () => {
  it('compte dépenses et virements internes (anti-contournement), pas l’épargne, le crédit ni les charges planifiées', () => {
    const s = fixture();
    s.transactions = [
      tx({ amount: -3000, label: 'Restaurant test' }),
      tx({ amount: -5000, label: 'Virement vers mon compte', category: 'transfert_interne' }),
      tx({ amount: -50000, label: 'Livret test', category: 'epargne' }),
      tx({ amount: -47300, label: 'Echeance pret test', category: 'credit' }),
      tx({ amount: -2600, label: 'Energie test', category: 'energie' }),
    ];
    s.obligations.push({ id: 'el', label: 'Energie test', amount: eur(26), dayOfMonth: 11, category: 'energie', kind: 'subscription', status: 'actual' });
    expect(cycleSpent(s, MON)).toBe(8000);
    s.profile.countTransfersAsSpending = false;
    expect(cycleSpent(s, MON)).toBe(3000);
  });
  it('seuils progressifs 50 / 75 / 90 / 100 % et dépassement', () => {
    expect([levelOf(4000, 10000), levelOf(5000, 10000), levelOf(7500, 10000), levelOf(9000, 10000), levelOf(10000, 10000), levelOf(10001, 10000)]).toEqual([0, 50, 75, 90, 100, 'over']);
    const s = fixture();
    s.transactions = [tx({ amount: -9500, label: 'Concert test' })];
    const w = weekStatus(s, { date: '2027-01-13', time: '12:00' });
    expect(w.level).toBe(50);
    expect(w.message).toMatch(/Il te reste 43,00\s€ jusqu’à dimanche/);
    expect(w.message).toMatch(/risques de dépasser/);
  });
});

describe('Firewall V2', () => {
  it('APPROVED dans l’enveloppe', () => {
    expect(checkPurchase(fixture(), { amount: 2000, merchant: 'Cinéma test' }, NOW).status).toBe('APPROVED');
  });
  it('BLOCKED au-delà de l’enveloppe, avec le montant du dépassement', () => {
    const r = checkPurchase(fixture(), { amount: 15100, merchant: 'Fnac test', category: 'shopping' }, NOW);
    expect(r.status).toBe('BLOCKED');
    expect(r.reasons.join(' ')).toMatch(/dépasse ton enveloppe de 13,00\s€/);
    expect(r.savingsImpact).toBe(1300);
  });
  it('WARNING quand la marge restante devient faible', () => {
    const r = checkPurchase(fixture(), { amount: 12000, merchant: 'Sport test', category: 'loisirs' }, NOW);
    expect(r.status).toBe('WARNING');
    expect(r.ruleIds).toContain('G-06');
  });
  it('crédit supplémentaire : BLOCKED, sans dérogation possible', () => {
    const r = checkPurchase(fixture(), { amount: 2000, merchant: 'Boutique test', payment: 'bnpl' }, NOW);
    expect(r.status).toBe('BLOCKED');
    expect(r.canDerogate).toBe(false);
  });
  it('découvert : CRITICAL pour le non essentiel, jamais de dérogation', () => {
    const r = checkPurchase(fixture(-20000), { amount: 1000, merchant: 'Bar test', category: 'loisirs' }, NOW);
    expect(r.status).toBe('CRITICAL');
    expect(r.canDerogate).toBe(false);
  });
  it('dépense imprévue vitale : traitement prioritaire, arbitrage manuel si fonds insuffisants', () => {
    const r = checkPurchase(fixture(eur(200)), { amount: eur(450), merchant: 'Dentiste test', vital: true }, NOW);
    expect(r.essential).toBe(true);
    expect(r.status).toBe('WARNING');
    expect(r.ruleIds).toContain('G-01');
    expect(checkPurchase(fixture(-20000), { amount: 1500, merchant: 'Pharmacie test' }, NOW).status).not.toBe('CRITICAL');
  });
  it('salaire retardé : détecté, enveloppe suspendue, achats non essentiels CRITICAL', () => {
    const s = fixture();
    const now = { date: '2027-01-30', time: '12:00' };
    s.accounts[0].asOf = now.date;
    s.transactions = [tx({ date: '2027-01-29', amount: -1200, label: 'Boulangerie test', category: 'alimentation', source: 'csv' })];
    expect(delayedIncomes({ ...s, transactions: [{ ...s.transactions[0], source: 'manual' }] }, now.date)).toHaveLength(0); // saisie manuelle seule : pas de conclusion
    expect(delayedIncomes(s, now.date)).toHaveLength(1);
    expect(computeWeeklyEnvelope(s, cycleIdOf(now.date), now.date).amount).toBe(0);
    expect(checkPurchase(s, { amount: 1000, merchant: 'Cinéma test' }, now).status).toBe('CRITICAL');
    s.transactions.push(tx({ date: '2027-01-28', amount: eur(3000), label: 'Salaire test', category: 'revenu' }));
    expect(delayedIncomes(s, now.date)).toHaveLength(0);
  });
  it('connexion / données interrompues : pas d’approbation automatique (WARNING), prédictions dégradées', () => {
    const s = fixture();
    s.accounts[0].asOf = '2026-12-30';
    const r = checkPurchase(s, { amount: 1000, merchant: 'Cinéma test' }, NOW);
    expect(r.status).toBe('WARNING');
    expect(r.ruleIds).toContain('G-08');
    expect(predictions(s, NOW).some((p) => p.id === 'stale')).toBe(true);
  });
  it('le refus est explicitement consultatif', () => {
    expect(checkPurchase(fixture(), { amount: 99999, merchant: 'X' }, NOW).disclaimer).toMatch(/aucun paiement n’est réellement bloqué/);
  });
});

describe('Transaction Intelligence', () => {
  it('transaction dupliquée : écartée à l’import (identifiant technique)', () => {
    const t = tx({ amount: -1250, label: 'Carrefour test', time: '14:32' });
    const a = mergeTransactions([], [t]);
    const b = mergeTransactions(a.merged, [{ ...t, id: 'autre' }]);
    expect(b.added).toHaveLength(0);
    expect(b.duplicates).toBe(1);
    expect(makeExtId(t)).toMatch(/^[0-9a-f]{8}$/);
  });
  it('doublon potentiel signalé (PayPal vu côté PayPal et côté banque)', () => {
    const s = fixture();
    s.transactions = [tx({ amount: -1999, label: 'PRLV SEPA PAYPAL EUROPE', category: 'shopping' }), tx({ amount: -1999, label: 'Boutique test', accountId: 'pp', date: '2027-01-10', category: 'shopping' })];
    expect(transactionAlerts(s, MON).some((a) => a.kind === 'duplicate')).toBe(true);
  });
  it('les arrondis d’épargne répétés ne sont pas des doublons', () => {
    const s = fixture();
    s.transactions = [tx({ amount: -10, label: 'Robo portfolio', category: 'epargne' }), tx({ amount: -10, label: 'Robo portfolio', category: 'epargne', date: '2027-01-10' })];
    expect(transactionAlerts(s, MON).some((a) => a.kind === 'duplicate')).toBe(false);
  });
  it('nouvel endettement détecté', () => {
    const s = fixture();
    s.transactions = [tx({ amount: eur(1750), label: 'DEBLOCAGE CREDIT INSTANT', category: 'credit' })];
    const a = transactionAlerts(s, MON).find((x) => x.kind === 'debt');
    expect(a?.severity).toBe('critical');
  });
  it('abonnement non déclaré détecté', () => {
    const s = fixture();
    s.transactions = ['2026-11-12', '2026-12-12', '2027-01-11'].map((d) => tx({ date: d, amount: -999, label: 'StreamTest', category: 'abonnements' }));
    expect(transactionAlerts(s, MON).some((a) => a.kind === 'subscription')).toBe(true);
    s.transactions = s.transactions.map((t) => ({ ...t, label: 'CREDIT INSTANT ECH', category: 'credit' as const }));
    expect(transactionAlerts(s, MON).some((a) => a.kind === 'subscription')).toBe(false); // une échéance de crédit n'est pas un abonnement
  });
  it('lignes du Raccourci Apple Pay', () => {
    const r = parseQuickLines('2027-01-11 14:32;12,50 €;Carrefour City;Revolut\n8,90;Uber Eats\n+20;Remboursement ami', fixture().accounts, MON);
    expect(r.errors).toEqual([]);
    expect(r.transactions.map((t) => [t.amount, t.accountId, t.time ?? null])).toEqual([
      [-1250, 'r', '14:32'],
      [-890, 'c', null],
      [2000, 'c', null],
    ]);
    expect(r.transactions[0].category).toBe('alimentation');
  });
  it('CSV Revolut : opérations annulées ignorées, frais déduits, heure conservée', () => {
    const csv = 'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\nCARD_PAYMENT,Current,2027-01-10 19:05:11,2027-01-11 10:00:00,Uber Eats,-18.40,0.50,EUR,COMPLETED,100\nCARD_PAYMENT,Current,2027-01-10 20:00:00,,Amazon,-30.00,0,EUR,REVERTED,100';
    const r = parseTransactionsCsv(csv, 'r');
    expect(r.transactions).toHaveLength(1);
    expect(r.transactions[0]).toMatchObject({ date: '2027-01-10', time: '19:05', amount: -1890, label: 'Uber Eats' });
  });
  it('CSV PayPal (FR)', () => {
    const csv = '"Date","Heure","Fuseau horaire","Nom","Type","État","Devise","Brut","Frais","Net"\n"10/01/2027","12:03:00","CET","Boutique test","Paiement","Terminé","EUR","-25,00","0,00","-25,00"';
    const r = parseTransactionsCsv(csv, 'pp');
    expect(r.transactions[0]).toMatchObject({ date: '2027-01-10', time: '12:03', amount: -2500, label: 'Boutique test' });
  });
});

describe('rapport hebdomadaire et agents', () => {
  it('dépassement : écart négatif, score de discipline réduit, report sur la semaine suivante', () => {
    const s = fixture();
    s.weeklyCycles = [{ weekId: MON, envelope: 10000, computedAt: '', netWorthStart: 150000, basis: [] }];
    s.transactions = [tx({ amount: -6000, label: 'Shopping A', category: 'shopping' }), tx({ amount: -6000, label: 'Shopping B', category: 'shopping', date: '2027-01-12' })];
    const r = weeklyReport(s, MON, { date: '2027-01-18', time: '08:00' });
    expect(r.closed).toBe(true);
    expect(r.gap).toBe(-2000);
    expect(r.disciplineScore).toBeLessThan(100);
    expect(r.errors[0]).toMatch(/dépassée/);
    expect(r.avoidable).toBe(12000);
    expect(r.nextEnvelope).toBe(11800); // 138,46 − 20 = 118,46 → 118 €
  });
  it('économies affectées selon le scénario (découvert, puis fonds de sécurité)', () => {
    const s = fixture();
    s.weeklyCycles = [{ weekId: MON, envelope: 10000, computedAt: '', netWorthStart: 0, basis: [] }];
    expect(weeklyReport(s, MON, NOW).allocation).toMatch(/livret/);
  });
  it('semaine antérieure à l’app : enveloppe inconnue, pas de jugement', () => {
    const s = fixture();
    s.transactions = [tx({ date: '2027-01-05', amount: -5000, label: 'Achat ancien', category: 'shopping' })];
    const r = weeklyReport(s, '2027-01-04', NOW);
    expect(r.envelope).toBeNull();
    expect(r.gap).toBeNull();
    expect(r.errors.filter((e) => /dépass|0 €/.test(e))).toHaveLength(0);
  });
  it('le point bas proche n’est pas recompté dans les horizons 90 / 365 jours', () => {
    const s = fixture(eur(300));
    s.obligations.push({ id: 'once', label: 'Frais ponctuels test', amount: eur(500), dayOfMonth: 15, category: 'banque', kind: 'fixed', startDate: '2027-01-15', endDate: '2027-01-15', status: 'actual' });
    const c = computeWeeklyEnvelope(s, MON);
    expect(c.horizons[1].lowPoint).toBeLessThan(0);
    expect(c.horizonReduction).toBe(0);
  });
  it('six agents spécialisés + arbitre', () => {
    expect(Object.keys(AGENTS).sort()).toEqual(['auditor', 'budget', 'cashflow', 'cfo', 'debt', 'transactions', 'wealth']);
    const r = runAgents(fixture(), MON);
    expect(r.recommendations.some((x) => x.agent === 'budget' && /Enveloppe de la semaine/.test(x.title))).toBe(true);
  });
  it('rappels : rapport dimanche 23:55, nouveau cycle lundi 07:00', () => {
    const r = autoReminders(fixture(), MON, 14);
    expect(r.find((x) => x.id === 'weekly:2027-01-17')?.time).toBe('23:55');
    expect(r.find((x) => x.id === 'cycle:2027-01-18')?.time).toBe('07:00');
  });
});
