import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../theme/app_theme.dart';

class RouteMapWidget extends StatefulWidget {
  final List<dynamic>? coordinates;
  final String departureName;
  final String destinationName;
  final double? height;
  final bool expand;

  const RouteMapWidget({
    super.key,
    this.coordinates,
    this.departureName = 'Départ',
    this.destinationName = 'Arrivée',
    this.height,
    this.expand = false,
  });

  @override
  State<RouteMapWidget> createState() => _RouteMapWidgetState();
}

class _RouteMapWidgetState extends State<RouteMapWidget> {
  static const LatLng defaultCenter = LatLng(8.9, 13.8);
  final MapController mapController = MapController();
  bool _mapReady = false;

  List<LatLng> get routePoints {
    final points = widget.coordinates ?? const [];

    return points
        .where(
          (point) =>
              point is Map &&
              point['latitude'] is num &&
              point['longitude'] is num,
        )
        .map(
          (point) => LatLng(
            (point['latitude'] as num).toDouble(),
            (point['longitude'] as num).toDouble(),
          ),
        )
        .toList();
  }

  Widget cityMarker(String name, Color markerColor) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            color: markerColor,
            shape: BoxShape.circle,
            border: Border.all(color: Colors.white, width: 2),
            boxShadow: const [
              BoxShadow(
                color: Colors.black26,
                blurRadius: 6,
                offset: Offset(0, 2),
              ),
            ],
          ),
          child: const Icon(
            Icons.location_on_rounded,
            color: Colors.white,
            size: 22,
          ),
        ),
        const SizedBox(height: 4),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
          decoration: BoxDecoration(
            color: Theme.of(context).colorScheme.surface,
            borderRadius: BorderRadius.circular(7),
            boxShadow: const [BoxShadow(color: Colors.black26, blurRadius: 4)],
          ),
          child: Text(
            name,
            style: TextStyle(
              fontWeight: FontWeight.bold,
              fontSize: 11,
              color: Theme.of(context).colorScheme.onSurface,
            ),
          ),
        ),
      ],
    );
  }

  void fitRoute() {
    if (!_mapReady || routePoints.isEmpty) return;

    if (routePoints.length == 1) {
      mapController.move(routePoints.first, 14);
      return;
    }

    final bounds = LatLngBounds.fromPoints(routePoints);

    mapController.fitCamera(
      CameraFit.bounds(
        bounds: bounds,
        padding: const EdgeInsets.all(55),
        maxZoom: 13,
      ),
    );
  }

  void centerMap() {
    if (routePoints.isNotEmpty) {
      fitRoute();
    } else {
      mapController.move(defaultCenter, 7);
    }
  }

  @override
  void didUpdateWidget(covariant RouteMapWidget oldWidget) {
    super.didUpdateWidget(oldWidget);

    if (oldWidget.coordinates != widget.coordinates) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) fitRoute();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(18),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final mapHeight = widget.expand
              ? constraints.maxHeight
              : widget.height ?? (constraints.maxWidth < 500 ? 320.0 : 440.0);

          return SizedBox(
            height: mapHeight,
            child: Stack(
              children: [
                FlutterMap(
                  mapController: mapController,
                  options: MapOptions(
                    initialCenter: defaultCenter,
                    initialZoom: 7,
                    minZoom: 5,
                    maxZoom: 18,
                    onMapReady: () {
                      _mapReady = true;
                      fitRoute();
                    },
                  ),
                  children: [
                    TileLayer(
                      urlTemplate:
                          'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: 'com.example.routesnord',
                      maxNativeZoom: 19,
                    ),
                    if (routePoints.length > 1)
                      PolylineLayer(
                        polylines: [
                          Polyline(
                            points: routePoints,
                            strokeWidth: 5,
                            color: AppTheme.green,
                          ),
                        ],
                      ),
                    MarkerLayer(
                      markers: [
                        if (routePoints.isNotEmpty)
                          Marker(
                            point: routePoints.first,
                            width: 130,
                            height: 75,
                            child: cityMarker(
                              widget.departureName,
                              AppTheme.green,
                            ),
                          ),
                        if (routePoints.length > 1)
                          Marker(
                            point: routePoints.last,
                            width: 130,
                            height: 75,
                            child: cityMarker(
                              widget.destinationName,
                              Colors.red.shade700,
                            ),
                          ),
                      ],
                    ),
                    RichAttributionWidget(
                      attributions: [
                        TextSourceAttribution('© OpenStreetMap contributors'),
                      ],
                    ),
                  ],
                ),

                Positioned(
                  right: 12,
                  top: 12,
                  child: Column(
                    children: [
                      _MapButton(
                        icon: Icons.add,
                        tooltip: 'Zoom avant',
                        onPressed: () {
                          final zoom = mapController.camera.zoom;
                          mapController.move(
                            mapController.camera.center,
                            zoom + 1,
                          );
                        },
                      ),
                      const SizedBox(height: 7),
                      _MapButton(
                        icon: Icons.remove,
                        tooltip: 'Zoom arrière',
                        onPressed: () {
                          final zoom = mapController.camera.zoom;
                          mapController.move(
                            mapController.camera.center,
                            zoom - 1,
                          );
                        },
                      ),
                      const SizedBox(height: 7),
                      _MapButton(
                        icon: Icons.my_location,
                        tooltip: 'Recentrer la carte',
                        onPressed: centerMap,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

class _MapButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final VoidCallback onPressed;

  const _MapButton({
    required this.icon,
    required this.tooltip,
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Theme.of(context).colorScheme.surface,
      elevation: 3,
      borderRadius: BorderRadius.circular(10),
      child: IconButton(
        onPressed: onPressed,
        tooltip: tooltip,
        icon: Icon(icon, color: AppTheme.green),
      ),
    );
  }
}
