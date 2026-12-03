# RoutesNord — application Flutter

Ce frontend Flutter consomme l’API REST RoutesNord. Il fournit une recherche d’itinéraire entre les villes configurées dans le backend, une carte OSM et des vues de consultation/administration. Il ne contient pas de base routière locale : les données et le calcul des routes restent dans le backend Node.js, Neo4j et Redis.

## Fonctionnalités présentes

- **Accueil** : départ et destination (préremplis avec Ngaoundéré et Garoua), inversion des villes, requête de route et gestion de l’état de chargement/erreur.
- **Carte** : fond `flutter_map` avec tuiles OpenStreetMap, polyline de l’itinéraire et marqueurs/contrôles cartographiques.
- **Données** : listes de villes et de routes chargées depuis l’API.
- **Administration** : statistiques du cache, suppression ciblée d’un trajet ou vidage complet après saisie de la clé administrative partagée.
- Navigation adaptative par `NavigationRail` sur écran large et barre de navigation sur écran étroit; thèmes clair et sombre.

L’écran principal appelle `GET /api/routes?from=...&to=...` via `lib/services/route_service.dart`. Les services ville et routes consomment `GET /api/cities` et `GET /api/roads`. L’administration utilise les endpoints `/api/cache`. Les commandes shortest/fastest, alternatives et analyses analytiques ne sont pas toutes exposées par une commande dédiée dans l’interface actuelle.

## Prérequis et lancement

- Flutter stable et Dart compatibles avec la contrainte `sdk: ^3.13.7` de `pubspec.yaml`.
- Backend RoutesNord démarré sur le port 3000 et ses connexions Neo4j/Redis prêtes.
- Accès réseau aux tuiles OpenStreetMap.

```sh
cd frontend
flutter pub get
flutter run
```

Le backend est configuré en dur dans les services actuels à `http://localhost:3000`. Un émulateur Android ou un téléphone ne partage généralement pas le `localhost` de l’ordinateur : modifier `baseUrl` dans les services concernés vers l’adresse accessible du backend, puis vérifier le pare-feu et la configuration réseau de la cible. La communication HTTP en clair peut être restreinte par Android/iOS; une configuration de développement appropriée ou HTTPS est nécessaire avant publication. Ne pas exposer un backend de développement directement sur Internet.

Les services concernés sont notamment :

- `lib/services/route_service.dart`
- `lib/services/city_service.dart`
- `lib/services/road_service.dart`
- `lib/services/cache_admin_service.dart`

## Structure utile

| Chemin | Responsabilité |
|---|---|
| `lib/main.dart` | Démarrage, navigation, écran principal et thème adaptatif. |
| `lib/widgets/route_map.dart` | Carte, couches de tuiles, tracé et interactions cartographiques. |
| `lib/widgets/api_status_card.dart` | État de disponibilité de l’API. |
| `lib/widgets/city_list.dart`, `lib/widgets/road_list.dart` | Consultation des données REST. |
| `lib/screens/cache_admin_screen.dart` | Actions administratives sur le cache. |
| `lib/models/` | Modèles Dart des villes/routes. |
| `lib/services/` | Clients HTTP et sérialisation des réponses. |

Dépendances principales visibles dans `pubspec.yaml` : Flutter Material, `http`, `flutter_map`, `latlong2` et `cupertino_icons`. Les tuiles OSM sont un service externe soumis à sa politique d’utilisation et à l’attribution affichée dans la carte; elles ne sont pas hébergées par RoutesNord.

## Vérification

Commandes disponibles :

```sh
flutter analyze
flutter test
```

Ces vérifications ne prouvent pas à elles seules le bon fonctionnement sur appareil, la disponibilité réseau des tuiles, les permissions HTTP de la cible ni la compatibilité avec un backend distant. Aucun résultat de `flutter analyze` ou `flutter test` n’est affirmé dans ce document.

## Limites actuelles

- L’URL du backend est une constante dans les services, pas une configuration par environnement.
- La recherche de l’accueil utilise le mode par défaut du backend; le choix du mode et la sélection interactive d’alternatives ne sont pas proposés dans ce parcours.
- Le formulaire d’administration utilise un token partagé; ne pas inscrire un secret de production dans l’application distribuée.
- La carte dépend du réseau et des tuiles externes; aucun mode hors ligne n’est fourni.
- La vue Flutter n’expose pas encore les résultats E6 ni Sentinel. E3/E4 sont des expériences backend isolées, pas des fonctionnalités de bascule de l’application.
- Les configurations de publication, certificats, politique de confidentialité et essais sur appareils physiques restent à compléter avant une diffusion.

Pour l’installation du backend et les exemples REST, voir le [README racine](../README.md).
