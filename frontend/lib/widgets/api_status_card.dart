import 'package:flutter/material.dart';

import '../services/api_service.dart';
import '../theme/app_theme.dart';

class ApiStatusCard extends StatefulWidget {
  const ApiStatusCard({super.key});

  @override
  State<ApiStatusCard> createState() => _ApiStatusCardState();
}

class _ApiStatusCardState extends State<ApiStatusCard> {
  late Future<Map<String, dynamic>> healthFuture;

  @override
  void initState() {
    super.initState();
    healthFuture = ApiService.checkHealth();
  }

  void retry() {
    setState(() {
      healthFuture = ApiService.checkHealth();
    });
  }

  Widget serviceIndicator(String name, dynamic status) {
    final connected = status == 'connected' || status == 'OK';

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: connected
            ? AppTheme.green.withValues(alpha: 0.10)
            : Colors.orange.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            connected ? Icons.check_circle : Icons.warning_rounded,
            size: 14,
            color: connected ? AppTheme.green : Colors.orange,
          ),
          const SizedBox(width: 6),
          Text(
            name,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: connected ? AppTheme.green : Colors.orange,
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: FutureBuilder<Map<String, dynamic>>(
          future: healthFuture,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const Row(
                children: [
                  SizedBox(
                    width: 19,
                    height: 19,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  SizedBox(width: 12),
                  Expanded(child: Text('Vérification des services...')),
                ],
              );
            }

            if (snapshot.hasError || !snapshot.hasData) {
              return Row(
                children: [
                  const Icon(Icons.error_outline, color: Colors.red),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Serveur RoutesNord inaccessible',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ),
                  SizedBox(
                    width: 36,
                    height: 36,
                    child: IconButton(
                      padding: EdgeInsets.zero,
                      visualDensity: VisualDensity.compact,
                      onPressed: retry,
                      icon: const Icon(Icons.refresh),
                      tooltip: 'Réessayer',
                    ),
                  ),
                ],
              );
            }

            final data = snapshot.data!;
            final services = data['services'] as Map<String, dynamic>? ?? {};

            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(
                      Icons.check_circle_rounded,
                      color: AppTheme.green,
                      size: 22,
                    ),
                    const SizedBox(width: 10),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Système opérationnel',
                            style: TextStyle(fontWeight: FontWeight.bold),
                          ),
                          SizedBox(height: 3),
                          Text(
                            'Connexion au serveur réussie',
                            style: TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: retry,
                      icon: const Icon(Icons.refresh),
                      tooltip: 'Actualiser',
                    ),
                  ],
                ),
                if (services.isNotEmpty) ...[
                  const SizedBox(height: 14),
                  const Divider(),
                  const SizedBox(height: 8),
                  const Text(
                    'Services connectés',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      if (services.containsKey('neo4j'))
                        serviceIndicator('Neo4j', services['neo4j']),
                      if (services.containsKey('redis'))
                        serviceIndicator('Redis', services['redis']),
                    ],
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}
