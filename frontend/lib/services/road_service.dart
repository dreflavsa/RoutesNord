import 'dart:convert';
import 'package:http/http.dart' as http;

import '../models/road.dart';

class RoadService {
  static const String baseUrl = 'http://localhost:3000';

  static Future<List<Road>> getRoads() async {
    final response = await http
        .get(Uri.parse('$baseUrl/api/roads'))
        .timeout(const Duration(seconds: 10));

    if (response.statusCode != 200) {
      throw Exception('Erreur de récupération des routes');
    }

    final data = jsonDecode(response.body);
    final List roadsJson = data['roads'];

    return roadsJson
        .map((road) => Road.fromJson(road))
        .toList();
  }
}
