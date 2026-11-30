import 'package:flutter/material.dart';

import '../models/city.dart';
import '../services/city_service.dart';

class CityList extends StatefulWidget {
  const CityList({super.key});

  @override
  State<CityList> createState() => _CityListState();
}

class _CityListState extends State<CityList> {
  late Future<List<City>> citiesFuture;

  @override
  void initState() {
    super.initState();
    citiesFuture = CityService.getCities();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<City>>(
      future: citiesFuture,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(
            child: CircularProgressIndicator(),
          );
        }

        if (snapshot.hasError) {
          return const Text('Impossible de charger les villes.');
        }

        final cities = snapshot.data ?? [];

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Villes disponibles (${cities.length})',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 10),

            ...cities.map(
              (city) => Card(
                child: ListTile(
                  leading: const Icon(Icons.location_city),
                  title: Text(city.name),
                  subtitle: Text(
                    '${city.region} • '
                    '${city.latitude}, ${city.longitude}',
                  ),
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}
