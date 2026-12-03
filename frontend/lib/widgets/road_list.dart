import 'package:flutter/material.dart';

import '../models/road.dart';
import '../services/road_service.dart';

class RoadList extends StatefulWidget {
  const RoadList({super.key});

  @override
  State<RoadList> createState() => _RoadListState();
}

class _RoadListState extends State<RoadList> {
  late Future<List<Road>> roadsFuture;

  @override
  void initState() {
    super.initState();
    roadsFuture = RoadService.getRoads();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<Road>>(
      future: roadsFuture,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator());
        }

        if (snapshot.hasError) {
          return Text('Impossible de charger les routes : ${snapshot.error}');
        }

        final roads = snapshot.data ?? [];

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Routes disponibles (${roads.length})',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 10),
            ...roads.map(
              (road) => Card(
                child: ListTile(
                  leading: const Icon(Icons.route),
                  title: Text(road.name),
                  subtitle: Text(
                    '${road.fromCity} → ${road.toCity}\n'
                    'Distance : ${road.distanceKm == null ? "Non renseignée" : "${road.distanceKm} km"}\n'
                    'État : ${road.condition}',
                  ),
                  isThreeLine: true,
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}
