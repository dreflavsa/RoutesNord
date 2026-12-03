import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:routesnord/services/api_list_response.dart';
import 'package:routesnord/services/city_service.dart';
import 'package:routesnord/services/road_service.dart';

void main() {
  group('CityService', () {
    test('décode l’enveloppe JSON réelle des villes', () async {
      final client = MockClient((request) async {
        expect(request.method, 'GET');
        expect(request.url, Uri.parse('http://localhost:3000/api/cities'));
        return http.Response(
          '{"success":true,"count":3,"cities":['
          '{"id":1,"name":"Ngaoundéré","region":"Adamaoua","latitude":7.3277,"longitude":13.5847},'
          '{"id":2,"name":"Garoua","region":"Nord","latitude":9.3017,"longitude":13.3977},'
          '{"id":3,"name":"Maroua","region":"Extrême-Nord","latitude":10.591,"longitude":14.3159}'
          ']}',
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      });

      final cities = await CityService.getCities(client: client);

      expect(cities, hasLength(3));
      expect(cities.map((city) => city.name), [
        'Ngaoundéré',
        'Garoua',
        'Maroua',
      ]);
      expect(cities.first.latitude, 7.3277);
    });
  });

  group('RoadService', () {
    test(
      'décode l’enveloppe JSON réelle des routes, avec valeurs nulles',
      () async {
        final client = MockClient((request) async {
          expect(request.method, 'GET');
          expect(request.url, Uri.parse('http://localhost:3000/api/roads'));
          return http.Response(
            '{"success":true,"count":2,"roads":['
            '{"id":1,"fromCityId":1,"toCityId":2,"name":"Ngaoundéré - Garoua",'
            '"distanceKm":null,"estimatedDurationMinutes":null,"condition":"unknown",'
            '"dataSource":"not_verified","fromCity":"Ngaoundéré","toCity":"Garoua"},'
            '{"id":2,"fromCityId":2,"toCityId":3,"name":"Garoua - Maroua",'
            '"distanceKm":null,"estimatedDurationMinutes":null,"condition":"unknown",'
            '"dataSource":"not_verified","fromCity":"Garoua","toCity":"Maroua"}'
            ']}',
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        });

        final roads = await RoadService.getRoads(client: client);

        expect(roads, hasLength(2));
        expect(roads.first.name, 'Ngaoundéré - Garoua');
        expect(roads.first.fromCity, 'Ngaoundéré');
        expect(roads.first.toCity, 'Garoua');
        expect(roads.first.distanceKm, isNull);
        expect(roads.first.estimatedDurationMinutes, isNull);
        expect(roads.last.condition, 'unknown');
      },
    );
  });

  test('distingue les erreurs HTTP et les erreurs de décodage', () async {
    final httpErrorClient = MockClient(
      (_) async => http.Response('not found', 404),
    );
    final httpError = await CityService.getCities(client: httpErrorClient)
        .then<Object?>((_) => null, onError: (Object error) => error);

    expect(httpError, isA<ApiRequestException>());
    expect((httpError as ApiRequestException).kind, ApiFailureKind.http);

    final invalidJsonClient = MockClient(
      (_) async => http.Response('{invalid', 200),
    );
    final decodeError = await RoadService.getRoads(client: invalidJsonClient)
        .then<Object?>((_) => null, onError: (Object error) => error);

    expect(decodeError, isA<ApiRequestException>());
    expect((decodeError as ApiRequestException).kind, ApiFailureKind.decoding);
  });

  test('distingue les erreurs réseau', () async {
    final client = MockClient((_) async {
      throw http.ClientException('connexion refusée');
    });

    final error = await CityService.getCities(client: client)
        .then<Object?>((_) => null, onError: (Object error) => error);

    expect(error, isA<ApiRequestException>());
    expect((error as ApiRequestException).kind, ApiFailureKind.network);
  });

  test(
    'identifie le timeout client de dix secondes sans le confondre',
    () async {
      final client = MockClient((_) => Completer<http.Response>().future);

      await expectLater(
        fetchApiList(
          uri: Uri.parse('http://localhost:3000/api/cities'),
          resource: 'les villes',
          listKey: 'cities',
          fromJson: (json) => json,
          client: client,
          timeout: const Duration(milliseconds: 10),
        ),
        throwsA(
          isA<ApiRequestException>()
              .having((error) => error.kind, 'kind', ApiFailureKind.network)
              .having(
                (error) => error.message,
                'message',
                'Délai dépassé lors de la récupération de les villes.',
              ),
        ),
      );
    },
  );
}
