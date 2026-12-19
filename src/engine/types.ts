// Modèle de données du moteur Freedom OS.
// Convention : tous les montants sont en CENTIMES (entiers) pour des calculs exacts et auditables.
// Les dates sont des chaînes ISO 'YYYY-MM-DD'.

export type Cents = number;
export type ISODate = string;

/** Fiabilité d'une donnée : actualisée (vérifiée), historique (ancienne), hypothèse (estimée). */
export type DataStatus = 'actual' | 'historical' | 'assumption';

export type Mode = 'normal' | 'strict' | 'protection';

export type Category =
  | 'logement'
  | 'alimentation'
  | 'transport'
  | 'sante'
  | 'energie'
  | 'telecom'
  | 'abonnements'
  | 'loisirs'
  | 'shopping'
  | 'voyage'
  | 'formation'
  | 'famille'
  | 'impots'
  | 'banque'
  | 'credit'
  | 'epargne'
  | 'transfert_interne'
  | 'revenu'
  | 'autre';

export const ESSENTIAL_CATEGORIES: Category[] = ['logement', 'alimentation', 'transport', 'sante', 'energie', 'telecom', 'impots', 'credit', 'banque'];

export interface Profile {
  displayName: string;
  birthYear: number | null;
  targetNetWorth: Cents;
  targetAge: number;
  mode: Mode;
  /** Seuil (centimes) au-delà duquel un achat non urgent déclenche un délai de réflexion. */
  coolingOffThreshold: Cents;
  coolingOffHours: number;
  /** Matelas minimal à conserver sur le compte courant. */
  minCashBuffer: Cents;
  /** Objectif d'épargne mensuel. */
  monthlySavingsGoal: Cents;
  /** Cible du fonds de sécurité, en mois de dépenses essentielles. */
  emergencyFundMonths: number;
  isDemo: boolean;
  /** Fonds de sécurité minimal à protéger (centimes), ex. 5 000 €. */
  safetyFund: Cents;
  /** Date clé à préparer (ex. livraison immobilière). */
  deliveryDate: ISODate | null;
  /**
   * Anti-contournement : tant que les dépenses des comptes secondaires (Revolut, Sumeria…) ne sont pas importées,
   * l'argent viré vers ces comptes est compté comme dépensé.
   */
  countTransfersAsSpending: boolean;
}

export type AccountType = 'checking' | 'savings' | 'investment' | 'other';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: Cents;
  asOf: ISODate;
  overdraftLimit: Cents; // positif, ex. 100000 = 1 000 € de découvert autorisé
  status: DataStatus;
}

export interface Income {
  id: string;
  label: string;
  amount: Cents;
  dayOfMonth: number;
  status: DataStatus;
}

export type ObligationKind = 'fixed' | 'debt' | 'tax' | 'subscription';

export interface Obligation {
  id: string;
  label: string;
  amount: Cents;
  dayOfMonth: number;
  category: Category;
  kind: ObligationKind;
  /** Première échéance possible (optionnelle) : reprise d'un versement, début d'un crédit. */
  startDate?: ISODate;
  /** Dernière échéance incluse (optionnelle). */
  endDate?: ISODate;
  status: DataStatus;
}

export type DebtKind = 'personal_loan' | 'mortgage' | 'consumer_credit' | 'bnpl' | 'overdraft' | 'other';

export interface Debt {
  id: string;
  label: string;
  kind: DebtKind;
  /** Capital restant dû. */
  principal: Cents;
  /** Taux annuel (TAEG) en pourcentage, ex. 21.9 */
  annualRate: number;
  monthlyPayment: Cents;
  status: DataStatus;
}

export interface Envelope {
  category: Category;
  monthlyLimit: Cents;
  essential: boolean;
}

export interface Transaction {
  id: string;
  date: ISODate;
  /** Négatif = sortie, positif = entrée. */
  amount: Cents;
  label: string;
  category: Category;
  accountId: string;
  source: 'manual' | 'csv' | 'firewall' | 'shortcut';
  /** Heure locale Europe/Paris 'HH:MM' si connue. */
  time?: string;
  /** Identifiant technique anti-doublon (empreinte de la source). */
  extId?: string;
}

export interface Asset {
  id: string;
  label: string;
  value: Cents;
  liquid: boolean;
  kind: 'cash' | 'savings' | 'investment' | 'real_estate' | 'other';
  status: DataStatus;
}

export interface NetWorthSnapshot {
  date: ISODate;
  netWorth: Cents;
}

export type Urgency = 'essential' | 'urgent' | 'useful' | 'desire';
export type PaymentMethod = 'debit' | 'card' | 'transfer' | 'credit' | 'bnpl';
export type Frequency = 'once' | 'weekly' | 'monthly' | 'yearly';

export interface PurchaseRequest {
  amount: Cents;
  category: Category;
  reason: string;
  urgency: Urgency;
  payment: PaymentMethod;
  frequency: Frequency;
  /** L'utilisateur confirme avoir respecté le délai de réflexion. */
  waitedCoolingOff?: boolean;
}

export type Verdict = 'APPROVED' | 'CONDITIONAL' | 'DELAY' | 'BLOCKED';

export interface DecisionLogEntry {
  id: string;
  at: string; // ISO datetime
  request: PurchaseRequest;
  verdict: Verdict;
  ruleIds: string[];
  overridden: boolean;
  justification?: string;
  /** Statut du Firewall V2 (contrôle hebdomadaire). */
  status2?: GuardStatus;
  merchant?: string;
}

export type GuardStatus = 'APPROVED' | 'WARNING' | 'BLOCKED' | 'CRITICAL';

/** Cycle budgétaire hebdomadaire : lundi 07:00 → lundi suivant 07:00 (Europe/Paris), rapport le dimanche à 23:55. */
export interface WeeklyCycle {
  /** Date du lundi d'ouverture. */
  weekId: ISODate;
  /** Enveloppe figée à l'ouverture : elle peut baisser, jamais augmenter. */
  envelope: Cents;
  computedAt: string;
  netWorthStart: Cents;
  basis: string[];
}

export interface Derogation {
  id: string;
  createdAt: string;
  /** Fin du délai de réflexion. */
  readyAt: string;
  amount: Cents;
  merchant: string;
  category: Category;
  justification: string;
  status: 'pending' | 'confirmed' | 'cancelled';
}

export interface AuditEntry {
  id: string;
  at: string;
  action: string;
  detail: string;
}

export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Reminder {
  id: string;
  title: string;
  note?: string;
  /** Prochaine occurrence. */
  date: ISODate;
  time: string; // 'HH:MM'
  repeat: Repeat;
  active: boolean;
}

export interface ReminderSettings {
  /** Rappel la veille des échéances dont le montant atteint ce seuil. */
  dueAlerts: boolean;
  dueThreshold: Cents;
  /** Rappel le lendemain de la paie pour virer l'épargne. */
  savingsAfterPayday: boolean;
  /** Bilan hebdomadaire + export des données le dimanche. */
  weeklyReview: boolean;
  /** Alerte quand la projection montre un découvert dans les 10 jours. */
  overdraftRisk: boolean;
  /** Briefing du matin (calendrier uniquement). */
  morningBriefing: boolean;
  /** Ne pas écrire les montants dans le calendrier (synchronisé iCloud). */
  hideAmountsInCalendar: boolean;
  /** Heure par défaut des rappels automatiques. */
  defaultTime: string;
}

export interface FinancialState {
  version: 1;
  reminders: Reminder[];
  reminderSettings: ReminderSettings;
  /** Rappels automatiques déjà traités (identifiants). */
  dismissedReminders: string[];
  weeklyCycles: WeeklyCycle[];
  derogations: Derogation[];
  profile: Profile;
  accounts: Account[];
  incomes: Income[];
  obligations: Obligation[];
  debts: Debt[];
  envelopes: Envelope[];
  transactions: Transaction[];
  assets: Asset[];
  snapshots: NetWorthSnapshot[];
  decisions: DecisionLogEntry[];
  audit: AuditEntry[];
}
