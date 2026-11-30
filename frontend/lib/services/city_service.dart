import 'dart:convert';
import 'package:http/http.dart' as http;

import '../models/city.dart';

class CityService {
  static const String baseUrl = 'http://localhost:3000';

  static Future<List<City>> getCities() async {
    final response = await http
        .get(Uri.parse('$baseUrl/api/cities'))
        .timeout(const Duration(seconds: 10));

    if (response.statusCode != 200) {
      throw Exception('Erreur de récupération des villes');
    }

    final data = jsonDecode(response.body);

    final List citiesJson = data['cities'];

    return citiesJson
        .map((city) => City.fromJson(city))
        .toList();
  }
}
