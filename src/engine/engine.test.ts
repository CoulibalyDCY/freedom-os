// Tests unitaires et d'intégration du moteur. Toutes les données sont FICTIVES.
import { describe, expect, it } from 'vitest';
import type { FinancialState, PurchaseRequest } from './types';
import { emptyState, demoState } from '../data/demo';
import { addDays, eur, occurrences } from './util';
import { budgetSnapshot, monthlyPlan, projectBalance, lowPoint, scheduledEvents } from './cashflow';
import { evaluatePurchase, opportunityCost } from './firewall';
import { avalancheOrder, earlyRepayment, remainingInterest, remainingMonths } from './debt';
import { freedomScore } from './score';
import { milestoneEtas, monthlySavingsCapacity, netWorth, requiredMonthlyContribution, simulateTwin } from './wealth';
import { categorize, parseTransactionsCsv, parseFrenchNumber, txKey } from './csv';
import { behaviorInsights, computeAlerts } from './alerts';
import { morningBriefing, runAgents, weeklyReview } from './agents';
import { autoReminders, badgeCount, buildICS, completeReminder, nextOccurrence } from './reminders';

const TODAY = '2027-01-10';

function fixture(balance = 2000): FinancialState {
  const s = emptyState();
  s.profile = { ...s.profile, displayName: 'Test (fictif)', birthYear: 1995, mode: 'strict', minCashBuffer: eur(100), monthlySavingsGoal: eur(300), coolingOffThreshold: eur(150) };
  s.accounts = [
    { id: 'c', name: 'Courant', type: 'checking', balance: eur(balance), asOf: TODAY, overdraftLimit: eur(500), status: 'actual' },
    { id: 's', name: 'Livret', type: 'savings', balance: eur(1000), asOf: TODAY, overdraftLimit: 0, status: 'actual' },
  ];
  s.incomes = [{ id: 'i', label: 'Salaire', amount: eur(3000), dayOfMonth: 28, status: 'actual' }];
  s.obligations = [
    { id: 'o1', label: 'Loyer', amount: eur(800), dayOfMonth: 15, category: 'logement', kind: 'fixed', status: 'actual' },
    { id: 'o2', label: 'Prêt', amount: eur(200), dayOfMonth: 20, category: 'credit', kind: 'debt', status: 'actual' },
  ];
  s.debts = [{ id: 'd', label: 'Prêt', kind: 'personal_loan', principal: eur(5000), annualRate: 5, monthlyPayment: eur(200), status: 'actual' }];
  s.envelopes = [
    { category: 'alimentation', monthlyLimit: eur(300), essential: true },
    { category: 'loisirs', monthlyLimit: eur(100), essential: false },
  ];
  return s;
}

const req = (p: Partial<PurchaseRequest>): PurchaseRequest => ({ amount: eur(50), category: 'loisirs', reason: 'test', urgency: 'desire', payment: 'card', frequency: 'once', ...p });

describe('util', () => {
  it('occurrences mensuelles bornées à la fin du mois', () => {
    expect(occurrences(31, '2027-01-31', '2027-03-31')).toEqual(['2027-02-28', '2027-03-31']);
    expect(occurrences(15, '2027-01-15', '2027-01-31')).toEqual([]);
  });
  it('addDays', () => expect(addDays('2027-02-27', 2)).toBe('2027-03-01'));
});

describe('cashflow', () => {
  it('ordonne les événements et exclut les échéances échues', () => {
    const ev = scheduledEvents(fixture(), TODAY, '2027-01-31');
    expect(ev.map((e) => e.label)).toEqual(['Loyer', 'Prêt', 'Salaire']);
  });
  it('calcule le reste à dépenser avant la paie', () => {
    const b = budgetSnapshot(fixture(), TODAY);
    expect(b.nextIncome).toBe('2027-01-28');
    expect(b.obligationsBeforePayday).toBe(eur(1000));
    expect(b.essentialReserve).toBe(Math.round(eur(300) * (18 / 22)));
    expect(b.safeToSpend).toBe(eur(2000) - eur(1000) - b.essentialReserve - eur(100));
    expect(b.dailyBudget).toBe(Math.floor(eur(100) / 22));
    expect(b.unallocated).toBe(eur(3000 - 1000 - 400 - 300));
  });
  it('respecte la date de fin des obligations', () => {
    const s = fixture();
    s.obligations[1].endDate = '2027-01-01';
    expect(budgetSnapshot(s, TODAY).obligationsBeforePayday).toBe(eur(800));
  });
  it('respecte la date de début des obligations', () => {
    const s = fixture();
    s.obligations[0].startDate = '2027-02-01';
    expect(scheduledEvents(s, TODAY, '2027-02-28').filter((e) => e.label === 'Loyer').map((e) => e.date)).toEqual(['2027-02-15']);
  });
  it('plan mensuel : solde cohérent et épargne programmée suivie à part', () => {
    const s = fixture();
    s.obligations.push({ id: 'per', label: 'PER', amount: eur(390), dayOfMonth: 5, category: 'epargne', kind: 'fixed', startDate: '2027-03-01', status: 'actual' });
    const p = monthlyPlan(s, TODAY, 4);
    expect(p.map((r) => r.month)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04']);
    expect(p[1]).toMatchObject({ income: eur(3000), charges: eur(1000), programmedSavings: 0, variable: eur(400), net: eur(1600) });
    expect(p[2].programmedSavings).toBe(eur(390));
    expect(p[3].cumulativeSavings).toBe(eur(780));
    expect(p[3].cashEnd).toBe(p[2].cashEnd + p[3].net);
  });
  it('projette un point bas cohérent', () => {
    const lo = lowPoint(projectBalance(fixture(), TODAY, 17));
    expect(lo.date).toBe('2027-01-27');
    expect(lo.balance).toBeLessThan(eur(1000));
  });
});

describe('Financial Firewall', () => {
  it('APPROVED pour un petit achat budgété', () => {
    expect(evaluatePurchase(fixture(), req({ amount: eur(3) }), TODAY).verdict).toBe('APPROVED');
  });
  it('CONDITIONAL quand l’achat consomme plusieurs jours de budget (R-08)', () => {
    const r = evaluatePurchase(fixture(), req({ amount: eur(50) }), TODAY);
    expect(r.verdict).toBe('CONDITIONAL');
    expect(r.ruleIds).toContain('R-08');
  });
  it('BLOCKED si paiement à crédit non essentiel (R-02)', () => {
    const r = evaluatePurchase(fixture(), req({ payment: 'bnpl' }), TODAY);
    expect(r.verdict).toBe('BLOCKED');
    expect(r.ruleIds).toContain('R-02');
  });
  it('BLOCKED si dépassement du découvert autorisé (R-03)', () => {
    const r = evaluatePurchase(fixture(), req({ amount: eur(1500) }), TODAY);
    expect(r.verdict).toBe('BLOCKED');
    expect(r.ruleIds).toContain('R-03');
    expect(r.maxAcceptable).toBeLessThanOrEqual(eur(100));
  });
  it('R-04 : DELAY en mode normal, BLOCKED en mode strict', () => {
    const s = fixture();
    const a = evaluatePurchase(s, req({ amount: eur(900), waitedCoolingOff: true }), TODAY);
    expect(a.ruleIds).toContain('R-04');
    expect(a.verdict).toBe('BLOCKED');
    s.profile.mode = 'normal';
    const b = evaluatePurchase(s, req({ amount: eur(900), waitedCoolingOff: true }), TODAY);
    expect(b.verdict).toBe('DELAY');
    expect(b.delayUntil).toBe('2027-01-28');
  });
  it('délai de réflexion au-delà du seuil (R-07), levé une fois respecté', () => {
    const s = fixture(5000);
    s.envelopes.push({ category: 'shopping', monthlyLimit: eur(500), essential: false });
    const a = evaluatePurchase(s, req({ amount: eur(200), category: 'shopping', urgency: 'useful' }), TODAY);
    expect(a.verdict).toBe('DELAY');
    expect(a.ruleIds).toContain('R-07');
    expect(a.delayUntil).toBe('2027-01-12');
    const b = evaluatePurchase(s, req({ amount: eur(200), category: 'shopping', urgency: 'useful', waitedCoolingOff: true }), TODAY);
    expect(b.ruleIds).not.toContain('R-07');
  });
  it('mode Protection : dépenses non essentielles bloquées, essentielles autorisées (R-01)', () => {
    const s = fixture();
    s.profile.mode = 'protection';
    expect(evaluatePurchase(s, req({ amount: eur(3) }), TODAY).verdict).toBe('BLOCKED');
    const ess = evaluatePurchase(s, req({ amount: eur(20), category: 'sante', urgency: 'essential' }), TODAY);
    expect(ess.verdict).toBe('APPROVED');
    expect(ess.ruleIds).toEqual(['R-01']);
  });
  it('dépense urgente très élevée : jamais bloquée, mais conditionnelle', () => {
    const r = evaluatePurchase(fixture(), req({ amount: eur(2000), category: 'sante', urgency: 'urgent' }), TODAY);
    expect(r.verdict).toBe('CONDITIONAL');
    expect(r.alternatives.length).toBeGreaterThan(0);
  });
  it('dépense récurrente évaluée sur son coût annuel (R-10)', () => {
    const r = evaluatePurchase(fixture(5000), req({ amount: eur(15), category: 'loisirs', frequency: 'monthly' }), TODAY);
    expect(r.annualCost).toBe(eur(180));
    expect(r.ruleIds).toContain('R-10');
    expect(r.ruleIds).toContain('R-07'); // 180 € / an > seuil 150 €
  });
  it('coût d’opportunité : capitalisation ponctuelle et annuité', () => {
    expect(opportunityCost(eur(100), 10, false, 0.04)).toBe(Math.round(eur(100) * Math.pow(1.04, 10)));
    expect(opportunityCost(eur(100), 2, true, 0.04)).toBe(Math.round(eur(100) * 2.04));
  });
});

describe('dettes', () => {
  it('durée restante sans intérêts', () => expect(remainingMonths({ principal: eur(1000), annualRate: 0, monthlyPayment: eur(100) })).toBe(10));
  it('mensualité insuffisante = Infinity', () => expect(remainingMonths({ principal: eur(10000), annualRate: 24, monthlyPayment: eur(100) })).toBe(Infinity));
  it('le remboursement anticipé économise des intérêts', () => {
    const d = { id: 'x', label: 'x', kind: 'consumer_credit' as const, principal: eur(2000), annualRate: 20, monthlyPayment: eur(150), status: 'actual' as const };
    const r = earlyRepayment(d, eur(500));
    expect(r.interestSaved).toBeGreaterThan(0);
    expect(r.monthsSaved).toBeGreaterThan(0);
    expect(remainingInterest(d)).toBeGreaterThan(r.interestSaved);
    expect(earlyRepayment(d, eur(5000)).freedMonthlyPayment).toBe(eur(150));
  });
  it('avalanche : taux le plus élevé en premier', () => {
    const s = demoState(TODAY);
    expect(avalancheOrder(s.debts)[0].id).toBe('d2');
  });
});

describe('score', () => {
  it('reste borné et cohérent', () => {
    for (const s of [fixture(), fixture(-700), demoState(TODAY)]) {
      const r = freedomScore(s, TODAY);
      expect(r.total).toBeGreaterThanOrEqual(0);
      expect(r.total).toBeLessThanOrEqual(100);
      expect(r.components.reduce((t, c) => t + c.max, 0)).toBe(100);
      for (const c of r.components) expect(c.points).toBeLessThanOrEqual(c.max);
    }
  });
  it('le découvert dégrade le score', () => {
    expect(freedomScore(fixture(-400), TODAY).total).toBeLessThan(freedomScore(fixture(2000), TODAY).total);
  });
});

describe('patrimoine et jumeau numérique', () => {
  it('patrimoine net = actifs - dettes', () => {
    expect(netWorth(fixture()).net).toBe(eur(2000 + 1000 - 5000));
  });
  it('les paliers sont atteints dans l’ordre et l’optimiste est plus rapide', () => {
    const e = milestoneEtas(0, eur(1000));
    expect(e[0].months.central!).toBeLessThan(e[1].months.central!);
    expect(e[0].months.optimiste!).toBeLessThanOrEqual(e[0].months.central!);
    expect(e[0].months.central!).toBeLessThanOrEqual(e[0].months.pessimiste!);
  });
  it('un versement programmé vers l’épargne compte comme de l’épargne', () => {
    const s = fixture();
    const before = monthlySavingsCapacity(s, TODAY);
    s.obligations.push({ id: 'per', label: 'PER', amount: eur(390), dayOfMonth: 5, category: 'epargne', kind: 'fixed', status: 'actual' });
    expect(monthlySavingsCapacity(s, TODAY)).toBe(before);
  });
  it('contribution requise sans rendement', () => {
    expect(requiredMonthlyContribution(0, eur(12000), 12, 0)).toBe(eur(1000));
  });
  it('une perte d’emploi réduit la trésorerie', () => {
    const s = fixture();
    const base = simulateTwin(s, TODAY, [], 12)[1];
    const loss = simulateTwin(s, TODAY, [{ type: 'income_loss', label: 'chômage', months: 6, fromMonth: 1, replacementRate: 0.57 }], 12)[1];
    expect(loss.series[12].cash).toBeLessThan(base.series[12].cash);
    expect(loss.scenario).toBe('central');
  });
  it('remboursement anticipé : trésorerie baisse, patrimoine net quasi inchangé au mois de l’opération', () => {
    const s = fixture();
    const base = simulateTwin(s, TODAY, [], 1)[1].series[1];
    const er = simulateTwin(s, TODAY, [{ type: 'early_repayment', label: 'RA', debtId: 'd', amount: eur(1000), month: 1 }], 1)[1].series[1];
    expect(er.cash).toBeLessThan(base.cash);
    expect(Math.abs(er.netWorth - base.netWorth)).toBeLessThan(eur(10));
  });
});

describe('import CSV', () => {
  it('format français avec séparateur ;', () => {
    const csv = 'Date;Libellé;Montant\n01/12/2026;PRLV SEPA IDFM;-30,50\n27/11/2026;VIREMENT SALARY;2 950,00\nligne;cassée;x';
    const r = parseTransactionsCsv(csv, 'c');
    expect(r.transactions).toHaveLength(2);
    expect(r.transactions[0]).toMatchObject({ date: '2026-12-01', amount: -3050, category: 'transport' });
    expect(r.transactions[1].category).toBe('revenu');
    expect(r.skipped).toBe(1);
  });
  it('colonnes débit / crédit séparées', () => {
    const r = parseTransactionsCsv('date,description,debit,credit\n2026-12-02,"Supermarché, Lidl",12.40,\n2026-12-03,Remboursement,,5', 'c');
    expect(r.transactions.map((t) => t.amount)).toEqual([-1240, 500]);
    expect(r.transactions[0].category).toBe('alimentation');
  });
  it('nombres et transferts internes', () => {
    expect(parseFrenchNumber('1.234,56 €')).toBe(1234.56);
    expect(categorize('VIR INST Jean Fictif', -1000, ['Jean Fictif'])).toBe('transfert_interne');
    expect(txKey({ date: '2026-01-01', amount: 1, label: 'A' })).toBe('2026-01-01|1|a');
  });
});

describe('alertes, comportement et agents (intégration)', () => {
  it('alerte découvert et dépassement prévu', () => {
    const ids = computeAlerts(fixture(-450), TODAY).map((a) => a.id);
    expect(ids).toContain('overdraft');
    expect(ids).toContain('proj_limit');
  });
  it('détecte les micro-dépenses répétées', () => {
    const s = fixture();
    for (let i = 0; i < 12; i++) s.transactions.push({ id: `m${i}`, date: addDays(TODAY, -i), amount: -1000, label: `Petit ${i}`, category: 'loisirs', accountId: 'c', source: 'manual' });
    expect(behaviorInsights(s, TODAY).some((b) => b.id === 'micro')).toBe(true);
  });
  it('le CFO place le risque de liquidité en tête quand le compte est à découvert', () => {
    const r = runAgents(fixture(-450), TODAY);
    expect(r.bestDecision).not.toBeNull();
    expect(r.recommendations[1].agent).toBe('cashflow');
  });
  it('briefing et revue hebdomadaire sur le profil démo', () => {
    const s = demoState(TODAY);
    expect(morningBriefing(s, TODAY)[0]).toMatch(/Budget disponible/);
    expect(weeklyReview(s, TODAY).plan.length).toBeGreaterThan(0);
  });
});

describe('rappels et calendrier', () => {
  it('occurrence suivante, y compris fin de mois et 29 février', () => {
    expect(nextOccurrence('2027-01-31', 'monthly')).toBe('2027-02-28');
    expect(nextOccurrence('2028-02-29', 'yearly')).toBe('2029-02-28');
    expect(nextOccurrence('2027-01-10', 'weekly')).toBe('2027-01-17');
    expect(nextOccurrence('2027-01-10', 'none')).toBeNull();
  });
  it('un rappel répétitif fait avance au futur, un rappel unique se désactive', () => {
    const r = { id: 'r', title: 'x', date: '2026-12-01', time: '09:00', repeat: 'monthly' as const, active: true };
    expect(completeReminder(r, TODAY).date).toBe('2027-02-01');
    expect(completeReminder({ ...r, repeat: 'none' }, TODAY).active).toBe(false);
  });
  it('rappels automatiques : veille d’échéance, épargne après paie, bilan du dimanche', () => {
    const s = fixture();
    const ids = autoReminders(s, TODAY, 20).map((r) => r.id);
    expect(ids).toContain('due:Loyer:2027-01-15');
    expect(ids).toContain('save:2027-01-28');
    expect(ids).toContain('weekly:2027-01-10'); // TODAY est un dimanche
    expect(autoReminders(s, TODAY, 20).find((r) => r.id === 'due:Loyer:2027-01-15')!.date).toBe('2027-01-14');
  });
  it('rappels traités et seuil de montant', () => {
    const s = fixture();
    s.dismissedReminders = ['due:Loyer:2027-01-15'];
    s.reminderSettings.dueThreshold = eur(500);
    const ids = autoReminders(s, TODAY, 20).map((r) => r.id);
    expect(ids).not.toContain('due:Loyer:2027-01-15');
    expect(ids.some((i) => i.startsWith('due:Prêt'))).toBe(false);
  });
  it('fin d’échéancier : pas pour une dépense ponctuelle', () => {
    const s = fixture();
    s.obligations.push({ id: 'one', label: 'Frais', amount: eur(32), dayOfMonth: 20, category: 'banque', kind: 'fixed', startDate: '2027-01-20', endDate: '2027-01-20', status: 'actual' });
    s.obligations[1].endDate = '2027-01-20';
    const ends = autoReminders(s, TODAY, 20).filter((r) => r.kind === 'debt_end').map((r) => r.title);
    expect(ends).toEqual(['Dernière échéance : Prêt']);
  });
  it('alerte de risque de découvert et pastille', () => {
    const s = fixture(-450);
    expect(autoReminders(s, TODAY).some((r) => r.kind === 'risk')).toBe(true);
    expect(badgeCount(s, TODAY)).toBeGreaterThan(0);
  });
  it('fichier .ics valide : récurrences, fin, alarmes, échappement, pliage', () => {
    const s = fixture();
    s.obligations[1].endDate = '2027-06-20';
    s.obligations[1].label = 'Prêt; test, long libellé pour vérifier le pliage des lignes au-delà de soixante-quinze octets éèàù';
    s.reminders = [{ id: 'r1', title: 'Appeler la banque', date: '2027-01-12', time: '10:30', repeat: 'none', active: true }];
    const ics = buildICS(s, TODAY, { stamp: '20270110T000000Z', appUrl: 'https://example.org/app/' });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=20;UNTIL=20270620T235959');
    expect(ics).toContain('DTSTART:20270112T103000');
    expect(ics).toContain('TRIGGER:-P1D');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=SU');
    expect(ics).toContain('Prêt\\; test\\,');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.match(/BEGIN:VEVENT/g)!.length).toBe(ics.match(/END:VEVENT/g)!.length);
  });
  it('mode discret : aucun montant dans le calendrier', () => {
    const s = fixture();
    s.reminderSettings.hideAmountsInCalendar = true;
    expect(buildICS(s, TODAY, { stamp: 'x' })).not.toMatch(/€/);
  });
});
