import 'package:http/http.dart' as http;

import '../models/city.dart';
import 'api_list_response.dart';

class CityService {
  static const String baseUrl = 'http://localhost:3000/api';

  static Future<List<City>> getCities({http.Client? client}) {
    return fetchApiList(
      uri: Uri.parse('$baseUrl/cities'),
      resource: 'les villes',
      listKey: 'cities',
      fromJson: City.fromJson,
      client: client,
    );
  }
}
