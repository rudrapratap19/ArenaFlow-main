part of 'domain.dart';

final class VolleyballSettings extends Settings {
  @override
  Sport get sport => Sport.volleyball;
  @override
  final int side;
  final int bestOf;
  final int setTarget;
  final int decider;
  final int margin;
  VolleyballSettings._(
    this.side,
    this.bestOf,
    this.setTarget,
    this.decider,
    this.margin,
  );
  @override
  Fields toMap() => {
    'side': side,
    'bestOf': bestOf,
    'setTarget': setTarget,
    'decider': decider,
    'margin': margin,
  };
}

final class VolleyballScore extends Score {
  @override
  Sport get sport => Sport.volleyball;
  final int homeSets, awaySets, homePoints, awayPoints, servingSide;
  VolleyballScore._(
    this.homeSets,
    this.awaySets,
    this.homePoints,
    this.awayPoints,
    this.servingSide,
  );
  factory VolleyballScore.parse(Fields data) {
    if (data.length != 5 ||
        const [
          "homeSets",
          "awaySets",
          "homePoints",
          "awayPoints",
          "servingSide",
        ].any((k) => data[k] is! int || data[k] < 0) ||
        ![1, 2].contains(data['servingSide']) ||
        data['homeSets'] > 3 ||
        data['awaySets'] > 3) {
      throw const FormatException('Invalid volleyball score');
    }
    return VolleyballScore._(
      data['homeSets'],
      data['awaySets'],
      data['homePoints'],
      data['awayPoints'],
      data['servingSide'],
    );
  }
  @override
  String get summary =>
      "Sets $homeSets - $awaySets | Points $homePoints - $awayPoints\n${servingSide == 1 ? 'Home' : 'Away'} serving";
  @override
  Fields toMap() => {
    'homeSets': homeSets,
    'awaySets': awaySets,
    'homePoints': homePoints,
    'awayPoints': awayPoints,
    'servingSide': servingSide,
  };
}
