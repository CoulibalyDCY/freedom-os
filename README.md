# Freedom OS

Système personnel de gouvernance financière : **décider où va l'argent avant de le dépenser.**

> Every euro has a mission. Every decision has a consequence. Financial freedom is engineered.

## Firewall V2 (contrôle avant dépense)

Écran d'accueil « Contrôle hebdo » : enveloppe de la semaine (lundi 07:00 → lundi 07:00, Europe/Paris), budget restant, maximum du jour, bouton **« Puis-je me permettre cet achat ? »** (APPROVED / WARNING / BLOCKED / CRITICAL), prédictions et alertes. Saisie rapide, Raccourci Apple Pay, CSV LCL / Revolut / PayPal avec anti-doublon, rapport hebdomadaire, chiffrement local par code. Détails, formules, limites et architecture cible : [docs/03-FIREWALL-V2.md](docs/03-FIREWALL-V2.md).

Les refus sont consultatifs : aucune banque n'est connectée et aucun paiement n'est réellement bloqué.

## Démarrer
```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 34 tests du moteur (unitaires + intégration)
npm run build      # site statique dans dist/ (PWA installable)
```
Au premier lancement : « Commencer avec mes données », ou « Profil de démonstration » (données 100 % fictives).

## Importer ses données
- **CSV bancaire** : Réglages → Importer (colonnes date / libellé / montant ou débit / crédit ; doublons ignorés).
- **Photographie complète** : Réglages → Restaurer (JSON). Les fichiers de données personnelles restent hors du dépôt (dossier `private/`, ignoré par git).

## Structure
```
src/engine/   moteur déterministe (fonctions pures, montants en centimes)
  cashflow.ts   trésorerie, budget du jour, projection
  firewall.ts   Financial Firewall (règles R-01…R-10)
  debt.ts       amortissement, avalanche, remboursement anticipé
  wealth.ts     patrimoine, paliers, jumeau numérique
  score.ts      Financial Freedom Score /100
  alerts.ts     alertes prédictives, analyse comportementale
  agents.ts     7 agents + arbitrage CFO, briefing, bilan hebdo
  csv.ts        import CSV + catégorisation
src/ui/       interface React (11 modules + réglages)
supabase/     schéma PostgreSQL + RLS (phase 2)
docs/         PRD, architecture, sécurité
```

Outil de pilotage personnel ; ne constitue pas un conseil en investissement réglementé.
