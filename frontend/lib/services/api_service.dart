
import 'dart:convert';
import 'package:http/http.dart' as http;

class ApiService {
  // Adresse du backend pour les tests sur Linux et Web
  static const String baseUrl = 'http://localhost:3000';

  static Future<Map<String, dynamic>> checkHealth() async {
    final uri = Uri.parse('$baseUrl/api/health');

    final response = await http
        .get(uri)
        .timeout(const Duration(seconds: 10));

    if (response.statusCode == 200) {
      return jsonDecode(response.body) as Map<String, dynamic>;
    }

    throw Exception(
      'Erreur du serveur : ${response.statusCode}',
    );
  }
}
