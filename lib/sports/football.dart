part of 'domain.dart';

final class FootballSettings extends Settings {
  @override
  Sport get sport => Sport.football;
  @override
  final int side;
  final int squad;
  final int halfMinutes;
  final String tieBreak;
  FootballSettings._(this.side, this.squad, this.halfMinutes, this.tieBreak);
  @override
  Fields toMap() => {
    'side': side,
    'squad': squad,
    'halfMinutes': halfMinutes,
    'tieBreak': tieBreak,
  };
}

final class FootballScore extends Score {
  @override
  Sport get sport => Sport.football;
  final int homeGoals, awayGoals, half, minutes, homePenalties, awayPenalties;
  FootballScore._(
    this.homeGoals,
    this.awayGoals,
    this.half,
    this.minutes,
    this.homePenalties,
    this.awayPenalties,
  );
  factory FootballScore.parse(Fields data) {
    if (data.length != 6 ||
        const [
          "homeGoals",
          "awayGoals",
          "half",
          "minutes",
          "homePenalties",
          "awayPenalties",
        ].any((k) => data[k] is! int || data[k] < 0) ||
        ![1, 2, 3, 4].contains(data['half'])) {
      throw const FormatException('Invalid football score');
    }
    return FootballScore._(
      data['homeGoals'],
      data['awayGoals'],
      data['half'],
      data['minutes'],
      data['homePenalties'],
      data['awayPenalties'],
    );
  }
  @override
  String get summary =>
      "Half $half | $minutes min\n$homeGoals - $awayGoals${homePenalties + awayPenalties > 0 ? ' ($homePenalties - $awayPenalties on penalties)' : ''}";
  @override
  Fields toMap() => {
    'homeGoals': homeGoals,
    'awayGoals': awayGoals,
    'half': half,
    'minutes': minutes,
    'homePenalties': homePenalties,
    'awayPenalties': awayPenalties,
  };
}
