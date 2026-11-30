class Road {
  final int id;
  final String name;
  final String fromCity;
  final String toCity;
  final double? distanceKm;
  final int? estimatedDurationMinutes;
  final String condition;

  const Road({
    required this.id,
    required this.name,
    required this.fromCity,
    required this.toCity,
    this.distanceKm,
    this.estimatedDurationMinutes,
    required this.condition,
  });

  factory Road.fromJson(Map<String, dynamic> json) {
    return Road(
      id: json['id'],
      name: json['name'],
      fromCity: json['fromCity'],
      toCity: json['toCity'],
      distanceKm: (json['distanceKm'] as num?)?.toDouble(),
      estimatedDurationMinutes:
          json['estimatedDurationMinutes'] as int?,
      condition: json['condition'],
    );
  }
}
