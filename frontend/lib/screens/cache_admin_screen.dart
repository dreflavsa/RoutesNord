import 'package:flutter/material.dart';
import '../services/cache_admin_service.dart';

class CacheAdminScreen extends StatefulWidget {
  const CacheAdminScreen({super.key});

  @override
  State<CacheAdminScreen> createState() => _CacheAdminScreenState();
}

class _CacheAdminScreenState extends State<CacheAdminScreen> {
  final tokenController = TextEditingController();
  final fromController = TextEditingController();
  final toController = TextEditingController();

  int? totalRoutes;
  bool loading = false;
  String? error;

  @override
  void dispose() {
    tokenController.dispose();
    fromController.dispose();
    toController.dispose();
    super.dispose();
  }

  void showMessage(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message)),
    );
  }

  Future<void> refreshStats() async {
    if (tokenController.text.trim().isEmpty) {
      showMessage('Saisissez la clé administrative.');
      return;
    }

    setState(() {
      loading = true;
      error = null;
    });

    try {
      final count = await CacheAdminService.getStats(tokenController.text);
      if (!mounted) return;
      setState(() => totalRoutes = count);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        error = e.toString().replaceFirst('Exception: ', '');
        totalRoutes = null;
      });
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> deleteRoute() async {
    if (fromController.text.trim().isEmpty ||
        toController.text.trim().isEmpty) {
      showMessage('Indiquez le départ et la destination.');
      return;
    }

    setState(() => loading = true);

    try {
      final message = await CacheAdminService.deleteRoute(
        tokenController.text,
        from: fromController.text,
        to: toController.text,
      );
      if (!mounted) return;
      showMessage(message);
      await refreshStats();
    } catch (e) {
      if (!mounted) return;
      showMessage(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> clearCache() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Vider tout le cache ?'),
        content: const Text(
          'Tous les itinéraires enregistrés seront supprimés. '
          'Ils devront être recalculés lors de leur prochaine recherche.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Annuler'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Tout supprimer'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => loading = true);

    try {
      final message =
          await CacheAdminService.clearCache(tokenController.text);
      if (!mounted) return;
      showMessage(message);
      await refreshStats();
    } catch (e) {
      if (!mounted) return;
      showMessage(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final primary = Theme.of(context).colorScheme.primary;

    return SingleChildScrollView(
      padding: const EdgeInsets.all(22),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 750),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Administration du cache',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
              ),
              const SizedBox(height: 6),
              const Text(
                'Gérez les itinéraires mémorisés par RoutesNord.',
              ),
              const SizedBox(height: 22),

              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Authentification administrateur',
                        style: TextStyle(fontWeight: FontWeight.bold),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: tokenController,
                        obscureText: true,
                        decoration: const InputDecoration(
                          labelText: 'Clé administrative',
                          prefixIcon: Icon(Icons.lock_outline),
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 12),
                      SizedBox(
                        width: double.infinity,
                        child: FilledButton.icon(
                          onPressed: loading ? null : refreshStats,
                          icon: const Icon(Icons.sync),
                          label: const Text('Consulter le cache'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 18),

              Card(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Row(
                    children: [
                      Icon(Icons.storage_rounded, size: 38, color: primary),
                      const SizedBox(width: 18),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Itinéraires en cache'),
                            const SizedBox(height: 5),
                            Text(
                              totalRoutes?.toString() ?? '—',
                              style: Theme.of(context)
                                  .textTheme
                                  .headlineMedium
                                  ?.copyWith(fontWeight: FontWeight.bold),
                            ),
                          ],
                        ),
                      ),
                      if (loading)
                        const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                    ],
                  ),
                ),
              ),

              if (error != null) ...[
                const SizedBox(height: 10),
                Text(error!, style: const TextStyle(color: Colors.red)),
              ],

              const SizedBox(height: 22),
              Text(
                'Supprimer un itinéraire',
                style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
              ),
              const SizedBox(height: 10),

              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    children: [
                      TextField(
                        controller: fromController,
                        decoration: const InputDecoration(
                          labelText: 'Ville de départ',
                          prefixIcon: Icon(Icons.trip_origin),
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: toController,
                        decoration: const InputDecoration(
                          labelText: 'Destination',
                          prefixIcon: Icon(Icons.location_on_outlined),
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 14),
                      SizedBox(
                        width: double.infinity,
                        child: OutlinedButton.icon(
                          onPressed: loading ? null : deleteRoute,
                          icon: const Icon(Icons.delete_outline),
                          label: const Text('Supprimer cet itinéraire'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 22),
              Text(
                'Maintenance',
                style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
              ),
              const SizedBox(height: 10),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.delete_forever, color: Colors.red),
                  title: const Text('Vider tout le cache'),
                  subtitle: const Text(
                    'Supprimer tous les itinéraires mémorisés.',
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: loading ? null : clearCache,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
