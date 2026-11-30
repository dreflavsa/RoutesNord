class City {
  final int id;
  final String name;
  final String region;
  final double latitude;
  final double longitude;

  const City({
    required this.id,
    required this.name,
    required this.region,
    required this.latitude,
    required this.longitude,
  });

  factory City.fromJson(Map<String, dynamic> json) {
    return City(
      id: json['id'],
      name: json['name'],
      region: json['region'],
      latitude: (json['latitude'] as num).toDouble(),
      longitude: (json['longitude'] as num).toDouble(),
    );
  }
}
