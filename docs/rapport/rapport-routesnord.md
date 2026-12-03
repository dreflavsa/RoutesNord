---
title: "RoutesNord — rapport technique"
subtitle: "Calcul d’itinéraires, réseau routier et expériences de fiabilité"
author: "[Noms et identifiants GitHub des membres à compléter]"
date: "État documentaire : 3 décembre 2026"
lang: fr-FR
toc: true
toc-depth: 3
---

# Page de garde

## RoutesNord — calcul d’itinéraires et état des routes

**Cours :** IFT533 — Bases de données non structurées (NoSQL)<br>
**Sujet :** P21 — RoutesNord<br>
**Établissement :** Institut Universitaire de Technologie, Université de Ngaoundéré<br>
**Année académique :** 2026–2027<br>
**Auteurs :** `[Noms et identifiants GitHub des membres à compléter]`<br>
**Dépôt :** `dreflavsa/RoutesNord`
**Version de cette source :** 3 décembre 2026

\newpage

# Rapport technique RoutesNord

> **Statut du document.** Ce fichier est une source Markdown destinée à une conversion ultérieure en PDF. Aucun PDF n’est livré ici. Le sujet officiel fourni, `sujet-routesnord-officiel.pdf`, a été retrouvé hors du dépôt et lu. Les critères ci-dessous sont synthétisés depuis la fiche P21 (p. 27) et les exigences communes (pp. 2–4); la référence complète est en bibliographie. Les mesures restent celles des artefacts conservés et n’ont pas été recalculées pendant cette révision documentaire.

## Résumé exécutif

RoutesNord est un prototype de navigation routière qui exploite un graphe OSM dirigé dans Neo4j. Une API Node.js/Express fournit le calcul d’itinéraires et l’administration des segments. Redis accélère les requêtes répétées; un frontend Flutter présente les trajets et la carte. Trois villes sont raccordées au graphe par des relations `HAS_ACCESS_POINT` : Ngaoundéré, Garoua et Maroua.

Les développements les mieux démontrés concernent le calcul de chemins sur des graphes de test, le contrôle transactionnel des mises à jour concurrentes, la génération déterministe de réseaux synthétiques et des expériences isolées Redis Sentinel. Une comparaison E8 a mesuré deux requêtes sur une base synthétique Neo4j. L’analyse E6 a été testée sur des graphes contrôlés et a produit une observation réelle de coupure, mais le calcul exact de betweenness n’a pas terminé sur le réseau réel : après 83 sources sur 78 284, le job a été interrompu. Il serait incorrect de présenter une centralité réelle complète, une intégration Sentinel de l’application ou des gains de benchmark garantis en production.

Le rapport met ainsi l’accent sur les mécanismes implémentés, les mesures effectivement enregistrées et les limites empêchant certaines conclusions. Les rapports JSON E3/E4/E8 sont les sources quantitatives principales. Les résultats d’analyse réelle E6 ne disposent pas d’un rapport JSON dédié; ils sont cités comme observations de l’exécution, avec cette réserve explicite.

## Déclaration d’usage de l’intelligence artificielle

GitHub Copilot a aidé à structurer et reformuler le rapport et la présentation, à repérer les sources internes du dépôt et à préparer la matrice de conformité. Les résultats, mesures et critères officiels sont reliés aux sources indiquées et n’ont pas été inventés par l’outil. Les auteurs restent responsables de la vérification des affirmations et doivent pouvoir expliquer chaque partie du code, selon la consigne du sujet P21 (Daouda HASSANA DAOUDA, 2026, p. 4).

\newpage

## Référentiel et terminologie

**Tableau 1 — Terminologie utilisée dans le rapport.**

| Terme | Sens retenu dans ce rapport |
|---|---|
| Intersection / sommet | Nœud du graphe routier, identifié par son identifiant OSM. |
| Segment physique | Tronçon routier logique issu d’un élément OSM. |
| Relation orientée | Arête `ROAD_SEGMENT` disponible dans un sens donné. Un segment à double sens est représenté par deux relations. |
| Accessibilité | Existence d’un chemin orienté admissible, sans garantie de temps réel ni de conditions routières constatées. |
| Réseau réel | Graphe OSM importé dans l’instance Neo4j locale examinée, pas un service public de production. |
| Expérience isolée | Redis/Neo4j temporaire créé spécifiquement pour une démonstration et sans liaison au service applicatif réel. |
| Implémenté | Code présent. Ce terme ne signifie pas automatiquement « testé sur la base réelle » ou « prêt pour production ». |

\newpage

# 1. Présentation du projet et problématique

Les déplacements interurbains dans le Nord du Cameroun dépendent d’un réseau dont la direction, la catégorie, la surface et l’état peuvent affecter l’itinéraire. L’objectif de RoutesNord est de transformer un extrait routier OSM en graphe consultable, puis d’exposer des trajets entre trois pôles : Ngaoundéré, Garoua et Maroua. Le problème est double : trouver un chemin compatible avec les propriétés du réseau et rendre les données utilisables par une interface et des services de maintenance. Ce cadrage correspond à P21, dont le sujet officiel est cité dans la bibliographie (Daouda HASSANA DAOUDA, 2026, p. 27).

Une simple ligne entre deux coordonnées n’est pas suffisante. Les intersections doivent être reliées dans les bons sens; les coûts doivent être positifs; les routes fermées ou interdites ne doivent pas entrer dans le chemin; l’interface doit recevoir un itinéraire composé de segments et de points traçables. L’application doit aussi tolérer des mises à jour de statut concurrentes sans écraser silencieusement l’état plus récent.

Le périmètre est celui d’un prototype académique : il utilise les données OSM présentes dans le dépôt et une configuration locale de Neo4j/Redis. Il ne fait pas de géocodage général, de trafic temps réel, de prédiction météo ni de vérification terrain des fermetures. Les temps de trajet sont estimés, et les API supposent un backend local configuré.

# 2. Objectifs et périmètre

Le travail consolidé couvre principalement les fonctions de routage, la cohérence des changements routiers et les livrables d’expérimentation :

**Tableau 2 — État technique global par domaine.**
*Source : synthèse des fichiers et rapports cités dans les chapitres suivants.*

| Domaine | Comportement recherché | État observé |
|---|---|---|
| Routage | Chemin préféré, plus court, plus rapide, alternatives | Code backend, tests sur graphes contrôlés et API présentes. |
| État routier | Fermeture, état de surface/condition, version | Transaction E5 et conflit optimiste intégrés. |
| Cache | Réutilisation des routes et invalidation après changement | Redis direct, TTL et invalidation ciblée présents. |
| Analytique | Centralité, segments critiques, impact de fermeture | Code et tests contrôlés; Brandes réel complet non terminé. |
| Génération | Jeux synthétiques reproductibles | Générateur E7 hors ligne, sans import automatique. |
| Mesure d’index | Comparaison contrôlée avant/après | Harnais E8 et rapports synthétiques disponibles. |
| Tolérance aux pannes | Observer réplication et bascule Sentinel | Démonstration isolée E3/E4; pas intégrée au client applicatif. |
| Interface | Recherche, visualisation, données, administration | Application Flutter présente; validation mobile complète non documentée. |

La fiche officielle est **P21 – RoutesNord : itinéraires et état des routes**; elle retient Neo4j + Redis et le plus court chemin pondéré avec invalidation du cache. Les critères F1–F4, Q1–Q5 et E1–E12 sont évalués ci-dessous sans étendre leur portée au-delà du sujet (Daouda Hassana Daouda, 2026, pp. 2–3, 27).

### Matrice de conformité au sujet officiel P21

*Validée* signifie qu’une preuve de code et un test/une expérience correspondant au critère sont identifiés. *Partiellement validée* signifie qu’une partie est démontrée mais qu’une portée ou une preuve manque. *Non validée* indique que le critère n’est pas satisfait ou qu’il manque une preuve suffisante. *Non applicable* n’est utilisé que si le sujet exclut explicitement le critère; aucun des critères ci-dessous n’est classé ainsi.

Les tests et mesures désignés comme historiques proviennent des travaux antérieurs et des rapports cités; ils n’ont pas été relancés pendant cette révision documentaire.

**Tableau 3 — Matrice des fonctionnalités, requêtes et exigences communes P21.**

*Source : critères F1–F4 et Q1–Q5 de la fiche P21 (Daouda HASSANA DAOUDA, 2026, p. 27); exigences communes E1–E12 (p. 2), structure du dépôt (p. 3) et consignes de rapport/présentation (p. 4). L’état est déterminé à partir du dépôt et des résultats historiques explicitement signalés.*

| Réf. | Exigence officielle (résumé) | État | Preuve vérifiable ou manque précis |
|---|---|---|---|
| F1 | Réseau de villes, carrefours et tronçons (distance, revêtement, état) dans Neo4j, depuis OSM simplifié ou généré. | Partiellement validée | `backend/src/database/importOsm.js`, `backend/README.txt`, fichiers OSM et comptes Neo4j locaux rapportés (78 284 sommets, 102 423 segments). Il manque un rapport versionné d’import et une réconciliation des écarts. La fiche P21 autorise OSM, tandis que l’exigence commune demande des données fictives générées : cette tension doit être clarifiée avec l’enseignant. |
| F2 | Plus court en distance et plus rapide en temps par Dijkstra. | Validée | `backend/src/services/routeEngine.js`, `backend/test/routeEngine.test.js` : test contrôlé où distance et durée minimales choisissent des routes différentes. |
| F3 | Itinéraire alternatif après coupure; k plus courts chemins. | Validée | `routeEngine.js` et `routeEngine.test.js` vérifient l’exclusion d’un segment fermé et trois chemins distincts ordonnés. La preuve porte sur des graphes contrôlés, pas une fermeture terrain. |
| F4 | Cache Redis invalidé quand l’état d’un tronçon change. | Partiellement validée | `routeController.js`, `cacheService.js`, `roadService.js` relient cache et invalidation après commit; les suites E5 couvrent ce chemin. Aucun rapport d’intégration applicative versionné ne prouve l’invalidation sur le Redis applicatif réel. |
| Q1 | Itinéraire entre deux villes. | Validée | `GET /api/routes`, documenté dans `README.md`; `routeController.js`; validation antérieure rapportée des six directions entre les accès des villes. Résultat réel non archivé en JSON. |
| Q2 | Tronçons coupés. | Partiellement validée | `GET /api/roads/closed` et exclusion des relations `closed` dans le moteur. Il manque un test HTTP versionné qui vérifie la réponse de cet endpoint. |
| Q3 | Villes accessibles en moins de trois heures. | Partiellement validée | `GET /api/routes/accessible` borne `maxDurationMinutes` à 180 (`routeController.js`); le temps est estimé. Aucun résultat complet sur les villes du graphe réel n’est archivé. |
| Q4 | Trois meilleurs itinéraires. | Validée | `/api/routes/alternatives`, limite trois; `routeEngine.test.js` vérifie trois chemins de coûts minimaux distincts. |
| Q5 | Tronçons critiques. | Partiellement validée | `analysisService.js`, `analysisService.test.js`, endpoints `/api/roads/critical` et `/api/analytics/critical-segments`. Observation réelle `1369212654:0` (4/6 trajets dirigés perdus) rapportée, sans rapport E6 autonome versionné. |
| E1 | Justifier les bases et les comparer à une base relationnelle. | Non validée | Le rapport décrit les rôles Neo4j/Redis, mais n’offre pas de comparaison structurée des capacités, coûts et compromis avec le relationnel. |
| E2 | Au moins huit requêtes métier, modèle dérivé, schéma dans `docs/modele/`. | Partiellement validée | Plusieurs opérations existent dans l’API, mais aucune liste numérotée de huit requêtes métier ni aucun fichier dans `docs/modele/` n’est présent. |
| E3 | Base distribuée à trois nœuds avec Docker Compose; pour P21, Redis Sentinel ou Cluster. | Non validée | `backend/e3-sentinel/` démontre Redis natif avec un primaire, un réplica et trois processus Sentinel, sans Docker Compose. Les trois Sentinels ne sont pas trois nœuds de données; la condition officielle n’est pas démontrée. Les rapports locaux ne satisfont pas cette exigence. |
| E4 | Arrêt d’un nœud sous charge, mesure de cohérence, interprétation CAP/PACELC. | Validée | Deux arrêts réels du primaire isolé et mesures dans les deux rapports `e4-cap-pacelc-...trial-*.json`; promotions en 3 441 et 3 375 ms. Limite : même hôte, pas de partition réseau; rapports présents localement mais non suivis par Git. |
| E5 | Montrer puis corriger une course de mise à jour concurrente, avec test. | Validée | `segmentUpdate.js`, `roadService.js`, tests unitaires et `roadService.neo4j.test.js`. Résultat d’intégration locale antérieurement rapporté : un gagnant, un conflit, version incrémentée une fois et fixture nettoyée. Les nouveaux fichiers de test sont non suivis par Git. |
| E6 | Au moins quatre traitements analytiques. | Partiellement validée | Code/API couvrant betweenness, segments critiques, impact de fermeture et vulnérabilité; `analysisService.test.js` teste les graphes contrôlés. Brandes exact sur le graphe réel a été annulé après 83/78 284 sources; aucun score complet réel ne peut être publié. |
| E7 | Générateur à graine fixe atteignant le volume P21, données fictives. | Partiellement validée | `generateSyntheticRoadNetwork.js` et tests E7 vérifient déterminisme, cohérence et non-écrasement. Le jeu E8 mesure 5 000 intersections/10 000 segments, au-dessus des 2 000/5 000 du sujet. Aucun générateur de 100 000 demandes d’itinéraire n’est fourni; l’application utilise aussi OSM réel, à clarifier avec l’exigence commune de données fictives. |
| E8 | Deux requêtes minimum avant/après index avec plans. | Validée | `backend/reports/e8-benchmark-2026-12-03-final.json` conserve deux requêtes, EXPLAIN/PROFILE, 21 répétitions et résultats identiques sur Neo4j synthétique isolé. Les gains ne sont pas garantis en production; rapport et harnais sont non suivis par Git. |
| E9 | Fonctions exposées par API REST documentée ou CLI. | Validée | Routes dans `backend/src/routes/`; exemples de parcours, routes, cache et analyses dans `README.md`. |
| E10 | Tests automatisés et `scripts/demo.sh` rejouant la démo. | Partiellement validée | Tests dans `backend/test/`; `scripts/demo.sh` appelle health, route shortest, alternatives, accessibilité, tronçons fermés et critiques. Historique antérieur : `npm test` 52 réussis, 0 échec, 3 ignorés; non relancé ici. Tests, script et plusieurs fichiers concernés sont non suivis par Git, donc pas encore livrés dans le dépôt public. |
| E11 | Authentification des bases; secrets dans `.env` ignoré et `.env.example` versionné. | Partiellement validée | `backend/src/config/neo4j.js` impose un mot de passe; `.env.example` existe mais est actuellement non suivi par Git; `.gitignore` exclut `.env`. `redis.js` utilise par défaut `redis://localhost:6379` sans exiger d’identifiants : authentification Redis et versionnement du modèle ne sont pas satisfaits. |
| E12 | Du clonage à la démo en cinq commandes au plus sur machine neuve avec Git et Docker. | Non validée | Aucun `docker-compose.yml`; README exige Node/npm, Neo4j et Redis déjà installés et une configuration manuelle. Aucune reproduction machine neuve en cinq commandes n’est enregistrée. |
| Volume P21 | 2 000 nœuds, 5 000 tronçons, 100 000 demandes d’itinéraire. | Partiellement validée | Jeu synthétique E8 dépasse le volume graphe (5 000/10 000); aucun test de charge à 100 000 demandes n’est référencé. Les comptes OSM réels ne remplacent pas la preuve du générateur de demandes fictives. |
| Commun — bases | Application réaliste appuyée sur au moins deux familles NoSQL. | Validée | Neo4j pour le graphe et Redis pour le cache sont déclarés dans `backend/package.json`, configurés dans `backend/src/config/` et utilisés par les services. |
| Commun — données | Données fictives générées par script; dépôts publics. | Partiellement validée | E7 génère des données synthétiques reproductibles, mais le jeu applicatif principal est un extrait OSM réel. P21 F1 autorise explicitement une source OSM simplifiée ou un réseau généré; la compatibilité avec la règle générale « données toujours fictives » reste à faire confirmer par l’enseignant. |
| Dépôt — limite de taille | Aucun fichier de plus de 10 MB. | Non validée | `backend/road_segments.jsonl` est suivi par Git et fait 49 590 234 octets; il dépasse la limite indiquée dans les règles du dépôt (Daouda HASSANA DAOUDA, 2026, p. 3). Il n’a pas été supprimé ni modifié. |
| Livrable — rapport | PDF de 20 à 35 pages hors annexes, références APA et structure prescrite. | Partiellement validée | La source compte environ 7 900 mots, contient les chapitres, la matrice, les citations auteur-date APA, la bibliographie et la déclaration IA. Le PDF n’est pas encore produit; pagination, nombre de pages, mise en page finale et noms des auteurs restent à valider/compléter. |
| Livrable — présentation | PowerPoint de 12 à 18 diapositives et export PDF. | Partiellement validée | Source Marp de 16 diapositives préparée; les fichiers `.pptx` et `.pdf` ne sont pas encore générés, conformément à la consigne de cette mission. |
| Dépôt — structure | `docker-compose.yml`, `docs/modele/`, `docs/rapport/rapport.pdf`, présentations PPTX et PDF dans les chemins imposés. | Non validée | `docker-compose.yml` et `docs/modele/` sont absents; seuls les fichiers source Markdown du rapport et des diapositives sont présents. Les exports PDF/PPTX restent à produire. |
| Dépôt — traçabilité Git | Sources et preuves accessibles dans le dépôt public selon la structure de remise. | Partiellement validée | Le worktree contient des changements non committés et des fichiers non suivis, dont du code, des tests, scripts, rapports, `.env.example` et les sources documentaires. Aucun commit/push n’a été effectué, conformément à la consigne; les preuves locales ne sont donc pas toutes présentes dans la version publiée. |

La matrice montre que les fonctions de parcours, alternatives, concurrence et benchmark ont des preuves identifiables, tandis que certaines exigences de modèle, d’authentification et de déploiement restent incomplètes. E3 et E12 ne sont pas satisfaites au sens littéral du sujet. La vérification Git montre aussi que des preuves présentes dans le worktree ne sont pas encore publiées. Cette évaluation documentaire ne remplace pas l’approbation de l’enseignant.

# 3. Architecture générale

L’application suit un découpage client–API–stockage. Le frontend Flutter envoie des requêtes HTTP au backend Express. Les services de routage et d’analyse chargent les nœuds, accès de villes et relations orientées depuis Neo4j. Redis fournit un cache applicatif des trajets. Les expériences E3/E4 démarrent un autre ensemble Redis local, dans des répertoires et ports dédiés.

**Figure 1 — Architecture applicative et périmètre des expériences isolées.**

```text
┌─────────────────────┐        HTTP/JSON        ┌────────────────────────┐
│ Flutter              │ ──────────────────────> │ Node.js / Express      │
│ recherche + carte    │                         │ routes / contrôle / API │
└──────────┬───────────┘                         └──────┬───────────┬─────┘
           │ tuiles OSM                                 │           │
           ▼                                            ▼           ▼
     Serveur de tuiles                           Neo4j local   Redis direct
                                               graphe OSM      cache route

          E3/E4 : Redis primaire + réplica + 3 Sentinel isolés
          E8    : Neo4j de test dédié + jeu E7, sans usage de Neo4j applicatif
```

*Source : schéma de synthèse de l’auteur, à partir de `backend/src/server.js`, des configurations backend et des rapports E3/E4/E8.*

Le serveur démarre depuis `backend/src/server.js`, charge l’environnement local et monte les routes REST. Le graphe est lu et transformé en structures en mémoire pour les recherches et analyses. L’application utilise une URL Redis directe issue de `REDIS_URL`; aucun mécanisme de découverte Sentinel n’est configuré dans son client.

Cette architecture simplifie le prototype mais n’est pas une architecture haute disponibilité complète. Le dépôt ne démontre ni plusieurs instances backend derrière un répartiteur, ni un cluster Neo4j, ni un déploiement multi-zone. L’expérience Sentinel n’établit pas à elle seule une disponibilité de bout en bout de l’API.

# 4. Technologies utilisées et justification

**Tableau 4 — Technologies principales, usages et limites observées.**
*Source : manifestes `backend/package.json` et `frontend/pubspec.yaml`, complétés par l’inspection des services.*

| Technologie | Rôle | Motif dans le prototype | Limites |
|---|---|---|---|
| Node.js / JavaScript | Backend, scripts et tests | Même environnement pour API, algorithmes et outils E3–E8. | Les calculs CPU longs restent coûteux même s’ils cèdent périodiquement la boucle d’événements. |
| Express | API REST | Routes HTTP simples pour itinéraires, routes, cache et analyses. | Authentification actuelle limitée à un token administratif partagé. |
| Neo4j | Graphe routier | Modèle naturel pour intersections et relations dirigées. | Charge/volume et plans dépendent du schéma, des index et de la configuration réelle. |
| Redis | Cache de routes | Réponses répétées avec TTL et suppression ciblée. | Connexion applicative directe; pas de Sentinel dans l’API. |
| Flutter / Dart | Interface multiplateforme | Interface responsive avec carte et navigation. | URL API fixe et réseau mobile à configurer; essais de publication non établis. |
| OpenStreetMap | Données routières et fond de carte | Réseau routier et tuiles avec attribution. | Licences/politiques d’utilisation à respecter; données non garanties à jour localement. |

Les dépendances peuvent évoluer. Les versions déclarées sont dans `backend/package.json` et `frontend/pubspec.yaml`; elles ne sont pas toutes figées par ce rapport. Il faut relire les fichiers de verrouillage et tester les versions installées avant toute reproduction.

# 5. Modélisation des données et réseau routier

Le graphe s’appuie sur des intersections OSM et des relations `ROAD_SEGMENT`. Une relation porte un identifiant logique de segment, une distance en kilomètres, des attributs routiers disponibles (`highway`, `surface`, `maxspeed`, `access`, `closed`, entre autres) et les propriétés de mise à jour E5 (`version`, `updatedAt`, `updatedBy`, `condition`). Les villes sont représentées séparément et reliées à une intersection par `HAS_ACCESS_POINT`.

La direction est centrale. L’import conserve le sens OSM pour un segment `oneway=yes`; sinon il crée les directions utilisables dans les deux sens. Les recherches ne peuvent emprunter que les relations présentes à partir du sommet courant. L’intégrité du graphe dépend donc de l’import et des identifiants de segment; une paire d’intersections ne suffit pas pour déterminer un sens de déplacement.

Inventaires connus :

**Tableau 5 — Volumes des fichiers OSM, du graphe observé et du jeu synthétique.**
*Sources : `backend/README.txt`, fichiers OSM livrés et `backend/reports/e8-benchmark-2026-12-03-final.json`. Le volume Neo4j réel est un résultat d’exécution antérieure rapporté, sans export de comptage autonome.*

| Source de comptage | Intersections | Segments | Relations orientées |
|---|---:|---:|---:|
| Fichiers présents dans le dépôt | 78 350 lignes dans `intersections.jsonl` | 102 505 lignes dans `road_segments.jsonl` | Variable après application de `oneway`; manifeste non fourni avec ces fichiers OSM. |
| Graphe Neo4j réel observé | 78 284 | 102 423 segments physiques identifiés | 203 813 relations `ROAD_SEGMENT`. |
| Jeu synthétique E8 | 5 000 | 10 000 | 19 222 relations orientées. |

Les écarts entre les fichiers et l’instance graphe ne sont pas expliqués dans un rapport de réconciliation complet. Une reproduction académique devrait figer la source, la date d’extraction, les règles de filtrage et les comptes après import, plutôt que d’assimiler les décomptes.

Le modèle de ville ne décrit pas le polygone administratif. Les analyses de betweenness au niveau des villes utilisent l’intersection d’accès choisie; le résultat ne peut être interprété comme une centralité de toute l’aire urbaine.

# 6. Importation et traitement des données OSM

Les données livrées sont des fichiers JSON Lines, accompagnés d’une note de provenance `backend/README.txt`. La source attributive du jeu est OpenStreetMap sous ODbL (OpenStreetMap Foundation, n.d.). Les scripts d’import et de seed de ville se trouvent dans `backend/src/database/`. Ils utilisent la configuration locale pour se connecter à Neo4j et ne doivent pas être lancés sur une base contenant des données à préserver sans préparation, sauvegarde et vérification de cible.

Le traitement attendu associe les identifiants de sommets, interprète les attributs des routes puis crée les relations dirigées. La distance est une donnée routière fondamentale : le moteur la refuse si elle n’est pas numérique, finie et non négative. Le générateur E7 impose en outre des distances strictement positives pour éviter des poids nuls dans les analyses pondérées.

L’affectation des villes est réalisée par `backend/src/database/assignCityAccessPoints.js`. Le mode à blanc limite les modifications à l’affichage/validation; l’application réelle des relations `HAS_ACCESS_POINT` doit être transactionnelle. Le script utilise un verrou de maintenance associé à la contrainte unique `maintenance_lock_name_unique`, contrainte qui existe déjà et ne doit pas être recréée inutilement.

Trois accès validés lient Ngaoundéré, Garoua et Maroua à des intersections distinctes. Les analyses dirigées entre ces terminaux ont réussi lors de la validation antérieure. Le présent rapport ne réexécute pas la base et ne modifie aucun accès.

# 7. Algorithmes de calcul d’itinéraires

## 7.1 Graphe admissible

`backend/src/services/routeEngine.js` construit une adjacency list orientée. Une relation est ignorée si `closed === true` ou si `access` vaut `no` ou `private` (comparaison insensible à la casse). Les règles de routage sont celles codées par ce moteur; un nouvel attribut OSM n’est pas automatiquement interprété comme une interdiction. Chaque distance passe par une validation qui refuse une valeur absente/non numérique, infinie ou négative.

Dijkstra utilise un tas binaire minimum, des coûts cumulés et une reconstruction du chemin par prédécesseur (Dijkstra, 1959). Les égalités n’écrasent pas un chemin existant, ce qui rend le choix stable quand les relations sont triées par identifiant de segment. Le graphe et le tri définissent les résultats déterministes pour des données identiques.

## 7.2 Trois fonctions de coût

**Tableau 6 — Fonctions de coût des modes d’itinéraire.**
*Source : constantes et fonctions de coût de `backend/src/services/routeEngine.js`.*

| Mode | Coût minimisé par Dijkstra | Interprétation |
|---|---|---|
| `shortest` | Somme des `distanceKm` | Distance totale géométrique/routière renseignée. |
| `fastest` | Somme `distanceKm / vitesse` | Durée indicative; `maxspeed` numérique reconnu, sinon vitesse par catégorie. `mph` est converti en km/h. |
| `preferred` | Somme distance × coefficient `highway` × coefficient `surface` | Préférence heuristique pour des routes et surfaces mieux pondérées; défaut API. |

Les coefficients sont définis dans `routeEngine.js`. Ils constituent un modèle heuristique, pas une calibration empirique du temps local. Les limitations de vitesse absentes ou non parsables utilisent une vitesse par défaut de catégorie, puis 30 km/h en dernier recours. Les incidents, congestion, météo, restrictions temporaires ou précision de la distance ne sont pas modélisés.

## 7.3 Alternatives et itinéraires accessibles

Le service d’itinéraire calcule jusqu’à trois routes alternatives en s’appuyant sur une recherche de type Yen (Yen, 1971) : chaque déviation bannit des arcs ou nœuds d’un chemin précédent, puis réutilise Dijkstra. Ce choix évite une énumération exponentielle de toutes les combinaisons de candidats. Les résultats sont des itinéraires distincts selon la représentation des arcs; ils ne constituent pas une garantie d’itinéraires opérationnellement indépendants si deux chemins partagent un même segment physique.

L’API peut aussi calculer les villes accessibles avant une limite de durée (180 minutes par défaut dans la demande métier). La durée est une estimation issue du même modèle de vitesse, non un ETA trafic.

## 7.4 Fermetures

Une relation fermée est retirée du graphe admissible. L’API expose les segments fermés et le routeur peut chercher un nouvel itinéraire sans eux. Le comportement dépend de la cohérence des relations orientées d’un segment physique; les mises à jour E5 appliquent une version et des propriétés communes aux relations correspondantes.

# 8. API REST et cache Redis

L’API est exposée sous `/api`, par défaut sur `http://localhost:3000`. Les endpoints essentiels documentés dans le README sont :

**Tableau 7 — Endpoints principaux du backend.**
*Source : routes et contrôleurs de `backend/src/routes/` et `backend/src/controllers/`; exemples dans `README.md`.*

| Endpoint | Usage |
|---|---|
| `GET /api/health` | État des connexions dépendantes. |
| `GET /api/routes?from=...&to=...&mode=...` | Calcul d’un trajet. |
| `GET /api/routes/alternatives?...` | Alternatives distinctes. |
| `GET /api/routes/accessible?...` | Destinations accessibles dans une durée limite. |
| `GET /api/cities`, `GET /api/roads`, `GET /api/roads/closed` | Lecture des villes, routes et fermetures. |
| `GET /api/roads/:segmentId/state` | État et version d’un segment. |
| `PATCH /api/roads/:segmentId/state` | Mise à jour conditionnelle de l’état. |
| `/api/analytics/...` | Jobs et résultats analytiques E6. |
| `/api/cache` | Statistiques ou actions d’administration de cache. |

Le cache Redis applicatif stocke les résultats d’itinéraire pour 86 400 secondes. Lorsqu’une mise à jour de segment réussit, le backend invalide après commit les routes connues comme utilisant ce segment. Cette approche limite les recalculs, mais elle dépend d’une métadonnée de dépendance suffisamment exacte. Une invalidation échouée après le commit ne doit pas être confondue avec un rollback Neo4j : il faut une reprise/invalidation, alors que le changement routier est déjà durable.

Les fonctions d’administration utilisent `CACHE_ADMIN_TOKEN`, un Bearer token partagé. Cela est approprié à un prototype local contrôlé, mais ne remplace ni une gestion d’identité, ni une rotation de secrets, ni une stratégie TLS. Le token ne doit pas être embarqué dans une application mobile distribuée.

# 9. Concurrence et contrôle des versions E5

Le mécanisme E5 protège une mise à jour contre l’écrasement par un autre client ayant lu une version obsolète. Le client transmet `expectedVersion`, l’état souhaité, `updatedBy` et un timestamp ISO 8601. Dans une transaction Neo4j, le service prend un verrou par écriture sur les relations du segment, vérifie que leurs versions sont cohérentes et égales à la version attendue, applique l’ordre temporel et incrémente la version. Les relations orientées d’un segment partagent une mise à jour logique.

En conflit de version ou de date, le service renvoie un conflit métier équivalent à HTTP 409; les entrées invalides sont rejetées avant écriture. Les tests unitaires couvrent la validation, les courses simulées, l’ordre des timestamps et la cohérence. Le test d’intégration `backend/test/roadService.neo4j.test.js` utilise une fixture propre au test, lance deux mises à jour à version identique, relit la base puis supprime uniquement sa fixture dans un `finally`. Il ne doit jamais être exécuté contre une instance distante ou non isolée.

La validation locale rapportée a eu un seul gagnant, un perdant en conflit, une version finale incrémentée une fois et les propriétés conformes au gagnant; la fixture a été nettoyée. Cela démontre une course sur une vraie instance Neo4j locale, pas une coordination distribuée entre plusieurs serveurs Neo4j ou instances applicatives. `updatedBy` reste fourni par le client; en l’absence d’identité authentifiée il n’est pas une preuve d’auteur.

# 10. Analyses du réseau E6

## 10.1 Betweenness dirigée et pondérée

`backend/src/services/analysisService.js` implémente Brandes pondéré pour graphe dirigé (Brandes, 2001). Pour chaque source \(s\), une recherche de plus courts chemins pondérés calcule la distance \(d(s,v)\), le nombre \(\sigma_{sv}\) de chemins minimaux et les prédécesseurs. Une passe arrière distribue la dépendance :

\[
\delta_s(v)=\sum_{w:v\in Pred_s(w)}
\frac{\sigma_{sv}}{\sigma_{sw}}\left(1+\delta_s(w)\right)
\]

La centralité brute d’un sommet \(v\) est la somme \(\delta_s(v)\) sur les sources \(s \ne v\). Les relations/segments reçoivent leur contribution dans cette même passe; les scores de segments sont distincts des scores de sommets. Les arêtes respectent la direction et les coûts du mode (`preferred`, `shortest` ou `fastest`). Pour l’analyse, les poids doivent être strictement positifs et finis. Une tolérance relative de `1e-12 × max(1, |distance|)` regroupe les égalités numériques de distance.

Le code normalise le score de sommet par \((n-1)(n-2)\) pour \(n>2\), sinon par 1. Les scores d’arêtes sont normalisés par \(n(n-1)\). La normalisation est explicitement documentée dans le résultat; elle correspond à des paires ordonnées d’un graphe dirigé, et ne doit pas être comparée sans précaution à une implémentation non dirigée ou à une convention différente. Les coûts sont les coûts de routage, pas la simple fréquence d’apparition d’un sommet dans une simulation.

Le score « ville » est le score du nœud d’accès de cette ville et indique ce fait dans le résultat (`metric`). Il n’est ni une somme sur toutes les rues municipales, ni une centralité d’un polygone urbain. Au niveau routier, les scores `roadNodes` et `roadSegments` sont séparés du classement de terminaux ville.

## 10.2 Limite de calcul

La méthode exécute une recherche pondérée depuis chaque nœud. Sur 78 284 sommets et 203 813 relations orientées, cela représente 78 284 sources et un coût prohibitif dans l’exécution rapportée. Le job asynchrone possède une progression, une limite de jobs simultanés et une annulation, mais le fait de céder la boucle Node ne rend pas le calcul total peu coûteux. Un job réel a été annulé après 83 sources sur 78 284. **Aucun score Brandes complet du réseau réel n’est donc publié dans ce rapport.**

Pour une étude complète, il faudrait mesurer mémoire, temps par source et durée estimée sur la machine cible, définir si l’approximation par échantillonnage est acceptable au regard du sujet, ou utiliser un moteur graph spécialisé avec une validation indépendante. Il ne faut pas substituer silencieusement une fréquence d’utilisation ou un échantillon partiel à une betweenness exacte.

## 10.3 Segments critiques et impact de fermeture

Le code construit un graphe scindé où chaque relation devient un sommet intermédiaire. Les dominators de Lengauer–Tarjan identifient les arcs qui dominent des terminaux ville depuis une source. Cela réduit le nombre de candidats à vérifier. Pour chaque candidat retenu, le service retire logiquement le `segmentId`, recalcule l’accessibilité des villes en BFS dirigé et compare les six paires ordonnées. Le candidat ne devient « critique » que s’il fait perdre au moins un trajet auparavant accessible.

La réponse distingue extrémités, catégorie `highway` disponible, nom, importance calculée comme part des paires accessibles affectées, nombre de routes perdues, villes touchées et villes isolées selon la définition appliquée. Une fréquence d’itinéraire n’est pas présentée comme une centralité; une route importante mais redondante ne devient pas critique par simple popularité.

## 10.4 Observation réelle conservée dans l’historique

Une analyse en lecture seule sur le graphe réel a repéré le segment `1369212654:0`, associé à la catégorie résidentielle, entre les intersections `12681472923` et `12681472928`. La fermeture logique a rendu quatre des six trajets ville-à-ville inaccessibles et isolé Garoua au sens de l’accessibilité des terminaux étudiés. Le classement complet est un résultat d’exécution, mais il n’existe pas de rapport JSON E6 dédié dans le dépôt. Cette observation est donc moins reproductible que les mesures E3/E4/E8.

# 11. Génération déterministe E7

Le générateur `backend/src/database/generateSyntheticRoadNetwork.js` utilise un PRNG à graine dérivé par SHA-256, sans dépendance de génération externe. Il génère des IDs namespacés et les fichiers :

1. `intersections.jsonl`;
2. `road_segments.jsonl`;
3. `cities.jsonl`;
4. `city_access_points.jsonl`;
5. `manifest.json`.

Le générateur assure une chaîne de base couvrant tous les sommets puis échantillonne des paires additionnelles sans répétition. Les distances sont calculées par haversine et arrondies à six décimales; les identifiants, géométries, catégories, surfaces et propriétés suivent le modèle attendu par l’import RoutesNord. Les segments `oneway=yes` produisent une relation dirigée, les autres deux. Les cardinalités sont bornées (100 000 sommets, 250 000 segments); il faut au moins \(V-1\) segments pour conserver la chaîne.

L’écriture crée un nouveau dossier et ouvre les fichiers en mode exclusif (`wx`); un dossier existant n’est pas écrasé. Le script ne se connecte ni à Neo4j ni à Redis et n’importe pas le jeu. Cette séparation évite de toucher au graphe OSM réel par simple génération.

Les tests E7 vérifient la reproductibilité octet par octet à paramètres identiques, la différence de sortie pour une autre graine, les comptes et les relations valides, les propriétés routières et le refus d’écraser. La preuve CLI antérieure a produit 100 intersections, 150 segments, 3 villes et 294 relations dirigées, avec les mêmes contenus lors de deux exécutions identiques. Ce chiffre est une exécution de test synthétique, pas une donnée réelle.

# 12. Benchmark Neo4j E8

## 12.1 Requêtes et index comparés

Le script `backend/scripts/benchmarkIndexesE8.js` sélectionne deux requêtes représentatives à partir des pratiques d’indexation et de planification Cypher documentées par Neo4j (Neo4j, n.d.) :

**Tableau 8 — Requêtes et propriétés d’index évaluées par E8.**
*Source : `backend/scripts/benchmarkIndexesE8.js` et rapport E8 final.*

| Requête | Propriété ciblée | Justification |
|---|---|---|
| Retrouver des intersections par leur `osmId` | `Intersection.osmId` | Identifiant stable utilisé dans les recherches/liaisons; recherche sélective plutôt qu’un scan de tous les nœuds. |
| Retrouver les villes concernées par leur nom | `City.name` | Recherche directe de terminaux à partir des noms fournis à l’API. |

Le premier choix correspond à une contrainte unique présente dans le schéma observé. Le benchmark utilise une base E8 isolée et crée/supprime seulement les index temporaires portant ses identifiants. Il ne supprime aucun index préexistant et refuse de viser une URI non-loopback, une base qui ne suit pas le préfixe de test ou une base non vide.

## 12.2 Protocole

Le protocole conserve les données et paramètres entre avant/après, effectue trois échauffements puis 21 répétitions par condition, compare les résultats retournés, conserve `EXPLAIN` et `PROFILE`, et sépare création d’index du temps de requête. Le temps de mesure comprend néanmoins le round-trip Bolt et le traitement de mesure du client Node. L’ordre avant/après et les caches Neo4j peuvent influencer la latence. Les chiffres caractérisent cette machine et ce jeu, pas les performances réseau de production.

## 12.3 Mesures enregistrées

Source : `backend/reports/e8-benchmark-2026-12-03-final.json`. Instance Neo4j 2026.10.2, 5 000 intersections, 10 000 segments, 500 villes, 19 222 relations orientées.

**Tableau 9 — Latences E8 enregistrées (jeu synthétique, 21 répétitions).**
*Source : `backend/reports/e8-benchmark-2026-12-03-final.json`. Latences et plans mesurés sur le jeu synthétique, non sur la base de production.*

| Requête | Sans index : moyenne / médiane | Avec index : moyenne / médiane | Changement observé de la moyenne |
|---|---:|---:|---:|
| Coordonnées par `Intersection.osmId` | 31,459 / 27,296 ms | 23,351 / 21,867 ms | baisse de durée de 25,77 % |
| Accès pour 3 villes par `City.name` | 9,369 / 8,335 ms | 7,478 / 6,824 ms | baisse de durée de 20,18 % |

Dans les deux cas, les résultats sont identiques; le plan passe de `NodeByLabelScan` à `NodeIndexSeek`. Les variations rapportées sont de vraies mesures conservées, mais elles ne sont ni garanties de gain reproductible sur un autre système, ni un résultat sur l’ensemble de la production OSM. En outre, l’index de `Intersection.osmId` est déjà présent via contrainte unique dans le schéma réel; le résultat ne justifie pas d’en créer un doublon. Le code de recherche des villes peut normaliser `name` avec `toLower`, expression qui n’est pas identique à la requête simple `City.name` du benchmark; il faut évaluer la requête exacte du déploiement avant de généraliser.

# 13. Expériences Redis Sentinel E3

La démo sous `backend/e3-sentinel/` repose sur des exécutables Redis natifs : primaire `16379`, réplica `16380`, trois Sentinels `26379`, `26380`, `26381` et quorum 2. Elle utilise des données et répertoires de runtime dédiés, loopback uniquement; elle ne s’arrête pas sur le Redis applicatif `6379`. Les scripts contrôlent ports et processus identifiés et nettoient leur runtime de démonstration. La séparation des rôles et le mécanisme de découverte Sentinel suivent le modèle décrit dans la documentation Redis (Redis, n.d.-a, n.d.-b).

Le rapport `backend/e3-sentinel/reports/e3-sentinel-20261203T081146477966845.json` enregistre Redis 7.0.15 :

**Tableau 10 — Mesures de l’expérience E3 isolée.**
*Source : `backend/e3-sentinel/reports/e3-sentinel-20261203T081146477966845.json`.*

| Mesure | Valeur observée |
|---|---:|
| Découverte du primaire / connexion client | 137 ms |
| Réplication visible sur le réplica | Oui; une réplica attendue confirmée |
| Expiration TTL configurée à 2 s | 2 016 ms observées |
| Suppression explicite de la clé | 1 ms |
| Détection et promotion | 3 738 ms |
| Écriture pendant bascule | Succès après 4 154 ms |
| Connexion Sentinel indisponible | Échec détecté en 10 ms |

Le résultat démontre l’exécution de cette topologie locale, pas une garantie que toute lecture/écriture applicative survit à la panne. La valeur de contrôle écrite a été répliquée avant arrêt. Redis réplique de façon asynchrone; une écriture acquittée par l’ancien primaire mais pas encore répliquée peut manquer après promotion.

Surtout, le client RoutesNord reste `createClient({url: REDIS_URL})`. E3 n’est pas une intégration à l’API, ne change pas `.env` et ne configure pas `REDIS_URL` en mode Sentinel. Les mesures sont isolées de l’application et de son cache.

# 14. Expériences de panne et analyse CAP/PACELC E4

Deux expériences E4 arrêtent réellement le processus primaire temporaire pendant une charge de lecture/écriture, laissent Sentinel promouvoir le réplica, puis vérifient l’état et la disponibilité. Elles ne provoquent pas une partition réseau; primaire et Sentinels sont des processus locaux sur le même hôte. Le champ `realProcessStopped` des rapports confirme la panne de processus simulée.

**Tableau 11 — Résultats des deux essais E4.**
*Sources : rapports E4 `trial-1.json` et `trial-2.json` référencés dans l’annexe A.*

| Essai | Promotion | Écritures de charge relues | Opérations en vol pendant bascule |
|---|---:|---:|---|
| `...081107532926401-trial-1.json` | 3 441 ms | 34 828 / 34 828 | Les quatre écritures observées ont attendu environ 4 196 ms. |
| `...081123780195626-trial-2.json` | 3 375 ms | 31 584 / 31 584 | Les quatre écritures observées ont attendu environ 4 111 ms. |

Les rapports n’ont observé aucune écriture acquittée perdue ni divergence de lecture dans ces essais précis. La perte d’une écriture en vol ou acquittée mais non répliquée reste possible; les rapports le signalent. Les expériences ne doivent pas servir à annoncer « zéro perte ».

**CAP, périmètre de l’expérience.** Lors de l’indisponibilité du primaire, le quorum Sentinel a promu le réplica et le client de démo a rétabli ses opérations après quelques secondes. L’expérience favorise donc la reprise de disponibilité après détection; elle ne démontre pas une décision de consensus linéarisable ni une propriété CAP de l’application complète (Gilbert & Lynch, 2002). Aucune partition réseau multi-zone n’a été créée, et Sentinel lui-même dépend du réseau et du quorum.

**PACELC, interprétation prudente.** En fonctionnement normal, l’application de démonstration lit/écrit le primaire sans attendre systématiquement l’acquittement du réplica, ce qui évite d’ajouter la latence d’une réplication synchrone à chaque opération. La commande `WAIT` utilisée pour une valeur de contrôle constitue un cas particulier. En cas de panne, la détection/promotion ajoute une interruption mesurée d’environ 3,4 s; plusieurs écritures ont été retardées autour de 4,1–4,2 s. Ces chiffres sont propres à un hôte, une version et une charge. La lecture PACELC suit le cadre d’Abadi (2012) et reste une interprétation locale, non une classification globale du système.

# 15. Frontend Flutter et cartographie

Le code Flutter est sous `frontend/`. `lib/main.dart` fournit la navigation, le thème clair/sombre et la page de recherche. Les services HTTP chargent routes, villes et routes routières. `lib/widgets/route_map.dart` utilise `flutter_map` et `latlong2` pour afficher le réseau de tuiles, les marqueurs et la polyline de l’itinéraire. La carte et les listes s’appuient sur les coordonnées servies par le backend.

La navigation est responsive : `NavigationRail` sur écran large, `NavigationBar` sur petit écran. Les vues comprennent Accueil, Carte, Données et Administration. Cette dernière permet de consulter le cache, de supprimer une route mise en cache ou de vider l’ensemble après confirmation. Elle saisit la clé administrative dans l’interface; cette conception n’est pas adaptée à la distribution d’un secret commun dans une application publique.

Les URL de service sont actuellement constantes à `http://localhost:3000`. Pour un appareil mobile, `localhost` pointe vers l’appareil lui-même et non l’ordinateur qui héberge le backend. Le changement d’adresse, les règles cleartext Android/iOS, TLS et l’accès réseau sont à valider sur chaque cible. Les tuiles OpenStreetMap nécessitent un accès réseau et une attribution conforme. Aucun mode carte hors ligne ni jeu de tuiles local n’est fourni.

# 16. Tests et résultats mesurés

Les scripts NPM réellement déclarés dans `backend/package.json` sont :

```text
npm test
npm run test:city-access-points
npm run test:e5
npm run test:e5:integration
npm run test:analytics
npm run test:e7
npm run test:e8
npm run test:e3
npm run test:e4
```

Les mesures de validation déjà rapportées dans l’historique sont résumées ici à titre de traçabilité, pas comme une exécution effectuée pendant la préparation de ce document :

**Tableau 12 — Tests et expériences rapportés avant cette révision documentaire.**
*Sources : suites dans `backend/test/`, rapports JSON pour E3/E4/E8 et historique des exécutions antérieures; aucune suite n’a été relancée pour cette révision.*

| Validation précédente | Résultat rapporté | Preuve persistante disponible |
|---|---|---|
| `npm test` | 52 réussis, 0 échec, 3 ignorés (intégrations non activées par défaut) | Sortie d’exécution dans l’historique de travail; pas de rapport JSON global. |
| E5 unitaire | 12/12 | Tests `backend/test/roadService.test.js`; sortie historique. |
| E5 Neo4j local | 1/1, un seul concurrent gagnant, version finale +1, fixture nettoyée | `backend/test/roadService.neo4j.test.js`; sortie historique. |
| E6 analytique | 9/9 graphes contrôlés | `backend/test/analysisService.test.js`; sortie historique. |
| E7 | 6/6; deux générations identiques produisent 100/150/3/294 | `backend/test/generateSyntheticRoadNetwork.test.js`; sortie historique. |
| E8 | 7/7 | `backend/test/benchmarkIndexesE8.test.js`; les temps figurent dans le JSON E8. |
| E3 | Succès dans la topologie isolée | Rapport JSON E3 daté du 3 décembre 2026. |
| E4 | Deux essais réussis avec bascule observée | Deux rapports JSON `trial-1` et `trial-2`. |

Pour les expériences, les rapports JSON constituent une preuve plus forte que le simple test unitaire. Pour E5/E6/E7 et le nombre global de tests, la commande de test et le code sont présents mais il manque un rapport de résultats horodaté et versionné dans le dépôt. Il faut relancer les suites sur l’environnement final avant une soutenance si une preuve récente est exigée. Les tests backend ne valent pas validation de Flutter sur appareils.

# 17. Sécurité et reproductibilité

Le `.env` local ne doit pas être partagé ou versionné. `backend/.env.example` sert de modèle avec placeholders; les identifiants réels sont requis pour connecter Neo4j et Redis. Le token administratif est un secret partagé : limitation d’accès réseau, TLS, rotation, journalisation prudente et protection contre les fuites sont nécessaires pour tout déploiement public.

Les expériences E3/E4 disposent d’une topologie et de ports séparés du Redis applicatif. Le benchmark E8 exige une cible de boucle locale et une base réservée au test, crée des index explicitement marqués, compare les résultats et ne doit pas recevoir les identifiants de la base réelle. Le générateur E7 n’a pas de client Neo4j et refuse l’écrasement du dossier de sortie.

La reproductibilité est donc différenciée :

**Tableau 13 — Portée de la reproductibilité par artefact.**
*Source : scripts E3/E4/E7/E8, rapports conservés et limites d’exécution décrites dans ce rapport.*

| Artefact | Reproductibilité / limites |
|---|---|
| E7 | Forte pour mêmes versions Node, graine et paramètres : contenus JSONL déterministes, sorties namespacées. |
| E8 | Protocole répétable; mesures sensibles au matériel, cache, version Neo4j et conditions de charge. |
| E3/E4 | Scripts réexécutables mais résultats varient selon charge, ordonnanceur, version Redis et machine; rapport par essai conservé. |
| OSM réel | Nécessite source PBF précise, date, procédure d’import, configuration et décomptes réconciliés. |
| E6 Brandes réel | Non reproductible à résultat complet avec l’exécution rapportée car annulée; aucun score intégral à citer. |

# 18. Limites et perspectives

1. **Brandes sur le réseau réel.** Le calcul complet exact n’a pas terminé. Il faut un plan de calcul mesuré et une politique explicite sur l’exactitude/approximation avant publication.
2. **E3 production.** Le client API n’utilise pas Sentinel. Une intégration exigerait un choix d’architecture, des essais de reconnexion et une configuration séparée validée; la démo seule ne l’autorise pas.
3. **E4 périmètre.** Les tests arrêtent un processus sur un seul hôte; ils ne simulent ni partition réseau réaliste ni panne d’un domaine complet.
4. **E8 généralisation.** Les index montrent un bénéfice sur deux requêtes synthétiques. Le choix final doit être validé sur les requêtes Cypher exactes, la distribution réelle et les plans de production, sans suppression d’index existants.
5. **E12 / installation.** Il n’existe pas de procédure exhaustive vérifiée sur machine neuve couvrant provisionnement, import, seed, affectation, configuration des secrets, démarrage, contrôles et dépannage.
6. **Observabilité analytique.** Les résultats réels E6 de coupure n’ont pas d’artefact JSON versionné avec paramètres et durée; il faut ajouter une preuve reproductible si l’analyse est à présenter.
7. **Sécurité API.** Le token partagé et `updatedBy` client ne constituent pas une gestion de rôles ni une identité auditée; HTTPS et configuration par environnement sont à préparer.
8. **Données routières.** Les limites d’accès et de vitesse dépendent des attributs OSM effectivement présents. Les informations manquantes ne doivent pas être présentées comme vérité de terrain.
9. **Frontend.** URL de backend codée en dur, dépendance aux tuiles externes et vérification appareil mobile à compléter.
10. **Livrables académiques.** Le PDF final du rapport, le PPTX/PDF de soutenance et le sujet officiel ne sont pas dans le dépôt au moment de la rédaction.

# 19. Conclusion

RoutesNord réunit un pipeline OSM–Neo4j, des algorithmes de routage dirigé, des API, un cache Redis, un frontend Flutter et des démonstrations de cohérence et de disponibilité. Les mesures conservées montrent que le protocole E8 a observé une baisse de latence sur son jeu synthétique, et les essais E3/E4 ont constaté une promotion Sentinel avec les écritures examinées présentes après les deux pannes de processus.

Ces conclusions doivent rester bornées à leurs environnements. La betweenness exacte réelle n’a pas été achevée; les expériences Sentinel n’ont pas raccordé l’API; les jeux E8 ne sont pas le graphe OSM réel; une seule machine n’établit pas une garantie de haute disponibilité distribuée. Les prochaines étapes les plus utiles sont la validation de toutes les suites sur l’état final, une procédure de reproduction machine neuve, l’archivage des sorties de test, une preuve E6 JSON et la conversion des sources académiques en PDF/PPTX.

# 20. Annexes techniques

## A. Fichiers de référence

**Tableau 14 — Artefacts techniques et preuves conservés dans le dépôt.**

| Sujet | Fichiers / rapports |
|---|---|
| Routage | `backend/src/services/routeEngine.js`, `backend/src/services/routeService.js`, `backend/src/controllers/routeController.js` |
| État / concurrence | `backend/src/services/roadService.js`, `backend/test/roadService.test.js`, `backend/test/roadService.neo4j.test.js` |
| Affectations villes | `backend/src/database/assignCityAccessPoints.js`, `backend/test/assignCityAccessPoints.test.js` |
| Analyse E6 | `backend/src/services/analysisService.js`, `backend/test/analysisService.test.js` |
| Génération E7 | `backend/src/database/generateSyntheticRoadNetwork.js`, `backend/test/generateSyntheticRoadNetwork.test.js` |
| Benchmark E8 | `backend/scripts/benchmarkIndexesE8.js`, `backend/test/benchmarkIndexesE8.test.js`, `backend/reports/e8-benchmark-2026-12-03-final.json` |
| Sentinel et panne | `backend/e3-sentinel/config/`, `backend/e3-sentinel/scripts/`, `backend/test/e3Sentinel.test.js`, `backend/test/e4CapPacelc.test.js` |
| Résultats E3/E4 | `backend/e3-sentinel/reports/e3-sentinel-20261203T081146477966845.json`, `backend/e3-sentinel/reports/e4-cap-pacelc-20261203T081107532926401-trial-1.json`, `backend/e3-sentinel/reports/e4-cap-pacelc-20261203T081123780195626-trial-2.json` |
| Flutter | `frontend/lib/main.dart`, `frontend/lib/widgets/route_map.dart`, `frontend/lib/services/`, `frontend/README.md` |

Les chemins sont relatifs à la racine du dépôt. Les valeurs de configuration et secrets ne sont volontairement pas reproduits.

## B. Endpoints de démonstration

```sh
# État de service
curl http://localhost:3000/api/health

# Trajet de distance minimale
curl -G http://localhost:3000/api/routes \
  --data-urlencode 'from=Ngaoundéré' \
  --data-urlencode 'to=Garoua' \
  --data-urlencode 'mode=shortest'

# Itinéraires alternatifs en mode rapide
curl -G http://localhost:3000/api/routes/alternatives \
  --data-urlencode 'from=Garoua' \
  --data-urlencode 'to=Maroua' \
  --data-urlencode 'mode=fastest'

# Segments fermés et résultats critiques paginés
curl 'http://localhost:3000/api/roads/closed'
curl 'http://localhost:3000/api/roads/critical?limit=10&offset=0'
```

## C. Conversion proposée des sources

Les fichiers source ne sont pas convertis lors de la rédaction et aucun convertisseur n’est garanti installé. Pour produire une version PDF du rapport, installer Pandoc et une distribution LaTeX sur une machine de génération dédiée, puis depuis la racine :

```sh
pandoc docs/rapport/rapport-routesnord.md \
  --pdf-engine=xelatex --toc --number-sections \
  -V mainfont="DejaVu Sans" \
  -o docs/rapport/rapport-routesnord.pdf
```

La pagination dépend du moteur, des polices et des marges retenues. Ajuster la mise en page et vérifier effectivement le nombre de pages (cible de travail : 20–35) avant remise; ce Markdown ne certifie pas ce nombre.

La présentation source est au format Marp. Avec Marp CLI disponible dans l’environnement de rendu :

```sh
marp --pdf docs/presentation/soutenance-routesnord.md \
  -o docs/presentation/soutenance-routesnord.pdf
marp --pptx docs/presentation/soutenance-routesnord.md \
  -o docs/presentation/soutenance-routesnord.pptx
```

Ces conversions sont des commandes proposées, pas des commandes exécutées pour cette version du rapport.

## D. Références bibliographiques et documentaires

Les citations auteur-date suivent le format APA. Les rapports locaux et fichiers de code, qui constituent les sources des mesures propres au projet, sont référencés séparément dans l’annexe A.

Abadi, D. J. (2012). Consistency tradeoffs in modern distributed database system design: CAP is only part of the story. *Computer, 45*(2), 37–42. https://doi.org/10.1109/MC.2012.33

Brandes, U. (2001). A faster algorithm for betweenness centrality. *Journal of Mathematical Sociology, 25*(2), 163–177. https://doi.org/10.1080/0022250X.2001.9990249

Daouda HASSANA DAOUDA. (2026). *IFT533 – Bases de données non structurées (NoSQL) : Projets de TP 2026–2027, 25 sujets de projet en binôme* [Sujet de travaux pratiques, PDF fourni `sujet-routesnord-officiel.pdf`, Université de Ngaoundéré, Institut Universitaire de Technologie], fiche P21, p. 27 et exigences communes, pp. 2–4.

Dijkstra, E. W. (1959). A note on two problems in connexion with graphs. *Numerische Mathematik, 1*, 269–271. https://doi.org/10.1007/BF01386390

Gilbert, S., & Lynch, N. (2002). Brewer’s conjecture and the feasibility of consistent, available, partition-tolerant web services. *ACM SIGACT News, 33*(2), 51–59. https://doi.org/10.1145/564585.564601

Neo4j. (n.d.). *Cypher Manual: Performance indexes*. Retrieved December 3, 2026, from https://neo4j.com/docs/cypher-manual/current/indexes/performance-indexes/

OpenStreetMap Foundation. (n.d.). *Copyright and license*. Retrieved December 3, 2026, from https://www.openstreetmap.org/copyright

Redis. (n.d.-a). *Redis replication*. Retrieved December 3, 2026, from https://redis.io/docs/latest/operate/oss_and_stack/management/replication/

Redis. (n.d.-b). *Redis Sentinel documentation*. Retrieved December 3, 2026, from https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/

Yen, J. Y. (1971). Finding the K shortest loopless paths in a network. *Management Science, 17*(11), 712–716. https://doi.org/10.1287/mnsc.17.11.712

## E. Déclaration d’utilisation d’outils d’intelligence artificielle

La déclaration complète figure dans les premières pages du rapport, conformément à la structure demandée. Elle nomme l’outil utilisé, précise son rôle dans la préparation documentaire, sépare l’assistance rédactionnelle des mesures et critères issus de sources, et rappelle la responsabilité des auteurs ainsi que l’exigence que chaque membre sache expliquer le code.
