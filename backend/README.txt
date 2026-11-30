RoutesNord - extrait routier OpenStreetMap
=============================================

Source : fichier PBF fourni par l'utilisateur, extrait BBBike.
Format source : OpenStreetMap Protocolbuffer Binary Format (PBF).

Contenu :
- intersections.csv : nœuds OSM retenus comme intersections/terminaisons.
- road_segments.csv : tronçons construits en découpant les chemins OSM aux intersections.
- Les géométries sont encodées en JSON [longitude, latitude] (GeoJSON order).
- distance_km est calculée à partir de la géométrie OSM, et non une distance routière estimée.
- Les champs absents dans OSM restent vides : ne pas interpréter un champ vide comme une valeur vérifiée.
- Aucun état réel de route (bon/mauvais/fermé) n'a été inventé.
- Les voies piétonnes, pistes cyclables, sentiers et escaliers ont été exclus.
- Types retenus : motorway/trunk/primary/secondary/tertiary, leurs liens, unclassified,
  residential, living_street, service, road et track.

Nombre de nœuds OSM de jonction/terminaison : 78350
Nombre de tronçons découpés : 102505
Nombre de chemins OSM routiers retenus : 44383

Attribution :
© OpenStreetMap contributors — données sous licence Open Database License (ODbL).
https://www.openstreetmap.org/copyright

Important :
Ce jeu de données est un instantané OSM. Les tags surface, smoothness, access,
oneway et maxspeed ne sont présents que lorsqu'ils sont renseignés dans OSM.
La connectivité et les restrictions de circulation doivent être interprétées
par l'application avant le calcul d'itinéraires.

Fichiers JSONL (recommandés pour l'import Node.js) :
- intersections.jsonl
- road_segments.jsonl
Chaque ligne est un objet JSON indépendant.
