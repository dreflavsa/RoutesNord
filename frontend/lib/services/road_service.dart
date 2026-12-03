import 'package:http/http.dart' as http;

import '../models/road.dart';
import 'api_list_response.dart';

class RoadService {
  static const String baseUrl = 'http://localhost:3000/api';

  static Future<List<Road>> getRoads({http.Client? client}) {
    return fetchApiList(
      uri: Uri.parse('$baseUrl/roads'),
      resource: 'les routes',
      listKey: 'roads',
      fromJson: Road.fromJson,
      client: client,
    );
  }
}
