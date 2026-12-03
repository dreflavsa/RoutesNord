import 'package:flutter/material.dart';

import '../services/route_service.dart';
import '../widgets/api_status_card.dart';
import '../widgets/city_list.dart';
import '../widgets/road_list.dart';
import '../widgets/route_map.dart';
import 'cache_admin_screen.dart';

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
  static const _cities = ['Ngaoundéré', 'Garoua', 'Maroua'];
  static const _sectionNames = [
    'Accueil',
    'Carte',
    'Données',
    'Administration',
  ];
  static const _sectionIcons = [
    Icons.dashboard_outlined,
    Icons.map_outlined,
    Icons.storage_outlined,
    Icons.admin_panel_settings_outlined,
  ];

  String _departure = _cities[0];
  String _destination = _cities[1];
  int _selectedIndex = 0;
  bool _isLoading = false;
  Map<String, dynamic>? _routeResult;
  String? _routeError;

  Future<void> _searchRoute() async {
    if (_departure == _destination) {
      setState(() {
        _routeResult = null;
        _routeError = 'Choisissez deux villes différentes.';
      });
      return;
    }

    setState(() {
      _isLoading = true;
      _routeResult = null;
      _routeError = null;
    });

    try {
      final result = await RouteService.calculateRoute(
        from: _departure,
        to: _destination,
      );
      if (!mounted) return;
      setState(() {
        _routeResult = result;
        _isLoading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _routeError = error.toString().replaceFirst('Exception: ', '');
        _isLoading = false;
      });
    }
  }

  void _swapCities() {
    setState(() {
      final previousDeparture = _departure;
      _departure = _destination;
      _destination = previousDeparture;
    });
  }

  @override
  Widget build(BuildContext context) {
    final isDesktop = MediaQuery.sizeOf(context).width >= 900;

    return Scaffold(
      appBar: _buildTopBar(context),
      body: Row(
        children: [
          if (isDesktop) _buildSidebar(context),
          if (isDesktop) const VerticalDivider(width: 1, thickness: 1),
          Expanded(
            child: IndexedStack(
              index: _selectedIndex,
              children: [
                _buildDashboard(context),
                _buildMapPage(context),
                _buildDataPage(context),
                const CacheAdminScreen(),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: isDesktop ? null : _buildBottomNavigation(),
    );
  }

  PreferredSizeWidget _buildTopBar(BuildContext context) {
    return AppBar(
      toolbarHeight: 72,
      titleSpacing: 24,
      title: Row(
        children: [
          Image.asset(
            'linux/routesnord.png',
            width: 42,
            height: 42,
            fit: BoxFit.contain,
            semanticLabel: 'Logo RoutesNord',
          ),
          const SizedBox(width: 12),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'RoutesNord',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17),
              ),
              Text(
                _sectionNames[_selectedIndex],
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
          ),
        ],
      ),
      actions: [
        Tooltip(
          message: widget.isDark
              ? 'Passer en mode clair'
              : 'Passer en mode sombre',
          child: IconButton(
            onPressed: widget.onToggleTheme,
            icon: Icon(
              widget.isDark
                  ? Icons.light_mode_outlined
                  : Icons.dark_mode_outlined,
            ),
          ),
        ),
        const SizedBox(width: 14),
      ],
    );
  }

  Widget _buildSidebar(BuildContext context) {
    final colors = Theme.of(context).colorScheme;

    return Container(
      width: 232,
      color: Theme.of(context).appBarTheme.backgroundColor,
      padding: const EdgeInsets.fromLTRB(14, 22, 14, 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            child: Text(
              'ESPACE DE TRAVAIL',
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: colors.onSurfaceVariant,
                letterSpacing: 1.1,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          for (var index = 0; index < _sectionNames.length; index++)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: _NavigationItem(
                label: _sectionNames[index],
                icon: _sectionIcons[index],
                selected: _selectedIndex == index,
                onTap: () => setState(() => _selectedIndex = index),
              ),
            ),
          const Spacer(),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: colors.primary.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.public_outlined, color: colors.primary, size: 19),
                const SizedBox(width: 10),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Cartographie',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      SizedBox(height: 3),
                      Text('OpenStreetMap', style: TextStyle(fontSize: 12)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBottomNavigation() {
    return NavigationBar(
      selectedIndex: _selectedIndex,
      onDestinationSelected: (index) {
        setState(() => _selectedIndex = index);
      },
      destinations: [
        for (var index = 0; index < _sectionNames.length; index++)
          NavigationDestination(
            icon: Icon(_sectionIcons[index]),
            selectedIcon: Icon(_selectedIcon(index)),
            label: _sectionNames[index],
          ),
      ],
    );
  }

  IconData _selectedIcon(int index) {
    return switch (index) {
      0 => Icons.dashboard_rounded,
      1 => Icons.map_rounded,
      2 => Icons.storage_rounded,
      _ => Icons.admin_panel_settings_rounded,
    };
  }

  Widget _buildDashboard(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 920;
        if (!wide) {
          return SingleChildScrollView(
            padding: const EdgeInsets.all(22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _buildPageIntro(
                  context,
                  title: 'Planifier un itinéraire',
                  subtitle:
                      'Préparez vos déplacements entre les villes du Nord.',
                ),
                const SizedBox(height: 20),
                _buildPlanner(context),
                const SizedBox(height: 20),
                _buildMapCard(context, height: 430),
              ],
            ),
          );
        }

        return Padding(
          padding: const EdgeInsets.fromLTRB(24, 22, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _buildPageIntro(
                context,
                title: 'Planifier un itinéraire',
                subtitle: 'Préparez vos déplacements entre les villes du Nord.',
              ),
              const SizedBox(height: 20),
              Expanded(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SizedBox(
                      width: 352,
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.only(right: 6, bottom: 8),
                        child: _buildPlanner(context),
                      ),
                    ),
                    const SizedBox(width: 20),
                    Expanded(child: _buildMapCard(context, expand: true)),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildPageIntro(
    BuildContext context, {
    required String title,
    required String subtitle,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: Theme.of(context).textTheme.headlineSmall
              ?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.3),
        ),
        const SizedBox(height: 5),
        Text(
          subtitle,
          style: Theme.of(context).textTheme.bodyMedium
              ?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
      ],
    );
  }

  Widget _buildPlanner(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: Theme.of(context).colorScheme.primary
                            .withValues(alpha: 0.1),
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: Icon(
                        Icons.route_rounded,
                        color: Theme.of(context).colorScheme.primary,
                      ),
                    ),
                    const SizedBox(width: 12),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Nouveau trajet',
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          SizedBox(height: 2),
                          Text(
                            'Choisissez vos villes',
                            style: TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 22),
                DropdownButtonFormField<String>(
                  key: const ValueKey('departure-city'),
                  initialValue: _departure,
                  decoration: const InputDecoration(
                    labelText: 'Ville de départ',
                    prefixIcon: Icon(Icons.trip_origin_rounded),
                  ),
                  items: [
                    for (final city in _cities)
                      DropdownMenuItem(value: city, child: Text(city)),
                  ],
                  onChanged: _isLoading
                      ? null
                      : (value) {
                          if (value != null) {
                            setState(() => _departure = value);
                          }
                        },
                ),
                Align(
                  alignment: Alignment.centerRight,
                  child: IconButton(
                    onPressed: _isLoading ? null : _swapCities,
                    tooltip: 'Inverser le départ et l’arrivée',
                    icon: const Icon(Icons.swap_vert_rounded),
                  ),
                ),
                DropdownButtonFormField<String>(
                  key: const ValueKey('destination-city'),
                  initialValue: _destination,
                  decoration: const InputDecoration(
                    labelText: 'Ville d’arrivée',
                    prefixIcon: Icon(Icons.location_on_outlined),
                  ),
                  items: [
                    for (final city in _cities)
                      DropdownMenuItem(value: city, child: Text(city)),
                  ],
                  onChanged: _isLoading
                      ? null
                      : (value) {
                          if (value != null) {
                            setState(() => _destination = value);
                          }
                        },
                ),
                const SizedBox(height: 18),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _isLoading ? null : _searchRoute,
                    icon: _isLoading
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.search_rounded),
                    label: Text(
                      _isLoading ? 'Calcul en cours…' : 'Calculer l’itinéraire',
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (_routeResult != null) ...[
          const SizedBox(height: 14),
          _buildRouteResult(context),
        ],
        if (_routeError != null) ...[
          const SizedBox(height: 14),
          _buildRouteError(context),
        ],
        const SizedBox(height: 14),
        const ApiStatusCard(),
      ],
    );
  }

  Widget _buildRouteResult(BuildContext context) {
    final route = _routeResult!;
    final distance = route['distanceKm'];
    final duration =
        route['estimatedDurationMinutes'] ??
        route['durationMinutes'] ??
        route['durationMin'];
    final segmentCount = route['segmentCount'];
    final mode = route['mode'];

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  Icons.check_circle_rounded,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(width: 9),
                const Expanded(
                  child: Text(
                    'Itinéraire calculé',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
                if (mode is String && mode.isNotEmpty) _InfoPill(label: mode),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              '$_departure  →  $_destination',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                if (distance is num)
                  _MetricTile(
                    label: 'Distance',
                    value: '${distance.toStringAsFixed(2)} km',
                    icon: Icons.route_outlined,
                  ),
                if (duration is num)
                  _MetricTile(
                    label: 'Durée estimée',
                    value: _formatDuration(duration.toInt()),
                    icon: Icons.schedule_rounded,
                  ),
                if (segmentCount is num)
                  _MetricTile(
                    label: 'Segments',
                    value: segmentCount.toString(),
                    icon: Icons.alt_route_rounded,
                  ),
              ],
            ),
            if (distance is! num &&
                duration is! num &&
                segmentCount is! num) ...[
              const SizedBox(height: 10),
              Text(
                'Le service n’a pas fourni de mesures détaillées pour ce trajet.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
            ],
          ],
        ),
      ),
    );
  }

  String _formatDuration(int minutes) {
    if (minutes < 60) return '$minutes min';
    final hours = minutes ~/ 60;
    final remainingMinutes = minutes % 60;
    return remainingMinutes == 0 ? '$hours h' : '$hours h $remainingMinutes';
  }

  Widget _buildRouteError(BuildContext context) {
    return Card(
      color: Theme.of(context).colorScheme.errorContainer,
      child: Padding(
        padding: const EdgeInsets.all(15),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              Icons.error_outline_rounded,
              color: Theme.of(context).colorScheme.onErrorContainer,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                _routeError!,
                style: TextStyle(
                  color: Theme.of(context).colorScheme.onErrorContainer,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMapCard(
    BuildContext context, {
    double? height,
    bool expand = false,
  }) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 15, 18, 13),
            child: Row(
              children: [
                Icon(
                  Icons.map_outlined,
                  color: Theme.of(context).colorScheme.primary,
                  size: 20,
                ),
                const SizedBox(width: 9),
                const Expanded(
                  child: Text(
                    'Carte du réseau routier',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
                Text(
                  _routeResult == null
                      ? 'Ngaoundéré · Garoua · Maroua'
                      : '$_departure · $_destination',
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          if (expand)
            Expanded(
              child: RouteMapWidget(
                coordinates: _routeResult?['coordinates'] as List<dynamic>?,
                departureName: _departure,
                destinationName: _destination,
                expand: true,
              ),
            )
          else
            RouteMapWidget(
              coordinates: _routeResult?['coordinates'] as List<dynamic>?,
              departureName: _departure,
              destinationName: _destination,
              height: height,
            ),
        ],
      ),
    );
  }

  Widget _buildMapPage(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildPageIntro(
            context,
            title: 'Carte',
            subtitle: 'Explorez le réseau et visualisez un itinéraire calculé.',
          ),
          const SizedBox(height: 18),
          Expanded(child: _buildMapCard(context, expand: true)),
        ],
      ),
    );
  }

  Widget _buildDataPage(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildPageIntro(
            context,
            title: 'Données du réseau',
            subtitle:
                'Villes et routes chargées depuis les services RoutesNord.',
          ),
          const SizedBox(height: 18),
          const ApiStatusCard(),
          const SizedBox(height: 18),
          Expanded(
            child: LayoutBuilder(
              builder: (context, constraints) {
                if (constraints.maxWidth < 850) {
                  return SingleChildScrollView(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: const [
                        _DataCard(child: CityList()),
                        SizedBox(height: 14),
                        _DataCard(child: RoadList()),
                      ],
                    ),
                  );
                }

                return Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: const [
                    Expanded(child: _DataCard(child: CityList())),
                    SizedBox(width: 16),
                    Expanded(child: _DataCard(child: RoadList())),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _NavigationItem extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _NavigationItem({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;

    return Material(
      color: selected
          ? colors.primary.withValues(alpha: 0.11)
          : Colors.transparent,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: Row(
            children: [
              Icon(
                icon,
                size: 20,
                color: selected ? colors.primary : colors.onSurfaceVariant,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  label,
                  style: TextStyle(
                    color: selected ? colors.primary : colors.onSurface,
                    fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                  ),
                ),
              ),
              if (selected)
                Container(
                  width: 5,
                  height: 22,
                  decoration: BoxDecoration(
                    color: colors.primary,
                    borderRadius: BorderRadius.circular(5),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MetricTile extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;

  const _MetricTile({
    required this.label,
    required this.value,
    required this.icon,
  });

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;

    return Container(
      constraints: const BoxConstraints(minWidth: 95),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: colors.primary.withValues(alpha: 0.07),
        borderRadius: BorderRadius.circular(11),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 17, color: colors.primary),
          const SizedBox(height: 7),
          Text(label, style: Theme.of(context).textTheme.labelSmall),
          const SizedBox(height: 2),
          Text(value, style: const TextStyle(fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}

class _InfoPill extends StatelessWidget {
  final String label;

  const _InfoPill({required this.label});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(30),
      ),
      child: Text(label, style: Theme.of(context).textTheme.labelSmall),
    );
  }
}

class _DataCard extends StatelessWidget {
  final Widget child;

  const _DataCard({required this.child});

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(18),
        child: child,
      ),
    );
  }
}
