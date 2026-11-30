import 'dart:convert';
import 'package:http/http.dart' as http;

class RouteService {
  static const String baseUrl = 'http://localhost:3000';

  static Future<Map<String, dynamic>> calculateRoute({
    required String from,
    required String to,
  }) async {
    final uri = Uri.parse('$baseUrl/api/routes').replace(
      queryParameters: {
        'from': from.trim(),
        'to': to.trim(),
      },
    );

    final response = await http
        .get(uri)
        .timeout(const Duration(seconds: 30));

    final data = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode != 200 || data['success'] != true) {
      throw Exception(
        data['message'] ?? 'Impossible de calculer cet itinéraire.',
      );
    }

    return data['route'] as Map<String, dynamic>;
  }
}
