# Freedom OS — Product Requirements Document (MVP v0.1)

## 1. Problème
Les outils bancaires disent **où l'argent est parti**. L'utilisateur a besoin d'un système qui dit **où l'argent doit aller avant d'être dépensé**, qui l'empêche de répéter les erreurs coûteuses (découvert, crédits de consommation, dépenses fragmentées) et qui le rapproche de son objectif d'indépendance financière (1 M€ de patrimoine net à 40 ans).

## 2. Principes
1. **Chaque euro a une mission.** Revenus = charges + enveloppes + objectif d'épargne. Un reste non alloué négatif est une alerte.
2. **Moteur déterministe, IA explicative.** Montants, verdicts et scores sont calculés par des règles testées et journalisées. L'IA (phase 2) reformule et explique ; elle ne décide pas.
3. **Discipline ≠ privation.** Les dépenses essentielles, médicales et urgentes ont toujours une dérogation immédiate (règle R-01). La formation est financée par une enveloppe dédiée.
4. **Données qualifiées.** Chaque donnée porte un statut : *actualisée*, *historique* ou *hypothèse*.
5. **Local-first et sobre en données.** Aucun identifiant bancaire, aucune transaction exécutée.

## 3. Utilisateur
Un particulier qui veut reprendre le contrôle de son budget, de ses dettes et de sa trajectoire patrimoniale.

## 4. Périmètre du MVP (livré)
| Module | Fonction | Statut |
|---|---|---|
| Financial Command Center | Répond aux 5 questions : budget du jour, épargne réelle du mois, avance/retard, risques, meilleure décision. Inclut la projection à 45 jours, le score, le briefing et les alertes. | ✅ |
| Expense Firewall | Saisie d'un achat (montant, catégorie, motif, urgence, paiement, fréquence) → verdict APPROVED / CONDITIONAL / DELAY / BLOCKED, montant maximal, conséquences, alternatives, coût d'opportunité. Dérogation motivée (15 caractères minimum), journalisée, qui pénalise le score. | ✅ |
| Daily Budget | Budget du jour et de la semaine, reste à dépenser avant la paie, enveloppes, réaffectation journalisée. | ✅ |
| Cash Flow Intelligence | Projection à 90 jours, échéancier à 45 jours, édition des revenus et des charges (avec date de fin). | ✅ |
| Debt Management | Plan avalanche, durée et intérêts restants, simulateur de remboursement anticipé, taux d'effort. | ✅ |
| Wealth Tracker | Patrimoine brut, net, liquide et immobilisé ; comptes, actifs, instantanés. | ✅ |
| Financial Digital Twin | 7 scénarios (achat, voyage, augmentation, perte d'emploi, remboursement anticipé, nouvelle charge, formation) à 30 j, 90 j, 1 an, 3 ans et 40 ans, en version pessimiste, centrale et optimiste. | ✅ |
| AI Financial Advisor | 7 agents déterministes plus l'arbitrage CFO, les explications du score et le bilan hebdomadaire avec son plan d'action. | ✅ |
| Freedom Roadmap | Étapes fondamentales, puis paliers de 30 k€ à 1 M€ selon 3 scénarios aux hypothèses affichées. Aucune probabilité n'est inventée. | ✅ |
| Behavioral Analytics | Micro-dépenses, effet « jour de paie », abonnements probables, inflation du train de vie, répartition par jour de la semaine, dérogations. | ✅ |
| Reports & Insights | Synthèse mensuelle par catégorie et taux d'épargne. | ✅ |
| Données | Import CSV (dédoublonné), export JSON et CSV, restauration, suppression totale, journal d'audit. | ✅ |
| Modes | Normal / Strict / Protection du capital, avec délai de réflexion configurable. | ✅ |
| PWA | Manifest et service worker, installable sur iPhone (« Sur l'écran d'accueil »). | ✅ |

## 5. Hors MVP (feuille de route)
- **Phase 2 :** comptes Supabase (authentification et synchronisation multi-appareils, schéma déjà livré dans `supabase/migrations`), couche LLM d'explication via une Edge Function, notifications push (briefing à 7 h, bilan le dimanche).
- **Phase 3 :** Open Banking via un prestataire agréé DSP2 (agrégation en lecture seule ; aucun identifiant stocké par l'application), catégorisation apprise des corrections de l'utilisateur.
- **Phase 4 :** modèle stochastique (Monte-Carlo) pour les probabilités d'atteinte des paliers, une fois qu'il y aura au moins 12 mois d'historique réel.

## 6. Critères d'acceptation
- Tous les calculs monétaires sont faits en centimes entiers, et les règles portent un identifiant stable (R-01 à R-10).
- Une dépense essentielle n'est jamais BLOCKED.
- Une dépense non essentielle payée à crédit ou en paiement fractionné est toujours BLOCKED (R-02).
- Une dépense qui ferait dépasser le découvert autorisé est BLOCKED (R-03).
- Le score est borné entre 0 et 100, et chaque composante est expliquée avec une action.
- Les tests unitaires et d'intégration passent (`npm test`), et le build de production passe (`npm run build`).
