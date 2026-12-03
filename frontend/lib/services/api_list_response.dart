import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

enum ApiFailureKind { network, http, decoding }

void _trace(String message) {
  if (kDebugMode) debugPrint('[RoutesNord HTTP] $message');
}

class ApiRequestException implements Exception {
  final ApiFailureKind kind;
  final String message;

  const ApiRequestException(this.kind, this.message);

  @override
  String toString() => message;
}

class ApiRequestTimeoutException implements Exception {
  final Uri uri;
  final Duration timeout;

  const ApiRequestTimeoutException(this.uri, this.timeout);

  @override
  String toString() =>
      'Client-side timeout after ${timeout.inMilliseconds}ms for $uri';
}

Future<List<T>> fetchApiList<T>({
  required Uri uri,
  required String resource,
  required String listKey,
  required T Function(Map<String, dynamic>) fromJson,
  http.Client? client,
  Duration timeout = const Duration(seconds: 10),
}) async {
  final stopwatch = Stopwatch()..start();
  var stage = 'request-start';
  _trace(
    'start method=GET url=$uri timeout=${timeout.inMilliseconds}ms '
    'client=${client == null ? "http.get top-level default client" : client.runtimeType} '
    'resource="$resource" stage=$stage',
  );

  late final http.Response response;
  try {
    stage = 'waiting-for-response';
    response = await (client?.get(uri) ?? http.get(uri)).timeout(
      timeout,
      onTimeout: () => throw ApiRequestTimeoutException(uri, timeout),
    );
    _trace(
      'response method=GET url=$uri '
      'status=${response.statusCode} elapsed=${stopwatch.elapsedMilliseconds}ms '
      'bodyBytes=${response.bodyBytes.length} stage=$stage',
    );
  } on SocketException catch (error, stackTrace) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms timeout=${timeout.inMilliseconds}ms '
      'exception=${error.runtimeType} message=$error stack=$stackTrace',
    );
    throw ApiRequestException(
      ApiFailureKind.network,
      'Connexion au serveur impossible pour récupérer $resource.',
    );
  } on TimeoutException catch (error, stackTrace) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms timeout=${timeout.inMilliseconds}ms '
      'exception=${error.runtimeType} message=${error.message} stack=$stackTrace',
    );
    throw ApiRequestException(
      ApiFailureKind.network,
      'Erreur de délai réseau lors de la récupération de $resource : '
      '${error.message ?? error.runtimeType}',
    );
  } on ApiRequestTimeoutException catch (error, stackTrace) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms timeout=${timeout.inMilliseconds}ms '
      'exception=${error.runtimeType} message=$error stack=$stackTrace',
    );
    throw ApiRequestException(
      ApiFailureKind.network,
      'Délai dépassé lors de la récupération de $resource.',
    );
  } on http.ClientException catch (error, stackTrace) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms timeout=${timeout.inMilliseconds}ms '
      'exception=${error.runtimeType} message=${error.message} stack=$stackTrace',
    );
    throw ApiRequestException(
      ApiFailureKind.network,
      'Erreur réseau lors de la récupération de $resource : ${error.message}',
    );
  } catch (error, stackTrace) {
    debugPrint(
      '[RoutesNord HTTP] failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms timeout=${timeout.inSeconds}s '
      'exception=${error.runtimeType} message=$error stack=$stackTrace',
    );
    rethrow;
  }

  stage = 'http-status';
  if (response.statusCode != 200) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms '
      'exception=HttpStatusException status=${response.statusCode}',
    );
    throw ApiRequestException(
      ApiFailureKind.http,
      'Le serveur a répondu HTTP ${response.statusCode} pour $resource.',
    );
  }

  late final dynamic decoded;
  try {
    stage = 'json-decode';
    decoded = jsonDecode(response.body);
  } on FormatException catch (error) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'exception=${error.runtimeType} message=${error.message}',
    );
    throw ApiRequestException(
      ApiFailureKind.decoding,
      'Réponse JSON invalide pour $resource : ${error.message}',
    );
  }

  if (decoded is! Map<String, dynamic>) {
    _trace(
      'failure method=GET url=$uri stage=json-envelope '
      'elapsed=${stopwatch.elapsedMilliseconds}ms '
      'exception=FormatException expected=object',
    );
    throw ApiRequestException(
      ApiFailureKind.decoding,
      'Format de réponse invalide pour $resource : un objet JSON était attendu.',
    );
  }
  if (decoded['success'] != true) {
    _trace(
      'failure method=GET url=$uri stage=json-envelope '
      'elapsed=${stopwatch.elapsedMilliseconds}ms '
      'exception=FormatException key=success',
    );
    throw ApiRequestException(
      ApiFailureKind.decoding,
      'Réponse invalide pour $resource : le serveur n’a pas confirmé le succès.',
    );
  }

  final items = decoded[listKey];
  if (items is! List) {
    _trace(
      'failure method=GET url=$uri stage=json-envelope '
      'elapsed=${stopwatch.elapsedMilliseconds}ms '
      'exception=FormatException key=$listKey expected=list',
    );
    throw ApiRequestException(
      ApiFailureKind.decoding,
      'Réponse invalide pour $resource : la clé "$listKey" doit contenir une liste.',
    );
  }

  try {
    stage = 'model-decoding';
    final result = items.map((item) {
      if (item is! Map<String, dynamic>) {
        throw const FormatException('un élément n’est pas un objet JSON');
      }
      return fromJson(item);
    }).toList();
    _trace(
      'decoded method=GET url=$uri '
      'items=${result.length} elapsed=${stopwatch.elapsedMilliseconds}ms '
      'stage=$stage',
    );
    return result;
  } on TypeError catch (error, stackTrace) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms '
      'exception=${error.runtimeType} message=$error stack=$stackTrace',
    );
    throw ApiRequestException(
      ApiFailureKind.decoding,
      'Champs invalides dans la réponse de $resource : $error',
    );
  } on FormatException catch (error) {
    _trace(
      'failure method=GET url=$uri stage=$stage '
      'elapsed=${stopwatch.elapsedMilliseconds}ms '
      'exception=${error.runtimeType} message=${error.message}',
    );
    throw ApiRequestException(
      ApiFailureKind.decoding,
      'Élément invalide dans la réponse de $resource : ${error.message}',
    );
  }
}
