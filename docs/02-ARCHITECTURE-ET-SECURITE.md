# Architecture fonctionnelle, technique et sécurité

## 1. Vue d'ensemble
```
┌──────────────── PWA (React + TypeScript + Tailwind) ────────────────┐
│  UI (src/ui)  ──►  Store local-first (localStorage + audit)         │
│        │                                                            │
│        ▼                                                            │
│  Moteur déterministe (src/engine) — fonctions pures, testées        │
│   cashflow · firewall · debt · wealth/twin · score · alerts · csv   │
│        │                                                            │
│        ▼                                                            │
│  Agents (src/engine/agents.ts) : 7 agents + arbitrage CFO           │
└─────────────────────────────────────────────────────────────────────┘
        │ phase 2 (optionnel)
        ▼
 Supabase : Auth · PostgreSQL + RLS · Edge Function « explain » (LLM)
```

**Choix clé :** le moteur est une bibliothèque de **fonctions pures** `(état, date) → résultat`. Le même code peut tourner dans le navigateur, dans une Edge Function ou dans les tests. Il est donc auditable et testable, et son résultat est reproductible pour un même état et une même date.

## 2. Modèle de données
Voir `src/engine/types.ts`, ainsi que `supabase/migrations/001_init.sql` pour la version relationnelle.

| Entité | Champs clés |
|---|---|
| Profile | mode, objectif de patrimoine et âge cible, seuil et durée du délai de réflexion, matelas minimal, objectif d'épargne, mois de fonds de sécurité |
| Account | type (courant, épargne, investissement), solde, date du solde, découvert autorisé, statut |
| Income / Obligation | montant, jour du mois, catégorie, type, date de fin, statut |
| Debt | type, capital restant dû, TAEG, mensualité, statut |
| Envelope | catégorie, plafond mensuel, essentielle ou non |
| Transaction | date, montant signé, libellé, catégorie, compte, source (manuelle, CSV, firewall) |
| Asset / NetWorthSnapshot | valeur, liquide ou non ; historique du patrimoine net |
| DecisionLog | demande, verdict, règles appliquées, dérogation, justification |
| AuditEntry | horodatage, action, détail (chaque mutation passe par `update()`) |

## 3. Calculs principaux
- **Reste à dépenser avant la paie** = solde − obligations avant le prochain revenu − réserve essentielle (au prorata) − matelas minimal.
- **Budget du jour** = min(enveloppes discrétionnaires restantes ÷ jours restants dans le mois ; reste à dépenser ÷ jours avant la paie).
- **Projection de trésorerie** : échéances programmées, plus les dépenses variables lissées (somme des enveloppes ÷ 30). Cette hypothèse est affichée dans l'interface.
- **Coût d'opportunité** : valeur future au taux de 4 % réel par an (hypothèse affichée, non garantie). On utilise une annuité si la dépense est récurrente.
- **Dettes** : amortissement mois par mois, méthode avalanche, remboursement anticipé à mensualité constante. Les indemnités éventuelles ne sont pas incluses et un avertissement le rappelle.
- **Jumeau numérique** : simulation mensuelle avec 3 scénarios (rendement réel de 1 %, 3,5 % ou 6 % ; épargne multipliée par 0,7, 1 ou 1,2 ; revenus en hausse de 0 %, 1,5 % ou 3 % par an).

## 4. Moteur de décision : règles du Firewall
| ID | Règle | Verdict |
|---|---|---|
| R-01 | Dépense essentielle, médicale ou urgente | APPROVED, ou CONDITIONAL si elle crée un découvert. **Jamais BLOCKED.** |
| R-02 | Crédit ou paiement fractionné pour une dépense non essentielle | BLOCKED |
| R-03 | Le point bas avant la paie dépasse le découvert autorisé | BLOCKED |
| R-04 | Le point bas avant la paie passe sous zéro | DELAY (mode normal), BLOCKED (modes strict et protection) |
| R-05 | Mode Protection du capital, dépense non essentielle | BLOCKED |
| R-06 | Dépasse l'enveloppe, ou aucune enveloppe n'existe pour la catégorie | CONDITIONAL (mode normal), DELAY (mode strict) |
| R-07 | Coût annuel ≥ seuil et délai de réflexion non respecté | DELAY (date de reprise calculée) |
| R-08 | Consomme au moins 3 jours de budget, ou budget du jour épuisé | CONDITIONAL |
| R-09 | Envie ou loisir alors qu'une dette coûteuse est en cours | CONDITIONAL, ou DELAY en mode strict |
| R-10 | Dépense récurrente | Évaluée sur son coût annuel (information) |

Le verdict final est **le plus sévère** des verdicts déclenchés. Chaque décision est journalisée avec les identifiants des règles appliquées.

## 5. Agents
| Agent | Entrées | Sorties |
|---|---|---|
| Risk Officer | alertes, solde, fonds de sécurité, sources de revenu | risques de liquidité et de revenu (priorité 0 à 2) |
| Budget Controller | enveloppes, budget du mois | dépassements, budget du jour |
| Debt Manager | dettes | ordre avalanche, gain d'un remboursement anticipé, règle anti-crédit |
| Behavioral Finance | transactions | micro-dépenses, effet paie, abonnements, inflation du train de vie |
| Capital Allocation | capacité d'épargne, dettes, fonds | ordre d'allocation : découvert → 1 mois de sécurité → dettes au-dessus de 8 % → fonds complet → investissement et compétences |
| Wealth Builder | patrimoine net, capacité | prochain palier et délai pour l'atteindre |
| **CFO** | toutes les recommandations | déduplication, tri par priorité (sécurité > dette > budget > allocation > patrimoine), **décision du jour** |

Tous partagent le même `SharedContext`, calculé une seule fois. Leurs recommandations restent donc cohérentes entre elles.

**Phase 2 (LLM) :** une Edge Function reçoit le `SharedContext` et les recommandations, et renvoie uniquement du texte. Les montants passent en lecture seule, et la réponse est rejetée si elle contient des montants absents du contexte.

## 6. Sécurité
- **Aucun identifiant bancaire** n'est demandé ni stocké. L'Open Banking futur passera par un prestataire agréé DSP2, avec des jetons détenus par ce prestataire.
- **Aucune transaction n'est exécutée.** Le « blocage » est applicatif ; un blocage réel de la carte n'est possible que via une intégration bancaire autorisée.
- **MVP local-first :** les données restent dans le navigateur. Les fichiers CSV et JSON sont lus localement. Le service worker ne met pas en cache les données financières.
- **Phase Supabase :**
  - authentification par e-mail et passkey ;
  - RLS `user_id = auth.uid()` sur chaque table ;
  - journal d'audit en ajout seul (sans UPDATE ni DELETE pour le client) ;
  - suppression en cascade pour le droit à l'effacement ;
  - chiffrement au repos (Postgres) et en transit (TLS) ;
  - clés de service uniquement côté serveur.
- **RGPD :** export complet en JSON et CSV, et suppression totale accessibles depuis Réglages.
- **Attaques côté client :** aucun `dangerouslySetInnerHTML` ; une CSP recommandée au déploiement (`default-src 'self'`).
- **Fichiers personnels :** les photographies réelles sont générées **hors du suivi git** (`private/`, ignoré) ; `.gitignore` exclut `*.private.json` et `private/`.

## 7. Déploiement
`npm run build` produit `dist/`, un site statique. Il peut être hébergé sur Vercel, Netlify, Cloudflare Pages ou Supabase Storage. Sur iPhone, ouvrez le site dans Safari, puis Partager → « Sur l'écran d'accueil ».
