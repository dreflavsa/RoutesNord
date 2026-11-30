import 'package:flutter/material.dart';

import 'theme/app_theme.dart';
import 'services/route_service.dart';
import 'widgets/route_map.dart';
import 'widgets/api_status_card.dart';
import 'widgets/city_list.dart';
import 'widgets/road_list.dart';
import 'screens/cache_admin_screen.dart';

void main() {
  runApp(const RoutesNordApp());
}

class RoutesNordApp extends StatefulWidget {
  const RoutesNordApp({super.key});

  @override
  State<RoutesNordApp> createState() => _RoutesNordAppState();
}

class _RoutesNordAppState extends State<RoutesNordApp> {
  ThemeMode themeMode = ThemeMode.light;

  void toggleTheme() {
    setState(() {
      themeMode = themeMode == ThemeMode.light
          ? ThemeMode.dark
          : ThemeMode.light;
    });
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'RoutesNord',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: themeMode,
      home: HomeScreen(
        isDark: themeMode == ThemeMode.dark,
        onToggleTheme: toggleTheme,
      ),
    );
  }
}

class HomeScreen extends StatefulWidget {
  final bool isDark;
  final VoidCallback onToggleTheme;

  const HomeScreen({
    super.key,
    required this.isDark,
    required this.onToggleTheme,
  });

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final departureController = TextEditingController(text: 'Ngaoundéré');

  final destinationController = TextEditingController(text: 'Garoua');

  final formKey = GlobalKey<FormState>();

  int selectedIndex = 0;
  bool isLoading = false;

  Map<String, dynamic>? routeResult;
  String? routeError;

  @override
  void dispose() {
    departureController.dispose();
    destinationController.dispose();
    super.dispose();
  }

  Future<void> searchRoute() async {
    if (!formKey.currentState!.validate()) return;

    setState(() {
      isLoading = true;
      routeResult = null;
      routeError = null;
    });

    try {
      final result = await RouteService.calculateRoute(
        from: departureController.text,
        to: destinationController.text,
      );

      if (!mounted) return;

      setState(() {
        routeResult = result;
        isLoading = false;
      });
    } catch (error) {
      if (!mounted) return;

      setState(() {
        routeError = error.toString().replaceFirst('Exception: ', '');
        isLoading = false;
      });
    }
  }

  void swapCities() {
    final departure = departureController.text;
    departureController.text = destinationController.text;
    destinationController.text = departure;
  }

  @override
  Widget build(BuildContext context) {
    final isWide = MediaQuery.of(context).size.width >= 950;

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const Icon(Icons.alt_route_rounded),
            const SizedBox(width: 10),
            const Text(
              'RoutesNord',
              style: TextStyle(fontWeight: FontWeight.bold),
            ),
          ],
        ),
        actions: [
          IconButton(
            onPressed: widget.onToggleTheme,
            tooltip: widget.isDark ? 'Mode clair' : 'Mode sombre',
            icon: Icon(
              widget.isDark
                  ? Icons.light_mode_rounded
                  : Icons.dark_mode_rounded,
            ),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: Row(
        children: [
          if (isWide) ...[
            NavigationRail(
              selectedIndex: selectedIndex,
              onDestinationSelected: (index) {
                setState(() => selectedIndex = index);
              },
              labelType: NavigationRailLabelType.all,
              destinations: const [
                NavigationRailDestination(
                  icon: Icon(Icons.home_outlined),
                  selectedIcon: Icon(Icons.home_rounded),
                  label: Text('Accueil'),
                ),
                NavigationRailDestination(
                  icon: Icon(Icons.map_outlined),
                  selectedIcon: Icon(Icons.map_rounded),
                  label: Text('Carte'),
                ),
                NavigationRailDestination(
                  icon: Icon(Icons.storage_outlined),
                  selectedIcon: Icon(Icons.storage_rounded),
                  label: Text('Données'),
                ),
                NavigationRailDestination(
                  icon: Icon(Icons.admin_panel_settings_outlined),
                  selectedIcon: Icon(Icons.admin_panel_settings),
                  label: Text('Administration'),
                ),
              ],
            ),
            const VerticalDivider(width: 1),
          ],
          Expanded(
            child: IndexedStack(
              index: selectedIndex,
              children: [
                buildHomePage(isWide),
                buildMapPage(),
                buildDataPage(),
                const CacheAdminScreen(),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: isWide
          ? null
          : NavigationBar(
              selectedIndex: selectedIndex,
              onDestinationSelected: (index) {
                setState(() => selectedIndex = index);
              },
              destinations: const [
                NavigationDestination(
                  icon: Icon(Icons.home_outlined),
                  selectedIcon: Icon(Icons.home_rounded),
                  label: 'Accueil',
                ),
                NavigationDestination(
                  icon: Icon(Icons.map_outlined),
                  selectedIcon: Icon(Icons.map_rounded),
                  label: 'Carte',
                ),
                NavigationDestination(
                  icon: Icon(Icons.storage_outlined),
                  selectedIcon: Icon(Icons.storage_rounded),
                  label: 'Données',
                ),
                NavigationDestination(
                  icon: Icon(Icons.admin_panel_settings_outlined),
                  selectedIcon: Icon(Icons.admin_panel_settings),
                  label: 'Administration',
                ),
              ],
            ),
    );
  }

  Widget buildHomePage(bool isWide) {
    if (isWide) {
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 350,
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: buildPlannerPanel(),
            ),
          ),
          const VerticalDivider(width: 1),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: buildMapPanel(),
            ),
          ),
        ],
      );
    }

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          buildPlannerPanel(),
          const SizedBox(height: 22),
          buildMapPanel(),
        ],
      ),
    );
  }

  Widget buildPlannerPanel() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Planifier un trajet',
          style: Theme.of(context).textTheme.headlineSmall
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 6),
        Text(
          'Trouvez un itinéraire dans le Grand Nord.',
          style: Theme.of(context).textTheme.bodyMedium,
        ),
        const SizedBox(height: 22),

        buildSearchCard(),

        if (routeResult != null) ...[
          const SizedBox(height: 16),
          buildRouteResult(),
        ],

        if (routeError != null) ...[
          const SizedBox(height: 16),
          buildErrorCard(),
        ],

        const SizedBox(height: 22),

        const Text(
          'État des services',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 10),
        const ApiStatusCard(),

        const SizedBox(height: 18),

        Card(
          child: Padding(
            padding: const EdgeInsets.all(15),
            child: Row(
              children: [
                Icon(
                  Icons.public_rounded,
                  color: Theme.of(context).colorScheme.primary,
                  size: 28,
                ),
                const SizedBox(width: 12),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Données cartographiques',
                        style: TextStyle(fontWeight: FontWeight.bold),
                      ),
                      SizedBox(height: 4),
                      Text('OpenStreetMap', style: TextStyle(fontSize: 12)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget buildSearchCard() {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Form(
          key: formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Votre itinéraire',
                style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
              ),
              const SizedBox(height: 18),

              TextFormField(
                controller: departureController,
                decoration: const InputDecoration(
                  labelText: 'Départ',
                  prefixIcon: Icon(Icons.trip_origin),
                  hintText: 'Ville de départ',
                ),
                validator: (value) {
                  if (value == null || value.trim().isEmpty) {
                    return 'Indiquez la ville de départ';
                  }
                  return null;
                },
              ),

              Align(
                alignment: Alignment.centerRight,
                child: IconButton(
                  onPressed: swapCities,
                  tooltip: 'Inverser les villes',
                  icon: const Icon(Icons.swap_vert_rounded),
                ),
              ),

              TextFormField(
                controller: destinationController,
                decoration: const InputDecoration(
                  labelText: 'Destination',
                  prefixIcon: Icon(Icons.location_on_outlined),
                  hintText: 'Ville d’arrivée',
                ),
                validator: (value) {
                  if (value == null || value.trim().isEmpty) {
                    return 'Indiquez la destination';
                  }
                  return null;
                },
              ),

              const SizedBox(height: 18),

              SizedBox(
                width: double.infinity,
                height: 50,
                child: FilledButton.icon(
                  onPressed: isLoading ? null : searchRoute,
                  icon: isLoading
                      ? const SizedBox(
                          width: 19,
                          height: 19,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : const Icon(Icons.search_rounded),
                  label: Text(
                    isLoading ? 'Calcul en cours...' : 'Rechercher un trajet',
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget buildRouteResult() {
    final distance = routeResult!['distanceKm'];
    final segments = routeResult!['segmentCount'];

    final distanceText = distance is num
        ? '${distance.toStringAsFixed(2)} km'
        : 'Non disponible';

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(17),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Row(
              children: [
                Icon(Icons.check_circle_rounded, color: AppTheme.green),
                SizedBox(width: 8),
                Text(
                  'Itinéraire trouvé',
                  style: TextStyle(fontWeight: FontWeight.bold),
                ),
              ],
            ),
            const SizedBox(height: 16),
            Text(
              '${departureController.text} → ${destinationController.text}',
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: ResultMetric(
                    label: 'Distance',
                    value: distanceText,
                    icon: Icons.route_rounded,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: ResultMetric(
                    label: 'Segments',
                    value: segments?.toString() ?? '—',
                    icon: Icons.alt_route_rounded,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget buildErrorCard() {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            const Icon(Icons.error_outline, color: Colors.red),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                routeError!,
                style: const TextStyle(color: Colors.red),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget buildMapPanel() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Carte du réseau routier',
                    style: Theme.of(context).textTheme.headlineSmall
                        ?.copyWith(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    routeResult != null
                        ? '${departureController.text.trim()} • ${destinationController.text.trim()}'
                        : 'Ngaoundéré • Garoua • Maroua',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
            Icon(
              Icons.layers_outlined,
              color: Theme.of(context).colorScheme.primary,
            ),
          ],
        ),
        const SizedBox(height: 18),
        RouteMapWidget(
          coordinates: routeResult?['coordinates'],
          departureName: departureController.text.trim(),
          destinationName: destinationController.text.trim(),
        ),
        const SizedBox(height: 14),
        Text(
          'Carte fournie par OpenStreetMap',
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ],
    );
  }

  Widget buildMapPage() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(22),
      child: buildMapPanel(),
    );
  }

  Widget buildDataPage() {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Données du réseau',
            style: Theme.of(context).textTheme.headlineSmall
                ?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 6),
          Text(
            'Consultez les villes et les liaisons routières enregistrées.',
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          const SizedBox(height: 24),
          const ApiStatusCard(),
          const SizedBox(height: 24),
          const CityList(),
          const SizedBox(height: 24),
          const RoadList(),
        ],
      ),
    );
  }
}

class ResultMetric extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;

  const ResultMetric({
    super.key,
    required this.label,
    required this.value,
    required this.icon,
  });

  @override
  Widget build(BuildContext context) {
    final primary = Theme.of(context).colorScheme.primary;

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: primary.withValues(alpha: 0.09),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: primary),
          const SizedBox(height: 8),
          Text(label, style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 4),
          Text(
            value,
            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
          ),
        ],
      ),
    );
  }
}
