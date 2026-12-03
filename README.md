# RoutesNord

RoutesNord est une application de calcul d’itinéraires routiers orientés entre Ngaoundéré, Garoua et Maroua. Le backend Node.js/Express lit le réseau OpenStreetMap (OSM) dans Neo4j, fournit des API REST et utilise Redis comme cache de routes. Le frontend Flutter permet de rechercher un trajet, de le visualiser sur une carte OSM et de consulter les villes et routes.

> **Périmètre des preuves.** Le sujet officiel P21 a été consulté depuis le document fourni hors dépôt; sa matrice F1–F4, Q1–Q5 et E1–E12, avec les preuves et limites, figure dans `docs/rapport/rapport-routesnord.md`. Les chiffres ci-dessous distinguent le réseau OSM, les expériences isolées et les validations unitaires.

## Architecture et état des fonctionnalités

| Composant | État vérifiable |
|---|---|
| Routes et villes | Intégrés au backend; données OSM modélisées par des intersections et segments orientés dans Neo4j. |
| Calculs d’itinéraires | Intégrés : coûts `preferred`, `shortest`, `fastest`, exclusions de segments fermés et chemins alternatifs exacts par Yen/Dijkstra. |
| Cache des itinéraires | Intégré avec Redis direct via `REDIS_URL`, TTL de 24 h et invalidation ciblée après modification routière validée. |
| Mises à jour E5 | Intégrées avec version optimiste et transaction Neo4j; tests unitaires et test d’intégration temporaire local disponibles. |
| Analyses E6 | API et algorithmes présents. La betweenness exacte est disponible comme job asynchrone, mais son exécution complète n’a pas abouti sur le réseau réel. |
| Sentinel E3 et panne E4 | Démonstrations isolées reproductibles avec Redis natif. **L’API RoutesNord n’est pas raccordée à Sentinel.** |
| E7/E8 | Générateur déterministe et harnais de mesure Neo4j présents. Les mesures E8 citées ici sont synthétiques, non des gains garantis sur OSM. |
| Frontend | Application Flutter présente : recherche de trajet, carte, vues de données/état et écran d’administration cache. |

## Prérequis et démarrage

- Node.js compatible avec les dépendances du backend (la documentation historique indique Node 20+), npm.
- Instances Neo4j et Redis de développement déjà accessibles.
- Flutter stable pour le client mobile/desktop.

Dans `backend/`, copier `backend/.env.example` vers `.env` et renseigner les identifiants locaux. Le fichier modèle ne contient que des valeurs fictives. Ne jamais committer `.env`.

```sh
cd backend
cp .env.example .env
# Éditer localement .env sans y placer de secret dans Git.
npm ci
npm start
```

Le backend essaie d’établir les connexions Neo4j et Redis au démarrage. Par défaut, l’API écoute sur `http://localhost:3000`; `GET /api/health` expose leur état. Le dépôt ne fournit pas un provisionnement complet et automatisé de Neo4j/Redis pour une nouvelle machine.

Les scripts `src/database/importOsm.js` et `src/database/seedCities.js` ouvrent une connexion à partir de la configuration locale. **Ne les exécuter que sur une base de développement/test préparée et sauvegardée.** L’import OSM n’est pas un script de bootstrap inoffensif pour une base de production.

### Configuration backend

| Variable | Usage |
|---|---|
| `PORT` | Port HTTP, défaut `3000`. |
| `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD` | Connexion Neo4j; mot de passe obligatoire. |
| `REDIS_URL` | Connexion directe à Redis, défaut local `redis://localhost:6379`. |
| `CACHE_ADMIN_TOKEN` | Bearer token partagé requis pour les API d’administration des segments et du cache. |

L’authentification administrative actuelle est un secret partagé; elle n’apporte pas un système complet d’identité individuelle. Le champ E5 `updatedBy` est fourni par le client et ne doit pas être interprété comme une identité vérifiée sans une couche d’authentification additionnelle.

## Données OSM et import

`backend/README.txt` décrit la provenance BBBike/PBF et les champs. Les fichiers JSON Lines sont suivis par Git :

- `backend/intersections.jsonl` : **78 350 lignes**, environ **7,5 MiB**.
- `backend/road_segments.jsonl` : **102 505 lignes**, environ **48 MiB** (taille exacte observée précédemment : 49 590 234 octets).
- La note OSM indique 44 383 chemins routiers retenus.

Le graphe accessible observé en Neo4j réel contenait 78 284 sommets, 203 813 relations orientées et 102 423 segments physiques. Les nombres source et graphe ne sont pas strictement égaux; aucune réconciliation complète entre ces deux inventaires n’est publiée ici.

L’import crée les relations `ROAD_SEGMENT` dans le sens OSM et ajoute le sens inverse lorsque `oneway` n’est pas explicitement `yes`. Les données OSM inconnues restent inconnues; les conditions ou fermetures ne sont pas inventées. Les relations `HAS_ACCESS_POINT` validées relient les trois villes à des intersections.

Le script `backend/src/database/assignCityAccessPoints.js` a un mode `--dry-run`; ses tests vérifient le triplet distinct, la connectivité orientée et les candidats bornés. Ne réexécutez pas une affectation réelle sans comprendre la transaction et l’état de la base ciblée.

## API REST

Base URL locale : `http://localhost:3000`; tous les endpoints sont sous `/api`.

### Itinéraires

```sh
curl -G 'http://localhost:3000/api/routes' \
  --data-urlencode 'from=Ngaoundéré' \
  --data-urlencode 'to=Garoua' \
  --data-urlencode 'mode=shortest'

curl -G 'http://localhost:3000/api/routes/alternatives' \
  --data-urlencode 'from=Ngaoundéré' \
  --data-urlencode 'to=Garoua' \
  --data-urlencode 'mode=fastest'
```

- `GET /api/routes?from=...&to=...&mode=...` : un itinéraire, modes `preferred` (défaut), `shortest`, `fastest`.
- `GET /api/routes/alternatives?...` : jusqu’à trois routes distinctes; l’implémentation utilise Yen et des recherches de chemin, pas un échantillonnage approximatif.
- `GET /api/routes/accessible?from=...&maxDurationMinutes=180` : villes accessibles en durée estimée, plafonnée à 180 minutes.
- `GET /api/roads/closed` : segments marqués fermés.
- `GET /api/roads/critical?limit=25&offset=0` : analyse structurelle de segments critiques, paginée.
- `GET /api/cities`, `GET /api/roads`, `GET /api/health`, `GET /api`.

La durée est estimée à partir de `maxspeed` reconnu ou de vitesses indicatives par catégorie OSM. Elle ne modélise pas le trafic temps réel, les travaux ni des conditions vérifiées sur le terrain.

### Administration et cache

Les routes `PATCH /api/roads/:segmentId/state`, `PATCH /api/roads/:segmentId/closure` et les routes `/api/cache` requièrent `Authorization: Bearer <CACHE_ADMIN_TOKEN>`.

```sh
curl 'http://localhost:3000/api/roads/277006532%3A0/state'
curl -X PATCH 'http://localhost:3000/api/roads/277006532%3A0/state' \
  -H "Authorization: Bearer $CACHE_ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"expectedVersion":1,"condition":"poor","closed":true,"timestamp":"2026-12-03T08:00:00.000Z","updatedBy":"agent-42"}'
```

`GET /api/roads/:segmentId/state` lit la version et l’état. `PATCH` exige `expectedVersion`, date ISO 8601 avec fuseau, `updatedBy`, et `condition` ou `closed`. Succès : HTTP 200; entrée invalide : 400; état/version conflictuels : 409; segment absent : 404. La comparaison et l’incrément sont effectués dans une transaction qui verrouille puis relit les relations orientées du segment. Les anciennes propriétés OSM sont conservées. Les timestamps plus récents prévalent après validation de la version; en cas d’égalité, l’identifiant d’agent lexicographiquement supérieur sert de départage déterministe. Une version obsolète reste un conflit : le client doit relire puis resoumettre avec la version courante.

Après commit uniquement, le backend supprime les clés Redis de routes qui utilisent le segment. Si l’invalidation échoue après commit, la mise à jour Neo4j est déjà enregistrée et l’API renvoie une erreur signalant ce commit; l’opération d’invalidation doit alors être reprise. Le cache d’itinéraires a un TTL de **86 400 secondes**. Sentinel n’est pas utilisé par ce client.

API cache protégée :

- `GET /api/cache` : compte les routes en cache.
- `DELETE /api/cache/route?from=...&to=...&mode=...` : suppression ciblée.
- `DELETE /api/cache` : vide le cache applicatif; à réserver à une opération administrative volontaire.

### Analyses E6

- `POST /api/analytics/betweenness/jobs` démarre un job Brandes exact (`{"mode":"preferred"}`; modes `shortest`, `fastest` possibles), avec réponse 202.
- `GET /api/analytics/jobs/:jobId`, `GET /api/analytics/jobs/:jobId/results?entity=roads&limit=25&offset=0`, `DELETE /api/analytics/jobs/:jobId`.
- `GET /api/analytics/critical-segments?limit=25&offset=0`.
- `GET /api/analytics/closure-impact/:segmentId`.
- `GET /api/analytics/vulnerable-cities?limit=25&offset=0`.

Ces analyses sont en lecture seule sur le graphe routier chargé. La betweenness est pondérée et dirigée; les scores de villes correspondent à leurs intersections d’accès, pas à une centralité d’aire municipale. Les routes critiques mesurent l’accessibilité perdue après retrait logique d’un segment candidat.

**Limite importante :** sur le graphe réel de 78 284 sommets, le job Brandes a été annulé après 83 sources sur 78 284; aucun résultat complet de betweenness réelle ne doit être cité. L’analyse réelle des coupures a pris environ 6 s dans l’exécution rapportée et a placé `1369212654:0` en tête : segment résidentiel, extrémités `12681472923` et `12681472928`, perte de 4 des 6 trajets dirigés entre villes et Garoua isolée du point de vue de ces trajets. Cette observation n’est pas conservée en rapport JSON dédié.

## Tests backend et expériences

Les scripts effectivement présents dans `backend/package.json` sont :

| Commande | Portée |
|---|---|
| `npm test` | Tests backend Node.js; E3/E4 et l’intégration E5 sont ignorées sans variables d’activation. |
| `npm run test:city-access-points` | Tests de l’affectation des trois villes. |
| `npm run test:e5` | Tests unitaires de concurrence/état et invalidation cache. |
| `npm run test:e5:integration` | Test Neo4j temporaire local, avec UUID et nettoyage; ne pas pointer vers un serveur distant. |
| `npm run test:analytics` | Tests des algorithmes E6 sur graphes contrôlés. |
| `npm run test:e7` | Tests du générateur synthétique. |
| `npm run test:e8` | Tests de sécurité/contrat du harnais; ne crée pas d’index. |
| `npm run test:e3` | Démarre, teste et nettoie la démo Sentinel native isolée. |
| `npm run test:e4` | Deux expériences de panne sur la topologie isolée, produit deux rapports JSON. |

Lors des exécutions antérieures consignées dans l’historique de travail : `npm test` a donné 52 passés, 0 échec, 3 ignorés; la suite E5 d’intégration Neo4j a réussi 1/1; E3 et deux répétitions E4 ont réussi; les tests ciblés E5/E6/E7/E8 ont aussi réussi. **Ces commandes ne sont pas exécutées par la lecture de ce README** : consulter les rapports et la date réelle des exécutions, et relancer si une validation actuelle est requise.

## Générateur déterministe E7

Le générateur écrit uniquement dans un nouveau répertoire local et n’importe rien dans Neo4j.

```sh
cd backend
npm run generate:synthetic -- \
  --seed 42 --vertices 100 --segments 150 --cities 3 \
  --out ./synthetic-data/seed-42-v100-e150
```

La graine, les sommets, les segments et la sortie sont requis; `--cities` vaut 3 par défaut. Minimum de segments : `vertices - 1`; maximum : `min(vertices * (vertices - 1) / 2, 250000)`; maximum de sommets : 100 000. Le jeu comprend `intersections.jsonl`, `road_segments.jsonl`, `cities.jsonl`, `city_access_points.jsonl`, `manifest.json`. Les identifiants sont namespacés `synthetic-*`; deux exécutions à paramètres identiques produisent les mêmes octets. L’import éventuel est une étape distincte et doit viser un Neo4j de test isolé.

## Benchmark E8

`npm run benchmark:e8` mesure deux accès indexés sur une base de test isolée avec jeu E7 : coordonnées `Intersection.osmId IN [...]` et accès ville `City.name IN [...]`. Le harnais exige des variables explicites `NEO4J_E8_URI`, `NEO4J_E8_USER`, `NEO4J_E8_PASSWORD`, `NEO4J_E8_DATABASE`; URI loopback et base `routesnord-e8-*`; la base doit être vide. Il écrit un nouveau rapport, conserve EXPLAIN/PROFILE et les latences, nettoie les fixtures et les index dont il a vérifié l’identité. Ne pas fournir une cible de production.

Le rapport `backend/reports/e8-benchmark-2026-12-03-final.json` décrit 21 répétitions après 3 échauffements sur Neo4j 2026.10.2 et un jeu de 5 000 intersections, 10 000 segments, 500 villes, 19 222 relations orientées :

| Requête synthétique | Moyenne avant → après | Médiane avant → après | Variation moyenne observée |
|---|---:|---:|---:|
| Coordonnées par `osmId` | 31,459 → 23,351 ms | 27,296 → 21,867 ms | −25,77 % de durée |
| Accès de 3 villes par `name` | 9,369 → 7,478 ms | 8,335 → 6,824 ms | −20,18 % de durée |

Les résultats sont identiques avant/après et les plans passent de `NodeByLabelScan` à `NodeIndexSeek`. Ce résultat est **synthétique et propre à la machine**; aucune amélioration de production n’est garantie. La contrainte `Intersection(osmId)` existe déjà dans la base observée; ne pas y ajouter de doublon. Le `toLower(c.name)` utilisé par l’accès itinéraire n’est pas équivalent à un seek via l’index simple testé sur `City.name`.

## Redis Sentinel E3 et panne E4 — expériences isolées

Les scripts natifs sous `backend/e3-sentinel/scripts/` utilisent un Redis primaire `16379`, réplica `16380`, Sentinels `26379`–`26381`, quorum 2, loopback uniquement. Les ports sont contrôlés, le runtime possède un marqueur dédié et les processus sont arrêtés après vérification de leur identité/run_id. `npm run test:e3` teste découverte, réplication, TTL, invalidation, arrêt et promotion. `npm run test:e4` lance deux phases de charge séparées avec panne réelle du primaire de démonstration.

Rapports E3 : `backend/e3-sentinel/reports/e3-sentinel-*.json`. L’exécution finale avant les rapports E4 a observé Redis 7.0.15, détection/promotion en 3 738 ms, TTL 2 s observé en 2 016 ms et invalidation explicite en 1 ms. Les rapports E4 sont :

- `e4-cap-pacelc-20261203T081107532926401-trial-1.json` : promotion 3 441 ms, 34 828 écritures de charge relues sur 34 828.
- `e4-cap-pacelc-20261203T081123780195626-trial-2.json` : promotion 3 375 ms, 31 584 écritures relues sur 31 584.

Pendant les deux transitions, les quatre écritures en vol ont attendu environ 4,2 s et 4,1 s; aucune perte n’a été observée dans ces deux essais. La réplication est néanmoins asynchrone : aucune garantie zéro perte n’en découle. Trois Sentinels sur le même hôte ne représentent pas trois domaines de panne. **E3/E4 sont des laboratoires locaux, pas une intégration Sentinel de l’API.**

## Frontend Flutter

Le frontend est une application Flutter (`frontend/`) pour web/Linux et autres cibles Flutter selon configuration. L’écran principal propose recherche départ/destination, inversion des villes, état API et affichage de route; la carte utilise `flutter_map`, `latlong2` et les tuiles OpenStreetMap. Les onglets fournissent carte, liste des villes/routes et administration du cache. Le client API pointe actuellement sur `http://localhost:3000`; pour un appareil physique, remplacer `localhost` par l’adresse joignable du backend. La configuration réseau mobile (HTTP non chiffré, permission cleartext) doit être validée sur la cible avant déploiement.

```sh
cd frontend
flutter pub get
flutter run
```

La documentation Flutter détaillée est dans `frontend/README.md`. Les tests backend ne valident pas les échanges Flutter sur appareil, la cartographie externe, ni la configuration de publication mobile.

## Sécurité, reproductibilité et limites

- `.env.example` contient des valeurs placeholders; le fichier `.env` privé n’est pas suivi par Git. Ne jamais inclure ses secrets dans une capture, un rapport ou un commit.
- Les routes administratives utilisent un token partagé Bearer. Il faut configurer TLS derrière un déploiement exposé et définir une authentification/identité adaptée aux agents.
- E3/E4 ne modifient pas l’application ni son Redis; les benchmarks E8 n’utilisent pas `NEO4J_URI` de l’application.
- Les scripts d’import et seed sont des opérations distinctes; il manque une procédure transactionnelle de déploiement reproductible sur une machine neuve.
- Brandes complet réel non validé; coupures/vulnérabilité réelles observées mais sans artefact JSON dédié.
- Les durées de routes sont des estimations sans trafic; les tags OSM incomplets ne sont pas des états réels.
- Pas de preuve de HA Neo4j, multi-hôte Sentinel, TLS/ACL pour la démonstration, ou disponibilité applicative pendant partition réseau.
- Le sujet officiel Projet 21, rapport PDF, diaporama final et documentation d’architecture autonome ne sont pas présents dans le dépôt.

## Démonstration lecture seule

Avec API, Neo4j et Redis de développement démarrés, depuis la racine :

```sh
./scripts/demo.sh
# ou : API_URL=http://localhost:3000 ./scripts/demo.sh
```

Ce script appelle les endpoints GET `/api/health`, itinéraire shortest, alternatives fastest, villes accessibles, routes fermées et critiques. Les requêtes d’itinéraire peuvent remplir le cache local normal; ce n’est donc pas une démonstration sans effet sur Redis.

## Documents de soutenance

- Rapport technique source : `docs/rapport/rapport-routesnord.md`.
- Présentation source Marp : `docs/presentation/soutenance-routesnord.md`.
- Les sources sont des Markdown. Aucun PDF ni PPTX n’est généré ni inclus par les commandes ci-dessus; les commandes de conversion et leurs prérequis sont indiqués dans les documents.

© OpenStreetMap contributors, ODbL : <https://www.openstreetmap.org/copyright>.
