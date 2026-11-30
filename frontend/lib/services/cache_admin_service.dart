import 'dart:convert';
import 'package:http/http.dart' as http;

class CacheAdminService {
  static const String baseUrl = 'http://localhost:3000';

  static Map<String, String> _headers(String token) => {
        'Authorization': 'Bearer ${token.trim()}',
        'Content-Type': 'application/json',
      };

  static Future<int> getStats(String token) async {
    final response = await http
        .get(
          Uri.parse('$baseUrl/api/cache'),
          headers: _headers(token),
        )
        .timeout(const Duration(seconds: 10));

    final data = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode != 200 || data['success'] != true) {
      throw Exception(data['message'] ?? 'Impossible de consulter le cache.');
    }

    return (data['cache']['totalRoutes'] as num).toInt();
  }

  static Future<String> deleteRoute(
    String token, {
    required String from,
    required String to,
  }) async {
    final uri = Uri.parse('$baseUrl/api/cache/route').replace(
      queryParameters: {'from': from.trim(), 'to': to.trim()},
    );

    final response = await http.delete(
      uri,
      headers: _headers(token),
    ).timeout(const Duration(seconds: 10));

    final data = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode != 200 || data['success'] != true) {
      throw Exception(data['message'] ?? 'Suppression impossible.');
    }

    return data['message'] as String;
  }

  static Future<String> clearCache(String token) async {
    final response = await http
        .delete(
          Uri.parse('$baseUrl/api/cache'),
          headers: _headers(token),
        )
        .timeout(const Duration(seconds: 10));

    final data = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode != 200 || data['success'] != true) {
      throw Exception(data['message'] ?? 'Impossible de vider le cache.');
    }

    return '${data['message']} (${data['deletedCount']} itinéraire(s)).';
  }
}
