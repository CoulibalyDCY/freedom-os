# Freedom OS — Autonomous Financial Firewall V2.0

> Principe directeur : maximiser la capacité à conserver, protéger et accumuler du capital, pas la capacité de consommation.
> Freedom OS se consulte **avant** de dépenser.

Ce document distingue strictement ce qui est **implémenté et testé** de ce qui est **cible** (non opérationnel).

## 1. Ce qui est implémenté

| Domaine | Implémentation | Fichiers | Tests |
|---|---|---|---|
| Cycle hebdomadaire Europe/Paris | Lundi 07:00 → lundi 07:00 ; rapport dimanche 23:55 ; aucune plage hors cycle | `engine/weekly.ts` | `v2.test.ts` |
| Enveloppe dynamique | min(plan mensuel, trésorerie réelle) − dépassement précédent − déficit à long terme ; 0 € en cas de découvert constaté ou anticipé, de salaire non constaté ou en mode Protection ; figée à l'ouverture (peut baisser, jamais monter) | `engine/weekly.ts` | ✓ |
| Firewall V2 | APPROVED / WARNING / BLOCKED / CRITICAL, règles G-01 à G-08, dérogation avec justification et délai de réflexion | `engine/guard.ts`, `ui/pages/Control.tsx` | ✓ |
| Alertes progressives | 50 / 75 / 90 / 100 % / dépassement → protocole de redressement ; projection du rythme | `engine/weekly.ts` | ✓ |
| Transaction Intelligence | Empreinte anti-doublon, saisie rapide, lignes de Raccourci iOS, CSV LCL/Revolut/PayPal ; alertes : doublon, inhabituel, abonnement non déclaré, impulsif, endettement, frais, flux non tracés | `engine/txintel.ts`, `engine/csv.ts` | ✓ |
| Prédictions | Dérive, découvert avant salaire, salaire en retard, trésorerie à la date clé, abonnements, capacité d'épargne, endettement, comportements répétitifs, données périmées — chacune avec hypothèses, fiabilité et action | `engine/report.ts` | ✓ |
| Rapport hebdomadaire | Budget, réel, écart, essentiel / non essentiel, économies, évitables, patrimoine net, score de discipline, erreurs, actions, affectation selon le scénario, enveloppe suivante | `engine/report.ts`, `ui/pages/WeeklyReport.tsx` | ✓ |
| Agents | Cash Flow, Budget Guardian, Transaction Intelligence, Debt Management, Wealth Builder, Financial Auditor + arbitre CFO, sur un `SharedContext` commun | `engine/agents.ts` | ✓ |
| Chiffrement au repos | AES-GCM 256, PBKDF2-SHA256 310 000 itérations, IV unique, verrouillage auto 5 min, délai croissant après 5 échecs | `security/vault.ts`, `ui/store.tsx` | `vault.test.ts` |
| Durcissement web | CSP stricte (`script-src 'self'`, `connect-src 'self'`), `no-referrer` | `index.html` | — |
| Sauvegarde / restauration | Export JSON, restauration avec migration, suppression totale | `ui/pages/Settings.tsx` | — |

### Formule de l'enveloppe (déterministe)

```
plan      = min(Σ enveloppes, revenus − charges du mois − objectif d'épargne) × 12 / 52
trésorerie= (solde courant − échéances avant le prochain revenu − matelas) × min(1, 7 / jours avant revenu)
            (si salaire non constaté : solde − échéances à 30 j − matelas, au prorata de 7/30)
enveloppe = arrondi à l'euro inférieur de [min(plan, trésorerie) − dépassement S-1 − réduction d'horizon]
          = 0 si : mode Protection | solde < 0 | salaire non constaté | point bas à 30 j < 0
```

- Le **découvert autorisé n'est jamais compté** comme disponible.
- La **réduction d'horizon** répartit tout point bas négatif projeté entre J+31 et J+365 sur les semaines qui le précèdent.
- Les économies d'une semaine **ne s'ajoutent pas** à la suivante : elles vont à l'épargne (ordre : découvert → fonds de sécurité → épargne mensuelle → PER sous conditions).
- **Anti-contournement** : les virements vers ses propres comptes sont comptés comme dépenses tant que les comptes secondaires ne sont pas importés (`profile.countTransfersAsSpending`).

### Règles du Firewall V2

| Règle | Effet |
|---|---|
| G-01 | Vital / médical / obligation légale : jamais CRITICAL ni BLOCKED par l'enveloppe ; WARNING et arbitrage manuel si les fonds manquent |
| G-02 | Crédit ou paiement fractionné pour du non essentiel : BLOCKED, sans dérogation |
| G-03 | Découvert constaté ou anticipé, salaire non constaté, mode Protection : CRITICAL, sans dérogation |
| G-04 | Dépassement de l'enveloppe restante : BLOCKED |
| G-05 | Crée un découvert avant le prochain revenu : BLOCKED |
| G-06 | Laisse moins de 25 % de l'enveloppe : WARNING |
| G-07 | Montant ≥ seuil de réflexion : WARNING + délai |
| G-08 | Solde non mis à jour depuis plus de 7 jours : pas d'APPROVED automatique |

Chaque décision est journalisée (`decisions`, `audit`). Le refus est **consultatif** : la banque n'est pas informée et aucun paiement n'est réellement bloqué.

## 2. Ce qui n'est PAS opérationnel (et pourquoi)

| Besoin | Statut | Raison | Voie possible |
|---|---|---|---|
| Synchronisation automatique LCL / Revolut / PayPal / Sumeria | **Non implémentée** | L'accès aux comptes (AIS, DSP2) exige un prestataire agréé (agrégateur) et un serveur qui détient les jetons ; l'app est 100 % locale | Phase 2 ci-dessous |
| Accès direct à Apple Pay | **Impossible** | Apple n'expose pas l'historique Apple Pay aux applications web | Automatisation iOS « Transaction » → ligne à coller (implémenté, à configurer par l'utilisateur, non testé sur appareil) |
| Blocage réel d'un paiement | **Impossible** | Nécessite une intégration bancaire de contrôle de carte autorisée | Certaines banques offrent le blocage de catégories dans leur propre app |
| Notifications push app fermée (50 / 75 / 90 %) | **Non implémentées** | Web Push exige un serveur et un flux de transactions temps réel | Alertes dans l'app + pastille ; calendrier iOS pour les rappels planifiés |
| Rapport généré à 23:55 app fermée | **Calculé à l'ouverture** | Pas de tâche de fond sans serveur | Rappel calendrier dimanche 23:55 et lundi 07:00 |

## 3. Architecture cible (phase 2, non implémentée)

```
iPhone (PWA)  ──HTTPS──>  Supabase (Auth MFA + Postgres RLS + Edge Functions)
                               │
                               ├── consent-start : redirection vers l'agrégateur agréé DSP2 (lecture seule, AIS)
                               ├── consent-callback : stockage chiffré du jeton (Vault/pgsodium), jamais côté client
                               ├── sync (planifiée) : récupération des transactions → upsert idempotent sur (user_id, ext_id)
                               └── notify : Web Push (VAPID) aux seuils 50/75/90/100 % et le dimanche 23:55
```

Contraintes : périmètre de lecture seule, consentement révocable et daté (renouvellement périodique imposé par la DSP2), minimisation des données (montant, commerçant, date/heure, catégorie, compte, statut, identifiant technique), journal d'audit append-only, aucune initiation de paiement. Le schéma correspondant est préparé dans `supabase/migrations/002_firewall_v2.sql`.

**Prérequis non remplis aujourd'hui** : choix et contrat avec un agrégateur agréé, compte Supabase, analyse d'impact RGPD. Rien de cela n'est simulé dans l'application.

## 4. Matrice de tests

`npm test` — scénarios couverts : découvert constaté et anticipé, découvert autorisé non compté, salaire retardé (et non-conclusion sur saisie manuelle seule), dépense imprévue vitale, crédit supplémentaire, transaction dupliquée (import et PayPal/banque), données interrompues (solde périmé), dépassement budgétaire et report, seuils d'alerte, frontières horaires du cycle (heure d'été / d'hiver), CSV Revolut et PayPal, chiffrement (aller-retour, mauvais code, altération, absence de clair, IV unique, délai après échecs).
