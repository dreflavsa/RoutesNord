---
marp: true
title: "RoutesNord — de la donnée OSM à l’itinéraire"
description: "Présentation de soutenance, 15 minutes"
paginate: true
lang: fr
theme: default
---

# RoutesNord
## De la donnée OSM à l’itinéraire

**Calcul routier · cohérence · expériences de disponibilité**

Sujet P21 — IFT533, 2026–2027
Projet logiciel pour Ngaoundéré, Garoua et Maroua<br>
Auteurs : [Noms des membres à compléter] · Présentation de 15 minutes

<!-- _notes: 0:40 — Introduire le problème, annoncer que les expériences isolées seront clairement séparées des fonctions branchées à l’application. -->

---

# 1. Problème et objectif

**Comment calculer et expliquer un trajet interurbain sur un réseau orienté ?**

- Les routes ont un sens, une catégorie, une surface et parfois une fermeture.
- Une mise à jour concurrente ne doit pas écraser un état plus récent.
- L’interface doit rendre le résultat compréhensible et cartographiable.

**Périmètre :** Ngaoundéré · Garoua · Maroua<br>
**Hors périmètre :** trafic temps réel, météo et vérité terrain.

<!-- _notes: 0:50 — Rappeler que les durées sont estimées, pas des ETA trafic. -->

---

# 2. Architecture

```text
 Flutter
 recherche · vues · carte
      │ HTTP / JSON
      ▼
 Node.js / Express ───── Redis direct
      │                  cache 24 h
      ▼
 Neo4j
 intersections + relations routières dirigées
```

Les tuiles de carte viennent d’OpenStreetMap (OpenStreetMap Foundation, n.d.).<br>
Sentinel E3/E4 et Neo4j E8 fonctionnent dans des expériences distinctes.

<!-- _notes: 1:00 — Insister sur la séparation entre le Redis applicatif et la topologie de démonstration Sentinel. -->

---

# 3. Données OSM et graphe

| Échelle observée | Sommets | Segments physiques | Arcs orientés |
|---|---:|---:|---:|
| Fichiers du dépôt | 78 350 | 102 505 | dépend de `oneway` |
| Neo4j local observé | 78 284 | 102 423 | 203 813 |

- `ROAD_SEGMENT` encode les arcs utilisables.
- `HAS_ACCESS_POINT` relie les villes à des intersections distinctes.
- Inventaires fichiers et graphe non entièrement réconciliés.

<!-- _notes: 0:55 — Distinguer segments physiques et relations orientées; mentionner qu’il s’agit de l’instance locale observée. -->

---

# 4. Calcul d’itinéraires

**Dijkstra sur un graphe dirigé + tas minimum (Dijkstra, 1959)**

| Mode | Fonction de coût |
|---|---|
| `shortest` | Distance totale |
| `fastest` | Durée indicative via vitesse connue ou défaut |
| `preferred` | Distance pondérée par route et surface |

Fermetures et accès `no` / `private` exclus.<br>
Distances négatives, infinies ou invalides refusées.

<!-- _notes: 1:10 — Les vitesses par défaut rendent le mode fastest calculable mais ne représentent pas le trafic observé. -->

---

# 5. Alternatives et résilience d’itinéraire

- Jusqu’à **3 alternatives** par stratégie de déviation de chemins (Yen, 1971).
- Recherches de chemin répétées; pas d’énumération exponentielle des combinaisons.
- Fermeture logique d’un segment → recherche d’un trajet admissible restant.
- Les alternatives peuvent partager des segments; elles ne garantissent pas une indépendance physique complète.

**API :** `GET /api/routes` · `GET /api/routes/alternatives`

<!-- _notes: 0:55 — Montrer un exemple shortest puis fastest si le backend et les données de démonstration sont prêts. -->

---

# 6. API, cache et mises à jour

```text
GET route → Redis (TTL 86 400 s) → Neo4j si défaut
PATCH segment → transaction/version → commit → invalidation ciblée
```

- Cache redis direct via `REDIS_URL`.
- Après commit seulement, suppression des trajets dépendant du segment.
- Administration protégée par token partagé.
- Échec d’invalidation après commit ≠ rollback de la mise à jour.

<!-- _notes: 1:00 — Évoquer la reprise d’une invalidation en erreur; ne pas vider Redis pendant la démo. -->

---

# 7. E5 — cohérence concurrente

Deux clients soumettent la même version attendue :

| Étape | Contrôle |
|---|---|
| 1 | Verrou transactionnel sur les relations du segment |
| 2 | Comparaison `expectedVersion` + ordre temporel |
| 3 | Une mise à jour incrémente; l’autre reçoit un conflit |

**Intégration Neo4j locale rapportée :** un gagnant, un conflit, version +1, fixture temporaire nettoyée.

<!-- _notes: 0:55 — Préciser qu’un essai local ne démontre pas une coordination multi-cluster. -->

---

# 8. E6 — analyser sans confondre les métriques

**Betweenness dirigée pondérée (Brandes, 2001)**

- Brandes somme les dépendances sur les plus courts chemins pondérés.
- Sommets et segments ont des scores distincts et une normalisation dirigée.
- Le score d’une ville est celui de son intersection d’accès.
- Un segment critique est vérifié par perte d’accessibilité après retrait logique.

**Limite :** Brandes réel annulé après 83 / 78 284 sources.

<!-- _notes: 1:10 — Ne pas présenter de score complet réel. La fréquence d’usage d’une route n’est pas sa betweenness. -->

---

# 9. Fermeture critique observée

## Segment `1369212654:0`

- Catégorie rapportée : `residential`
- Extrémités : `12681472923` ↔ `12681472928`
- **4 des 6 trajets dirigés** entre villes perdus
- Garoua isolée au regard des terminaux étudiés

Observation en lecture seule sur le graphe réel;<br>
**pas de rapport JSON E6 dédié dans le dépôt.**

<!-- _notes: 0:50 — Présenter le résultat comme observation rapportée, pas comme un tableau de scores de centralité persistant. -->

---

# 10. E7 — données synthétiques reproductibles

Même graine + mêmes paramètres → mêmes fichiers JSONL

**Démo testée :**

| Intersections | Segments | Villes | Relations orientées |
|---:|---:|---:|---:|
| 100 | 150 | 3 | 294 |

IDs `synthetic-*` · manifeste de volumes · nouveau dossier exclusif<br>
Génération locale seulement : aucun import Neo4j automatique.

Jeu E8 : **5 000 sommets / 10 000 segments**.<br>
Les **100 000 demandes** de la fiche P21 ne sont pas générées ni mesurées.

<!-- _notes: 0:50 — Démontrer la commande de génération uniquement si le dossier de sortie choisi n’existe pas. -->

---

# 11. E8 — benchmark d’index synthétique

Neo4j 2026.10.2 · 5 000 sommets · 10 000 segments · 21 répétitions

| Requête | Moyenne avant → après | Médiane avant → après |
|---|---:|---:|
| Intersection par `osmId` | 31,459 → 23,351 ms | 27,296 → 21,867 ms |
| Ville par `name` | 9,369 → 7,478 ms | 8,335 → 6,824 ms |

`NodeByLabelScan` → `NodeIndexSeek` · résultats identiques (Neo4j, n.d.)<br>
**Mesures synthétiques : aucune garantie de gain en production.**

<!-- _notes: 0:55 — Ces latences incluent le round-trip Bolt; préciser l’effet possible du cache et de la machine. -->

---

# 12. E3/E4 — Sentinel et panne isolés

**Démo Redis locale (Redis, n.d.-a, n.d.-b) :** primaire 16379 · réplica 16380 · Sentinel 26379–26381

- E3 : promotion observée en 3 738 ms; TTL 2 016 ms; invalidation explicite 1 ms.
- E4 : deux arrêts réels du primaire temporaire; promotions en 3 441 et 3 375 ms.
- Les écritures examinées ont été relues après bascule dans les deux essais.
- Réplication asynchrone : une écriture non répliquée peut être perdue.

**L’API RoutesNord n’est pas raccordée à Sentinel.**
**E3 non validée au sens strict :** deux nœuds de données natifs, pas Docker Compose à trois nœuds.

<!-- _notes: 1:10 — CAP/PACELC ne s’attribue pas globalement à partir d’un arrêt local; la démo n’a pas provoqué de partition réseau. -->

---

# 13. Application Flutter et démo

**Flutter**

- Recherche de trajet, carte OSM et polyline
- Vues villes/routes; écran admin cache
- Navigation adaptative et thèmes clair/sombre
- URL API actuellement fixée à `http://localhost:3000`

**Démo conseillée (2 min) :** health → Ngaoundéré–Garoua → alternative → carte → route critique.

<!-- _notes: 1:00 — Vérifier avant la soutenance les services, la connectivité et l’adresse API de l’appareil utilisé. -->

---

# 14. Tests et preuves

Tests backend existants :

`npm test` · `test:city-access-points` · `test:e5` · `test:e5:integration`<br>
`test:analytics` · `test:e7` · `test:e8` · `test:e3` · `test:e4`

**Rapports quantitatifs présents localement (pas encore suivis par Git) :**

- `backend/e3-sentinel/reports/e3-sentinel-*.json` et rapports E4
- `backend/reports/e8-benchmark-2026-12-03-final.json`

Les résultats de tests historiques ne sont pas une exécution de cette préparation documentaire.

<!-- _notes: 0:45 — Afficher les rapports horodatés; relancer les suites sur l’état final avant la soutenance. -->

---

# 15. Limites et prochaines étapes

1. Terminer / mesurer Brandes exact sur le graphe réel ou définir une approximation justifiée.
2. Produire un rapport JSON E6 reproductible pour l’analyse de fermeture réelle.
3. E1/E2 : comparer aux bases relationnelles et livrer huit requêtes métier avec schéma.
4. E11/E12 : authentifier Redis et prouver le démarrage Docker en cinq commandes.
5. Valider sécurité, HTTPS, configuration Flutter et appareils cibles.

## Conclusion

RoutesNord calcule et explique des itinéraires dirigés;<br>
les démonstrations sont utiles **à condition de respecter leur périmètre**.

<!-- _notes: 0:45 — Conclure en rappelant trois faits: moteur intégré, expériences isolées, Brandes réel incomplet. Garder du temps pour les questions. -->

---

# Sources et transparence

**Références**

- OpenStreetMap Foundation (n.d.), copyright/ODbL : openstreetmap.org/copyright
- Dijkstra (1959), shortest paths : doi.org/10.1007/BF01386390
- Brandes (2001), betweenness : doi.org/10.1080/0022250X.2001.9990249
- Yen (1971), chemins K : doi.org/10.1287/mnsc.17.11.712
- Redis (n.d.-a, n.d.-b), réplication et Sentinel : redis.io/docs
- Neo4j (n.d.), index Cypher : neo4j.com/docs
- Gilbert & Lynch (2002), CAP · Abadi (2012), PACELC
- Daouda HASSANA DAOUDA (2026), sujet P21 et exigences E1–E12, pp. 2–4 et 27

**Déclaration IA :** GitHub Copilot a aidé à structurer et reformuler ces documents. Les résultats restent référencés aux artefacts du dépôt; la validation finale appartient aux auteurs, qui doivent pouvoir expliquer le code selon le sujet P21.

<!-- _notes: 0:30 — Cette diapositive donne les références condensées; la bibliographie complète et la déclaration sont dans le rapport technique. -->
