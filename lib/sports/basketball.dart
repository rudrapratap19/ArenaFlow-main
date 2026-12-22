part of 'domain.dart';

final class BasketballSettings extends Settings {
  @override
  Sport get sport => Sport.basketball;
  @override
  final int side;
  final int quarterMinutes;
  final int overtimeMinutes;
  final int foulLimit;
  final int timeouts;
  BasketballSettings._(
    this.side,
    this.quarterMinutes,
    this.overtimeMinutes,
    this.foulLimit,
    this.timeouts,
  );
  @override
  Fields toMap() => {
    'side': side,
    'quarterMinutes': quarterMinutes,
    'overtimeMinutes': overtimeMinutes,
    'foulLimit': foulLimit,
    'timeouts': timeouts,
  };
}

final class BasketballScore extends Score {
  @override
  Sport get sport => Sport.basketball;
  final int period, secondsLeft, homePoints, awayPoints, homeFouls, awayFouls;
  BasketballScore._(
    this.period,
    this.secondsLeft,
    this.homePoints,
    this.awayPoints,
    this.homeFouls,
    this.awayFouls,
  );
  factory BasketballScore.parse(Fields data) {
    if (data.length != 6 ||
        const [
          "period",
          "secondsLeft",
          "homePoints",
          "awayPoints",
          "homeFouls",
          "awayFouls",
        ].any((k) => data[k] is! int || data[k] < 0) ||
        data['period'] == 0 ||
        data['secondsLeft'] > 720) {
      throw const FormatException('Invalid basketball score');
    }
    return BasketballScore._(
      data['period'],
      data['secondsLeft'],
      data['homePoints'],
      data['awayPoints'],
      data['homeFouls'],
      data['awayFouls'],
    );
  }
  @override
  String get summary =>
      "${period > 4 ? 'OT ${period - 4}' : 'Q$period'} | ${secondsLeft ~/ 60}:${(secondsLeft % 60).toString().padLeft(2, '0')}\n$homePoints - $awayPoints | Fouls $homeFouls - $awayFouls";
  @override
  Fields toMap() => {
    'period': period,
    'secondsLeft': secondsLeft,
    'homePoints': homePoints,
    'awayPoints': awayPoints,
    'homeFouls': homeFouls,
    'awayFouls': awayFouls,
  };
}
